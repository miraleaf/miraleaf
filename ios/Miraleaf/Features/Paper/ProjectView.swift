import SwiftUI

/// The client's panels, in the order of its rail.
enum Panel: String, CaseIterable, Identifiable {
    case agent, review, comments, refs, graph, reviewer, submit, history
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

    @ViewBuilder private func content(_ store: PaperStore) -> some View {
        let immersive = chromeHidden && mode == .pdf
        ZStack {
            Theme.paper.ignoresSafeArea()
            switch mode {
            case .visual:
                if store.flow != nil {
                    PaperFlowView(store: store, onComments: { panel = .comments }, onAgent: { panel = .agent }, jump: $jump, chromeHidden: $chromeHidden)
                        .refreshable { await store.reloadAll() }
                } else if let error = store.error {
                    ContentUnavailableView("Could not open", systemImage: "exclamationmark.triangle", description: Text(error))
                } else {
                    ProgressView()
                }
            case .source:
                FileListView(store: store)
            case .pdf:
                SharedPdfView(store: store, chromeHidden: $chromeHidden)
            }
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            if !chromeHidden, store.editing == nil {
                RailBar(counts: [.review: store.pending.count, .comments: store.openThreads.count], busy: store.agentBusy) { panel = $0 }
                    .transition(.move(edge: .bottom).combined(with: .opacity))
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
                .pickerStyle(.segmented).frame(maxWidth: 250)
            }
            ToolbarItem(placement: .topBarTrailing) {
                Menu {
                    Section(store.detail?.name ?? name) {
                        Button { showShare = true } label: { Label("Share", systemImage: "person.2") }
                        Button { showOutline = true } label: { Label("Outline", systemImage: "list.bullet.indent") }
                            .disabled(store.flow?.outline.isEmpty ?? true)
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
        .sheet(item: $panel, onDismiss: { if store.agentQuote != nil { Task { await store.clearAgentPoint() } } }) { open in
            PanelSheet(panel: open, store: store) { target in
                panel = nil
                mode = .visual
                jump = target
            }
            .presentationDetents([.fraction(0.5), .large])
            .presentationBackgroundInteraction(.enabled(upThrough: .fraction(0.5)))
            .presentationDragIndicator(.visible)
        }
        .sheet(isPresented: $showShare) { ShareProjectSheet(store: store).presentationDetents([.medium, .large]) }
        .sheet(isPresented: $showOutline) {
            OutlineSheet(outline: store.flow?.outline ?? []) { id in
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
    let counts: [Panel: Int]
    var busy = false
    let pick: (Panel) -> Void

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 0) {
                ForEach(Panel.allCases) { panel in
                    Button { pick(panel) } label: {
                        VStack(spacing: 3) {
                            ClientIcon(panel.rawValue, size: 20)
                                .overlay(alignment: .topTrailing) {
                                    if let count = counts[panel], count > 0 {
                                        Text("\(count)").font(.system(size: 9.5, weight: .bold)).foregroundStyle(.white)
                                            .padding(.horizontal, 4).padding(.vertical, 1).background(Theme.amber, in: Capsule()).offset(x: 11, y: -6)
                                    } else if panel == .agent, busy {
                                        Circle().fill(Color.accentColor).frame(width: 7, height: 7).offset(x: 5, y: -3)
                                    }
                                }
                            Text(panel.title).font(.ui(.caption2)).lineLimit(1)
                        }
                        .frame(minWidth: 56)
                        .padding(.vertical, 7)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .foregroundStyle(Theme.ink2)
                }
            }
            .padding(.horizontal, 6)
            .frame(minWidth: UIScreen.main.bounds.width)
        }
        .background(Theme.paper2.ignoresSafeArea(edges: .bottom))
        .overlay(alignment: .top) { Rectangle().fill(Theme.line).frame(height: 1) }
    }
}

/// A panel of the client, as a sheet: its icon and name at the head, as on the client's side panel.
struct PanelSheet: View {
    let panel: Panel
    @Bindable var store: PaperStore
    /// Shows a block of the page (a section, where a comment stands).
    let reveal: (String) -> Void

    var body: some View {
        NavigationStack {
            Group {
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
            .background(Theme.paper)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .principal) {
                    HStack(spacing: 6) { ClientIcon(panel.rawValue, size: 17); Text(panel.title).font(.ui(.headline)) }.foregroundStyle(Theme.ink)
                }
            }
        }
    }
}

struct OutlineSheet: View {
    let outline: [OutlineItem]
    let pick: (String) -> Void

    var body: some View {
        NavigationStack {
            List(outline) { item in
                Button { pick(item.id) } label: {
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        if !item.number.isEmpty { Text(item.number).foregroundStyle(Theme.ink3).monospacedDigit() }
                        Text(item.text).foregroundStyle(Theme.ink)
                    }
                    .font(.ui(item.level <= 2 ? .body : .subheadline, item.level <= 2 ? .medium : .regular))
                    .padding(.leading, CGFloat(max(0, item.level - 2)) * 16)
                }
            }
            .navigationTitle("Outline")
            .navigationBarTitleDisplayMode(.inline)
        }
    }
}

/// Who is in the project, and (for its owner) a link to invite someone.
struct ShareProjectSheet: View {
    let store: PaperStore
    @State private var link: URL?
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        NavigationStack {
            List {
                Section("Members") {
                    ForEach(store.detail?.members ?? []) { member in
                        HStack {
                            Text(String(member.name.prefix(1)).uppercased()).font(.ui(.footnote, .semibold)).foregroundStyle(.white)
                                .frame(width: 28, height: 28).background(Color.accentColor, in: Circle())
                            Text(member.name).font(.ui(.body))
                            Spacer()
                            Chip(text: roleName(member.role), tint: member.role == "owner" ? .accentColor : Theme.ink2)
                        }
                    }
                }
                if store.detail?.role == "owner" {
                    Section("Invite link") {
                        if let link {
                            Text(link.absoluteString).font(.system(size: 12, design: .monospaced)).foregroundStyle(Theme.ink2).textSelection(.enabled)
                            ShareLink(item: link) { Label("Send", systemImage: "square.and.arrow.up") }
                        } else {
                            Button { invite("editor") } label: { Label("Can edit", systemImage: "pencil") }.disabled(busy)
                            Button { invite("viewer") } label: { Label("Read only", systemImage: "eye") }.disabled(busy)
                        }
                    }
                }
            }
            .scrollContentBackground(.hidden)
            .background(Theme.paper)
            .navigationTitle("Share")
            .navigationBarTitleDisplayMode(.inline)
            .errorAlert($error)
        }
    }

    private func invite(_ role: String) {
        busy = true
        Task {
            do {
                let made: JSON = try await store.api.send("POST", "/api/projects/\(store.projectId)/invites", ["role": role])
                link = URL(string: made.url.text)
            } catch { self.error = error.localizedDescription }
            busy = false
        }
    }
}

/// Runs something when the view that holds it is gone.
final class Lifetime {
    private let onEnd: () -> Void
    init(_ onEnd: @escaping () -> Void) { self.onEnd = onEnd }
    deinit { onEnd() }
}
