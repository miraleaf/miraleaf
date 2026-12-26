import SwiftUI

struct RevisionRounds: View {
    let store: PaperStore
    @Environment(\.dismiss) private var dismiss
    @State private var rounds: [JSON] = []
    @State private var adding = false
    @State private var error: String?
    @State private var loaded = false

    var body: some View {
        NavigationStack {
            List {
                if store.canEdit { Button("New revision round", systemImage: "plus") { adding = true } }
                if !loaded { ProgressView() }
                ForEach(rounds, id: \.id) { round in
                    NavigationLink { RevisionDetail(store: store, id: round.id.text) } label: {
                        VStack(alignment: .leading, spacing: 5) {
                            Label(round.title.text, systemImage: "doc.badge.clock").font(.ui(.headline))
                            HStack {
                                Text("Answered")
                                Text(round.answered.text + " / " + round.total.text)
                                if round.status.text == "closed" { Chip(text: String(localized: "Closed"), tint: Theme.green) }
                            }.font(.ui(.caption)).foregroundStyle(Theme.ink2)
                        }
                    }
                }
            }
            .workspaceList()
            .navigationTitle("Revision rounds").navigationBarTitleDisplayMode(.inline)
            .toolbar { Button("Done") { dismiss() } }
            .task { await load() }
            .refreshable { await load() }
            .sheet(isPresented: $adding, onDismiss: { Task { await load() } }) { NewRevision(store: store) }
            .errorAlert($error)
        }
    }

    private func load() async {
        do { rounds = try await store.api.get("/api/projects/\(store.projectId)/revisions") }
        catch { if !Task.isCancelled { self.error = error.localizedDescription } }
        loaded = true
    }
}

private struct NewRevision: View {
    let store: PaperStore
    @Environment(\.dismiss) private var dismiss
    @State private var title = ""
    @State private var reviewer = ""
    @State private var editor = false
    @State private var text = ""
    @State private var versions: [JSON] = []
    @State private var version = ""
    @State private var busy = false
    @State private var error: String?

    private var points: [String] {
        text.components(separatedBy: "\n\n").map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }
    }

    var body: some View {
        NavigationStack {
            Form {
                TextField("Title", text: $title)
                Picker("Submitted version", selection: $version) {
                    Text("None").tag("")
                    ForEach(versions, id: \.id) { item in Text(item.label.text).tag(item.id.text) }
                }
                TextField("Reviewer name", text: $reviewer)
                Toggle("Editor", isOn: $editor)
                Section {
                    TextEditor(text: $text).frame(minHeight: 160)
                    LabeledContent("Points", value: String(points.count))
                } footer: { Text("Separate points with a blank line. Each point creates a project comment thread.") }
            }
            .workspaceForm()
            .navigationTitle("New revision round").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Create") { create() }.disabled(title.isEmpty || reviewer.isEmpty || points.isEmpty)
                }
            }
            .disabled(busy).interactiveDismissDisabled(busy || !text.isEmpty)
            .task {
                do { versions = try await store.api.get("/api/projects/\(store.projectId)/versions") }
                catch { if !Task.isCancelled { self.error = error.localizedDescription } }
            }.errorAlert($error)
        }
    }

    private func create() {
        let person: [String: Any] = ["name": reviewer, "editor": editor, "points": points.map { ["text": $0] }]
        var body: [String: Any] = ["title": title, "reviewers": [person]]
        if !version.isEmpty { body["versionId"] = version }
        busy = true
        Task {
            defer { busy = false }
            do {
                try await store.api.raw("POST", "/api/projects/\(store.projectId)/revisions", json: body)
                await store.loadThreads()
                dismiss()
            } catch { self.error = error.localizedDescription }
        }
    }
}

private struct RevisionDetail: View {
    let store: PaperStore
    let id: String
    @State private var round: JSON?
    @State private var editing: JSON?
    @State private var response = ""
    @State private var reviewer = ""
    @State private var pointText = ""
    @State private var adding = false
    @State private var busy = false
    @State private var error: String?
    @State private var problem: String?
    private var root: String { "/api/projects/\(store.projectId)" }
    private var path: String { root + "/revisions/" + id }

    var body: some View {
        List {
            if let round {
                Section {
                    NavigationLink("Response letter") { ResponseLetter(api: store.api, path: path) }
                    if round.versionId.exists {
                        NavigationLink("Changes since submission") { RevisionChanges(api: store.api, path: path) }
                    }
                    if store.canEdit && round.status.text == "open" {
                        Button("Add reviewer point", systemImage: "plus.bubble") { reviewer = ""; pointText = ""; adding = true }
                    }
                }
                ForEach(round.reviewers.list, id: \.self) { person in
                    Section(person.name.text) {
                        ForEach(person.points.list, id: \.id) { point in
                            VStack(alignment: .leading, spacing: 8) {
                                Chip(text: point.label.text, tint: .accentColor)
                                Text(point["text"].text).lineSpacing(4).textSelection(.enabled)
                                ForEach(point.changes.list, id: \.id) { change in ChangeText(change: change) }
                                if !point.response.text.isEmpty { Text(point.response.text).textSelection(.enabled).card() }
                                if store.canEdit && round.status.text == "open" {
                                    Button("Edit response") { response = point.response.text; editing = point }
                                }
                            }.padding(.vertical, 4)
                        }
                    }
                }
            } else if error == nil { ProgressView() }
        }
        .workspaceList()
        .navigationTitle(round?.title.text ?? "").navigationBarTitleDisplayMode(.inline)
        .task { await load() }
        .refreshable { await load() }
        .sheet(isPresented: Binding(get: { editing != nil || adding }, set: { if !$0 { adding = false; editing = nil } })) {
            NavigationStack {
                Form {
                    if let editing {
                        Text(editing["text"].text)
                        TextEditor(text: $response).frame(minHeight: 180)
                    } else {
                        TextField("Reviewer name", text: $reviewer)
                        TextEditor(text: $pointText).frame(minHeight: 180)
                    }
                }
                .workspaceForm()
                .navigationTitle(adding ? "Add reviewer point" : "Edit response").navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("Cancel") { editing = nil; adding = false } }
                    ToolbarItem(placement: .confirmationAction) {
                        Button("Save") { save() }.disabled(adding && (reviewer.isEmpty || pointText.isEmpty))
                    }
                }
                .disabled(busy).interactiveDismissDisabled()
                .errorAlert($problem)
            }
        }
        .errorAlert($error)
    }

    private func load() async {
        do { round = try await store.api.get(path) }
        catch { if !Task.isCancelled { self.error = error.localizedDescription } }
    }

    private func save() {
        busy = true
        Task {
            defer { busy = false }
            do {
                if let editing {
                    let latest: JSON = try await store.api.get(path)
                    let current = latest.reviewers.list.flatMap { $0.points.list }.first { $0.id == editing.id }
                    guard current?.response == editing.response else {
                        problem = String(localized: "This response changed elsewhere. Copy your text and refresh the round.")
                        return
                    }
                    round = try await store.api.send("PATCH", root + "/revision-points/" + editing.id.text, ["response": response])
                } else {
                    round = try await store.api.send("POST", path + "/points", ["reviewer": reviewer, "text": pointText])
                    await store.loadThreads()
                }
                editing = nil
                adding = false
            } catch { self.problem = error.localizedDescription }
        }
    }
}

private struct ChangeText: View {
    let change: JSON
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(change.path.text + " · " + change.location.text).font(.ui(.caption))
            if !change.before.text.isEmpty { Text(change.before.text).foregroundStyle(Theme.red).strikethrough() }
            if !change.after.text.isEmpty { Text(change.after.text).foregroundStyle(Theme.green) }
        }.font(.ui(.subheadline)).textSelection(.enabled)
    }
}

private struct RevisionChanges: View {
    let api: API
    let path: String
    @State private var changes: [JSON]?
    @State private var error: String?

    var body: some View {
        List {
            if let changes {
                if changes.isEmpty { Text("No changes") }
                ForEach(changes.indices, id: \.self) { i in ChangeText(change: changes[i]) }
            } else if error == nil { ProgressView() }
        }
        .workspaceList()
        .navigationTitle("Changes since submission")
        .task {
            do { changes = try await api.get(path + "/changes") }
            catch { if !Task.isCancelled { self.error = error.localizedDescription } }
        }.errorAlert($error)
    }
}

private struct ResponseLetter: View {
    let api: API
    let path: String
    @State private var format = "txt"
    @State private var text = ""
    @State private var url: URL?
    @State private var error: String?
    @State private var folder = URL.temporaryDirectory.appending(path: UUID().uuidString, directoryHint: .isDirectory)

    var body: some View {
        VStack {
            Picker("Format", selection: $format) {
                Text("Text").tag("txt")
                Text("Markdown").tag("md")
                Text("LaTeX").tag("tex")
            }.pickerStyle(.segmented).padding(.horizontal)
            if url != nil {
                ScrollView {
                    Text(text).font(format == "txt" ? .ui(.body) : .system(.callout, design: .monospaced))
                        .lineSpacing(4).textSelection(.enabled).frame(maxWidth: 720, alignment: .leading).card(padding: 18).padding()
                }
            } else if error == nil { ProgressView() }
        }
        .sheetCanvas()
        .navigationTitle("Response letter")
        .toolbar { if let url { ShareLink(item: url) } }
        .task(id: format) {
            url = nil
            do {
                let kind = format
                let letter = try await api.text(path + "/letter?format=" + kind)
                try Task.checkCancellation()
                try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
                let output = folder.appending(path: "response-letter." + kind)
                try Data(letter.utf8).write(to: output, options: [.atomic, .completeFileProtection])
                text = letter
                url = output
            } catch { if !Task.isCancelled { self.error = error.localizedDescription } }
        }
        .onDisappear { try? FileManager.default.removeItem(at: folder) }
        .errorAlert($error)
    }
}
