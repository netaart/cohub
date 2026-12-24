import Foundation
import Network

@MainActor
final class NetworkWatch {
    private let monitor = NWPathMonitor()
    private(set) var online = true

    init(changed: @escaping @MainActor @Sendable () -> Void) {
        monitor.pathUpdateHandler = { [weak self] path in
            let online = path.status == .satisfied
            MainActor.assumeIsolated {
                self?.online = online
                changed()
            }
        }
        monitor.start(queue: .main)
    }
}
