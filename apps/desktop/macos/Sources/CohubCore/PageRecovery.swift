import Foundation

public enum PageFailure: Equatable, Sendable {
    case offline
    case unreachable
}

public struct PageRecovery: Equatable, Sendable {
    public static let retryDelays: [Duration] = [.seconds(5), .seconds(15), .seconds(30), .seconds(60)]
    public static let networkSettle: Duration = .seconds(1)
    public static let retryShownFor: Duration = .milliseconds(600)

    public private(set) var failure: PageFailure?
    public private(set) var retrying = false
    private var attempts = 0
    private var networkChanged = false

    public init() {}

    public static func classify(status: Int?, online: Bool) -> PageFailure? {
        switch status {
        case nil: online ? .unreachable : .offline
        case 502, 503, 504: .unreachable
        default: nil
        }
    }

    public mutating func fail(_ failure: PageFailure) {
        self.failure = failure
        retrying = false
    }

    public mutating func beginRetry() -> Bool {
        guard failure != nil, !retrying else { return false }
        retrying = true
        networkChanged = false
        attempts += 1
        return true
    }

    public mutating func divert() -> Bool {
        guard retrying else { return false }
        retrying = false
        return true
    }

    public mutating func networkDidChange() -> Duration? {
        guard failure != nil else { return nil }
        networkChanged = true
        return retrying ? nil : Self.networkSettle
    }

    public mutating func loaded() {
        failure = nil
        retrying = false
        networkChanged = false
        attempts = 0
    }

    public var nextRetry: Duration? {
        guard failure != nil, !retrying else { return nil }
        if networkChanged { return Self.networkSettle }
        return failure == .unreachable ? Self.retryDelays[min(attempts, Self.retryDelays.count - 1)] : nil
    }
}
