using System.Drawing;
using System.Windows;
using WF = System.Windows.Forms;

namespace MSweb.Desktop;

/// <summary>托盘图标：关窗后服务继续跑，图标上右键可以回来或退出。</summary>
public static class Tray
{
    static WF.NotifyIcon? _icon;
    static bool _hintShown;

    public static void Show(MainWindow window)
    {
        if (_icon is null)
        {
            var menu = new WF.ContextMenuStrip();
            menu.Items.Add("打开主窗口", null, (_, _) => window.Dispatcher.Invoke(window.RestoreFromTray));
            menu.Items.Add("在浏览器中打开", null, (_, _) =>
                window.Dispatcher.Invoke(() => MainWindow.RunDetached("http://127.0.0.1:" + Port())));
            menu.Items.Add(new WF.ToolStripSeparator());
            menu.Items.Add("退出", null, (_, _) => window.Dispatcher.Invoke(() =>
            {
                var host = App.Backend;
                host?.StopServicesAsync().GetAwaiter().GetResult();
                host?.Dispose();
                Remove();
                Application.Current.Shutdown();
            }));

            _icon = new WF.NotifyIcon
            {
                Icon = MakeIcon(),
                Text = "MSweb 桌面版 — 服务运行中",
                Visible = true,
                ContextMenuStrip = menu,
            };
            _icon.DoubleClick += (_, _) => window.Dispatcher.Invoke(window.RestoreFromTray);
        }
        _icon.Visible = true;
    }

    static int Port() => App.Backend?.Port ?? 8080;

    /// <summary>第一次收进托盘时提示一次，让用户知道图标在哪。</summary>
    public static void NotifyOnce()
    {
        if (_hintShown || _icon is null) return;
        _hintShown = true;
        try
        {
            _icon.ShowBalloonTip(3000, "MSweb 仍在后台运行",
                "窗口已收进托盘，双击图标恢复，右键可退出。", WF.ToolTipIcon.Info);
        }
        catch { /* some shells disable balloons */ }
    }

    public static void Remove()
    {
        if (_icon is null) return;
        _icon.Visible = false;
        _icon.Dispose();
        _icon = null;
    }

    /// <summary>运行时画一个橙色猫爪，省掉独立的 .ico 资源。</summary>
    static Icon MakeIcon()
    {
        using var bmp = new Bitmap(32, 32);
        using (var g = Graphics.FromImage(bmp))
        {
            g.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
            g.Clear(System.Drawing.Color.Transparent);
            using var brush = new SolidBrush(System.Drawing.Color.FromArgb(255, 140, 66));
            g.FillEllipse(brush, 7, 15, 18, 14);
            g.FillEllipse(brush, 2, 8, 7, 8);
            g.FillEllipse(brush, 10, 3, 7, 8);
            g.FillEllipse(brush, 19, 3, 7, 8);
            g.FillEllipse(brush, 25, 9, 7, 8);
        }
        return Icon.FromHandle(bmp.GetHicon());
    }
}