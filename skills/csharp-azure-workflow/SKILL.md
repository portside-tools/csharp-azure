---
name: csharp-azure-workflow
description: >-
  End-to-end C# / .NET & Azure development workflow using the csharp-azure-tools
  MCP server: zero-leak appsettings/local.settings audits, dotnet build/test/format
  gates, csproj version drift checks, EF Core migrations, and Azurite/Azure CLI workflows.
---

# C# / .NET & Azure Workflow

Use this skill when working in a C# / .NET repository (ASP.NET Core Web API, Minimal APIs, Azure Functions, Worker Services, EF Core, or Class Libraries).

## 1. Session Start & Readiness Check

1. Call `dotnet_ef_azure_check` on the workspace root to discover:
   - EF Core projects and migration count
   - Azure Functions (`host.json`), Bicep (`*.bicep`), and Azure SDK NuGet packages
   - Installed CLIs (`dotnet`, `dotnet-ef`, `az`, `func`, `azurite`) and active local emulator/DB ports (`10000`–`10002` for Azurite, `1433` for SQL Server, `5432` for Postgres)
2. Call `dotnet_env_audit` to check for undocumented `IConfiguration` / `Environment.GetEnvironmentVariable` keys, placeholder values, hardcoded secret risks, and `.gitignore` gaps—**without ever reading raw secrets into context**.

## 2. Configuration & Secrets Hygiene

- **ASP.NET Core / Worker Services**:
  - Keep non-secret defaults in `appsettings.json` and `appsettings.Development.json`.
  - Store local secrets with `dotnet user-secrets init` and `dotnet user-secrets set "<Key>" "<Value>"`.
  - Bind configuration via strongly-typed options (`services.AddOptions<MyOptions>().BindConfiguration("MySection").ValidateDataAnnotations().ValidateOnStart()`).
- **Azure Functions**:
  - Keep `local.settings.json` gitignored (verify with `dotnet_env_audit`).
  - Use `"AzureWebJobsStorage": "UseDevelopmentStorage=true"` with Azurite for local Blob/Queue/Table triggers.

## 3. EF Core Migrations Workflow

1. Create a migration:
   ```powershell
   dotnet ef migrations add <MigrationName> --project <DataProject> --startup-project <StartupProject>
   ```
2. Review the generated `Up` and `Down` methods before applying.
3. Apply locally:
   ```powershell
   dotnet ef database update --project <DataProject> --startup-project <StartupProject>
   ```
4. For Azure SQL / production CI pipelines, generate an idempotent SQL script:
   ```powershell
   dotnet ef migrations script --idempotent --output artifacts/migrate.sql --project <DataProject> --startup-project <StartupProject>
   ```

## 4. Pre-Handoff Verification Gate

Before finishing any task or claiming code compiles/passes:

1. Run `dotnet_gate` (with `includeTest: true`, and `includeFormat: true` when formatting rules are enforced).
2. Run `dotnet_env_audit` if any `IConfiguration` lookups or `appsettings*.json` / `local.settings.json` files were touched.
3. Run `dotnet_version_audit` before tagging a release to verify `.csproj` / `Directory.Build.props` `<Version>` aligns with `CHANGELOG.md` and git tags.
