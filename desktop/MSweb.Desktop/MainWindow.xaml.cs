using System.Diagnostics;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Text.Json;
using MSweb.Desktop.Services;
using MSweb.Desktop.Views;

namespace MSweb.Desktop;

public partial class MainWindow : Window
{
    readonly BackendHost _backend;
    readonly ApiClient _api;
    readonly Dictionary<string, UserControl> _pages = new();
    readonly JsonElement _me;

    public MainWindow(BackendHost backend, ApiClient api, JsonElement me)
    {
        InitializeComponent();
        _backend = backend;
        _api = api;
        _me = me;

        VersionLabel.Text = $"v{backend.Version} · 原生桌面版";
        ServerUrlText.Text = $"127.0.0.1:{backend.Port}";
        Closed += (_, _) => _backend.Dispose();

        ShowPage("dashboard");
    }

    void Nav_Checked(object sender, RoutedEventArgs e)
    {
        if (sender is RadioButton rb && rb.Tag is string tag && IsLoaded) ShowPage(tag);
    }

    async void ShowPage(string tag)
    {
        PageTitle.Text = tag switch
        {
            "sites" => "站点管理",
            "components" => "组件服务",
            "tunnels" => "内网穿透",
            "logs" => "运行日志",
            "settings" => "设置",
            _ => "仪表盘",
        };

        if (!_pages.TryGetValue(tag, out var page))
        {
            page = tag switch
            {
                "sites" => new SitesView(_api),
                "components" => new ComponentsView(_api),
                "tunnels" => new TunnelsView(_api),
                "logs" => new LogsView(_api),
                "settings" => new SettingsView(_api, _backend),
                _ => new DashboardView(_api, _backend),
            };
            _pages[tag] = page;
        }
        PageHost.Content = page;
        if (page is IRefreshable refreshable)
        {
            try { await refreshable.RefreshAsync(); }
            catch (Exception ex) { ((IRefreshable)page).ShowError(ex.Message); }
        }
    }

    public static void RunDetached(string target)
    {
        try { Process.Start(new ProcessStartInfo(target) { UseShellExecute = true }); }
        catch { /* nothing to do */ }
    }

    void TitleBar_MouseDown(object sender, MouseButtonEventArgs e)
    {
        if (e.ClickCount == 2) { ToggleMaximize(); return; }
        if (e.LeftButton == MouseButtonState.Pressed) DragMove();
    }

    void ToggleMaximize() =>
        WindowState = WindowState == WindowState.Maximized ? WindowState.Normal : WindowState.Maximized;

    void Minimize_Click(object sender, RoutedEventArgs e) => WindowState = WindowState.Minimized;
    void Maximize_Click(object sender, RoutedEventArgs e) => ToggleMaximize();

    void Close_Click(object sender, RoutedEventArgs e)
    {
        // 点 ✕ 只是把窗口收进托盘，服务继续在后台跑；真正的退出在托盘菜单里。
        Hide();
        Tray.Show(this);
        Tray.NotifyOnce();
    }

    void OpenInBrowser_Click(object sender, RoutedEventArgs e) => RunDetached(_backend.Url);

    public void RestoreFromTray()
    {
        Show();
        WindowState = WindowState.Normal;
        Activate();
    }
}