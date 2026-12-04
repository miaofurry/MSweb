using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Threading;
using MSweb.Desktop.Models;
using MSweb.Desktop.Services;

namespace MSweb.Desktop.Views;

public partial class DashboardView : UserControl, IRefreshable
{
    readonly ApiClient _api;
    readonly BackendHost _host;
    readonly DispatcherTimer _timer;
    bool _busy;

    public DashboardView(ApiClient api, BackendHost host)
    {
        InitializeComponent();
        _api = api;
        _host = host;

        // 本机仪表盘每 3 秒刷一次，跟网页版一致
        _timer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(3) };
        _timer.Tick += async (_, _) => { if (!_busy) await LoadAsync(quiet: true); };
        Loaded += (_, _) => _timer.Start();
        Unloaded += (_, _) => _timer.Stop();
    }

    public async Task RefreshAsync() => await LoadAsync();

    public void ShowError(string message) => SubtitleText.Text = "读取失败：" + message;

    async Task LoadAsync(bool quiet = false)
    {
        _busy = true;
        try
        {
            var overview = Overview.Parse(await _api.GetAsync("/api/system/overview"));
            Render(overview);
            if (!quiet) SubtitleText.Text = "一眼看清这台机器的运行状态";
        }
        catch (Exception ex)
        {
            if (!quiet) SubtitleText.Text = "读取失败：" + ex.Message;
        }
        finally { _busy = false; }
    }

    void Render(Overview o)
    {
        CpuText.Text = $"{o.Cpu:0.#}%";
        CpuSubText.Text = $"{o.CpuCount} 线程 · {o.CpuModel}";
        MemoryText.Text = $"{o.MemoryPercent:0.#}%";
        MemorySubText.Text = $"{Format.Bytes(o.MemoryUsed)} / {Format.Bytes(o.MemoryTotal)}";
        DiskText.Text = $"{o.DiskPercent:0.#}%";
        DiskSubText.Text = $"{Format.Bytes(o.DiskUsed)} / {Format.Bytes(o.DiskTotal)}";
        SitesText.Text = o.Sites.ToString();
        UptimeText.Text = o.StartedAt > 0
            ? "已运行 " + Format.Duration(DateTimeOffset.UtcNow - DateTimeOffset.FromUnixTimeMilliseconds(o.StartedAt))
            : "—";

        HostText.Text = o.Hostname;
        CpuModelText.Text = o.CpuModel;
        NodeText.Text = o.NodeVersion;
        DataPathText.Text = o.DataPath;
        DataPathText.ToolTip = o.DataPath;

        if (o.Relocated)
        {
            RelocationCard.Visibility = Visibility.Visible;
            RelocationText.Text = (string.IsNullOrWhiteSpace(o.RelocationNote)
                ? "nginx / MySQL / Redis 是 ANSI 程序，无法在含中文的路径下运行。"
                : o.RelocationNote) + $"\n运行时目录：{o.RuntimeRoot}";
        }
        else RelocationCard.Visibility = Visibility.Collapsed;

        var running = o.Components.Count(c => c.Running);
        RunningBadge.Text = $"{running}/{o.Components.Count}";

        ComponentList.Children.Clear();
        foreach (var component in o.Components) ComponentList.Children.Add(BuildRow(component));
        EmptyHint.Visibility = o.Components.Count == 0 ? Visibility.Visible : Visibility.Collapsed;
        EmptyHint.Text = "还没有安装组件，去「组件」页一键安装。";
    }

    FrameworkElement BuildRow(ComponentState state)
    {
        var dot = new System.Windows.Shapes.Ellipse
        {
            Width = 8,
            Height = 8,
            Fill = StateBrush(state.State),
            VerticalAlignment = VerticalAlignment.Center,
            Margin = new Thickness(0, 0, 10, 0),
        };

        var name = new TextBlock
        {
            Text = state.Label,
            FontWeight = FontWeights.SemiBold,
            VerticalAlignment = VerticalAlignment.Center,
        };

        var meta = new StackPanel { VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(0) };
        meta.Children.Add(name);
        var detail = state.Port > 0 ? $":{state.Port}" : state.Pid is > 0 ? $"pid {state.Pid}" : "";
        if (!string.IsNullOrWhiteSpace(state.LastError)) detail = Format.Friendly(state.LastError);
        if (!string.IsNullOrWhiteSpace(detail))
        {
            meta.Children.Add(new TextBlock
            {
                Text = detail,
                FontSize = 11,
                Foreground = (Brush)FindResource("MutedBrush"),
                TextTrimming = TextTrimming.CharacterEllipsis,
                MaxWidth = 420,
            });
        }

        var left = new StackPanel { Orientation = Orientation.Horizontal };
        left.Children.Add(dot);
        left.Children.Add(meta);

        var badge = new Border
        {
            Background = StateBrush(state.State),
            CornerRadius = new CornerRadius(7),
            Padding = new Thickness(9, 3, 9, 3),
            VerticalAlignment = VerticalAlignment.Center,
            Margin = new Thickness(0, 0, 10, 0),
            Child = new TextBlock
            {
                Text = Format.StateText(state.State),
                Foreground = new SolidColorBrush(Color.FromRgb(16, 16, 20)),
                FontSize = 11,
                FontWeight = FontWeights.SemiBold,
            },
        };

        var toggle = new Button
        {
            Content = state.Running ? "停止" : "启动",
            Style = state.Running
                ? (Style)FindResource(typeof(Button))   // 隐式默认按钮样式，没有字符串键
                : (Style)FindResource("GhostButton"),
            MinWidth = 60,
        };
        var name2 = state.Name;
        toggle.Click += async (_, _) => await ToggleAsync(name2, state.Running);

        var right = new StackPanel { Orientation = Orientation.Horizontal, HorizontalAlignment = HorizontalAlignment.Right };
        right.Children.Add(badge);
        right.Children.Add(toggle);

        var grid = new Grid();
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        Grid.SetColumn(left, 0);
        Grid.SetColumn(right, 1);
        grid.Children.Add(left);
        grid.Children.Add(right);

        var wrapper = new Border
        {
            Padding = new Thickness(0, 10, 0, 10),
            BorderBrush = (Brush)FindResource("Border"),
            BorderThickness = new Thickness(0, 0, 0, 1),
            Child = grid,
        };
        return wrapper;
    }

    Brush StateBrush(string state) => (Brush)FindResource(state switch
    {
        "running" => "Ok",
        "starting" or "stopping" => "Warn",
        "crashed" or "failed" => "Error",
        _ => "MutedBrush",
    });

    async Task ToggleAsync(string name, bool running)
    {
        try
        {
            await _api.PostAsync($"/api/system/component/{name}/{(running ? "stop" : "start")}", new { });
            await LoadAsync(quiet: true);
        }
        catch (Exception ex) { SubtitleText.Text = ex.Message; }
    }

    async void Refresh_Click(object sender, RoutedEventArgs e) => await LoadAsync();

    async void StartAll_Click(object sender, RoutedEventArgs e)
    {
        SubtitleText.Text = "正在启动全部组件…";
        try { await _api.PostAsync("/api/system/all/start", new { }); }
        catch (Exception ex) { SubtitleText.Text = ex.Message; }
        await Task.Delay(600);
        await LoadAsync(quiet: true);
        SubtitleText.Text = "已发送启动指令";
    }

    async void StopAll_Click(object sender, RoutedEventArgs e)
    {
        try { await _api.PostAsync("/api/system/all/stop", new { }); }
        catch (Exception ex) { SubtitleText.Text = ex.Message; }
        await Task.Delay(600);
        await LoadAsync(quiet: true);
    }

    void NewSite_Click(object sender, RoutedEventArgs e)
    {
        // 跳转到站点页新建
        if (Window.GetWindow(this) is MainWindow)
            MainWindow.RunDetached(_host.Url + "#/sites");
        OpenSites_Click(sender, e);
    }

    void OpenSites_Click(object sender, RoutedEventArgs e)
    {
        var path = System.IO.Path.Combine(_host.Root, "data", "sites");
        Directory_Open(path);
    }

    void OpenData_Click(object sender, RoutedEventArgs e) => Directory_Open(System.IO.Path.Combine(_host.Root, "data"));

    internal static void Directory_Open(string path)
    {
        try
        {
            System.IO.Directory.CreateDirectory(path);
            MainWindow.RunDetached(path);
        }
        catch { /* ignore */ }
    }
}