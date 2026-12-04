using System.Text.Json;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Threading;
using MSweb.Desktop.Models;
using MSweb.Desktop.Services;

namespace MSweb.Desktop.Views;

public partial class LogsView : UserControl, IRefreshable
{
    readonly ApiClient _api;
    readonly DispatcherTimer _timer;
    string _channel = "app";
    bool _busy;

    public LogsView(ApiClient api)
    {
        InitializeComponent();
        _api = api;
        _timer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(2) };
        _timer.Tick += async (_, _) => { if (!_busy) await LoadLinesAsync(); };
        Loaded += (_, _) => _timer.Start();
        Unloaded += (_, _) => _timer.Stop();
    }

    public async Task RefreshAsync()
    {
        try
        {
            var meta = await _api.GetAsync("/api/logs/meta");
            var names = new List<string>();
            if (meta.TryGetProperty("channels", out var arr))
                foreach (var item in arr.EnumerateArray())
                    names.Add(Overview.Str(item, "name"));

            if (ChannelBox.Items.Count != names.Count)
            {
                ChannelBox.Items.Clear();
                foreach (var name in names) ChannelBox.Items.Add(name);
                ChannelBox.SelectedItem = names.Contains(_channel) ? _channel : names.FirstOrDefault();
            }
            await LoadLinesAsync();
        }
        catch (Exception ex) { ShowError(ex.Message); }
    }

    public void ShowError(string message) => SubtitleText.Text = "读取失败：" + message;

    async Task LoadLinesAsync()
    {
        _busy = true;
        try
        {
            var data = await _api.GetAsync($"/api/logs/history?channel={Uri.EscapeDataString(_channel)}&limit=300");
            var entries = new List<LogEntry>();
            if (data.TryGetProperty("entries", out var arr))
            {
                foreach (var item in arr.EnumerateArray())
                {
                    entries.Add(new LogEntry
                    {
                        Ts = (long)Overview.Num(item, "ts"),
                        Channel = Overview.Str(item, "channel"),
                        Level = Overview.Str(item, "level"),
                        Text = Overview.Str(item, "text"),
                    });
                }
            }

            SubtitleText.Text = $"通道 {_channel} · {entries.Count} 条记录 · 每 2 秒刷新";
            LogList.Children.Clear();
            foreach (var entry in entries) LogList.Children.Add(BuildLine(entry));

            if (FollowBox.IsChecked == true && entries.Count > 0) LogScroll.ScrollToEnd();
        }
        catch (Exception ex) { ShowError(ex.Message); }
        finally { _busy = false; }
    }

    FrameworkElement BuildLine(LogEntry entry)
    {
        var brush = (Brush)FindResource(entry.Level switch
        {
            "error" => "Error",
            "warn" => "Warn",
            _ => "MutedBrush",
        });

        var panel = new StackPanel { Orientation = Orientation.Horizontal, Margin = new Thickness(0, 1, 0, 1) };
        panel.Children.Add(new TextBlock
        {
            Text = entry.TimeText,
            Foreground = (Brush)FindResource("MutedBrush"),
            FontFamily = new FontFamily("Consolas, Microsoft YaHei UI"),
            FontSize = 12,
            Margin = new Thickness(0, 0, 10, 0),
        });
        panel.Children.Add(new TextBlock
        {
            Text = entry.Channel,
            Foreground = brush,
            FontFamily = new FontFamily("Consolas, Microsoft YaHei UI"),
            FontSize = 12,
            Width = 86,
        });
        panel.Children.Add(new TextBlock
        {
            Text = entry.Text,
            FontFamily = new FontFamily("Consolas, Microsoft YaHei UI"),
            FontSize = 12,
            TextWrapping = TextWrapping.Wrap,
            MaxWidth = 820,
        });
        return panel;
    }

    async void Channel_Changed(object sender, SelectionChangedEventArgs e)
    {
        if (ChannelBox.SelectedItem is string channel)
        {
            _channel = channel;
            await LoadLinesAsync();
        }
    }

    async void Clear_Click(object sender, RoutedEventArgs e)
    {
        try
        {
            await _api.PostAsync("/api/logs/clear", new { channels = new[] { _channel } });
            await LoadLinesAsync();
        }
        catch (Exception ex) { ShowError(ex.Message); }
    }
}