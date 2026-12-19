import Foundation
import Capacitor
import WatchConnectivity

// MARK: - iPhone ⇔ Apple Watch のやりとり
// iPhone → ウォッチ：次にやるメニュー（JSON 文字列）を applicationContext で送る（最新の1つだけが届く）
// ウォッチ → iPhone：終わった筋トレ（JSON 文字列）を transferUserInfo で受け取る（iPhone が離れていても、あとで届く）
// 受け取った記録は、Web 側が取り込んで ack するまで UserDefaults に置いておく（アプリが閉じていても消えない）

final class WatchLink: NSObject, WCSessionDelegate {
    static let shared = WatchLink()
    private let inboxKey = "tabetore.watchInbox"
    private var pendingPlan: String?
    /// Web 側に「届いた」と知らせる
    var onReceive: (() -> Void)?

    func start() {
        guard WCSession.isSupported() else { return }
        let s = WCSession.default
        s.delegate = self
        s.activate()
    }

    var inbox: [[String: String]] {
        (UserDefaults.standard.array(forKey: inboxKey) as? [[String: String]]) ?? []
    }

    func ack(_ ids: [String]) {
        UserDefaults.standard.set(inbox.filter { !ids.contains($0["id"] ?? "") }, forKey: inboxKey)
    }

    func sendPlan(_ json: String) {
        pendingPlan = json
        flushPlan()
    }

    var status: [String: Any] {
        guard WCSession.isSupported() else { return ["supported": false] }
        let s = WCSession.default
        return ["supported": true, "activated": s.activationState == .activated,
                "paired": s.isPaired, "installed": s.isWatchAppInstalled, "reachable": s.isReachable]
    }

    private func flushPlan() {
        guard let json = pendingPlan, WCSession.default.activationState == .activated else { return }
        do {
            try WCSession.default.updateApplicationContext(["plan": json, "t": Date().timeIntervalSince1970])
            pendingPlan = nil
        } catch {
            NSLog("たべトレ: ウォッチにメニューを送れませんでした \(error.localizedDescription)")
        }
    }

    private func receive(_ info: [String: Any]) {
        guard let json = info["workout"] as? String,
              let data = json.data(using: .utf8),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let id = obj["id"] as? String else { return }
        DispatchQueue.main.async {
            var list = self.inbox.filter { $0["id"] != id }
            list.append(["id": id, "json": json])
            UserDefaults.standard.set(list, forKey: self.inboxKey)
            self.onReceive?()
        }
    }

    // MARK: WCSessionDelegate
    func session(_ session: WCSession, activationDidCompleteWith state: WCSessionActivationState, error: Error?) {
        DispatchQueue.main.async { self.flushPlan() }
    }
    func sessionDidBecomeInactive(_ session: WCSession) {}
    func sessionDidDeactivate(_ session: WCSession) { session.activate() } // ウォッチを付け替えたとき
    func session(_ session: WCSession, didReceiveUserInfo userInfo: [String: Any] = [:]) { receive(userInfo) }
    func session(_ session: WCSession, didReceiveMessage message: [String: Any]) { receive(message) }
}

/// JS からは Capacitor.Plugins.TabetoreWatch で呼ぶ
@objc(TabetoreWatchPlugin)
public class TabetoreWatchPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "TabetoreWatchPlugin"
    public let jsName = "TabetoreWatch"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setPlan", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "inbox", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "ack", returnType: CAPPluginReturnPromise),
    ]

    override public func load() {
        WatchLink.shared.onReceive = { [weak self] in self?.notifyListeners("received", data: [:]) }
    }

    @objc func status(_ call: CAPPluginCall) { call.resolve(WatchLink.shared.status) }

    @objc func setPlan(_ call: CAPPluginCall) {
        guard let json = call.getString("json") else { call.reject("json がありません"); return }
        DispatchQueue.main.async { WatchLink.shared.sendPlan(json); call.resolve() }
    }

    @objc func inbox(_ call: CAPPluginCall) {
        DispatchQueue.main.async { call.resolve(["items": WatchLink.shared.inbox]) }
    }

    @objc func ack(_ call: CAPPluginCall) {
        let ids = (call.getArray("ids") as? [String]) ?? []
        DispatchQueue.main.async { WatchLink.shared.ack(ids); call.resolve() }
    }
}
