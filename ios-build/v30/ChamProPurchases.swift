import StoreKit
import Capacitor
import Foundation

// No grading or camera code. StoreKit never grants ChấmPro entitlement locally.
@objc(ChamProPurchasesPlugin)
public class ChamProPurchasesPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "ChamProPurchasesPlugin"
    public let jsName = "ChamProPurchases"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "products", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "purchase", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "transactions", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "finish", returnType: CAPPluginReturnPromise)
    ]
    private let ids: Set<String> = ["com.champro.app.pro.annual", "com.champro.app.pro.lifetime"]
    private var observer: Task<Void, Never>?

    public override func load() {
        observer = Task { [weak self] in
            for await result in Transaction.updates {
                guard !Task.isCancelled, let self = self else { return }
                if case .verified(let transaction) = result, self.ids.contains(transaction.productID) {
                    // The account screen explicitly delivers this transaction to the server.
                    // Do not finish it or start network requests while grading.
                    await MainActor.run { self.notifyListeners("transactionChanged", data: [:]) }
                }
            }
        }
    }
    deinit { observer?.cancel() }

    private func packet(_ t: Transaction) -> [String: Any] {
        ["transactionId": String(t.id), "productId": t.productID,
         "accountToken": t.appAccountToken?.uuidString.lowercased() ?? "",
         "revoked": t.revocationDate != nil]
    }
    @objc func products(_ call: CAPPluginCall) {
        Task {
            do {
                let items = try await Product.products(for: Array(ids))
                call.resolve(["products": items.compactMap { p -> [String: Any]? in
                    guard (p.id == "com.champro.app.pro.annual" && p.type == .nonRenewable) ||
                          (p.id == "com.champro.app.pro.lifetime" && p.type == .nonConsumable) else { return nil }
                    return ["id": p.id, "name": p.displayName, "price": p.displayPrice]
                }])
            } catch { call.reject("Không tải được sản phẩm Apple.", nil, error) }
        }
    }
    @objc func purchase(_ call: CAPPluginCall) {
        guard let id = call.getString("productId"), ids.contains(id),
              let raw = call.getString("accountToken"), let token = UUID(uuidString: raw) else {
            call.reject("Sản phẩm hoặc tài khoản không hợp lệ."); return
        }
        Task { @MainActor in
            do {
                guard AppStore.canMakePayments else { call.reject("Thiết bị không được phép mua hàng."); return }
                guard let p = try await Product.products(for: [id]).first,
                      (id == "com.champro.app.pro.annual" && p.type == .nonRenewable) ||
                      (id == "com.champro.app.pro.lifetime" && p.type == .nonConsumable) else {
                    call.reject("Gói Apple chưa sẵn sàng."); return
                }
                switch try await p.purchase(options: [.appAccountToken(token)]) {
                case .success(let verification):
                    guard case .verified(let t) = verification else {
                        call.reject("Apple chưa xác minh giao dịch."); return
                    }
                    guard t.productID == id, t.appAccountToken == token else {
                        call.reject("Giao dịch không khớp tài khoản. Chưa cấp quyền."); return
                    }
                    call.resolve(["status": "verified", "transaction": packet(t)])
                case .pending: call.resolve(["status": "pending"])
                case .userCancelled: call.resolve(["status": "cancelled"])
                @unknown default: call.reject("Trạng thái giao dịch chưa được hỗ trợ.")
                }
            } catch { call.reject("Không hoàn tất được giao dịch Apple.", nil, error) }
        }
    }
    @objc func transactions(_ call: CAPPluginCall) {
        guard let raw = call.getString("accountToken"), let token = UUID(uuidString: raw) else {
            call.reject("Thiếu tài khoản ChấmPro."); return
        }
        Task {
            do {
                if call.getBool("sync") == true { try await AppStore.sync() }
                var items: [String: [String: Any]] = [:]
                // Transaction.all includes non-renewing subscriptions. Only transactions
                // bound to the authenticated ChấmPro account may be delivered.
                for await result in Transaction.all {
                    if case .verified(let t) = result, ids.contains(t.productID), t.appAccountToken == token {
                        items[String(t.id)] = packet(t)
                    }
                }
                for await result in Transaction.unfinished {
                    if case .verified(let t) = result, ids.contains(t.productID), t.appAccountToken == token {
                        items[String(t.id)] = packet(t)
                    }
                }
                call.resolve(["transactions": Array(items.values)])
            } catch { call.reject("Không lấy được giao dịch Apple.", nil, error) }
        }
    }
    @objc func finish(_ call: CAPPluginCall) {
        guard let raw = call.getString("accountToken"), let token = UUID(uuidString: raw),
              let id = call.getString("transactionId"), let number = UInt64(id) else {
            call.reject("Thiếu mã giao dịch."); return
        }
        Task {
            for await result in Transaction.unfinished {
                if case .verified(let t) = result, t.id == number, ids.contains(t.productID), t.appAccountToken == token {
                    await t.finish()
                    call.resolve(["finished": true]); return
                }
            }
            // Already finished: server delivery is idempotent.
            call.resolve(["finished": true])
        }
    }
}
