import SwiftUI

/// 与桌面使用相同的排序、分页游标和权限。切换筛选时丢弃旧响应，跨端更新保留已翻过的页。
struct SubscriptionInbox: View {
    @Environment(Session.self) private var session
    @State private var filter = ResearchCore.defaults?.view.text ?? "all"
    @State private var order = ResearchCore.defaults?.sort.text ?? "daily"
    @State private var search = ""
    @State private var searching = false
    @FocusState private var searchFocused: Bool
    @State private var composing = false
    @State private var feed: String?
    @State private var settings: JSON = .null
    @State private var home: LibraryHome?
    @State private var entries: [SubscriptionArticle] = []
    @State private var after: String?
    @State private var request: UUID?
    @State private var refreshID: UUID?
    @State private var loadFailed = false
    @State private var loadedPath = ""
    @State private var reading: PaperDestination?
    @State private var managing = false
    @State private var creating = false
    @State private var error: String?
    @State private var batch = false
    @State private var undo: [String] = []
    private var feeds: [JSON] { settings.feeds.list }
    private var current: JSON? { feeds.first { $0.id.text == feed } }
    private var running: Bool { feeds.contains { $0.running.bool } }

    private var path: String {
        let options = ["view": filter, "sort": order, "feed": feed ?? "", "query": search,
                       "timeZone": TimeZone.current.identifier]
        return (try? ResearchCore.call("inboxPath", [options]).text) ?? ""
    }

    var body: some View {
        Group {
            if !settings.exists {
                if error != nil { Button("Retry") { Task { await reload() } } }
                else { ProgressView() }
            } else if feeds.isEmpty || composing {
                FeedEditor(row: .null, settings: settings, inline: true, onDraft: { composing = $0 }, saved: saved)
            } else { articles }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity).background(Theme.paper)
        .navigationTitle("Subscriptions").navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button("Manage subscriptions", systemImage: "slider.horizontal.3") { managing = true }
            }
            if composing && !feeds.isEmpty {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { composing = false } }
            } else if !feeds.isEmpty {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Search subscriptions", systemImage: "magnifyingglass") {
                        searching.toggle()
                        if !searching { search = "" }
                    }
                }
                ToolbarItem(placement: .topBarTrailing) { options }
                ToolbarItem(placement: .primaryAction) {
                    Button("New subscription", systemImage: "plus") { creating = true }
                        .buttonStyle(.borderedProminent).tint(Theme.primary)
                }
            }
        }
        .sheet(isPresented: $managing, onDismiss: { Task { await reload() } }) {
            FeedManager { selected in choose(selected) }
        }
        .sheet(item: $reading) { PaperBrowser(url: $0.url).ignoresSafeArea() }
        .sheet(isPresented: $creating) { FeedEditor(row: .null, settings: settings, saved: saved) }
        .task(id: "\(session.events.subscriptions)/\(session.events.library)") { await reload() }
        .task(id: running) {
            // 兼容旧服务器及断开实时通道的网络。
            while running && !Task.isCancelled {
                do { try await Task.sleep(for: .seconds(4)) } catch { return }
                await reload()
            }
        }
        .task(id: path) {
            undo = []
            guard settings.exists && !feeds.isEmpty else { return }
            do { try await Task.sleep(for: .milliseconds(220)) } catch { return }
            await load()
        }
        .errorAlert($error)
    }

    private var articles: some View {
        List {
            Section {
                if searching {
                    HStack {
                        Image(systemName: "magnifyingglass").foregroundStyle(Theme.ink3)
                        TextField("Search subscriptions", text: $search).focused($searchFocused)
                            .onAppear { searchFocused = true }.submitLabel(.search)
                        Button("Cancel") { search = ""; searching = false }.buttonStyle(.borderless)
                    }
                }
                if let current, feeds.count > 1 {
                    Button { choose(nil) } label: {
                        HStack {
                            Text(current.config.name.text).font(.ui(.headline)).lineLimit(2)
                            Spacer()
                            Image(systemName: "xmark.circle.fill").accessibilityLabel("All")
                        }
                    }
                }
                Picker("View", selection: $filter) {
                    Text("All").tag("all")
                    Text("Unread").tag("unread")
                    Text("Read later").tag("later")
                    Text("Saved").tag("saved")
                }.pickerStyle(.segmented)
                if running {
                    HStack { ProgressView().controlSize(.small); Text("Scanning").font(.ui(.footnote)) }
                }
                if !undo.isEmpty { Button("Undo mark as read", systemImage: "arrow.uturn.backward") { markLoaded(false) } }
            }
            .listRowInsets(EdgeInsets()).listRowSeparator(.hidden).listRowBackground(Color.clear)

            if loadedPath == path {
                ForEach(entries) { entry in
                    Section {
                        SubscriptionPaper(entry: entry, topic: feeds.first { $0.id.text == entry.feed }?.config.name.text ?? "",
                                          collections: home?.collections ?? [], open: { reading = $0 }, onUpdate: update)
                            .disabled(batch).listRowInsets(EdgeInsets()).listRowBackground(Theme.card)
                    }
                }
            }
            if loadFailed && request == nil {
                Button("Retry") { Task { await load() } }
            } else if request != nil || loadedPath != path {
                ProgressView().frame(maxWidth: .infinity).listRowBackground(Color.clear)
            } else if after != nil {
                Button("Load more") { Task { await load(next: true) } }
                    .onAppear { if error == nil { Task { await load(next: true) } } }
            } else if entries.isEmpty && !running {
                WorkspaceEmpty(title: "No articles", detail: "", icon: "newspaper") {
                    if !search.isEmpty || filter != "all" { Button("Reset filters") { choose(feed) } }
                    else { Button("Manage subscriptions") { managing = true }.buttonStyle(.clientPrimary) }
                }.listRowBackground(Color.clear)
            }
        }
        .workspaceList(spacing: 14)
        .refreshable { await reload() }
    }

    private var options: some View {
        Menu {
            Picker("Subscriptions", selection: $feed) {
                Text("All").tag(String?.none)
                ForEach(feeds, id: \.id) { row in Text(row.config.name.text).tag(Optional(row.id.text)) }
            }
            Picker("Sort", selection: $order) {
                Text("By day").tag("daily")
                Text("Latest").tag("latest")
                Text("Relevance").tag("score")
            }
            Button("Mark loaded articles read", systemImage: "envelope.open") { markLoaded(true) }
                .disabled(batch || !entries.contains { !$0.seen })
        } label: { Label("Filter", systemImage: "line.3.horizontal.decrease") }
    }

    private func choose(_ id: String?) { feed = id; filter = "all"; search = ""; searching = false }

    private func saved(_ id: String, _ failure: String?) {
        composing = false
        choose(id)
        Task { await reload(); if let failure { error = failure } }
    }

    private func reload() async {
        let id = UUID()
        refreshID = id
        do {
            let response: JSON = try await session.api.get("/api/subscriptions")
            guard refreshID == id, !Task.isCancelled else { return }
            settings = response
            if let feed, !feeds.contains(where: { $0.id.text == feed }) { choose(nil) }
            let library: LibraryHome = try await session.api.get("/api/library")
            guard refreshID == id, !Task.isCancelled else { return }
            home = library
            if !feeds.isEmpty { await load() }
            else { entries = []; after = nil; loadedPath = ""; request = nil }
        } catch { if !Task.isCancelled && refreshID == id { self.error = error.localizedDescription } }
    }

    private func load(next: Bool = false) async {
        if next && (after == nil || request != nil || path != loadedPath) { return }
        let id = UUID()
        let query = path
        guard !query.isEmpty else { loadFailed = true; return }
        request = id
        loadFailed = false
        defer { if request == id { request = nil } }
        var rows = next ? entries : []
        let wanted = query == loadedPath && !next ? entries.count : 0
        var cursor = next ? after : nil
        var known = Set(rows.map(\.id))
        do {
            repeat {
                let data: JSON = try await session.api.get(query + (cursor.map { "&after=" + $0 } ?? ""))
                guard request == id, query == path, !Task.isCancelled else { return }
                let page = try SubscriptionArticle.page(data)
                let previous = cursor
                rows.append(contentsOf: page.filter { known.insert($0.id).inserted })
                cursor = data.more.bool ? page.last?.id : nil
                if previous == cursor { break }
            } while cursor != nil && rows.count < wanted
            entries = rows
            after = cursor
            loadedPath = query
        } catch {
            if !Task.isCancelled && request == id { loadFailed = true; self.error = error.localizedDescription }
        }
    }

    private func update(_ row: SubscriptionArticle) {
        guard let i = entries.firstIndex(where: { $0.id == row.id }) else { return }
        if (filter == "unread" && row.seen) || (filter == "later" && !row.starred) { entries.remove(at: i) }
        else { entries[i] = row }
    }

    private func markLoaded(_ seen: Bool) {
        let ids = seen ? entries.filter { !$0.seen }.map(\.id) : undo
        batch = true
        Task {
            defer { batch = false }
            var changed: [String] = []
            do {
                for body in try ResearchCore.call("readBatches", [ids, seen]).list {
                    let result: JSON = try await session.api.send("POST", "/api/subscriptions/seen", body.payload)
                    changed += result.changed.list.map(\.text)
                }
            } catch { self.error = error.localizedDescription }
            undo = seen ? changed : []
            await load()
        }
    }
}
