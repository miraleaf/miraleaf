import Foundation

/// macOS 上使用正式的 iOS 收发代码。测试数据由 test/ios-desktop-capture.mjs 生成。
@main
struct RelayCheck {
    @MainActor static func main() async throws {
        let env = ProcessInfo.processInfo.environment
        let folder = URL(fileURLWithPath: CommandLine.arguments[2])
        let api = API(base: URL(string: CommandLine.arguments[1])!)
        try await api.raw("POST", "/api/auth/login", json: ["email": "flight-relay@example.test", "password": env["TEST_FLIGHT_PASS"]!])
        let me: Me = try await api.get("/api/me")
        let user = me.user!.id
        let inbox = Inbox(server: api.base, user: user, root: folder)
        precondition(inbox.sync.undecided && !inbox.sync.enabled)
        let scan = Capture(.pdf, title: "Wings")
        let voice = Capture(.audio, title: "Flight review")
        try FileManager.default.copyItem(at: folder.appending(path: "paper.pdf"), to: inbox.asset(scan))
        try inbox.save(scan)
        inbox.sync.enqueue(scan)
        precondition(!inbox.sync.pending)
        inbox.sync.setEnabled(true)
        inbox.sync.enqueue(scan)
        precondition(inbox.sync.pending)
        inbox.sync.cancel(scan.id)
        precondition(!inbox.sync.pending)
        inbox.sync.enqueue(scan)
        inbox.sync.setEnabled(false)
        inbox.sync.enqueue(scan)
        precondition(!inbox.sync.pending && !inbox.sync.undecided)
        inbox.sync.setEnabled(true)
        inbox.sync.enqueue(scan)
        if env["TEST_VOICE"] == "yes" {
            let parts = inbox.recordingFolder(voice)
            try FileManager.default.createDirectory(at: parts, withIntermediateDirectories: true)
            for index in 0..<3 {
                try FileManager.default.copyItem(at: folder.appending(path: index == 1 ? "quiet.m4a" : "audio.m4a"),
                    to: parts.appending(path: String(format: "%08d.m4a", index)))
            }
            try inbox.save(voice)
            inbox.sync.enqueue(voice)
        }
        await inbox.sync.flush(inbox, api: api)
        precondition(inbox.sync.state(scan.id) == "queued", "upload failed " + (inbox.sync.state(scan.id) ?? "?"))
        // 模拟应用退出，等待时用户编辑笔记，再从另一个实例接收。
        var edited = scan
        edited.text = "Continue at the next lecture"
        try inbox.save(edited)
        let reopened = Inbox(server: api.base, user: user, root: folder)
        precondition(reopened.sync.enabled && reopened.sync.pending)
        for _ in 0..<180 {
            await reopened.sync.flush(reopened, api: api)
            if !reopened.sync.pending { break }
            if reopened.sync.state(scan.id) == "failed" || reopened.sync.state(voice.id) == "failed" { break }
            try await Task.sleep(for: .milliseconds(500))
        }
        let returned = reopened.entries.first { $0.id == scan.id }!
        precondition(returned.text == edited.text && returned.result == nil)
        precondition(returned.alternate?.content.contains("Paper") == true, "missing returned OCR")
        precondition(returned.alternate?.content.contains("\\newpage") == true)
        print("Swift → encrypted queue → desktop OCR → Swift passed. App reopened and local edits retained.")
        if env["TEST_VOICE"] == "yes" {
            let saved = reopened.entries.first { $0.id == voice.id }!
            precondition(saved.result?.content.contains("##") == true && (saved.transcript?.count ?? 0) >= 2, "missing returned speech")
            precondition(saved.transcript?["00000002.m4a"]?.start ?? 0 > 9)
            print("Speech, pause and speech → Whisper MCP → timestamped transcript and structured notes passed")
        }
        precondition(!reopened.sync.pending)
    }
}
