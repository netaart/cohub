public enum DisplayControl {
    public static let statusMethods: Set<String> = [
        HostProtocol.Method.displayStatus,
        HostProtocol.Method.displayShare,
        HostProtocol.Method.displayStop,
        HostProtocol.Method.displaySetup,
    ]

    public static func status(_ status: JSON, trusted: Bool) -> JSON {
        guard case .object(var fields) = status, fields["sharedWith"]?.string == nil else { return status }
        fields["control"] = .bool(trusted)
        return .object(fields)
    }
}
