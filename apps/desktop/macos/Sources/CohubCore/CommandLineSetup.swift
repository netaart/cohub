import Foundation

public enum CommandLineSetup {
    public static let probeTimeout: Duration = .seconds(30)

    public static func shouldInstall(_ about: CliAbout?) -> Bool? {
        guard let about, about.pathKnown else { return nil }
        return about.path == nil
    }

    public static func link(_ link: URL, to tool: URL) throws {
        try FileManager.default.createSymbolicLink(at: link, withDestinationURL: tool)
    }
}
