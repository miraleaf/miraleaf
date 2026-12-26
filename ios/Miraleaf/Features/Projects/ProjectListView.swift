import SwiftUI
import UniformTypeIdentifiers

/// One's projects, newest first; the list follows the server (`/events/me`): a project made, joined,
/// renamed or removed on another device shows here without a pull.
@MainActor
@Observable
final class ProjectList {
    var projects: [ProjectSummary] = []
    var loaded = false
    var error: String?
    private var request: UUID?

    func load(_ api: API) async {
        let id = UUID()
        request = id
        do {
            let result: [ProjectSummary] = try await api.get("/api/projects")
            guard request == id, !Task.isCancelled else { return }
            projects = result
            error = nil
        } catch {
            guard request == id, !Task.isCancelled else { return }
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
    @State private var list = ProjectList()
    @State private var search = ""
    @State private var path: [ProjectSummary] = []
    @State private var picking = false
    @State private var uploading = false
    @State private var naming = false
    @State private var joining = false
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
                    ScrollView {
                        WorkspaceEmpty(title: "No projects", detail: list.error ?? String(localized: "Start with a blank paper or choose a template."), icon: "doc.badge.plus") {
                            Button("New project", systemImage: "plus") { naming = true }.buttonStyle(.clientPrimary)
                        }
                    }.refreshable { await list.load(session.api) }
                } else {
                    ScrollView {
                        LazyVStack(alignment: .leading, spacing: 16) {
                            if search.isEmpty, let first = list.projects.first {
                                NavigationLink(value: first) { RecentProject(project: first) }
                                    .buttonStyle(TilePress())
                            }
                            let projects = search.isEmpty ? Array(list.projects.dropFirst()) : shown
                            if !projects.isEmpty {
                                SectionLabel(title: search.isEmpty ? "Other projects" : "Search results", count: projects.count)
                                    .padding(.top, 6)
                                LazyVGrid(columns: [GridItem(.adaptive(minimum: 280), spacing: 14)], spacing: 10) {
                                    ForEach(projects) { project in
                                        NavigationLink(value: project) { ProjectRow(project: project) }
                                            .buttonStyle(TilePress())
                                    }
                                }
                            } else if !search.isEmpty {
                                ContentUnavailableView.search(text: search)
                            }
                        }
                        .padding(.horizontal, 18).padding(.vertical, 14)
                        .frame(maxWidth: 1080).frame(maxWidth: .infinity)
                    }
                    .scrollDismissesKeyboard(.interactively)
                    .searchable(text: $search, prompt: "Search projects")
                    .refreshable { await list.load(session.api) }
                }
            }
            .background(Theme.paper.ignoresSafeArea())
            .navigationTitle("Projects")
            .toolbar {
                #if compiler(>=6.2)
                if #available(iOS 26.0, *) {
                    ToolbarItem(placement: .topBarLeading) { ProjectBrand() }
                        .sharedBackgroundVisibility(.hidden)
                } else {
                    ToolbarItem(placement: .topBarLeading) { ProjectBrand() }
                }
                #else
                ToolbarItem(placement: .topBarLeading) { ProjectBrand() }
                #endif
                ToolbarItem(placement: .topBarTrailing) {
                    if uploading { ProgressView() }
                    else {
                        Menu {
                            Button("Import ZIP", systemImage: "doc.zipper") { picking = true }
                            Button("Join project", systemImage: "person.badge.plus") { joining = true }
                        } label: { Label("Project actions", systemImage: "ellipsis") }
                    }
                }
                ToolbarItem(placement: .primaryAction) {
                    Button("New project", systemImage: "plus") { naming = true }
                        .buttonStyle(.borderedProminent).tint(Theme.primary)
                }
            }
            .fileImporter(isPresented: $picking, allowedContentTypes: [.zip]) { result in
                uploading = true
                Task {
                    defer { uploading = false }
                    do {
                        let file = try result.get()
                        let bytes = try await readPickedFile(file, limit: 80 * 1024 * 1024)
                        let made: JSON = try await session.api.upload("/api/projects/import", query: "name",
                            name: file.deletingPathExtension().lastPathComponent, bytes: bytes)
                        await list.load(session.api)
                        if made.skippedCount.int != 0 || !made.refused.list.isEmpty {
                            error = String(localized: "Some files or projects were skipped.") + "\n" +
                                (made.skipped.list + made.refused.list).map(\.text).joined(separator: "\n")
                        } else if made.projects.list.count == 1, let project = list.projects.first(where: { $0.id == made.id.text }) {
                            path = [project]
                        }
                    } catch { self.error = error.localizedDescription }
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
            .sheet(isPresented: $joining) {
                JoinProjectSheet(api: session.api) { id, invitation in
                    path = [ProjectSummary(id: id, name: invitation.name, updated: nil,
                                           role: invitation.role, ownerName: invitation.inviter, members: nil)]
                    Task { await list.load(session.api) }
                }
            }
            .errorAlert($error)
        }
        .task(id: session.events.projects) { await list.load(session.api) }
    }

}

private struct JoinProjectSheet: View {
    let api: API
    let joined: (String, ProjectInvitation) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var link = ""
    @State private var preview: ProjectInvitation?
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Project invitation link", text: $link)
                        .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                    if preview == nil {
                        Button("Preview invitation") { load() }.disabled(link.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    }
                }
                if let preview {
                    Section {
                        LabeledContent("Project", value: preview.name)
                        LabeledContent("Invited by", value: preview.inviter)
                        LabeledContent("Access", value: roleName(preview.role))
                        Button("Join project") { accept(preview) }
                    }
                }
                if busy { ProgressView() }
            }
            .disabled(busy)
            .interactiveDismissDisabled(busy)
            .onChange(of: link) { preview = nil }
            .navigationTitle("Join project")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(busy) }
            }
            .errorAlert($error)
        }
    }

    private func load() {
        guard let token = api.projectInviteToken(link) else {
            error = String(localized: "Use a project invitation link from this server.")
            return
        }
        busy = true
        Task {
            defer { busy = false }
            do { preview = try await api.previewProjectInvitation(token) }
            catch { self.error = error.localizedDescription }
        }
    }

    private func accept(_ invitation: ProjectInvitation) {
        guard let token = api.projectInviteToken(link) else { return }
        busy = true
        Task {
            defer { busy = false }
            do {
                let id = try await api.acceptProjectInvitation(token)
                dismiss()
                joined(id, invitation)
            } catch {
                self.error = error.localizedDescription
            }
        }
    }
}

private struct ProjectBrand: View {
    var body: some View {
        HStack(spacing: 7) {
            Image("Mark").resizable().frame(width: 26, height: 26)
            Text("Miraleaf").font(Theme.display(25)).foregroundStyle(Theme.ink)
        }.fixedSize().accessibilityElement(children: .combine)
    }
}

private struct RecentProject: View {
    let project: ProjectSummary
    @Environment(\.dynamicTypeSize) private var type
    var body: some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 12) {
                Label(project.role == "viewer" ? "Last updated" : "Continue writing", systemImage: "clock.arrow.circlepath")
                    .font(.ui(.footnote, .semibold)).foregroundStyle(Color.accentColor)
                Text(project.name).font(.ui(.title2, .bold)).foregroundStyle(Theme.ink)
                    .lineSpacing(2).lineLimit(type.isAccessibilitySize ? nil : 3)
                ProjectMetadata(project: project)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if !type.isAccessibilitySize { ManuscriptArt(size: 92) }
        }
        .padding(20)
        .frame(minHeight: 146)
        .background(LinearGradient(colors: [Theme.card, Theme.leafSoft], startPoint: .leading, endPoint: .bottomTrailing),
                    in: RoundedRectangle(cornerRadius: 19, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 19, style: .continuous).strokeBorder(Color.accentColor.opacity(0.14), lineWidth: 0.8))
        .shadow(color: Theme.shadow.opacity(0.05), radius: 7, y: 3)
        .contentShape(Rectangle())
    }
}

private struct ProjectMetadata: View {
    let project: ProjectSummary
    var body: some View {
        HStack(spacing: 8) {
            if project.role != "owner" {
                Chip(text: roleName(project.role), tint: .accentColor)
                if let name = project.ownerName { Text(name).lineLimit(1) }
            }
            if let count = project.members, count > 1 { Label(String(count), systemImage: "person.2").labelStyle(.titleAndIcon) }
            Text(Dates.ago(project.updated)).lineLimit(1).layoutPriority(1)
        }
        .font(.ui(.footnote)).foregroundStyle(Theme.ink2)
    }
}

struct ProjectRow: View {
    let project: ProjectSummary
    var body: some View {
        HStack(spacing: 12) {
            let shared = (project.members ?? 0) > 1 || project.role != "owner"
            SymbolTile(icon: shared ? "person.2" : "doc.text", color: shared ? Theme.teal : .accentColor, size: 42)
            VStack(alignment: .leading, spacing: 5) {
                Text(project.name).font(.ui(.body, .semibold)).foregroundStyle(Theme.ink).lineLimit(2)
                ProjectMetadata(project: project)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            Image(systemName: "chevron.right").font(.ui(.caption, .semibold)).foregroundStyle(Theme.ink3).accessibilityHidden(true)
        }
        .frame(minHeight: 48)
        .card().contentShape(Rectangle())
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
                    Label("Project name", systemImage: "doc.text").font(.ui(.headline)).foregroundStyle(Theme.ink)
                    TextField("Project name", text: $name)
                        .font(.ui(.body)).padding(12)
                        .background(Theme.card, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).strokeBorder(Theme.line2, lineWidth: 1))
                    ForEach(groups, id: \.self) { group in
                        VStack(alignment: .leading, spacing: 8) {
                            Text(LocalizedStringKey(group.capitalized)).font(.ui(.headline)).foregroundStyle(Theme.ink)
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
            .overlay(alignment: .topTrailing) {
                if picked {
                    Image(systemName: "checkmark.circle.fill").font(.title3).symbolRenderingMode(.palette)
                        .foregroundStyle(.white, Theme.primary).padding(7)
                }
            }
            Text(template.name.text).font(.ui(.footnote, .semibold)).foregroundStyle(picked ? Color.accentColor : Theme.ink).lineLimit(2).frame(width: 118, alignment: .leading)
        }
        .task {
            guard image == nil, let page = template.preview.list.first?.int else { return }
            if let data = try? await api.data("/api/templates/\(template.key.text)/preview/\(page).webp") { image = UIImage(data: data) }
        }
    }
}
