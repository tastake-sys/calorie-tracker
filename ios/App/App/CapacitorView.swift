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
