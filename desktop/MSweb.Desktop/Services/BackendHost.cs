using System.Diagnostics;
using System.IO;
using System.Net.Http;
using System.Net.Sockets;
using System.Text.Json;

namespace MSweb.Desktop.Services;

/// <summary>
/// Owns the Node panel process. The WPF window is only a client: everything the
/// product does (nginx, MySQL, sites, tunnels) still lives in the same backend
/// the web edition uses, so both editions can never drift apart.
/// </summary>
public sealed class BackendHost : IDisposable
{
    public string Root { get; }
    public string Url => $"http://127.0.0.1:{Port}/";
    public int Port { get; private set; }
    public string Version { get; private set; } = "";
    public bool IsRunning => _process is { HasExited: false };

    Process? _process;
    readonly List<string> _log = new();

    public BackendHost(string root)
    {
        Root = root;
    }

    public static string DetectRoot()
    {
        var env = Environment.GetEnvironmentVariable("MSWEB_ROOT");
        if (!string.IsNullOrWhiteSpace(env) && Directory.Exists(env)) return env!;
        var dir = AppContext.BaseDirectory;
        // When running from bin\Debug\net10.0-windows the payload is three levels up.
        for (var i = 0; i < 4; i++)
        {
            if (File.Exists(Path.Combine(dir, "app", "main.mjs"))) return dir;
            var parent = Path.GetDirectoryName(dir.TrimEnd(Path.DirectorySeparatorChar));
            if (parent is null) break;
            dir = parent;
        }
        return AppContext.BaseDirectory;
    }

    static string? FindNode(string root)
    {
        var bundled = Path.Combine(root, "runtime", "node.exe");
        if (File.Exists(bundled)) return bundled;
        foreach (var dir in (Environment.GetEnvironmentVariable("PATH") ?? "").Split(Path.PathSeparator))
        {
            if (string.IsNullOrWhiteSpace(dir)) continue;
            var candidate = Path.Combine(dir, "node.exe");
            if (File.Exists(candidate)) return candidate;
        }
        return null;
    }

    static int FreePort(int preferred)
    {
        for (var port = preferred; port < preferred + 40; port++)
        {
            try
            {
                using var probe = new TcpListener(System.Net.IPAddress.Loopback, port);
                probe.Start();
                probe.Stop();
                return port;
            }
            catch (SocketException) { /* busy */ }
        }
        return preferred;
    }

    /// <summary>
    /// 上一次没正常退出（任务管理器杀进程、蓝屏）时，nginx / mysqld 这些子进程会变成
    /// 孤儿，再启动就会报 "ibdata1 must be writable" 或者端口被占。这里先把本目录下
    /// 残留的组件进程清掉——只动安装目录里的 exe，不碰系统上别的同类程序。
    /// </summary>
    void KillOrphans(IProgress<string>? progress)
    {
        var root = Path.GetFullPath(Root).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
        var self = Environment.ProcessId;
        var names = new[] { "nginx", "mysqld", "php-cgi", "redis-server", "frpc", "cloudflared", "node" };
        var killed = 0;
        foreach (var name in names)
        {
            foreach (var process in Process.GetProcessesByName(name))
            {
                try
                {
                    if (process.Id == self) continue;
                    var file = process.MainModule?.FileName;
                    if (file is null || !file.StartsWith(root, StringComparison.OrdinalIgnoreCase)) continue;
                    process.Kill(entireProcessTree: true);
                    process.WaitForExit(3000);
                    killed++;
                }
                catch { /* 没权限或已经退出 */ }
                finally { process.Dispose(); }
            }
        }
        if (killed > 0) progress?.Report($"清理了 {killed} 个上次残留的组件进程…");
    }

    /// <summary>Boots the panel and waits until /api/health answers.</summary>
    public async Task StartAsync(IProgress<string>? progress = null, CancellationToken token = default)
    {
        var node = FindNode(Root) ?? throw new InvalidOperationException("找不到 node.exe（runtime\\node.exe 或 PATH）");
        var entry = Path.Combine(Root, "app", "main.mjs");
        if (!File.Exists(entry)) throw new InvalidOperationException($"找不到后端入口：{entry}");

        KillOrphans(progress);

        Port = FreePort(8080);
        progress?.Report("正在启动服务…");

        var info = new ProcessStartInfo(node)
        {
            WorkingDirectory = Root,
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            StandardOutputEncoding = System.Text.Encoding.UTF8,
            StandardErrorEncoding = System.Text.Encoding.UTF8,
        };
        foreach (var arg in new[] { entry, "--no-tray", "--no-browser", "--desktop", "--port", Port.ToString() })
            info.ArgumentList.Add(arg);

        info.Environment["MSWEB_DESKTOP"] = "1";
        info.Environment["MSWEB_LOCAL_TRUST"] = "1";
        info.Environment["MSWEB_NO_BROWSER"] = "1";

        _process = new Process { StartInfo = info, EnableRaisingEvents = true };
        _process.OutputDataReceived += (_, e) => Append(e.Data);
        _process.ErrorDataReceived += (_, e) => Append(e.Data);
        _process.Start();
        _process.BeginOutputReadLine();
        _process.BeginErrorReadLine();

        var deadline = DateTime.UtcNow.AddSeconds(90);
        using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(3) };
        while (DateTime.UtcNow < deadline)
        {
            token.ThrowIfCancellationRequested();
            if (_process.HasExited)
                throw new InvalidOperationException("服务启动失败，已退出：\n" + string.Join("\n", _log.TakeLast(12)));
            try
            {
                var text = await http.GetStringAsync($"http://127.0.0.1:{Port}/api/health", token);
                using var doc = JsonDocument.Parse(text);
                if (doc.RootElement.TryGetProperty("data", out var data)
                    && data.TryGetProperty("version", out var ver))
                {
                    Version = ver.GetString() ?? "";
                    return;
                }
            }
            catch { /* still booting */ }
            await Task.Delay(350, token);
        }
        throw new TimeoutException("等待面板响应超时（90 秒）");
    }

    void Append(string? line)
    {
        if (string.IsNullOrWhiteSpace(line)) return;
        lock (_log)
        {
            _log.Add(line);
            if (_log.Count > 400) _log.RemoveRange(0, 200);
        }
    }

    public string Tail(int count = 20)
    {
        lock (_log) return string.Join(Environment.NewLine, _log.TakeLast(count));
    }

    public async Task StopServicesAsync()
    {
        if (!IsRunning) return;
        try
        {
            using var api = new ApiClient(Url);
            await api.NegotiateCsrfAsync();
            await api.PostAsync("/api/system/all/stop", new { });
        }
        catch { /* shutting down anyway */ }
    }

    public void Dispose()
    {
        try
        {
            if (_process is { HasExited: false })
            {
                _process.Kill(entireProcessTree: true);
                _process.WaitForExit(4000);
            }
        }
        catch { /* already gone */ }
        _process?.Dispose();
    }
}