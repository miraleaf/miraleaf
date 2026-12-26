import SwiftUI

struct FollowSubscription: View {
    @Environment(Session.self) private var session
    @Environment(\.dismiss) private var dismiss
    @State private var link = ""
    @State private var preview: JSON?
    @State private var token: String?
    @State private var error: String?
    @State private var busy = false

    var body: some View {
        Form {
            Section {
                TextField("Subscription link", text: $link, axis: .vertical)
                    .textInputAutocapitalization(.never).autocorrectionDisabled()
                    .onChange(of: link) { preview = nil; token = nil }
                Button("Preview", systemImage: "eye") { inspect() }.disabled(link.isEmpty)
            } footer: { Text("Use a share link from the server you are signed in to.") }
            if let preview, let token {
                Section(preview.plan.name.text) {
                    if preview.plan.query.exists { Text(preview.plan.query.text) }
                    Label(preview.plan.sources.displayValue, systemImage: "tray.full").font(.ui(.footnote)).foregroundStyle(Theme.ink2)
                    ForEach(preview.papers.list, id: \.self) { item in Text(item.title.text).font(.ui(.callout, .semibold)).padding(.vertical, 4) }
                }
                Button("Follow", systemImage: "plus.circle") {
                    busy = true
                    Task {
                        defer { busy = false }
                        do {
                            try await session.api.raw("POST", "/api/shared/subscriptions/" + token + "/follow", json: ["confirm": true])
                            dismiss()
                        } catch { self.error = error.localizedDescription }
                    }
                }
            }
        }
        .workspaceForm()
        .navigationTitle("Follow a subscription").navigationBarTitleDisplayMode(.inline)
        .disabled(busy)
        .errorAlert($error)
    }

    private func inspect() {
        guard let value = session.api.subscriptionToken(link) else {
            error = String(localized: "Paste a valid subscription link from this server.")
            return
        }
        busy = true
        Task {
            defer { busy = false }
            do {
                let result: JSON = try await session.api.get("/api/shared/subscriptions/" + value)
                if session.api.subscriptionToken(link) == value { preview = result; token = value }
            } catch { self.error = error.localizedDescription }
        }
    }
}

struct SubscriptionSharing: View {
    let feed: JSON
    @Environment(Session.self) private var session
    @State private var share: JSON?
    @State private var error: String?
    @State private var confirm = false
    @State private var busy = false
    @State private var includeQuery = false
    private var path: String { "/api/subscriptions/\(feed.id.text)/share" }

    var body: some View {
        Form {
            if let share {
                if share.active.bool {
                    Section {
                        Label(share.plan.name.text, systemImage: "link").font(.ui(.headline))
                        if share.plan.query.exists { Text(share.plan.query.text).textSelection(.enabled) }
                        LabeledContent("Followers", value: share.followers.text)
                        if let url = URL(string: share.url.text), session.api.subscriptionToken(share.url.text) == share.token.text {
                            ShareLink(item: url) { Label("Share link", systemImage: "square.and.arrow.up") }
                        } else { Text("The public link uses a different server address.") }
                    }
                    Button("Revoke link", role: .destructive) { confirm = true }
                } else {
                    Section {
                        Label(feed.config.name.text, systemImage: "newspaper").font(.ui(.headline))
                        Toggle("Include search phrases", isOn: $includeQuery)
                        if includeQuery { Text(feed.config.query.text).textSelection(.enabled) }
                    } footer: {
                        Text("Anyone with the link can see the topic, sources, schedule and a preview of the papers. Followers receive the latest papers and scores.")
                    }
                    Button("Create public link", systemImage: "link.badge.plus") { confirm = true }
                }
            } else if error == nil { ProgressView() }
        }
        .workspaceForm()
        .navigationTitle("Subscription sharing").navigationBarTitleDisplayMode(.inline)
        .disabled(busy)
        .task {
            do { share = try await session.api.get(path) }
            catch { if !Task.isCancelled { self.error = error.localizedDescription } }
        }
        .confirmationDialog(share?.active.bool == true ? "Revoke the link and end future deliveries?" : "Create public link?",
                            isPresented: $confirm, titleVisibility: .visible) {
            if share?.active.bool == true { Button("Revoke link", role: .destructive) { change(active: false) } }
            else { Button("Create public link") { change(active: true) } }
        }
        .errorAlert($error)
    }

    private func change(active: Bool) {
        busy = true
        Task {
            defer { busy = false }
            do {
                if active {
                    share = try await session.api.send("POST", path, ["confirm": true, "includeQuery": includeQuery])
                } else { share = try await session.api.send("DELETE", path) }
            } catch { self.error = error.localizedDescription }
        }
    }
}
