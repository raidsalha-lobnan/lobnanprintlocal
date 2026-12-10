import SwiftUI
import WebKit
import UIKit

/// Native iPhone/iPad shell for the *same* accounting React app as Windows.
/// The standalone scanner uses the already-existing barcode-only HTTPS route.
/// No second accounting database, no JavaScript bridge, no financial shortcuts.
@main
struct LobnanAccountingMobileApp: App {
    @StateObject private var browser = AccountingBrowser()

    var body: some Scene {
        WindowGroup {
            AccountingMobileView(browser: browser)
        }
    }
}

struct AccountingMobileView: View {
    @ObservedObject var browser: AccountingBrowser
    @State private var showingHostEditor = false
    @State private var proposedHost = ""

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                Text("مطبعة لبنان")
                    .font(.headline)
                    .lineLimit(1)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Button {
                    browser.goBack()
                } label: {
                    Image(systemName: "arrow.uturn.backward")
                }
                .accessibilityLabel("رجوع")
                Button {
                    proposedHost = browser.approvedOrigin.absoluteString
                    showingHostEditor = true
                } label: {
                    Image(systemName: "network")
                }
                .accessibilityLabel("عنوان الخادم")
            }
            .foregroundStyle(.white)
            .padding(.horizontal, 14)
            .padding(.vertical, 10)
            .background(Color(red: 0.063, green: 0.185, blue: 0.346))

            HStack(spacing: 8) {
                Button {
                    browser.openAccounting()
                } label: {
                    Label("المحاسبة", systemImage: "chart.bar.doc.horizontal")
                        .frame(maxWidth: .infinity)
                }
                Button {
                    browser.openScanner()
                } label: {
                    Label("الماسح", systemImage: "barcode.viewfinder")
                        .frame(maxWidth: .infinity)
                }
                Button {
                    browser.pastePairingLink()
                } label: {
                    Label("ربط", systemImage: "link")
                }
            }
            .buttonStyle(.borderedProminent)
            .controlSize(.regular)
            .padding(.horizontal, 8)
            .padding(.vertical, 8)
            .background(Color(.secondarySystemBackground))

            if !browser.statusMessage.isEmpty {
                Text(browser.statusMessage)
                    .font(.caption)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 5)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(Color(.secondarySystemBackground))
            }

            AccountingWebView(browser: browser)
                .background(Color.white)
        }
        .environment(\.layoutDirection, .rightToLeft)
        .onAppear { browser.start() }
        .alert("تغيير النطاق", isPresented: $showingHostEditor) {
            TextField("https://your-domain.example", text: $proposedHost)
                .textInputAutocapitalization(.never)
                .keyboardType(.URL)
            Button("تحقق واعتمد") {
                browser.verifyNewHost(proposedHost)
            }
            Button("إلغاء", role: .cancel) {}
        } message: {
            Text("سيتم اعتماد نطاق HTTPS جديد فقط إذا عرض صفحة الماسح المعروفة. لن تُنسخ جلسات الدخول أو رموز الاقتران بين نطاقين مختلفين.")
        }
    }
}

struct AccountingWebView: UIViewRepresentable {
    let browser: AccountingBrowser

    func makeUIView(context: Context) -> WKWebView { browser.webView }
    func updateUIView(_ uiView: WKWebView, context: Context) { }
}

@MainActor
final class AccountingBrowser: NSObject, ObservableObject, WKNavigationDelegate, WKUIDelegate {
    private static let defaultOrigin = URL(string: "https://lobnanprintlocal.vercel.app")!
    private let hostKey = "lobnan_accounting_approved_https_host_v1"
    private var started = false
    @Published var statusMessage = ""
    @Published private(set) var approvedOrigin: URL

    override init() {
        if let saved = UserDefaults.standard.string(forKey: "lobnan_accounting_approved_https_host_v1"),
           let url = URL(string: saved),
           url.scheme == "https", url.host != nil, url.path.isEmpty,
           url.user == nil, url.password == nil {
            approvedOrigin = url
        } else {
            approvedOrigin = Self.defaultOrigin
        }
        super.init()
    }

    lazy var webView: WKWebView = {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = WKWebsiteDataStore.default()
        config.allowsInlineMediaPlayback = true
        let view = WKWebView(frame: .zero, configuration: config)
        view.navigationDelegate = self
        view.uiDelegate = self
        view.scrollView.contentInsetAdjustmentBehavior = .never
        view.allowsBackForwardNavigationGestures = true
        return view
    }()

    func start() {
        guard !started else { return }
        started = true
        openAccounting()
    }

    func openAccounting() {
        navigate(path: "/")
    }

    func openScanner() {
        navigate(path: "/barcode-remote.html")
    }

    func goBack() {
        if webView.canGoBack { webView.goBack() }
        else { openAccounting() }
    }

    func pastePairingLink() {
        guard let string = UIPasteboard.general.string,
              let url = URL(string: string.trimmingCharacters(in: .whitespacesAndNewlines)),
              validScannerURL(url) else {
            statusMessage = "انسخ رابط QR من الكاشير ثم اضغط «ربط»."
            return
        }
        webView.load(URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData))
    }

    func verifyNewHost(_ raw: String) {
        let entered = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let url = URL(string: entered),
              url.scheme == "https", url.host != nil,
              url.user == nil, url.password == nil,
              (url.port == nil || url.port == 443),
              (url.path.isEmpty || url.path == "/"),
              url.query == nil, url.fragment == nil else {
            statusMessage = "العنوان يجب أن يكون نطاق HTTPS فقط دون اسم مستخدم أو مسار إضافي."
            return
        }
        var probe = URLComponents(url: url, resolvingAgainstBaseURL: false)!
        probe.path = "/barcode-remote.html"
        guard let scannerURL = probe.url else { return }
        statusMessage = "التحقق من نطاق الماسح الجديد…"
        var request = URLRequest(url: scannerURL)
        request.timeoutInterval = 12
        request.cachePolicy = .reloadIgnoringLocalCacheData
        URLSession.shared.dataTask(with: request) { [weak self] data, response, error in
            let http = response as? HTTPURLResponse
            let html = data.flatMap { String(data: $0, encoding: .utf8) } ?? ""
            let valid = error == nil && http?.statusCode == 200 &&
                response?.url?.host == url.host &&
                html.contains("id=\"remote-barcode-root\"") &&
                html.contains("/assets/")
            Task { @MainActor [weak self] in
                guard let self else { return }
                guard valid else {
                    self.statusMessage = "لم يُعتمد العنوان؛ صفحة الماسح غير مطابقة أو الخادم غير متاح."
                    return
                }
                self.approvedOrigin = url
                UserDefaults.standard.set(url.absoluteString, forKey: self.hostKey)
                self.statusMessage = "اعتمد النطاق الجديد. سجّل الدخول إليه بحسابك المصرح به."
                self.openAccounting()
            }
        }.resume()
    }

    private func navigate(path: String) {
        guard let url = URL(string: path, relativeTo: approvedOrigin)?.absoluteURL else { return }
        webView.load(URLRequest(url: url))
    }

    private func validScannerURL(_ url: URL) -> Bool {
        guard url.scheme == "https", url.host == approvedOrigin.host,
              url.user == nil, url.password == nil,
              (url.port == nil || url.port == 443) else { return false }
        return url.path == "/barcode-remote.html" || url.path == "/barcode-scanner"
    }

    private func isTrustedAppURL(_ url: URL) -> Bool {
        return url.scheme == "https" &&
            url.host == approvedOrigin.host &&
            url.user == nil && url.password == nil &&
            (url.port == nil || url.port == 443)
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else {
            decisionHandler(.cancel)
            return
        }
        if isTrustedAppURL(url) {
            decisionHandler(.allow)
            return
        }
        decisionHandler(.cancel)
        if url.scheme == "https" { UIApplication.shared.open(url) }
    }

    @available(iOS 15.0, *)
    func webView(_ webView: WKWebView,
                 requestMediaCapturePermissionFor origin: WKSecurityOrigin,
                 initiatedByFrame frame: WKFrameInfo,
                 type: WKMediaCaptureType,
                 decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        // No ambient camera access on unrelated domains or for microphone.
        guard origin.protocol == "https",
              origin.host == approvedOrigin.host,
              (type == .camera) else {
            decisionHandler(.deny)
            return
        }
        decisionHandler(.grant)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!,
                 withError error: Error) {
        statusMessage = "تعذر الاتصال بالمحاسبة. تحقق من الإنترنت والخادم قبل أي عملية مالية."
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        if !statusMessage.isEmpty { statusMessage = "" }
    }
}
