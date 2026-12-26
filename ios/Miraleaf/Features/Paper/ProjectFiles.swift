import PDFKit
import SwiftUI
import UniformTypeIdentifiers

enum FileAction: Identifiable {
    case new, rename(ProjectFile), upload(URL)
    var id: String {
        switch self {
        case .new: "new"
        case .rename(let file): file.id
        case .upload(let url): url.absoluteString
        }
    }
    var title: LocalizedStringKey {
        switch self {
        case .new: "New file"
        case .rename: "Rename"
        case .upload: "Import"
        }
    }
}

struct FileActionSheet: View {
    let store: PaperStore
    let action: FileAction
    @Environment(\.dismiss) private var dismiss
    @State private var path = ""
    @State private var busy = false
    @State private var error: String?
    @FocusState private var editing: Bool

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("File name", text: $path).focused($editing).autocorrectionDisabled().textInputAutocapitalization(.never)
                } footer: {
                    Text("Include an extension and optionally a folder, e.g. sections/intro.tex")
                }
            }
            .workspaceForm()
            .navigationTitle(action.title).navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("Save") { save() }.disabled(path.isEmpty || busy) }
            }
            .disabled(busy).interactiveDismissDisabled(busy)
            .onAppear {
                switch action {
                case .new: break
                case .rename(let file): path = file.path
                case .upload(let url): path = url.lastPathComponent
                }
                editing = true
            }
            .errorAlert($error)
        }.presentationDetents([.medium, .large])
    }

    private func save() {
        busy = true
        Task {
            defer { busy = false }
            do {
                switch action {
                case .rename(let file):
                    if file.path == store.detail?.main && !path.hasSuffix(".tex") {
                        throw APIError(status: 0, message: String(localized: "Main file must end in .tex"))
                    }
                    try await store.api.raw("PATCH", "/api/projects/\(store.projectId)/files/\(file.id)", json: ["path": path])
                case .upload(let url):
                    let bytes = try await readPickedFile(url, limit: 16 * 1024 * 1024)
                    try await store.api.createFile(project: store.projectId, name: path, bytes: bytes)
                case .new:
                    try await store.api.createFile(project: store.projectId, name: path, bytes: Data())
                }
                await store.reload()
                dismiss()
            } catch { self.error = error.localizedDescription }
        }
    }
}

struct ProjectPDF: View {
    let store: PaperStore
    let file: ProjectFile
    @State private var document: PDFDocument?
    @State private var failed = false
    var body: some View {
        Group {
            if let document { PDFKitView(document: document) }
            else if failed { ContentUnavailableView("Could not open", systemImage: "doc.richtext") }
            else { ProgressView() }
        }
        .task(id: store.file(file.path)?.hash) {
            if let data = try? await store.api.data("/api/projects/\(store.projectId)/files/\(file.id)/raw") {
                document = PDFDocument(data: data)
            }
            failed = document == nil
        }
    }
}

struct ProjectExport: View {
    let store: PaperStore
    @State private var request: Request?
    @State private var ready: URL?
    @State private var report: JSON?
    @State private var error: String?
    @State private var folder = URL.temporaryDirectory.appending(path: UUID().uuidString, directoryHint: .isDirectory)
    private enum Kind: String { case zip, pdf, docx }
    private struct Request: Equatable { let kind: Kind; let id = UUID() }

    var body: some View {
        NavigationStack {
            List {
                Button("Project sources (.zip)", systemImage: "doc.zipper") { start(.zip) }
                if store.canEdit {
                    Button("Word document (.docx)", systemImage: "doc.text") { start(.docx) }
                }
                if store.detail?.pdf != nil {
                    Button("Shared PDF", systemImage: "doc.richtext") { start(.pdf) }
                    if store.detail?.pdf?.stale == true { Text("Older than the text").foregroundStyle(Theme.amber) }
                }
                if request != nil {
                    if let ready {
                        ShareLink(item: ready) { Label("Save or share", systemImage: "square.and.arrow.up") }
                    } else { ProgressView() }
                }
                if let report {
                    Section("Word conversion report") {
                        if (report.lossy.int ?? 0) > 0 { Text("Review the converted document before sharing.") }
                        LabeledContent("Missing figures", value: String(report.missingImages.list.count))
                        LabeledContent("Unresolved citations", value: String(report.missingCitations.list.count))
                        LabeledContent("Equations kept as LaTeX", value: String(report.mathFallbacks.list.count))
                        LabeledContent("Other conversion differences", value: String(report.skipped.list.count + report.approximate.list.count + report.rasterised.list.count))
                        let details = report.missingImages.list + report.skipped.list + report.mathFallbacks.list
                        ForEach(details.prefix(20).indices, id: \.self) { index in
                            let issue = details[index]
                            let message = [issue.file.text, issue.name.text, issue.tex.text, issue.reason.text, issue.error.text].filter { !$0.isEmpty }
                            Text(message.joined(separator: " · ")).font(.footnote).textSelection(.enabled)
                        }
                    }
                }
            }
            .workspaceList()
            .navigationTitle("Export").navigationBarTitleDisplayMode(.inline)
            .task(id: request) {
                guard let request else { return }
                do {
                    let destination = folder.appending(path: request.id.uuidString, directoryHint: .isDirectory)
                    try FileManager.default.createDirectory(at: destination, withIntermediateDirectories: true)
                    let name = (store.detail?.name ?? "Miraleaf").replacingOccurrences(of: "/", with: "-").replacingOccurrences(of: ":", with: "-")
                    let file = destination.appending(path: name + "." + request.kind.rawValue)
                    if request.kind == .docx {
                        let details = try await store.api.downloadWord(store.projectId, to: file)
                        try Task.checkCancellation()
                        if details.exists { report = details }
                    } else {
                        let data = try await store.api.data("/api/projects/\(store.projectId)/\(request.kind.rawValue)")
                        try Task.checkCancellation()
                        try data.write(to: file, options: [.atomic, .completeFileProtection])
                    }
                    ready = file
                } catch {
                    if !Task.isCancelled { self.request = nil; self.error = error.localizedDescription }
                }
            }
            .onDisappear { try? FileManager.default.removeItem(at: folder) }
            .errorAlert($error)
        }.presentationDetents([.medium, .large])
    }

    private func start(_ kind: Kind) {
        ready = nil
        report = nil
        request = Request(kind: kind)
    }
}
