using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using MSweb.Desktop.Models;
using MSweb.Desktop.Services;

namespace MSweb.Desktop.Views;

public partial class SettingsView : UserControl, IRefreshable
{
    readonly ApiClient _api;
    readonly BackendHost _host;
    string _github = "https://github.com/miaofurry/MSweb";

    public SettingsView(ApiClient api, BackendHost host)
    {
        InitializeComponent();
        _api = api;
        _host = host;
        VersionText.Text = $"MSweb {host.Version} · 桌面版 1.0.6";
        PortText.Text = $"127.0.0.1:{host.Port}（只监听本机）";
    }

    public async Task RefreshAsync()
    {
        try
        {
            var overview = Overview.Parse(await _api.GetAsync("/api/system/overview"));
            DataText.Text = overview.DataPath;
            RuntimeText.Text = overview.Relocated
                ? $"{overview.RuntimeRoot}（安装路径含中文，已迁移）"
                : overview.RuntimeRoot;
            DataText.ToolTip = overview.DataPath;
            RuntimeText.ToolTip = overview.RuntimeRoot;
        }
        catch (Exception ex) { ShowError(ex.Message); }
    }

    public void ShowError(string message) => VersionText.Text = "读取失败：" + message;

    void OpenData_Click(object sender, RoutedEventArgs e)
        => DashboardView.Directory_Open(System.IO.Path.Combine(_host.Root, "data"));

    void OpenComponents_Click(object sender, RoutedEventArgs e)
        => DashboardView.Directory_Open(System.IO.Path.Combine(_host.Root, "components"));

    void OpenPanel_Click(object sender, RoutedEventArgs e) => MainWindow.RunDetached(_host.Url);

    void CheckUpdate_Click(object sender, RoutedEventArgs e) => MainWindow.RunDetached(_github + "/releases");

    void GitHub_Click(object sender, MouseButtonEventArgs e) => MainWindow.RunDetached(_github);
}