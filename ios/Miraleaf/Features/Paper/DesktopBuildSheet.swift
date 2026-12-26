import SwiftUI

struct DesktopBuildSheet: View {
    let store: PaperStore
    @State private var report: DesktopBuild?
    @State private var requesting = false
    @State private var asking = false
    @State private var showAgent = false
    @State private var error: String?

    var body: some View {
        NavigationStack {
            List {
                if store.canEdit {
                    Section {
                        Button("Compile on desktop", systemImage: "play.fill") { requesting = true }
                            .disabled(requesting || asking)
                        if requesting { ProgressView("Waiting for the desktop build…") }
                    } footer: {
                        Text("Open this project in Miraleaf Desktop with the same account.")
                    }
                }
                if let report {
                    Section("Latest build") {
                        LabeledContent("Status") {
                            switch report.status {
                            case "success": Text("Build succeeded")
                            case "partial": Text("Build completed with issues")
                            default: Text("Build failed")
                            }
                        }
                        if let pages = report.pages { LabeledContent("Pages", value: String(pages)) }
                        if let date = Dates.parse(report.created) {
                            Text(date, format: .dateTime.month().day().hour().minute()).foregroundStyle(.secondary)
                        }
                        NavigationLink("Build log") { DesktopBuildLog(store: store, id: report.id) }
                        if store.canEdit && (report.status == "failure" || report.status == "partial") {
                            Button {
                                let builtin = store.agentReady
                                asking = true
                                Task {
                                    defer { asking = false }
                                    do {
                                        try await store.api.askForBuildFix(store.projectId, build: report, builtin: builtin)
                                        showAgent = true
                                    } catch { self.error = error.localizedDescription }
                                }
                            } label: {
                                if asking { ProgressView() }
                                else if store.agentReady { Label("Ask AI for a fix", systemImage: "sparkles") }
                                else { Label("Queue a fix for an external agent", systemImage: "clock") }
                            }
                            .disabled(asking || requesting || (store.agentReady && store.agentBusy))
                        }
                    }
                    if !report.issues.isEmpty {
                        Section("Build issues") {
                            ForEach(report.issues.indices, id: \.self) { index in
                                let issue = report.issues[index]
                                VStack(alignment: .leading, spacing: 5) {
                                    Label(issue.message, systemImage: issue.level == "error" ? "xmark.circle" : "exclamationmark.triangle")
                                    if let file = issue.file {
                                        Text(issue.line.map { "\(file):\($0)" } ?? file)
                                            .font(.system(.caption, design: .monospaced)).foregroundStyle(.secondary)
                                    }
                                }.textSelection(.enabled)
                            }
                        }
                    }
                } else if !requesting {
                    Text("No build report yet").foregroundStyle(.secondary)
                }
            }
            .workspaceList()
            .navigationTitle("Desktop build")
            .navigationBarTitleDisplayMode(.inline)
            .navigationDestination(isPresented: $showAgent) {
                AgentPanel(store: store).navigationTitle("Agent")
            }
            .task(id: store.ticks["compile.done"]) {
                guard !requesting else { return }
                do { report = try await store.api.get("/api/projects/\(store.projectId)/build") }
                catch { if !Task.isCancelled { self.error = error.localizedDescription } }
            }
            .task(id: requesting) {
                guard requesting else { return }
                defer { requesting = false }
                do {
                    report = try await store.api.desktopBuild(store.projectId)
                    await store.reload()
                } catch { if !Task.isCancelled { self.error = error.localizedDescription } }
            }
            .errorAlert($error)
        }
    }
}

private struct DesktopBuildLog: View {
    let store: PaperStore
    let id: String
    @State private var log: String?
    @State private var error: String?

    var body: some View {
        ScrollView {
            if let log {
                Text(log).font(.system(.footnote, design: .monospaced)).textSelection(.enabled)
                    .frame(maxWidth: .infinity, alignment: .leading).padding()
            } else if let error {
                VStack(spacing: 12) {
                    Text(error).foregroundStyle(.secondary)
                    Button("Retry") { Task { await load() } }
                }.padding()
            } else { ProgressView().padding() }
        }
        .navigationTitle("Build log")
        .task { await load() }
    }

    private func load() async {
        error = nil
        do { log = try await store.api.text("/api/projects/\(store.projectId)/builds/\(id)/log") }
        catch { if !Task.isCancelled { self.error = error.localizedDescription } }
    }
}
