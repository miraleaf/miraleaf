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
                Text(title).font(.ui(.callout, .semibold)).foregroundStyle(Theme.ink)
                if !detail.isEmpty { Text(detail).font(.ui(.footnote)).lineSpacing(2).foregroundStyle(Theme.ink2) }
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
    @State private var research = false

    var body: some View {
        PanelLoader(store: store, path: "bibliography", watch: ["files", "text"]) { data, _ in
            let entries = data.entries.list.filter { entry in search.isEmpty || "\(entry.title.text) \(entry.authors.list.map(\.text).joined(separator: " ")) \(entry.key.text)".localizedCaseInsensitiveContains(search) }
            ScrollView {
                LazyVStack(spacing: 10) {
                    Button("Collections and audit", systemImage: "checklist") { research = true }.buttonStyle(.client)
                    // Where the paper is going: what its references are formatted for.
                    HStack { Chip(text: data.targets.list.first { $0.id.text == data.target.text }?.name.text ?? data.target.text, tint: .accentColor); Spacer() }
                    if data.entries.list.isEmpty { PanelEmpty(title: "No references", icon: "refs") }
                    ForEach(entries, id: \.self) { entry in
                        VStack(alignment: .leading, spacing: 6) {
                            Text(entry.title.text).font(.ui(.body, .semibold)).foregroundStyle(Theme.ink)
                            Text(byline(entry)).font(.ui(.footnote)).foregroundStyle(Theme.ink3)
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
            .sheet(isPresented: $research) { ProjectResearch(store: store) }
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

    private func kindName(_ kind: String) -> String {
        switch kind {
        case "claim": String(localized: "Claims")
        case "artifact": String(localized: "Artifacts")
        case "run": String(localized: "Runs")
        case "code": String(localized: "Code files")
        case "commit": String(localized: "Commits")
        case "dataset": String(localized: "Datasets")
        default: kind
        }
    }

    var body: some View {
        PanelLoader(store: store, path: "ontology", watch: ["ontology"]) { data, _ in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 12) {
                    let stats = data.lint.stats
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 88), spacing: 10)], spacing: 10) {
                        ForEach(["claim", "artifact", "run", "code", "commit", "dataset"], id: \.self) { kind in
                            let count = stats[kind].int ?? 0
                            VStack(alignment: .leading, spacing: 5) {
                                Text(kindName(kind)).font(.ui(.footnote, .medium)).foregroundStyle(Theme.ink2)
                                Text(count.formatted()).monospacedDigit().font(.ui(.title3, .semibold))
                                    .foregroundStyle(count > 0 ? Color.accentColor : Theme.ink3)
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .card(padding: 12)
                            .accessibilityElement(children: .combine)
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
                        Row(title: node.title.text, detail: node.summary.text) { Chip(text: kindName(node.kind.text), tint: node.kind.text == "claim" ? .accentColor : Theme.ink2) }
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
                if !detail.summary.isEmpty { AIReply(detail.summary, size: 13).foregroundStyle(Theme.ink) }
                if !detail.actions.isEmpty {
                    Text("Revision plan").font(.ui(.footnote, .semibold))
                    ForEach(detail.actions.indices, id: \.self) { index in
                        AIReply("- " + detail.actions[index], size: 13).foregroundStyle(Theme.ink2)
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
                        if !report.summary.isEmpty { AIReply(report.summary, size: 13).foregroundStyle(Theme.ink2) }
                        if !report.verdict.isEmpty { AIReply(report.verdict, size: 13).foregroundStyle(Theme.ink) }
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
    @State private var revisions = false

    var body: some View {
        PanelLoader(store: store, path: "submission", watch: ["files", "text", "comments", "proposals", "versions"]) { data, reload in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 12) {
                    Button("Revision rounds", systemImage: "text.badge.checkmark") { revisions = true }.buttonStyle(.client)
                        .sheet(isPresented: $revisions) { RevisionRounds(store: store) }
                    VStack(spacing: 12) {
                        HStack {
                            SectionLabel(title: "Word count")
                            Chip(text: data.profile.preset.text == "custom" ? String(localized: "Custom") : data.profile.preset.text, tint: .accentColor)
                                .fixedSize(horizontal: true, vertical: false)
                        }
                        Divider()
                        ForEach(["title", "abstract", "body", "headings", "captions", "footnotes", "total"], id: \.self) { part in
                            if let words = data.counts[part].words.int {
                                if part == "total" { Divider() }
                                HStack {
                                    Text(LocalizedStringKey(part.capitalized)).font(.ui(.callout, part == "total" ? .semibold : .regular)).foregroundStyle(Theme.ink)
                                    Spacer()
                                    Text("\(words)").font(.ui(.callout, .semibold)).monospacedDigit().foregroundStyle(part == "total" ? Color.accentColor : Theme.ink2)
                                }
                            }
                        }
                    }
                    .card(padding: 12)
                    if data.findings.list.isEmpty {
                        Label("Nothing found", systemImage: "checkmark.circle.fill").font(.ui(.subheadline, .medium)).foregroundStyle(Theme.green).padding(.horizontal, 4)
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
    @State private var comparing: JSON?
    @State private var error: String?
    @State private var activity: [JSON] = []

    // 只有系统自动命名的版本才使用双语格式。保留用户写入的斜杠和空格。
    private func versionName(_ version: JSON) -> String {
        let name = version.label.text
        if version.auto.bool || ["自动保存 / autosave", "AI 修改前 / before the first AI edit", "AI 修改之后 / after the latest AI edit"].contains(name) {
            return localized(serverMessage: name)
        }
        return name
    }

    private func activityName(_ key: String) -> String {
        switch key {
        case "project.create": String(localized: "Created the project")
        case "member.join": String(localized: "Joined the project")
        case "file.create": String(localized: "Created a file")
        case "file.update": String(localized: "Updated a file")
        case "file.visual-edit": String(localized: "Edited a file on the page")
        case "file.rename": String(localized: "Renamed a file")
        case "file.delete": String(localized: "Deleted a file")
        case "version.restore": String(localized: "Restored a version")
        case "comment.add": String(localized: "Added a comment")
        case "revision.create": String(localized: "Started a revision")
        case "proposal.create": String(localized: "Suggested an edit")
        case "proposal.accept": String(localized: "Accepted an edit")
        case "proposal.reject": String(localized: "Rejected an edit")
        case "proposal.amend": String(localized: "Amended a suggestion")
        case "proposal.supersede": String(localized: "Replaced an earlier suggestion")
        case "file-proposal.create": String(localized: "Proposed a file")
        case "file-proposal.accept": String(localized: "Accepted a file")
        case "file-proposal.reject": String(localized: "Rejected a file")
        case "submission.profile": String(localized: "Updated submission settings")
        case "ontology.node": String(localized: "Updated a graph node")
        case "ontology.verify": String(localized: "Checked evidence")
        case "ontology.ingest": String(localized: "Imported a run")
        case "ontology.scan": String(localized: "Scanned a project")
        case "review.round": String(localized: "Updated a review round")
        case "agent.request": String(localized: "Requested agent help")
        case "agent.request.closed": String(localized: "Closed an agent request")
        default: key
        }
    }

    var body: some View {
        PanelLoader(store: store, path: "versions", watch: ["versions"]) { data, reload in
            List {
                Section("Versions") {
                    ForEach(data.list, id: \.self) { version in
                        Row(title: versionName(version), detail: [version.author.text, Dates.ago(version.created.text)].filter { !$0.isEmpty }.joined(separator: " · ")) {
                            Menu {
                                Button("Compare with current", systemImage: "doc.text.magnifyingglass") { comparing = version }
                                if store.canEdit { Button("Restore", systemImage: "arrow.counterclockwise") { restoring = version } }
                            } label: { Label("Version actions", systemImage: "ellipsis.circle").labelStyle(.iconOnly) }
                            .buttonStyle(.borderless)
                        }
                    }
                }
                Section("Activity") {
                    ForEach(activity, id: \.self) { event in
                        HStack(spacing: 12) {
                            let file = event.action.text.hasPrefix("file.")
                            SymbolTile(icon: file ? "doc.text" : "clock.arrow.circlepath", color: file ? Theme.blue : Theme.teal, size: 34)
                            Row(title: activityName(event.action.text), detail: [event.actor.text, event.detail.path.text, Dates.ago(event.created.text)].filter { !$0.isEmpty }.joined(separator: " · ")) { EmptyView() }
                        }.padding(.vertical, 4)
                    }
                }
            }
            .workspaceList()
            .toolbar {
                if store.canEdit { ToolbarItem(placement: .topBarTrailing) { Button("Save version") { label = ""; naming = true } } }
            }
            .alert("Save version", isPresented: $naming) {
                TextField("Version name", text: $label)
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
            .sheet(isPresented: Binding(get: { comparing != nil }, set: { if !$0 { comparing = nil } })) {
                if let comparing {
                    VersionComparison(store: store, versionID: comparing.id.text)
                }
            }
            .errorAlert($error)
        }
    }
}

private struct VersionComparison: View {
    let store: PaperStore
    let versionID: String
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            PanelLoader(store: store, path: "versions/\(versionID)/diff", watch: ["versions", "files"]) { snapshot, reload in
                List {
                    if snapshot.list.isEmpty {
                        Text("No changes from this version").foregroundStyle(.secondary)
                    }
                    ForEach(snapshot.list, id: \.path.text) { file in
                        if file.added.exists || file.path.text.hasSuffix(".tex") || file.path.text.hasSuffix(".bib") {
                            NavigationLink {
                                let encoded = file.path.text.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? ""
                                fileDiff(file.path.text, query: encoded)
                            } label: { change(file) }
                        } else { change(file) }
                    }
                }
                .workspaceList().refreshable { await reload() }
            }
            .navigationTitle("Compare with current")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Done") { dismiss() } } }
        }
    }

    private func change(_ file: JSON) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(file.path.text).font(.system(.callout, design: .monospaced))
            switch file.status.text {
            case "added": Text("Added file").font(.caption).foregroundStyle(Theme.green)
            case "deleted": Text("Deleted file").font(.caption).foregroundStyle(Theme.red)
            default:
                if let adds = file.added.int, let removes = file.removed.int {
                    Text("+\(adds)  −\(removes)").font(.caption).foregroundStyle(.secondary)
                } else { Text("Modified file").font(.caption).foregroundStyle(.secondary) }
            }
        }
    }

    private func fileDiff(_ name: String, query: String) -> some View {
        PanelLoader(store: store, path: "versions/\(versionID)/diff?path=\(query)", watch: ["versions", "files"]) { diff, reload in
            let lines = diff.lines.list
            List(lines.indices, id: \.self) { index in
                let line = lines[index]
                let prefix = line.kind.text == "add" ? "+ " : line.kind.text == "del" ? "− " : "  "
                Text(prefix + line["text"].text)
                    .font(.system(.caption, design: .monospaced)).textSelection(.enabled)
                    .foregroundStyle(line.kind.text == "add" ? Theme.green : line.kind.text == "del" ? Theme.red : Theme.ink)
            }.workspaceList().refreshable { await reload() }
        }
        .navigationTitle(name)
        .navigationBarTitleDisplayMode(.inline)
    }
}
