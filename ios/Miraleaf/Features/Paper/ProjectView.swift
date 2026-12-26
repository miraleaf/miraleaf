import SwiftUI

/// The client's panels, in the order of its rail.
enum Panel: String, CaseIterable, Identifiable {
    case refs, agent, comments, review, history, submit, reviewer, graph
    var id: String { rawValue }
    var title: LocalizedStringKey {
        switch self {
        case .agent: "Agent"
        case .review: "Review"
        case .comments: "Comments"
        case .refs: "Refs"
        case .graph: "Graph"
        case .reviewer: "Reviewer"
        case .submit: "Submit"
        case .history: "History"
        }
    }
}

/// One project, laid out as the client lays it out on a narrow screen: the page in the middle in one of the
/// client's modes (Visual, Source, PDF), its panels on a rail along the bottom, each opening as a sheet over
/// the page. The rail steps aside while one reads on, so the page has the screen.
struct ProjectView: View {
    let projectId: String
    let name: String
    @Environment(Session.self) private var session
    @Environment(\.scenePhase) private var scenePhase
    @State private var store: PaperStore?
    @State private var lifetime: Lifetime?
    @State private var mode: Mode = .visual
    @State private var panel: Panel?
    @State private var docked: Panel?
    @State private var wide = false
    @Environment(\.horizontalSizeClass) private var widthClass
    @State private var focus = false
    @State private var showExport = false
    @State private var showBuild = false
    @State private var showOutline = false
    @State private var showShare = false
    @State private var jump: String?
    @State private var chromeHidden = false
    @AppStorage("paper.scale") private var scale = 1.0

    enum Mode: String, CaseIterable { case visual, source, pdf }

    var body: some View {
        Group {
            if let store {
                content(store)
            } else {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity).background(Theme.paper)
            }
        }
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(.hidden, for: .tabBar)
        .task {
            guard store == nil else { return }
            guard let user = session.user else { return }
            let store = PaperStore(projectId: projectId, api: session.api, user: user)
            self.store = store
            store.open()
            // Closed when this screen is gone for good, not when another is pushed over it (a file, opened from Source,
            // must keep the project's sockets: its text is live on them).
            lifetime = Lifetime { Task { @MainActor in store.close() } }
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { Task { await store?.reloadAll() } }
        }
    }

    private func openPanel(_ selected: Panel) {
        if wide && widthClass == .regular {
            docked = selected
        } else {
            panel = selected
        }
    }

    @ViewBuilder private func content(_ store: PaperStore) -> some View {
        let immersive = focus || (chromeHidden && mode == .pdf)
        ZStack {
            Theme.paper.ignoresSafeArea()
            switch mode {
            case .visual:
                if store.flow != nil {
                    PaperFlowView(store: store, onComments: { openPanel(.comments) }, onAgent: { openPanel(.agent) }, jump: $jump, chromeHidden: $chromeHidden)
                        .refreshable { await store.reloadAll() }
                } else if let error = store.error {
                    ContentUnavailableView("Could not open", systemImage: "exclamationmark.triangle", description: Text(error))
                } else {
                    ProgressView()
                }
            case .source:
                FileListView(store: store)
            case .pdf:
                SharedPdfView(store: store, chromeHidden: $chromeHidden) { showBuild = true }
            }
        }
        .safeAreaInset(edge: .trailing, spacing: 0) {
            if let docked {
                PanelSheet(panel: docked, store: store, inline: true) { self.docked = nil }
                    .id(docked).frame(width: 342)
                    .overlay(alignment: .leading) { Divider() }
            }
        }
        .onGeometryChange(for: Bool.self) { $0.size.width >= 800 } action: { wide = $0 }
        .onChange(of: wide && widthClass == .regular) { _, canDock in
            if !canDock, let open = docked { panel = open; docked = nil }
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            if !chromeHidden, !focus, store.editing == nil {
                RailBar(selected: docked ?? panel, counts: [.review: store.pending.count, .comments: store.openThreads.count], busy: store.agentBusy, pick: openPanel)
                    .transition(.move(edge: .bottom).combined(with: .opacity))
            }
        }
        .overlay(alignment: .topTrailing) {
            if focus {
                Button("Exit focus", systemImage: "arrow.down.right.and.arrow.up.left") {
                    focus = false
                    chromeHidden = false
                }
                .labelStyle(.iconOnly).frame(width: 44, height: 44).background(.regularMaterial, in: Circle()).padding(8)
            }
        }
        .toolbar(immersive ? .hidden : .visible, for: .navigationBar)
        .statusBarHidden(immersive)
        .onChange(of: mode) { withAnimation { chromeHidden = false } }
        .toolbar {
            ToolbarItem(placement: .principal) {
                Picker("View", selection: $mode) {
                    Text("Visual").tag(Mode.visual)
                    Text("Source").tag(Mode.source)
                    Text("PDF").tag(Mode.pdf)
                }
                .pickerStyle(.segmented).frame(maxWidth: 236).disabled(store.editing != nil)
            }
            ToolbarItem(placement: .topBarTrailing) {
                Menu {
                    Section(store.detail?.name ?? name) {
                        if mode == .visual {
                            Button { focus = true; docked = nil } label: { Label("Focus", systemImage: "arrow.up.left.and.arrow.down.right") }
                        }
                        Button { showExport = true } label: { Label("Export", systemImage: "square.and.arrow.up") }
                        Button { showBuild = true } label: { Label("Desktop build", systemImage: "hammer") }
                        Button { showShare = true } label: { Label("Share", systemImage: "person.2") }
                        Button { showOutline = true } label: { Label("Find and outline", systemImage: "magnifyingglass") }
                            .disabled(store.flow == nil || store.editing != nil)
                        Link(destination: store.api.url("/project/\(store.projectId)")) {
                            Label("Open project in browser", systemImage: "safari")
                        }
                    }
                    if mode == .visual {
                        // What a pinch on the page does, for one hand.
                        Section("\(Int((scale * 100).rounded()))%") {
                            Button { scale = min(PaperFlowView.range.upperBound, ((scale + 0.1) * 20).rounded() / 20) } label: { Label("Larger", systemImage: "textformat.size.larger") }
                            Button { scale = max(PaperFlowView.range.lowerBound, ((scale - 0.1) * 20).rounded() / 20) } label: { Label("Smaller", systemImage: "textformat.size.smaller") }
                            Button { scale = 1 } label: { Label("Actual size", systemImage: "1.magnifyingglass") }
                        }
                    }
                } label: { Image(systemName: "ellipsis") }
            }
        }
        .sheet(item: $panel) { open in
            PanelSheet(panel: open, store: store) { self.panel = nil }
                .presentationDetents([.medium, .large])
                .presentationBackgroundInteraction(.enabled(upThrough: .medium))
                .presentationDragIndicator(.visible)
        }
        .onChange(of: docked ?? panel) { previous, next in
            if previous == .agent, next != .agent, store.agentQuote != nil { Task { await store.clearAgentPoint() } }
        }
        .sheet(isPresented: $showExport) { ProjectExport(store: store) }
        .sheet(isPresented: $showBuild) { DesktopBuildSheet(store: store) }
        .sheet(isPresented: $showShare) { ShareProjectSheet(store: store).presentationDetents([.medium, .large]) }
        .sheet(isPresented: $showOutline) {
            OutlineSheet(store: store) { id in
                showOutline = false
                mode = .visual
                jump = id
            }
            .presentationDetents([.medium, .large])
        }
    }
}

/// The client's rail, laid along the bottom: each panel with the client's icon and name, and what waits in it.
struct RailBar: View {
    let selected: Panel?
    let counts: [Panel: Int]
    var busy = false
    let pick: (Panel) -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        GeometryReader { geometry in
            let all = geometry.size.width >= 640 && !typeSize.isAccessibilitySize
            HStack(spacing: 0) {
                ForEach(all ? Panel.allCases : Array(Panel.allCases.prefix(4))) { panel in
                    Button { pick(panel) } label: {
                        item(panel.title, selected: selected == panel) {
                            ClientIcon(panel.rawValue, size: 20)
                                .overlay(alignment: .topTrailing) {
                                    if let count = counts[panel], count > 0 {
                                        Text("\(count)").font(.system(size: 10, weight: .bold)).foregroundStyle(.white)
                                            .padding(.horizontal, 4).background(Theme.primary, in: Capsule()).offset(x: 11, y: -6)
                                    } else if panel == .agent, busy {
                                        Circle().fill(Color.accentColor).frame(width: 7, height: 7).offset(x: 5, y: -3)
                                    }
                                }
                        }
                    }.foregroundStyle(selected == panel ? Color.accentColor : Theme.ink2)
                }
                    .foregroundStyle(Color.accentColor)
                if !all {
                    Menu {
                        ForEach(Panel.allCases.dropFirst(4)) { panel in
                            Button { pick(panel) } label: { Label { Text(panel.title) } icon: { ClientIcon(panel.rawValue) } }
                        }
                    } label: { item("More") { Image(systemName: "ellipsis") } }.foregroundStyle(Theme.ink2)
                }
            }
            .buttonStyle(.plain)
        }
        .padding(.horizontal, 5).padding(.vertical, 4)
        .frame(height: 56)
        .background(Theme.card.ignoresSafeArea(edges: .bottom))
        .overlay(alignment: .top) { Rectangle().fill(Theme.line).frame(height: 1) }
    }

    private func item<Icon: View>(_ title: LocalizedStringKey, selected: Bool = false, @ViewBuilder icon: () -> Icon) -> some View {
        VStack(spacing: 3) {
            icon().frame(height: 21)
            if !typeSize.isAccessibilitySize { Text(title).font(.ui(.caption2, .semibold)).lineLimit(1).minimumScaleFactor(0.76) }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(selected ? Theme.leafSoft : Color.clear, in: RoundedRectangle(cornerRadius: 12))
        .contentShape(Rectangle()).accessibilityAddTraits(selected ? .isSelected : [])
        .accessibilityElement(children: .ignore).accessibilityLabel(Text(title))
    }
}

/// A panel of the client, as a sheet: its icon and name at the head, as on the client's side panel.
struct PanelSheet: View {
    let panel: Panel
    @Bindable var store: PaperStore
    var inline = false
    let close: () -> Void
    @State private var error: String?

    // Keep the conversation menu in the panel. A docked toolbar would put two identical
    // menus in the project's navigation bar, one of them with a destructive action.
    private var agentMenu: some View {
        Menu {
            Button("Clear conversation", systemImage: "trash", role: .destructive) {
                Task {
                    do { try await store.resetAgent() }
                    catch { self.error = error.localizedDescription }
                }
            }
        } label: { Label("Agent", systemImage: "ellipsis").labelStyle(.iconOnly).frame(minWidth: 40, minHeight: 40) }
        .errorAlert($error)
    }

    @ViewBuilder private var contents: some View {
        switch panel {
        case .agent: AgentPanel(store: store)
        case .review: ReviewPanel(store: store)
        case .comments: CommentsPanel(store: store)
        case .refs: RefsPanel(store: store)
        case .graph: GraphPanel(store: store)
        case .reviewer: ReviewerPanel(store: store)
        case .submit: SubmitPanel(store: store)
        case .history: HistoryPanel(store: store)
        }
    }

    var body: some View {
        if inline {
            VStack(spacing: 0) {
                HStack {
                    ClientIcon(panel.rawValue, size: 18).foregroundStyle(Color.accentColor)
                    Text(panel.title).font(.ui(.headline))
                    Spacer()
                    if panel == .agent { agentMenu }
                    Button("Close", systemImage: "xmark", action: close).labelStyle(.iconOnly).frame(width: 44, height: 44)
                }.padding(.leading, 16)
                Divider()
                contents.frame(maxWidth: .infinity, maxHeight: .infinity)
            }.background(Theme.paper)
        } else {
            NavigationStack {
                contents
                    .background(Theme.paper)
                    .navigationBarTitleDisplayMode(.inline)
                    .toolbar {
                        ToolbarItem(placement: .principal) {
                            HStack(spacing: 6) { ClientIcon(panel.rawValue, size: 17).foregroundStyle(Color.accentColor); Text(panel.title).font(.ui(.headline)) }.foregroundStyle(Theme.ink)
                        }
                        ToolbarItem(placement: .cancellationAction) { Button("Close", systemImage: "xmark", action: close) }
                        if panel == .agent { ToolbarItem(placement: .topBarTrailing) { agentMenu } }
                    }
            }
        }
    }
}

struct OutlineSheet: View {
    let store: PaperStore
    @State private var query = ""
    @State private var matches: [OutlineItem] = []
    let pick: (String) -> Void

    var body: some View {
        NavigationStack {
            List(query.isEmpty ? (store.flow?.outline ?? []) : matches) { item in
                Button { pick(item.id) } label: {
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        if !item.number.isEmpty { Text(item.number).foregroundStyle(Theme.ink3).monospacedDigit() }
                        Text(item.text).foregroundStyle(Theme.ink).lineLimit(query.isEmpty ? nil : 3)
                    }
                    .font(.ui(item.level <= 2 ? .body : .subheadline, item.level <= 2 ? .medium : .regular))
                    .padding(.leading, CGFloat(max(0, item.level - 2)) * 16)
                }
            }
            .workspaceList()
            .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Find in paper")
            .task(id: query) {
                guard !query.isEmpty else { matches = []; return }
                try? await Task.sleep(for: .milliseconds(180))
                guard !Task.isCancelled else { return }
                matches = (store.flow?.blocks ?? []).compactMap { block in
                    let visible = InlineText.plain(block.runs ?? block.caption ?? [])
                    let text = visible.localizedCaseInsensitiveContains(query) ? visible : store.source(of: block)
                    guard let range = text.range(of: query, options: [.caseInsensitive, .diacriticInsensitive]) else { return nil }
                    let from = text.index(range.lowerBound, offsetBy: -30, limitedBy: text.startIndex) ?? text.startIndex
                    return OutlineItem(id: block.id, level: 2, number: "", text: String(text[from...].prefix(170)))
                }
            }
            .navigationTitle("Find and outline")
            .navigationBarTitleDisplayMode(.inline)
        }
    }
}

/// Who is in the project, and (for its owner) a link to invite someone.
struct ShareProjectSheet: View {
    let store: PaperStore
    @State private var link: URL?
    @State private var linkID: String?
    @State private var busy = false
    @State private var error: String?
    @State private var removing: Member?
    @State private var invites: [JSON] = []

    var body: some View {
        NavigationStack {
            List {
                Section("Members") {
                    ForEach(store.detail?.members ?? []) { member in
                        HStack {
                            Text(String(member.name.prefix(1)).uppercased()).font(.ui(.footnote, .semibold)).foregroundStyle(.white)
                                .frame(width: 28, height: 28).background(Theme.primary, in: Circle())
                            Text(member.name).font(.ui(.body))
                            Spacer()
                            Chip(text: roleName(member.role), tint: member.role == "owner" ? .accentColor : Theme.ink2)
                            if store.detail?.role == "owner", member.role != "owner" {
                                Menu {
                                    if member.role != "editor" { Button("Can edit") { changeMember(member, role: "editor") } }
                                    if member.role != "viewer" { Button("Read only") { changeMember(member, role: "viewer") } }
                                    Button("Remove", role: .destructive) { removing = member }
                                } label: { Label("Access", systemImage: "ellipsis.circle").labelStyle(.iconOnly) }
                                .disabled(busy)
                            }
                        }
                    }
                }
                if store.detail?.role == "owner" {
                    Section("Invite link") {
                        if let link {
                            Text(link.absoluteString).font(.system(size: 12, design: .monospaced)).foregroundStyle(Theme.ink2).textSelection(.enabled)
                            ShareLink(item: link) { Label("Send", systemImage: "square.and.arrow.up") }
                            Button("Create another invitation") { self.link = nil; linkID = nil }.disabled(busy)
                        } else {
                            Button { invite("editor") } label: { Label("Can edit", systemImage: "pencil") }.disabled(busy)
                            Button { invite("viewer") } label: { Label("Read only", systemImage: "eye") }.disabled(busy)
                        }
                    }
                    if !invites.isEmpty {
                        Section("Active invitations") {
                            ForEach(invites, id: \.id.text) { invite in
                                HStack {
                                    VStack(alignment: .leading, spacing: 4) {
                                        Text(invite.email.exists ? invite.email.text : roleName(invite.role.text))
                                        if let expires = invite.expires.number {
                                            Text(Date(timeIntervalSince1970: expires / 1000), format: .dateTime.month().day().hour().minute())
                                                .font(.footnote).foregroundStyle(.secondary)
                                        }
                                    }
                                    Spacer()
                                    Button("Revoke", role: .destructive) { revoke(invite.id.text) }.buttonStyle(.borderless)
                                }.disabled(busy)
                            }
                        }
                    }
                }
                Section("Connect an agent") {
                    MCPConnectionActions(api: store.api, projectID: store.projectId)
                }
            }
            .workspaceList()
            .background(Theme.paper)
            .navigationTitle("Share")
            .navigationBarTitleDisplayMode(.inline)
            .task(id: store.detail?.role) {
                guard store.detail?.role == "owner" else { return }
                do { try await loadInvites() }
                catch { if !Task.isCancelled { self.error = error.localizedDescription } }
            }
            .confirmationDialog("Remove project member?", isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }),
                                titleVisibility: .visible, presenting: removing) { member in
                Button("Remove", role: .destructive) { changeMember(member, role: nil) }
            } message: { member in Text(member.name) }
            .errorAlert($error)
        }
    }

    private func invite(_ role: String) {
        busy = true
        Task {
            do {
                let made: JSON = try await store.api.send("POST", "/api/projects/\(store.projectId)/invites", ["role": role])
                link = URL(string: made.url.text)
                linkID = made.id.text
                try await loadInvites()
            } catch { self.error = error.localizedDescription }
            busy = false
        }
    }

    private func loadInvites() async throws {
        invites = try await store.api.get("/api/projects/\(store.projectId)/invites")
    }

    private func revoke(_ id: String) {
        busy = true
        Task {
            defer { busy = false }
            do {
                try await store.api.raw("DELETE", "/api/projects/\(store.projectId)/invites/\(id)")
                if linkID == id { link = nil; linkID = nil }
                try await loadInvites()
            } catch { self.error = error.localizedDescription }
        }
    }

    private func changeMember(_ member: Member, role: String?) {
        busy = true
        Task {
            defer { busy = false }
            do {
                let path = "/api/projects/\(store.projectId)/members/\(member.id)"
                try await store.api.raw(role == nil ? "DELETE" : "PATCH", path, json: role.map { ["role": $0] })
                await store.reload()
                if role == nil {
                    link = nil
                    linkID = nil
                    try await loadInvites()
                }
            } catch { self.error = error.localizedDescription }
        }
    }
}

/// Runs something when the view that holds it is gone.
final class Lifetime {
    private let onEnd: () -> Void
    init(_ onEnd: @escaping () -> Void) { self.onEnd = onEnd }
    deinit { onEnd() }
}
