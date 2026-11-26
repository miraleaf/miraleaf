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
                MainTabs()
            }
        }
        .animation(.default, value: session.phase == .signedIn)
    }
}

struct MainTabs: View {
    var body: some View {
        TabView {
            Tab { ProjectListView() } label: { Label { Text("Projects") } icon: { ClientIcon("projects", size: 24) } }
            Tab { LibraryView() } label: { Label { Text("Library") } icon: { ClientIcon("library", size: 24) } }
            Tab { AccountView() } label: { Label { Text("Account") } icon: { ClientIcon("account", size: 24) } }
        }
    }
}
