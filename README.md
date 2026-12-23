# C# & Azure DevKit (`csharp-azure`)

An internal Antigravity plugin bundling an **MCP server** (`csharp-azure-tools`), **Workflow Skill** (`csharp-azure-workflow`), and **Always-On Rules** for C# / .NET and Azure development.

## Included Components

- **MCP Server (`csharp-azure-tools`)** — Zero-dependency Node.js (`>=20`) stdio server:
  - `dotnet_env_audit`: Zero-leak configuration & secrets drift guard for `.cs` (`IConfiguration`, `GetValue`, `GetSection`, `GetConnectionString`, `Environment.GetEnvironmentVariable`), `appsettings*.json`, and `local.settings.json`.
  - `dotnet_gate`: Empirical `dotnet build`, `dotnet test`, and `dotnet format --verify-no-changes` runner with secret-redacted failure excerpts.
  - `dotnet_version_audit`: Checks `<Version>`, `<AssemblyVersion>`, `<FileVersion>`, and `<TargetFramework>` across `.csproj` and `Directory.Build.props` against `CHANGELOG.md` and git tags.
  - `dotnet_ef_azure_check`: Inspects EF Core migrations, Azure Functions (`host.json`), Bicep files, Azure NuGet packages, local CLIs (`dotnet`, `dotnet-ef`, `az`, `func`, `azurite`), and local emulator/DB ports.
- **Skill (`csharp-azure-workflow`)**: Guided workflows for session readiness, `dotnet user-secrets`, Azurite, EF Core migrations, and pre-handoff verification.
- **Rules (`rules/AGENTS.md`)**: Always-on guardrails for zero-leak secrets, empirical `dotnet_gate` verification, `CancellationToken` propagation, `IOptions<T>`, and EF Core `AsNoTracking()`.
