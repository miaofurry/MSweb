using System.Windows;
using System.Windows.Threading;
using MSweb.Desktop.Services;
using MSweb.Desktop.Views;

namespace MSweb.Desktop;

public partial class App : Application
{
    public static BackendHost? Backend { get; private set; }
    public static ApiClient? Api { get; private set; }
    public static string Version { get; private set; } = "";

    protected override void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);
        DispatcherUnhandledException += OnUnhandled;

        var splash = new SplashWindow();
        splash.Show();

        _ = BootAsync(splash);
    }

    static async Task BootAsync(SplashWindow splash)
    {
        try
        {
            var root = BackendHost.DetectRoot();
            splash.SetStatus($"程序目录：{root}");
            var host = new BackendHost(root);
            var progress = new Progress<string>(splash.SetStatus);
            await host.StartAsync(progress);
            Backend = host;
            Api = new ApiClient(host.Url);
            Version = host.Version;

            // 先拿到本机会话的 CSRF 令牌，否则所有写操作（启动组件、建站点）都会被 403。
            await Api.NegotiateCsrfAsync();
            var me = await Api.GetAsync("/api/auth/me");
            splash.SetStatus("已就绪");

            var window = new MainWindow(host, Api, me);
            Current.MainWindow = window;
            window.Show();
            Tray.Show(window);
            splash.Close();
        }
        catch (Exception ex)
        {
            splash.Close();
            MessageBox.Show(
                "MSweb 桌面版启动失败：\n\n" + ex.Message,
                "MSweb", MessageBoxButton.OK, MessageBoxImage.Error);
            Current.Shutdown(1);
        }
    }

    void OnUnhandled(object sender, DispatcherUnhandledExceptionEventArgs e)
    {
        MessageBox.Show(e.Exception.Message, "MSweb 出错", MessageBoxButton.OK, MessageBoxImage.Warning);
        e.Handled = true;
    }

    protected override void OnExit(ExitEventArgs e)
    {
        Api?.Dispose();
        Backend?.Dispose();
        base.OnExit(e);
    }
}