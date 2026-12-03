// MSweb native launcher (C# 5 / .NET Framework 4.x, compiled by csc.exe).
//
// One MSweb.exe that:
//   * finds a Node runtime (runtime\node.exe → PATH → Program Files), and if
//     none exists offers to download the official portable Node zip
//   * starts app\main.mjs hidden, waits for /api/health, opens the panel
//   * lives in the notification area with start / stop / folders / quit
//
// Deliberately no installer, no registry writes, no admin rights.

using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

namespace MSwebLite
{
    static class Program
    {
        public const string AppTitle = "MSweb";
        public const string NodeVersion = "v22.23.2";
        public static string Root;
        public static bool NoBrowser;

        [STAThread]
        static void Main(string[] args)
        {
            Root = Path.GetDirectoryName(Application.ExecutablePath);
            foreach (string arg in args)
            {
                if (string.Equals(arg, "--no-browser", StringComparison.OrdinalIgnoreCase)) NoBrowser = true;
            }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new TrayApp());
        }
    }

    class TrayApp : ApplicationContext
    {
        private readonly NotifyIcon tray;
        private Process child;
        private string panelUrl;
        private readonly string logFile;
        private readonly object logLock = new object();
        private readonly System.Windows.Forms.Timer healthTimer;
        private bool quitting;
        private bool componentsChecked;

        public TrayApp()
        {
            panelUrl = "http://127.0.0.1:" + ReadPanelPort() + "/";
            logFile = Path.Combine(Program.Root, "data", "logs", "tray-console.log");
            try { Directory.CreateDirectory(Path.GetDirectoryName(logFile)); } catch { }

            tray = new NotifyIcon();
            tray.Icon = LoadIcon();
            tray.Text = Program.AppTitle;
            tray.Visible = true;

            var menu = new ContextMenuStrip();
            menu.Items.Add("打开面板 / Open panel", null, delegate { OpenPanel(); });
            menu.Items.Add("启动 / Start", null, delegate { StartPanel(true); });
            menu.Items.Add("停止 / Stop", null, delegate { StopPanel(); });
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("下载组件 / Components", null, delegate { OpenUrl(PanelUrl() + "#/settings"); });
            menu.Items.Add("组件目录 / components", null, delegate { OpenFolder("components"); });
            menu.Items.Add("数据目录 / data", null, delegate { OpenFolder("data"); });
            menu.Items.Add("日志 / logs", null, delegate { OpenFolder(Path.Combine("data", "logs")); });
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("退出 / Quit", null, delegate { Quit(); });
            tray.ContextMenuStrip = menu;
            tray.DoubleClick += delegate { OpenPanel(); };

            healthTimer = new System.Windows.Forms.Timer();
            healthTimer.Interval = 2000;
            healthTimer.Tick += delegate { OnTick(); };
            healthTimer.Start();

            StartPanel(false);
        }

        /* ------------------------------------------------------------ startup */

        private void OnTick()
        {
            if (quitting) return;
            bool running = child != null && !child.HasExited;
            tray.Text = Program.AppTitle + (running ? " — 运行中" : " — 已停止");
            if (running && !componentsChecked && DateTime.Now.Second % 4 == 0)
            {
                componentsChecked = true;
                if (ComponentsMissing())
                {
                    tray.BalloonTipTitle = Program.AppTitle;
                    tray.BalloonTipText = "组件还没下载。右键 → 下载组件，选“一键安装推荐组件”。";
                    tray.ShowBalloonTip(6000);
                }
            }
        }

        private bool ComponentsMissing()
        {
            string dir = Path.Combine(Program.Root, "components");
            return !File.Exists(Path.Combine(dir, "nginx", "nginx.exe"));
        }

        private void StartPanel(bool announce)
        {
            if (child != null && !child.HasExited)
            {
                if (announce) OpenPanel();
                return;
            }
            string node = EnsureNode();
            if (node == null) return;

            string main = Path.Combine(Program.Root, "app", "main.mjs");
            if (!File.Exists(main))
            {
                MessageBox.Show("找不到 app\\main.mjs。\n请把 MSweb.exe 放在 MSweb 目录根部。",
                    Program.AppTitle, MessageBoxButtons.OK, MessageBoxIcon.Error);
                return;
            }

            var psi = new ProcessStartInfo(node, "\"" + main + "\" --no-tray --no-browser");
            psi.WorkingDirectory = Program.Root;
            psi.UseShellExecute = false;
            psi.CreateNoWindow = true;
            psi.RedirectStandardOutput = true;
            psi.RedirectStandardError = true;
            // Double-clicked the exe: this machine opens the panel without a password.
            // start.bat / node app\main.mjs do not set this, so the terminal keeps asking.
            psi.EnvironmentVariables["MSWEB_LOCAL_TRUST"] = "1";

            try
            {
                var proc = new Process();
                proc.StartInfo = psi;
                proc.OutputDataReceived += delegate(object s, DataReceivedEventArgs e) { Log(e.Data); };
                proc.ErrorDataReceived += delegate(object s, DataReceivedEventArgs e) { Log(e.Data); };
                proc.Start();
                proc.BeginOutputReadLine();
                proc.BeginErrorReadLine();
                child = proc;
            }
            catch (Exception ex)
            {
                MessageBox.Show("启动失败 / failed to start:\n" + ex.Message, Program.AppTitle,
                    MessageBoxButtons.OK, MessageBoxIcon.Error);
                return;
            }

            panelUrl = "http://127.0.0.1:" + ReadPanelPort() + "/";
            bool up = false;
            for (int i = 0; i < 60; i++)
            {
                Thread.Sleep(500);
                if (child.HasExited) break;
                if (Healthy(PanelUrl())) { up = true; break; }
            }
            if (up && !Program.NoBrowser) OpenUrl(PanelUrl());
            else if (!up && announce)
                MessageBox.Show("面板还没起来。请查看 data\\logs\\tray-console.log。",
                    Program.AppTitle, MessageBoxButtons.OK, MessageBoxIcon.Warning);
        }

        private void StopPanel()
        {
            if (child != null && !child.HasExited)
            {
                try
                {
                    var psi = new ProcessStartInfo("taskkill", "/PID " + child.Id + " /T /F");
                    psi.UseShellExecute = false;
                    psi.CreateNoWindow = true;
                    Process.Start(psi).WaitForExit(5000);
                }
                catch { try { child.Kill(); } catch { } }
                try { child.WaitForExit(3000); } catch { }
            }
            child = null;

            string pidFile = Path.Combine(Program.Root, "data", "run", "panel.pid");
            try
            {
                if (File.Exists(pidFile))
                {
                    int pid;
                    if (int.TryParse(File.ReadAllText(pidFile).Trim(), out pid) && pid > 0)
                    {
                        var psi = new ProcessStartInfo("taskkill", "/PID " + pid + " /T /F");
                        psi.UseShellExecute = false;
                        psi.CreateNoWindow = true;
                        Process.Start(psi).WaitForExit(4000);
                    }
                    File.Delete(pidFile);
                }
            }
            catch { }
        }

        private void Quit()
        {
            quitting = true;
            healthTimer.Stop();
            StopPanel();
            tray.Visible = false;
            tray.Dispose();
            ExitThread();
        }

        /* --------------------------------------------------------------- node */

        private string EnsureNode()
        {
            string bundled = Path.Combine(Program.Root, "runtime", "node.exe");
            if (File.Exists(bundled)) return bundled;

            string onPath = WhichNode();
            if (onPath != null) return onPath;

            var answer = MessageBox.Show(
                "没找到 Node.js 运行时。\n\n" +
                "Node.js runtime was not found.\n\n" +
                "是否自动下载便携版 Node " + Program.NodeVersion + "（约 34 MB，解压到 runtime\\）？\n" +
                "Download the portable Node runtime now (~34 MB)?",
                Program.AppTitle, MessageBoxButtons.YesNo, MessageBoxIcon.Question);
            if (answer != DialogResult.Yes) return null;

            string zip = Path.Combine(Path.GetTempPath(), "msweb-node-" + Program.NodeVersion + ".zip");
            string[] urls = new string[]
            {
                "https://npmmirror.com/mirrors/node/" + Program.NodeVersion + "/node-" + Program.NodeVersion + "-win-x64.zip",
                "https://nodejs.org/dist/" + Program.NodeVersion + "/node-" + Program.NodeVersion + "-win-x64.zip"
            };
            if (!DownloadWithProgress(urls, zip)) return null;

            using (var form = new BusyForm("正在解压 Node 运行时… / Extracting Node…"))
            {
                form.Show();
                Application.DoEvents();
                try
                {
                    string tmp = Path.Combine(Path.GetTempPath(), "msweb-node-extract-" + Guid.NewGuid().ToString("N"));
                    Directory.CreateDirectory(tmp);
                    ZipFile.ExtractToDirectory(zip, tmp);
                    string inner = null;
                    foreach (string dir in Directory.GetDirectories(tmp)) { inner = dir; break; }
                    if (inner == null) throw new Exception("压缩包结构异常 / unexpected archive layout");

                    string runtime = Path.Combine(Program.Root, "runtime");
                    if (Directory.Exists(runtime)) Directory.Delete(runtime, true);
                    Directory.CreateDirectory(runtime);
                    foreach (string file in Directory.GetFiles(inner))
                        File.Move(file, Path.Combine(runtime, Path.GetFileName(file)));
                    foreach (string dir in Directory.GetDirectories(inner))
                        Directory.Move(dir, Path.Combine(runtime, Path.GetFileName(dir)));
                    Directory.Delete(tmp, true);
                    try { File.Delete(zip); } catch { }
                }
                catch (Exception ex)
                {
                    form.Close();
                    MessageBox.Show("解压失败 / extraction failed:\n" + ex.Message, Program.AppTitle,
                        MessageBoxButtons.OK, MessageBoxIcon.Error);
                    return null;
                }
                form.Close();
            }
            return File.Exists(bundled) ? bundled : null;
        }

        private bool DownloadWithProgress(string[] urls, string destination)
        {
            foreach (string url in urls)
            {
                var form = new DownloadForm(url, destination);
                form.ShowDialog();
                if (form.Success) return true;
            }
            MessageBox.Show("Node 运行时下载失败，请检查网络，或手动把 node.exe 放到 runtime\\ 目录。\n\n" +
                "Download failed. Put node.exe into the runtime folder manually.",
                Program.AppTitle, MessageBoxButtons.OK, MessageBoxIcon.Error);
            return false;
        }

        private static string WhichNode()
        {
            string path = Environment.GetEnvironmentVariable("PATH") ?? "";
            foreach (string dir in path.Split(Path.PathSeparator))
            {
                if (dir.Trim().Length == 0) continue;
                try
                {
                    string candidate = Path.Combine(dir.Trim(), "node.exe");
                    if (File.Exists(candidate)) return candidate;
                }
                catch { }
            }
            string[] guesses = new string[]
            {
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "nodejs", "node.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "nodejs", "node.exe")
            };
            foreach (string guess in guesses) if (File.Exists(guess)) return guess;
            return null;
        }

        /* -------------------------------------------------------------- panel */

        private string PanelUrl()
        {
            panelUrl = "http://127.0.0.1:" + ReadPanelPort() + "/";
            return panelUrl;
        }

        private int ReadPanelPort()
        {
            string config = Path.Combine(Program.Root, "data", "config.json");
            try
            {
                if (File.Exists(config))
                {
                    string text = File.ReadAllText(config);
                    var json = new JavaScriptSerializer().DeserializeObject(text) as Dictionary<string, object>;
                    if (json != null)
                    {
                        object panel;
                        if (json.TryGetValue("panel", out panel))
                        {
                            var p = panel as Dictionary<string, object>;
                            if (p != null)
                            {
                                int port = ToPort(p, "runtimePort");
                                if (port == 0) port = ToPort(p, "port");
                                if (port > 0) return port;
                            }
                        }
                    }
                }
            }
            catch { }
            return 8080;
        }

        private static int ToPort(Dictionary<string, object> map, string key)
        {
            object value;
            if (!map.TryGetValue(key, out value) || value == null) return 0;
            int port;
            if (int.TryParse(Convert.ToString(value), out port) && port > 0 && port < 65536) return port;
            return 0;
        }

        private bool Healthy(string url)
        {
            try
            {
                var req = (HttpWebRequest)WebRequest.Create(url + "api/health");
                req.Timeout = 1500;
                req.Method = "GET";
                using (var res = (HttpWebResponse)req.GetResponse()) { return res.StatusCode == HttpStatusCode.OK; }
            }
            catch { return false; }
        }

        private void OpenPanel()
        {
            if (child == null || child.HasExited) StartPanel(false);
            OpenUrl(PanelUrl());
        }

        private void OpenUrl(string url)
        {
            try { Process.Start(new ProcessStartInfo(url) { UseShellExecute = true }); }
            catch (Exception ex) { MessageBox.Show(url + "\n" + ex.Message, Program.AppTitle); }
        }

        private void OpenFolder(string relative)
        {
            string path = Path.Combine(Program.Root, relative);
            try { Directory.CreateDirectory(path); Process.Start("explorer.exe", "\"" + path + "\""); }
            catch { }
        }

        private void Log(string line)
        {
            if (line == null) return;
            try
            {
                lock (logLock)
                {
                    File.AppendAllText(logFile, line + Environment.NewLine, Encoding.UTF8);
                }
            }
            catch { }
        }

        private Icon LoadIcon()
        {
            try
            {
                string ico = Path.Combine(Program.Root, "build", "msweb.ico");
                if (File.Exists(ico)) return new Icon(ico);
            }
            catch { }
            try { return Icon.ExtractAssociatedIcon(Application.ExecutablePath); }
            catch { return SystemIcons.Application; }
        }
    }

    /* ------------------------------------------------------------ small forms */

    class DownloadForm : Form
    {
        private readonly WebClient client;
        private readonly ProgressBar bar;
        private readonly Label label;
        private readonly string destination;
        private readonly string url;
        public bool Success;

        public DownloadForm(string url, string destination)
        {
            this.url = url;
            this.destination = destination;
            Text = Program.AppTitle + " — 下载 Node 运行时";
            FormBorderStyle = FormBorderStyle.FixedDialog;
            StartPosition = FormStartPosition.CenterScreen;
            MaximizeBox = false;
            MinimizeBox = false;
            ClientSize = new Size(440, 120);

            label = new Label();
            label.Text = "正在连接 / connecting …";
            label.SetBounds(16, 14, 408, 40);
            Controls.Add(label);

            bar = new ProgressBar();
            bar.SetBounds(16, 58, 408, 20);
            bar.Minimum = 0;
            bar.Maximum = 100;
            Controls.Add(bar);

            var cancel = new Button();
            cancel.Text = "取消 / Cancel";
            cancel.SetBounds(348, 86, 76, 26);
            cancel.Click += delegate { try { client.CancelAsync(); } catch { } Close(); };
            Controls.Add(cancel);

            client = new WebClient();
            client.Headers.Add("User-Agent", "MSweb launcher");
            client.DownloadProgressChanged += delegate(object s, DownloadProgressChangedEventArgs e)
            {
                bar.Value = Math.Min(100, e.ProgressPercentage);
                label.Text = string.Format("正在下载 {0} / downloading  {1:0.0} MB / {2:0.0} MB",
                    new Uri(url).Host, e.BytesReceived / 1048576.0, e.TotalBytesToReceive / 1048576.0);
            };
            client.DownloadFileCompleted += delegate(object s, AsyncCompletedEventArgs e)
            {
                if (e.Error == null && !e.Cancelled && File.Exists(destination))
                {
                    Success = true;
                }
                else if (e.Error != null)
                {
                    label.Text = "下载失败 / failed: " + e.Error.Message;
                    Thread.Sleep(1200);
                }
                Close();
            };
        }

        protected override void OnShown(EventArgs e)
        {
            base.OnShown(e);
            try { client.DownloadFileAsync(new Uri(url), destination); }
            catch (Exception ex) { label.Text = ex.Message; }
        }
    }

    class BusyForm : Form
    {
        public BusyForm(string text)
        {
            Text = Program.AppTitle;
            FormBorderStyle = FormBorderStyle.FixedDialog;
            StartPosition = FormStartPosition.CenterScreen;
            ControlBox = false;
            ClientSize = new Size(360, 80);
            var label = new Label();
            label.Text = text;
            label.SetBounds(16, 24, 328, 24);
            Controls.Add(label);
        }
    }
}
