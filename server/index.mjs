#!/usr/bin/env node
/**
 * csharp-azure-tools MCP Server (zero-dependency Node.js >= 20)
 * Provides 4 C# / .NET & Azure developer tools over MCP stdio (JSON-RPC 2.0):
 *   1. dotnet_env_audit      - Zero-leak config & secrets drift guard
 *   2. dotnet_gate           - Empirical dotnet build/test/format verification gate
 *   3. dotnet_version_audit  - .csproj / Directory.Build.props / CHANGELOG / tag drift check
 *   4. dotnet_ef_azure_check - EF Core, Azure Functions, Bicep & local tool/emulator readiness
 */

import fs from "node:fs";
import path from "node:path";
import net from "node:net";
import { spawnSync } from "node:child_process";
import readline from "node:readline";

const SERVER_INFO = {
  name: "csharp-azure-tools",
  version: "0.1.0",
};

const SKIP_DIRS = new Set([
  "bin",
  "obj",
  ".git",
  ".vs",
  ".idea",
  "node_modules",
  "packages",
  "TestResults",
  ".azure",
]);

function walkFiles(rootDir, matcher, maxFiles = 2000) {
  const results = [];
  const stack = [rootDir];
  while (stack.length > 0 && results.length < maxFiles) {
    const current = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) {
          stack.push(path.join(current, entry.name));
        }
      } else if (entry.isFile()) {
        const full = path.join(current, entry.name);
        if (matcher(full, entry.name)) {
          results.push(full);
          if (results.length >= maxFiles) break;
        }
      }
    }
  }
  return results;
}

function redactSecrets(text) {
  if (!text) return "";
  return text
    .replace(/(AccountKey|SharedAccessKey|Password|Pwd|Secret|ApiKey|Token)=([^;\s"']+)/gi, "$1=[REDACTED]")
    .replace(/(Bearer\s+)[A-Za-z0-9\-._~+/]+=*/gi, "$1[REDACTED]")
    .replace(/(gh[pousr]_[A-Za-z0-9_]{10,})/g, "[REDACTED_GH_TOKEN]")
    .replace(/(DefaultEndpointsProtocol=https;[^"'\s]+)/gi, "[REDACTED_AZURE_STORAGE_CONN]");
}

function stripJsonComments(raw) {
  // Strip BOM and // or /* */ comments safely outside strings for appsettings.jsonc
  let out = raw.replace(/^\uFEFF/, "");
  let inStr = false;
  let escaped = false;
  let result = "";
  for (let i = 0; i < out.length; i++) {
    const c = out[i];
    const next = out[i + 1];
    if (inStr) {
      result += c;
      if (escaped) {
        escaped = false;
      } else if (c === "\\") {
        escaped = true;
      } else if (c === '"') {
        inStr = false;
      }
      continue;
    }
    if (c === '"') {
      inStr = true;
      result += c;
    } else if (c === "/" && next === "/") {
      while (i < out.length && out[i] !== "\n") i++;
      result += "\n";
    } else if (c === "/" && next === "*") {
      i += 2;
      while (i < out.length && !(out[i] === "*" && out[i + 1] === "/")) i++;
      i++;
    } else {
      result += c;
    }
  }
  return result;
}

function flattenConfigKeys(obj, prefix = "", out = new Map()) {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return out;
  for (const [k, v] of Object.entries(obj)) {
    const fullKey = prefix ? `${prefix}:${k}` : k;
    if (v !== null && typeof v === "object" && !Array.isArray(v)) {
      flattenConfigKeys(v, fullKey, out);
    } else {
      out.set(fullKey, v);
    }
  }
  return out;
}

function isPlaceholder(val) {
  if (val === null || val === undefined) return false;
  const s = String(val).trim();
  if (s === "") return true;
  return /^(your[-_]|placeholder|changeme|replace[-_]?me|todo|xxx+|<[^>]+>)$/i.test(s);
}

function isHardcodedSecretRisk(key, val) {
  if (typeof val !== "string") return false;
  if (/UseDevelopmentStorage\s*=\s*true/i.test(val)) return false;
  if (isPlaceholder(val)) return false;
  const hasSecretPattern =
    /(AccountKey|SharedAccessKey|Password|Pwd)=[^;\s]{8,}/i.test(val) ||
    /(InstrumentationKey|Endpoint=sb:\/\/|AccountEndpoint=https:\/\/)[^;\s]+(SharedAccessKey|AccountKey)=[^;\s]+/i.test(val);
  const sensitiveKeyName = /(Secret|Password|ApiKey|ConnectionString|PrivateKey|Token)/i.test(key);
  return hasSecretPattern || (sensitiveKeyName && val.length >= 16 && !val.startsWith("https://") && !val.includes("localhost"));
}

function runDotnetEnvAudit(repoPath) {
  const root = path.resolve(repoPath || process.cwd());
  if (!fs.existsSync(root)) {
    return { error: `Directory does not exist: ${root}` };
  }

  const csFiles = walkFiles(root, (_, name) => name.endsWith(".cs"));
  const configFiles = walkFiles(
    root,
    (_, name) =>
      /^appsettings(\.[^.]+)?\.json$/i.test(name) ||
      name.toLowerCase() === "local.settings.json"
  );

  // 1. Scan .cs files for configuration/env keys
  const codeKeys = new Map(); // key -> Set<relPath>
  const addCodeKey = (key, file) => {
    const clean = key.trim();
    if (!clean || clean.length > 120) return;
    if (!codeKeys.has(clean)) codeKeys.set(clean, new Set());
    codeKeys.get(clean).add(path.relative(root, file));
  };

  const patterns = [
    /(?:IConfiguration|Configuration|_config|_configuration|config)\s*\[\s*"([^"]+)"\s*\]/g,
    /\.GetValue<[^>]+>\(\s*"([^"]+)"/g,
    /\.GetSection\(\s*"([^"]+)"\s*\)/g,
    /\.GetConnectionString\(\s*"([^"]+)"\s*\)/g,
    /Environment\.GetEnvironmentVariable\(\s*"([^"]+)"\s*\)/g,
  ];

  for (const file of csFiles) {
    let content;
    try {
      content = fs.readFileSync(file, "utf8");
    } catch {
      continue;
    }
    for (let idx = 0; idx < patterns.length; idx++) {
      const re = new RegExp(patterns[idx].source, "g");
      let m;
      while ((m = re.exec(content)) !== null) {
        const key = idx === 3 ? `ConnectionStrings:${m[1]}` : m[1];
        addCodeKey(key, file);
      }
    }
  }

  // 2. Inspect config JSON files without ever returning raw values
  const allDefinedKeys = new Set();
  const placeholders = [];
  const secretRisks = [];
  const parseErrors = [];
  const inspectedFiles = [];

  for (const file of configFiles) {
    const rel = path.relative(root, file);
    inspectedFiles.push(rel);
    let parsed;
    try {
      const raw = fs.readFileSync(file, "utf8");
      parsed = JSON.parse(stripJsonComments(raw));
    } catch (err) {
      parseErrors.push({ file: rel, error: err.message });
      continue;
    }

    const flat = flattenConfigKeys(parsed);
    // For Azure Functions local.settings.json, Values:* also maps to top-level env vars
    for (const [k, v] of flat.entries()) {
      allDefinedKeys.add(k);
      if (rel.toLowerCase().endsWith("local.settings.json") && k.startsWith("Values:")) {
        allDefinedKeys.add(k.slice("Values:".length));
      }
      if (isPlaceholder(v)) {
        placeholders.push({ file: rel, key: k });
      }
      if (isHardcodedSecretRisk(k, v)) {
        secretRisks.push({ file: rel, key: k, note: "Looks like a non-placeholder credential or connection string" });
      }
    }
  }

  // 3. Undocumented keys
  const ignoredRuntimeKeys = new Set(["ASPNETCORE_ENVIRONMENT", "DOTNET_ENVIRONMENT", "PATH", "HOME", "PORT"]);
  const undocumented = [];
  for (const [k, files] of codeKeys.entries()) {
    if (ignoredRuntimeKeys.has(k)) continue;
    const existsExact = allDefinedKeys.has(k);
    const existsPrefix = Array.from(allDefinedKeys).some((dk) => dk.startsWith(`${k}:`));
    if (!existsExact && !existsPrefix) {
      undocumented.push({ key: k, referencedIn: Array.from(files).slice(0, 5) });
    }
  }

  // 4. .gitignore check
  const gitignorePath = path.join(root, ".gitignore");
  const gitignoreWarnings = [];
  let gitignoreText = "";
  if (fs.existsSync(gitignorePath)) {
    gitignoreText = fs.readFileSync(gitignorePath, "utf8");
  }
  const hasLocalSettings = inspectedFiles.some((f) => f.toLowerCase().endsWith("local.settings.json"));
  if (hasLocalSettings && !/local\.settings\.json/i.test(gitignoreText)) {
    gitignoreWarnings.push("local.settings.json exists in repo but is not listed in .gitignore");
  }
  const hasDevAppSettings = inspectedFiles.some((f) => /appsettings\.Development\.json$/i.test(f));
  if (hasDevAppSettings && !/appsettings\.\*\.json|appsettings\.Development\.json/i.test(gitignoreText)) {
    gitignoreWarnings.push("appsettings.Development.json exists; ensure secrets use dotnet user-secrets rather than committing credentials");
  }

  return {
    root,
    zeroLeakInvariant: "Raw config/secret values were evaluated in memory and discarded.",
    csFilesScanned: csFiles.length,
    configFilesInspected: inspectedFiles,
    summary: {
      undocumentedCount: undocumented.length,
      placeholderCount: placeholders.length,
      secretRiskCount: secretRisks.length,
      gitignoreWarningCount: gitignoreWarnings.length,
      parseErrorCount: parseErrors.length,
    },
    issues: {
      undocumented,
      placeholders,
      secretRisks,
      gitignoreWarnings,
      parseErrors,
    },
  };
}

function runCommand(cmd, args, cwd, timeoutMs = 120000) {
  const start = Date.now();
  const res = spawnSync(cmd, args, {
    cwd,
    encoding: "utf8",
    timeout: timeoutMs,
    windowsHide: true,
  });
  const durationMs = Date.now() - start;
  const combined = `${res.stdout || ""}\n${res.stderr || ""}`.trim();
  const lines = combined ? combined.split(/\r?\n/) : [];
  const excerpt = redactSecrets(lines.slice(-25).join("\n"));
  return {
    ok: res.status === 0,
    exitCode: res.status,
    durationMs,
    error: res.error ? res.error.message : undefined,
    excerpt,
  };
}

function runDotnetGate({ repoPath, target, includeFormat = false, includeTest = true, restore = true }) {
  const root = path.resolve(repoPath || process.cwd());
  if (!fs.existsSync(root)) {
    return { error: `Directory does not exist: ${root}` };
  }

  let resolvedTarget = target;
  if (!resolvedTarget) {
    const slns = walkFiles(root, (_, name) => /\.(sln|slnx)$/i.test(name), 10);
    if (slns.length > 0) {
      resolvedTarget = path.relative(root, slns[0]);
    } else {
      const csprojs = walkFiles(root, (_, name) => name.endsWith(".csproj"), 10);
      if (csprojs.length > 0) {
        resolvedTarget = path.relative(root, csprojs[0]);
      }
    }
  }

  const gates = [];
  const buildArgs = ["build"];
  if (resolvedTarget) buildArgs.push(resolvedTarget);
  if (!restore) buildArgs.push("--no-restore");
  buildArgs.push("--verbosity", "minimal");

  const buildRes = runCommand("dotnet", buildArgs, root, 180000);
  gates.push({ name: "dotnet-build", command: `dotnet ${buildArgs.join(" ")}`, ...buildRes });

  if (includeTest) {
    if (!buildRes.ok) {
      gates.push({ name: "dotnet-test", status: "skipped", reason: "Skipped because dotnet build failed" });
    } else {
      const testArgs = ["test"];
      if (resolvedTarget) testArgs.push(resolvedTarget);
      testArgs.push("--no-build", "--verbosity", "minimal");
      const testRes = runCommand("dotnet", testArgs, root, 180000);
      gates.push({ name: "dotnet-test", command: `dotnet ${testArgs.join(" ")}`, ...testRes });
    }
  }

  if (includeFormat) {
    const fmtArgs = ["format"];
    if (resolvedTarget) fmtArgs.push(resolvedTarget);
    fmtArgs.push("--verify-no-changes", "--verbosity", "minimal");
    const fmtRes = runCommand("dotnet", fmtArgs, root, 120000);
    gates.push({ name: "dotnet-format", command: `dotnet ${fmtArgs.join(" ")}`, ...fmtRes });
  }

  const allPassed = gates.every((g) => g.ok === true || g.status === "skipped");
  return {
    root,
    target: resolvedTarget || "(default cwd)",
    allPassed,
    gates,
  };
}

function extractXmlTag(xml, tag) {
  const m = xml.match(new RegExp(`<${tag}>([^<]+)</${tag}>`, "i"));
  return m ? m[1].trim() : null;
}

function runDotnetVersionAudit(repoPath) {
  const root = path.resolve(repoPath || process.cwd());
  if (!fs.existsSync(root)) {
    return { error: `Directory does not exist: ${root}` };
  }

  const projectFiles = walkFiles(
    root,
    (_, name) => name.endsWith(".csproj") || name.toLowerCase() === "directory.build.props"
  );

  const projects = projectFiles.map((file) => {
    const xml = fs.readFileSync(file, "utf8");
    return {
      file: path.relative(root, file),
      targetFramework: extractXmlTag(xml, "TargetFramework") || extractXmlTag(xml, "TargetFrameworks"),
      version: extractXmlTag(xml, "Version"),
      assemblyVersion: extractXmlTag(xml, "AssemblyVersion"),
      fileVersion: extractXmlTag(xml, "FileVersion"),
    };
  });

  const versions = new Set(projects.map((p) => p.version).filter(Boolean));
  let changelogLatest = null;
  const changelogPath = path.join(root, "CHANGELOG.md");
  if (fs.existsSync(changelogPath)) {
    const cl = fs.readFileSync(changelogPath, "utf8");
    const m = cl.match(/^##\s+\[?([0-9]+\.[0-9]+\.[0-9]+[^\s\]]*)\]?/m);
    if (m) changelogLatest = m[1];
  }

  let latestGitTag = null;
  const tagRes = spawnSync("git", ["describe", "--tags", "--abbrev=0"], { cwd: root, encoding: "utf8", windowsHide: true });
  if (tagRes.status === 0 && tagRes.stdout) {
    latestGitTag = tagRes.stdout.trim();
  }

  const driftDetected =
    versions.size > 1 ||
    (changelogLatest && versions.size === 1 && !versions.has(changelogLatest));

  return {
    root,
    projects,
    changelogLatest,
    latestGitTag,
    distinctVersions: Array.from(versions),
    driftDetected,
  };
}

function checkPortOpen(port, host = "127.0.0.1", timeoutMs = 400) {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;
    const done = (open) => {
      if (!settled) {
        settled = true;
        socket.destroy();
        resolve(open);
      }
    };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => done(true));
    socket.once("timeout", () => done(false));
    socket.once("error", () => done(false));
    socket.connect(port, host);
  });
}

function checkCliAvailable(cmd, args = ["--version"]) {
  const res = spawnSync(cmd, args, { encoding: "utf8", timeout: 5000, windowsHide: true });
  if (res.error) return { installed: false };
  return {
    installed: res.status === 0,
    version: (res.stdout || res.stderr || "").trim().split(/\r?\n/)[0] || "unknown",
  };
}

async function runDotnetEfAzureCheck(repoPath) {
  const root = path.resolve(repoPath || process.cwd());
  if (!fs.existsSync(root)) {
    return { error: `Directory does not exist: ${root}` };
  }

  const csprojs = walkFiles(root, (_, name) => name.endsWith(".csproj"));
  const efProjects = [];
  const azurePackages = new Set();

  for (const file of csprojs) {
    const xml = fs.readFileSync(file, "utf8");
    const hasEf = /Microsoft\.EntityFrameworkCore/i.test(xml);
    if (hasEf) efProjects.push(path.relative(root, file));
    const pkgMatches = xml.matchAll(/Include="(Azure\.[^"]+|Microsoft\.Azure\.[^"]+)"/gi);
    for (const m of pkgMatches) azurePackages.add(m[1]);
  }

  const migrationFiles = walkFiles(root, (full) => /[\\/]Migrations[\\/].+\.cs$/i.test(full));
  const bicepFiles = walkFiles(root, (_, name) => name.endsWith(".bicep"));
  const funcHostFiles = walkFiles(root, (_, name) => name.toLowerCase() === "host.json");

  const [azuriteBlobOpen, azuriteQueueOpen, azuriteTableOpen, mssqlOpen, postgresOpen] = await Promise.all([
    checkPortOpen(10000),
    checkPortOpen(10001),
    checkPortOpen(10002),
    checkPortOpen(1433),
    checkPortOpen(5432),
  ]);

  return {
    root,
    projectSignals: {
      efCoreProjects: efProjects,
      efMigrationFileCount: migrationFiles.length,
      azureFunctionHostFiles: funcHostFiles.map((f) => path.relative(root, f)),
      bicepFiles: bicepFiles.map((f) => path.relative(root, f)),
      azureNuGetPackages: Array.from(azurePackages),
    },
    localTools: {
      dotnet: checkCliAvailable("dotnet", ["--version"]),
      dotnetEf: checkCliAvailable("dotnet", ["ef", "--version"]),
      azureCli: checkCliAvailable("az", ["version", "--output", "tsv"]),
      azureFunctionsCoreTools: checkCliAvailable("func", ["--version"]),
      azurite: checkCliAvailable("azurite", ["--version"]),
    },
    localEmulatorsAndDbPorts: {
      azuriteBlob_10000: azuriteBlobOpen,
      azuriteQueue_10001: azuriteQueueOpen,
      azuriteTable_10002: azuriteTableOpen,
      sqlServer_1433: mssqlOpen,
      postgres_5432: postgresOpen,
    },
  };
}

const TOOLS = [
  {
    name: "dotnet_env_audit",
    description:
      "Zero-leak .NET & Azure configuration/secrets auditor. Scans .cs files (IConfiguration, GetValue, GetSection, GetConnectionString, Environment.GetEnvironmentVariable) and compares against appsettings*.json and local.settings.json without exposing raw secret values.",
    inputSchema: {
      type: "object",
      properties: {
        repoPath: {
          type: "string",
          description: "Absolute or relative path to the C#/.NET repository root. Defaults to current working directory.",
        },
      },
    },
  },
  {
    name: "dotnet_gate",
    description:
      "Empirical .NET verification gate. Auto-discovers .sln/.slnx/.csproj and runs dotnet build, dotnet test, and optionally dotnet format --verify-no-changes, returning pass/fail status and secret-redacted failure excerpts.",
    inputSchema: {
      type: "object",
      properties: {
        repoPath: {
          type: "string",
          description: "Path to the .NET repository root. Defaults to current working directory.",
        },
        target: {
          type: "string",
          description: "Optional specific .sln, .slnx, or .csproj path relative to repoPath.",
        },
        includeTest: {
          type: "boolean",
          description: "Run dotnet test --no-build after build succeeds (default: true).",
        },
        includeFormat: {
          type: "boolean",
          description: "Run dotnet format --verify-no-changes (default: false).",
        },
        restore: {
          type: "boolean",
          description: "Allow NuGet restore during dotnet build (default: true).",
        },
      },
    },
  },
  {
    name: "dotnet_version_audit",
    description:
      "Audits <Version>, <AssemblyVersion>, <FileVersion>, and <TargetFramework> across all .csproj and Directory.Build.props files, comparing with CHANGELOG.md and latest git tag to detect version drift.",
    inputSchema: {
      type: "object",
      properties: {
        repoPath: {
          type: "string",
          description: "Path to the .NET repository root. Defaults to current working directory.",
        },
      },
    },
  },
  {
    name: "dotnet_ef_azure_check",
    description:
      "Inspects EF Core projects/migrations, Azure Functions (host.json), Bicep files, Azure NuGet packages, installed local CLIs (dotnet, dotnet-ef, az, func, azurite), and active local emulator/DB ports (Azurite 10000-10002, SQL 1433, Postgres 5432).",
    inputSchema: {
      type: "object",
      properties: {
        repoPath: {
          type: "string",
          description: "Path to the .NET repository root. Defaults to current working directory.",
        },
      },
    },
  },
];

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + "\n");
}

async function handleRequest(req) {
  const { id, method, params } = req;
  if (method === "initialize") {
    send({
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: params?.protocolVersion || "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: SERVER_INFO,
      },
    });
    return;
  }

  if (method === "notifications/initialized" || method === "ping") {
    if (id !== undefined) send({ jsonrpc: "2.0", id, result: {} });
    return;
  }

  if (method === "tools/list") {
    send({ jsonrpc: "2.0", id, result: { tools: TOOLS } });
    return;
  }

  if (method === "tools/call") {
    const toolName = params?.name;
    const args = params?.arguments || {};
    let payload;
    try {
      if (toolName === "dotnet_env_audit") {
        payload = runDotnetEnvAudit(args.repoPath);
      } else if (toolName === "dotnet_gate") {
        payload = runDotnetGate(args);
      } else if (toolName === "dotnet_version_audit") {
        payload = runDotnetVersionAudit(args.repoPath);
      } else if (toolName === "dotnet_ef_azure_check") {
        payload = await runDotnetEfAzureCheck(args.repoPath);
      } else {
        send({
          jsonrpc: "2.0",
          id,
          error: { code: -32601, message: `Unknown tool: ${toolName}` },
        });
        return;
      }

      send({
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
        },
      });
    } catch (err) {
      send({
        jsonrpc: "2.0",
        id,
        result: {
          isError: true,
          content: [{ type: "text", text: `Tool error: ${err.message}` }],
        },
      });
    }
    return;
  }

  if (id !== undefined) {
    send({
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    });
  }
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  try {
    const req = JSON.parse(trimmed);
    handleRequest(req);
  } catch (err) {
    process.stderr.write(`Invalid JSON-RPC input: ${err.message}\n`);
  }
});
