import SwiftUI

/// 绑定只开放检索和阅读，只有作者选择的单篇会写入论文。
struct ProjectResearch: View {
    let store: PaperStore
    @Environment(\.dismiss) private var dismiss
    @State private var report: JSON?
    @State private var collections: [LibraryCollection] = []
    @State private var mounted: [JSON] = []
    @State private var context: JSON = .null
    @State private var selected: LibraryCollection?
    @State private var pending: Operation?
    @State private var busy = false
    @State private var query = ""
    @State private var error: String?
    private var root: String { "/api/projects/\(store.projectId)" }
    private var audit: String { root + "/bibliography/audit" }

    enum Operation {
        case unmount(String, String), fix(JSON), verify(JSON)
        var detail: String {
            switch self {
            case .unmount(_, let name):
                name + "\n" + String(localized: "Existing references will stay in the project.")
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
                        let library = row.personal.bool ? String(localized: "My library") + " (\(row.addedByName.text))" : row.name.text
                        let name = [library, row.folder.name.text].filter { !$0.isEmpty }.joined(separator: " / ")
                        LabeledContent(name) {
                            Chip(text: row.items.text, tint: Theme.teal)
                            if store.canEdit {
                                if let mine = collections.first(where: { $0.role == "owner" && $0.id == row.id.text }) {
                                    Button("Edit scope") { selected = mine }
                                }
                                Button("Unlink") { pending = .unmount(row.id.text, name) }
                            }
                        }.buttonStyle(.borderless)
                    }
                    if store.canEdit {
                        Menu("Link a collection") {
                            ForEach(collections.filter { c in c.role == "owner" && !mounted.contains { $0.id.text == c.id } }) { c in
                                let name = c.personal ? String(localized: "My library") : c.name
                                Button(name) { selected = c }
                            }
                        }
                        if !context.collections.list.isEmpty {
                            Toggle("Show project sources", isOn: Binding(get: { !context.hidden.bool }, set: { visible in
                                perform {
                                    try await store.api.raw("PUT", root + "/library/visibility", json: ["hidden": !visible])
                                    await load()
                                }
                            }))
                        }
                    }
                }
                if store.canEdit && !context.hidden.bool && !context.collections.list.isEmpty {
                    Section("Project sources") {
                        ForEach(context.collections.list, id: \.id) { row in
                            let name = [row.personal.bool ? String(localized: "My library") : row.name.text, row.folder.name.text, row.addedByName.text].filter { !$0.isEmpty }.joined(separator: " / ")
                            NavigationLink(name) { ProjectSources(store: store, source: row.id.text, name: name) }
                        }
                        ForEach(context.feeds.list, id: \.self) { feed in
                            NavigationLink { ProjectSources(store: store, source: feed.id.text, name: feed.name.text) } label: {
                                Label(feed.name.text, systemImage: "dot.radiowaves.left.and.right")
                            }
                        }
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
            .sheet(item: $selected) { collection in
                ProjectScope(store: store, collection: collection,
                             linked: mounted.first { $0.id.text == collection.id } ?? .null,
                             feeds: context.feeds.list.filter { $0.collectionId.text == collection.id }) {
                    await load()
                }
            }
            .task(id: store.ticks["project-library"]) { await load() }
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
            if store.canEdit { context = try await store.api.get(root + "/library/context") }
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
            case .unmount(let id, _): try await store.api.raw("DELETE", root + "/library/" + id)
            case .fix(let row): try await store.api.raw("POST", audit + "/fix", json: ["key": row.key.text])
            case .verify(let row):
                try await store.api.raw("POST", audit + "/confirm", json: ["key": row.key.text, "confirmed": !row.confirmed.exists] as [String: Any])
            }
            await store.reload()
            await load()
        }
    }
}

private struct ProjectScope: View {
    let store: PaperStore
    let collection: LibraryCollection
    let linked: JSON
    let feeds: [JSON]
    let saved: () async -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var options: JSON = .null
    @State private var folder: JSON = .null
    @State private var included = Set<String>()
    @State private var busy = false
    @State private var error: String?
    @State private var retry = 0

    private func folderName(_ item: JSON) -> String {
        var parts = [item.name.text]
        var parent = item.parent.text
        while !parent.isEmpty, parts.count < 12,
              let ancestor = options.folders.list.first(where: { $0.kind.text == "tree" && $0.key.text == parent }) {
            parts.insert(ancestor.name.text, at: 0)
            parent = ancestor.parent.text
        }
        return parts.joined(separator: " / ")
    }

    var body: some View {
        NavigationStack {
            Form {
                if options.exists {
                    Section {
                        Picker("Sharing scope", selection: $folder) {
                            Text("Entire collection").tag(JSON.null)
                            ForEach(options.folders.list, id: \.self) { row in
                                Text(folderName(row)).tag(row)
                            }
                            if folder.exists && !options.folders.list.contains(folder) {
                                Text(folderName(folder)).tag(folder)
                            }
                        }
                    } footer: {
                        Text("Editors can see titles, abstracts, source links and updates. Subfolders, notes and local PDFs stay private. Only chosen references are imported.")
                    }
                    if !options.feeds.list.isEmpty {
                        Section("Subscriptions") {
                            ForEach(options.feeds.list, id: \.id) { feed in
                                Toggle(feed.name.text, isOn: Binding(get: { included.contains(feed.id.text) }, set: { on in
                                    if on { included.insert(feed.id.text) } else { included.remove(feed.id.text) }
                                }))
                            }
                        }
                    }
                } else if error == nil { ProgressView() }
                if let error {
                    Text(error).foregroundStyle(.secondary)
                    if !options.exists { Button("Retry") { retry += 1 } }
                }
            }
            .navigationTitle(collection.personal ? String(localized: "My library") : collection.name)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") { Task { await save() } }
                        .disabled(!options.exists || (folder.exists && !options.folders.list.contains(folder)))
                }
            }
            .disabled(busy).interactiveDismissDisabled(busy)
            .task(id: retry) {
                error = nil
                do {
                    let data: JSON = try await store.api.get("/api/library/collections/\(collection.id)/project-options")
                    folder = data.folders.list.first { $0.kind == linked.folder.kind && $0.key == linked.folder.key } ?? linked.folder
                    included = Set(feeds.map { $0.id.text })
                    options = data
                } catch { if !Task.isCancelled { self.error = error.localizedDescription } }
            }
        }
    }

    private func save() async {
        guard !busy else { return }
        busy = true
        defer { busy = false }
        var body: [String: Any] = ["collectionId": collection.id, "folder": NSNull(), "feeds": Array(included)]
        if folder.exists { body["folder"] = ["kind": folder.kind.text, "key": folder.key.text] }
        do {
            try await store.api.raw("POST", "/api/projects/\(store.projectId)/library", json: body)
            await saved()
            dismiss()
        } catch { self.error = error.localizedDescription }
    }
}

/// 使用项目范围内的只读接口，避免把协作者添加为整个文献库的成员。
private struct ProjectSources: View {
    let store: PaperStore
    let source: String
    let name: String
    @State private var items: [JSON] = []
    @State private var query = ""
    @State private var error: String?
    @State private var busy = false
    @State private var imported: [String: String] = [:]
    private var root: String { "/api/projects/\(store.projectId)" }

    var body: some View {
        List {
            ForEach(items.filter { query.isEmpty || $0.title.text.localizedCaseInsensitiveContains(query) }, id: \.id) { item in
                VStack(alignment: .leading, spacing: 6) {
                    NavigationLink {
                        ProjectSourceDetails(store: store, itemID: item.id.text)
                    } label: {
                        VStack(alignment: .leading, spacing: 4) {
                            Text(item.title.text).font(.headline)
                            Text(item.authors.list.map(\.text).joined(separator: ", ")).font(.caption)
                        }
                    }
                    if let key = imported[item.id.text] {
                        Text("\\cite{\(key)}").textSelection(.enabled)
                    } else {
                        Button("Add to project", systemImage: "plus") {
                            busy = true
                            Task {
                                defer { busy = false }
                                do {
                                    let response: JSON = try await store.api.send("POST", root + "/bibliography/import", ["projectItemId": item.id.text])
                                    imported[item.id.text] = response.results.list.first?.key.text
                                } catch { self.error = error.localizedDescription }
                            }
                        }.buttonStyle(.borderless).disabled(busy || !store.canEdit)
                    }
                }
            }
        }
        .navigationTitle(name)
        .searchable(text: $query)
        .task(id: store.ticks["project-library"]) {
            do { items = try await store.api.get(root + "/library/sources/" + source) }
            catch { if !Task.isCancelled { items = []; self.error = error.localizedDescription } }
        }
        .errorAlert($error)
    }
}

private struct ProjectSourceDetails: View {
    let store: PaperStore
    let itemID: String
    @State private var item: JSON = .null
    @State private var error: String?

    var body: some View {
        List {
            if item.exists {
                Text(item.title.text).font(.headline)
                Text((item.authors.list.map(\.text) + [item.date.text, item.venue.text]).filter { !$0.isEmpty }.joined(separator: " · "))
                if !item.abstract.text.isEmpty { Section("Abstract") { Text(item.abstract.text) } }
                if let url = URL(string: item.url.text), ["https", "http"].contains(url.scheme?.lowercased()) {
                    Link("Open", destination: url)
                }
                if let url = URL(string: item.pdfUrl.text), ["https", "http"].contains(url.scheme?.lowercased()) {
                    Link("PDF", destination: url)
                }
            } else if let error { Text(error) } else { ProgressView() }
        }
        .textSelection(.enabled)
        .navigationTitle("Source")
        .task(id: store.ticks["project-library"]) { await load() }
        .refreshable { await load() }
    }

    private func load() async {
        do {
            let next: JSON = try await store.api.get("/api/projects/\(store.projectId)/library/read/\(itemID)")
            if !Task.isCancelled { item = next; error = nil }
        } catch {
            if !Task.isCancelled { item = .null; self.error = error.localizedDescription }
        }
    }
}
