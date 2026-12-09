//
//  ViewController.swift
//  ReWord
//
//  ReWord's window: what it is, whether its Safari extension is on, and whether Apple
//  Intelligence (which does all of ReWord's work) is ready on this Mac.
//

import Cocoa
import FoundationModels
import SafariServices
import WebKit

let extensionBundleIdentifier = "io.github.luistodobom.ReWord.Extension"

class ViewController: NSViewController, WKNavigationDelegate, WKScriptMessageHandler {

    @IBOutlet var webView: WKWebView!

    override func viewDidLoad() {
        super.viewDidLoad()

        self.webView.navigationDelegate = self

        self.webView.configuration.userContentController.add(self, name: "controller")

        self.webView.loadFileURL(Bundle.main.url(forResource: "Main", withExtension: "html")!, allowingReadAccessTo: Bundle.main.resourceURL!)

        // The user may switch Apple Intelligence or the extension on and come back.
        NotificationCenter.default.addObserver(forName: NSApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.refresh() }
        }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        refresh()
    }

    private func refresh() {
        guard let webView, !webView.isLoading else { return }
        webView.evaluateJavaScript("showModel('\(Self.modelState())')")
        SFSafariExtensionManager.getStateOfSafariExtension(withIdentifier: extensionBundleIdentifier) { (state, error) in
            guard let state = state, error == nil else { return }
            DispatchQueue.main.async {
                webView.evaluateJavaScript("show(\(state.isEnabled))")
            }
        }
    }

    private static func modelState() -> String {
        switch SystemLanguageModel.default.availability {
        case .available: return "ready"
        case .unavailable(.deviceNotEligible): return "deviceNotEligible"
        case .unavailable(.modelNotReady): return "modelNotReady"
        default: return "appleIntelligenceNotEnabled"
        }
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        if (message.body as! String != "open-preferences") {
            return;
        }

        SFSafariApplication.showPreferencesForExtension(withIdentifier: extensionBundleIdentifier) { error in
            DispatchQueue.main.async {
                NSApplication.shared.terminate(nil)
            }
        }
    }

}
