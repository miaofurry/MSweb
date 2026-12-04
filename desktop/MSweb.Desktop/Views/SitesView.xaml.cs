using System.Text.Json;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using MSweb.Desktop.Models;
using MSweb.Desktop.Services;

namespace MSweb.Desktop.Views;

public partial class SitesView : UserControl, IRefreshable
{
    readonly ApiClient _api;
    readonly List<SiteItem> _sites = new();

    public SitesView(ApiClient api)
    {
        InitializeComponent();
        _api = api;
    }

    public async Task RefreshAsync()
    {
        try
        {
            var data = await _api.GetAsync("/api/sites");
            _sites.Clear();
            if (data.TryGetProperty("sites", out var arr))
                foreach (var item in arr.EnumerateArray())
                    _sites.Add(SiteItem.Parse(item));

            SubtitleText.Text = _sites.Count == 0
                ? "还没有站点，点右上角「新建站点」建一个"
                : $"共 {_sites.Count} 个站点 · 配置文件在 data\\conf\\nginx";
            Render();
        }
        catch (Exception ex) { ShowError(ex.Message); }
    }

    public void ShowError(string message) => SubtitleText.Text = "读取失败：" + message;

    void Render()
    {
        SiteList.Children.Clear();
        for (var i = 0; i < _sites.Count; i++)
            SiteList.Children.Add(BuildRow(_sites[i], i));
    }

    FrameworkElement BuildRow(SiteItem site, int index)
    {
        var grid = new Grid();
        double[] widths = { 2, 2, 0, 0, 0 };
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(2, GridUnitType.Star) });
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(2, GridUnitType.Star) });
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(70) });
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(90) });
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(150) });

        var name = new StackPanel();
        name.Children.Add(new TextBlock { Text = site.Name, FontWeight = FontWeights.SemiBold });
        var flags = new List<string>();
        if (site.Php) flags.Add("PHP");
        if (site.Https) flags.Add("HTTPS");
        name.Children.Add(new TextBlock
        {
            Text = flags.Count > 0 ? string.Join(" · ", flags) : "静态",
            FontSize = 11,
            Foreground = (Brush)FindResource("MutedBrush"),
        });

        var domain = new TextBlock
        {
            Text = string.IsNullOrWhiteSpace(site.Domain) ? "（未绑定域名）" : site.Domain,
            VerticalAlignment = VerticalAlignment.Center,
            TextTrimming = TextTrimming.CharacterEllipsis,
        };
        var port = new TextBlock
        {
            Text = site.Port.ToString(),
            VerticalAlignment = VerticalAlignment.Center,
            Foreground = (Brush)FindResource("MutedBrush"),
        };
        var state = new TextBlock
        {
            Text = site.Enabled ? "已启用" : "已停用",
            VerticalAlignment = VerticalAlignment.Center,
            Foreground = (Brush)FindResource(site.Enabled ? "Ok" : "MutedBrush"),
        };

        var actions = new StackPanel { Orientation = Orientation.Horizontal, HorizontalAlignment = HorizontalAlignment.Right };
        var toggle = new Button { Content = site.Enabled ? "停用" : "启用", Margin = new Thickness(0, 0, 6, 0) };
        toggle.Click += async (_, _) => await CallAsync($"/api/sites/{site.Id}/toggle", new { });
        var open = new Button { Content = "打开", Margin = new Thickness(0, 0, 6, 0) };
        open.Click += (_, _) => DashboardView.Directory_Open(site.Root);
        var remove = new Button { Content = "删除" };
        remove.Click += async (_, _) =>
        {
            if (MessageBox.Show($"删除站点「{site.Name}」？\n\n会同时删除它的目录和配置。", "MSweb",
                    MessageBoxButton.YesNo, MessageBoxImage.Warning) != MessageBoxResult.Yes) return;
            await CallAsync($"/api/sites/{site.Id}", new { confirm = true, removeFiles = true }, delete: true);
        };
        actions.Children.Add(toggle);
        actions.Children.Add(open);
        actions.Children.Add(remove);

        Grid.SetColumn(name, 0);
        Grid.SetColumn(domain, 1);
        Grid.SetColumn(port, 2);
        Grid.SetColumn(state, 3);
        Grid.SetColumn(actions, 4);
        grid.Children.Add(name);
        grid.Children.Add(domain);
        grid.Children.Add(port);
        grid.Children.Add(state);
        grid.Children.Add(actions);

        return new Border
        {
            Padding = new Thickness(16, 12, 16, 12),
            Margin = new Thickness(0, 0, 0, 8),
            CornerRadius = new CornerRadius(12),
            Background = (Brush)FindResource(index % 2 == 0 ? "Surface" : "SurfaceAlt"),
            Child = grid,
        };
    }

    async Task CallAsync(string path, object body, bool delete = false)
    {
        try
        {
            if (delete) await _api.DeleteAsync(path, body);
            else await _api.PostAsync(path, body);
            await RefreshAsync();
        }
        catch (Exception ex) { ShowError(ex.Message); }
    }

    async void Refresh_Click(object sender, RoutedEventArgs e) => await RefreshAsync();

    async void New_Click(object sender, RoutedEventArgs e)
    {
        var dialog = new NewSiteDialog { Owner = Window.GetWindow(this) };
        if (dialog.ShowDialog() != true) return;
        try
        {
            await _api.PostAsync("/api/sites", dialog.Payload);
            await RefreshAsync();
        }
        catch (Exception ex) { ShowError(ex.Message); }
    }
}