import SwiftUI

/// Only sync after showing the effect on library.bib. A private collection can contain
/// papers that were never cited, so mounting it is a different action from citing one paper.
struct ProjectResearch: View {
    let store: PaperStore
    @Environment(\.dismiss) private var dismiss
    @State private var report: JSON?
    @State private var collections: [LibraryCollection] = []
    @State private var mounted: [JSON] = []
    @State private var pending: Operation?
    @State private var busy = false
    @State private var query = ""
    @State private var error: String?
    private var root: String { "/api/projects/\(store.projectId)" }
    private var audit: String { root + "/bibliography/audit" }

    enum Operation {
        case mount(String, String), unmount(String, String), sync, fix(JSON), verify(JSON)
        var detail: String {
            switch self {
            case .mount(_, let name), .unmount(_, let name):
                name + "\n" + String(localized: "This replaces library.bib with all entries in the linked collections. Every project member can read it.")
            case .sync: String(localized: "This replaces library.bib with all entries in the linked collections. Every project member can read it.")
            case .fix(let row): row.fix.text
            case .verify(let row): row.key.text + " · " + row.title.text
            }
        }
    }

    var body: some View {
        NavigationStack {
            List {
                Section("Linked collections") {
                    ForEach(mounted, id: \.id) { row in
                        LabeledContent(row.name.text) {
                            Chip(text: row.items.text, tint: Theme.teal)
                            if store.canEdit {
                                Button("Unlink") { pending = .unmount(row.id.text, row.name.text) }
                            }
                        }
                    }
                    if store.canEdit {
                        Menu("Link a collection") {
                            ForEach(collections.filter { c in !mounted.contains { $0.id.text == c.id } }) { c in
                                let name = c.personal ? String(localized: "My library") : c.name
                                Button(name) { pending = .mount(c.id, name) }
                            }
                        }
                        if !mounted.isEmpty { Button("Update library.bib", systemImage: "arrow.triangle.2.circlepath") { pending = .sync } }
                    }
                }
                if let report {
                    Section("Reference audit") {
                        if report.running.bool { ProgressView("Checking references") }
                        else if store.canEdit {
                            Button("Check against public records", systemImage: "checkmark.seal") {
                                perform { self.report = try await store.api.send("POST", audit, ["again": true]) }
                            }
                        }
                        if let more = report.more.int, more > 0 { LabeledContent("Not checked", value: "\(more)") }
                        ForEach(report.entries.list.filter { query.isEmpty || ($0.title.text + " " + $0.key.text).localizedCaseInsensitiveContains(query) }, id: \.self) { row in
                            DisclosureGroup {
                                VStack(alignment: .leading, spacing: 8) {
                                    Text(row.file.text + " · " + row.line.text)
                                    if !row.reason.text.isEmpty { Text(row.reason.text) }
                                    if row.confirmed.exists { Text(row.confirmed.by.text + " " + row.confirmed.note.text) }
                                    if row.fix.exists {
                                        Text(row.fix.text).font(.system(.caption, design: .monospaced)).textSelection(.enabled)
                                        if store.canEdit { Button("Replace entry", role: .destructive) { pending = .fix(row) } }
                                    }
                                    if store.canEdit {
                                        Button(row.confirmed.exists ? "Withdraw confirmation" : "I verified this entry") { pending = .verify(row) }
                                    }
                                }.buttonStyle(.borderless).frame(maxWidth: .infinity, alignment: .leading)
                            } label: {
                                VStack(alignment: .leading, spacing: 4) {
                                    Text(row.title.text).font(.ui(.callout, .semibold)).lineLimit(3)
                                    HStack {
                                        Text(row.key.text).lineLimit(1)
                                        Spacer()
                                        Text(LocalizedStringKey(row.status.text))
                                    }.font(.ui(.caption)).foregroundStyle(Theme.ink2)
                                }
                            }
                        }
                    }
                } else if error == nil { ProgressView() }
            }
            .workspaceList()
            .navigationTitle("Project references").navigationBarTitleDisplayMode(.inline)
            .searchable(text: $query)
            .toolbar { Button("Done") { dismiss() } }
            .disabled(busy).interactiveDismissDisabled(busy)
            .task { await load() }
            .refreshable { await load() }
            .task(id: report?.running.bool) {
                while report?.running.bool == true && !Task.isCancelled {
                    do {
                        try await Task.sleep(for: .seconds(3))
                        if !busy { report = try await store.api.get(audit) }
                    } catch { if !Task.isCancelled { self.error = error.localizedDescription }; return }
                }
            }
            .confirmationDialog("Confirm project change", isPresented: Binding(get: { pending != nil }, set: { if !$0 { pending = nil } }),
                                titleVisibility: .visible, presenting: pending) { operation in
                Button("Confirm") { apply(operation) }
            } message: { op in Text(op.detail) }
            .errorAlert($error)
        }
    }

    private func load() async {
        do {
            report = try await store.api.get(audit)
            mounted = try await store.api.get(root + "/library")
            let home: LibraryHome = try await store.api.get("/api/library")
            collections = home.collections
        } catch { if !Task.isCancelled { self.error = error.localizedDescription } }
    }

    private func perform(_ action: @escaping () async throws -> Void) {
        busy = true
        Task {
            defer { busy = false }
            do { try await action() } catch { self.error = error.localizedDescription }
        }
    }

    private func apply(_ operation: Operation) {
        perform {
            switch operation {
            case .mount(let id, _): try await store.api.raw("POST", root + "/library", json: ["collectionId": id])
            case .unmount(let id, _): try await store.api.raw("DELETE", root + "/library/" + id)
            case .sync: try await store.api.raw("POST", root + "/library/sync")
            case .fix(let row): try await store.api.raw("POST", audit + "/fix", json: ["key": row.key.text])
            case .verify(let row):
                try await store.api.raw("POST", audit + "/confirm", json: ["key": row.key.text, "confirmed": !row.confirmed.exists] as [String: Any])
            }
            await store.reload()
            await load()
        }
    }
}
