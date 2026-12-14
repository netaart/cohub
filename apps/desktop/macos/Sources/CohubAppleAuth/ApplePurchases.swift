import CohubCore
import Foundation
import StoreKit

@MainActor
public final class ApplePurchases {
    private struct Catalog: Decodable {
        struct Item: Decodable {
            let id: String
            let sku: String
            let months: Int?
            let purchasable: Bool

            func matches(_ product: Product) -> Bool {
                guard product.id == sku else { return false }
                guard let months else { return product.type == .consumable }
                guard product.type == .autoRenewable, let period = product.subscription?.subscriptionPeriod else { return false }
                return (period.unit == .month && period.value == months) || (period.unit == .year && months == 12 && period.value == 1)
            }
        }
        let accountToken: UUID?
        let products: [Item]
    }

    private struct Prepared: Decodable {
        let accountToken: UUID
        let sku: String
        let manageSubscription: Bool
    }

    private struct Receipt: Decodable {
        let receiptId: String
        let finishAllowed: Bool
        let rejected: Bool
    }

    private let auth: AuthSession
    private let endpoint: URL
    private let changed: @MainActor () -> Void
    private var busy = false
    private var listener: Task<Void, Never>?
    private var recovery: Task<Void, Never>?
    private var deliveries: [UInt64: Task<String, Never>] = [:]

    public init(auth: AuthSession, apiOrigin: String, changed: @escaping @MainActor () -> Void) {
        self.auth = auth
        guard let endpoint = URL(string: apiOrigin + "/api/billing/apple") else { preconditionFailure("Invalid billing origin") }
        self.endpoint = endpoint
        self.changed = changed
    }

    public func start() {
        if listener == nil {
            listener = Task { [weak self] in
                for await update in Transaction.updates {
                    guard let self else { return }
                    if await deliver(update) == "pending" { recover() }
                }
            }
        }
        recover()
    }

    private func request<T: Decodable>(_ body: [String: String], version: Int) async throws -> T {
        guard let token = await auth.accessToken(), await auth.version == version else { throw BridgeFailure.canceled() }
        var request = URLRequest(url: endpoint, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 15)
        request.httpMethod = "POST"
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONEncoder().encode(body)
        let (data, response) = try await URLSession.shared.data(for: request)
        guard await auth.version == version else { throw BridgeFailure.canceled() }
        guard let response = response as? HTTPURLResponse, (200..<300).contains(response.statusCode) else {
            throw BridgeFailure.failed("App Store billing unavailable")
        }
        return try JSONDecoder().decode(T.self, from: data)
    }

    public func products() async throws -> JSON {
        let catalog: Catalog = try await request(["action": "catalog"], version: auth.version)
        let products = try await Product.products(for: catalog.products.map(\.sku))
        return .array(
            catalog.products.compactMap { item -> JSON? in
                guard let product = products.first(where: item.matches) else { return nil }
                return [
                    "sku": .string(product.id), "name": .string(product.displayName),
                    "description": .string(product.description), "price": .string(product.displayPrice),
                    "months": item.months.map { .number(Double($0)) } ?? .null,
                    "purchasable": .bool(item.purchasable && AppStore.canMakePayments),
                ]
            })
    }

    public func purchase(_ sku: String?) async throws -> JSON {
        guard !busy, let sku, AppStore.canMakePayments else { throw BridgeFailure.canceled() }
        busy = true
        defer { busy = false }
        let version = await auth.version
        let catalog: Catalog = try await request(["action": "catalog"], version: version)
        guard let item = catalog.products.first(where: { $0.sku == sku && $0.purchasable }),
            let product = try await Product.products(for: [sku]).first(where: item.matches)
        else { throw BridgeFailure.failed("Product unavailable") }
        let prepared: Prepared = try await request(
            [
                "action": "prepare", "productId": item.id, "requestId": UUID().uuidString,
            ], version: version)
        guard prepared.sku == sku else { throw BridgeFailure.failed("Product changed") }
        if prepared.manageSubscription { return "manage" }
        if item.months != nil {
            for await entitlement in Transaction.currentEntitlements {
                guard case .verified(let transaction) = entitlement, transaction.productType == .autoRenewable else { continue }
                return transaction.appAccountToken == prepared.accountToken ? "manage" : "conflict"
            }
        }
        guard await auth.version == version else { throw BridgeFailure.canceled() }
        switch try await product.purchase(options: [.appAccountToken(prepared.accountToken)]) {
        case .userCancelled: return "canceled"
        case .pending: return "pending"
        case .success(let result):
            let outcome = await deliver(result)
            if outcome == "pending" { recover() }
            return .string(outcome)
        @unknown default: return "pending"
        }
    }

    public func restore() async throws -> JSON {
        guard !busy else { throw BridgeFailure.canceled() }
        busy = true
        defer { busy = false }
        try await AppStore.sync()
        var outcomes = Set<String>()
        var seen = Set<UInt64>()
        for await transaction in Transaction.unfinished {
            if case .verified(let value) = transaction { seen.insert(value.id) }
            outcomes.insert(await deliver(transaction))
        }
        for await entitlement in Transaction.currentEntitlements {
            if case .verified(let value) = entitlement, seen.contains(value.id) { continue }
            outcomes.insert(await deliver(entitlement))
        }
        if outcomes.contains("pending") { recover() }
        if outcomes.contains("rejected") { return "rejected" }
        if outcomes.contains("pending") { return "pending" }
        if outcomes.contains("purchased") { return "restored" }
        return outcomes.contains("conflict") ? "conflict" : "empty"
    }

    // StoreKit retains unfinished transactions across process exits and network failures.
    private func recover() {
        guard recovery == nil else { return }
        recovery = Task {
            defer { recovery = nil }
            for delay in [0, 5, 20, 60, 300] {
                if delay > 0 { try? await Task.sleep(for: .seconds(delay)) }
                guard await auth.signedIn else { return }
                var pending = false
                for await result in Transaction.unfinished {
                    if await deliver(result) == "pending" { pending = true }
                }
                if !pending { return }
            }
        }
    }

    private func deliver(_ result: VerificationResult<Transaction>) async -> String {
        guard case .verified(let transaction) = result, let account = transaction.appAccountToken else { return "rejected" }
        if let task = deliveries[transaction.id] { return await task.value }
        let task = Task<String, Never> {
            do {
                let version = await auth.version
                let catalog: Catalog = try await request(["action": "catalog"], version: version)
                guard catalog.accountToken == account else { return "conflict" }
                var receipt: Receipt = try await request(
                    [
                        "action": "submit", "signedTransaction": result.jwsRepresentation,
                    ], version: version)
                for delay in [1, 2, 3, 5] {
                    if receipt.finishAllowed || receipt.rejected { break }
                    try await Task.sleep(for: .seconds(delay))
                    receipt = try await request(["action": "receipt", "receiptId": receipt.receiptId], version: version)
                }
                guard receipt.finishAllowed else { return receipt.rejected ? "rejected" : "pending" }
                await transaction.finish()
                changed()
                return "purchased"
            } catch {
                return "pending"
            }
        }
        deliveries[transaction.id] = task
        defer { deliveries[transaction.id] = nil }
        return await task.value
    }
}
