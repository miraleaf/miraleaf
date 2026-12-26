import SwiftUI

/// Who is signed in, where, and what the account has used this month.
struct AccountView: View {
    @Environment(Session.self) private var session
    @State private var confirming = false
    @State private var changingPassword = false
    @State private var signOutError: String?

    var body: some View {
        NavigationStack {
            List {
                if let user = session.user {
                    Section {
                        HStack(spacing: 14) {
                            Text(String(user.name.prefix(1)).uppercased())
                                .font(.ui(.title2, .semibold)).foregroundStyle(.white)
                                .frame(width: 60, height: 60)
                                .background(LinearGradient(colors: [Theme.primary, Color.indigo], startPoint: .topLeading, endPoint: .bottomTrailing), in: Circle())
                                .shadow(color: Theme.primary.opacity(0.2), radius: 6, y: 3)
                            VStack(alignment: .leading, spacing: 5) {
                                Text(user.name).font(.ui(.title3, .bold)).foregroundStyle(Theme.ink)
                                Text(user.email).font(.ui(.subheadline)).foregroundStyle(Theme.ink3)
                            }
                        }
                        .padding(.vertical, 12)
                        .listRowBackground(LinearGradient(colors: [Theme.card, Theme.leafSoft], startPoint: .leading, endPoint: .bottomTrailing))
                    }
                }
                // A deployment may put its own section here (Slots); a self-hosted server gets the plain line.
                let plan = session.account?.mode != "selfhost" ? Slots.accountPlan : nil
                if let plan { plan(session) }
                if let account = session.account {
                    Section {
                        if plan == nil, let label = account.label { LabeledContent { Text(account.mode == "selfhost" && label == "Self-hosted" ? String(localized: "Self-hosted") : label) } label: { Label("Plan", systemImage: "person.crop.circle") } }
                        let used = account.usage?.aiTokens ?? 0
                        if let limit = account.limits?.aiTokens, limit > 0 {
                            VStack(alignment: .leading, spacing: 6) {
                                LabeledContent("AI this month", value: "\(thousands(used)) / \(thousands(limit))")
                                ProgressView(value: min(used, limit), total: limit).tint(used >= limit ? Theme.red : .accentColor)
                            }
                        } else {
                            LabeledContent { Text(thousands(used)).monospacedDigit() } label: { Label("AI this month", systemImage: "sparkles") }
                        }
                    }
                }
                Section {
                    MCPConnectionActions(api: session.api)
                } header: {
                    Text("Connect an agent")
                } footer: {
                    Text("Use your MCP client to manage subscriptions and references, and collaborate on LaTeX projects.")
                }
                Section {
                    LabeledContent { Text(URL(string: session.server)?.host ?? session.server) } label: { Label("Server", systemImage: "network") }
                    if let version = session.config?.version { LabeledContent { Text(version) } label: { Label("Server version", systemImage: "server.rack") } }
                    LabeledContent { Text(Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "") } label: { Label("App", systemImage: "app.badge") }
                }
                Section {
                    Button("Change password", systemImage: "key") { changingPassword = true }
                    Button("Sign out", systemImage: "rectangle.portrait.and.arrow.right", role: .destructive) { confirming = true }
                    if let signOutError { Text(signOutError).foregroundStyle(Theme.red) }
                }
            }
            .workspaceList()
            .navigationTitle("Account")
            .refreshable { await session.refresh() }
            .sheet(isPresented: $changingPassword) { PasswordForm() }
            .confirmationDialog("Sign out?", isPresented: $confirming, titleVisibility: .visible) {
                Button("Sign out", role: .destructive) {
                    Task {
                        do { try await session.signOut() }
                        catch { signOutError = error.localizedDescription }
                    }
                }
            }
        }
        .task { await session.refresh() }
    }

    /// Token amounts in thousands, as the web app shows them: 2,500k.
    private func thousands(_ value: Double) -> String {
        "\((value / 1000).rounded().formatted(.number.precision(.fractionLength(0))))k"
    }
}

struct MCPConnectionActions: View {
    let api: API
    var projectID: String?
    @Environment(\.locale) private var locale
    @State private var copied = false

    var body: some View {
        Button {
            let path = projectID.map { "/api/sdk/projects/\($0)/mcp" } ?? "/api/sdk/mcp"
            UIPasteboard.general.string = api.url(path).absoluteString
            copied = true
        } label: {
            Label(copied ? "MCP address copied" : "Copy MCP address", systemImage: copied ? "checkmark" : "doc.on.doc")
        }
        Link(destination: api.url(locale.identifier.hasPrefix("zh") ? "/help/agents?lang=zh" : "/help/agents?lang=en")) {
            Label("MCP setup guide", systemImage: "arrow.up.right.square")
        }
    }
}
