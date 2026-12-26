import SwiftUI
import WebKit

/// 复用桌面排版。只加载由共享模块生成、文本经转义的本机文稿。
@MainActor final class MinutesPaper {
    weak var view: WKWebView?

    func pdf() throws -> Data {
        guard let view, !view.isLoading else { throw APIError(status: 0, message: String(localized: "Loading…")) }
        let pages = Pages()
        pages.addPrintFormatter(view.viewPrintFormatter(), startingAtPageAt: 0)
        let count = pages.numberOfPages
        guard count > 0 else { throw APIError(status: 0, message: String(localized: "Could not open")) }
        return UIGraphicsPDFRenderer(bounds: pages.paperRect).pdfData { context in
            for i in 0..<count {
                context.beginPage()
                pages.drawPage(at: i, in: pages.paperRect)
            }
        }
    }

    // 通过系统打印排版分页，保留中文文字层，长会议不拼接超长位图。
    private final class Pages: UIPrintPageRenderer {
        override var paperRect: CGRect { CGRect(x: 0, y: 0, width: 595, height: 842) }
        override var printableRect: CGRect { paperRect.insetBy(dx: 46, dy: 48) }
    }
}

struct MinutesPage: UIViewRepresentable {
    let content: String
    let title: String
    var date = ""
    var duration = ""
    var paper: MinutesPaper?
    var update: ((String) -> Void)?
    var seek: ((Double) -> Void)?
    var original: (() -> Void)?
    @Environment(\.dynamicTypeSize) private var size

    init(_ content: String, title: String, date: String = "", duration: String = "", paper: MinutesPaper? = nil,
         update: ((String) -> Void)? = nil, seek: ((Double) -> Void)? = nil, original: (() -> Void)? = nil) {
        self.content = content
        self.title = title
        self.date = date
        self.duration = duration
        self.paper = paper
        self.update = update
        self.seek = seek
        self.original = original
    }

    static func recognized(_ content: String) -> Bool {
        content.contains("## ") && (try? ResearchCore.call("isMinutes", [content]).bool) == true
    }

    final class Coordinator: NSObject, WKNavigationDelegate {
        var owner: MinutesPage
        var offset: CGFloat = 0
        var last: [String] = []
        init(_ owner: MinutesPage) { self.owner = owner }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            if offset > 0 {
                webView.scrollView.setContentOffset(CGPoint(x: 0, y: offset), animated: false)
                offset = 0
            }
        }

        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                     decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            guard let url = action.request.url else { decisionHandler(.cancel); return }
            if url.scheme == "about" { decisionHandler(.allow); return }
            decisionHandler(.cancel)
            guard url.scheme == "miraleaf-minute", action.navigationType == .linkActivated,
                  let n = Int(url.lastPathComponent), n >= 0 else { return }
            switch url.host {
            case "task":
                if let update = owner.update, let result = try? ResearchCore.call("toggleMinuteTask", [owner.content, n]) {
                    offset = webView.scrollView.contentOffset.y
                    update(result.text)
                }
            case "seek":
                if let seek = owner.seek { seek(Double(n)) } else { owner.original?() }
            case "source": owner.original?()
            default: break
            }
        }
    }

    func makeCoordinator() -> Coordinator { Coordinator(self) }
    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.defaultWebpagePreferences.allowsContentJavaScript = false
        let view = WKWebView(frame: .zero, configuration: config)
        view.navigationDelegate = context.coordinator
        view.allowsLinkPreview = false
        view.isOpaque = false
        view.backgroundColor = .clear
        view.scrollView.contentInsetAdjustmentBehavior = .never
        return view
    }

    func updateUIView(_ view: WKWebView, context: Context) {
        paper?.view = view
        let coordinator = context.coordinator
        coordinator.owner = self
        let key = [content, title, date, duration, String(seek != nil), String(original != nil), String(update != nil)]
        view.pageZoom = min(2.2, max(0.88, UIFont.preferredFont(forTextStyle: .body, compatibleWith: view.traitCollection).pointSize / 17))
        guard coordinator.last != key else { return }
        coordinator.last = key
        let options: [String: Any] = [
            "title": title, "date": date, "duration": duration,
            "audio": seek != nil, "source": original != nil, "readOnly": update == nil,
            "language": Locale.preferredLanguages.first?.hasPrefix("zh") == true ? "zh" : "en"
        ]
        do {
            let html = try ResearchCore.call("minutesDocument", [content, options]).text
            view.loadHTMLString(html, baseURL: nil)
        } catch {
            view.load(Data(content.utf8), mimeType: "text/plain", characterEncodingName: "utf-8", baseURL: URL(string: "about:blank")!)
        }
    }
}

extension Capture {
    var meetingDate: String {
        kind == .audio ? created.formatted(date: .abbreviated, time: .shortened) : ""
    }
}

/// 文献库保存的是副本。此处只读，避免把勾选状态写回已经分享的文献。
struct LibraryMinutes: View {
    let content: String
    let title: String
    @State private var paper = MinutesPaper()
    @State private var file: DraftExport?
    @State private var error: String?
    var body: some View {
        MinutesPage(content, title: title, paper: paper)
            .background(Theme.sheet)
            .navigationTitle("Meeting minutes")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                Button("PDF", systemImage: "square.and.arrow.up") {
                    do { file = try DraftExport(name: "Miraleaf.pdf", data: paper.pdf()) }
                    catch { self.error = error.localizedDescription }
                }
            }
            .sheet(item: $file) { value in value.onDisappear { value.cleanUp() } }
            .errorAlert($error)
    }
}
