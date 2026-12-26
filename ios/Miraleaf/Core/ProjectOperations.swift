import CryptoKit
import Foundation

struct DesktopBuild: Decodable {
    struct Issue: Decodable {
        let level: String
        let file: String?
        let line: Int?
        let message: String
    }
    let id: String
    let status: String
    let pages: Int?
    let created: String?
    let issues: [Issue]
}

struct ProjectInvitation: Decodable {
    let name: String
    let inviter: String
    let role: String
}

extension API {
    func projectInviteToken(_ link: String) -> String? {
        shareToken(link, route: "invite")
    }

    func previewProjectInvitation(_ token: String) async throws -> ProjectInvitation {
        try await get("/api/invites/\(token)")
    }

    func acceptProjectInvitation(_ token: String) async throws -> String {
        struct Joined: Decodable { let projectId: String }
        let joined: Joined = try await send("POST", "/api/invites/\(token)/accept")
        return joined.projectId
    }

    func desktopBuild(_ project: String) async throws -> DesktopBuild {
        try await send("POST", "/api/projects/\(project)/build", timeout: 135)
    }

    func askForBuildFix(_ project: String, build: DesktopBuild, builtin: Bool) async throws {
        try await raw("POST", "/api/projects/\(project)/agent/compile-fix",
                      json: ["buildId": build.id, "target": builtin ? "builtin" : "queue"])
    }

    /// 按同一快照写入临时文件，导出中断或版本变化时清理未完成的文件。
    func downloadWord(_ project: String, to file: URL) async throws -> JSON {
        struct Chunk: Decodable {
            struct Resource: Decodable { let blob: Data }
            let offset: Int
            let size: Int
            let sha256: String
            let next_offset: Int?
            let resource: Resource
            let report: JSON?
        }
        let manager = FileManager.default
        let partial = file.deletingLastPathComponent().appending(path: UUID().uuidString + ".partial")
        try Data().write(to: partial, options: [.completeFileProtection])
        defer { try? manager.removeItem(at: partial) }
        let output = try FileHandle(forWritingTo: partial)
        defer { try? output.close() }
        var offset = 0
        var expected: String?
        var size: Int?
        var digest = SHA256()
        var report = JSON.null
        let invalid = APIError(status: 0, message: String(localized: "The export was incomplete. Please try again."))
        while true {
            var request: [String: Any] = ["offset": offset]
            if let expected { request["sha256"] = expected }
            let chunk: Chunk = try await send("POST", "/api/projects/\(project)/docx", request, timeout: 45)
            try Task.checkCancellation()
            if expected == nil {
                expected = chunk.sha256
                size = chunk.size
                report = chunk.report ?? .null
            }
            let bytes = chunk.resource.blob
            let end = offset + bytes.count
            guard chunk.sha256 == expected, chunk.size == size, chunk.offset == offset,
                  !bytes.isEmpty, end <= chunk.size, chunk.next_offset == (end < chunk.size ? end : nil) else { throw invalid }
            try output.write(contentsOf: bytes)
            digest.update(data: bytes)
            guard let next = chunk.next_offset else { break }
            offset = next
        }
        let received = digest.finalize().map { String(format: "%02x", $0) }.joined()
        guard received == expected else { throw invalid }
        try output.close()
        try manager.moveItem(at: partial, to: file)
        return report
    }
}
