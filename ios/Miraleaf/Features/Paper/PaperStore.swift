import Foundation
import Observation

/// A stretch of one file that is being edited: a paragraph, a heading's text, a list item, a table cell, an equation.
struct EditTarget: Identifiable, Equatable {
    let id: String
    let fileId: String
    let path: String
    let start: Int
    let end: Int
    /// The source as it stands in the file (UTF-16 offsets, as the server counts them).
    let original: String
    /// The whole file as it was read when the edit began: what `start` and `end` count in.
    let base: String
    /// LaTeX to be read as code (an equation), not as running text.
    var code = false
}

/// One open project: its files, the paper as display blocks, comments, proposals and the agent's
/// conversation, kept current by the project's event socket.
@MainActor
@Observable
final class PaperStore {
    let projectId: String
    let api: API

    var detail: ProjectDetail?
    var flow: FlowDoc?
    var texts: [String: String] = [:]
    /// The texts the page on screen was drawn from: a block's offsets count in these, while `texts` may be letters ahead.
    @ObservationIgnored private var drawn: [String: String] = [:]
    @ObservationIgnored private var pendingDrawn: [String: String]?
    var loaded = false
    var error: String?

    var threads: [CommentThread] = []
    var proposals: [Proposal] = []
    var messages: [AgentMessage] = []
    var requests: [AgentRequest] = []
    var agentReady = true
    var agentModel: String?
    var agentBusy = false
    /// What the next message to the agent is about (a block picked on the page).
    var agentQuote: String?

    var openSourceID: String?
    var selected: String?
    private(set) var editing: EditTarget?
    /// The block being edited as a stretch of its file's live document (CollabHub.anchor). Nil where the file is not
    /// followed live: the edit is then saved when one says so.
    private(set) var editAnchor: Int?
    /// How many events of each kind arrived: a panel that shows what such an event changes reads again when its count moves.
    var ticks: [String: Int] = [:]

    private var socket: EventSocket?
    private var reloading = false
    private var reloadAgain = false

    /// The project's text files as live documents: every letter typed elsewhere, and what is typed here.
    let collab: CollabHub

    init(projectId: String, api: API, user: User) {
        self.projectId = projectId
        self.api = api
        collab = CollabHub(api: api, user: user)
        collab.onText = { [weak self] fileId, text in self?.liveText(fileId, text) }
    }

    /// A file's text changed on its collaboration socket: the page is drawn from it, a moment later (letters come fast).
    private func liveText(_ fileId: String, _ text: String) {
        guard let path = detail?.files.first(where: { $0.id == fileId })?.path, texts[path] != text else { return }
        texts[path] = text
        scheduleReflow()
    }

    /// What was typed in the source editor here: the page follows, as it does for anyone else's typing.
    func typed(_ file: ProjectFile, _ text: String) {
        guard texts[file.path] != text else { return }
        texts[file.path] = text
        scheduleReflow()
    }

    @ObservationIgnored private var reflowing: Task<Void, Never>?
    private func scheduleReflow() {
        reflowing?.cancel()
        reflowing = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 120_000_000)
            guard let self, !Task.isCancelled, let detail = self.detail else { return }
            let main = detail.main ?? detail.files.first(where: { $0.path.hasSuffix(".tex") })?.path ?? ""
            let used = self.texts
            guard let flow = try? await TexCore.shared.flow(texts: used, main: main, assets: detail.files.filter { !$0.isText }.map(\.path)), !Task.isCancelled else { return }
            if self.editing == nil { self.flow = flow; self.drawn = used } else { self.pendingFlow = flow; self.pendingDrawn = used }
        }
    }

    private var root: String { "/api/projects/\(projectId)" }
    var canEdit: Bool { detail?.canEdit ?? false }
    var openThreads: [CommentThread] { threads.filter { !$0.resolved } }
    var pending: [Proposal] { proposals.filter { $0.status == "open" } }

    func open() {
        guard socket == nil else { return }
        let socket = EventSocket(api: api, path: "/events/\(projectId)", onOpen: { [weak self] in
            Task { await self?.reloadAll() }
        }) { [weak self] event in
            self?.handle(event)
        }
        self.socket = socket
        socket.start()
        // Not only when the socket opens: where sockets do not get through, the project still opens.
        Task { await reloadAll() }
        // Where the collaboration sockets do not get through, typing elsewhere is not seen as it happens: the project's
        // fingerprint is asked now and then, and the files read when it moved.
        watch = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 8_000_000_000)
                guard let self, !Task.isCancelled else { return }
                // Not needed while the files are followed live.
                guard self.editing == nil, self.collab.live.isEmpty, let manifest: Manifest = try? await self.api.get("\(self.root)/manifest") else { continue }
                if let known = self.fingerprint, known != manifest.fingerprint { await self.reload() }
                self.fingerprint = manifest.fingerprint
            }
        }
    }

    private struct Manifest: Decodable { let fingerprint: String }
    private var watch: Task<Void, Never>?
    private var fingerprint: String?

    func close() {
        socket?.stop()
        socket = nil
        watch?.cancel()
        watch = nil
        collab.closeAll()
    }

    private func handle(_ event: [String: Any]) {
        if let type = event["type"] as? String { ticks[type, default: 0] += 1 }
        switch event["type"] as? String {
        case "text":
            // A file followed on its collaboration socket already has this, letter by letter; any other is read again.
            if let fileId = event["fileId"] as? String, collab.live.contains(fileId) { break }
            Task { await reload() }
        case "files", "project", "reload", "versions", "pdf":
            Task { await reload() }
        case "comments":
            Task { await loadThreads() }
        case "proposals":
            Task { await loadProposals(); await reload() }
        case "agent":
            guard let inner = event["event"] as? [String: Any] else { return }
            if inner["type"] as? String == "busy" { agentBusy = inner["busy"] as? Bool ?? false }
            else if inner["type"] as? String == "message", let raw = inner["message"], let data = try? JSONSerialization.data(withJSONObject: raw),
                    let message = try? JSONDecoder().decode(AgentMessage.self, from: data), !messages.contains(where: { $0.id == message.id }) {
                messages.append(message)
            } else if inner["type"] as? String != "tool_result" {
                Task { await loadAgent() }
            }
        default:
            break
        }
    }

    func reloadAll() async {
        await reload()
        await loadThreads()
        await loadProposals()
        await loadAgent()
    }

    /// The project, every text file, and the paper read from them. Calls that arrive while one runs make it run once more.
    func reload() async {
        if reloading { reloadAgain = true; return }
        reloading = true
        defer { reloading = false }
        repeat {
            reloadAgain = false
            do {
                let detail: ProjectDetail = try await api.get(root)
                let wanted = detail.files.filter { $0.isText && $0.path.range(of: #"\.(tex|bib|sty|cls|bst|bbl|ltx)$"#, options: [.regularExpression, .caseInsensitive]) != nil }
                var texts: [String: String] = [:]
                try await withThrowingTaskGroup(of: (String, String).self) { group in
                    for file in wanted {
                        group.addTask { [api, root] in (file.path, try await api.text("\(root)/files/\(file.id)/raw")) }
                    }
                    for try await (path, text) in group { texts[path] = text }
                }
                let main = detail.main ?? wanted.first(where: { $0.path.hasSuffix(".tex") })?.path ?? ""
                let assets = detail.files.filter { !$0.isText }.map(\.path)
                for file in wanted { if let live = collab.text(file.id) { texts[file.path] = live } }
                let flow = try await TexCore.shared.flow(texts: texts, main: main, assets: assets)
                let used = texts
                // Letters that arrived while the page was being read: the files have them, and the page follows.
                var behind = false
                for file in wanted { if let live = collab.text(file.id), texts[file.path] != live { texts[file.path] = live; behind = true } }
                self.detail = detail
                self.texts = texts
                // Keep the source currently being edited, including a captured .txt or a file after the first 48.
                var followed = wanted.prefix(48).map(\.id)
                if let openSourceID, let file = detail.files.first(where: { $0.id == openSourceID && $0.isText }) {
                    if !followed.contains(openSourceID) { followed.append(openSourceID) }
                    if let text = collab.text(openSourceID) { self.texts[file.path] = text }
                }
                collab.open(followed)
                // While a block is being edited the page stays as it is under it; it is read again when the edit ends.
                if editing == nil || self.flow == nil { self.flow = flow; drawn = used } else { reloadAgain = false; pendingFlow = flow; pendingDrawn = used }
                if behind { scheduleReflow() }
                error = nil
            } catch {
                #if DEBUG
                NSLog("[paper] reload failed: %@", String(describing: error))
                #endif
                if flow == nil { self.error = error.localizedDescription }
            }
            loaded = true
        } while reloadAgain
    }

    private var pendingFlow: FlowDoc?

    func loadThreads() async { if let list: [CommentThread] = try? await api.get("\(root)/comments") { threads = list } }
    func loadProposals() async { if let list: [Proposal] = try? await api.get("\(root)/proposals") { proposals = list } }
    func loadAgent() async {
        guard let state: AgentState = try? await api.get("\(root)/agent") else { return }
        messages = state.messages
        requests = state.requests ?? []
        agentBusy = state.busy
        agentReady = state.status.ready ?? false
        agentModel = state.status.model
    }

    func file(_ path: String) -> ProjectFile? { detail?.files.first { $0.path == path } }

    // MARK: Editing

    private func slice(_ path: String, _ start: Int, _ end: Int) -> String? {
        guard let text = (drawn[path] ?? texts[path]) as NSString?, start >= 0, end <= text.length, start <= end else { return nil }
        return text.substring(with: NSRange(location: start, length: end - start))
    }

    func target(id: String, path: String, start: Int, end: Int, code: Bool = false) -> EditTarget? {
        guard canEdit, let file = file(path), let base = drawn[path] ?? texts[path], let original = slice(path, start, end) else { return nil }
        return EditTarget(id: id, fileId: file.id, path: path, start: start, end: end, original: original, base: base, code: code)
    }

    /// Opens a block for editing. In a file followed live the block becomes a stretch of the live document, typed into
    /// letter by letter; when the page is a letter behind the file and the block is not found as it was drawn, the page
    /// is drawn again first (the next double tap finds it).
    func begin(_ target: EditTarget) {
        guard editing == nil else { return }
        if collab.live.contains(target.fileId) {
            guard let anchor = liveAnchor(for: target) else { scheduleReflow(); return }
            editAnchor = anchor
        }
        selected = nil
        editing = target
    }

    /// Where a block stands in its file's live document now, kept as an anchor.
    private func liveAnchor(for target: EditTarget) -> Int? {
        guard let live = collab.text(target.fileId) else { return nil }
        let text = live as NSString
        let length = (target.original as NSString).length
        var start = target.start
        if live != target.base {
            // The file moved on since the page was drawn: the block is where its text stands now, if it stands once.
            guard length > 0 else { return nil }
            let first = text.range(of: target.original)
            guard first.location != NSNotFound else { return nil }
            let after = NSRange(location: first.location + 1, length: text.length - first.location - 1)
            guard text.range(of: target.original, options: [], range: after).location == NSNotFound else { return nil }
            start = first.location
        }
        return collab.anchor(target.fileId, start: start, end: start + length)
    }

    /// Leaves the block that was being edited. A live edit has nothing to give up: what was typed is in the file.
    func cancelEdit() {
        let wasLive = editAnchor != nil
        if let editing, let anchor = editAnchor {
            collab.cursor(editing.fileId, anchor: nil, head: nil)
            collab.release(editing.fileId, anchor)
        }
        editAnchor = nil
        editing = nil
        if let pendingFlow { flow = pendingFlow; self.pendingFlow = nil; if let pendingDrawn { drawn = pendingDrawn } }
        pendingDrawn = nil
        if wasLive { scheduleReflow() }
    }

    /// Writes what changed between the block as it was shown and as it was left, and nothing around it: the line
    /// breaks of the source outside the change stay as they are.
    ///
    /// The file may have changed on another device since it was read here, so the offsets are those of an older
    /// text. What is sent is therefore not the change alone but the change inside the text around it as it was
    /// read (the whole block and a little around it): the server writes it where that text stands
    /// now and refuses when that text itself was changed meanwhile. A bare insertion at an old offset would land
    /// in the wrong place without anyone noticing.
    func save(_ target: EditTarget, shown: String, edited: String) async throws {
        let before = shown as NSString
        let after = edited as NSString
        var prefix = 0
        while prefix < before.length, prefix < after.length, before.character(at: prefix) == after.character(at: prefix) { prefix += 1 }
        var suffix = 0
        while suffix < before.length - prefix, suffix < after.length - prefix,
              before.character(at: before.length - 1 - suffix) == after.character(at: after.length - 1 - suffix) { suffix += 1 }
        guard prefix + suffix < before.length || prefix + suffix < after.length else { cancelEdit(); return }
        // Never cut a surrogate pair in two.
        while prefix > 0, prefix < before.length, UTF16.isTrailSurrogate(before.character(at: prefix)) { prefix -= 1 }
        while suffix > 0, UTF16.isTrailSurrogate(before.character(at: before.length - suffix)) { suffix -= 1 }
        let middle = after.substring(with: NSRange(location: prefix, length: after.length - prefix - suffix))

        let base = target.base as NSString
        let changeStart = target.start + prefix
        let changeEnd = target.end - suffix
        let margin = 48
        var from = max(0, min(target.start, changeStart - margin))
        var to = min(base.length, max(target.end, changeEnd + margin))
        while from > 0, UTF16.isTrailSurrogate(base.character(at: from)) { from -= 1 }
        while to < base.length, UTF16.isTrailSurrogate(base.character(at: to)) { to += 1 }
        let expected = base.substring(with: NSRange(location: from, length: to - from))
        let text = base.substring(with: NSRange(location: from, length: changeStart - from)) + middle + base.substring(with: NSRange(location: changeEnd, length: to - changeEnd))
        do {
            try await api.raw("POST", "\(root)/files/\(target.fileId)/splice", json: ["start": from, "end": to, "expected": expected, "text": text])
        } catch {
            // Refused (the text was changed elsewhere meanwhile): what is on the server is read, and shown once the edit is left.
            await reload()
            throw error
        }
        editing = nil
        pendingFlow = nil
        pendingDrawn = nil
        await reload()
    }

    // MARK: Comments and proposals

    func comment(path: String, start: Int, end: Int, quote: String, content: String) async throws {
        guard let file = file(path) else { return }
        try await api.raw("POST", "\(root)/comments", json: ["fileId": file.id, "start": start, "end": end, "quote": String(quote.prefix(3900)), "content": content])
        await loadThreads()
    }

    func reply(_ thread: CommentThread, content: String) async throws {
        try await api.raw("POST", "\(root)/comments/\(thread.id)/replies", json: ["content": content])
        await loadThreads()
    }

    func resolve(_ thread: CommentThread, _ resolved: Bool) async throws {
        try await api.raw("PATCH", "\(root)/comments/\(thread.id)", json: ["resolved": resolved])
        await loadThreads()
    }

    func askAgent(about thread: CommentThread) async throws {
        try await api.raw("POST", "\(root)/comments/\(thread.id)/agent", json: [String: Any]())
        await loadAgent()
    }

    func decide(_ proposal: Proposal, accept: Bool) async throws {
        try await api.raw("POST", "\(root)/proposals/\(proposal.id)/\(accept ? "accept" : "reject")", json: ["hunk": "all"])
        await loadProposals()
        await reload()
    }

    /// The source of a block as it was read: what a comment on it quotes, so the server can find the block where it stands now.
    func source(of block: FlowBlock) -> String { slice(block.file, block.start, block.end) ?? "" }

    /// Open threads whose anchor lies in a block.
    func threads(in block: FlowBlock) -> [CommentThread] {
        openThreads.filter { thread in
            guard thread.path == block.file, let start = thread.start else { return false }
            return start >= block.start && start < max(block.end, block.start + 1)
        }
    }

    // MARK: Agent

    /// Tells the agent what the next message is about: the block picked on the page.
    func pointAgent(at block: FlowBlock) async {
        guard let text = (drawn[block.file] ?? texts[block.file]) as NSString?, let source = slice(block.file, block.start, block.end) else { return }
        let line = { (offset: Int) in text.substring(to: min(offset, text.length)).components(separatedBy: "\n").count }
        agentQuote = source
        _ = try? await api.raw("POST", "\(root)/agent/context", json: ["file": block.file, "line": line(block.start),
            "selection": ["file": block.file, "fromLine": line(block.start), "toLine": line(block.end), "text": String(source.prefix(19000))]])
    }

    func clearAgentPoint() async {
        agentQuote = nil
        _ = try? await api.raw("POST", "\(root)/agent/context", json: ["file": NSNull(), "line": NSNull(), "selection": NSNull()])
    }

    func send(_ text: String) async throws {
        try await api.raw("POST", "\(root)/agent/messages", json: ["text": text])
        agentQuote = nil
        if !agentReady { await loadAgent() }
    }

    func resetAgent() async throws {
        try await api.raw("DELETE", "\(root)/agent")
        await loadAgent()
    }

    func withdraw(_ request: AgentRequest) async throws {
        try await api.raw("DELETE", "\(root)/agent/requests/\(request.id)")
        await loadAgent()
    }
}
