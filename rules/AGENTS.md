# C# / .NET & Azure Development Rules

- **Zero-Leak Configuration & Secrets**: Never read or print raw secret values from `local.settings.json`, `appsettings.*.json`, `.env*`, or `.NET User Secrets` (`secrets.json`) directly into chat or logs. Use the `dotnet_env_audit` MCP tool to inspect configuration keys and detect missing/placeholder/risky values safely.
- **Local Secrets & Emulators**: Prefer `dotnet user-secrets` for local ASP.NET Core secrets and `UseDevelopmentStorage=true` (Azurite) for local Azure Storage instead of committing real connection strings.
- **Empirical Verification**: Never claim a C#/.NET change builds, formats cleanly, or passes tests without running `dotnet_gate` (or `dotnet build` / `dotnet test`) after the final edit.
- **Async & Cancellation**: Propagate `CancellationToken` through async controllers, Minimal API endpoints, background services, and EF Core / Azure SDK calls.
- **Configuration Binding**: Prefer strongly-typed `IOptions<T>` / `IOptionsSnapshot<T>` with validation (`ValidateDataAnnotations` / `ValidateOnStart`) over scattered magic-string `IConfiguration["..."]` lookups.
- **EF Core Hygiene**: Use `.AsNoTracking()` on read-only queries, avoid N+1 lazy loading, and review generated EF Core migrations before applying them.
