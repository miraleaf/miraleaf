import SwiftUI
struct LibraryActions: View {
    let collection: String
    let items: [LibraryItem]
    let collections: [LibraryCollection]
    let whole: Bool
    @Environment(Session.self) private var session
    @Environment(\.dismiss) private var dismiss
    @State private var selected: Set<String> = []
    @State private var term = ""
    @State private var projects: [ProjectSummary] = []
    @State private var destination: LibraryCollection?
    @State private var project: ProjectSummary?
    @State private var lookup = false
    @State private var result = ""
    @State private var busy = false
    @State private var exported: URL?
    @State private var error: String?
    @State private var folder = URL.temporaryDirectory.appending(path: UUID().uuidString, directoryHint: .isDirectory)

    private var rows: [LibraryItem] {
        items.filter { term.isEmpty || ($0.title + " " + $0.byline).localizedCaseInsensitiveContains(term) }
    }

    var body: some View {
        NavigationStack {
            List {
                Section {
                    if whole {
                        Button("Export collection as BibTeX", systemImage: "text.book.closed") { export(jsonld: false, all: true) }
                        Button("Export collection as JSON-LD", systemImage: "curlybraces") { export(jsonld: true, all: true) }
                    }
                    if let exported { ShareLink(item: exported) { Label("Save or share", systemImage: "square.and.arrow.up") } }
                    if busy { ProgressView() }
                    if !result.isEmpty { Text(result).textSelection(.enabled) }
                }
                if !selected.isEmpty {
                    Section {
                        Button("Export selection as BibTeX", systemImage: "square.and.arrow.up") { export(jsonld: false, all: false) }
                        Menu("Copy to collection") {
                            ForEach(collections.filter { $0.id != collection && $0.role != "viewer" }) { c in
                                Button(c.personal ? String(localized: "My library") : c.name) { destination = c }
                            }
                        }.disabled(!collections.contains { $0.id != collection && $0.role != "viewer" })
                        Menu("Add to project bibliography") {
                            ForEach(projects) { p in Button(p.name) { project = p } }
                        }.disabled(projects.isEmpty || items.contains { selected.contains($0.id) && $0.kind == "concept" })
                        Toggle("Look up published versions", isOn: $lookup)
                    } header: { HStack { Text("Selected"); Text(String(selected.count)) } }
                }
                if whole {
                    Section {
                        HStack {
                            Button("Select visible") { selected.formUnion(rows.map(\.id)) }
                            Spacer()
                            Button("Clear") { selected.removeAll() }
                        }.buttonStyle(.borderless)
                        ForEach(rows) { item in
                            Button {
                                if !selected.insert(item.id).inserted { selected.remove(item.id) }
                            } label: {
                                HStack {
                                    Image(systemName: selected.contains(item.id) ? "checkmark.circle.fill" : "circle")
                                    Text(item.title).font(.ui(.callout, .medium)).lineLimit(3).foregroundStyle(Theme.ink)
                                }
                            }
                        }
                    }
                }
            }
            .workspaceList()
            .disabled(busy).interactiveDismissDisabled(busy)
            .navigationTitle("Export and copy").navigationBarTitleDisplayMode(.inline)
            .toolbar { Button("Done") { dismiss() }.disabled(busy) }
            .modifier(SelectionSearch(visible: whole, term: $term))
            .task {
                if !whole { selected = Set(items.map(\.id)) }
                do {
                    let list: [ProjectSummary] = try await session.api.get("/api/projects")
                    projects = list.filter { $0.role == "owner" || $0.role == "editor" }
                } catch { self.error = error.localizedDescription }
            }
            .onDisappear { try? FileManager.default.removeItem(at: folder) }
            .confirmationDialog("Share these entries with the destination collection?", isPresented: Binding(get: { destination != nil },
                set: { if !$0 { destination = nil } }), titleVisibility: .visible, presenting: destination) { target in
                Button("Copy") { copy(to: target.id) }
            } message: { target in Text(target.personal ? String(localized: "My library") : target.name) }
            .confirmationDialog("Write references to the shared project?", isPresented: Binding(get: { project != nil },
                set: { if !$0 { project = nil } }), titleVisibility: .visible, presenting: project) { target in
                Button("Add") { cite(in: target.id) }
            } message: { target in Text(target.name) }
            .errorAlert($error)
        }
    }

    private func perform(_ operation: @escaping () async throws -> Void) {
        busy = true
        result = ""
        exported = nil
        Task {
            defer { busy = false }
            do { try await operation() } catch { self.error = error.localizedDescription }
        }
    }

    private func export(jsonld: Bool, all: Bool) {
        let selection = all ? [] : items.filter { selected.contains($0.id) }.map(\.id)
        guard selection.count <= 200 else { error = String(localized: "Select up to 200 entries or export the full collection."); return }
        perform {
            let bytes = try await session.api.libraryExport(collection, jsonld: jsonld, ids: selection)
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            let file = folder.appending(path: jsonld ? "library.jsonld" : "library.bib")
            try bytes.write(to: file, options: [.atomic, .completeFileProtection])
            exported = file
        }
    }

    private func copy(to target: String) {
        let ids = selected
        perform {
            var added = 0
            var existing = 0
            for id in ids {
                let response = try await session.api.copyItem(id, into: target)
                if response.created == true { added += 1 } else { existing += 1 }
                result = String(localized: "Added") + " \(added) · " + String(localized: "Already in collection") + " \(existing)"
                if whole { selected.remove(id) }
            }
        }
    }

    private func cite(in target: String) {
        let ids = items.filter { selected.contains($0.id) }.map(\.id)
        perform {
            var keys: [String] = []
            for index in stride(from: 0, to: ids.count, by: 100) {
                let batch = Array(ids.dropFirst(index).prefix(100))
                let data: JSON = try await session.api.send("POST", "/api/projects/\(target)/bibliography/import",
                                                           ["itemIds": batch, "lookup": lookup] as [String: Any])
                keys += data.results.list.map(\.key.text).filter { !$0.isEmpty }
                result = "\\cite{" + keys.joined(separator: ",") + "}"
            }
        }
    }
}

private struct SelectionSearch: ViewModifier {
    let visible: Bool
    @Binding var term: String
    @ViewBuilder func body(content: Content) -> some View {
        if visible { content.searchable(text: $term) }
        else { content }
    }
}

struct PublishedRecord: View {
    @Binding var item: LibraryItem
    let canEdit: Bool
    @Environment(Session.self) private var session
    @Environment(\.dismiss) private var dismiss
    @State private var report: JSON?
    @State private var error: String?
    @State private var busy = false

    var body: some View {
        NavigationStack {
            List {
                if busy { ProgressView() }
                if let report {
                    if !report.found.bool { Text("No published record found") }
                    else {
                        LabeledContent("Source", value: report.source.text)
                        ForEach(report.changes.list, id: \.field) { change in
                            VStack(alignment: .leading, spacing: 6) {
                                Text(change.field.text).font(.ui(.caption))
                                Text(change.from.displayValue).foregroundStyle(Theme.ink3)
                                Text(change.to.displayValue).textSelection(.enabled)
                            }
                        }
                        if report.changes.list.isEmpty { Text("Already up to date") }
                        else if report.duplicate.bool { Text("Another entry already has this record.") }
                        else if canEdit { Button("Apply published metadata") { check(apply: true) } }
                    }
                    Button("Check again", systemImage: "arrow.clockwise") { check(apply: false, force: true) }
                }
            }
            .workspaceList()
            .navigationTitle("Published version").navigationBarTitleDisplayMode(.inline)
            .toolbar { Button("Done") { dismiss() } }
            .disabled(busy).interactiveDismissDisabled(busy)
            .onAppear { if report == nil { check(apply: false) } }
            .errorAlert($error)
        }
    }

    private func check(apply: Bool, force: Bool = false) {
        busy = true
        Task {
            defer { busy = false }
            do {
                let response: JSON = try await session.api.send("POST", "/api/library/items/\(item.id)/published",
                                                                 ["apply": apply, "force": force])
                report = response
                if response.applied.bool {
                    item = try await session.api.get("/api/library/items/\(item.id)")
                    dismiss()
                }
            } catch { self.error = error.localizedDescription }
        }
    }
}
