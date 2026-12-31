# Desktop: WPF (C#, .NET, Windows)

House conventions for WPF desktop apps on Windows: .NET 10 (`net10.0-windows`),
CommunityToolkit.Mvvm, the .NET Generic Host for DI, config and logging,
MaterialDesignInXaml (`MaterialDesignThemes` 5.x), typed `HttpClient` clients,
EF Core (SQLite for local data, or a shared PostgreSQL / SQL Server for internal
tools), and Velopack for installing and updating.

An app reaches its data in one of two ways, and the rules differ:
- **Through a house API** (the default): it speaks the same `{data, meta, error}`
  envelope and auth model as the web and mobile clients
  (`backend-architecture.md` API items 6, 9, 16; `security-passwords-sessions.md` §2).
- **Straight to a shared database**, for internal tools on a trusted network
  only (`desktop-wpf-security-release.md` §5). Then the database is the security boundary, and
  `backend-database.md` governs its tables and queries.

UX laws and accessibility apply to windows exactly as to pages
(`frontend-ux.md`). Tooling and the `check` command are in
`tooling-apps.md` §12, on top of the shared .NET rules in
`tooling-and-config.md` §4.

Direct database access, tokens, logging and crash setup, packaging, updates and desktop security are
in `desktop-wpf-security-release.md`: load it only when the change touches one of them.

## Table of contents
- [Checks before done](#checks-before-done)
- [1. Folder structure](#1-folder-structure)
- [2. App host, DI and navigation](#2-app-host-di-and-navigation)
- [3. MVVM, state and threading](#3-mvvm-state-and-threading)
- [4. Calling a house API](#4-calling-a-house-api)
- [6. Local data](#6-local-data)
- [11. Testing](#11-testing)
- [12. UX, theming and accessibility](#12-ux-theming-and-accessibility)
- [Flags](#flags)

---

## Checks before done

The minimum before calling a change done (`SKILL.md` → Verification Before Done): `dotnet build -warnaserror` (warnings read, not skipped), `dotnet test`, `dotnet format --verify-no-changes`; the FlaUI suite (`tests/<App>.UiTests`) when an interactive desktop session is available. Visual layout, installer and update behaviour need a human — report them as unverified with the exact steps.

## 1. Folder structure

Feature-based, mirroring the backend, web and mobile folders. One WPF project
to start; split out class libraries only when build times, reuse or ownership
actually demand it (Scope rule).

```
src/<App>/
  <App>.csproj                # net10.0-windows, UseWPF, custom Main (desktop-wpf-security-release.md §9)
  App.xaml, App.xaml.cs       # Main → Velopack → Generic Host → shell window (§2)
  app.manifest                # PerMonitorV2 DPI awareness (desktop-wpf-security-release.md §9)
  appsettings.json            # non-secret settings only — it ships to every user (desktop-wpf-security-release.md §9)
  Core/
    Hosting/                  # ServiceCollection extensions: AddAppCore(), one per feature
    Config/                   # options classes + validation (desktop-wpf-security-release.md §9)
    Navigation/               # INavigationService, IDialogService, ShellViewModel, ShellWindow (§2)
    Network/                  # Envelope, ApiResult<T>, envelope parsing, AuthHandler (§4)
    Auth/                     # TokenStore (desktop-wpf-security-release.md §7), session state
    Data/                     # DbContext(s), migrations or schema check (desktop-wpf-security-release.md §5, §6)
    Logging/                  # Serilog setup, crash hooks (desktop-wpf-security-release.md §8)
    Updates/                  # UpdateService over Velopack (desktop-wpf-security-release.md §9)
    Analytics/                # ProductAnalytics + adapters (product-analytics.md §3)
    Ui/                       # theme resources, converters, shared controls
  Features/
    <Name>/
      <Name>View.xaml(.cs)    # UserControl; code-behind holds view-only logic
      <Name>ViewModel.cs
      <Name>Repository.cs     # IXxxRepository + implementation (API client or DbContext)
      <Name>Api.cs            # typed HttpClient, when the feature calls an API (§4)
      Models/                 # domain records, DTOs, the screen's state records
  Resources/
    Strings.resx              # every user-facing string (§12)
tests/
  <App>.Tests/                # xUnit, mirroring Features/<Name>/ (§11)
  <App>.UiTests/              # FlaUI, critical flows only (§11)
```

- A feature never reaches into another feature's internals; shared pieces move to `Core/` (same rule as the frontend, `frontend-data-layer.md` §1).
- DTOs (wire shapes) stay with the feature's API client; ViewModels use domain models. Mapping happens in the repository.
- **ViewModels never reference `System.Windows.*`** (no `Window`, `MessageBox`, `Visibility`, `Brush`, `Dispatcher`). That keeps them testable without WPF (§11). Converters in `Core/Ui` turn ViewModel state into visual values.

## 2. App host, DI and navigation

- **The Generic Host is the composition root.** `App.xaml` has no `StartupUri`; `OnStartup` builds a host with `Host.CreateApplicationBuilder`, registers everything, starts it (which runs `ValidateOnStart`, `desktop-wpf-security-release.md` §9) and shows the shell window from the container. The content root is `AppContext.BaseDirectory`, not the current directory, which is wherever a shortcut happened to start the app.
- **Everything comes from the container:** windows, ViewModels, repositories, API clients, `TokenStore`, `TimeProvider`. No service locator calls outside `Core/Hosting` and `Core/Navigation`; no `new SomeService()` inside a ViewModel.
- **Lifetimes:** the shell, navigation, session and `TokenStore` are singletons (the app has one user and one window tree). Page ViewModels are transient, so each navigation starts with fresh state. API clients (§4) and the repositories that use them are transient too, because that is how `AddHttpClient<T>` registers them. A singleton that takes one in its constructor keeps its handler for the life of the app and never sees a DNS change; it takes `IHttpClientFactory` instead and creates a client per call. `DbContext`s are never held by a singleton (`desktop-wpf-security-release.md` §5).
- **ViewModel-first navigation.** `NavigationService` holds the current page ViewModel; the shell's `ContentControl` binds to it, and `DataTemplate`s in `App.xaml` pick the View for each ViewModel type. Navigation arguments are IDs, never whole objects.
- **Dialogs** go through an `IDialogService` built on the MaterialDesign `DialogHost`; the dialog content is a ViewModel with a `DataTemplate`, like a page. ViewModels never create a `Window` or call `MessageBox.Show`.
- **Code-behind** holds view-only logic (focus, scrolling, animation hooks, a `PasswordBox` hand-off). Anything that decides, loads or saves lives in the ViewModel.

```csharp
// App.xaml.cs — App.xaml is a Page, so this Main is the entry point (desktop-wpf-security-release.md §9)
public partial class App : Application
{
    private IHost? _host;

    [STAThread]
    public static void Main()
    {
        VelopackApp.Build().Run();          // first line: may apply an update and exit (desktop-wpf-security-release.md §9)
        var app = new App();
        app.InitializeComponent();
        app.Run();
    }

    protected override async void OnStartup(StartupEventArgs e)   // an event handler: async void is allowed here
    {
        base.OnStartup(e);
        var builder = Host.CreateApplicationBuilder(new HostApplicationBuilderSettings
        {
            Args = e.Args,
            ContentRootPath = AppContext.BaseDirectory,
        });
        builder.Services.AddAppCore(builder.Configuration);       // Core/Hosting: options, logging, network, navigation
        builder.Services.AddOrdersFeature();                       // one extension per feature

        _host = builder.Build();
        CrashHandling.Attach(this, _host.Services);                // desktop-wpf-security-release.md §8
        await _host.StartAsync();                                  // runs ValidateOnStart
        _host.Services.GetRequiredService<ShellWindow>().Show();
    }

    protected override void OnExit(ExitEventArgs e)
    {
        _host?.Dispose();                   // flushes Serilog, disposes DbContext factories and HTTP handlers
        base.OnExit(e);
    }
}
```

```csharp
// Core/Navigation/NavigationService.cs — the shell binds to Current; no ViewModel knows about Views
public sealed partial class NavigationService(IServiceProvider services) : ObservableObject, INavigationService
{
    [ObservableProperty]
    private ObservableObject? _current;

    public async Task NavigateToAsync<TViewModel>(object? argument = null) where TViewModel : ObservableObject
    {
        var next = services.GetRequiredService<TViewModel>();
        Current = next;
        if (next is INavigatedTo target)
            await target.OnNavigatedToAsync(argument);
    }
}
```

```xml
<!-- App.xaml — one DataTemplate per page ViewModel -->
<DataTemplate DataType="{x:Type orders:OrderListViewModel}">
    <orders:OrderListView />
</DataTemplate>

<!-- Core/Navigation/ShellWindow.xaml -->
<materialDesign:DialogHost Identifier="RootDialog">
    <ContentControl Content="{Binding Navigation.Current}" />
</materialDesign:DialogHost>
```

## 3. MVVM, state and threading

| Layer | Responsibility | Never |
|---|---|---|
| **View** (`<Name>View.xaml`) | Bindings to one ViewModel, templates, styles; view-only code-behind | Calling repositories or `HttpClient`, holding business state, deciding anything |
| **ViewModel** (`<Name>ViewModel`, `ObservableObject`) | Owns the screen's state, exposes commands, calls repositories, maps results and errors to state | `System.Windows.*` types, `Dispatcher`, `MessageBox`, creating windows, `HttpClient` or `DbContext` directly |
| **Repository / service** | One source of truth per resource: API client or `DbContext`, maps DTO ↔ domain, maps envelope errors to domain errors | UI types, ViewModels, `Application.Current` |

- **CommunityToolkit.Mvvm source generators:** `[ObservableProperty]` on a partial property, `[RelayCommand]` on a method, `[NotifyCanExecuteChangedFor]` to keep buttons in step. New code uses the **partial-property** form, which on .NET 10 (C# 14) with CommunityToolkit.Mvvm 8.4 or later compiles without `<LangVersion>preview</LangVersion>`; the field form is fine in existing code. A preview compiler isn't a house setting.
- **One state property per screen** when the screen loads data: a small record hierarchy (`Loading`, `Loaded(items)`, `Empty`, `Failed(message)`) shown with a `ContentControl` and one `DataTemplate` per state type. Several flags (`IsLoading`, `HasError`, `Items`) that can contradict each other are a Flag.
- **Every I/O command is async** (`[RelayCommand]` on a `Task` method, which generates an `IAsyncRelayCommand`). Concurrent runs stay off (the default), so a double click can't submit twice. Long or cancellable work takes a `CancellationToken` and sets `IncludeCancelCommand = true`.
- **Never block the UI thread:** no `.Result`, `.Wait()` or `.GetAwaiter().GetResult()` on a task; no `async void` except event handlers. Blocking is the usual cause of a frozen window (`debugging.md` §5).
- **Threading:** commands start on the UI thread and their `await`s resume there, so ViewModels **never use `ConfigureAwait(false)`** and never touch `Dispatcher`. Repositories, API clients and other `Core/` code use `ConfigureAwait(false)`. CPU-heavy work goes through `Task.Run` inside a service, not in the ViewModel.
- **Validation:** `ObservableValidator` with data annotations (`[Required]`, `[MaxLength]`) and `ValidateAllProperties()` before submit; WPF shows `INotifyDataErrorInfo` errors beside the field (`frontend-ux.md`). The server or database still validates; this is UX, not security.
- **Messaging between ViewModels** goes through `WeakReferenceMessenger` (an `OrderSaved` message, say), never static events, which leak the subscriber.
- **Collections** bound to lists are `ObservableCollection<T>` modified on the UI thread, or an immutable list swapped in one property set.

```csharp
// Features/Orders/OrderListViewModel.cs
public sealed partial class OrderListViewModel(IOrderRepository orders) : ObservableObject, INavigatedTo
{
    [ObservableProperty]
    public partial string Query { get; set; } = "";

    [ObservableProperty]
    public partial OrderListState State { get; private set; } = new OrderListState.Loading();

    public Task OnNavigatedToAsync(object? argument) => SearchCommand.ExecuteAsync(null);

    [RelayCommand(IncludeCancelCommand = true)]
    private async Task SearchAsync(CancellationToken ct)
    {
        State = new OrderListState.Loading();
        try
        {
            var result = await orders.SearchAsync(Query, ct);     // no ConfigureAwait(false) in a ViewModel
            State = result switch
            {
                ApiResult<IReadOnlyList<Order>>.Success { Data.Count: 0 } => new OrderListState.Empty(),
                ApiResult<IReadOnlyList<Order>>.Success s => new OrderListState.Loaded(s.Data),
                ApiResult<IReadOnlyList<Order>>.Failure f => new OrderListState.Failed(f.Message),
                _ => throw new UnreachableException(),
            };
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            State = new OrderListState.Empty();                     // the user cancelled; nothing to show
        }
    }
}

public abstract record OrderListState
{
    public sealed record Loading : OrderListState;
    public sealed record Loaded(IReadOnlyList<Order> Items) : OrderListState;
    public sealed record Empty : OrderListState;
    public sealed record Failed(string Message) : OrderListState;
}
```

## 4. Calling a house API

- **Typed clients** per feature (`OrdersApi`), registered with `AddHttpClient<OrdersApi>()` so `IHttpClientFactory` manages handlers and DNS refresh. Written by hand against the API's routes; no Refit and no generated client.
- **Resilience and timeouts:** `AddStandardResilienceHandler()` (`Microsoft.Extensions.Http.Resilience`) with `AttemptTimeout` and `TotalRequestTimeout` set explicitly. Retries are turned off for unsafe methods (`Retry.DisableForUnsafeHttpMethods()`) unless the write carries an `Idempotency-Key` the API honours (API item 7).
- **JSON:** `System.Text.Json` with `JsonSerializerDefaults.Web`. Unknown members are ignored on responses (the default), so new optional fields (API item 12) never break old app versions.
- **The envelope is parsed once**, in `Core/Network`: one extension turns a response, or any exception that sending or reading it can throw, into `ApiResult<T>.Success(data, meta)` or `ApiResult<T>.Failure(code, message)`. Repositories map `error.code` to domain errors; ViewModels never see status codes, exceptions from `HttpClient` or raw bodies. The resilience handler adds its own exceptions, all under Polly's `ExecutionRejectedException` (a timeout, an open circuit), and a proxy's or captive portal's HTML page with status 200 is a `JsonException`. A timeout is a failure; a cancellation by the user is not.
- **Auth:** an `AuthHandler : DelegatingHandler` adds `Authorization: Bearer <access>`. On a 401 it asks the singleton session to refresh, which happens **once** behind the session's `SemaphoreSlim` (requests that arrive during the refresh wait for it and reuse the new token). The lock and the token can't live in the handler: it is transient, so every client has its own. It retries the request once, and on refresh failure clears the session and sends the shell to login. Same contract as `mobile-flutter.md` §3.
- **No user-controlled base URLs.** The base URL comes from options (`desktop-wpf-security-release.md` §9); a server response or a command-line argument never changes where requests go.

```csharp
// Core/Network/ApiResult.cs
public abstract record ApiResult<T>
{
    public sealed record Success(T Data, Meta? Meta) : ApiResult<T>;
    public sealed record Failure(string Code, string Message) : ApiResult<T>;
}

// Core/Network/EnvelopeExtensions.cs — the only place that knows HTTP status codes and the error envelope
using Polly;           // ExecutionRejectedException
using Polly.Timeout;   // TimeoutRejectedException

public static class EnvelopeExtensions
{
    public static async Task<ApiResult<T>> SendForEnvelopeAsync<T>(
        this HttpClient http, HttpRequestMessage request, CancellationToken ct)
    {
        try
        {
            using var response = await http.SendAsync(request, ct).ConfigureAwait(false);
            if (response.IsSuccessStatusCode)
            {
                var envelope = await response.Content.ReadFromJsonAsync<Envelope<T>>(Json.Options, ct).ConfigureAwait(false);
                return envelope is { Data: { } data }
                    ? new ApiResult<T>.Success(data, envelope.Meta)
                    : new ApiResult<T>.Failure("response.malformed", "The server sent an unexpected response.");
            }
            var error = await ErrorEnvelope.TryReadAsync(response, ct).ConfigureAwait(false);   // null when the body isn't an envelope
            return new ApiResult<T>.Failure(error?.Code ?? $"http.{(int)response.StatusCode}", error?.Message ?? "The server returned an error.");
        }
        catch (HttpRequestException)
        {
            return new ApiResult<T>.Failure("network.unavailable", "Can't reach the server. Check your connection.");
        }
        catch (Exception e) when (e is TimeoutRejectedException || (e is OperationCanceledException && !ct.IsCancellationRequested))
        {
            return new ApiResult<T>.Failure("network.timeout", "The server took too long to answer.");
        }
        catch (ExecutionRejectedException)                       // the circuit is open: the last calls all failed
        {
            return new ApiResult<T>.Failure("network.unavailable", "Can't reach the server. Try again in a moment.");
        }
        catch (JsonException)
        {
            return new ApiResult<T>.Failure("response.malformed", "The server sent an unexpected response.");
        }
    }
}
```

```csharp
// Core/Hosting/NetworkRegistration.cs
using Microsoft.Extensions.Http.Resilience;   // DisableForUnsafeHttpMethods

services.AddTransient<AuthHandler>();
services.AddHttpClient<OrdersApi>((sp, client) =>
        client.BaseAddress = sp.GetRequiredService<IOptions<ApiOptions>>().Value.BaseUrl)
    .AddHttpMessageHandler<AuthHandler>()                        // outermost: retries below reuse the header
    .AddStandardResilienceHandler(o =>
    {
        o.AttemptTimeout.Timeout = TimeSpan.FromSeconds(10);
        o.TotalRequestTimeout.Timeout = TimeSpan.FromSeconds(30);
        o.Retry.DisableForUnsafeHttpMethods();
    });
```

## 6. Local data

- **EF Core + SQLite** for per-user data, caches and offline work, in `%LOCALAPPDATA%\<App>\app.db` (never next to the executable: Velopack replaces that folder on update).
- `Database.MigrateAsync()` at startup is fine here: the file is local and belongs to this user, so the Environment Restrictions' migration rule isn't in play. A migration that drops user data still needs the care of a breaking change.
- Migration tests run in `check` against an in-memory SQLite connection (§11).
- **No tokens or secrets in SQLite**, and no personal data unless the threat model asks for it and the file is encrypted (SQLCipher). A cache is disposable: it can be wiped and refilled from the API.
- User preferences (theme, window size, last filter) are a small JSON file in the same folder, read and written through one `UserSettings` service, never through `Properties.Settings`.

## 11. Testing

| Layer | How |
|---|---|
| ViewModel | xUnit against fake repositories (hand-written, in the test project); call the command with `ExecuteAsync`, then assert the `State` sequence and `CanExecute`. No WPF, no dispatcher |
| Envelope parsing / typed clients | A fake `HttpMessageHandler` returning real envelope JSON, including error envelopes, unknown fields, an HTML page with status 200, timeouts and 401-then-refresh, so `SendForEnvelopeAsync` and `AuthHandler` run for real. Test through the registered client, resilience handler included: a slow server and an open circuit must come back as `Failure`, not as an exception |
| Local data (§6) | SQLite in-memory (`DataSource=:memory:` with the connection held open) and `MigrateAsync`, so migrations are exercised too |
| Direct-DB repositories (`desktop-wpf-security-release.md` §5) | A **local** PostgreSQL or SQL Server only: Testcontainers or a local server, checked for tunnels per the Environment Restrictions. Include a test that a user role can't read or change another team's rows |
| Crypto / token store | `TokenStore` round-trip and the corrupt-file path, in a temp folder |
| Critical UI flows | FlaUI (`FlaUI.UIA3`) in `tests/<App>.UiTests/`, finding controls by `AutomationProperties.AutomationId`. It needs an interactive desktop session, so it runs locally or on a Windows runner with one; when it can't run, report it as unverified (`SKILL.md` → Verification) |

- Tests live in `tests/<App>.Tests/` mirroring `Features/<Name>/` (the WPF equivalent of the backend's `tests/<feature>/`).
- Hand-written fakes first; a mocking library (NSubstitute) only where a fake is impractical.
- Time comes from an injected `TimeProvider`, so tests use `FakeTimeProvider` instead of waiting.

## 12. UX, theming and accessibility

`frontend-ux.md` applies; the WPF specifics:

- **MaterialDesignInXaml 5.x.** `App.xaml` merges a `BundledTheme` with `BaseTheme="Inherit"` (follows the Windows light/dark setting) and the `MaterialDesign3.Defaults.xaml` dictionary. Colours, sizes and fonts come from theme resources (`MaterialDesign.Brush.*` and the app's own keys in `Core/Ui`); no hard-coded hex values or brushes in views.
- **Every user-facing string** lives in `Resources/Strings.resx` (generator `PublicResXFileCodeGenerator`), used as `{x:Static res:Strings.Save}` in XAML and `Strings.Save` in code. No literals in views or ViewModels, even in a one-language app.
- **Keyboard first:** every action reachable by keyboard, a logical tab order, access keys on labels and buttons (`_Save`), `IsDefault`/`IsCancel` on dialog buttons, and a visible focus indicator (don't remove `FocusVisualStyle`).
- **Screen readers:** icon-only buttons get `AutomationProperties.Name` (and the same text as `ToolTip`); inputs get `AutomationProperties.LabeledBy` pointing at their label; stable `AutomationProperties.AutomationId` on controls the UI tests use.
- **Contrast themes:** Material themes don't follow Windows contrast themes. Check every screen with one on; where content disappears, switch to `SystemColors` brushes when `SystemParameters.HighContrast` is true.
- **Scaling:** PerMonitorV2 DPI awareness (`desktop-wpf-security-release.md` §9); layouts use `Grid` star sizing and `Auto`, not fixed pixel sizes, so 200% scaling and the Windows text-size setting don't clip text.
- **Long operations** show what is running and offer cancel (§3 cancel command); failures say what to do next, not an error code. Window size and position are restored from `UserSettings` (§6), and clamped to a visible monitor.

```xml
<!-- App.xaml -->
<Application.Resources>
    <ResourceDictionary>
        <ResourceDictionary.MergedDictionaries>
            <materialDesign:BundledTheme BaseTheme="Inherit" PrimaryColor="Indigo" SecondaryColor="Teal" />
            <ResourceDictionary Source="pack://application:,,,/MaterialDesignThemes.Wpf;component/Themes/MaterialDesign3.Defaults.xaml" />
        </ResourceDictionary.MergedDictionaries>
    </ResourceDictionary>
</Application.Resources>

<!-- An icon-only button -->
<Button Style="{StaticResource MaterialDesignIconButton}"
        Command="{Binding SearchCommand}"
        ToolTip="{x:Static res:Strings.Refresh}"
        AutomationProperties.Name="{x:Static res:Strings.Refresh}"
        AutomationProperties.AutomationId="OrdersRefresh">
    <materialDesign:PackIcon Kind="Refresh" />
</Button>
```

## Flags

- Business logic, data access or `HttpClient` in code-behind; a ViewModel referencing `System.Windows.*`, `Dispatcher` or `MessageBox`, or creating a `Window`
- `.Result`, `.Wait()` or `.GetAwaiter().GetResult()` on the UI thread; `async void` outside an event handler; `ConfigureAwait(false)` in a ViewModel
- Several contradictory state flags instead of one state property; a command without a cancel path for long work; concurrent executions turned on for a submit
- `new` for services inside ViewModels; a service locator call outside `Core/Hosting` or `Core/Navigation`; `StartupUri` beside a Generic Host
- Prism or ReactiveUI added beside CommunityToolkit.Mvvm; `LangVersion=preview`
- Envelope parsing or status-code checks outside `Core/Network`; a Polly or JSON exception that reaches a ViewModel; a refresh flow that isn't single-flight (a lock in the transient `AuthHandler`) or retries forever; a typed client held by a singleton; retries on unsafe methods without an `Idempotency-Key`
- Hard-coded user-facing strings or colours in views; icon-only buttons without `AutomationProperties.Name`; removed focus visuals; fixed pixel layouts that clip at 200% scaling
