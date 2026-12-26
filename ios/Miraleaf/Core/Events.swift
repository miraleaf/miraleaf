import Foundation
import Observation

/// 每个登录会话共用一条个人事件流。只传失效信号，重新连接或返回前台时补读。
@MainActor @Observable
final class AccountEvents {
    private(set) var projects = 0
    private(set) var library = 0
    private(set) var libraryChat = 0
    private(set) var subscriptions = 0
    private var socket: EventSocket?
    private var pending = Set<String>()
    private var delivery: Task<Void, Never>?

    func start(_ api: API) {
        guard socket == nil else { return }
        socket = EventSocket(api: api, path: "/events/me", onOpen: { [weak self] in self?.catchUp() }) { [weak self] event in
            if let topic = event["type"] as? String { self?.enqueue(topic) }
        }
        socket?.start()
    }

    func catchUp() {
        for topic in ["projects", "library", "library-chat", "subscriptions"] { enqueue(topic) }
    }

    private func enqueue(_ topic: String) {
        pending.insert(topic)
        guard delivery == nil else { return }
        delivery = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(160))
            guard let self, !Task.isCancelled else { return }
            if pending.contains("projects") { projects += 1 }
            if pending.contains("library") { library += 1 }
            if pending.contains("library-chat") { libraryChat += 1 }
            if pending.contains("subscriptions") { subscriptions += 1 }
            pending.removeAll()
            delivery = nil
        }
    }

    func stop() {
        socket?.stop()
        socket = nil
        delivery?.cancel()
        delivery = nil
        pending.removeAll()
    }
}

/// One of the server's event sockets (`/events/me`, `/events/<project>`): JSON messages in, nothing out.
/// It opens again by itself; `onOpen` runs every time it does, so whoever listens reads its data again
/// (what changed while the socket was down was not announced).
@MainActor
final class EventSocket {
    private let api: API
    private let path: String
    private let onEvent: ([String: Any]) -> Void
    private let onOpen: () -> Void
    private var task: URLSessionWebSocketTask?
    private var loop: Task<Void, Never>?

    init(api: API, path: String, onOpen: @escaping () -> Void = {}, onEvent: @escaping ([String: Any]) -> Void) {
        self.api = api
        self.path = path
        self.onOpen = onOpen
        self.onEvent = onEvent
    }

    func start() {
        guard loop == nil else { return }
        loop = Task { [weak self] in
            var wait: UInt64 = 1
            while !Task.isCancelled {
                guard let self else { return }
                let task = self.api.sockets.webSocketTask(with: self.api.socketURL(self.path))
                self.task = task
                task.resume()
                var opened = false
                // The socket is open once a ping is answered or a message arrives, whichever is first. Reading starts at
                // once: a pong behind a message nobody reads is never reported (a project's socket opens with who is online).
                let markOpen = { @MainActor [weak self] in
                    guard !opened, let self, self.task === task else { return }
                    opened = true
                    wait = 1
                    #if DEBUG
                    NSLog("[events] %@ open", self.path)
                    #endif
                    self.onOpen()
                }
                task.sendPing { error in
                    if error == nil { Task { @MainActor in markOpen() } }
                }
                do {
                    while !Task.isCancelled {
                        let message = try await task.receive()
                        guard self.task === task, !Task.isCancelled else { break }
                        markOpen()
                        let data: Data
                        switch message {
                        case .string(let text): data = Data(text.utf8)
                        case .data(let bytes): data = bytes
                        @unknown default: continue
                        }
                        if let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] { self.onEvent(object) }
                    }
                } catch {
                    #if DEBUG
                    NSLog("[events] %@ %@ %@", self.path, opened ? "closed:" : "did not open:", error.localizedDescription)
                    #endif
                    task.cancel(with: .goingAway, reason: nil)
                }
                if Task.isCancelled { return }
                if !opened { wait = min(wait * 2, 30) }
                try? await Task.sleep(nanoseconds: wait * 1_000_000_000)
            }
        }
    }

    func stop() {
        loop?.cancel()
        loop = nil
        task?.cancel(with: .goingAway, reason: nil)
        task = nil
    }
}
