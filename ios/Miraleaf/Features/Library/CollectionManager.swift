import SwiftUI

struct CollectionManager: View {
    let store: LibraryStore
    @Environment(Session.self) private var session
    @Environment(\.dismiss) private var dismiss
    @State private var invitations: [JSON] = []
    @State private var error: String?
    @State private var busy = false

    var body: some View {
        NavigationStack {
            List {
                if !invitations.isEmpty {
                    Section("Invitations") {
                        ForEach(invitations, id: \.collectionId) { invitation in
                            VStack(alignment: .leading, spacing: 8) {
                                Label(invitation.name.text, systemImage: "envelope.open").font(.ui(.headline))
                                Text(invitation.ownerName.text).font(.ui(.caption))
                                HStack {
                                    Button("Accept") { respond(invitation, accept: true) }
                                    Spacer()
                                    Button("Decline", role: .destructive) { respond(invitation, accept: false) }
                                }.buttonStyle(.borderless)
                            }
                        }
                    }
                }
                Section("Collections") {
                    let shared = store.collections.filter { !$0.personal }
                    if shared.isEmpty {
                        WorkspaceEmpty(title: "No shared collections", detail: String(localized: "Use New collection in the library to create a shared space."), icon: "folder.badge.person.crop") { EmptyView() }
                            .listRowBackground(Color.clear)
                    }
                    ForEach(shared) { collection in
                        NavigationLink { CollectionDetails(collection: collection) } label: {
                            HStack(spacing: 12) {
                                SymbolTile(icon: "person.2", color: Theme.teal)
                                Text(collection.name).font(.ui(.headline))
                                Spacer(minLength: 0)
                                if let role = collection.role { Chip(text: roleName(role), tint: Theme.teal) }
                            }.padding(.vertical, 4)
                        }
                    }
                }
            }
            .workspaceList()
            .navigationTitle("Manage collections").navigationBarTitleDisplayMode(.inline)
            .toolbar { Button("Done") { dismiss() } }
            .disabled(busy)
            .task(id: session.events.library) { await refresh() }
            .errorAlert($error)
        }
    }

    private func refresh() async {
        await store.load(session.api)
        do {
            let data: JSON = try await session.api.get("/api/library")
            invitations = data.invitations.list
        } catch { if !Task.isCancelled { self.error = error.localizedDescription } }
    }

    private func respond(_ invitation: JSON, accept: Bool) {
        busy = true
        Task {
            defer { busy = false }
            do {
                let path = "/api/library/invitations/\(invitation.collectionId.text)"
                if accept { try await session.api.raw("POST", path + "/accept") }
                else { try await session.api.raw("DELETE", path) }
                await refresh()
            } catch { self.error = error.localizedDescription }
        }
    }
}

private struct CollectionDetails: View {
    let collection: LibraryCollection
    @Environment(Session.self) private var session
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var email = ""
    @State private var role = "viewer"
    @State private var busy = false
    @State private var members: [JSON] = []
    @State private var error: String?
    @State private var removing: JSON?
    @State private var invite = false
    private var path: String { "/api/library/collections/\(collection.id)" }

    var body: some View {
        Form {
            if collection.role == "owner" {
                Section("Collection name") {
                    TextField("Collection name", text: $name)
                    Button("Rename") { perform { try await session.api.raw("PATCH", path, json: ["name": name]); dismiss() } }
                        .disabled(name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || name == collection.name)
                }
                Section("Invite or update access") {
                    TextField("Email", text: $email).keyboardType(.emailAddress).textInputAutocapitalization(.never).autocorrectionDisabled()
                    Picker("Role", selection: $role) {
                        Text("Viewer").tag("viewer")
                        Text("Editor").tag("editor")
                    }
                    Button("Review access") { invite = true }.disabled(email.isEmpty)
                }
            }
            Section("Members") {
                ForEach(members, id: \.id) { member in
                    VStack(alignment: .leading, spacing: 4) {
                        HStack {
                            Text(member.name.text)
                            Spacer()
                            if member.pending.bool { Text("Pending") }
                            Text(member.role.text).font(.ui(.caption))
                        }
                        Text(member.email.text).font(.ui(.caption)).foregroundStyle(Theme.ink2)
                    }.swipeActions(allowsFullSwipe: false) {
                        if collection.role == "owner" && member.role.text != "owner" {
                            Button("Remove", role: .destructive) { removing = member }
                        }
                    }
                }
            }
        }
        .workspaceForm()
        .navigationTitle(collection.name).navigationBarTitleDisplayMode(.inline)
        .onAppear { name = collection.name }
        .task(id: session.events.library) { await load() }
        .disabled(busy)
        .confirmationDialog("Send an invitation or update this member’s access?", isPresented: $invite, titleVisibility: .visible) {
            Button("Confirm") {
                perform {
                    try await session.api.raw("POST", path + "/members", json: ["email": email, "role": role,
                        "language": Locale.preferredLanguages.first?.hasPrefix("zh") == true ? "zh" : "en"])
                    email = ""
                }
            }
        } message: { Text(email + " · " + role) }
        .confirmationDialog("Remove access or cancel this invitation?", isPresented: Binding(get: { removing != nil },
            set: { if !$0 { removing = nil } }), titleVisibility: .visible, presenting: removing) { member in
            Button("Remove", role: .destructive) {
                perform { try await session.api.raw("DELETE", path + "/members/" + member.id.text) }
            }
        } message: { member in Text(member.email.text) }
        .errorAlert($error)
    }

    private func load() async {
        do { members = try await session.api.get(path + "/members") }
        catch { if !Task.isCancelled { self.error = error.localizedDescription } }
    }

    private func perform(_ action: @escaping () async throws -> Void) {
        busy = true
        Task {
            defer { busy = false }
            do { try await action(); await load() } catch { self.error = error.localizedDescription }
        }
    }
}
