import SwiftUI

/// Who is signed in, where, and what the account has used this month. The app shows the account; it
/// changes nothing about it and sells nothing.
struct AccountView: View {
    @Environment(Session.self) private var session
    @State private var confirming = false

    var body: some View {
        NavigationStack {
            List {
                if let user = session.user {
                    Section {
                        HStack(spacing: 14) {
                            Text(String(user.name.prefix(1)).uppercased())
                                .font(.ui(.title2, .semibold)).foregroundStyle(.white)
                                .frame(width: 52, height: 52).background(Color.accentColor, in: Circle())
                            VStack(alignment: .leading, spacing: 2) {
                                Text(user.name).font(.ui(.headline))
                                Text(user.email).font(.ui(.subheadline)).foregroundStyle(Theme.ink3)
                            }
                        }
                        .padding(.vertical, 4)
                    }
                }
                // Where a deployment sells plans, its own section says what one has; elsewhere the plan is a line.
                let plan = session.account?.mode == "hosted" ? Slots.accountPlan : nil
                if let plan { plan(session) }
                if let account = session.account {
                    Section {
                        if plan == nil, let label = account.label { LabeledContent("Plan", value: label) }
                        let used = account.usage?.aiTokens ?? 0
                        if let limit = account.limits?.aiTokens, limit > 0 {
                            VStack(alignment: .leading, spacing: 6) {
                                LabeledContent("AI this month", value: "\(thousands(used)) / \(thousands(limit))")
                                ProgressView(value: min(used, limit), total: limit).tint(used >= limit ? Theme.red : .accentColor)
                            }
                        } else {
                            LabeledContent("AI this month", value: thousands(used))
                        }
                    }
                }
                Section {
                    LabeledContent("Server", value: URL(string: session.server)?.host ?? session.server)
                    if let version = session.config?.version { LabeledContent("Server version", value: version) }
                    LabeledContent("App", value: Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "")
                }
                Section {
                    Button("Sign out", role: .destructive) { confirming = true }
                }
            }
            .scrollContentBackground(.hidden)
            .background(Theme.paper.ignoresSafeArea())
            .navigationTitle("Account")
            .refreshable { await session.refresh() }
            .confirmationDialog("Sign out?", isPresented: $confirming, titleVisibility: .visible) {
                Button("Sign out", role: .destructive) { Task { await session.signOut() } }
            }
        }
        .task { await session.refresh() }
    }

    /// Token amounts in thousands, as the web app shows them: 2,500k.
    private func thousands(_ value: Double) -> String {
        "\((value / 1000).rounded().formatted(.number.precision(.fractionLength(0))))k"
    }
}
