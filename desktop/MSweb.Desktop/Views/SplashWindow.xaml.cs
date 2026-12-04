using System.Windows;

namespace MSweb.Desktop.Views;

public partial class SplashWindow : Window
{
    public SplashWindow()
    {
        InitializeComponent();
        var v = typeof(App).Assembly.GetName().Version;
        VersionText.Text = $"桌面版 v{v?.Major}.{v?.Minor}.{v?.Build ?? 0}";
    }

    public void SetStatus(string text)
    {
        if (!Dispatcher.CheckAccess())
        {
            Dispatcher.Invoke(() => SetStatus(text));
            return;
        }
        StatusText.Text = text;
    }
}