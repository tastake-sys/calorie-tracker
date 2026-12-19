import SwiftUI
import WebKit
import Capacitor

public struct CapacitorView: UIViewControllerRepresentable {
    public func makeUIViewController(context: Context) -> CAPBridgeViewController {
        TabetoreViewController()
    }

    public func updateUIViewController(_ vc: CAPBridgeViewController, context: Context) {}
}

/// たべトレ用の画面。Capacitor の初期設定から、iPhone らしい手ざわりに戻す
class TabetoreViewController: CAPBridgeViewController {
    private var dialogs: JapaneseDialogs?

    override func capacitorDidLoad() {
        super.capacitorDidLoad()
        // スクロールの端で「ビョーン」と跳ね返る動き（Capacitor は初期設定で止めている）
        webView?.scrollView.bounces = true
        webView?.scrollView.alwaysBounceVertical = true
        // キーボードの上に出る「∧ ∨ ✓」の帯（Web ページ用）を出さない
        hideKeyboardAccessoryBar()
        // ヘルスケアから歩数と体重を読む部品を登録
        bridge?.registerPluginInstance(TabetoreHealthPlugin())
        // Apple Watch とのやりとりをする部品を登録
        bridge?.registerPluginInstance(TabetoreWatchPlugin())
        // alert / confirm のボタンを日本語に（Capacitor は「Ok」「Cancel」で固定）
        if let webView = webView {
            let d = JapaneseDialogs(original: webView.uiDelegate, host: self)
            dialogs = d  // uiDelegate は弱い参照なので、ここで持っておく
            webView.uiDelegate = d
        }
    }
}

/// 入力欄の「帯」を返す部分を「何も返さない」に置き換える（アプリ全体で1回だけ）
private var accessoryBarHidden = false
private func hideKeyboardAccessoryBar() {
    guard !accessoryBarHidden else { return }
    accessoryBarHidden = true
    let noBar: @convention(block) (AnyObject) -> UIView? = { _ in nil }
    let imp = imp_implementationWithBlock(noBar)
    for name in ["WKContentView", "UIWebBrowserView"] {
        if let cls = NSClassFromString(name),
           let m = class_getInstanceMethod(cls, #selector(getter: UIResponder.inputAccessoryView)) {
            method_setImplementation(m, imp)
        }
    }
}

/// 確認・お知らせの画面だけを日本語で出し、それ以外は Capacitor にそのまま任せる
final class JapaneseDialogs: NSObject, WKUIDelegate {
    private weak var original: WKUIDelegate?
    private weak var host: UIViewController?

    init(original: WKUIDelegate?, host: UIViewController) {
        self.original = original
        self.host = host
    }

    // ここに無い処理は Capacitor に渡す
    override func responds(to aSelector: Selector!) -> Bool {
        super.responds(to: aSelector) || (original?.responds(to: aSelector) ?? false)
    }
    override func forwardingTarget(for aSelector: Selector!) -> Any? {
        original?.responds(to: aSelector) == true ? original : super.forwardingTarget(for: aSelector)
    }

    private func top() -> UIViewController? {
        var vc = host
        while let p = vc?.presentedViewController, !p.isBeingDismissed, p.viewIfLoaded?.window != nil { vc = p }
        return vc
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        guard let vc = top() else { completionHandler(); return }
        let a = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler() })
        vc.present(a, animated: true)
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        guard let vc = top() else { completionHandler(false); return }
        let a = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "キャンセル", style: .cancel) { _ in completionHandler(false) })
        a.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(true) })
        vc.present(a, animated: true)
    }
}

// MARK: - ヘルスケア（HealthKit）から歩数と体重を読む部品
// JS からは Capacitor.registerPlugin('TabetoreHealth') で呼ぶ。読むだけで、書き込みはしない。

import HealthKit

@objc(TabetoreHealthPlugin)
public class TabetoreHealthPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "TabetoreHealthPlugin"
    public let jsName = "TabetoreHealth"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "available", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "requestAuth", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "read", returnType: CAPPluginReturnPromise),
    ]
    private let store = HKHealthStore()
    private let stepType = HKQuantityType(.stepCount)
    private let weightType = HKQuantityType(.bodyMass)

    @objc func available(_ call: CAPPluginCall) {
        call.resolve(["available": HKHealthStore.isHealthDataAvailable()])
    }

    @objc func requestAuth(_ call: CAPPluginCall) {
        guard HKHealthStore.isHealthDataAvailable() else { call.reject("この端末ではヘルスケアを使えません"); return }
        store.requestAuthorization(toShare: [], read: [stepType, weightType]) { ok, err in
            if let err = err { call.reject(err.localizedDescription); return }
            call.resolve(["ok": ok])
        }
    }

    /// from〜to（YYYY-MM-DD、両端を含む）の日ごとの歩数合計と、その日の最後の体重(kg)
    @objc func read(_ call: CAPPluginCall) {
        guard let fromS = call.getString("from"), let toS = call.getString("to"),
              let from = Self.day(fromS), let toDay = Self.day(toS),
              let to = Calendar.current.date(byAdding: .day, value: 1, to: toDay) else {
            call.reject("日付の指定がおかしいです"); return
        }
        var steps: [String: Double] = [:]
        var weights: [String: Double] = [:]
        let group = DispatchGroup()

        // 歩数：iPhone とウォッチの重なりは HealthKit が自動で除いて合計する
        group.enter()
        let q1 = HKStatisticsCollectionQuery(
            quantityType: stepType,
            quantitySamplePredicate: HKQuery.predicateForSamples(withStart: from, end: to),
            options: .cumulativeSum, anchorDate: from, intervalComponents: DateComponents(day: 1))
        q1.initialResultsHandler = { _, result, _ in
            result?.enumerateStatistics(from: from, to: to) { s, _ in
                if let v = s.sumQuantity()?.doubleValue(for: .count()), v > 0 {
                    steps[Self.key(s.startDate)] = v.rounded()
                }
            }
            group.leave()
        }
        store.execute(q1)

        // 体重：その日の最後に測った値
        group.enter()
        let q2 = HKSampleQuery(
            sampleType: weightType,
            predicate: HKQuery.predicateForSamples(withStart: from, end: to),
            limit: HKObjectQueryNoLimit,
            sortDescriptors: [NSSortDescriptor(key: HKSampleSortIdentifierStartDate, ascending: true)]) { _, samples, _ in
            for case let s as HKQuantitySample in samples ?? [] {
                weights[Self.key(s.startDate)] = (s.quantity.doubleValue(for: .gramUnit(with: .kilo)) * 10).rounded() / 10
            }
            group.leave()
        }
        store.execute(q2)

        group.notify(queue: .main) {
            call.resolve(["steps": steps, "weight": weights])
        }
    }

    private static func day(_ s: String) -> Date? {
        let f = DateFormatter(); f.calendar = Calendar(identifier: .gregorian); f.locale = Locale(identifier: "en_US_POSIX")
        f.timeZone = .current; f.dateFormat = "yyyy-MM-dd"
        return f.date(from: s)
    }
    private static func key(_ d: Date) -> String {
        let f = DateFormatter(); f.calendar = Calendar(identifier: .gregorian); f.locale = Locale(identifier: "en_US_POSIX")
        f.timeZone = .current; f.dateFormat = "yyyy-MM-dd"
        return f.string(from: d)
    }
}
