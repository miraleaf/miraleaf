import SwiftUI

/// 复用服务端文献图谱。窄屏按相关性浏览论文对，并可直接进入文献详情。
struct CollectionNetwork: View {
    let collection: LibraryCollection
    let collections: [LibraryCollection]
    @Environment(Session.self) private var session
    @Environment(\.dismiss) private var dismiss
    @State private var items: [String: LibraryItem] = [:]
    @State private var network = JSON.null
    @State private var query = ""
    @State private var error: String?

    var body: some View {
        NavigationStack {
            List {
                if !network.exists {
                    if let error {
                        Text(error).foregroundStyle(.secondary)
                        Button("Retry") { Task { await load() } }
                    } else { ProgressView() }
                } else {
                    let visible = network.pairs.list.filter { pair in
                        query.isEmpty || [items[pair.a.text]?.title, items[pair.b.text]?.title]
                            .compactMap { $0 }.contains { $0.localizedCaseInsensitiveContains(query) }
                    }
                    if visible.isEmpty {
                        Text(query.isEmpty ? "No connections in this collection yet" : "No matching papers").foregroundStyle(.secondary)
                    } else {
                        Section("Related papers") {
                            ForEach(visible, id: \.self) { pair in
                                if let a = items[pair.a.text], let b = items[pair.b.text] {
                                    NavigationLink {
                                        connection(pair, a: a, b: b)
                                    } label: {
                                        VStack(alignment: .leading, spacing: 6) {
                                            Text(a.title).font(.ui(.subheadline, .semibold))
                                            Label(b.title, systemImage: "link").font(.ui(.footnote)).foregroundStyle(.secondary)
                                        }
                                    }
                                }
                            }
                        }
                    }
                    if query.isEmpty, !network.topWorks.list.isEmpty {
                        Section("Frequently cited outside this collection") {
                            ForEach(network.topWorks.list, id: \.self) { work in
                                let address = work.arxiv.exists ? "https://arxiv.org/abs/" + work.arxiv.text
                                    : work.doi.exists ? "https://doi.org/" + work.doi.text : nil
                                if let address, let url = URL(string: address) {
                                    Link(destination: url) { Text(work.title.text) }
                                } else {
                                    Text(work.title.text)
                                }
                            }
                        }
                    }
                }
                if network.exists, let error { Text(error).foregroundStyle(.secondary) }
            }
            .workspaceList()
            .navigationTitle("Literature network")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Done") { dismiss() } }
            }
            .searchable(text: $query, prompt: "Search library")
            .refreshable { await load() }
            .task(id: session.events.library) { await load() }
        }
    }

    private func connection(_ pair: JSON, a: LibraryItem, b: LibraryItem) -> some View {
        List {
            Section("Papers") {
                ForEach([a, b]) { item in
                    NavigationLink {
                        ItemView(item: item, canEdit: collection.role != "viewer", collections: collections)
                    } label: { ItemRow(item: item) }
                }
            }
            if !pair.cites.list.isEmpty {
                Section("Direct citations") {
                    ForEach(pair.cites.list, id: \.self) { citation in
                        Text("\(items[citation.from.text]?.title ?? a.title) → \(items[citation.to.text]?.title ?? b.title)")
                    }
                }
            }
            if !pair.shared.list.isEmpty {
                Section("Shared references") {
                    ForEach(pair.shared.list, id: \.self) { Text($0.title.text) }
                }
            }
            if !pair.concepts.list.isEmpty {
                Section("Shared concepts") {
                    ForEach(pair.concepts.list, id: \.self) { concept in
                        Text(Set((concept.a.names.list + concept.b.names.list).map(\.text)).sorted().joined(separator: " · "))
                    }
                }
            }
            if !pair.links.list.isEmpty {
                Section("Manual links") {
                    ForEach(pair.links.list, id: \.self) { link in
                        let from = items[link.from.text]?.title ?? a.title
                        let to = items[link.to.text]?.title ?? b.title
                        Text("\(from) → \(to)")
                    }
                }
            }
        }
        .workspaceList()
        .navigationTitle("Related papers")
        .navigationBarTitleDisplayMode(.inline)
    }

    private func load() async {
        let path = "/api/library/collections/\(collection.id)"
        do {
            async let sources: [LibraryItem] = session.api.get(path + "/items")
            async let relations: JSON = session.api.get(path + "/relations")
            let (rows, graph) = try await (sources, relations)
            try Task.checkCancellation()
            items = Dictionary(uniqueKeysWithValues: rows.map { ($0.id, $0) })
            network = graph
            error = nil
        } catch {
            guard !Task.isCancelled else { return }
            if let failure = error as? APIError, [403,404].contains(failure.status) {
                items = [:]
                network = .null
            }
            self.error = error.localizedDescription
        }
    }
}
