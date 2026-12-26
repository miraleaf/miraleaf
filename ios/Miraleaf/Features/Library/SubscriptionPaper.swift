import SwiftUI
import SafariServices
import ImageIO

struct SubscriptionArticle: Identifiable, Decodable {
    let id: String
    let feed: String
    let item: JSON
    let presentation: JSON
    let figure: JSON?
    let reading: JSON?
    let judgment: JSON?
    let externalTopic: String?
    let version: Int?
    let score: Double?
    let day: String?
    var seen: Bool
    var starred: Bool
    var saved: String?
    var route: String { "/api/subscriptions/\(feed)/articles/\(id)" }

    @MainActor static func page(_ data: JSON, feed: String = "") throws -> [Self] {
        try ResearchCore.decode("page", [data.payload, feed], as: [Self].self)
    }
}

struct PaperDestination: Identifiable {
    let url: URL
    var id: URL { url }
    init?(_ address: String) {
        guard let url = URL(string: address), let scheme = url.scheme?.lowercased(),
              ["http", "https"].contains(scheme), url.host != nil, url.user == nil, url.password == nil else { return nil }
        self.url = url
    }
}

/// 由系统浏览器隔离论文网站。关闭后返回刚才的卡片，保留筛选和滚动位置。
struct PaperBrowser: UIViewControllerRepresentable {
    let url: URL
    func makeUIViewController(context: Context) -> SFSafariViewController { SFSafariViewController(url: url) }
    func updateUIViewController(_ controller: SFSafariViewController, context: Context) {}
}

/// 收件箱和往期简报共用同一种图文卡片。
struct SubscriptionPaper: View {
    let entry: SubscriptionArticle
    let topic: String
    let collections: [LibraryCollection]
    let open: (PaperDestination) -> Void
    let onUpdate: (SubscriptionArticle) -> Void
    @Environment(Session.self) private var session
    @State private var busy = false
    @State private var details = false
    @State private var error: String?
    @State private var savedItem: LibraryItem?
    private var links: JSON { entry.presentation.links }
    private var reason: String { entry.presentation.reason.text }
    private var title: some View {
        Text(entry.item.title.text).font(.ui(.title3, .bold)).lineSpacing(2)
            .lineLimit(nil).fixedSize(horizontal: false, vertical: true)
            .foregroundStyle(entry.seen ? Theme.ink2 : Theme.ink).multilineTextAlignment(.leading)
            .frame(maxWidth: .infinity, alignment: .leading)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if entry.presentation.withImage.bool {
                SubscriptionFigure(entry: entry)
            }
            VStack(alignment: .leading, spacing: 10) {
                HStack {
                    if !entry.seen { Circle().fill(Color.accentColor).frame(width: 7, height: 7).accessibilityLabel("Unread") }
                    Text(entry.externalTopic ?? topic).lineLimit(1).foregroundStyle(Color.accentColor)
                    Spacer(minLength: 4)
                    if let day = entry.day { Text(day).font(.ui(.caption)) }
                    if let score = entry.score { Chip(text: score.formatted(.number.precision(.fractionLength(0...1))) + " / 100", tint: Theme.teal) }
                }.font(.ui(.footnote, .semibold)).foregroundStyle(Theme.ink2)
                if let destination = PaperDestination(links.source.text) ?? PaperDestination(links.pdf.text) {
                    Button { read(destination) } label: { title }.buttonStyle(.plain)
                } else { title.textSelection(.enabled) }
                if !entry.presentation.institutions.text.isEmpty {
                    Text(entry.presentation.institutions.text).font(.ui(.subheadline, .semibold))
                        .foregroundStyle(Theme.violet).lineLimit(details ? nil : 2).textSelection(.enabled)
                }
                let byline = [entry.presentation.venue.text, entry.item.date.text,
                              entry.version.map { $0 > 1 ? "v\($0)" : "" } ?? ""].filter { !$0.isEmpty }
                if !byline.isEmpty {
                    Text(byline.joined(separator: " · ")).font(.ui(.footnote)).foregroundStyle(Theme.ink3).lineLimit(details ? nil : 2)
                }
                if !reason.isEmpty {
                    Label(entry.judgment?.exists == true ? "Agent recommendation" : "Relevance", systemImage: "sparkles")
                        .font(.ui(.footnote, .semibold)).foregroundStyle(Theme.violet)
                    AIReply(reason).lineLimit(details ? nil : 3)
                } else if !entry.item.abstract.text.isEmpty {
                    Text(entry.item.abstract.text).lineLimit(details ? nil : 3).textSelection(.enabled)
                }
                if let limits = entry.reading?.limits.text, !limits.isEmpty {
                    AIReply(limits).foregroundStyle(Theme.amber)
                }
                if details {
                    let authors = entry.item.authors.list.map(\.text).joined(separator: ", ")
                    if !authors.isEmpty {
                        Text(authors).font(.ui(.footnote)).foregroundStyle(Theme.ink3).textSelection(.enabled)
                    }
                    if !reason.isEmpty && !entry.item.abstract.text.isEmpty { Text(entry.item.abstract.text).textSelection(.enabled) }
                    if let reading = entry.reading { ArticleReading(reading: reading) }
                    let metrics = entry.presentation.metrics.list
                    if !metrics.isEmpty {
                        Divider()
                        ForEach(metrics, id: \.name) { metric in
                            HStack {
                                Text(metric.name.text)
                                Spacer()
                                Text((metric.value.exists ? metric.value.text : "—") + " / " + metric.limit.text)
                                    .monospacedDigit().foregroundStyle(Theme.ink)
                            }.font(.ui(.footnote))
                        }
                    }
                    if let evidence = entry.judgment?.evidence.text, !evidence.isEmpty { QuoteView(text: evidence) }
                }
                HStack(spacing: 14) {
                    edition("Original", links.source.text)
                    edition("PDF", links.pdf.text)
                    edition("HTML", links.html.text)
                    Spacer(minLength: 0)
                    Button(details ? "Less" : "Details", systemImage: details ? "chevron.up" : "chevron.down") { details.toggle() }
                }.font(.ui(.footnote, .semibold)).frame(minHeight: 40).buttonStyle(.borderless)
                Divider()
                actions
            }
            .padding(.horizontal, 16).padding(.top, 14).padding(.bottom, 6)
            .font(.ui(.subheadline)).lineSpacing(3).foregroundStyle(Theme.ink2)
            .fixedSize(horizontal: false, vertical: true)
        }
        .sheet(item: $savedItem) { item in
            SavedItemSheet(item: item, collections: collections)
        }
        .errorAlert($error)
    }

    @ViewBuilder private func edition(_ name: LocalizedStringKey, _ link: String) -> some View {
        if let destination = PaperDestination(link) {
            Button(name) { read(destination) }.foregroundStyle(Color.accentColor)
        }
    }

    private func read(_ destination: PaperDestination) {
        open(destination)
        if !entry.seen && !busy { mark("seen") }
    }

    private var actions: some View {
        HStack {
            Button(entry.seen ? "Mark unread" : "Mark read", systemImage: entry.seen ? "envelope.open" : "envelope.badge") { mark("seen") }
            Spacer()
            Button("Read later", systemImage: entry.starred ? "star.fill" : "star") { mark("starred") }
                .foregroundStyle(entry.starred ? Theme.amber : Color.accentColor)
            Spacer()
            if let id = entry.saved {
                Button("View saved paper", systemImage: "bookmark.fill") {
                    Task {
                        do { savedItem = try await session.api.get("/api/library/items/\(id)") }
                        catch { self.error = error.localizedDescription }
                    }
                }
            } else {
                Menu {
                    ForEach(collections.filter { $0.role != "viewer" }) { collection in
                        Button(collection.personal ? String(localized: "My library") : collection.name) { mark("save", into: collection.id) }
                    }
                } label: { Label("Save to library", systemImage: "bookmark") }
                .disabled(collections.isEmpty)
            }
            if let source = PaperDestination(links.source.text) {
                Spacer()
                ShareLink(item: source.url)
            }
        }
        .labelStyle(ArticleActionLabel()).foregroundStyle(Color.accentColor).buttonStyle(.borderless).disabled(busy)
    }

    private func mark(_ key: String, into collection: String? = nil) {
        guard !busy else { return }
        busy = true
        Task {
            defer { busy = false }
            do {
                let body: [String: Any]
                if let collection { body = ["collectionId": collection] }
                else { body = [key: key == "seen" ? !entry.seen : !entry.starred] }
                let result: JSON = try await session.api.send("POST", entry.route, body)
                let changes = try ResearchCore.call("articleChange", [result.payload])
                var next = entry
                if changes.saved.exists { next.saved = changes.saved.text }
                if changes.seen.exists { next.seen = changes.seen.bool }
                if changes.starred.exists { next.starred = changes.starred.bool }
                onUpdate(next)
            } catch { self.error = error.localizedDescription }
        }
    }
}

private struct ArticleActionLabel: LabelStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.icon.font(.ui(.title3)).frame(minWidth: 44, minHeight: 44)
            .contentShape(Rectangle()).accessibilityRepresentation { configuration.title }
    }
}

private struct SubscriptionFigure: View {
    let entry: SubscriptionArticle
    @Environment(Session.self) private var session
    @State private var image: UIImage?
    @State private var caption = ""
    @State private var zoom = false
    @State private var waiting = true
    @State private var retry = 0

    var body: some View {
        Group {
            if let image {
                Button { zoom = true } label: {
                    Image(uiImage: image).resizable().scaledToFit()
                        .frame(maxWidth: .infinity, maxHeight: 430).background(.white)
                        .fixedSize(horizontal: false, vertical: true)
                        .overlay(alignment: .bottomTrailing) {
                            Image(systemName: "arrow.up.left.and.arrow.down.right").font(.caption)
                                .padding(9).background(.regularMaterial, in: Circle()).padding(10)
                        }
                }.buttonStyle(.plain).accessibilityLabel(caption.isEmpty ? entry.item.title.text : caption)
                if !caption.isEmpty {
                    Text(caption).font(.ui(.caption)).foregroundStyle(Theme.ink3).lineLimit(2)
                        .padding(.horizontal, 16).padding(.top, 8)
                }
            } else if waiting {
                ProgressView("Loading paper figure").font(.ui(.footnote))
                    .frame(maxWidth: .infinity, minHeight: 150).background(Theme.paper2)
            } else if entry.presentation.canFind.bool || entry.figure?.exists == true {
                Button("Retry figure", systemImage: "photo") { retry += 1 }
                    .font(.ui(.footnote)).buttonStyle(.borderless).padding(.leading, 16).padding(.top, 10)
            }
        }
        .fullScreenCover(isPresented: $zoom) {
            NavigationStack {
                if let image {
                    Zoomable { Image(uiImage: image) }.background(Color.white)
                        .safeAreaInset(edge: .bottom) {
                            if !caption.isEmpty { ScrollView { Text(caption).textSelection(.enabled).padding() }.frame(maxHeight: 116).background(.bar) }
                        }
                        .navigationTitle(entry.item.title.text).navigationBarTitleDisplayMode(.inline)
                        .toolbar { Button("Done") { zoom = false } }
                }
            }
        }
        .task(id: retry) { await load() }
    }

    private func load() async {
        guard image == nil else { return }
        waiting = true
        defer { waiting = false }
        do {
            var figure = entry.figure ?? .null
            if !figure.exists && entry.presentation.canFind.bool {
                figure = try await session.api.send("POST", entry.route + "/figure")
            }
            guard figure.exists else { return }
            let bytes: Data
            if figure.image.text.hasPrefix("https://"), let url = URL(string: figure.image.text) {
                // 老简报的外部图片使用独立下载器，不携带 Miraleaf 会话。
                let file = try await Download.fetch(url, limit: 12 * 1024 * 1024, startingWith: "")
                defer { try? FileManager.default.removeItem(at: file) }
                bytes = try Data(contentsOf: file)
            } else {
                bytes = try await session.api.data(entry.route + "/figure/preview")
            }
            try Task.checkCancellation()
            let decoded = await Task.detached(priority: .utility) { () -> UIImage? in
                guard let source = CGImageSourceCreateWithData(bytes as CFData, nil),
                      let bitmap = CGImageSourceCreateThumbnailAtIndex(source, 0, [
                        kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceThumbnailMaxPixelSize: 2200,
                        kCGImageSourceCreateThumbnailWithTransform: true
                      ] as CFDictionary) else { return nil }
                return UIImage(cgImage: bitmap)
            }.value
            if !Task.isCancelled { caption = figure.caption.text; image = decoded }
        } catch { /* 原文仍可阅读，卡片提供重试入口。 */ }
    }
}
