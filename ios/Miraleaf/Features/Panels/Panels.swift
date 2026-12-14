import SwiftUI

/// The client's other panels, read from the same routes the web app reads: the project's references, its graph
/// of claims and runs, review rounds, submission checks and history. They show what the server gathered and do
/// the panel's main action; the finer work of each stays on the larger screen.

private struct PanelLoader<Content: View>: View {
    let store: PaperStore
    let path: String
    /// The project events after which what this panel shows may have changed (on any device).
    var watch: [String] = []
    @ViewBuilder let content: (JSON, @escaping @MainActor () async -> Void) -> Content
    @State private var data: JSON?
    @State private var error: String?

    var body: some View {
        Group {
            if let data { content(data) { await load() } }
            else if let error { ContentUnavailableView("Could not open", systemImage: "exclamationmark.triangle", description: Text(error)) }
            else { ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity) }
        }
        .task { await load() }
        .onChange(of: watch.reduce(0) { $0 + (store.ticks[$1] ?? 0) }) { Task { await load() } }
    }

    @MainActor private func load() async {
        do { data = try await store.api.get("/api/projects/\(store.projectId)/\(path)"); error = nil } catch { if data == nil { self.error = error.localizedDescription } }
    }
}

private struct Row<Trailing: View>: View {
    let title: String
    var detail = ""
    @ViewBuilder var trailing: Trailing

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            VStack(alignment: .leading, spacing: 3) {
                Text(title).font(.ui(.subheadline, .medium)).foregroundStyle(Theme.ink)
                if !detail.isEmpty { Text(detail).font(.ui(.caption)).foregroundStyle(Theme.ink3) }
            }
            Spacer(minLength: 0)
            trailing
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// How grave a finding is: error, warning, a note, or fine.
private struct LevelMark: View {
    let level: String

    var body: some View {
        switch level {
        case "error": Image(systemName: "xmark.octagon").foregroundStyle(Theme.red)
        case "info": Image(systemName: "info.circle").foregroundStyle(Theme.ink3)
        case "ok": Image(systemName: "checkmark.circle").foregroundStyle(Theme.green)
        default: Image(systemName: "exclamationmark.triangle").foregroundStyle(Theme.amber)
        }
    }
}

// MARK: Refs

/// The entries of the project's .bib files: what each is, how often it is cited, what it lacks.
struct RefsPanel: View {
    let store: PaperStore
    @State private var search = ""
    @State private var copied: String?

    var body: some View {
        PanelLoader(store: store, path: "bibliography", watch: ["files", "text"]) { data, _ in
            let entries = data.entries.list.filter { entry in search.isEmpty || "\(entry.title.text) \(entry.authors.list.map(\.text).joined(separator: " ")) \(entry.key.text)".localizedCaseInsensitiveContains(search) }
            ScrollView {
                LazyVStack(spacing: 10) {
                    // Where the paper is going: what its references are formatted for.
                    HStack { Chip(text: data.targets.list.first { $0.id.text == data.target.text }?.name.text ?? data.target.text, tint: .accentColor); Spacer() }
                    if data.entries.list.isEmpty { PanelEmpty(title: "No references", icon: "refs") }
                    ForEach(entries, id: \.self) { entry in
                        VStack(alignment: .leading, spacing: 6) {
                            Text(entry.title.text).font(.ui(.subheadline, .medium)).foregroundStyle(Theme.ink)
                            Text(byline(entry)).font(.ui(.caption)).foregroundStyle(Theme.ink3)
                            HStack(spacing: 6) {
                                Button {
                                    UIPasteboard.general.string = "\\cite{\(entry.key.text)}"
                                    copied = entry.key.text
                                } label: { Chip(text: copied == entry.key.text ? "✓ \\cite" : entry.key.text, tint: .accentColor) }
                                    .buttonStyle(.plain)
                                if let cited = entry.cited.int, cited > 0 { Chip(text: "×\(cited)") }
                                if entry.preprint.bool { Chip(text: "preprint", tint: Theme.amber) }
                                ForEach(entry.missing.list.map(\.text), id: \.self) { Chip(text: $0, tint: Theme.red) }
                                ForEach(entry.weak.list.map(\.text), id: \.self) { Chip(text: $0, tint: Theme.amber) }
                            }
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .card(padding: 12)
                    }
                }
                .padding(16)
            }
            .searchable(text: $search, placement: .navigationBarDrawer(displayMode: .automatic))
        }
    }

    private func byline(_ entry: JSON) -> String {
        let names = entry.authors.list.map(\.text)
        let who = (entry.authorCount.int ?? names.count) > 2 ? "\(names.first ?? "") et al." : names.joined(separator: ", ")
        return [who, entry.venue.text, entry.year.text].filter { !$0.isEmpty }.joined(separator: " · ")
    }
}

// MARK: Graph

/// Claims, runs, code and data behind the paper, and what the graph's own check finds.
struct GraphPanel: View {
    let store: PaperStore

    var body: some View {
        PanelLoader(store: store, path: "ontology", watch: ["ontology"]) { data, _ in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 12) {
                    let stats = data.lint.stats
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 6) {
                            ForEach(["claim", "run", "artifact", "code", "commit", "dataset"], id: \.self) { kind in
                                let count = stats[kind].int ?? 0
                                Chip(text: "\(kind) \(count)", tint: count > 0 ? Color.accentColor : Theme.ink2)
                            }
                        }
                    }
                    ForEach(data.lint.issues.list, id: \.self) { issue in
                        HStack(alignment: .firstTextBaseline, spacing: 8) {
                            LevelMark(level: issue.level.text)
                            Text(issue.message.text.isEmpty ? issue["text"].text : issue.message.text).font(.ui(.footnote)).foregroundStyle(Theme.ink)
                        }
                    }
                    if data.nodes.list.isEmpty { PanelEmpty(title: "Nothing recorded", icon: "graph") }
                    ForEach(data.nodes.list, id: \.self) { node in
                        Row(title: node.title.text, detail: node.summary.text) { Chip(text: node.kind.text, tint: node.kind.text == "claim" ? .accentColor : Theme.ink2) }
                            .card(padding: 12)
                    }
                }
                .padding(16)
            }
        }
    }
}

// MARK: Reviewer

/// Simulated review rounds: start one for a venue, read what the reviewers and the chair wrote.
struct ReviewerPanel: View {
    let store: PaperStore
    @State private var venue = "generic"
    @State private var starting = false
    @State private var error: String?

    var body: some View {
        PanelLoader(store: store, path: "reviews", watch: ["reviews", "insights"]) { data, reload in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 12) {
                    if store.canEdit {
                        HStack(spacing: 8) {
                            Menu {
                                Picker("Venue", selection: $venue) {
                                    ForEach(data.venues.list, id: \.self) { item in Text(name(item)).tag(item.key.text) }
                                }
                            } label: {
                                HStack { Text(name(data.venues.list.first { $0.key.text == venue } ?? .null)).lineLimit(1); Image(systemName: "chevron.up.chevron.down").font(.caption2) }
                            }
                            .buttonStyle(.client)
                            Spacer()
                            Button {
                                starting = true
                                Task {
                                    do {
                                        try await store.api.raw("POST", "/api/projects/\(store.projectId)/reviews", json: ["venue": venue, "language": Locale.preferredLanguages.first?.hasPrefix("zh") == true ? "zh" : "en"])
                                        await reload()
                                    } catch { self.error = error.localizedDescription }
                                    starting = false
                                }
                            } label: { if starting { ProgressView().controlSize(.small) } else { Text("Start round") } }
                                .buttonStyle(.clientPrimary).disabled(starting || data.rounds.list.contains { $0.status.text == "running" })
                        }
                    }
                    if data.rounds.list.isEmpty { PanelEmpty(title: "No review rounds", icon: "reviewer") }
                    ForEach(data.rounds.list, id: \.id) { round in RoundCard(round: round) }
                }
                .padding(16)
            }
            .refreshable { await reload() }
            .errorAlert($error)
        }
    }

    private func name(_ venue: JSON) -> String {
        let chinese = Locale.preferredLanguages.first?.hasPrefix("zh") ?? false
        return chinese && !venue.zh.text.isEmpty ? venue.zh.text : venue.name.text
    }
}

private struct RoundCard: View {
    let round: JSON
    @State private var open = false

    private func badge(_ status: String) -> some View {
        switch status {
        case "done": return Chip(text: String(localized: "Done"), tint: Theme.green)
        case "error": return Chip(text: String(localized: "Review incomplete"), tint: Theme.red)
        default:
            let waiting = round.request.status.text == "waiting"
            return Chip(text: waiting ? String(localized: "Waiting for an agent") : String(localized: "Working"), tint: Theme.amber)
        }
    }

    var body: some View {
        let detail = ReviewRound(round)
        VStack(alignment: .leading, spacing: 10) {
            Button { withAnimation { open.toggle() } } label: {
                Row(title: round.venueName.text, detail: Dates.ago(round.created.text)) {
                    badge(detail.status)
                    Image(systemName: open ? "chevron.up" : "chevron.down").font(.caption2)
                }
            }
            .buttonStyle(.plain)
            if open {
                if !detail.error.isEmpty {
                    Text(localized(serverMessage: detail.error)).font(.ui(.footnote)).foregroundStyle(Theme.red)
                }
                if !detail.summary.isEmpty { Text(detail.summary).font(.ui(.footnote)).foregroundStyle(Theme.ink) }
                if !detail.actions.isEmpty {
                    Text("Revision plan").font(.ui(.footnote, .semibold))
                    ForEach(detail.actions.indices, id: \.self) { index in
                        Text("• " + detail.actions[index]).font(.ui(.footnote)).foregroundStyle(Theme.ink2)
                    }
                }
                ForEach(detail.reports.indices, id: \.self) { index in
                    let report = detail.reports[index]
                    Divider()
                    VStack(alignment: .leading, spacing: 4) {
                        Text(report.name).font(.ui(.footnote, .semibold))
                        if !report.error.isEmpty {
                            Text(localized(serverMessage: report.error)).font(.ui(.caption)).foregroundStyle(Theme.red)
                        }
                        if !report.summary.isEmpty { Text(report.summary).font(.ui(.footnote)).foregroundStyle(Theme.ink2) }
                        if !report.verdict.isEmpty { Text(report.verdict).font(.ui(.footnote, .medium)).foregroundStyle(Theme.ink) }
                    }
                }
            }
        }
        .card(padding: 12)
    }
}

// MARK: Submit

/// The checks of the client's Submit panel: counts against the limits of where the paper goes, and what is found.
struct SubmitPanel: View {
    let store: PaperStore

    var body: some View {
        PanelLoader(store: store, path: "submission", watch: ["files", "text", "comments", "proposals", "versions"]) { data, reload in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 12) {
                    HStack { Chip(text: data.profile.preset.text, tint: .accentColor); Spacer() }
                    VStack(spacing: 8) {
                        ForEach(["title", "abstract", "body", "headings", "captions", "footnotes", "total"], id: \.self) { part in
                            if let words = data.counts[part].words.int {
                                HStack {
                                    Text(LocalizedStringKey(part.capitalized)).font(.ui(.subheadline)).foregroundStyle(Theme.ink)
                                    Spacer()
                                    Text("\(words)").font(.system(size: 14, weight: .medium, design: .monospaced)).foregroundStyle(Theme.ink2)
                                }
                            }
                        }
                    }
                    .card(padding: 12)
                    if data.findings.list.isEmpty {
                        HStack(spacing: 8) { Image(systemName: "checkmark.circle").foregroundStyle(Theme.green); Text("Nothing found").font(.ui(.subheadline)).foregroundStyle(Theme.ink2) }
                    }
                    ForEach(data.findings.list, id: \.self) { finding in
                        HStack(alignment: .firstTextBaseline, spacing: 8) {
                            LevelMark(level: finding.level.text)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(finding.label.text).font(.ui(.subheadline, .medium)).foregroundStyle(Theme.ink)
                                Text(finding.detail.text).font(.ui(.footnote)).foregroundStyle(Theme.ink2)
                            }
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .card(padding: 12)
                    }
                }
                .padding(16)
            }
            .refreshable { await reload() }
        }
    }
}

// MARK: History

/// Saved versions (save one, go back to one) and what happened in the project.
struct HistoryPanel: View {
    let store: PaperStore
    @State private var naming = false
    @State private var label = ""
    @State private var restoring: JSON?
    @State private var error: String?
    @State private var activity: [JSON] = []

    var body: some View {
        PanelLoader(store: store, path: "versions", watch: ["versions"]) { data, reload in
            List {
                Section("Versions") {
                    ForEach(data.list, id: \.self) { version in
                        Row(title: version.label.text.components(separatedBy: " / ").last ?? "", detail: [version.author.text, Dates.ago(version.created.text)].filter { !$0.isEmpty }.joined(separator: " · ")) {
                            if store.canEdit { Button("Restore") { restoring = version }.buttonStyle(.client).controlSize(.small) }
                        }
                    }
                }
                Section("Activity") {
                    ForEach(activity, id: \.self) { event in
                        Row(title: event.action.text, detail: [event.actor.text, event.detail.path.text, Dates.ago(event.created.text)].filter { !$0.isEmpty }.joined(separator: " · ")) { EmptyView() }
                    }
                }
            }
            .scrollContentBackground(.hidden)
            .toolbar {
                if store.canEdit { ToolbarItem(placement: .topBarTrailing) { Button("Save version") { label = ""; naming = true } } }
            }
            .alert("Save version", isPresented: $naming) {
                TextField("Name", text: $label)
                Button("Save") {
                    let name = label.trimmingCharacters(in: .whitespaces)
                    guard !name.isEmpty else { return }
                    Task {
                        do { try await store.api.raw("POST", "/api/projects/\(store.projectId)/versions", json: ["label": name]); await reload() } catch { self.error = error.localizedDescription }
                    }
                }
                Button("Cancel", role: .cancel) {}
            }
            .confirmationDialog("Restore this version?", isPresented: Binding(get: { restoring != nil }, set: { if !$0 { restoring = nil } }), titleVisibility: .visible) {
                Button("Restore", role: .destructive) {
                    guard let version = restoring else { return }
                    Task {
                        do { try await store.api.raw("POST", "/api/projects/\(store.projectId)/versions/\(version.id.text)/restore", json: [String: Any]()); await store.reload(); await reload() } catch { self.error = error.localizedDescription }
                    }
                }
            }
            .task { if let events: [JSON] = try? await store.api.get("/api/projects/\(store.projectId)/history") { activity = Array(events.prefix(60)) } }
            .errorAlert($error)
        }
    }
}
