namespace Cohub.Core;

public static class CommandLineSetup
{
    public static readonly TimeSpan ProbeTimeout = TimeSpan.FromSeconds(30);

    public static bool? ShouldInstall(CliAbout? about) => about is { PathKnown: true } ? about.Path is null : null;

    public static void Link(string link, string tool)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(link)!);
        File.CreateSymbolicLink(link, tool);
    }
}
