import Foundation
#if canImport(LocalSpeech)
import LocalSpeech

/// 模型为可重新下载的公共文件，不随采集箱备份，也不携带用户身份。
enum OfflineSpeech {
    static var folder: URL {
        URL.applicationSupportDirectory.appending(path: "speech/sensevoice-20240717", directoryHint: .isDirectory)
    }
    static var installed: Bool {
        LocalSpeech.files.allSatisfy { FileManager.default.fileExists(atPath: folder.appendingPathComponent($0.0).path) }
    }
    static func install() async throws {
        guard !installed else { return }
        let root = folder.deletingLastPathComponent()
        let stage = root.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: stage, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: stage) }
        var location = stage
        var options = URLResourceValues()
        options.isExcludedFromBackup = true
        try location.setResourceValues(options)
        let session = URLSession(configuration: .ephemeral)
        defer { session.invalidateAndCancel() }
        let base = "https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/2365baeacb507f821a0c8120fcee3d484dba7a07/"
        for (name, sha) in LocalSpeech.files {
            try Task.checkCancellation()
            let (file, response) = try await session.download(from: URL(string: base + name)!)
            defer { try? FileManager.default.removeItem(at: file) }
            guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.badServerResponse) }
            try LocalSpeech.verify(file, digest: sha)
            try FileManager.default.moveItem(at: file, to: stage.appendingPathComponent(name))
        }
        try Task.checkCancellation()
        if !installed { try FileManager.default.moveItem(at: stage, to: folder) }
    }
}
#endif
