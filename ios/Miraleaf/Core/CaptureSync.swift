import CryptoKit
import Foundation
import Observation
import PDFKit

/// 每个服务器及账号各自保存设备偏好、待同步任务和待确认删除的任务。
@MainActor @Observable
final class CaptureSync {
    private struct Peer: Decodable { let recipient: String; let kinds: [String] }
    private struct Status: Decodable { let state: String; let received: Int; let failure: String? }
    private struct Returned: Decodable { let draft: Capture.Draft; let segments: [Capture.Segment] }
    private struct Job: Codable {
        var id = UUID().uuidString.lowercased()
        var secret = P256.KeyAgreement.PrivateKey().rawRepresentation
        var recipient: String?
        var state = "waiting"
        var baseline: Data
        var notes: String
        var style: String
        var progress = 0
    }
    private struct Queue: Codable {
        var enabled: Bool?
        var minutesAI: Bool?
        var jobs: [UUID: Job] = [:]
        var deletes: Set<String> = []
    }

    private let path: URL
    private let user: String
    private let block = 2 * 1024 * 1024
    private let base = "/api/captures"
    private var queue: Queue
    private var running = false
    private(set) var wake = 0
    var error: String?
    var minutesAI: Bool { queue.minutesAI == true }
    func setMinutesAI(_ value: Bool) { queue.minutesAI = value; persist() }
    var enabled: Bool { queue.enabled == true }
    var undecided: Bool { queue.enabled == nil }
    var pending: Bool { queue.jobs.values.contains(where: { $0.state != "failed" }) || !queue.deletes.isEmpty }

    init(folder: URL, user: String) {
        self.user = user
        path = folder.appending(path: "desktop-sync.plist")
        if FileManager.default.fileExists(atPath: path.path) {
            do { queue = try PropertyListDecoder().decode(Queue.self, from: Data(contentsOf: path)) }
            catch { queue = Queue(); self.error = error.localizedDescription }
        } else { queue = Queue() }
    }

    @discardableResult private func persist() -> Bool {
        do {
            try PropertyListEncoder().encode(queue).write(to: path, options: [.atomic, .completeFileProtection])
            return true
        } catch { self.error = error.localizedDescription; return false }
    }

    func setEnabled(_ enabled: Bool) {
        queue.enabled = enabled
        if !enabled {
            for job in queue.jobs.values where job.recipient != nil { queue.deletes.insert(job.id) }
            queue.jobs.removeAll()
        }
        persist()
        wake += 1
    }

    private func fingerprint(_ entry: Capture) -> Data {
        let data = [entry.text, entry.transcriptText, entry.result?.content ?? ""].joined(separator: "\u{0}")
        return Data(SHA256.hash(data: Data(data.utf8)))
    }

    func enqueue(_ entry: Capture) {
        guard enabled, entry.kind != .note else { return }
        if let old = queue.jobs[entry.id], old.recipient != nil { queue.deletes.insert(old.id) }
        queue.jobs[entry.id] = Job(baseline: fingerprint(entry), notes: entry.text, style: entry.result?.style ?? "meeting")
        persist()
        wake += 1
    }

    func cancel(_ id: UUID) {
        guard let job = queue.jobs.removeValue(forKey: id) else { return }
        if job.recipient != nil { queue.deletes.insert(job.id) }
        persist()
        wake += 1
    }

    func state(_ id: UUID) -> String? { queue.jobs[id]?.state }
    func message(_ id: UUID) -> String? {
        guard let job = queue.jobs[id] else { return nil }
        switch job.state {
        case "waiting": return String(localized: "Waiting for a desktop with local tools")
        case "uploading": return String(localized: "Sending encrypted capture") + " · \(job.progress)%"
        case "queued": return String(localized: "Waiting for desktop processing")
        case "processing": return String(localized: "Processing on desktop")
        case "failed": return String(localized: "Desktop could not process this capture")
        case "offline": return String(localized: "Sync paused. Retrying automatically.")
        default: return nil
        }
    }

    /// 短暂离线或系统挂起时保留任务。只有成功保存返回稿后才确认清理服务端副本。
    func flush(_ inbox: Inbox, api: API) async {
        guard pending, !running else { return }
        running = true
        defer { running = false }
        do {
            let me: Me = try await api.get("/api/me")
            guard me.user?.id == user, me.csrf == api.csrf else { return }
            for id in queue.deletes {
                try Task.checkCancellation()
                do {
                    try await api.raw("DELETE", base + "/" + id)
                    queue.deletes.remove(id)
                    persist()
                } catch { continue }
            }
            for (id, job) in queue.jobs where job.state != "failed" {
                guard let entry = inbox.entries.first(where: { $0.id == id }) else { continue }
                do {
                    try await exchange(entry, job, inbox, api)
                } catch {
                    guard !Task.isCancelled, queue.jobs[id]?.id == job.id else { continue }
                    if let problem = error as? APIError, problem.status == 404, job.recipient != nil {
                        // 中转副本过期后使用新的密钥和任务号。保留最初的版本基线。
                        queue.jobs[id] = Job(baseline: job.baseline, notes: job.notes, style: job.style)
                    } else if error is URLError || (error as? APIError).map({ $0.status >= 500 || $0.status == 401 || $0.status == 429 }) == true {
                        queue.jobs[id]?.state = "offline"
                    } else { queue.jobs[id]?.state = "failed" }
                    persist()
                }
            }
        } catch {
            if !Task.isCancelled {
                for (id, job) in queue.jobs where job.state != "failed" { queue.jobs[id]?.state = "offline" }
            }
        }
    }

    private func exchange(_ entry: Capture, _ job: Job, _ inbox: Inbox, _ api: API) async throws {
        let id = entry.id
        let invalid = APIError(status: 422, message: String(localized: "Could not open"))
        func current() throws {
            try Task.checkCancellation()
            guard queue.jobs[id]?.id == job.id else { throw CancellationError() }
        }
        try current()
        guard entry.receivedJob != job.id else { cancel(id); return }
        let route = base + "/" + job.id
        let recipient: String
        if let existing = job.recipient { recipient = existing }
        else {
            let peers: [Peer] = try await api.get(base + "/desktops")
            try current()
            guard let peer = peers.first(where: { $0.kinds.contains(entry.kind.rawValue) }) else {
                queue.jobs[id]?.state = "waiting"
                return
            }
            recipient = peer.recipient
            queue.jobs[id]?.recipient = recipient
            guard persist() else { throw invalid }
        }
        guard let data = Data(base64Encoded: recipient) else { throw invalid }
        let local = try P256.KeyAgreement.PrivateKey(rawRepresentation: job.secret)
        let peer = try P256.KeyAgreement.PublicKey(x963Representation: data)
        let key = try local.sharedSecretFromKeyAgreement(with: peer).hkdfDerivedSymmetricKey(using: SHA256.self,
            salt: Data(job.id.utf8), sharedInfo: Data("Miraleaf capture v1".utf8), outputByteCount: 32)
        let files = entry.document ? [inbox.asset(entry)] : inbox.clips(entry)
        guard !files.isEmpty else { throw invalid }
        let sizes = try files.map { try $0.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0 }
        guard sizes.allSatisfy({ $0 > 0 }) else { throw invalid }
        let count = sizes.reduce(1) { $0 + ($1 + block - 1) / block }
        func context(_ part: String) -> Data { Data("\(job.id)/\(entry.kind.rawValue)/\(count)/\(part)".utf8) }
        var status: Status
        if ["queued","processing"].contains(job.state) {
            status = try await api.get(route)
        } else {
            status = try await api.send("POST", route, [
                "recipient": recipient, "sender": local.publicKey.x963Representation.base64EncodedString(),
                "kind": entry.kind.rawValue, "parts": count,
            ] as [String: Any])
        }
        try current()
        if status.state == "uploading" {
            var index = 0
            func upload(_ bytes: Data) async throws {
                try current()
                guard let sealed = try AES.GCM.seal(bytes, using: key, authenticating: context(String(index))).combined else { throw invalid }
                status = try await api.capturePart(route + "/parts/\(index)", bytes: sealed)
                try current()
                queue.jobs[id]?.state = status.state
                queue.jobs[id]?.progress = 100 * status.received / count
            }
            if status.received == 0 {
                let pages = entry.kind == .pdf ? PDFDocument(url: files[0])?.pageCount ?? 1 : 1
                var meta: [String: Any] = ["sizes": sizes, "pages": pages, "notes": job.notes, "style": job.style,
                    "language": Locale.preferredLanguages.first?.hasPrefix("zh") == true ? "zh" : "en"]
                if let language = entry.speechLanguage { meta["speechLanguage"] = language }
                try await upload(JSONSerialization.data(withJSONObject: meta))
            }
            index = 1
            for (file,size) in zip(files,sizes) {
                let pieces = (size + block - 1) / block
                if index + pieces <= status.received { index += pieces; continue }
                let stream = try FileHandle(forReadingFrom: file)
                defer { try? stream.close() }
                for offset in stride(from: 0, to: size, by: block) {
                    if index >= status.received {
                        try stream.seek(toOffset: UInt64(offset))
                        let n = min(block, size-offset)
                        guard let bytes = try stream.read(upToCount: n), bytes.count == n else { throw invalid }
                        try await upload(bytes)
                    }
                    index += 1
                }
            }
        }
        try current()
        queue.jobs[id]?.state = status.state
        if status.state != job.state { persist() }
        guard status.state == "done" else { return }
        let encrypted = try await api.data(route + "/result")
        try current()
        let decoded = try AES.GCM.open(AES.GCM.SealedBox(combined: encrypted), using: key, authenticating: context("result"))
        let result = try JSONDecoder().decode(Returned.self, from: decoded)
        guard var saved = inbox.entries.first(where: { $0.id == id }), !result.draft.content.isEmpty else { throw invalid }
        // 未修改的草稿自动更新。同步期间用户做过修改的，保留两份，等待校对。
        let unchanged = fingerprint(saved) == job.baseline
        var returned: [String: Capture.Segment]?
        if entry.kind == .audio {
            guard files.count == result.segments.count else { throw invalid }
            // 逐字稿和纪要成对采纳。保留跨文件的连读和静音段，不把旧识别结果混入新稿。
            returned = Dictionary(uniqueKeysWithValues: zip(files,result.segments).map { ($0.lastPathComponent, $1) })
            saved.liveLocale = nil
        }
        saved.receiveDraft(result.draft, unchanged: unchanged, segments: returned)
        saved.receivedJob = job.id
        try inbox.save(saved)
        cancel(id)
        do {
            try await api.raw("DELETE", route)
            queue.deletes.remove(job.id)
            persist()
        } catch { /* 本地返回稿已经落盘，下一次补发确认。 */ }
    }
}
