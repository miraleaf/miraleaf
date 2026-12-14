import Foundation
import JavaScriptCore
import Observation

/// Loads the shared JavaScript (prelude.js, then core.js) into a context: what JavaScriptCore lacks of a browser first.
enum JSBundle {
    static func load(into context: JSContext) throws {
        guard let preludeURL = Bundle.main.url(forResource: "prelude", withExtension: "js"), let prelude = try? String(contentsOf: preludeURL, encoding: .utf8),
              let coreURL = Bundle.main.url(forResource: "core", withExtension: "js"), let core = try? String(contentsOf: coreURL, encoding: .utf8) else {
            throw APIError(status: 0, message: "core.js is missing from the app: run `node ios/build-core.mjs` and build again")
        }
        let random: @convention(block) (Int) -> [Int] = { count in
            var bytes = [UInt8](repeating: 0, count: max(0, count))
            _ = SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes)
            return bytes.map(Int.init)
        }
        context.setObject(random, forKeyedSubscript: "__random" as NSString)
        context.evaluateScript(prelude)
        context.evaluateScript(core)
    }
}

/// Someone else in a file: who, in which colour (the web app's, by user id), and where their caret stands.
struct Peer: Identifiable, Hashable {
    let client: Int
    let userId: String
    let name: String
    let color: String
    let anchor: Int?
    let head: Int?
    var id: Int { client }
}

/// The app as one more editor of a project's text files: for each file the same Yjs document the web app's editor
/// keeps (ios/core/collab.js, in a JavaScript context of its own on the main thread) on the file's collaboration
/// socket. Every letter typed elsewhere arrives as it is typed; what is typed here goes out at once and merges.
///
/// The document lives on the main thread on purpose: a text view and its document change together, in one step,
/// so an offset counted in the one is an offset in the other.
@MainActor
@Observable
final class CollabHub {
    private let api: API
    private let user: User
    @ObservationIgnored private var context: JSContext?
    @ObservationIgnored private var links: [String: Task<Void, Never>] = [:]
    @ObservationIgnored private var sockets: [String: URLSessionWebSocketTask] = [:]
    @ObservationIgnored private var held: [String: [String]] = [:]
    @ObservationIgnored private var renewing: Task<Void, Never>?
    /// A file's text changed from elsewhere: `(fileId, text)`.
    @ObservationIgnored var onText: ((String, String) -> Void)?

    /// Files that have a document here: in step with the server at least once, and kept while the socket is down
    /// (what is typed meanwhile goes out when it comes back, as in the web's editor).
    private(set) var live: Set<String> = []
    /// Files whose socket is in step with the server now.
    private(set) var online: Set<String> = []
    private(set) var peers: [String: [Peer]] = [:]

    init(api: API, user: User) {
        self.api = api
        self.user = user
    }

    private func call(_ name: String, _ arguments: Any...) -> Any? {
        if context == nil {
            let made = JSContext()!
            #if DEBUG
            made.exceptionHandler = { _, exception in NSLog("[collab] JavaScript: %@", exception?.toString() ?? "?") }
            #endif
            do { try JSBundle.load(into: made) } catch { NSLog("[collab] %@", error.localizedDescription) }
            context = made
        }
        guard let data = try? JSONSerialization.data(withJSONObject: arguments), let json = String(data: data, encoding: .utf8),
              let result = context?.objectForKeyedSubscript("MiraleafCollab")?.invokeMethod("call", withArguments: [name, json]), result.isString,
              let text = result.toString(), let parsed = try? JSONSerialization.jsonObject(with: Data(text.utf8), options: [.fragmentsAllowed]) else { return nil }
        return parsed
    }

    private func send(_ fileId: String, _ messages: Any?) {
        guard let socket = sockets[fileId], let list = messages as? [String] else { return }
        for message in list { if let data = Data(base64Encoded: message) { socket.send(.data(data)) { _ in } } }
    }

    /// Keeps a socket on each of these files (and on no other).
    func open(_ fileIds: [String]) {
        for fileId in links.keys where !fileIds.contains(fileId) { close(fileId) }
        for fileId in fileIds where links[fileId] == nil { connect(fileId) }
        if renewing == nil {
            // Said again every quarter of a minute, or the others take this client for gone.
            renewing = Task { [weak self] in
                while !Task.isCancelled {
                    try? await Task.sleep(nanoseconds: 15_000_000_000)
                    guard let self else { return }
                    for fileId in self.live { self.send(fileId, self.call("renew", fileId)) }
                }
            }
        }
    }

    /// One more file (the one opened in the editor), beside those already kept.
    func ensure(_ fileId: String) { if links[fileId] == nil { connect(fileId) } }

    private func connect(_ fileId: String) {
        links[fileId] = Task { [weak self] in
            var wait: UInt64 = 1
            while !Task.isCancelled {
                guard let self else { return }
                // The document first: the server speaks as soon as the socket opens.
                let hello = self.call("open", fileId, ["id": self.user.id, "name": self.user.name])
                let socket = self.api.sockets.webSocketTask(with: self.api.socketURL("/collab/\(fileId)"))
                self.sockets[fileId] = socket
                socket.resume()
                self.send(fileId, hello)
                do {
                    while !Task.isCancelled {
                        let message = try await socket.receive()
                        // The same file may have been closed and reopened while awaiting a frame.
                        guard self.sockets[fileId] === socket else { return }
                        guard case .data(let data) = message else { continue }
                        wait = 1
                        if self.held[fileId] != nil { self.held[fileId]?.append(data.base64EncodedString()) } else { self.receive(fileId, data.base64EncodedString()) }
                    }
                } catch {
                    #if DEBUG
                    NSLog("[collab] %@ closed: %@", fileId, error.localizedDescription)
                    #endif
                    socket.cancel(with: .goingAway, reason: nil)
                }
                // A cancelled receive can finish after the new link has already started.
                guard self.sockets[fileId] === socket else { return }
                self.online.remove(fileId)
                self.peers[fileId] = nil
                self.sockets[fileId] = nil
                if Task.isCancelled { return }
                _ = self.call("offline", fileId)
                wait = min(wait * 2, 20)
                try? await Task.sleep(nanoseconds: wait * 1_000_000_000)
            }
        }
    }

    private func receive(_ fileId: String, _ message: String) {
        guard let result = call("receive", fileId, message) as? [String: Any] else {
            #if DEBUG
            NSLog("[collab] %@ receive gave nothing", fileId)
            #endif
            return
        }
        send(fileId, result["send"])
        #if DEBUG
        if result["synced"] as? Bool == true, !online.contains(fileId) { NSLog("[collab] %@ in step", fileId) }
        #endif
        if result["synced"] as? Bool == true { live.insert(fileId); online.insert(fileId) }
        if result["peers"] as? Bool == true { readPeers(fileId) }
        if result["changed"] as? Bool == true, let text = result["text"] as? String {
            // A caret of someone else moves with the text before it.
            if !(peers[fileId] ?? []).isEmpty { readPeers(fileId) }
            onText?(fileId, text)
        }
    }

    private func readPeers(_ fileId: String) {
        let list = (call("peers", fileId) as? [[String: Any]] ?? []).map { peer in
            Peer(client: peer["client"] as? Int ?? 0, userId: peer["id"] as? String ?? "", name: peer["name"] as? String ?? "", color: peer["color"] as? String ?? "#3b3fa6",
                 anchor: peer["anchor"] as? Int, head: peer["head"] as? Int)
        }
        if peers[fileId] != list { peers[fileId] = list }
    }

    /// The file's text as its document has it, once in step.
    func text(_ fileId: String) -> String? { live.contains(fileId) ? call("text", fileId) as? String : nil }

    /// Typed here: `remove` UTF-16 units deleted at `start`, `insert` put there. Sent at once.
    func edit(_ fileId: String, start: Int, remove: Int, insert: String) {
        guard live.contains(fileId) else { return }
        send(fileId, call("edit", fileId, start, remove, insert))
    }

    /// Where the caret or the selection is here, for the others to draw; nil when the editor is left.
    func cursor(_ fileId: String, anchor: Int?, head: Int?) {
        guard live.contains(fileId) else { return }
        send(fileId, call("cursor", fileId, anchor ?? NSNull(), head ?? NSNull()))
    }

    /// A stretch of a file edited as a block (a paragraph of the Visual page), kept as places in the document: it stays
    /// that paragraph while letters come and go before it and inside it. Nil when the file is not in step.
    func anchor(_ fileId: String, start: Int, end: Int) -> Int? {
        guard live.contains(fileId) else { return nil }
        return call("anchor", fileId, start, end) as? Int
    }

    /// Where that stretch is now.
    func range(_ fileId: String, _ anchor: Int) -> NSRange? {
        guard live.contains(fileId), let found = call("range", fileId, anchor) as? [String: Any],
              let start = found["start"] as? Int, let end = found["end"] as? Int else { return nil }
        return NSRange(location: start, length: end - start)
    }

    func release(_ fileId: String, _ anchor: Int) { _ = call("release", fileId, anchor) }

    /// While an input method composes (Pinyin before the characters are chosen), what arrives waits: the text view
    /// must not change under the composition, and what was composed is sent first when it ends.
    func hold(_ fileId: String, _ on: Bool) {
        if on { if held[fileId] == nil { held[fileId] = [] }; return }
        let waiting = held.removeValue(forKey: fileId) ?? []
        for message in waiting { receive(fileId, message) }
    }

    private func close(_ fileId: String) {
        send(fileId, call("close", fileId))
        links[fileId]?.cancel()
        links[fileId] = nil
        sockets[fileId]?.cancel(with: .goingAway, reason: nil)
        sockets[fileId] = nil
        live.remove(fileId)
        online.remove(fileId)
        peers[fileId] = nil
        held[fileId] = nil
    }

    func closeAll() {
        for fileId in Array(links.keys) { close(fileId) }
        renewing?.cancel()
        renewing = nil
    }
}
