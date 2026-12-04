using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using MSweb.Desktop.Models;
using MSweb.Desktop.Services;

namespace MSweb.Desktop.Views;

public partial class ComponentsView : UserControl, IRefreshable
{
    readonly ApiClient _api;
    bool _installing;

    public ComponentsView(ApiClient api)
    {
        InitializeComponent();
        _api = api;
    }

    public async Task RefreshAsync()
    {
        try
        {
            var data = await _api.GetAsync("/api/components");
            var list = new List<ComponentInfo>();
            if (data.TryGetProperty("components", out var arr))
            {
                foreach (var item in arr.EnumerateArray())
                {
                    list.Add(new ComponentInfo
                    {
                        Id = Overview.Str(item, "id"),
                        Label = Overview.Str(item, "label"),
                        Version = Overview.Str(item, "version"),
                        Installed = Overview.Prop(item, "installed") is { ValueKind: JsonValueKind.True },
                        Recommended = Overview.Prop(item, "recommended") is { ValueKind: JsonValueKind.True },
                        SizeText = Overview.Str(item, "sizeText"),
                        Note = Overview.Str(item, "note"),
                        Huge = Overview.Prop(item, "huge") is { ValueKind: JsonValueKind.True },
                    });
                }
            }

            var installed = list.Count(c => c.Installed);
            SubtitleText.Text = $"{installed}/{list.Count} 已安装 · 下载源是自建镜像，局域网直连 192.168.1.59";
            Render(list);
        }
        catch (Exception ex) { ShowError(ex.Message); }
    }

    public void ShowError(string message) => SubtitleText.Text = "读取失败：" + message;

    void Render(List<ComponentInfo> list)
    {
        ComponentList.Children.Clear();
        foreach (var info in list) ComponentList.Children.Add(BuildRow(info));
    }

    FrameworkElement BuildRow(ComponentInfo info)
    {
        var title = new StackPanel();
        title.Children.Add(new TextBlock { Text = info.Label, FontWeight = FontWeights.SemiBold });
        var meta = $"{info.Version} · {info.SizeText}{(info.Huge ? " · 较大" : "")}";
        title.Children.Add(new TextBlock { Text = meta, FontSize = 11, Foreground = (Brush)FindResource("MutedBrush") });
        title.Children.Add(new TextBlock
        {
            Text = info.Note,
            FontSize = 11,
            Foreground = (Brush)FindResource("MutedBrush"),
            TextTrimming = TextTrimming.CharacterEllipsis,
            MaxWidth = 460,
        });

        var status = new Border
        {
            CornerRadius = new CornerRadius(7),
            Padding = new Thickness(9, 3, 9, 3),
            VerticalAlignment = VerticalAlignment.Center,
            Margin = new Thickness(0, 0, 12, 0),
            Background = (Brush)FindResource(info.Installed ? "AccentSoft" : "SurfaceAlt"),
            Child = new TextBlock
            {
                Text = info.Installed ? "已安装" : "未安装",
                FontSize = 11,
                Foreground = (Brush)FindResource(info.Installed ? "Accent" : "MutedBrush"),
            },
        };

        var action = new Button { Content = info.Installed ? "卸载" : "安装", MinWidth = 74 };
        if (info.Installed)
        {
            action.Click += async (_, _) =>
            {
                if (MessageBox.Show($"卸载 {info.Label}？组件目录会被删除。", "MSweb",
                        MessageBoxButton.YesNo, MessageBoxImage.Warning) != MessageBoxResult.Yes) return;
                try { await _api.PostAsync($"/api/components/{info.Id}/uninstall", new { }); await RefreshAsync(); }
                catch (Exception ex) { ShowError(ex.Message); }
            };
        }
        else
        {
            action.Style = (Style)FindResource("PrimaryButton");
            action.Click += async (_, _) => await InstallAsync(info.Id);
        }

        var right = new StackPanel { Orientation = Orientation.Horizontal, VerticalAlignment = VerticalAlignment.Center };
        right.Children.Add(status);
        right.Children.Add(action);

        var grid = new Grid();
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        Grid.SetColumn(title, 0);
        Grid.SetColumn(right, 1);
        grid.Children.Add(title);
        grid.Children.Add(right);

        return new Border
        {
            Style = (Style)FindResource("Card"),
            Margin = new Thickness(0, 0, 0, 10),
            Child = grid,
        };
    }

    async Task InstallAsync(string id)
    {
        if (_installing) return;
        _installing = true;
        try
        {
            ProgressCard.Visibility = Visibility.Visible;
            ProgressLabel.Text = $"正在安装 {id}…";
            Progress.Value = 0;

            var started = await _api.PostAsync($"/api/components/{id}/install", new { });
            var jobId = Overview.Str(started, "job");
            if (string.IsNullOrEmpty(jobId) && Overview.Prop(started, "job") is { ValueKind: JsonValueKind.Object } jobObj)
                jobId = Overview.Str(jobObj, "id");

            for (var i = 0; i < 3600 && !string.IsNullOrEmpty(jobId); i++)
            {
                await Task.Delay(400);
                var state = await _api.GetAsync($"/api/components/job/{jobId}");
                var job = Overview.Prop(state, "job");
                if (job.ValueKind != JsonValueKind.Object) break;
                var percent = Overview.Num(job, "percent");
                Progress.Value = percent;
                ProgressPercent.Text = $"{percent:0}%";
                ProgressLabel.Text = $"{Overview.Str(job, "message")}";
                var finished = Overview.Str(job, "finishedAt");
                if (!string.IsNullOrEmpty(finished))
                {
                    var status = Overview.Str(job, "status");
                    ProgressLabel.Text = status == "done" ? "安装完成" : $"安装失败：{Overview.Str(job, "message")}";
                    break;
                }
            }

            await Task.Delay(600);
            ProgressCard.Visibility = Visibility.Collapsed;
            await RefreshAsync();
        }
        catch (Exception ex)
        {
            ProgressLabel.Text = "安装失败：" + ex.Message;
        }
        finally { _installing = false; }
    }

    async void Refresh_Click(object sender, RoutedEventArgs e) => await RefreshAsync();

    async void InstallRecommended_Click(object sender, RoutedEventArgs e)
    {
        if (_installing) return;
        _installing = true;
        try
        {
            ProgressCard.Visibility = Visibility.Visible;
            ProgressLabel.Text = "正在安装推荐组件…";
            var started = await _api.PostAsync("/api/components/install-recommended", new { });
            var jobId = Overview.Str(started, "job");
            while (!string.IsNullOrEmpty(jobId))
            {
                await Task.Delay(600);
                var state = await _api.GetAsync($"/api/components/job/{jobId}");
                var job = Overview.Prop(state, "job");
                if (job.ValueKind != JsonValueKind.Object) break;
                Progress.Value = Overview.Num(job, "percent");
                ProgressPercent.Text = $"{Progress.Value:0}%";
                ProgressLabel.Text = Overview.Str(job, "message");
                if (!string.IsNullOrEmpty(Overview.Str(job, "finishedAt"))) break;
            }
            ProgressLabel.Text = "推荐组件已处理完";
            await Task.Delay(700);
            ProgressCard.Visibility = Visibility.Collapsed;
            await RefreshAsync();
        }
        catch (Exception ex) { ProgressLabel.Text = "安装失败：" + ex.Message; }
        finally { _installing = false; }
    }
}