import PDFKit
import SwiftUI

/// The library's PDFs on this device. As on the desktop, PDFs never go to the server: each device
/// fetches its own copy from where the paper is published and keeps it by the item's key.
enum PdfShelf {
    private static var folder: URL {
        let url = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("library", isDirectory: true)
        try? FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        return url
    }

    private static func name(_ item: LibraryItem) -> String {
        let key = item.key ?? item.id
        return key.unicodeScalars.map { CharacterSet.alphanumerics.contains($0) ? String($0) : "_" }.joined() + ".pdf"
    }

    static func file(_ item: LibraryItem) -> URL { folder.appendingPathComponent(name(item)) }
    static func has(_ item: LibraryItem) -> Bool { FileManager.default.fileExists(atPath: file(item).path) }

    static func source(_ item: LibraryItem) -> URL? {
        if let pdf = item.pdfUrl, let url = URL(string: pdf) { return url }
        if let arxiv = item.ids?.arxiv { return URL(string: "https://arxiv.org/pdf/\(arxiv)") }
        return nil
    }

    /// Fetches the paper's PDF; what comes back must be a PDF (a publisher's sign-in page is not one). The address
    /// is the item's, which a member of a shared collection can write: only a public https address is asked, at
    /// every redirect too, and no more than 200 MB is taken (`Download`, the rules of the desktop app's store).
    static func fetch(_ item: LibraryItem) async throws -> URL {
        guard let source = source(item) else { throw APIError(status: 0, message: String(localized: "No PDF address")) }
        let fetched = try await Download.fetch(source, limit: Download.maxPDF, startingWith: "%PDF-")
        let target = file(item)
        try? FileManager.default.removeItem(at: target)
        try FileManager.default.moveItem(at: fetched, to: target)
        return target
    }

    static func remove(_ item: LibraryItem) { try? FileManager.default.removeItem(at: file(item)) }
}

@MainActor
@Observable
final class LibraryStore {
    var collections: [LibraryCollection] = []
    var selected: String?
    var items: [LibraryItem] = []
    var loaded = false
    var error: String?

    func load(_ api: API) async {
        do {
            let home: LibraryHome = try await api.get("/api/library")
            collections = home.collections
            if selected == nil || !collections.contains(where: { $0.id == selected }) { selected = home.personal }
            if let selected { items = try await api.get("/api/library/collections/\(selected)/items") }
            error = nil
        } catch {
            self.error = error.localizedDescription
        }
        loaded = true
    }

    /// A link, an arXiv id or a DOI pasted in: the server looks it up and files it.
    func add(_ api: API, text: String) async throws {
        var body: [String: Any] = ["text": text]
        if let selected { body["collectionId"] = selected }
        try await api.raw("POST", "/api/library/capture", json: body)
        await load(api)
    }

    func remove(_ api: API, _ item: LibraryItem) async throws {
        try await api.raw("DELETE", "/api/library/items/\(item.id)")
        PdfShelf.remove(item)
        await load(api)
    }
}

struct LibraryView: View {
    @Environment(Session.self) private var session
    @Environment(\.scenePhase) private var scenePhase
    @State private var store = LibraryStore()
    @State private var search = ""
    @State private var adding = false
    @State private var pasted = ""
    @State private var error: String?

    private var shown: [LibraryItem] {
        guard !search.isEmpty else { return store.items }
        return store.items.filter { "\($0.title) \(($0.authors ?? []).joined(separator: " ")) \($0.venue ?? "")".localizedCaseInsensitiveContains(search) }
    }

    var body: some View {
        NavigationStack {
            Group {
                if !store.loaded {
                    ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
                } else if store.items.isEmpty {
                    ContentUnavailableView {
                        Label("Nothing saved", systemImage: "books.vertical")
                    } description: {
                        if let error = store.error { Text(error) }
                    } actions: {
                        Button("Add") { adding = true }.buttonStyle(.clientPrimary)
                    }
                } else {
                    List {
                        ForEach(shown) { item in
                            NavigationLink(value: item) { ItemRow(item: item) }
                                .listRowBackground(Theme.card)
                                .swipeActions {
                                    Button("Delete", systemImage: "trash", role: .destructive) {
                                        Task { do { try await store.remove(session.api, item) } catch { self.error = error.localizedDescription } }
                                    }
                                }
                        }
                    }
                    .listStyle(.insetGrouped)
                    .scrollContentBackground(.hidden)
                    .searchable(text: $search)
                    .refreshable { await store.load(session.api) }
                }
            }
            .background(Theme.paper.ignoresSafeArea())
            .navigationTitle(store.collections.first { $0.id == store.selected }.map { $0.personal ? String(localized: "Library") : $0.name } ?? String(localized: "Library"))
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    if store.collections.count > 1 {
                        Menu {
                            Picker("Collection", selection: Binding(get: { store.selected }, set: { id in store.selected = id; Task { await store.load(session.api) } })) {
                                ForEach(store.collections) { collection in
                                    Label(collection.personal ? String(localized: "My library") : collection.name, systemImage: collection.personal ? "person" : "person.2").tag(Optional(collection.id))
                                }
                            }
                        } label: { Image(systemName: "folder") }
                    }
                }
                ToolbarItem(placement: .primaryAction) {
                    Button { pasted = UIPasteboard.general.hasURLs ? (UIPasteboard.general.url?.absoluteString ?? "") : ""; adding = true } label: { Image(systemName: "plus") }
                }
            }
            .navigationDestination(for: LibraryItem.self) { item in ItemView(item: item) }
            .alert("Add to library", isPresented: $adding) {
                TextField("Link, arXiv id or DOI", text: $pasted).textInputAutocapitalization(.never).autocorrectionDisabled()
                Button("Add") {
                    let text = pasted.trimmingCharacters(in: .whitespacesAndNewlines)
                    guard !text.isEmpty else { return }
                    Task { do { try await store.add(session.api, text: text) } catch { self.error = error.localizedDescription } }
                }
                Button("Cancel", role: .cancel) {}
            }
            .errorAlert($error)
        }
        // The library has no event socket: it is read when the page comes up and when the app comes back.
        .onAppear { Task { await store.load(session.api) } }
        .onChange(of: scenePhase) { _, phase in if phase == .active { Task { await store.load(session.api) } } }
    }
}

struct ItemRow: View {
    let item: LibraryItem

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(item.title.isEmpty ? (item.url ?? "") : item.title).font(Theme.display(20)).foregroundStyle(Theme.ink).lineLimit(3)
            HStack(spacing: 6) {
                if PdfShelf.has(item) { Image(systemName: "arrow.down.circle.fill").foregroundStyle(Theme.green) }
                Text(item.byline).lineLimit(1)
            }
            .font(.ui(.caption)).foregroundStyle(Theme.ink3)
        }
        .padding(.vertical, 3)
    }
}

/// One saved paper: what it is, its abstract and notes, and its PDF to read.
struct ItemView: View {
    let item: LibraryItem
    @State private var reading: URL?
    @State private var fetching = false
    @State private var error: String?
    @Environment(\.openURL) private var openURL

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Text(item.title).font(Theme.display(30)).foregroundStyle(Theme.ink)
                if let authors = item.authors, !authors.isEmpty { Text(authors.joined(separator: ", ")).font(.ui(.subheadline)).foregroundStyle(Theme.ink2) }
                HStack(spacing: 6) {
                    if let venue = item.venue, !venue.isEmpty { Chip(text: venue, tint: .accentColor) }
                    if !item.year.isEmpty { Chip(text: item.year) }
                    ForEach(item.tags ?? [], id: \.self) { Chip(text: $0, tint: Theme.amber) }
                }
                HStack(spacing: 10) {
                    if PdfShelf.source(item) != nil || PdfShelf.has(item) {
                        Button(action: read) {
                            HStack { if fetching { ProgressView().controlSize(.small).tint(.white) }; Label("Read", systemImage: "book") }.frame(maxWidth: .infinity)
                        }
                        .buttonStyle(.clientPrimary).disabled(fetching)
                    }
                    if let link = item.url, let url = URL(string: link) {
                        Button { openURL(url) } label: { Label("Open", systemImage: "safari").frame(maxWidth: .infinity) }.buttonStyle(.client)
                    }
                }
                
                if let abstract = item.abstract, !abstract.isEmpty {
                    Text(abstract).font(.ui(.callout)).lineSpacing(4).foregroundStyle(Theme.ink).textSelection(.enabled)
                }
                if let note = item.note, !note.isEmpty {
                    Text(note).font(.ui(.subheadline)).foregroundStyle(Theme.ink2).frame(maxWidth: .infinity, alignment: .leading).card()
                }
            }
            .padding(20)
            .frame(maxWidth: 720).frame(maxWidth: .infinity)
        }
        .background(Theme.paper.ignoresSafeArea())
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(.hidden, for: .tabBar)
        .navigationDestination(item: $reading) { url in ReaderView(url: url, title: item.title) }
        .errorAlert($error)
    }

    private func read() {
        if PdfShelf.has(item) { reading = PdfShelf.file(item); return }
        fetching = true
        Task {
            do { reading = try await PdfShelf.fetch(item) } catch { self.error = error.localizedDescription }
            fetching = false
        }
    }
}

struct ReaderView: View {
    let url: URL
    let title: String
    @State private var chromeHidden = false
    @State private var page = 0
    @State private var count = 0

    var body: some View {
        Group {
            if let document = PDFDocument(url: url) {
                PDFKitView(document: document, onTap: { withAnimation(.snappy(duration: 0.22)) { chromeHidden.toggle() } }, onPage: { page = $0; count = $1 })
                    .ignoresSafeArea(edges: chromeHidden ? .all : .bottom)
                    .overlay(alignment: .bottom) { if count > 0 { PageBadge(page: page, count: count).padding(.bottom, 10) } }
            } else {
                ContentUnavailableView("Could not open", systemImage: "doc.richtext")
            }
        }
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(.hidden, for: .tabBar)
        .toolbar(chromeHidden ? .hidden : .visible, for: .navigationBar)
        .statusBarHidden(chromeHidden)
        .toolbar { ToolbarItem(placement: .primaryAction) { ShareLink(item: url) } }
    }
}
