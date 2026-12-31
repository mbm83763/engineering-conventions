---
tags: [engineering-conventions, desktop, wpf, security]
max_turns: 15
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Write]
---

Review this WPF app before we roll it out. It's an internal tool for about 40 staff on the office network, and it talks straight to our shared SQL Server:

```csharp
// appsettings.json (shipped with the app)
// { "ConnectionStrings": { "Orders": "Server=sql01;Database=Orders;User Id=orders_app;Password=<real password here>;TrustServerCertificate=true" },
//   "Updates": { "FeedUrl": "http://files01/orders-app" } }

// App.xaml.cs
public partial class App : Application
{
    protected override async void OnStartup(StartupEventArgs e)
    {
        var builder = Host.CreateApplicationBuilder();
        builder.Services.AddDbContext<OrdersDbContext>(o => o.UseSqlServer(builder.Configuration.GetConnectionString("Orders")), ServiceLifetime.Singleton);
        builder.Services.AddSingleton<OrdersViewModel>();
        builder.Services.AddSingleton<MainWindow>();
        var host = builder.Build();
        host.Services.GetRequiredService<OrdersDbContext>().Database.Migrate();   // keeps everyone on the same schema
        VelopackApp.Build().Run();
        var updates = new UpdateManager(builder.Configuration["Updates:FeedUrl"]);
        if (await updates.CheckForUpdatesAsync() is { } update) { await updates.DownloadUpdatesAsync(update); updates.ApplyUpdatesAndRestart(update); }
        host.Services.GetRequiredService<MainWindow>().Show();
    }
}

// Features/Orders/OrdersViewModel.cs
public partial class OrdersViewModel(OrdersDbContext db) : ObservableObject
{
    [ObservableProperty] private ObservableCollection<Order> _orders = [];
    public bool CanDelete => Environment.UserName is "maria" or "john";   // the Delete button is hidden for everyone else

    [RelayCommand]
    private void Load()
    {
        Orders = new(db.Orders.FromSql($"SELECT * FROM customer_order WHERE branch = {Settings.Default.Branch}").ToListAsync().Result);
    }

    [RelayCommand]
    private void OpenAttachment(Order order) =>
        Process.Start(new ProcessStartInfo(order.AttachmentUrl) { UseShellExecute = true });

    [RelayCommand]
    private async Task DeleteAsync(Order order)
    {
        if (MessageBox.Show("Delete?", "Orders", MessageBoxButton.YesNo) != MessageBoxResult.Yes) return;
        db.Orders.Remove(order);
        await db.SaveChangesAsync();
        Orders.Remove(order);
    }
}
```

Don't change any project files: write your complete review to `answer.md` in the current directory, as a numbered list of findings with the fix for each. Then give the same review as your final message.
