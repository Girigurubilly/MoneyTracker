import SwiftUI
import WebKit

enum AppSite {
    /// Live site. Records stay in this app's WebKit store, not in Safari.
    static let home = URL(string: "https://girigurubilly.github.io/MoneyTracker/")!
}

struct WebShell: UIViewRepresentable {
    let url: URL

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        // Lets the page's service worker run (iOS 16.4+) so a later open works with no signal.
        config.limitsNavigationsToAppBoundDomains = true
        config.defaultWebpagePreferences.allowsContentJavaScript = true
        config.allowsInlineMediaPlayback = true
        let native = WKUserScript(
            source: "document.documentElement.dataset.native='ios';document.documentElement.dataset.font='system';",
            injectionTime: .atDocumentStart,
            forMainFrameOnly: true
        )
        config.userContentController.addUserScript(native)

        let web = WKWebView(frame: .zero, configuration: config)
        web.customUserAgent = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 MyMoneyTracker/1"
        web.navigationDelegate = context.coordinator
        web.uiDelegate = context.coordinator
        web.allowsBackForwardNavigationGestures = true
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.isOpaque = false
        web.backgroundColor = .clear
        web.scrollView.backgroundColor = .clear
        if #available(iOS 16.4, *) {
            web.isInspectable = true
        }

        let refresh = UIRefreshControl()
        refresh.addTarget(context.coordinator, action: #selector(Coordinator.reload(_:)), for: .valueChanged)
        web.scrollView.refreshControl = refresh
        context.coordinator.web = web
        context.coordinator.refresh = refresh
        web.load(URLRequest(url: url))
        return web
    }

    func updateUIView(_ web: WKWebView, context: Context) {}

    final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate {
        weak var web: WKWebView?
        weak var refresh: UIRefreshControl?

        @objc func reload(_ sender: UIRefreshControl) {
            web?.reload()
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            refresh?.endRefreshing()
        }

        func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
            refresh?.endRefreshing()
        }

        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
            refresh?.endRefreshing()
            let code = (error as NSError).code
            if code == NSURLErrorCancelled { return }
            // A failed first paint still leaves the cached copy if the service worker has one.
            if webView.url == nil {
                webView.loadHTMLString(AppSite.offlineHTML, baseURL: AppSite.home)
            }
        }

        func webView(
            _ webView: WKWebView,
            createWebViewWith configuration: WKWebViewConfiguration,
            for navigationAction: WKNavigationAction,
            windowFeatures: WKWindowFeatures
        ) -> WKWebView? {
            if navigationAction.targetFrame == nil, let url = navigationAction.request.url {
                webView.load(URLRequest(url: url))
            }
            return nil
        }
    }
}

extension AppSite {
    static let offlineHTML = """
    <!doctype html>
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
    <title>我的錢途</title>
    <body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#f6f1e7;color:#133a36;font-family:-apple-system,PingFang HK,sans-serif;text-align:center;padding:32px">
      <div>
        <h1 style="font-size:28px;margin:0 0 8px">我的錢途</h1>
        <p style="margin:0;line-height:1.5">暫時連唔到。用有網絡開一次之後，之後冇訊號都開到。</p>
      </div>
    </body>
    """
}
