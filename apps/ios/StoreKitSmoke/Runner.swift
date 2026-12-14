#if os(macOS)
import AppKit

@main
final class TestHost: NSObject, NSApplicationDelegate {
    static func main() {
        let application = NSApplication.shared
        let delegate = TestHost()
        application.delegate = delegate
        withExtendedLifetime(delegate) { application.run() }
    }
}
#else
import UIKit

@main
class TestHost: UIResponder, UIApplicationDelegate {
    var window: UIWindow?

    func application(_ app: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        window = UIWindow(frame: UIScreen.main.bounds)
        window?.rootViewController = UIViewController()
        window?.makeKeyAndVisible()
        return true
    }
}
#endif
