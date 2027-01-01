# Desktop: WPF Security, Data Access & Release

Load with `desktop-wpf.md` when the change connects straight to a shared database, or touches tokens,
logging or crash setup, config, packaging, updates, process launching, XAML loading, WebView2 or
pipes, and for any security review of the app.

## Table of contents
- [5. Direct database access (internal tools only)](#5-direct-database-access-internal-tools-only)
- [7. Tokens and secret storage](#7-tokens-and-secret-storage)
- [8. Logging and crash handling](#8-logging-and-crash-handling)
- [9. Config, packaging and release](#9-config-packaging-and-release)
- [10. Desktop security](#10-desktop-security)
- [13. OWASP Desktop App Security Top 10 mapping](#13-owasp-desktop-app-security-top-10-mapping)
- [Flags](#flags)

---

## 5. Direct database access (internal tools only)

A WPF app may open EF Core connections straight to a shared PostgreSQL or SQL
Server **only** when all of these hold; otherwise it goes through an API (`desktop-wpf.md` §4):
- it's an internal tool used by staff on a trusted network (office LAN or VPN), never shipped to customers or the public;
- the database can enforce who may do what, per user (below);
- the threat model records the choice (`security-threat-model-and-tests.md` §1).

**The client is untrusted.** Anyone with the app can read its binary and
config, attach a debugger, or connect to the database with another tool using
the same credentials. So the rules a backend would enforce in a service move
into the database:

- **One database login per person**, never a shared service account:
  - SQL Server: Windows/Integrated authentication (`Integrated Security=true`), or Entra ID authentication for Azure SQL.
  - PostgreSQL: Kerberos (SSPI/GSSAPI) where machines are domain-joined; otherwise a per-user password typed at login, kept in memory for the session and never written to disk.
- **No password in `appsettings.json`, the registry, a settings file or the binary.** The shipped connection string names the host and database only.
- **Authorization lives in the database:** least-privilege roles mapped from groups, `GRANT`s on the tables, views or functions each role needs (no `db_owner`, no superuser, no DDL rights), and row-level security where rows belong to users or teams. Anything the app hides in the UI but the role can still do is not access control (`security-web-api.md` A01).
- **TLS is required and verified:** `SSL Mode=VerifyFull` (Npgsql) or `Encrypt=Strict` (Microsoft.Data.SqlClient). Never `TrustServerCertificate=true` outside a local dev database.
- **The app never migrates a shared database.** No `Database.Migrate()`, `EnsureCreated()` or schema-changing SQL at startup: user logins have no DDL rights anyway. Schema changes are EF Core migrations kept in the repo and applied as a deliberate release step (a migration bundle run by someone with DDL rights), following `backend-database.md` and the Environment Restrictions: the agent never applies them to anything but a local database.
- **Schema check at startup:** the app compares its migrations with the database's (`GetPendingMigrationsAsync`, and applied migrations it doesn't know about). On a mismatch it explains whether the app or the database is out of date and stops, rather than running against a schema it doesn't match.
- **One `DbContext` per unit of work:** `AddDbContextFactory<T>()`, and each repository method does `await using var db = await factory.CreateDbContextAsync(ct);`. Never a context held by a window or a singleton for the app's lifetime: its change tracker grows, goes stale, and isn't thread-safe.
- **Queries and tables** follow `backend-database.md` and the EF Core rules in `backend-architecture.md` and `backend-aspnet.md` §2: parameterized queries only (`FromSql` with interpolation, never `FromSqlRaw` with concatenation), `AsNoTracking` for reads, explicit transactions for multi-row changes.
- **Business events** a direct-DB app records go in the same `SaveChanges` as the write (`product-analytics.md` §3).

## 7. Tokens and secret storage

- **Refresh tokens** are stored with **DPAPI** (`ProtectedData.Protect`, `DataProtectionScope.CurrentUser`; package `System.Security.Cryptography.ProtectedData`) in `%LOCALAPPDATA%\<App>\`, through a `TokenStore`. The file can't be decrypted by another Windows user or on another machine. It can be read by malware running as the same user, which is the accepted desktop threat model.
- **Entra ID sign-in** uses MSAL with the WAM broker (`Microsoft.Identity.Client.Broker`) and MSAL's own token cache, instead of a hand-rolled `TokenStore`.
- **Access tokens are held in memory only.** Clear both tokens on logout, on refresh failure, and when the server revokes the session.
- **Never** plain JSON, `Properties.Settings`, the registry, SQLite or an environment variable for tokens or passwords.
- **Nothing secret ships in the app.** .NET assemblies decompile to readable C#, and `appsettings.json` sits in the install folder. API keys, client secrets, database passwords and signing keys stay out of both (`security-errors-logging.md` §8). Secrets the app needs come from the server after login.
- **No sensitive data in** logs, the clipboard (clear it after a timeout if the app copies a secret), window titles, or crash dialogs.

```csharp
// Core/Auth/TokenStore.cs — DPAPI binds the file to this Windows user on this machine
public sealed class TokenStore(AppPaths paths)
{
    private static readonly byte[] Purpose = "refresh_token.v1"u8.ToArray();   // separates uses; not a secret

    public void SaveRefreshToken(string token)
    {
        var cipher = ProtectedData.Protect(Encoding.UTF8.GetBytes(token), Purpose, DataProtectionScope.CurrentUser);
        File.WriteAllBytes(paths.RefreshTokenFile, cipher);
    }

    public string? ReadRefreshToken()
    {
        if (!File.Exists(paths.RefreshTokenFile)) return null;
        try
        {
            var plain = ProtectedData.Unprotect(File.ReadAllBytes(paths.RefreshTokenFile), Purpose, DataProtectionScope.CurrentUser);
            return Encoding.UTF8.GetString(plain);
        }
        catch (CryptographicException)
        {
            Clear();                         // copied from another user or machine, or the profile was reset
            return null;
        }
    }

    public void Clear() => File.Delete(paths.RefreshTokenFile);
}
```

## 8. Logging and crash handling

- **`ILogger<T>` everywhere**, in the style of `backend-aspnet.md` §3: source-generated `[LoggerMessage]` methods in one static partial class per feature (the house analyzer settings make plain `LogInformation` calls a CA1848 error), **snake_case** placeholders with CA1727 suppressed in `.editorconfig`, event names in the `<area>.<action>.<outcome>` style of `backend-logging.md` §1 (`orders.search.completed {result_count}`), and redaction configured in the pipeline.
- **Serilog is the provider** (`Serilog.Extensions.Hosting`, `Serilog.Sinks.File`, `Serilog.Formatting.Compact`), because a desktop app has no console to read: compact JSON (`.clef`) files in `%LOCALAPPDATA%\<App>\logs`, rolling daily, a size cap per file and a retained-file limit, so logs never fill a disk. Level from config; `Information` by default, `Warning` for `Microsoft.*`.
- **Unhandled errors** go through one place, `CrashHandling.Attach`: `Application.DispatcherUnhandledException`, `AppDomain.CurrentDomain.UnhandledException` and `TaskScheduler.UnobservedTaskException`. Each logs at `Critical` with the exception, shows a plain dialog ("Something went wrong and the app needs to close. Details were saved to <log folder>."), and shuts down. An unknown state is not safe to keep running. Expected failures (network, validation, a rejected save) never get here: they are `ApiResult` failures shown in the screen.
- **Never log:** tokens, passwords, connection strings, full request or response bodies, file contents, or personal data (`security-errors-logging.md` §7). `EnableSensitiveDataLogging()` only in a Debug build against a local database.
- **Sharing logs:** a "Copy diagnostics" or "Open log folder" action in the About or Help screen, so a user can attach them to a bug report. Logs never upload by themselves unless the tracking plan and privacy notice say so (`product-analytics.md`).

```csharp
// Core/Logging/LoggingRegistration.cs
services.AddSerilog((sp, lc) => lc
    .MinimumLevel.Information()
    .MinimumLevel.Override("Microsoft", LogEventLevel.Warning)
    .Enrich.FromLogContext()
    .WriteTo.File(
        new CompactJsonFormatter(),
        Path.Combine(sp.GetRequiredService<AppPaths>().LogsFolder, "app-.clef"),
        rollingInterval: RollingInterval.Day,
        fileSizeLimitBytes: 10 * 1024 * 1024,
        rollOnFileSizeLimit: true,
        retainedFileCountLimit: 14));
```

## 9. Config, packaging and release

**Config.**
- `appsettings.json` (copied to the output folder) holds **non-secret** settings only (`Api:BaseUrl`, `Updates:FeedUrl`, `ENVIRONMENT`, feature flags), bound to options classes with `.ValidateDataAnnotations().ValidateOnStart()` (`tooling-and-config.md` §6). It's committed and it ships, so nothing in it is secret.
- Per-environment builds use `appsettings.<Environment>.json` selected at build or by `DOTNET_ENVIRONMENT` on dev machines; a released app is always `Production`.
- User preferences are separate (`desktop-wpf.md` §6) and never mix with app config.

**Project setup** (rest in `tooling-apps.md` §12):

```xml
<!-- src/<App>/<App>.csproj -->
<PropertyGroup>
  <OutputType>WinExe</OutputType>
  <TargetFramework>net10.0-windows</TargetFramework>
  <UseWPF>true</UseWPF>
  <ApplicationManifest>app.manifest</ApplicationManifest>   <!-- <dpiAwareness>PerMonitorV2</dpiAwareness> -->
  <StartupObject>Contoso.Inventory.App</StartupObject>       <!-- the custom Main in desktop-wpf.md §2 -->
</PropertyGroup>
<ItemGroup>
  <ApplicationDefinition Remove="App.xaml" />
  <Page Include="App.xaml" />
  <None Update="appsettings.json" CopyToOutputDirectory="PreserveNewest" />
</ItemGroup>
```

**Packaging and updates with Velopack.**
- `VelopackApp.Build().Run()` is the **first line of `Main`** (`desktop-wpf.md` §2), before WPF or the host start: Velopack may apply an update, run an install hook and exit there.
- Publish **self-contained** for the target runtime (`dotnet publish -c Release --self-contained -r win-x64 -o publish`), then `vpk pack --packId <App> --packVersion <version> --packDir publish`. `vpk` is a **local dotnet tool** pinned in `.config/dotnet-tools.json` at the **same version** as the `Velopack` NuGet package.
- **Code signing is required for every release:** pass the signing options to `vpk pack` (`--signParams` for signtool, or `--azureTrustedSignFile` for Azure Trusted Signing; check `vpk pack -h` for the installed version). Certificates and passwords come from CI secrets, never the repo.
- **The update feed is HTTPS only**, its URL comes from config, and only CI publishes to it. Updates check in the background and ask before restarting; a user in the middle of an edit is never restarted from under it.
- `UpdateManager.IsInstalled` is false in a dev build run from Visual Studio: the update service does nothing then.

```csharp
// Core/Updates/UpdateService.cs
public sealed class UpdateService(IOptions<UpdateOptions> options, ILogger<UpdateService> log)
{
    private readonly UpdateManager _manager = new(options.Value.FeedUrl);
    private UpdateInfo? _ready;

    public async Task<bool> DownloadIfAvailableAsync()
    {
        if (!_manager.IsInstalled) return false;                 // running from a dev build
        var update = await _manager.CheckForUpdatesAsync().ConfigureAwait(false);
        if (update is null) return false;
        await _manager.DownloadUpdatesAsync(update).ConfigureAwait(false);
        UpdateLog.DownloadCompleted(log, update.TargetFullRelease.Version.ToString());
        _ready = update;
        return true;
    }

    public void ApplyAndRestart()                                // called after the user agrees
    {
        if (_ready is not null) _manager.ApplyUpdatesAndRestart(_ready);
    }
}

public static partial class UpdateLog
{
    [LoggerMessage(EventId = 9001, EventName = "updates.download.completed", Level = LogLevel.Information,
        Message = "updates.download.completed {version}")]
    public static partial void DownloadCompleted(ILogger logger, string version);
}
```

**Version.** `<Version>` is read from the repo's version source of truth in
`Directory.Build.props`, and the same value is passed to `vpk pack
--packVersion` in CI, so the installer, the About screen and the update feed
always agree (`git-and-release.md` §6):

```xml
<!-- Directory.Build.props -->
<Version>$([System.IO.File]::ReadAllText('$(MSBuildThisFileDirectory)VERSION').Trim())</Version>
```

## 10. Desktop security

- **Launching things:** `Process.Start` with `UseShellExecute = true` only for an allow-listed `https:` URL (parsed with `Uri`, scheme checked) or a path the app created itself. Never pass a string from the server, a file or the user straight to the shell: `file:`, UNC paths and custom URI schemes run code.
- **No `XamlReader.Load` or `XamlReader.Parse` on untrusted input.** XAML can instantiate types and run code.
- **Deserialization:** `System.Text.Json` into concrete types only; no `BinaryFormatter`, `NetDataContractSerializer` or Json.NET `TypeNameHandling` (`security-integrations.md` A08). Untrusted XML, CSV and Office files follow `security-uploads-parsing.md` §10.
- **Files the user picks** are opened through the file dialogs, and the app validates type and size before parsing. Paths built from data (an attachment name from the server) are combined with `Path.Join`, normalized with `Path.GetFullPath`, and checked to stay inside the target folder.
- **WebView2** (avoid when possible): no `AddHostObjectToScript` for untrusted content, a `NavigationStarting` allow-list of HTTPS origins, `AreDevToolsEnabled = false` in release, and its user-data folder under `%LOCALAPPDATA%\<App>\`.
- **IPC and single instance:** a named pipe or mutex used for single-instance hand-off gets an ACL for the current user only, and the arguments it carries are validated like any input (DA6).
- **Install location and DLL loading:** Velopack installs per user under `%LOCALAPPDATA%`. The app loads native libraries only from its own install folder by full path, never by bare name from the current or a writable shared folder.
- **TLS comes from Windows.** `HttpClient` uses SChannel; don't restrict protocols or cipher suites in code, never set `ServerCertificateCustomValidationCallback` to accept everything, and pin certificates only with a backup pin. TLS 1.3 and hybrid post-quantum key exchange arrive with the OS (`security-post-quantum.md` §11).
- **Elevation:** the app runs as a standard user (`asInvoker` in `app.manifest`). A task that needs admin rights is a separate, signed helper or an installer step, not the whole app running elevated.

## 13. OWASP Desktop App Security Top 10 mapping

OWASP Desktop App Security Top 10 (2021).

| ID | Where it's handled |
|---|---|
| DA1 Injections | §5 parameterized EF Core queries; §10 no shell launch of untrusted strings, no `XamlReader` on untrusted input; `security-web-api.md` A05 |
| DA2 Broken Authentication & Session Management | `desktop-wpf.md` §4 server-side auth with single-flight refresh; §5 one database login per person, no shared account; §7 session cleared on logout and refresh failure |
| DA3 Sensitive Data Exposure | §7 DPAPI token store, nothing secret in the binary or `appsettings.json`; §8 nothing sensitive in logs or crash dialogs; `desktop-wpf.md` §6 no secrets in SQLite |
| DA4 Improper Cryptography Usage | §7 DPAPI and platform primitives only, no home-made crypto; `security-post-quantum.md` §11 for algorithm choices and crypto-agility |
| DA5 Improper Authorization | §5 authorization enforced by the database (roles, `GRANT`s, row-level security) or the API, never by hiding UI; §10 standard-user app, no blanket elevation |
| DA6 Security Misconfiguration | §9 validated config, Production-only releases; §10 ACL'd named pipes, WebView2 allow-list, file type checks before parsing |
| DA7 Insecure Communication | §5 `VerifyFull` / `Encrypt=Strict` to databases; §10 OS TLS, no certificate overrides; §9 HTTPS-only update feed |
| DA8 Poor Code Quality | §9 every release code-signed; §10 DLLs by full path from the install folder only; `desktop-wpf.md` §3 no blocking calls or races on the UI thread; analyzers and warnings-as-errors (`tooling-and-config.md` §4) |
| DA9 Using Components with Known Vulnerabilities | Central Package Management with lockfiles and `dotnet list package --vulnerable` (`security-supply-chain.md` A03); a supported .NET version; Velopack updates so fixes actually reach users |
| DA10 Insufficient Logging & Monitoring | §8 structured logs with crash hooks; security-relevant events (login, refresh failure, schema mismatch) logged per `security-errors-logging.md` §7; server-side audit for direct-DB writes |

## Flags

- A shared-database connection from an app that isn't an internal tool; a database password in `appsettings.json`, the registry or code; a shared service account; `TrustServerCertificate=true` or `SSL Mode` weaker than `VerifyFull`; permissions enforced only by hiding UI
- `Database.Migrate()`, `EnsureCreated()` or DDL at startup against a shared database; no schema check; a `DbContext` held by a window or singleton
- Tokens in plain files, `Properties.Settings`, the registry or SQLite; any secret in the binary or `appsettings.json`
- `Process.Start` with an untrusted string; `XamlReader` on untrusted input; `BinaryFormatter` or `TypeNameHandling`; a WebView2 host object exposed to untrusted content; an unrestricted named pipe; an app that always runs elevated
- Logging tokens, connection strings, bodies or PII; no crash hooks; logs with no size cap; `EnableSensitiveDataLogging()` outside a local Debug build
- `VelopackApp.Build().Run()` not first in `Main`; an unsigned release; an HTTP update feed; `vpk` unpinned or at a different version from the `Velopack` package; an app version that disagrees with `VERSION`
