import PDFKit
import SwiftUI

/// PDFKit's view, for the project's shared PDF and for papers of the library. A phone's screen is small and a
/// page holds much: pinch zooms (up to eight times the fitted page), a double tap zooms in on that spot and back
/// out, a single tap asks for the bars to step aside (`onTap`).
struct PDFKitView: UIViewRepresentable {
    let document: PDFDocument
    var reader: PDFReaderLink?
    var onTap: () -> Void = {}
    var onPage: (Int, Int) -> Void = { _, _ in }

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeUIView(context: Context) -> PDFView {
        let view = PDFView()
        reader?.view = view
        view.displayMode = .singlePageContinuous
        view.displayDirection = .vertical
        view.pageBreakMargins = UIEdgeInsets(top: 3, left: 0, bottom: 3, right: 0)
        view.backgroundColor = UIColor(Theme.canvas)
        view.autoScales = true
        let twice = UITapGestureRecognizer(target: context.coordinator, action: #selector(Coordinator.doubleTap(_:)))
        twice.numberOfTapsRequired = 2
        twice.delegate = context.coordinator
        let once = UITapGestureRecognizer(target: context.coordinator, action: #selector(Coordinator.singleTap(_:)))
        once.require(toFail: twice)
        once.delegate = context.coordinator
        view.addGestureRecognizer(twice)
        view.addGestureRecognizer(once)
        NotificationCenter.default.addObserver(context.coordinator, selector: #selector(Coordinator.selectionChanged(_:)), name: .PDFViewSelectionChanged, object: view)
        NotificationCenter.default.addObserver(context.coordinator, selector: #selector(Coordinator.pageChanged(_:)), name: .PDFViewPageChanged, object: view)
        return view
    }

    func updateUIView(_ view: PDFView, context: Context) {
        context.coordinator.parent = self
        guard view.document !== document else { return }
        view.document = document
        DispatchQueue.main.async {
            let fit = view.scaleFactorForSizeToFit
            guard fit > 0 else { return }
            view.minScaleFactor = fit
            view.maxScaleFactor = max(fit * 8, 5)
            view.scaleFactor = fit
            context.coordinator.report(view)
        }
    }

    final class Coordinator: NSObject, UIGestureRecognizerDelegate {
        var parent: PDFKitView
        init(_ parent: PDFKitView) { self.parent = parent }

        func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool { true }

        @objc func singleTap(_ tap: UITapGestureRecognizer) {
            if parent.reader?.hasSelection != true { parent.onTap() }
        }

        @objc func selectionChanged(_ note: Notification) {
            guard let view = note.object as? PDFView, let reader = parent.reader else { return }
            DispatchQueue.main.async { reader.hasSelection = view.currentSelection?.string?.isEmpty == false }
        }

        @objc func doubleTap(_ tap: UITapGestureRecognizer) {
            guard let view = tap.view as? PDFView, let scroll = view.subviews.compactMap({ $0 as? UIScrollView }).first else { return }
            if scroll.zoomScale > scroll.minimumZoomScale * 1.2 { scroll.setZoomScale(scroll.minimumZoomScale, animated: true); return }
            guard let inner = scroll.delegate?.viewForZooming?(in: scroll) else { view.scaleFactor = min(view.maxScaleFactor, view.scaleFactor * 2.5); return }
            let target = min(scroll.maximumZoomScale, scroll.zoomScale * 2.6)
            let point = tap.location(in: inner)
            let size = CGSize(width: scroll.bounds.width / target, height: scroll.bounds.height / target)
            scroll.zoom(to: CGRect(x: point.x - size.width / 2, y: point.y - size.height / 2, width: size.width, height: size.height), animated: true)
        }

        @objc func pageChanged(_ note: Notification) { if let view = note.object as? PDFView { DispatchQueue.main.async { self.report(view) } } }

        func report(_ view: PDFView) {
            guard let document = view.document, let page = view.currentPage else { return }
            parent.onPage(document.index(for: page) + 1, document.pageCount)
        }
    }
}

/// "3 / 12", shown for a moment when the page changes.
struct PageBadge: View {
    let page: Int
    let count: Int

    var body: some View {
        Text("\(page) / \(count)")
            .font(.ui(.caption, .semibold)).monospacedDigit().foregroundStyle(Theme.ink)
            .padding(.horizontal, 10).padding(.vertical, 5)
            .background(.regularMaterial, in: Capsule())
    }
}

/// The PDF the desktop app of whoever compiled last shared with the project. The phone does not compile.
struct SharedPdfView: View {
    let store: PaperStore
    @Binding var chromeHidden: Bool
    let openBuild: () -> Void
    @State private var document: PDFDocument?
    @State private var loadedHash: String?
    @State private var missing = false
    @State private var page = 0
    @State private var count = 0

    var body: some View {
        Group {
            if let document {
                PDFKitView(document: document, onTap: { withAnimation(.snappy(duration: 0.22)) { chromeHidden.toggle() } }, onPage: { page = $0; count = $1 })
                    .ignoresSafeArea(edges: chromeHidden ? .all : .bottom)
                    .overlay(alignment: .top) {
                        if store.detail?.pdf?.stale == true, !chromeHidden { Chip(text: String(localized: "Older than the text"), tint: Theme.amber).padding(.top, 8) }
                    }
                    .overlay(alignment: .bottom) { if count > 0 { PageBadge(page: page, count: count).padding(.bottom, 10) } }
            } else if missing {
                WorkspaceEmpty(title: "No PDF yet", detail: String(localized: "The PDF will appear here after a desktop build shares it."), icon: "doc.richtext") {
                    if store.canEdit {
                        Button("Desktop build", action: openBuild).buttonStyle(.clientPrimary)
                    }
                }
            } else {
                ProgressView()
            }
        }
        .task(id: store.detail?.pdf?.hash ?? (store.loaded ? "missing" : nil)) { await load() }
    }

    private func load() async {
        guard let pdf = store.detail?.pdf else { missing = store.detail != nil; document = nil; loadedHash = nil; return }
        guard pdf.hash != loadedHash else { return }
        do {
            let data = try await store.api.data("/api/projects/\(store.projectId)/pdf")
            document = PDFDocument(data: data)
            loadedHash = pdf.hash
            missing = document == nil
        } catch {
            missing = true
        }
    }
}

/// The project's files, as in the client's Source mode: a text file opens in an editor, a picture is shown.
struct FileListView: View {
    let store: PaperStore
    @State private var action: FileAction?
    @State private var removing: ProjectFile?
    @State private var picking = false
    @State private var search = ""
    @State private var error: String?

    var body: some View {
        List {
            if store.canEdit {
                HStack {
                    Button("New file", systemImage: "doc.badge.plus") { action = .new }
                    Spacer()
                    Button("Import", systemImage: "square.and.arrow.down") { picking = true }
                }
                .buttonStyle(.borderless).listRowBackground(Theme.card)
            }
            ForEach((store.detail?.files ?? []).filter { search.isEmpty || $0.path.localizedCaseInsensitiveContains(search) }) { file in
                NavigationLink {
                    FileView(store: store, file: file)
                } label: {
                    HStack(spacing: 10) {
                        let main = file.path == store.detail?.main
                        SymbolTile(icon: icon(file), color: main ? .accentColor : Theme.blue, size: 36)
                        VStack(alignment: .leading, spacing: 4) {
                            Text(file.path).font(.system(.subheadline, design: .monospaced, weight: main ? .semibold : .regular))
                                .foregroundStyle(Theme.ink).lineLimit(2).truncationMode(.middle)
                            if let size = file.size {
                                Text(ByteCountFormatter.string(fromByteCount: Int64(size), countStyle: .file))
                                    .font(.ui(.caption)).foregroundStyle(Theme.ink3)
                            }
                        }
                        Spacer(minLength: 0)
                        if main { Chip(text: String(localized: "Main file"), tint: .accentColor) }
                    }
                }
                .listRowBackground(Theme.card)
                .swipeActions(allowsFullSwipe: false) { actions(file) }
                .contextMenu { actions(file) }
            }
        }
        .listStyle(.insetGrouped)
        .workspaceList()
        .searchable(text: $search)
        .refreshable { await store.reload() }
        .fileImporter(isPresented: $picking, allowedContentTypes: [.data]) { result in
            do { action = .upload(try result.get()) } catch { self.error = error.localizedDescription }
        }
        .sheet(item: $action) { action in FileActionSheet(store: store, action: action) }
        .confirmationDialog("Delete this file?", isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }), titleVisibility: .visible, presenting: removing) { file in
            Button("Delete", role: .destructive) { change("DELETE", suffix: "/files/\(file.id)") }
        } message: { file in Text(file.path) }
        .errorAlert($error)
    }

    @ViewBuilder private func actions(_ file: ProjectFile) -> some View {
        if store.canEdit {
            if file.path != store.detail?.main {
                Button("Delete", systemImage: "trash", role: .destructive) { removing = file }
                if file.path.hasSuffix(".tex") {
                    Button("Set main file", systemImage: "star") { change("PATCH", suffix: "", json: ["main": file.path]) }
                }
            }
            Button("Rename", systemImage: "pencil") { action = .rename(file) }
        }
    }

    private func change(_ method: String, suffix: String, json: [String: String]? = nil) {
        Task {
            do {
                try await store.api.raw(method, "/api/projects/\(store.projectId)" + suffix, json: json)
                await store.reload()
            } catch { self.error = error.localizedDescription }
        }
    }

    private func icon(_ file: ProjectFile) -> String {
        if file.path.hasSuffix(".bib") { return "books.vertical" }
        if file.isText { return "doc.plaintext" }
        if file.type.hasPrefix("image/") { return "photo" }
        if file.type == "application/pdf" { return "doc.richtext" }
        return "doc"
    }
}

/// One file: its source as a live document (what is typed here goes out as it is typed, what others type comes in),
/// or the picture it is, to zoom.
struct FileView: View {
    let store: PaperStore
    let file: ProjectFile
    @State private var tools = WritingTools()
    @State private var fetched: String?
    @State private var loadError: String?
    @AppStorage("source.size") private var size = 13.0

    private var live: Bool { store.collab.live.contains(file.id) }
    private var online: Bool { store.collab.online.contains(file.id) }
    private var peers: [Peer] { store.collab.peers[file.id] ?? [] }

    var body: some View {
        Group {
            if file.isText {
                if let text = store.texts[file.path] ?? fetched {
                    LiveTextView(text: text, tools: tools, editable: store.canEdit && live, fontSize: size, peers: peers,
                                 onEdit: { start, remove, insert, whole in
                                     store.collab.edit(file.id, start: start, remove: remove, insert: insert)
                                     store.typed(file, whole)
                                 },
                                 onSelect: { anchor, head in store.collab.cursor(file.id, anchor: anchor, head: head) },
                                 onCompose: { store.collab.hold(file.id, $0) })
                        // Pinch changes the size of the source's type.
                        .simultaneousGesture(MagnifyGesture().onEnded { value in size = min(max((size * value.magnification).rounded(), 9), 26) })
                } else if let loadError {
                    ContentUnavailableView("Could not open", systemImage: "doc", description: Text(loadError))
                } else {
                    ProgressView()
                }
            } else if file.type == "application/pdf" {
                ProjectPDF(store: store, file: file)
            } else {
                Zoomable { ProjectImage(api: store.api, projectId: store.projectId, file: file, natural: true).padding(8) }.ignoresSafeArea(edges: .bottom)
            }
        }
        .background(Theme.paper.ignoresSafeArea())
        .insertTools(tools, store: store)
        .toolbar(.hidden, for: .tabBar)
        .navigationTitle(file.path)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if file.isText {
                ToolbarItem(placement: .topBarTrailing) {
                    // In step with the server (green), or still reaching it; and who else is in the file.
                    HStack(spacing: 5) {
                        ForEach(peers.prefix(3)) { peer in
                            Text(String(peer.name.prefix(1)).uppercased()).font(.system(size: 10, weight: .bold)).foregroundStyle(.white)
                                .frame(width: 18, height: 18).background(Color(uiColor: UIColor(hex: peer.color) ?? .systemIndigo), in: Circle())
                        }
                        Circle().fill(online ? Theme.green : Theme.amber).frame(width: 8, height: 8)
                    }
                }
            }
        }
        .task {
            guard file.isText else { return }
            store.openSourceID = file.id
            store.collab.ensure(file.id)
            if store.texts[file.path] == nil {
                do { fetched = try await store.api.text("/api/projects/\(store.projectId)/files/\(file.id)/raw") }
                catch { loadError = error.localizedDescription }
            }
        }
        .onDisappear { store.openSourceID = nil; store.collab.cursor(file.id, anchor: nil, head: nil) }
    }
}

/// A figure of the project: a bitmap as it is, a PDF as its first page. `natural`: at its own size, for zooming.
struct ProjectImage: View {
    let api: API
    let projectId: String
    let file: ProjectFile
    var natural = false
    @State private var image: UIImage?
    @State private var failed = false
    private static let cache = NSCache<NSString, UIImage>()

    var body: some View {
        Group {
            if let image {
                if natural {
                    Image(uiImage: image).resizable().frame(width: image.size.width, height: image.size.height).background(.white)
                } else {
                    Image(uiImage: image).resizable().scaledToFit().frame(maxWidth: min(image.size.width, 680))
                        .background(.white).clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
                }
            } else if failed {
                Label(file.path, systemImage: "photo").font(.ui(.footnote)).foregroundStyle(Theme.ink3).frame(minWidth: 200, minHeight: 80)
            } else {
                ProgressView().frame(minWidth: 200, minHeight: 120)
            }
        }
        .task(id: file.hash) {
            let key = (file.hash ?? file.id) as NSString
            if let hit = Self.cache.object(forKey: key) { image = hit; return }
            guard let data = try? await api.data("/api/projects/\(projectId)/files/\(file.id)/raw") else { failed = true; return }
            var made = UIImage(data: data)
            if made == nil, let page = PDFDocument(data: data)?.page(at: 0) {
                let box = page.bounds(for: .cropBox)
                let scale = min(3, 1400 / max(box.width, 1))
                made = page.thumbnail(of: CGSize(width: box.width * scale, height: box.height * scale), for: .cropBox)
            }
            if let made { Self.cache.setObject(made, forKey: key); image = made } else { failed = true }
        }
    }
}
