# C#/.NET & Azure Rules
- Never print raw secrets from `appsettings*.json`, `local.settings.json`, `.env*`, or `secrets.json`; use `dotnet_env_audit`.
- Use `dotnet user-secrets` and `UseDevelopmentStorage=true` (Azurite) locally.
- Run `dotnet_gate` after the final edit before claiming build/test/format pass.
- Propagate `CancellationToken` in async APIs, EF Core, and Azure SDK calls.
- Bind config via validated `IOptions<T>` instead of raw `IConfiguration["..."]`.
- Use EF Core `.AsNoTracking()` for read-only queries; review migrations before applying.
