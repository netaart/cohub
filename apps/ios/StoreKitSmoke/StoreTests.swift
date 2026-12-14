import CohubCore
import Foundation
import StoreKit
import StoreKitTest
#if os(macOS)
import AppKit
#endif
import XCTest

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
        let all = config.products + config.subscriptionGroups.flatMap(\.subscriptions)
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
        let pack = "live.cohub.ios.balance.small"
        let plan = "live.cohub.ios.plus.monthly"
        let failed = try await flow.purchase(pack)
        XCTAssertEqual(failed.string, "rejected")
        XCTAssertEqual(changes, 0)
        XCTAssertEqual(session.allTransactions().count, 1)
        var pending = [UInt64]()
        for await result in Transaction.unfinished {
            if case .verified(let transaction) = result {
                XCTAssertEqual(transaction.appAccountToken, customer)
                pending.append(transaction.id)
            }
        }
        XCTAssertEqual(pending.count, 1)
        print("IAP_CHECK unfinished on rejected receipt", pending.count)
        receiptReady = true
        let fixed = try await flow.restore()
        XCTAssertEqual(fixed.string, "restored")
        let after = try await flow.restore()
        XCTAssertEqual(after.string, "empty")
        let paid = try await flow.purchase(pack)
        XCTAssertEqual(paid.string, "purchased")
        let sub = try await flow.purchase(plan)
        XCTAssertEqual(sub.string, "purchased")
        let repeated = try await flow.purchase(plan)
        XCTAssertEqual(repeated.string, "manage")
        print("IAP_CHECK pack, subscription, duplicate, restore", paid.string ?? "", sub.string ?? "", repeated.string ?? "", fixed.string ?? "")
        let restored = try await flow.restore()
        XCTAssertEqual(restored.string, "restored")
        let before = submissions
        altered = true
        let different = try await flow.restore()
        XCTAssertEqual(different.string, "conflict")
        XCTAssertEqual(submissions, before)
        XCTAssertEqual(changes, 4)
        XCTAssertEqual(readyChecks, submissions)
        print("IAP_CHECK account isolation, receipt polling", different.string ?? "", readyChecks)
    }
}

private struct TestConfig: Decodable {
    struct Item: Decodable { let productID: String; let recurringSubscriptionPeriod: String? }
    struct Group: Decodable { let subscriptions: [Item] }
    let products: [Item]
    let subscriptionGroups: [Group]
}
