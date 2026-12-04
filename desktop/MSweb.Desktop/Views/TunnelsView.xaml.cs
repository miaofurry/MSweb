using System.Text.Json;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using MSweb.Desktop.Models;
using MSweb.Desktop.Services;

namespace MSweb.Desktop.Views;

public partial class TunnelsView : UserControl, IRefreshable
{
    readonly ApiClient _api;
    bool _frpRunning;
    bool _cfRunning;

    public TunnelsView(ApiClient api)
    {
        InitializeComponent();
        _api = api;
    }

    public async Task RefreshAsync()
    {
        try
        {
            var frp = await _api.GetAsync("/api/frp/status");
            var process = Overview.Prop(frp, "process");
            _frpRunning = Overview.Str(process, "state") == "running";
            var server = Overview.Str(frp, "server");
            var tunnels = Overview.Prop(frp, "tunnels");
            var count = tunnels.ValueKind == JsonValueKind.Array ? tunnels.GetArrayLength() : 0;
            FrpMeta.Text = string.IsNullOrWhiteSpace(server)
                ? "还没配置服务端地址"
                : $"{server}:{(int)Overview.Num(frp, "serverPort")} · {count} 条隧道";
            FrpState.Text = Format.StateText(Overview.Str(process, "state"));
            FrpButton.Content = _frpRunning ? "停止" : "启动";
            FrpBadge.Background = (Brush)FindResource(_frpRunning ? "Ok" : "SurfaceAlt");
            FrpState.Foreground = (Brush)FindResource(_frpRunning ? "Bg" : "MutedBrush");

            var validation = Overview.Prop(frp, "validation");
            var problems = new List<string>();
            if (Overview.Prop(validation, "problems") is { ValueKind: JsonValueKind.Array } list)
                foreach (var item in list.EnumerateArray()) problems.Add(item.GetString() ?? "");
            var lastError = Overview.Str(process, "lastError");
            FrpHint.Text = !string.IsNullOrWhiteSpace(lastError)
                ? lastError
                : problems.Count > 0
                    ? "配置问题：" + string.Join("；", problems)
                    : _frpRunning ? "已连接服务端" : "未运行";

            FrpTunnels.Children.Clear();
            if (tunnels.ValueKind == JsonValueKind.Array)
            {
                foreach (var tunnel in tunnels.EnumerateArray())
                {
                    var name = Overview.Str(tunnel, "name");
                    var type = Overview.Str(tunnel, "type");
                    var local = (int)Overview.Num(tunnel, "localPort");
                    var enabled = Overview.Prop(tunnel, "enabled") is { ValueKind: JsonValueKind.True };
                    FrpTunnels.Children.Add(new TextBlock
                    {
                        Text = $"· {name}  {type} → 127.0.0.1:{local}{(enabled ? "" : "（未启用）")}",
                        FontSize = 12,
                        Foreground = (Brush)FindResource("MutedBrush"),
                        Margin = new Thickness(0, 2, 0, 2),
                    });
                }
            }

            var cf = await _api.GetAsync("/api/cloudflared/status");
            _cfRunning = Overview.Str(cf, "state") == "running";
            var mode = Overview.Str(cf, "mode") == "token" ? "Token 隧道" : "临时公网地址";
            var hostname = Overview.Str(cf, "hostname");
            CfMeta.Text = $"{mode}{(string.IsNullOrWhiteSpace(hostname) ? "" : " · " + hostname)} → {Overview.Str(cf, "target")}";
            CfState.Text = Format.StateText(Overview.Str(cf, "state"));
            CfButton.Content = _cfRunning ? "停止" : "启动";
            CfBadge.Background = (Brush)FindResource(_cfRunning ? "Ok" : "SurfaceAlt");
            CfState.Foreground = (Brush)FindResource(_cfRunning ? "Bg" : "MutedBrush");
            var publicUrl = Overview.Str(cf, "publicUrl");
            CfHint.Text = !string.IsNullOrWhiteSpace(Overview.Str(cf, "lastError"))
                ? Overview.Str(cf, "lastError")
                : !string.IsNullOrWhiteSpace(publicUrl) ? "公网地址：" + publicUrl
                : _cfRunning ? "运行中" : "未运行";
        }
        catch (Exception ex) { ShowError(ex.Message); }
    }

    public void ShowError(string message) => SubtitleText.Text = "读取失败：" + message;

    async void Refresh_Click(object sender, RoutedEventArgs e) => await RefreshAsync();

    async void FrpToggle_Click(object sender, RoutedEventArgs e)
    {
        try
        {
            await _api.PostAsync($"/api/frp/{(_frpRunning ? "stop" : "start")}", new { });
            await Task.Delay(700);
            await RefreshAsync();
        }
        catch (Exception ex) { FrpHint.Text = ex.Message; }
    }

    async void CfToggle_Click(object sender, RoutedEventArgs e)
    {
        try
        {
            await _api.PostAsync($"/api/cloudflared/{(_cfRunning ? "stop" : "start")}", new { });
            await Task.Delay(900);
            await RefreshAsync();
        }
        catch (Exception ex) { CfHint.Text = ex.Message; }
    }

    void OpenPanel_Click(object sender, RoutedEventArgs e)
    {
        if (App.Backend is not null) MainWindow.RunDetached(App.Backend.Url + "#/tunnels");
    }
}