import SwiftUI

@main
struct MiraleafApp: App {
    @State private var session = Session()

    init() {
        Slots.install()
        Theme.applyAppearance()
    }

    var body: some Scene {
        WindowGroup {
            RootView()
                .font(.ui(.body))
                .tint(Color.accentColor)
                .environment(session)
                .task { await session.start() }
        }
    }
}

struct RootView: View {
    @Environment(Session.self) private var session

    var body: some View {
        Group {
            switch session.phase {
            case .starting:
                ZStack {
                    Theme.paper.ignoresSafeArea()
                    Image("Mark").resizable().frame(width: 72, height: 72)
                }
            case .signedOut:
                SignInView()
            case .signedIn:
                if let user = session.user {
                    MainTabs(server: session.api.base, user: user.id)
                        .id(session.server + "/" + user.id)
                }
            }
        }
        .animation(.default, value: session.phase == .signedIn)
    }
}

struct MainTabs: View {
    @Environment(Session.self) private var session
    @State private var localPDFs: LibraryPDFs
    @Environment(\.scenePhase) private var scenePhase

    init(server: URL, user: String) {
        _localPDFs = State(initialValue: LibraryPDFs(server: server, user: user))
    }

    var body: some View {
        TabView {
            Tab { NavigationStack { SubscriptionInbox() } } label: { Label("Subscriptions", systemImage: "newspaper") }
            Tab { LibraryView() } label: { Label { Text("Library") } icon: { ClientIcon("library", size: 24) } }
            Tab { ProjectListView() } label: { Label { Text("Projects") } icon: { ClientIcon("projects", size: 24) } }
            Tab { AccountView() } label: { Label { Text("Account") } icon: { ClientIcon("account", size: 24) } }
        }
        .task { await localPDFs.loadLinkedPDFs() }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { session.events.start(session.api); session.events.catchUp() }
            else if phase == .background { session.events.stop() }
        }
        .environment(localPDFs)
    }
}
