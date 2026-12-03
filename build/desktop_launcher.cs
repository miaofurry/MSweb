using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Web.WebView2.WinForms;
using Microsoft.Web.WebView2.Core;

namespace MSwebDesktop
{
    static class Program
    {
        public const string AppTitle = "MSweb-Lite 桌面版";
        static Mutex mutex;

        [STAThread]
        static void Main()
        {
            bool created;
            mutex = new Mutex(true, "MSweb-Lite-Desktop", out created);
            if (!created)
            {
                MessageBox.Show("MSweb-Lite 桌面版已经在运行了。", AppTitle, MessageBoxButtons.OK, MessageBoxIcon.Information);
                return;
            }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            try
            {
                Application.Run(new MainForm());
            }
            finally
            {
                mutex.ReleaseMutex();
            }
        }
    }

    class MainForm : Form
    {
        readonly string root;
        readonly WebView2 view;
        readonly NotifyIcon tray;
        readonly Label splash;
        Process server;
        string url;
        bool quitting;

        public MainForm()
        {
            root = Path.GetDirectoryName(Application.ExecutablePath);
            Text = Program.AppTitle;
            Width = 1280; Height = 840;
            MinimumSize = new Size(960, 640);
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = Color.FromArgb(24, 24, 28);
            try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }

            splash = new Label();
            splash.Text = "正在启动本地服务…";
            splash.ForeColor = Color.FromArgb(255, 170, 80);
            splash.Font = new Font("Microsoft YaHei UI", 12f);
            splash.AutoSize = false;
            splash.Dock = DockStyle.Fill;
            splash.TextAlign = ContentAlignment.MiddleCenter;
            Controls.Add(splash);

            view = new WebView2();
            view.Dock = DockStyle.Fill;
            view.Visible = false;
            Controls.Add(view);

            tray = new NotifyIcon();
            tray.Text = Program.AppTitle;
            try { tray.Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { tray.Icon = SystemIcons.Application; }
            var menu = new ContextMenuStrip();
            menu.Items.Add("打开面板", null, delegate { RestoreWindow(); });
            menu.Items.Add("重启服务", null, delegate { RestartServer(); });
            menu.Items.Add("打开数据目录", null, delegate { OpenFolder(Path.Combine(root, "data")); });
            menu.Items.Add("打开组件目录", null, delegate { OpenFolder(Path.Combine(root, "components")); });
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("退出", null, delegate { Quit(); });
            tray.ContextMenuStrip = menu;
            tray.Visible = true;
            tray.DoubleClick += delegate { RestoreWindow(); };

            Load += delegate { StartServer(); };
            FormClosing += OnClosing;
        }

        void OnClosing(object sender, FormClosingEventArgs e)
        {
            if (!quitting && e.CloseReason == CloseReason.UserClosing)
            {
                e.Cancel = true;
                Hide();
                tray.ShowBalloonTip(1500, Program.AppTitle, "已最小化到托盘，服务继续运行。", ToolTipIcon.Info);
                return;
            }
            StopServer();
            tray.Visible = false;
        }

        void RestoreWindow()
        {
            Show();
            WindowState = FormWindowState.Normal;
            Activate();
        }

        void Quit()
        {
            quitting = true;
            Close();
        }

        static void OpenFolder(string p)
        {
            try { if (!Directory.Exists(p)) Directory.CreateDirectory(p); Process.Start("explorer.exe", p); } catch { }
        }

        string FindNode()
        {
            string bundled = Path.Combine(root, "runtime", "node.exe");
            if (File.Exists(bundled)) return bundled;
            string path = Environment.GetEnvironmentVariable("PATH") ?? "";
            foreach (string dir in path.Split(';'))
            {
                if (dir.Trim().Length == 0) continue;
                try
                {
                    string candidate = Path.Combine(dir.Trim(), "node.exe");
                    if (File.Exists(candidate)) return candidate;
                }
                catch { }
            }
            string pf = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "nodejs", "node.exe");
            if (File.Exists(pf)) return pf;
            return null;
        }

        void StartServer()
        {
            string node = FindNode();
            if (node == null)
            {
                MessageBox.Show("找不到 Node 运行环境。\n\n桌面版安装包应自带 runtime\\node.exe，请重新安装。", Program.AppTitle, MessageBoxButtons.OK, MessageBoxIcon.Error);
                return;
            }
            int port = 18080;
            for (int i = 0; i < 8; i++)
            {
                if (!PortBusy(port + i)) { port = port + i; break; }
            }
            url = "http://127.0.0.1:" + port + "/";

            ProcessStartInfo psi = new ProcessStartInfo();
            psi.FileName = node;
            psi.Arguments = "app\\main.mjs --desktop --no-tray --no-browser --port " + port;
            psi.WorkingDirectory = root;
            psi.UseShellExecute = false;
            psi.CreateNoWindow = true;
            psi.RedirectStandardOutput = true;
            psi.RedirectStandardError = true;
            psi.EnvironmentVariables["MSWEB_DESKTOP"] = "1";
            try
            {
                server = new Process();
                server.StartInfo = psi;
                server.EnableRaisingEvents = true;
                server.Exited += delegate { };
                server.Start();
                server.BeginOutputReadLine();
                server.BeginErrorReadLine();
            }
            catch (Exception ex)
            {
                MessageBox.Show("启动本地服务失败：" + ex.Message, Program.AppTitle, MessageBoxButtons.OK, MessageBoxIcon.Error);
                return;
            }

            ThreadPool.QueueUserWorkItem(delegate { WaitAndShow(port); });
        }

        static bool PortBusy(int port)
        {
            try
            {
                using (var c = new System.Net.Sockets.TcpClient())
                {
                    var ar = c.BeginConnect("127.0.0.1", port, null, null);
                    if (!ar.AsyncWaitHandle.WaitOne(200)) return false;
                    c.EndConnect(ar);
                    return true;
                }
            }
            catch { return false; }
        }

        void WaitAndShow(int port)
        {
            string health = "http://127.0.0.1:" + port + "/api/health";
            for (int i = 0; i < 120; i++)
            {
                try
                {
                    var req = (HttpWebRequest)WebRequest.Create(health);
                    req.Timeout = 1000;
                    using (var res = (HttpWebResponse)req.GetResponse())
                    {
                        if (res.StatusCode == HttpStatusCode.OK) break;
                    }
                }
                catch { }
                Thread.Sleep(400);
                if (i == 119)
                {
                    BeginInvoke((Action)delegate
                    {
                        splash.Text = "本地服务启动超时，请查看 data\\logs\\ 下的日志。";
                    });
                    return;
                }
            }
            BeginInvoke((Action)delegate { ShowPanel(); });
        }

        async void ShowPanel()
        {
            try
            {
                string profile = Path.Combine(root, "data", "webview2");
                Directory.CreateDirectory(profile);
                var env = await CoreWebView2Environment.CreateAsync(null, profile, null);
                await view.EnsureCoreWebView2Async(env);
                var settings = view.CoreWebView2.Settings;
                settings.AreDefaultContextMenusEnabled = false;
                settings.AreDevToolsEnabled = false;
                settings.IsStatusBarEnabled = false;
                settings.AreBrowserAcceleratorKeysEnabled = false;
                view.CoreWebView2.Navigate(url);
                view.Visible = true;
                splash.Visible = false;
            }
            catch (Exception ex)
            {
                splash.Text = "无法加载界面：" + ex.Message + "\n（需要 Microsoft Edge WebView2 运行时）";
            }
        }

        void RestartServer()
        {
            StopServer();
            splash.Visible = true;
            splash.Text = "正在重启本地服务…";
            view.Visible = false;
            StartServer();
        }

        void StopServer()
        {
            try
            {
                if (server != null && !server.HasExited)
                {
                    server.Kill();
                    server.WaitForExit(4000);
                }
            }
            catch { }
            server = null;
        }
    }
}
