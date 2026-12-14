import CohubCore
import Foundation
import StoreKit
import StoreKitTest
#if os(macOS)
import AppKit
#endif
import XCTest
import WebKit
import UIKit

private struct LocalAccount: CredentialStore {
    func read() throws -> Credentials? {
        Credentials(refreshToken: "fixture", subject: "test", accessToken: "fixture", accessTokenExpiresAt: .distantFuture)
    }
    func write(_ credentials: Credentials?) throws {}
}

private final class LocalBilling: URLProtocol {
    static let account = UUID()
    static var reply: (URLRequest) throws -> [String: Any] = { _ in [:] }

    override class func canInit(with request: URLRequest) -> Bool { request.url?.host == "store.invalid" }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}

    override func startLoading() {
        do {
            let result = try Self.reply(request)
            let data = try JSONSerialization.data(withJSONObject: result)
            let response = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!
            client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: data)
            client?.urlProtocolDidFinishLoading(self)
        } catch {
            client?.urlProtocol(self, didFailWithError: error)
        }
    }
}

final class StoreTests: XCTestCase {
    @MainActor
    func testPurchases() async throws {
        #if os(macOS)
        for _ in 0..<20 where NSApp.keyWindow == nil {
            try await Task.sleep(for: .milliseconds(100))
        }
        print("IAP_CHECK store window", NSApp.keyWindow != nil, NSApp.isActive)
        #endif
        let session = try SKTestSession(configurationFileNamed: "CohubStore")
        session.resetToDefaultState()
        session.clearTransactions()
        session.disableDialogs = true
        defer { session.clearTransactions() }
        let path = try XCTUnwrap(Bundle(for: StoreTests.self).url(forResource: "CohubStore", withExtension: "storekit"))
        let config = try JSONDecoder().decode(TestConfig.self, from: Data(contentsOf: path))
        let all = (config.products + config.subscriptionGroups.flatMap(\.subscriptions)).sorted { $0.productID < $1.productID }
        let products: [[String: Any]] = all.map { p in
            var row: [String: Any] = ["id": p.productID, "sku": p.productID, "purchasable": true]
            if let period = p.recurringSubscriptionPeriod { row["months"] = period == "P1M" ? 1 : 12 }
            return row
        }

        let customer = LocalBilling.account
        var receiptReady = false
        var altered = false
        var submissions = 0
        var readyChecks = 0
        LocalBilling.reply = { request in
            XCTAssertEqual(request.url?.path, "/api/billing/apple")
            var data = request.httpBody ?? Data()
            if let stream = request.httpBodyStream {
                stream.open()
                defer { stream.close() }
                var bytes = [UInt8](repeating: 0, count: 4096)
                while true {
                    let size = stream.read(&bytes, maxLength: bytes.count)
                    if size <= 0 { break }
                    data.append(contentsOf: bytes.prefix(size))
                }
            }
            let body = try JSONDecoder().decode([String: String].self, from: data)
            switch body["action"] {
            case "catalog":
                return ["accountToken": altered ? UUID().uuidString : customer.uuidString, "products": products]
            case "prepare":
                return ["accountToken": customer.uuidString, "sku": try XCTUnwrap(body["productId"]), "manageSubscription": false]
            case "submit":
                XCTAssertEqual(body["signedTransaction"]?.split(separator: ".").count, 3)
                submissions += 1
                return ["receiptId": "test", "finishAllowed": false, "rejected": false]
            case "receipt":
                XCTAssertEqual(body["receiptId"], "test")
                readyChecks += 1
                return ["receiptId": "test", "finishAllowed": receiptReady, "rejected": !receiptReady]
            default:
                throw URLError(.badURL)
            }
        }
        URLProtocol.registerClass(LocalBilling.self)
        defer { URLProtocol.unregisterClass(LocalBilling.self) }
        let url = try XCTUnwrap(URL(string: "https://store.invalid"))
        let auth = AuthSession(store: LocalAccount(), config: AuthConfig(endpoint: url, appId: "test", redirectURI: url, apiResource: "test"))
        var changes = 0
        let flow = ApplePurchases(auth: auth, apiOrigin: url.absoluteString) { changes += 1 }
        let listed = try await flow.products()
        XCTAssertEqual(listed.array?.count, 9)
        print("IAP_CHECK StoreKit products", listed.array?.count ?? 0)
        let html = try XCTUnwrap(Bundle(for: StoreTests.self).url(forResource: "Panel", withExtension: "html"))
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = try XCTUnwrap(scene.windows.first(where: { $0.isKeyWindow }))
        let host = try XCTUnwrap(window.rootViewController?.view)
        let panel = WKWebView(frame: host.safeAreaLayoutGuide.layoutFrame)
        if panel.frame.width < 200 { panel.frame = host.bounds.inset(by: UIEdgeInsets(top: 55, left: 0, bottom: 34, right: 0)) }
        host.backgroundColor = .black
        window.overrideUserInterfaceStyle = .dark
        panel.isOpaque = false
        panel.scrollView.bounces = false
        panel.scrollView.contentInsetAdjustmentBehavior = .never
        host.addSubview(panel)
        for focus in ["plans", "packs"] {
            let script = "window.purchaseFocus='\(focus)';window.storeKitProducts=\(listed.text);"
            let controller = panel.configuration.userContentController
            controller.removeAllUserScripts()
            controller.addUserScript(WKUserScript(source: script, injectionTime: .atDocumentStart, forMainFrameOnly: true))
            panel.loadFileURL(html, allowingReadAccessTo: html)
            try await Task.sleep(for: .seconds(2))
            for _ in 0..<40 {
                if let count = try? await panel.evaluateJavaScript("document.querySelectorAll('li').length") as? Int, count == 9 { break }
                try await Task.sleep(for: .milliseconds(300))
            }
            let count = try await panel.evaluateJavaScript("document.querySelectorAll('li').length") as? Int
            XCTAssertEqual(count, 9)
            let text = try await panel.evaluateJavaScript("document.body.innerText") as? String
            print("REVIEW_SCREEN", focus, text ?? "")
            let dir = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
            try await Task.sleep(for: .seconds(2))
            let marker = dir.appendingPathComponent(focus + ".ready")
            try Data(focus.utf8).write(to: marker)
            for _ in 0..<80 {
                if !FileManager.default.fileExists(atPath: marker.path) { break }
                try await Task.sleep(for: .milliseconds(250))
            }
            XCTAssertFalse(FileManager.default.fileExists(atPath: marker.path))
        }
    }
}

private struct TestConfig: Decodable {
    struct Item: Decodable { let productID: String; let recurringSubscriptionPeriod: String? }
    struct Group: Decodable { let subscriptions: [Item] }
    let products: [Item]
    let subscriptionGroups: [Group]
}
