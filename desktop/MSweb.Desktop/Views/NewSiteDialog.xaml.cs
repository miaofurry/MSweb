using System.Text.RegularExpressions;
using System.Windows;

namespace MSweb.Desktop.Views;

public partial class NewSiteDialog : Window
{
    public object Payload { get; private set; } = new { };

    public NewSiteDialog() => InitializeComponent();

    void Cancel_Click(object sender, RoutedEventArgs e) => DialogResult = false;

    void Create_Click(object sender, RoutedEventArgs e)
    {
        var name = NameBox.Text.Trim();
        if (!Regex.IsMatch(name, "^[a-zA-Z0-9][a-zA-Z0-9_-]{1,31}$"))
        {
            Fail("站点名只能用小写字母、数字、- 和 _，2–32 位");
            return;
        }
        if (!int.TryParse(PortBox.Text.Trim(), out var port) || port < 1 || port > 65535)
        {
            Fail("端口要填 1–65535 的数字");
            return;
        }

        Payload = new
        {
            name,
            domains = DomainBox.Text,
            port,
            php = PhpBox.IsChecked == true,
            https = HttpsBox.IsChecked == true,
        };
        DialogResult = true;
    }

    void Fail(string message)
    {
        ErrorText.Text = message;
        ErrorText.Visibility = Visibility.Visible;
    }
}