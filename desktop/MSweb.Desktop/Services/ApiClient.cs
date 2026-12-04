using System.Net.Http;
using System.Net.Http.Json;
using System.Text.Json;

namespace MSweb.Desktop.Services;

/// <summary>
/// Thin REST client for the local panel. The desktop window is trusted by the
/// backend (MSWEB_LOCAL_TRUST) so it talks with the fixed local session token.
/// </summary>
public sealed class ApiClient : IDisposable
{
    readonly HttpClient _http;

    public ApiClient(string baseUrl)
    {
        _http = new HttpClient { BaseAddress = new Uri(baseUrl), Timeout = TimeSpan.FromSeconds(20) };
        _http.DefaultRequestHeaders.Add("x-msweb-client", "desktop");
    }

    /// <summary>
    /// 后端的 CSRF 令牌是跟着会话走的：桌面版（MSWEB_DESKTOP=1）用
    /// `desktop-local`，只带 MSWEB_LOCAL_TRUST 的启动器用 `local-trust`。
    /// 与其在客户端写死，不如启动时问一次 /api/auth/me 拿真值。
    /// </summary>
    public async Task<string> NegotiateCsrfAsync(CancellationToken token = default)
    {
        var data = await GetAsync("/api/auth/me", token);
        if (data.TryGetProperty("csrf", out var csrf) && csrf.ValueKind == JsonValueKind.String)
        {
            var value = csrf.GetString();
            if (!string.IsNullOrWhiteSpace(value))
            {
                _http.DefaultRequestHeaders.Remove("x-csrf-token");
                _http.DefaultRequestHeaders.Add("x-csrf-token", value);
                return value!;
            }
        }
        return "";
    }

    public async Task<JsonElement> GetAsync(string path, CancellationToken token = default)
        => await SendAsync(HttpMethod.Get, path, null, token);

    public async Task<JsonElement> PostAsync(string path, object? body = null, CancellationToken token = default)
        => await SendAsync(HttpMethod.Post, path, body, token);

    public async Task<JsonElement> PutAsync(string path, object? body = null, CancellationToken token = default)
        => await SendAsync(HttpMethod.Put, path, body, token);

    public async Task<JsonElement> DeleteAsync(string path, object? body = null, CancellationToken token = default)
        => await SendAsync(HttpMethod.Delete, path, body, token);

    async Task<JsonElement> SendAsync(HttpMethod method, string path, object? body, CancellationToken token)
    {
        using var request = new HttpRequestMessage(method, path);
        if (body is not null) request.Content = JsonContent.Create(body);

        using var response = await _http.SendAsync(request, token);
        var text = await response.Content.ReadAsStringAsync(token);
        JsonDocument doc;
        try { doc = JsonDocument.Parse(string.IsNullOrWhiteSpace(text) ? "{}" : text); }
        catch (JsonException) { throw new ApiException($"响应无法解析（HTTP {(int)response.StatusCode}）", (int)response.StatusCode, text); }

        var root = doc.RootElement;
        var ok = root.TryGetProperty("ok", out var okValue) ? okValue.GetBoolean() : response.IsSuccessStatusCode;
        if (!ok || !response.IsSuccessStatusCode)
        {
            var message = "请求失败";
            if (root.TryGetProperty("error", out var error))
            {
                if (error.ValueKind == JsonValueKind.String) message = error.GetString() ?? message;
                else if (error.TryGetProperty("message", out var m)) message = m.GetString() ?? message;
                else if (error.TryGetProperty("code", out var code)) message = code.GetString() ?? message;
            }
            throw new ApiException(message, (int)response.StatusCode, text);
        }

        if (root.TryGetProperty("data", out var data)) return data.Clone();
        return root.Clone();
    }

    public void Dispose() => _http.Dispose();
}

public sealed class ApiException : Exception
{
    public int Status { get; }
    public string Body { get; }

    public ApiException(string message, int status, string body) : base(message)
    {
        Status = status;
        Body = body;
    }
}