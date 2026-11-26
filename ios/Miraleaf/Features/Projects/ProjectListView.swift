import SwiftUI

/// One's projects, newest first; the list follows the server (`/events/me`): a project made, joined,
/// renamed or removed on another device shows here without a pull.
@MainActor
@Observable
final class ProjectList {
    var projects: [ProjectSummary] = []
    var loaded = false
    var error: String?
    private var socket: EventSocket?

    func open(_ api: API) {
        guard socket == nil else { return }
        let socket = EventSocket(api: api, path: "/events/me", onOpen: { [weak self] in Task { await self?.load(api) } }) { [weak self] _ in
            Task { await self?.load(api) }
        }
        self.socket = socket
        socket.start()
        Task { await load(api) }
    }

    func close() {
        socket?.stop()
        socket = nil
    }

    func load(_ api: API) async {
        do {
            projects = try await api.get("/api/projects")
            error = nil
        } catch {
            if !loaded { self.error = error.localizedDescription }
        }
        loaded = true
    }

    func create(_ api: API, name: String, template: String = "blank") async throws -> String {
        let made: Created = try await api.send("POST", "/api/projects", ["name": name, "template": template])
        await load(api)
        return made.id
    }
}

struct ProjectListView: View {
    @Environment(Session.self) private var session
    @Environment(\.scenePhase) private var scenePhase
    @State private var list = ProjectList()
    @State private var search = ""
    @State private var path: [ProjectSummary] = []
    @State private var naming = false
    @State private var error: String?

    private var shown: [ProjectSummary] {
        search.isEmpty ? list.projects : list.projects.filter { $0.name.localizedCaseInsensitiveContains(search) }
    }

    var body: some View {
        NavigationStack(path: $path) {
            Group {
                if !list.loaded {
                    ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
                } else if list.projects.isEmpty {
                    ContentUnavailableView {
                        Label("No projects", systemImage: "doc.text")
                    } description: {
                        if let error = list.error { Text(error) }
                    } actions: {
                        Button("New project") { naming = true }.buttonStyle(.clientPrimary)
                    }
                } else {
                    List(shown) { project in
                        NavigationLink(value: project) { ProjectRow(project: project) }
                            .listRowBackground(Theme.card)
                    }
                    .listStyle(.insetGrouped)
                    .scrollContentBackground(.hidden)
                    .searchable(text: $search)
                    .refreshable { await list.load(session.api) }
                }
            }
            .background(Theme.paper.ignoresSafeArea())
            .navigationTitle("Projects")
            .toolbar {
                ToolbarItem(placement: .primaryAction) {
                    Button { naming = true } label: { Image(systemName: "plus") }
                }
            }
            .navigationDestination(for: ProjectSummary.self) { project in
                ProjectView(projectId: project.id, name: project.name)
            }
            .sheet(isPresented: $naming) {
                NewProjectSheet(api: session.api) { name, template in
                    let id = try await list.create(session.api, name: name, template: template)
                    if let project = list.projects.first(where: { $0.id == id }) { path = [project] }
                }
            }
            .errorAlert($error)
        }
        .task { list.open(session.api) }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { Task { await list.load(session.api) } }
        }
    }

}

struct ProjectRow: View {
    let project: ProjectSummary

    var body: some View {
        VStack(alignment: .leading, spacing: 5) {
            Text(project.name).font(Theme.display(22)).foregroundStyle(Theme.ink).lineLimit(2)
            HStack(spacing: 8) {
                if project.role != "owner" {
                    Chip(text: roleName(project.role), tint: .accentColor)
                    if let owner = project.ownerName { Text(owner) }
                }
                if let members = project.members, members > 1 { Label("\(members)", systemImage: "person.2") }
                Text(Dates.ago(project.updated))
            }
            .font(.ui(.caption)).foregroundStyle(Theme.ink3).labelStyle(.titleAndIcon)
        }
        .padding(.vertical, 4)
    }
}

func roleName(_ role: String) -> String {
    switch role {
    case "owner": String(localized: "Owner")
    case "editor": String(localized: "Editor")
    case "viewer": String(localized: "Viewer")
    default: role
    }
}

/// A new project from one of the client's templates: its name, and the gallery by group with each template's first page.
struct NewProjectSheet: View {
    let api: API
    let create: (String, String) async throws -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var templates: [JSON] = []
    @State private var picked = "blank"
    @State private var name = ""
    @State private var busy = false
    @State private var error: String?

    private var chinese: Bool { Locale.preferredLanguages.first?.hasPrefix("zh") ?? false }
    /// As in the client: templates written in Chinese are offered in the Chinese interface only.
    private var offered: [JSON] { templates.filter { $0.lang.text != "zh" || chinese } }
    private var groups: [String] { var seen: [String] = []; for item in offered where !seen.contains(item.group.text) { seen.append(item.group.text) }; return seen }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    TextField("Project name", text: $name)
                        .font(.ui(.body)).padding(12)
                        .background(Theme.card, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).strokeBorder(Theme.line2, lineWidth: 1))
                    ForEach(groups, id: \.self) { group in
                        VStack(alignment: .leading, spacing: 8) {
                            Text(LocalizedStringKey(group.capitalized)).font(.ui(.footnote, .semibold)).foregroundStyle(Theme.ink3)
                            ScrollView(.horizontal, showsIndicators: false) {
                                HStack(alignment: .top, spacing: 12) {
                                    ForEach(offered.filter { $0.group.text == group }, id: \.self) { item in
                                        Button { picked = item.key.text } label: { TemplateCard(api: api, template: item, picked: picked == item.key.text) }.buttonStyle(.plain)
                                    }
                                }
                                .padding(.vertical, 2)
                            }
                        }
                    }
                    if let error { Text(error).font(.ui(.footnote)).foregroundStyle(Theme.red) }
                }
                .padding(16)
            }
            .background(Theme.paper)
            .navigationTitle("New project")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    if busy { ProgressView() } else {
                        Button("Create") {
                            busy = true
                            Task {
                                do { try await create(name.trimmingCharacters(in: .whitespaces), picked); dismiss() } catch { self.error = error.localizedDescription }
                                busy = false
                            }
                        }
                        .disabled(name.trimmingCharacters(in: .whitespaces).isEmpty)
                    }
                }
            }
            .task { if let list: [JSON] = try? await api.get("/api/templates") { templates = list } }
        }
    }
}

struct TemplateCard: View {
    let api: API
    let template: JSON
    let picked: Bool
    @State private var image: UIImage?

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            ZStack {
                Color.white
                if let image { Image(uiImage: image).resizable().scaledToFill() } else { Image(systemName: "doc").font(.title).foregroundStyle(Theme.line2) }
            }
            .frame(width: 118, height: 158)
            .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).strokeBorder(picked ? Color.accentColor : Theme.line, lineWidth: picked ? 2 : 1))
            Text(template.name.text).font(.ui(.footnote, .medium)).foregroundStyle(picked ? Color.accentColor : Theme.ink).lineLimit(2).frame(width: 118, alignment: .leading)
        }
        .task {
            guard image == nil, let page = template.preview.list.first?.int else { return }
            if let data = try? await api.data("/api/templates/\(template.key.text)/preview/\(page).webp") { image = UIImage(data: data) }
        }
    }
}
