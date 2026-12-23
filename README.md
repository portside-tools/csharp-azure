<p align="center">
  <img src="assets/csharp-azure-pixel.svg" alt="csharp-azure" width="112" height="112" />
</p>

# csharp-azure — C# / .NET & Azure DevKit, MCP Server & Skill Bundle

[![.NET](https://img.shields.io/badge/.NET-8%20%7C%209%20%7C%2010-512BD4?style=flat&logo=dotnet&logoColor=white)](https://dotnet.microsoft.com/)
[![Azure](https://img.shields.io/badge/Azure-Functions%20%7C%20Bicep%20%7C%20Azurite-0078D4?style=flat&logo=microsoftazure&logoColor=white)](https://azure.microsoft.com/)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D20-339933?style=flat&logo=node.js&logoColor=white)](https://nodejs.org/)
[![MCP](https://img.shields.io/badge/MCP-Stdio_Server-111111?style=flat&logo=modelcontextprotocol&logoColor=white)](https://modelcontextprotocol.io/)
[![Agent-Agnostic](https://img.shields.io/badge/Agents-Antigravity_%7C_Claude_%7C_Cursor-6C47FF?style=flat)](https://modelcontextprotocol.io/)

An agent-agnostic **Antigravity Plugin, zero-dependency MCP server, Skill, and Rule bundle** for C# / .NET and Azure development — providing zero-leak `appsettings*.json` / `local.settings.json` audits, empirical `dotnet` build/test/format gates, `.csproj` version drift checks, and EF Core / Azurite readiness checks.

---

## Why It Exists

When humans and AI coding agents build C# / .NET and Azure services:
- Reading `appsettings.Development.json` or Azure Functions `local.settings.json` directly leaks connection strings and API keys into agent context windows.
- `IConfiguration["..."]` and `Environment.GetEnvironmentVariable(...)` keys silently drift out of `appsettings.json` or `.gitignore`.
- Agents sometimes claim a C# change compiles or passes tests without empirically running `dotnet build`, `dotnet test`, and `dotnet format`.
- `<Version>` across multi-project `.csproj` / `Directory.Build.props` files drifts out of sync with `CHANGELOG.md` and git tags.

`csharp-azure` turns these into deterministic MCP tool calls paired with always-on C#/.NET & Azure guardrails.

---

## Core Design

- **Zero-Leak Config & Secrets Guard (`dotnet_env_audit`)**:
  - Statically scans `.cs` files for `IConfiguration[...]`, `.GetValue<T>(...)`, `.GetSection(...)`, `.GetConnectionString(...)`, and `Environment.GetEnvironmentVariable(...)`.
  - Inspects `appsettings*.json` and Azure Functions `local.settings.json` in memory and discards raw values before returning JSON (**Zero-Leak Invariant**).
  - Flags `undocumented` keys, `placeholder` values, `secretRisks` (non-emulator connection strings/keys), and `.gitignore` gaps.
- **Empirical Verification Gate (`dotnet_gate`)**:
  - Auto-discovers `.sln` / `.slnx` / `.csproj` and runs `dotnet build`, `dotnet test --no-build`, and optional `dotnet format --verify-no-changes` with secret-redacted failure excerpts.
- **Version Drift Audit (`dotnet_version_audit`)**:
  - Reads `<Version>`, `<AssemblyVersion>`, `<FileVersion>`, and `<TargetFramework>` across `.csproj` and `Directory.Build.props`, comparing against `CHANGELOG.md` and the latest git tag.
- **EF Core & Local Azure Readiness (`dotnet_ef_azure_check`)**:
  - Inspects EF Core projects/migrations, Azure Functions (`host.json`), Bicep (`*.bicep`), Azure SDK NuGet packages, installed local CLIs (`dotnet`, `dotnet-ef`, `az`, `func`, `azurite`), and active local ports (`10000`–`10002` Azurite, `1433` SQL Server, `5432` Postgres).

---

## MCP Tools

| Tool | When to Call | What It Returns |
|---|---|---|
| `dotnet_env_audit` | After editing `IConfiguration` lookups or `appsettings*.json` / `local.settings.json` | Zero-leak audit with counts, `undocumented`, `placeholders`, `secretRisks`, and `.gitignore` warnings |
| `dotnet_gate` | Before finishing a task or claiming code compiles/passes | Pass/fail status, duration, and secret-redacted failure excerpts for `build`, `test`, and `format` |
| `dotnet_version_audit` | Before tagging a release | Per-project `<Version>` / `<TargetFramework>` inventory, `CHANGELOG.md` version, git tag, and drift flag |
| `dotnet_ef_azure_check` | At session start or when debugging local EF Core / Azure emulators | EF Core & Azure signals, installed CLI versions, and active local DB/Azurite port checks |

---

## Setup

### Antigravity Plugin (Portable, Zero Path Edits)

Clone directly into your Antigravity plugins directory on any OS (requires **Node.js >= 20** and **.NET SDK**; zero `npm install` needed):

```bash
# macOS / Linux
git clone https://github.com/portside-tools/csharp-azure.git ~/.gemini/config/plugins/csharp-azure
```

```powershell
# Windows (PowerShell)
git clone https://github.com/portside-tools/csharp-azure.git "$env:USERPROFILE\.gemini\config\plugins\csharp-azure"
```

`mcp_config.json` uses the portable relative path `server/index.mjs`, so no machine-specific path edits are required.

---

## Included Skill & Rules

- **Skill (`skills/csharp-azure-workflow/SKILL.md`)**: Step-by-step workflow for session readiness, `dotnet user-secrets`, Azurite local storage, EF Core migrations (`dotnet ef`), and pre-handoff verification.
- **Rules (`rules/AGENTS.md`)**: Always-on guardrails for zero-leak configuration, empirical `dotnet_gate` verification, `CancellationToken` propagation, `IOptions<T>` binding, and EF Core `.AsNoTracking()`.
