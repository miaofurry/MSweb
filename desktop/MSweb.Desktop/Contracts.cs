namespace MSweb.Desktop;

/// <summary>页面刷新协议：切页或点「刷新」时调用。</summary>
public interface IRefreshable
{
    Task RefreshAsync();
    void ShowError(string message);
}

public static class Format
{
    public static string Bytes(long value)
    {
        if (value <= 0) return "0 B";
        string[] units = { "B", "KB", "MB", "GB", "TB" };
        double v = value;
        var i = 0;
        while (v >= 1024 && i < units.Length - 1) { v /= 1024; i++; }
        return i == 0 ? $"{v:0} {units[i]}" : $"{v:0.0} {units[i]}";
    }

    public static string Duration(TimeSpan span)
    {
        if (span.TotalMinutes < 1) return $"{span.Seconds} 秒";
        if (span.TotalHours < 1) return $"{(int)span.TotalMinutes} 分钟";
        if (span.TotalDays < 1) return $"{(int)span.TotalHours} 小时 {span.Minutes} 分";
        return $"{(int)span.TotalDays} 天 {span.Hours} 小时";
    }

    public static string StateText(string state) => state switch
    {
        "running" => "运行中",
        "starting" => "启动中",
        "stopping" => "停止中",
        "stopped" => "已停止",
        "crashed" => "已崩溃",
        "failed" => "启动失败",
        _ => state,
    };

    /// <summary>把后端返回的英文错误译成人话，原文里带路径的仍然保留。</summary>
    public static string Friendly(string message)
    {
        if (string.IsNullOrWhiteSpace(message)) return "";
        if (message.StartsWith("binary missing")) return "这台的组件还没装，去「组件」页安装";
        if (message.StartsWith("db.init_failed")) return "MySQL 数据目录初始化失败，点「组件」页重装 MySQL";
        if (message.Contains("is not configured")) return "还没配置，去「内网穿透」或网页版填一下";
        return message;
    }
}