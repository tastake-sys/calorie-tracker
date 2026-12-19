import Foundation
import WatchConnectivity
import WatchKit

// MARK: - データの形（iPhone の js/watch.js とそろえる）

struct WSet: Codable, Equatable {
    var w: Double
    var r: Int
    var done: Bool? = nil
}

struct WItem: Codable, Identifiable, Equatable {
    var id: String { ex }
    var ex: String
    var kind: String          // w=重さ×回数 / bw=自重（加重は任意）/ sec=秒
    var eq: String?
    var rmin: Int?
    var rmax: Int?
    var step: Double?
    var sets: [WSet]

    var isSec: Bool { kind == "sec" }
    var weightStep: Double { step ?? 2.5 }
    var targetText: String {
        let u = isSec ? "秒" : "回"
        if let a = rmin, let b = rmax, a != b { return "目標 \(a)〜\(b)\(u)" }
        if let b = rmax ?? rmin { return "目標 \(b)\(u)" }
        return ""
    }
}

struct WPlan: Codable, Equatable {
    var v: Int?
    var date: String
    var none: Bool?
    var id: String?
    var title: String?
    var source: String?
    var rid: String?
    var rday: String?
    var rest: Int?
    var items: [WItem]?
}

/// やっている途中の筋トレ（アプリが落ちても続きからできるように保存する）
struct WSession: Codable {
    var id: String
    var planId: String?
    var date: String
    var title: String
    var source: String?
    var rid: String?
    var rday: String?
    var rest: Int
    var startedAt: Date
    var items: [WItem]
    var cur: Int = 0          // いまの種目
    var restEnd: Date? = nil
}

// MARK: - ストア

final class Store: NSObject, ObservableObject, WCSessionDelegate {
    @Published var plan: WPlan?
    @Published var session: WSession? { didSet { saveSession() } }
    @Published var sentTitle: String?     // 送ったあとの「送りました」表示
    @Published var hr: Double?            // いまの心拍数
    @Published var kcal: Double = 0       // ここまでのアクティブカロリー

    let health = HealthWorkout()
    private let planKey = "plan", sessionKey = "session"

    override init() {
        super.init()
        if let d = UserDefaults.standard.data(forKey: planKey) { plan = try? JSONDecoder().decode(WPlan.self, from: d) }
        if let d = UserDefaults.standard.data(forKey: sessionKey) { session = try? JSONDecoder().decode(WSession.self, from: d) }
        health.onUpdate = { [weak self] hr, kcal in
            DispatchQueue.main.async { if let hr = hr { self?.hr = hr }; self?.kcal = kcal }
        }
        if WCSession.isSupported() {
            WCSession.default.delegate = self
            WCSession.default.activate()
        }
    }

    // MARK: iPhone から届くメニュー
    private func takePlan(_ ctx: [String: Any]) {
        guard let json = ctx["plan"] as? String, let data = json.data(using: .utf8),
              let p = try? JSONDecoder().decode(WPlan.self, from: data) else { return }
        DispatchQueue.main.async {
            self.plan = p
            UserDefaults.standard.set(data, forKey: self.planKey)
        }
    }
    func session(_ s: WCSession, activationDidCompleteWith state: WCSessionActivationState, error: Error?) {
        if !s.receivedApplicationContext.isEmpty { takePlan(s.receivedApplicationContext) }
    }
    func session(_ s: WCSession, didReceiveApplicationContext ctx: [String: Any]) { takePlan(ctx) }

    /// 今日のメニュー（日付が今日のものだけ）
    var todayPlan: WPlan? {
        guard let p = plan, p.none != true, let items = p.items, !items.isEmpty, p.date == Self.today() else { return nil }
        return p
    }

    // MARK: 筋トレの流れ
    func start() {
        guard let p = todayPlan else { return }
        session = WSession(id: Self.uid(), planId: p.id, date: p.date, title: p.title ?? "筋トレ", source: p.source,
                           rid: p.rid, rday: p.rday, rest: p.rest ?? 90, startedAt: Date(), items: p.items ?? [])
        sentTitle = nil
        health.start()
    }

    /// いまの種目で、まだ終わっていない最初のセット
    func curSetIndex(_ s: WSession) -> Int? {
        guard s.items.indices.contains(s.cur) else { return nil }
        return s.items[s.cur].sets.firstIndex { $0.done != true }
    }

    func completeSet() {
        guard var s = session, let j = curSetIndex(s) else { return }
        s.items[s.cur].sets[j].done = true
        WKInterfaceDevice.current().play(.success)
        let itemDone = curSetIndex(s) == nil
        if itemDone, let next = s.items.indices.first(where: { $0 > s.cur && s.items[$0].sets.contains { $0.done != true } })
            ?? s.items.indices.first(where: { s.items[$0].sets.contains { $0.done != true } }) {
            s.cur = next
        }
        let allDone = !s.items.contains { $0.sets.contains { $0.done != true } }
        s.restEnd = allDone ? nil : Date().addingTimeInterval(TimeInterval(s.rest))
        session = s
    }

    func undoLast() {
        guard var s = session else { return }
        if let j = s.items[s.cur].sets.lastIndex(where: { $0.done == true }) {
            s.items[s.cur].sets[j].done = false
            s.restEnd = nil
            session = s
        }
    }

    func update(_ f: (inout WSession) -> Void) {
        guard var s = session else { return }
        f(&s)
        session = s
    }

    func go(_ delta: Int) {
        update { s in s.cur = min(max(0, s.cur + delta), s.items.count - 1) }
    }

    func addSet() {
        update { s in
            let last = s.items[s.cur].sets.last ?? WSet(w: 0, r: 10)
            s.items[s.cur].sets.append(WSet(w: last.w, r: last.r))
        }
    }

    func endRest() { update { $0.restEnd = nil } }
    func extendRest(_ sec: Int) { update { $0.restEnd = ($0.restEnd ?? Date()).addingTimeInterval(TimeInterval(sec)) } }

    var doneSetCount: Int { session?.items.reduce(0) { $0 + $1.sets.filter { $0.done == true }.count } ?? 0 }

    /// 終了して iPhone に送る
    func finish() {
        guard let s = session else { return }
        let min = max(1, Int((Date().timeIntervalSince(s.startedAt) / 60).rounded()))
        let title = s.title
        health.end { avgHR, kcal in
            let items: [[String: Any]] = s.items.map { it in
                ["ex": it.ex, "sets": it.sets.filter { $0.done == true }.map { ["w": $0.w, "r": $0.r] }]
            }
            var obj: [String: Any] = ["id": s.id, "date": s.date, "title": s.title, "min": min, "items": items,
                                      "startedAt": s.startedAt.timeIntervalSince1970 * 1000]
            if let v = s.planId { obj["planId"] = v }
            if let v = s.source { obj["source"] = v }
            if let v = s.rid { obj["rid"] = v }
            if let v = s.rday { obj["rday"] = v }
            if let v = avgHR, v > 0 { obj["hr"] = Int(v.rounded()) }
            if let v = kcal, v > 0 { obj["kcal"] = Int(v.rounded()) }
            if let data = try? JSONSerialization.data(withJSONObject: obj), let json = String(data: data, encoding: .utf8) {
                WCSession.default.transferUserInfo(["workout": json])
            }
            DispatchQueue.main.async {
                // 送ったメニューは今日はもう出さない
                if s.planId != nil, self.plan?.id == s.planId { self.plan?.none = true }
                self.session = nil
                self.hr = nil; self.kcal = 0
                self.sentTitle = title
            }
        }
    }

    func discard() {
        health.discard()
        session = nil
        hr = nil; kcal = 0
    }

    private func saveSession() {
        if let s = session, let d = try? JSONEncoder().encode(s) { UserDefaults.standard.set(d, forKey: sessionKey) }
        else { UserDefaults.standard.removeObject(forKey: sessionKey) }
    }

    static func today() -> String {
        let f = DateFormatter(); f.calendar = Calendar(identifier: .gregorian); f.locale = Locale(identifier: "en_US_POSIX")
        f.timeZone = .current; f.dateFormat = "yyyy-MM-dd"
        return f.string(from: Date())
    }
    static func uid() -> String {
        String(Int(Date().timeIntervalSince1970 * 1000), radix: 36) + String(UInt32.random(in: 0...UInt32.max), radix: 16)
    }
}
