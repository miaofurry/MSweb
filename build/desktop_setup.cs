using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Threading;
using System.Windows.Forms;

namespace MSwebSetup
{
    class SetupForm : Form
    {
        readonly TextBox pathBox;
        readonly Button browse;
        readonly Button install;
        readonly ProgressBar bar;
        readonly Label status;
        readonly CheckBox launch;
        readonly string source;

        public SetupForm()
        {
            source = Path.Combine(Path.GetDirectoryName(Application.ExecutablePath), "payload");
            Text = "MSweb-Lite 桌面版 安装程序";
            Width = 620; Height = 330;
            FormBorderStyle = FormBorderStyle.FixedDialog;
            StartPosition = FormStartPosition.CenterScreen;
            MaximizeBox = false; MinimizeBox = false;
            BackColor = Color.FromArgb(250, 247, 242);
            Font = new Font("Microsoft YaHei UI", 9f);

            var title = new Label();
            title.Text = "MSweb-Lite 桌面版";
            title.Font = new Font("Microsoft YaHei UI", 16f, FontStyle.Bold);
            title.ForeColor = Color.FromArgb(210, 110, 30);
            title.SetBounds(24, 18, 400, 34);
            Controls.Add(title);

            var sub = new Label();
            sub.Text = "绿色便携的 Windows 建站面板 · 组件已内置 · 本机免登录";
            sub.ForeColor = Color.FromArgb(110, 105, 100);
            sub.SetBounds(26, 56, 520, 20);
            Controls.Add(sub);

            var lbl = new Label();
            lbl.Text = "安装位置：";
            lbl.SetBounds(26, 96, 80, 22);
            Controls.Add(lbl);

            pathBox = new TextBox();
            pathBox.Text = @"C:\MSweb-Lite";
            pathBox.SetBounds(108, 93, 380, 26);
            Controls.Add(pathBox);

            browse = new Button();
            browse.Text = "浏览…";
            browse.SetBounds(496, 92, 80, 28);
            browse.Click += delegate
            {
                using (var dlg = new FolderBrowserDialog())
                {
                    dlg.Description = "选择安装到哪个文件夹";
                    dlg.SelectedPath = pathBox.Text;
                    if (dlg.ShowDialog() == DialogResult.OK) pathBox.Text = dlg.SelectedPath;
                }
            };
            Controls.Add(browse);

            launch = new CheckBox();
            launch.Text = "安装完成后立即启动";
            launch.Checked = true;
            launch.SetBounds(108, 130, 260, 24);
            Controls.Add(launch);

            bar = new ProgressBar();
            bar.SetBounds(26, 168, 550, 16);
            bar.Style = ProgressBarStyle.Continuous;
            Controls.Add(bar);

            status = new Label();
            status.Text = "准备就绪。默认安装到 C 盘，可改到其他位置。";
            status.ForeColor = Color.FromArgb(110, 105, 100);
            status.SetBounds(26, 192, 550, 40);
            Controls.Add(status);

            install = new Button();
            install.Text = "开始安装";
            install.SetBounds(396, 244, 180, 38);
            install.BackColor = Color.FromArgb(240, 140, 50);
            install.ForeColor = Color.White;
            install.FlatStyle = FlatStyle.Flat;
            install.FlatAppearance.BorderSize = 0;
            install.Click += delegate { Install(); };
            Controls.Add(install);

            var cancel = new Button();
            cancel.Text = "取消";
            cancel.SetBounds(300, 244, 86, 38);
            cancel.Click += delegate { Close(); };
            Controls.Add(cancel);
        }

        void Install()
        {
            string target = pathBox.Text.Trim();
            if (target.Length < 4 || !Path.IsPathRooted(target))
            {
                MessageBox.Show("请填写完整的安装路径（例如 C:\\MSweb-Lite）。", Text, MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }
            if (!Directory.Exists(source))
            {
                MessageBox.Show("安装包不完整：找不到 payload 目录。\n请把压缩包完整解压后再运行 Setup.exe。", Text, MessageBoxButtons.OK, MessageBoxIcon.Error);
                return;
            }
            if (Directory.Exists(target) && Directory.GetFileSystemEntries(target).Length > 0)
            {
                var answer = MessageBox.Show("目标文件夹已有文件，继续会覆盖同名文件。是否继续？", Text, MessageBoxButtons.YesNo, MessageBoxIcon.Question);
                if (answer != DialogResult.Yes) return;
            }

            install.Enabled = false; browse.Enabled = false; pathBox.Enabled = false;
            bar.Value = 3;
            status.Text = "正在复制文件…";

            ThreadPool.QueueUserWorkItem(delegate
            {
                try
                {
                    CopyTree(source, target);
                    BeginInvoke((Action)delegate
                    {
                        bar.Value = 80;
                        status.Text = "正在创建快捷方式…";
                    });
                    CreateShortcuts(target);
                    BeginInvoke((Action)delegate
                    {
                        bar.Value = 100;
                        status.Text = "安装完成：" + target;
                    });
                    if (launch.Checked)
                    {
                        string exe = Path.Combine(target, "MSwebDesktop.exe");
                        if (File.Exists(exe)) Process.Start(exe);
                    }
                    Thread.Sleep(600);
                    BeginInvoke((Action)delegate { Close(); });
                }
                catch (Exception ex)
                {
                    BeginInvoke((Action)delegate
                    {
                        install.Enabled = true; browse.Enabled = true; pathBox.Enabled = true;
                        bar.Value = 0;
                        status.Text = "安装失败：" + ex.Message;
                        MessageBox.Show("安装失败：" + ex.Message, Text, MessageBoxButtons.OK, MessageBoxIcon.Error);
                    });
                }
            });
        }

        public static void CopyTree(string from, string to)
        {
            Directory.CreateDirectory(to);
            foreach (string dir in Directory.GetDirectories(from))
            {
                CopyTree(dir, Path.Combine(to, Path.GetFileName(dir)));
            }
            foreach (string file in Directory.GetFiles(from))
            {
                File.Copy(file, Path.Combine(to, Path.GetFileName(file)), true);
            }
        }

        public static void CreateShortcuts(string target)
        {
            string exe = Path.Combine(target, "MSwebDesktop.exe");
            if (!File.Exists(exe)) return;
            string desktop = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
            string programs = Environment.GetFolderPath(Environment.SpecialFolder.Programs);
            string menu = Path.Combine(programs, "MSweb-Lite");
            Directory.CreateDirectory(menu);
            MakeLink(exe, Path.Combine(desktop, "MSweb-Lite 桌面版.lnk"), target);
            MakeLink(exe, Path.Combine(menu, "MSweb-Lite 桌面版.lnk"), target);
        }

        public static void MakeLink(string exe, string link, string workdir)
        {
            try
            {
                Type shellType = Type.GetTypeFromProgID("WScript.Shell");
                object shell = Activator.CreateInstance(shellType);
                object shortcut = shellType.InvokeMember("CreateShortcut", System.Reflection.BindingFlags.InvokeMethod, null, shell, new object[] { link });
                Type shortcutType = shortcut.GetType();
                shortcutType.InvokeMember("TargetPath", System.Reflection.BindingFlags.SetProperty, null, shortcut, new object[] { exe });
                shortcutType.InvokeMember("WorkingDirectory", System.Reflection.BindingFlags.SetProperty, null, shortcut, new object[] { workdir });
                shortcutType.InvokeMember("IconLocation", System.Reflection.BindingFlags.SetProperty, null, shortcut, new object[] { exe + ",0" });
                shortcutType.InvokeMember("Save", System.Reflection.BindingFlags.InvokeMethod, null, shortcut, null);
            }
            catch { }
        }
    }

    static class Program
    {
        [STAThread]
        static void Main(string[] args)
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            // Silent mode for scripted installs: Setup.exe /S /D=C:\MSweb-Lite
            bool silent = false;
            string target = null;
            foreach (string arg in args)
            {
                if (arg.Equals("/S", StringComparison.OrdinalIgnoreCase)) silent = true;
                if (arg.StartsWith("/D=", StringComparison.OrdinalIgnoreCase)) target = arg.Substring(3).Trim('"');
            }
            if (silent)
            {
                string dir = target ?? @"C:\MSweb-Lite";
                string src = Path.Combine(Path.GetDirectoryName(Application.ExecutablePath), "payload");
                SetupForm.CopyTree(src, dir);
                SetupForm.CreateShortcuts(dir);
                return;
            }

            Application.Run(new SetupForm());
        }
    }
}
