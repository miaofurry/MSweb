using System.Text.Json;

namespace MSweb.Desktop.Models;

public sealed class Overview
{
    public string Version { get; init; } = "";
    public double Cpu { get; init; }
    public double MemoryPercent { get; init; }
    public long MemoryUsed { get; init; }
    public long MemoryTotal { get; init; }
    public double DiskPercent { get; init; }
    public long DiskUsed { get; init; }
    public long DiskTotal { get; init; }
    public int CpuCount { get; init; }
    public string Hostname { get; init; } = "";
    public long StartedAt { get; init; }
    public int Sites { get; init; }
    public string DataPath { get; init; } = "";
    public string ComponentsPath { get; init; } = "";
    public string RuntimeRoot { get; init; } = "";
    public bool Relocated { get; init; }
    public string RelocationNote { get; init; } = "";
    public List<ComponentState> Components { get; init; } = new();
    public string NodeVersion { get; init; } = "";
    public string CpuModel { get; init; } = "";

    public static Overview Parse(JsonElement e)
    {
        var mem = Prop(e, "memory");
        var disk = Prop(e, "disk");
        var host = Prop(e, "host");
        var paths = Prop(e, "paths");
        var app = Prop(e, "app");
        var comps = new List<ComponentState>();
        if (e.TryGetProperty("components", out var c) && c.ValueKind == JsonValueKind.Object)
        {
            foreach (var item in c.EnumerateObject())
                comps.Add(ComponentState.Parse(item.Name, item.Value));
        }

        return new Overview
        {
            Version = Str(app, "version"),
            Cpu = Num(e, "cpu"),
            MemoryPercent = Num(mem, "percent"),
            MemoryUsed = (long)Num(mem, "used"),
            MemoryTotal = (long)Num(mem, "total"),
            DiskPercent = Num(disk, "percent"),
            DiskUsed = (long)Num(disk, "used"),
            DiskTotal = (long)Num(disk, "total"),
            CpuCount = (int)Num(host, "cpus"),
            CpuModel = Str(host, "cpuModel"),
            NodeVersion = Str(host, "node"),
            Hostname = Str(host, "hostname"),
            Sites = (int)Num(Prop(e, "counts"), "sites"),
            StartedAt = (long)Num(Prop(e, "panel"), "startedAt"),
            DataPath = Str(paths, "data"),
            ComponentsPath = Str(paths, "components"),
            RuntimeRoot = Str(paths, "runtimeRoot"),
            Relocated = paths.ValueKind == JsonValueKind.Object
                        && paths.TryGetProperty("relocated", out var rel) && rel.ValueKind == JsonValueKind.True,
            RelocationNote = Str(paths, "note"),
            Components = comps,
        };
    }

    internal static JsonElement Prop(JsonElement parent, string name)
        => parent.ValueKind == JsonValueKind.Object && parent.TryGetProperty(name, out var v) ? v : default;

    internal static string Str(JsonElement parent, string name)
        => Prop(parent, name) is { ValueKind: JsonValueKind.String } v ? v.GetString() ?? "" : "";

    internal static double Num(JsonElement parent, string name)
        => Prop(parent, name) is { ValueKind: JsonValueKind.Number } v ? v.GetDouble() : 0;
}

public sealed class ComponentState
{
    public string Name { get; init; } = "";
    public string Label { get; init; } = "";
    public string State { get; init; } = "stopped";
    public string LastError { get; init; } = "";
    public int? Pid { get; init; }
    public long StartedAt { get; init; }
    public bool Running => State == "running";
    public int Port { get; init; }

    public static ComponentState Parse(string name, JsonElement e) => new()
    {
        Name = name,
        Label = Overview.Str(e, "label").Length > 0 ? Overview.Str(e, "label") : name,
        State = Overview.Str(e, "state"),
        LastError = Overview.Str(e, "lastError"),
        Pid = Overview.Prop(e, "pid") is { ValueKind: JsonValueKind.Number } p ? p.GetInt32() : null,
        StartedAt = (long)Overview.Num(e, "startedAt"),
        Port = (int)Overview.Num(e, "port"),
    };
}

public sealed class SiteItem
{
    public string Id { get; init; } = "";
    public string Name { get; init; } = "";
    public string Domain { get; init; } = "";
    public int Port { get; init; }
    public bool Enabled { get; init; }
    public bool Php { get; init; }
    public bool Https { get; init; }
    public string Root { get; init; } = "";
    public string Url { get; init; } = "";

    public static SiteItem Parse(JsonElement e)
    {
        var domain = "";
        if (Overview.Prop(e, "domains") is { ValueKind: JsonValueKind.Array } arr && arr.GetArrayLength() > 0)
            domain = arr[0].GetString() ?? "";
        return new SiteItem
        {
            Id = Overview.Str(e, "id"),
            Name = Overview.Str(e, "name"),
            Domain = domain,
            Port = (int)Overview.Num(e, "port"),
            Enabled = Overview.Prop(e, "enabled") is { ValueKind: JsonValueKind.True },
            Php = Overview.Prop(e, "php") is { ValueKind: JsonValueKind.True },
            Https = Overview.Prop(e, "https") is { ValueKind: JsonValueKind.True },
            Root = Overview.Str(e, "root"),
            Url = Overview.Str(e, "url"),
        };
    }
}

public sealed class ComponentInfo
{
    public string Id { get; init; } = "";
    public string Label { get; init; } = "";
    public string Version { get; init; } = "";
    public bool Installed { get; init; }
    public bool Recommended { get; init; }
    public string SizeText { get; init; } = "";
    public string Note { get; init; } = "";
    public bool Huge { get; init; }
}

public sealed class LogEntry
{
    public long Ts { get; init; }
    public string Channel { get; init; } = "";
    public string Level { get; init; } = "info";
    public string Text { get; init; } = "";
    public string TimeText => DateTimeOffset.FromUnixTimeMilliseconds(Ts).ToLocalTime().ToString("HH:mm:ss");
}

public sealed class InstallJob
{
    public string Id { get; init; } = "";
    public string Component { get; init; } = "";
    public string Status { get; init; } = "";
    public double Percent { get; init; }
    public string Message { get; init; } = "";
    public bool Finished { get; init; }
}