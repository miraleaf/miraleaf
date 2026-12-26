import PDFKit
import SwiftUI
import UniformTypeIdentifiers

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
    var selected: String? {
        didSet { if oldValue != selected { items = []; loaded = false } }
    }
    private var request: UUID?
    var items: [LibraryItem] = []
    var loaded = false
    var error: String?

    func load(_ api: API) async {
        let id = UUID()
        request = id
        do {
            let home: LibraryHome = try await api.get("/api/library")
            guard request == id, !Task.isCancelled else { return }
            collections = home.collections
            if selected == nil || !collections.contains(where: { $0.id == selected }) { selected = home.personal }
            if let selected {
                let results: [LibraryItem] = try await api.get("/api/library/collections/\(selected)/items")
                guard request == id, selected == self.selected, !Task.isCancelled else { return }
                items = results
            }
            error = nil
        } catch {
            guard request == id, !Task.isCancelled else { return }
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
    @State private var store = LibraryStore()
    @Environment(LibraryPDFs.self) private var localPDFs
    @State private var search = ""
    @State private var kind = ""
    @State private var tag = ""
    @State private var sort = "default"
    @State private var offline = false
    @State private var actions = false
    @State private var manage = false
    @State private var network: LibraryCollection?
    @State private var deleting: LibraryItem?
    private var collection: LibraryCollection? { store.collections.first { $0.id == store.selected } }
    @State private var adding = false
    @State private var creating = false
    @State private var newName = ""
    @State private var pasted = ""
    @State private var error: String?

    private var shown: [LibraryItem] {
        let selected = store.items.filter { item in
            guard kind.isEmpty || item.kind == kind, tag.isEmpty || item.tags?.contains(tag) == true else { return false }
            if offline && !PdfShelf.has(item) && localPDFs.attachedPDF(item) == nil && localPDFs.linkedPDFs[item.id] == nil { return false }
            if search.isEmpty { return true }
            let fields = [item.title, item.authors?.joined(separator: " "), item.venue, item.note, item.abstract,
                          item.tags?.joined(separator: " "), item.ids?.arxiv, item.ids?.doi, item.citeKey, item.date]
            return fields.compactMap { $0 }.joined(separator: " ").localizedCaseInsensitiveContains(search)
        }
        switch sort {
        case "title": return selected.sorted { $0.title.localizedStandardCompare($1.title) == .orderedAscending }
        case "year": return selected.sorted { ($0.date ?? "") > ($1.date ?? "") }
        default: return selected
        }
    }

    private var filters: some View {
        Menu {
            Picker("Sort", selection: $sort) {
                Text("Last updated").tag("default")
                Text("Title").tag("title")
                Text("Publication date").tag("year")
            }
            Picker("Type", selection: $kind) {
                Text("All").tag("")
                Text("Paper").tag("paper")
                Text("Blog").tag("blog")
                Text("Post").tag("post")
                Text("Web page").tag("web")
                Text("Note").tag("note")
                Text("Concept").tag("concept")
            }
            Picker("Tags", selection: $tag) {
                Text("All").tag("")
                ForEach(Set(store.items.flatMap { $0.tags ?? [] }).sorted(), id: \.self) { Text($0).tag($0) }
            }
            Toggle("PDF on device", isOn: $offline)
            Button("Reset filters") { resetFilters() }
        } label: {
            Label("Filter", systemImage: kind.isEmpty && tag.isEmpty && !offline ? "line.3.horizontal.decrease.circle" : "line.3.horizontal.decrease.circle.fill")
        }
    }

    private func resetFilters() { kind = ""; tag = ""; sort = "default"; offline = false; search = "" }

    var body: some View {
        NavigationStack {
            Group {
                if !store.loaded {
                    ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
                } else {
                    List {
                        let results = shown
                        if store.items.isEmpty {
                            WorkspaceEmpty(title: "Nothing saved", detail: store.error ?? String(localized: "Add a link, arXiv ID or DOI to start your library."), icon: "books.vertical") {
                                if collection?.role != "viewer" { Button("Add") { adding = true }.buttonStyle(.clientPrimary) }
                                if store.error != nil { Button("Retry") { Task { await store.load(session.api) } } }
                            }.listRowBackground(Color.clear).buttonStyle(.borderless)
                        } else if results.isEmpty {
                            Button("Reset filters") { resetFilters() }
                        }
                        Section {
                            ForEach(results) { item in
                                NavigationLink(value: item) { ItemRow(item: item) }
                                    .listRowBackground(Theme.card)
                                    .swipeActions(allowsFullSwipe: false) {
                                        if store.collections.first(where: { $0.id == item.collectionId })?.role != "viewer" {
                                            Button("Delete", systemImage: "trash", role: .destructive) {
                                                deleting = item
                                            }
                                        }
                                    }
                            }
                        } header: {
                            if !results.isEmpty {
                                SectionLabel(title: search.isEmpty ? "Saved items" : "Search results", count: results.count)
                            }
                        }
                    }
                    .listStyle(.insetGrouped)
                    .workspaceList()
                    .searchable(text: $search, prompt: "Search library")
                    .refreshable { await store.load(session.api) }
                }
            }
            .background(Theme.paper.ignoresSafeArea())
            .navigationTitle(store.collections.first { $0.id == store.selected }.map { $0.personal ? String(localized: "Library") : $0.name } ?? String(localized: "Library"))
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    if store.loaded {
                        Menu {
                            Button("Manage collections", systemImage: "person.2") { manage = true }
                            Button("New collection", systemImage: "folder.badge.plus") { newName = ""; creating = true }
                            Picker("Collection", selection: Binding(get: { store.selected }, set: { id in store.selected = id; Task { await store.load(session.api) } })) {
                                ForEach(store.collections) { collection in
                                    Label(collection.personal ? String(localized: "My library") : collection.name, systemImage: collection.personal ? "person" : "person.2").tag(Optional(collection.id))
                                }
                            }
                        } label: { Image(systemName: "folder") }
                    }
                }
                ToolbarItem(placement: .topBarTrailing) { filters }
                ToolbarItem(placement: .primaryAction) {
                    Menu {
                        if let collection, collection.role != "viewer" {
                            Button("Add to library", systemImage: "link") { pasted = ""; adding = true }
                        }
                        Button("Export and copy", systemImage: "square.and.arrow.up") { actions = true }.disabled(store.items.isEmpty)
                        if let collection {
                            Button("Literature network", systemImage: "point.3.connected.trianglepath.dotted") { network = collection }
                        }
                        Link(destination: session.api.url("/library")) {
                            Label("Open library in browser", systemImage: "safari")
                        }
                    } label: { Label("Library tools", systemImage: "ellipsis") }
                }
            }
            .navigationDestination(for: LibraryItem.self) { item in
                ItemView(item: item, canEdit: store.collections.first(where: { $0.id == item.collectionId })?.role != "viewer", collections: store.collections)
            }
            .onChange(of: store.selected) { resetFilters() }
            .sheet(isPresented: $manage, onDismiss: { Task { await store.load(session.api) } }) {
                CollectionManager(store: store)
            }
            .sheet(isPresented: $actions) {
                if let collection { LibraryActions(collection: collection.id, items: shown, collections: store.collections, whole: true) }
            }
            .sheet(item: $network) { collection in
                CollectionNetwork(collection: collection, collections: store.collections)
            }
            .confirmationDialog("Delete from collection?", isPresented: Binding(get: { deleting != nil },
                set: { if !$0 { deleting = nil } }), titleVisibility: .visible, presenting: deleting) { item in
                Button("Delete", role: .destructive) {
                    Task {
                        do {
                            try await store.remove(session.api, item)
                            try? FileManager.default.removeItem(at: localPDFs.attachment(item))
                        } catch { self.error = error.localizedDescription }
                    }
                }
            } message: { item in Text(item.title) }
            .alert("New collection", isPresented: $creating) {
                TextField("Collection name", text: $newName)
                Button("Create") {
                    Task {
                        do {
                            let result: Created = try await session.api.send("POST", "/api/library/collections", ["name": newName])
                            store.selected = result.id
                            await store.load(session.api)
                        } catch { self.error = error.localizedDescription }
                    }
                }.disabled(newName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                Button("Cancel", role: .cancel) {}
            }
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
        .task(id: session.events.library) { await store.load(session.api) }
    }
}

private extension LibraryItem {
    var appearance: (icon: String, color: Color, name: LocalizedStringKey) {
        switch kind {
        case "web": ("globe", Theme.blue, "Web page")
        case "post": ("text.bubble", Theme.teal, "Post")
        case "blog": ("newspaper", Theme.teal, "Blog")
        case "note": ("note.text", Theme.amber, "Note")
        case "concept": ("lightbulb", Theme.violet, "Concept")
        default: ("doc.richtext", .accentColor, "Paper")
        }
    }
}

struct ItemRow: View {
    let item: LibraryItem
    @Environment(\.dynamicTypeSize) private var type

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            if !type.isAccessibilitySize {
                SymbolTile(icon: item.appearance.icon, color: item.appearance.color)
            }
            VStack(alignment: .leading, spacing: 6) {
                Text(item.title.isEmpty ? (item.url ?? "") : item.title)
                    .font(.ui(.body, .semibold)).foregroundStyle(Theme.ink).lineLimit(type.isAccessibilitySize ? nil : 3)
                if !item.byline.isEmpty {
                    Text(item.byline).font(.ui(.footnote)).foregroundStyle(Theme.ink2).lineLimit(2)
                }
                if PdfShelf.has(item) || item.tags?.isEmpty == false {
                    HStack(spacing: 6) {
                        if PdfShelf.has(item) {
                            Image(systemName: "arrow.down.circle.fill").foregroundStyle(Theme.green).accessibilityLabel("PDF on device")
                        }
                        ForEach((item.tags ?? []).prefix(2), id: \.self) { Chip(text: $0, tint: item.appearance.color) }
                    }.lineLimit(1)
                }
            }
        }
        .padding(.vertical, 7)
    }
}

/// One saved paper: what it is, its abstract and notes, and its PDF to read.
/// 订阅收藏后可以继续查看和编辑文献条目。
struct SavedItemSheet: View {
    let item: LibraryItem
    let collections: [LibraryCollection]
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        NavigationStack {
            ItemView(item: item, canEdit: collections.contains { $0.id == item.collectionId && $0.role != "viewer" },
                     collections: collections)
                .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Done") { dismiss() } } }
        }
    }
}

struct ItemView: View {
    @Environment(Session.self) private var session
    @Environment(\.dismiss) private var dismiss
    @State var item: LibraryItem
    let canEdit: Bool
    let collections: [LibraryCollection]
    @Environment(LibraryPDFs.self) private var localPDFs
    @State private var editing = false
    @State private var notebook = false
    @State private var attaching = false
    @State private var attached = false
    @State private var actions = false
    @State private var published = false
    @State private var confirmRemoval = false
    private var linkedPDF: URL? { localPDFs.linkedPDFs[item.id] }
    @State private var reading: URL?
    @State private var fetching = false
    @State private var error: String?
    @Environment(\.openURL) private var openURL

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Label(item.appearance.name, systemImage: item.appearance.icon)
                    .font(.ui(.subheadline, .semibold)).foregroundStyle(item.appearance.color)
                Text(item.title).font(.ui(.title, .bold)).lineSpacing(2).foregroundStyle(Theme.ink).textSelection(.enabled)
                if let authors = item.authors, !authors.isEmpty { Text(authors.joined(separator: ", ")).font(.ui(.subheadline)).foregroundStyle(Theme.ink2) }
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 6) {
                        if let venue = item.venue, !venue.isEmpty { Chip(text: venue, tint: .accentColor) }
                        if !item.year.isEmpty { Chip(text: item.year) }
                        ForEach(item.tags ?? [], id: \.self) { Chip(text: $0, tint: Theme.amber) }
                    }
                }
                HStack(spacing: 10) {
                    if PdfShelf.source(item) != nil || PdfShelf.has(item) || linkedPDF != nil || attached {
                        Button(action: read) {
                            HStack { if fetching { ProgressView().controlSize(.small).tint(.white) }; Label("Read", systemImage: "book") }.frame(maxWidth: .infinity)
                        }
                        .buttonStyle(.clientPrimary).disabled(fetching)
                    }
                    if let link = item.url, let url = URL(string: link), ["https", "http"].contains(url.scheme?.lowercased()) {
                        Button { openURL(url) } label: { Label("Open", systemImage: "safari").frame(maxWidth: .infinity) }.buttonStyle(.client)
                    }
                }

                VStack(spacing: 0) {
                    Button { notebook = true } label: {
                        HStack {
                            Label("Notes and AI", systemImage: "text.bubble")
                            Spacer()
                            Image(systemName: "chevron.right").font(.ui(.caption))
                        }.frame(minHeight: 44)
                    }
                    if let key = item.citeKey, !key.isEmpty {
                        Divider()
                        Button { UIPasteboard.general.string = "\\cite{\(key)}" } label: {
                            HStack {
                                Text(key).font(.system(.footnote, design: .monospaced)).lineLimit(1)
                                Spacer()
                                Image(systemName: "doc.on.doc")
                            }.frame(minHeight: 44)
                        }
                    }
                }
                .font(.ui(.callout, .medium)).padding(.horizontal, 14).padding(.vertical, 4)
                .background(Theme.paper2, in: RoundedRectangle(cornerRadius: 14))
                if let abstract = item.abstract, !abstract.isEmpty {
                    SectionLabel(title: "Abstract")
                    Text(abstract).font(.ui(.body)).lineSpacing(6).foregroundStyle(Theme.ink).textSelection(.enabled)
                }
                if let note = item.note, !note.isEmpty {
                    Text(note).textSelection(.enabled).font(.ui(.subheadline)).foregroundStyle(Theme.ink2).frame(maxWidth: .infinity, alignment: .leading).card()
                }
            }
            .padding(20)
            .frame(maxWidth: 720).frame(maxWidth: .infinity)
        }
        .background(Theme.sheet.ignoresSafeArea())
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(.hidden, for: .tabBar)
        .navigationDestination(item: $reading) { url in ReaderView(url: url, item: item, canEdit: canEdit) }
        .toolbar {
            if canEdit { Button("Edit", systemImage: "pencil") { editing = true } }
            Menu {
                Button("Export and copy", systemImage: "square.and.arrow.up") { actions = true }
                if item.kind == "paper" { Button("Published version", systemImage: "checkmark.seal") { published = true } }
                if attached {
                    Button("Remove local attachment", systemImage: "trash", role: .destructive) { confirmRemoval = true }
                } else if linkedPDF == nil {
                    Button("Attach PDF on this device", systemImage: "paperclip") { attaching = true }
                }
            } label: { Label("Library tools", systemImage: "ellipsis") }
        }
        .task(id: "\(session.events.library)/\(editing)") {
            guard !editing else { return }
            do {
                let latest: LibraryItem = try await session.api.get("/api/library/items/\(item.id)")
                if !Task.isCancelled && !editing { item = latest }
            } catch let error as APIError where error.status == 404 || error.status == 403 {
                if !Task.isCancelled { dismiss() }
            } catch { /* 离线时仍可阅读已打开的条目。 */ }
        }
        .onAppear { attached = localPDFs.attachedPDF(item) != nil }
        .sheet(isPresented: $actions) {
            LibraryActions(collection: item.collectionId, items: [item], collections: collections, whole: false)
        }
        .sheet(isPresented: $published) { PublishedRecord(item: $item, canEdit: canEdit) }
        .fileImporter(isPresented: $attaching, allowedContentTypes: [.pdf]) { selection in
            Task {
                do {
                    let bytes = try await readPickedFile(selection.get(), limit: Int(Download.maxPDF))
                    try await localPDFs.attach(bytes, to: item)
                    attached = true
                } catch { self.error = error.localizedDescription }
            }
        }
        .confirmationDialog("Remove local attachment?", isPresented: $confirmRemoval, titleVisibility: .visible) {
            Button("Remove", role: .destructive) {
                do { try FileManager.default.removeItem(at: localPDFs.attachment(item)); attached = false }
                catch { self.error = error.localizedDescription }
            }
        }
        .sheet(isPresented: $editing) { EditItem(item: $item) }
        .sheet(isPresented: $notebook) { ReadingNotes(item: item, canEdit: canEdit) }
        .errorAlert($error)
    }

    private func read() {
        if let attachment = localPDFs.attachedPDF(item) { reading = attachment; return }
        if let linkedPDF { reading = linkedPDF; return }
        if PdfShelf.has(item) { reading = PdfShelf.file(item); return }
        fetching = true
        Task {
            do { reading = try await PdfShelf.fetch(item) } catch { self.error = error.localizedDescription }
            fetching = false
        }
    }
}
