import CryptoKit
import Foundation
import Observation
import PDFKit

/// Originals and drafts are private to this server/account. Only UUIDs become file names.
struct Capture: Codable, Identifiable, Hashable {
    enum Kind: String, Codable { case note, pdf, photo, audio }
    let id: UUID
    let created: Date
    let kind: Kind
    var title: String
    var text: String
    var libraryID: String?

    // 分段以录音文件名为键，补转只替换同一段，手写笔记和原始识别结果分别保存。
    struct Segment: Codable, Hashable {
        var start: Double
        var text: String
        var complete: Bool
        var cues: [Cue]?
        var lines: [Cue] { cues ?? [Cue(start: start, text: text)] }

        // 按语音框架的实际时间切分。使用原字符串的 UTF-16 位置，保留标点和中英文空格。
        mutating func split(at positions: [(offset: Int, time: Double)], durations: [Double] = [], length: Double? = nil) {
            let source = text as NSString
            var offset = 0
            var time = 0.0
            var lastEnd = 0.0
            var rows = [Cue]()
            for (index,point) in positions.enumerated() where point.offset >= offset && point.offset < source.length && point.time.isFinite && point.time >= time {
                let pause = lastEnd > 0 && point.time - lastEnd >= 1.15
                if durations.indices.contains(index), durations[index] > 0 {
                    lastEnd = max(lastEnd, point.time + durations[index])
                }
                if point.offset == 0 { time = point.time; continue }
                guard pause || point.time - time >= 3 else { continue }
                let quote = source.substring(with: NSRange(location: offset, length: point.offset - offset))
                    .trimmingCharacters(in: .whitespacesAndNewlines)
                guard !quote.isEmpty, pause || point.time - time >= 12 || "。？！.!?".contains(quote.last!) else { continue }
                rows.append(Cue(start: start + time, text: quote))
                offset = point.offset
                time = point.time
            }
            let tail = source.substring(from: offset).trimmingCharacters(in: .whitespacesAndNewlines)
            if !tail.isEmpty { rows.append(Cue(start: start + time, text: tail)) }
            if !rows.isEmpty { cues = rows }
            // 识别服务可能在长停顿处提前返回 final。保留已有文字，交给文件补转。
            if let length, lastEnd > 0, length - lastEnd > max(15, length * 0.4) { complete = false }
        }
    }
    struct Cue: Codable, Hashable {
        var start: Double
        var text: String
        var stamp: String {
            let t = max(0, Int(start))
            return (t >= 3600 ? "\(t / 3600):" : "") + String(format: "%02d:%02d", t / 60 % 60, t % 60)
        }
    }
    struct Draft: Codable, Hashable {
        var content: String
        var original: String
        var review: [String] = []
        var formulas = 0
        var enhanced = 0
        var style: String?
        var incomplete: Bool?
        var automaticPartial: Bool?
    }
    var liveLocale: String?
    var speechLocale: String?
    var speechLanguage: String? { (speechLocale ?? liveLocale)?.split(separator: "-").first.map(String.init) }
    var transcript: [String: Segment]?
    var result: Draft?
    var receivedJob: String?
    var alternate: Draft?
    var alternateTranscript: [String: Segment]?
    // 只有系统生成且未经校对的残稿能自动补全，手动整理或编辑后的版本一律保留。
    var canRefreshDraft: Bool {
        result == nil || (kind == .audio && result?.incomplete == true && result?.automaticPartial == true)
    }
    mutating func receiveDraft(_ draft: Draft, unchanged: Bool, segments: [String: Segment]? = nil) {
        if unchanged && canRefreshDraft {
            result = draft
            if let segments { transcript = segments }
        } else {
            alternate = draft
            alternateTranscript = segments
        }
    }
    var transcriptText: String {
        (transcript ?? [:]).sorted { $0.key < $1.key }.flatMap { $0.value.lines }.map { "[\($0.stamp)] " + $0.text }.joined(separator: "\n")
    }
    var sourceText: String {
        [text, transcriptText].filter { !$0.isEmpty }.joined(separator: "\n\n").trimmingCharacters(in: .whitespacesAndNewlines)
    }
    // 只用本人输入的标题和笔记提示专有名词，不把猜测或模型生成文字写回逐字稿。
    static func speechHints(title: String, notes: String) -> [String] {
        let name = title.components(separatedBy: " · ").count == 1 ? title : ""
        let input = name + "\n" + notes.prefix(3000)
        var seen = Set<String>()
        return Array(input.components(separatedBy: CharacterSet(charactersIn: "，,、。！？；;：:\n\t[]【】"))
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { (2...32).contains($0.count) && $0.rangeOfCharacter(from: .letters) != nil && seen.insert($0).inserted }
            .prefix(32))
    }
    var document: Bool { kind == .photo || kind == .pdf }
    var resultSuffix: String { document ? "tex" : "md" }
    var resultBody: String? {
        guard document, let content = result?.content else { return nil }
        if let begin = content.range(of: "\\begin{document}"),
           let end = content.range(of: "\\end{document}", range: begin.upperBound..<content.endIndex) {
            return String(content[begin.upperBound..<end.lowerBound]).trimmingCharacters(in: .whitespacesAndNewlines)
        }
        return content
    }

    init(_ kind: Kind, title: String, text: String = "") {
        self.id = UUID()
        self.created = Date()
        self.kind = kind
        self.title = title
        self.text = text
    }

    var suffix: String {
        switch kind {
        case .note: "txt"
        case .audio: "m4a"
        case .photo: "jpg"
        case .pdf: "pdf"
        }
    }
    var stem: String { "capture-" + id.uuidString.lowercased().prefix(12) }
    var trimmed: String { (result?.content ?? sourceText).trimmingCharacters(in: .whitespacesAndNewlines) }

    // Title-only items are merged by the server. Keep independent captures distinct, even on retries.
    var libraryTitle: String {
        let name = title.trimmingCharacters(in: .whitespacesAndNewlines)
        return "\(String(name.prefix(85))) · \(id.uuidString.replacingOccurrences(of: "-", with: "").prefix(12))"
    }

    var latex: String {
        let special: [Character: String] = ["\\": "\\textbackslash{}", "~": "\\textasciitilde{}", "^": "\\textasciicircum{}"]
        let value = document ? (result?.original ?? trimmed) : trimmed
        return value.map { special[$0] ?? ("#$%&_{}".contains($0) ? "\\" + String($0) : String($0)) }.joined()
    }
}

@MainActor @Observable
final class Inbox {
    private let folder: URL
    let sync: CaptureSync
    private(set) var entries: [Capture] = []
    var error: String?

    init(server: URL, user: String, root: URL = URL.applicationSupportDirectory) {
        let key = SHA256.hash(data: Data("\(server.absoluteString)\n\(user)".utf8)).map { String(format: "%02x", $0) }.joined()
        folder = root.appending(path: "Captures/\(key)", directoryHint: .isDirectory)
        sync = CaptureSync(folder: folder, user: user)
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            for url in try FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil) where url.pathExtension == "json" {
                do {
                    let decoded = try JSONDecoder().decode(Capture.self, from: Data(contentsOf: url))
                    if decoded.id.uuidString == url.deletingPathExtension().lastPathComponent { entries.append(decoded) }
                } catch { self.error = error.localizedDescription }
            }
            entries.sort { $0.created > $1.created }
        } catch { self.error = error.localizedDescription }
    }

    func asset(_ entry: Capture) -> URL { folder.appending(path: "\(entry.id).\(entry.suffix)") }
    /// A private PDF attachment is scoped to an account and immutable item ID, even after a metadata edit.
    func attachment(_ item: LibraryItem) -> URL {
        let key = SHA256.hash(data: Data(item.id.utf8)).map { String(format: "%02x", $0) }.joined()
        return folder.appending(path: "paper-\(key).pdf")
    }

    func recordingFolder(_ entry: Capture) -> URL { folder.appending(path: "\(entry.id).parts", directoryHint: .isDirectory) }

    func clips(_ entry: Capture) -> [URL] {
        let files = (try? FileManager.default.contentsOfDirectory(at: recordingFolder(entry), includingPropertiesForKeys: nil)) ?? []
        let parts = files.filter { $0.pathExtension == "m4a" }.sorted { $0.lastPathComponent < $1.lastPathComponent }
        if parts.isEmpty && FileManager.default.fileExists(atPath: asset(entry).path) { return [asset(entry)] }
        return parts
    }

    private func metadata(_ entry: Capture) -> URL { folder.appending(path: "\(entry.id).json") }

    func save(_ entry: Capture) throws {
        // A recording can checkpoint its markers after the screen locks.
        let protection: Data.WritingOptions = entry.kind == .audio ? .completeFileProtectionUnlessOpen : .completeFileProtection
        try JSONEncoder().encode(entry).write(to: metadata(entry), options: [.atomic, protection])
        if let index = entries.firstIndex(where: { $0.id == entry.id }) { entries[index] = entry }
        else { entries.insert(entry, at: 0) }
    }

    func remove(_ entry: Capture) throws {
        let manager = FileManager.default
        if manager.fileExists(atPath: asset(entry).path) { try manager.removeItem(at: asset(entry)) }
        if entry.kind == .audio && manager.fileExists(atPath: recordingFolder(entry).path) {
            try manager.removeItem(at: recordingFolder(entry))
        }
        try manager.removeItem(at: metadata(entry))
        sync.cancel(entry.id)
        entries.removeAll { $0.id == entry.id }
    }
}

extension API {
    func fileNote(_ entry: Capture) async throws -> LibraryItem {
        let home: LibraryHome = try await get("/api/library")
        struct Filed: Decodable { let item: LibraryItem }
        let result: Filed = try await send("POST", "/api/library/collections/\(home.personal)/items",
            ["kind": "note", "title": entry.libraryTitle, "note": entry.trimmed, "capturedAt": entry.created.ISO8601Format()])
        return result.item
    }
}

/// 仅导出这一次采集。按原来的 55 秒分段复制，长会议无需先把音频拼进内存。
extension Inbox {
    func handoff(_ entry: Capture, to folder: URL, originals: Bool) async throws -> String {
        let files = entry.kind == .audio ? clips(entry) : entry.document ? [asset(entry)] : []
        return try await Task.detached(priority: .utility) {
            let access = folder.startAccessingSecurityScopedResource()
            defer { if access { folder.stopAccessingSecurityScopedResource() } }
            let name = "capture-" + entry.id.uuidString.replacingOccurrences(of: "-", with: "").prefix(12).lowercased() + "-" + UUID().uuidString.prefix(8).lowercased()
            let destination = folder.appending(path: name, directoryHint: .isDirectory)
            let manager = FileManager.default
            try manager.createDirectory(at: destination, withIntermediateDirectories: false)
            do {
                var manifest: [String: Any] = ["version": 1, "kind": entry.kind.rawValue, "title": entry.title]
                if originals {
                    guard !files.isEmpty else { throw APIError(status: 0, message: String(localized: "Could not open")) }
                    for (i, file) in files.enumerated() {
                        try Task.checkCancellation()
                        let key = entry.kind == .audio ? String(format: "%08d.m4a", i) : "source." + entry.suffix
                        try manager.copyItem(at: file, to: destination.appending(path: key))
                    }
                    manifest["parts"] = files.count
                    if let language = entry.speechLanguage { manifest["speechLanguage"] = language }
                    if entry.kind == .pdf { manifest["pages"] = PDFDocument(url: files[0])?.pageCount }
                }
                let raw = entry.document ? [entry.text, entry.result?.original ?? ""].joined(separator: "\n\n") : entry.sourceText
                if !raw.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                    try Data(raw.utf8).write(to: destination.appending(path: "source.txt"), options: .atomic)
                }
                if let result = entry.result {
                    try Data(result.content.utf8).write(to: destination.appending(path: "draft." + entry.resultSuffix), options: .atomic)
                }
                // 最后写清单。传输中断的目录不会出现在 MCP 待处理列表中。
                try JSONSerialization.data(withJSONObject: manifest).write(to: destination.appending(path: "capture.json"), options: .atomic)
                return name
            } catch {
                try? manager.removeItem(at: destination)
                throw error
            }
        }.value
    }
}
