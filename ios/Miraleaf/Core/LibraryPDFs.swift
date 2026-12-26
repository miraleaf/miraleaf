import CryptoKit
import Foundation
import Observation
import PDFKit

/// 文献附件按服务器和账号隔离。沿用旧目录，也能读取已关联到文献的扫描 PDF。
@MainActor @Observable
final class LibraryPDFs {
    private let folder: URL
    private(set) var linkedPDFs: [String: URL] = [:]

    init(server: URL, user: String, root: URL = .applicationSupportDirectory) {
        let key = Self.digest("\(server.absoluteString)\n\(user)")
        folder = root.appending(path: "Captures/\(key)", directoryHint: .isDirectory)
    }

    func attachment(_ item: LibraryItem) -> URL {
        folder.appending(path: "paper-\(Self.digest(item.id)).pdf")
    }

    func attachedPDF(_ item: LibraryItem) -> URL? {
        let url = attachment(item)
        return FileManager.default.fileExists(atPath: url.path) ? url : nil
    }

    func loadLinkedPDFs() async {
        let folder = folder
        linkedPDFs = await Task.detached(priority: .utility) {
            struct Link: Decodable {
                let id: UUID
                let kind: String
                let libraryID: String?
                let created: Date
            }
            let files = (try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)) ?? []
            let decoder = JSONDecoder()
            var newest: [String: (url: URL, created: Date)] = [:]
            for file in files where file.pathExtension == "pdf" {
                let name = file.deletingPathExtension().lastPathComponent
                guard let id = UUID(uuidString: name) else { continue }
                let metadata = file.deletingPathExtension().appendingPathExtension("json")
                guard let bytes = try? Data(contentsOf: metadata),
                      let link = try? decoder.decode(Link.self, from: bytes),
                      link.id == id, link.kind == "pdf", let item = link.libraryID else { continue }
                if let previous = newest[item], previous.created >= link.created { continue }
                newest[item] = (file, link.created)
            }
            return newest.mapValues(\.url)
        }.value
    }

    func attach(_ bytes: Data, to item: LibraryItem) async throws {
        let target = attachment(item)
        let folder = folder
        try await Task.detached(priority: .userInitiated) {
            guard let document = PDFDocument(data: bytes), !document.isLocked, document.pageCount > 0 else {
                throw APIError(status: 0, message: String(localized: "Could not open"))
            }
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            try bytes.write(to: target, options: [.atomic, .completeFileProtection])
        }.value
    }

    private static func digest(_ value: String) -> String {
        SHA256.hash(data: Data(value.utf8)).map { String(format: "%02x", $0) }.joined()
    }
}
