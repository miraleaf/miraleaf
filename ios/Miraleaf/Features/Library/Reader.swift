import PDFKit
import SwiftUI

struct EditItem: View {
    @Binding var item: LibraryItem
    @Environment(Session.self) private var session
    @Environment(\.dismiss) private var dismiss
    @State private var title = ""
    @State private var tags = ""
    @State private var authors = ""
    @State private var fields: [String: String] = [:]
    private let metadata: [(String, LocalizedStringKey)] = [
        ("venue", "Venue"), ("date", "Publication date"), ("volume", "Volume"), ("issue", "Issue"),
        ("pages", "Pages"), ("publisher", "Publisher"), ("abstract", "Abstract")
    ]
    @State private var note = ""
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        NavigationStack {
            Form {
                Section("Title") { TextField("Title", text: $title, axis: .vertical) }
                if item.kind == "paper" {
                    Section("Authors, one per line") { TextField("Authors", text: $authors, axis: .vertical) }
                    Section("Bibliographic details") {
                        ForEach(metadata, id: \.0) { key, label in
                            VStack(alignment: .leading) {
                                Text(label).font(.ui(.caption)).foregroundStyle(Theme.ink2)
                                TextField(label, text: Binding(get: { fields[key] ?? "" }, set: { fields[key] = $0 }), axis: .vertical)
                            }
                        }
                    }
                }
                Section("Tags") { TextField("Separate with commas", text: $tags) }
                Section("Notes") { TextEditor(text: $note).frame(minHeight: 160) }
            }
            .workspaceForm()
            .navigationTitle("Edit").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") {
                        busy = true
                        Task {
                            defer { busy = false }
                            do {
                                let labels = tags.split(whereSeparator: { $0 == "," || $0 == "，" }).map { $0.trimmingCharacters(in: .whitespaces) }
                                var patch: [String: Any] = ["title": title, "tags": labels, "note": note]
                                patch["baseUpdated"] = item.updated
                                if item.kind == "paper" {
                                    patch["authors"] = authors.split(separator: "\n").map { $0.trimmingCharacters(in: .whitespaces) }
                                    fields.forEach { patch[$0.key] = $0.value }
                                }
                                let updated: LibraryItem = try await session.api.send("PATCH", "/api/library/items/\(item.id)", patch)
                                item = updated
                                dismiss()
                            } catch { self.error = error.localizedDescription }
                        }
                    }.disabled(busy || title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
            .onAppear {
                title = item.title
                authors = (item.authors ?? []).joined(separator: "\n")
                fields = ["venue": item.venue ?? "", "date": item.date ?? "", "volume": item.volume ?? "",
                          "issue": item.issue ?? "", "pages": item.pages ?? "", "publisher": item.publisher ?? "",
                          "abstract": item.abstract ?? ""]
                tags = (item.tags ?? []).joined(separator: ", ")
                note = item.note ?? ""
            }
            .disabled(busy).errorAlert($error)
        }
    }
}

struct ReadingMark: Identifiable, Decodable {
    let id: String
    let kind: String?
    let page: Int?
    let author: String?
    let authorName: String?
    let note: String
    let text: String
    let rects: [[Double]]
    let color: String
}

/// Keep PDFKit selection and annotations separate from the PDF on disk. The web reader uses points
/// from the top left of the rotated crop box. PDFKit uses the page's unrotated bottom-left system.
@MainActor @Observable
final class PDFReaderLink {
    weak var view: PDFView?
    var hasSelection = false
    @ObservationIgnored private var drawn: [PDFAnnotation] = []
    @ObservationIgnored private var flash: Task<Void, Never>?
    var page: PDFPage? { view?.currentSelection?.pages.first ?? view?.currentPage }
    var number: Int? {
        guard let document = view?.document, let page else { return nil }
        let index = document.index(for: page)
        return index < document.pageCount ? index + 1 : nil
    }

    private func toScreen(_ page: PDFPage) -> CGAffineTransform {
        let box = page.bounds(for: .cropBox)
        switch (page.rotation % 360 + 360) % 360 {
        case 90: return CGAffineTransform(a: 0, b: 1, c: 1, d: 0, tx: -box.minY, ty: -box.minX)
        case 180: return CGAffineTransform(a: -1, b: 0, c: 0, d: 1, tx: box.maxX, ty: -box.minY)
        case 270: return CGAffineTransform(a: 0, b: -1, c: -1, d: 0, tx: box.maxY, ty: box.maxX)
        default: return CGAffineTransform(a: 1, b: 0, c: 0, d: -1, tx: -box.minX, ty: box.maxY)
        }
    }

    var selection: String { view?.currentSelection?.string ?? "" }

    // 在本机 PDFKit 中定位文字或图注。提示仅属于当前阅读视图，不进入共享标注。
    func reveal(_ citation: PDFCitation) async -> Bool {
        guard let view, let doc = view.document else { return false }
        let pattern = citation.figure.map { "(?im)^[ \\t]*(?:fig(?:ure)?\\.?|图)\\s*" + NSRegularExpression.escapedPattern(for: $0) + "(?!\\d|[.-]\\d)[^\\r\\n]*" }
        let numbers = citation.page.map { [$0] } ?? Array(1..<(doc.pageCount + 1))
        for number in numbers {
            if number.isMultiple(of: 5) { await Task.yield() }
            guard number > 0, number <= doc.pageCount, let page = doc.page(at: number - 1) else { continue }
            let text = (page.string ?? "") as NSString
            var match = NSRange(location: NSNotFound, length: 0)
            if let pattern { match = text.range(of: pattern, options: .regularExpression) }
            if match.location == NSNotFound, let quote = citation.quote, !quote.isEmpty {
                let words = quote.split(whereSeparator: \.isWhitespace).map { NSRegularExpression.escapedPattern(for: String($0)) }
                match = text.range(of: words.joined(separator: "\\s+"), options: [.regularExpression, .caseInsensitive])
            }
            let hit = match.location == NSNotFound ? nil : page.selection(for: match)
            if hit == nil && citation.page == nil { continue }
            flash?.cancel()
            let box = page.bounds(for: .cropBox)
            if let hit { view.go(to: hit.bounds(for: page).insetBy(dx: -12, dy: -48), on: page) }
            else { view.go(to: page) }
            let frames = hit?.selectionsByLine().map { $0.bounds(for: page) } ?? [box.insetBy(dx: 3, dy: 3)]
            let hints = frames.prefix(200).map { rect in
                let mark = PDFAnnotation(bounds: rect, forType: hit == nil ? .square : .highlight, withProperties: nil)
                mark.shouldPrint = false
                mark.color = UIColor.systemOrange.withAlphaComponent(hit == nil ? 0.9 : 0.45)
                page.addAnnotation(mark)
                return mark
            }
            flash = Task {
                defer { for mark in hints { page.removeAnnotation(mark) } }
                for step in 1...8 {
                    try? await Task.sleep(for: .milliseconds(320))
                    guard !Task.isCancelled else { return }
                    if !UIAccessibility.isReduceMotionEnabled && step < 6 {
                        for mark in hints { mark.shouldDisplay = step.isMultiple(of: 2) || step == 5 }
                        view.setNeedsDisplay()
                    }
                }
            }
            return true
        }
        return false
    }

    func rectangles() -> [[Double]] {
        guard let page, let selection = view?.currentSelection, selection.pages.count == 1 else { return [] }
        let transform = toScreen(page)
        return selection.selectionsByLine().prefix(200).compactMap { line in
            let rect = line.bounds(for: page).intersection(page.bounds(for: .cropBox)).applying(transform)
            guard !rect.isEmpty, !rect.isInfinite else { return nil }
            return [rect.minX, rect.minY, rect.width, rect.height]
        }
    }

    func paint(_ marks: [ReadingMark]) {
        for annotation in drawn { annotation.page?.removeAnnotation(annotation) }
        drawn.removeAll()
        guard let doc = view?.document else { return }
        for mark in marks {
            guard let number = mark.page, number > 0, number <= doc.pageCount, let page = doc.page(at: number - 1) else { continue }
            let transform = toScreen(page).inverted()
            for r in mark.rects where r.count == 4 && r.allSatisfy({ $0.isFinite && abs($0) < 1_000_000 }) {
                let rect = CGRect(x: r[0], y: r[1], width: r[2], height: r[3]).applying(transform).intersection(page.bounds(for: .cropBox))
                guard !rect.isEmpty else { continue }
                let annotation = PDFAnnotation(bounds: rect, forType: .highlight, withProperties: nil)
                let color: UIColor = ["blue": .systemBlue, "green": .systemGreen, "pink": .systemPink][mark.color] ?? .systemYellow
                annotation.color = color.withAlphaComponent(0.42)
                page.addAnnotation(annotation)
                drawn.append(annotation)
            }
        }
    }
}

struct ReaderView: View {
    let url: URL
    let item: LibraryItem
    let canEdit: Bool
    @Environment(Session.self) private var session
    @State private var document: PDFDocument?
    @State private var link = PDFReaderLink()
    @State private var chromeHidden = false
    @State private var notebook = false
    @State private var page = 0
    @State private var count = 0
    @State private var failed = false
    @State private var indexing = false
    @State private var referenceMessage: String?

    var body: some View {
        Group {
            if let document {
                PDFKitView(document: document, reader: link, onTap: { withAnimation { chromeHidden.toggle() } }, onPage: { page = $0; count = $1 })
                    .ignoresSafeArea(edges: chromeHidden ? .all : .bottom)
                    .overlay(alignment: .bottom) {
                        if count > 0 && !chromeHidden { PageBadge(page: page, count: count).padding(.bottom, 10) }
                    }
                    .task(id: session.events.library) {
                        if let marks: [ReadingMark] = try? await session.api.get("/api/library/items/\(item.id)/annotations") {
                            link.paint(marks)
                        }
                    }
            } else if failed { ContentUnavailableView("Could not open", systemImage: "doc.richtext") }
            else { ProgressView() }
        }
        .task { document = PDFDocument(url: url); failed = document == nil }
        .navigationTitle(item.title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(.hidden, for: .tabBar)
        .toolbar(chromeHidden ? .hidden : .visible, for: .navigationBar)
        .statusBarHidden(chromeHidden)
        .onChange(of: link.hasSelection) { _, selected in if selected { chromeHidden = false } }
        .toolbar {
            ToolbarItemGroup(placement: .primaryAction) {
                Button("Notes and AI", systemImage: "text.bubble") { notebook = true }
                Menu {
                    ShareLink(item: url)
                    if canEdit {
                        Button("Index PDF references", systemImage: "list.bullet.rectangle") { indexing = true }
                            .disabled(document == nil || indexing)
                    }
                } label: {
                    if indexing { ProgressView() }
                    else { Label("PDF actions", systemImage: "ellipsis") }
                }
            }
        }
        .sheet(isPresented: $notebook) {
            ReadingNotes(item: item, canEdit: canEdit, link: link)
                .presentationDetents([.medium, .large])
        }
        .task(id: indexing) {
            if indexing { await indexReferences() }
        }
        .alert("PDF references", isPresented: Binding(get: { referenceMessage != nil }, set: { if !$0 { referenceMessage = nil } })) {
            Button("OK", role: .cancel) {}
        } message: { Text(referenceMessage ?? "") }
    }

    private func indexReferences() async {
        defer { indexing = false }
        do {
            let pages = try await Task.detached(priority: .userInitiated) { [url] in
                guard let pdf = PDFDocument(url: url), !pdf.isLocked else {
                    throw APIError(status: 0, message: String(localized: "Could not open"))
                }
                // 从论文末尾向前读，优先保留参考文献区域并限制跨入 JavaScriptCore 的文本量。
                var remaining = 2_000_000
                var text: [String] = []
                for page in (0..<pdf.pageCount).reversed() {
                    guard remaining > 0 else { break }
                    let content = autoreleasepool { String((pdf.page(at: page)?.string ?? "").suffix(remaining)) }
                    remaining -= content.utf8.count
                    text.append(content)
                }
                return Array(text.reversed())
            }.value
            try Task.checkCancellation()
            let references = try ResearchCore.call("parseReferences", [pages])
            guard !references.list.isEmpty else {
                referenceMessage = String(localized: "No references could be read from this PDF.")
                return
            }
            let result: JSON = try await session.api.send("PUT", "/api/library/items/\(item.id)/references", ["references": references.payload])
            referenceMessage = String(localized: "Indexed \(result.count.int ?? 0) references for the literature network.")
        } catch { if !Task.isCancelled { referenceMessage = error.localizedDescription } }
    }
}

struct ReadingNotes: View {
    private struct Turn: Decodable, Identifiable {
        let id, question, answer: String
        let page: Int?
        let passage: String?
    }
    let item: LibraryItem
    let canEdit: Bool
    var link: PDFReaderLink?
    @Environment(Session.self) private var session
    @Environment(\.dismiss) private var dismiss
    @State private var marks: [ReadingMark] = []
    @State private var draft = ""
    @State private var turns: [Turn] = []
    @State private var busy = false
    @State private var error: String?
    @State private var removing: ReadingMark?
    private var endpoint: String { "/api/library/items/\(item.id)" }
    private var passage: String { link?.selection ?? "" }
    private var trimmed: String { draft.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        NavigationStack {
            List {
                Section {
                    if !passage.isEmpty { QuoteView(text: passage) }
                    TextField("Note or question", text: $draft, axis: .vertical).lineLimit(2...6)
                        .font(.ui(.body)).lineSpacing(4).padding(.vertical, 6)
                    HStack {
                        if canEdit {
                            Button(trimmed.isEmpty ? "Highlight" : "Save note") { submit(ask: false) }
                                .disabled(passage.isEmpty && trimmed.isEmpty)
                        }
                        Spacer()
                        if busy { ProgressView() }
                        Button("Ask AI", systemImage: "sparkles") { submit(ask: true) }.disabled(trimmed.isEmpty)
                    }
                    .buttonStyle(.borderless).disabled(busy)
                } footer: {
                    Text("Notes are shared with this collection. AI receives the selected text or the current page. Chats are saved privately for this article.")
                }
                ForEach(turns.reversed()) { turn in
                    VStack(alignment: .leading, spacing: 8) {
                        if let text = turn.passage, !text.isEmpty { QuoteView(text: text) }
                        Text(turn.question).font(.ui(.callout, .semibold))
                        Label("AI", systemImage: "sparkles").foregroundStyle(Theme.violet).font(.ui(.footnote, .semibold))
                        AIReply(turn.answer, onPDF: link == nil ? nil : { ref in
                            var target = ref
                            if ref.page == turn.page && ref.quote == nil && ref.figure == nil { target.quote = turn.passage }
                            follow(target)
                        })
                    }.padding(.vertical, 6)
                }
                ForEach(marks) { mark in
                    VStack(alignment: .leading, spacing: 6) {
                        HStack {
                            Text(mark.authorName ?? "").font(.ui(.footnote, .semibold)).foregroundStyle(Theme.ink2)
                            Spacer()
                            if let number = mark.page, let link, let doc = link.view?.document, number > 0, number <= doc.pageCount {
                                Button("p. \(number)") {
                                    if let page = doc.page(at: number - 1) { link.view?.go(to: page); dismiss() }
                                }
                            }
                        }
                        if !mark.text.isEmpty { QuoteView(text: mark.text) }
                        if !mark.note.isEmpty {
                            if mark.kind == "ai" { AIReply(mark.note, onPDF: link == nil ? nil : follow) }
                            else { Text(mark.note).textSelection(.enabled) }
                        }
                    }
                    .swipeActions(allowsFullSwipe: false) {
                        if canEdit, mark.author == session.user?.id {
                            Button("Delete", role: .destructive) { removing = mark }
                        }
                    }
                }
            }
            .workspaceList()
            .navigationTitle("Notes and AI").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Done") { dismiss() } } }
            .task(id: session.events.library) { await load() }
            .task(id: session.events.libraryChat) { await history() }
            .refreshable { await load(); await history() }
            .confirmationDialog("Delete this note?", isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }), titleVisibility: .visible, presenting: removing) { mark in
                Button("Delete", role: .destructive) {
                    Task {
                        do {
                            try await session.api.raw("DELETE", "/api/library/annotations/\(mark.id)")
                            await load()
                        } catch { self.error = error.localizedDescription }
                    }
                }
            }
            .errorAlert($error)
        }
    }

    private func follow(_ ref: PDFCitation) {
        Task {
            if await link?.reveal(ref) == true { dismiss() }
            else { error = String(localized: "Could not locate this citation in the PDF.") }
        }
    }

    private func history() async {
        do {
            let latest: [Turn] = try await session.api.get(endpoint + "/chat")
            if !Task.isCancelled { turns = latest }
        } catch { if !Task.isCancelled { self.error = error.localizedDescription } }
    }

    private func load() async {
        do {
            let latest: [ReadingMark] = try await session.api.get(endpoint + "/annotations")
            if !Task.isCancelled { marks = latest; link?.paint(latest) }
        } catch { if !Task.isCancelled { self.error = error.localizedDescription } }
    }

    private func submit(ask: Bool) {
        busy = true
        var body: [String: Any] = [:]
        if let page = link?.number { body["page"] = page }
        if ask {
            body["question"] = trimmed
            body["passage"] = passage
            if passage.isEmpty { body["context"] = link?.page?.string ?? "" }
        } else {
            body["kind"] = trimmed.isEmpty ? "highlight" : "note"
            body["text"] = passage
            body["note"] = trimmed
            body["rects"] = link?.rectangles() ?? []
        }
        Task {
            defer { busy = false }
            do {
                if ask {
                    let _: JSON = try await session.api.send("POST", endpoint + "/ask", body)
                    draft = ""
                    await history()
                } else {
                    try await session.api.raw("POST", endpoint + "/annotations", json: body)
                    draft = ""
                    link?.view?.clearSelection()
                    await load()
                }
            } catch { self.error = error.localizedDescription }
        }
    }
}
