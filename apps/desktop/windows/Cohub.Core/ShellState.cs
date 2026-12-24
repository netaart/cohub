using System.Globalization;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace Cohub.Core;

public sealed class ShellState
{
    public sealed record Shortcut(string Id, string Label, string Path);

    public sealed record Placement(double Left, double Top, double Width, double Height, bool Maximized);

    public string HostId { get; set; } = Guid.NewGuid().ToString();
    public TabSession? Session { get; set; }
    public string? EdgeColor { get; set; }
    public ServiceHello? ServiceHello { get; set; }
    public List<Shortcut> Shortcuts { get; set; } = [];
    public bool GlobalShortcut { get; set; }
    public string? Locale { get; set; }
    public bool CommandLineOffered { get; set; }

    [JsonInclude] internal string? LastPath { get; set; }
    [JsonInclude] internal Placement? Window { get; set; }

    private string path = "";

    public static ShellState Load(string directory)
    {
        var path = System.IO.Path.Combine(directory, "shell.json");
        ShellState? state = null;
        try { state = JsonSerializer.Deserialize(File.ReadAllText(path), ShellStateJson.Default.ShellState); }
        catch (Exception error) when (error is IOException or JsonException or UnauthorizedAccessException) { }
        state ??= new ShellState();
        state.path = path;
        state.Session = state.Session?.Sanitized() is { Windows.Count: > 0 } session ? session
            : WebOrigin.IsInAppPath(state.LastPath) || state.Window is not null ? TabSession.Of(WebOrigin.IsInAppPath(state.LastPath) ? state.LastPath! : "/", state.Window)
            : null;
        state.LastPath = null;
        state.Window = null;
        return state;
    }

    public void Save()
    {
        Directory.CreateDirectory(System.IO.Path.GetDirectoryName(path)!);
        var temporary = $"{path}.{Guid.NewGuid():N}.tmp";
        File.WriteAllText(temporary, JsonSerializer.Serialize(this, ShellStateJson.Default.ShellState));
        File.Move(temporary, path, overwrite: true);
    }

    public void PushShortcut(Shortcut shortcut)
    {
        Shortcuts = [shortcut, .. Shortcuts.Where(item => item.Id != shortcut.Id).Take(4)];
        Save();
    }

    public bool SetLocale(string? locale)
    {
        locale = locale is HostProtocol.Locales.En or HostProtocol.Locales.ZhCn ? locale : null;
        if (locale == Locale) return false;
        Locale = locale;
        Save();
        return true;
    }

    public static CultureInfo? CultureOf(string? locale) => locale switch
    {
        HostProtocol.Locales.ZhCn => CultureInfo.GetCultureInfo("zh-Hans"),
        HostProtocol.Locales.En => CultureInfo.GetCultureInfo("en"),
        _ => null,
    };

    /// The CLI child sees the user's environment minus Cohub settings, so a terminal's overrides never leak into the app.
    public static Dictionary<string, string> ChildEnvironment(IReadOnlyDictionary<string, string> env, string environment, StringComparer comparer)
    {
        var child = env.Where(entry => !entry.Key.StartsWith("COHUB_", StringComparison.OrdinalIgnoreCase) && !entry.Key.Equals("ENV", StringComparison.OrdinalIgnoreCase))
            .ToDictionary(entry => entry.Key, entry => entry.Value, comparer);
        child["COHUB_CLI_AUTO_UPDATE"] = "0";
        if (environment == "dev") child["ENV"] = "dev";
        return child;
    }
}

[JsonSourceGenerationOptions(WriteIndented = true, DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull)]
[JsonSerializable(typeof(ShellState))]
internal sealed partial class ShellStateJson : JsonSerializerContext;
