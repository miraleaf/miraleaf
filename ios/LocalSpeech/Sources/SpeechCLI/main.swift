import Foundation
import LocalSpeech

// CLI 只读指定的本地音频。标准输出是带时间的 JSON，错误不含原文和文件路径。
guard CommandLine.arguments.count == 3 else { exit(2) }
do {
    let engine = LocalSpeech(folder: URL(fileURLWithPath: CommandLine.arguments[1]))
    let lines = try await engine.transcribe(URL(fileURLWithPath: CommandLine.arguments[2]))
    FileHandle.standardOutput.write(try JSONEncoder().encode(lines))
} catch { exit(1) }
