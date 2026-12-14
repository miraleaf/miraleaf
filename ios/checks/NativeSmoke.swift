import Foundation

// Run with test/ios-native-smoke.mjs. This uses the iOS client's Swift and
// JavaScriptCore code on a Mac, with an isolated loopback server.
@main
struct NativeSmoke {
    @MainActor static func until(_ what: String, _ ready: () async throws -> Bool) async throws {
        for _ in 0..<200 {
            if try await ready() { return }
            try await Task.sleep(for: .milliseconds(50))
        }
        throw APIError(status: 0, message: "Timed out waiting for \(what)")
    }

    @MainActor static func main() async throws {
        // Keep the test account's HTTP cache in memory.
        URLCache.shared = URLCache(memoryCapacity: 4 * 1024 * 1024, diskCapacity: 0, diskPath: nil)
        let api = API(base: URL(string: CommandLine.arguments[1])!)
        let me: Me = try await api.send("POST", "/api/auth/register", [
            "email": "folded@example.org", "name": "Pilot", "password": UUID().uuidString])
        guard let user = me.user else { throw APIError(status: 0, message: "No user") }
        let created: Created = try await api.send("POST", "/api/projects", ["name": "Flight notes", "template": "blank"])
        let endpoint = "/api/projects/\(created.id)"
        let project: ProjectDetail = try await api.get(endpoint)
        let file = project.files.first { $0.path == project.main }!
        let text = "\\documentclass{article}\n\\begin{document}\n\\section{试飞}\nFolded wings fly for $t=4.8$ seconds.\n\\end{document}\n"
        try await api.raw("POST", endpoint + "/files", json: ["path": file.path, "content": text])
        let document = try await TexCore.shared.flow(texts: [file.path: text], main: file.path, assets: [])
        precondition(document.outline.contains { $0.text.contains("试飞") })
        precondition(document.blocks.contains { $0.runs?.contains { $0.tex?.contains("4.8") == true } == true })
        let hub = CollabHub(api: api, user: user)
        defer { hub.closeAll() }
        let id = file.id
        hub.open([id])
        try await until("first sync") { hub.online.contains(id) && hub.text(id) == text }
        let word = (text as NSString).range(of: "Folded")
        let mark = hub.anchor(id, start: word.location, end: NSMaxRange(word))!
        let raw = endpoint + "/files/\(id)/raw"
        let prefix = "% 🪁 记录\n"
        hub.hold(id, true)
        try await api.raw("POST", endpoint + "/files", json: ["path": file.path, "content": prefix + text])
        try await Task.sleep(for: .milliseconds(250))
        precondition(hub.text(id) == text)
        hub.edit(id, start: NSMaxRange(word), remove: 0, insert: " 蓝色")
        hub.hold(id, false)
        let expected = prefix + text.replacingOccurrences(of: "Folded", with: "Folded 蓝色")
        try await until("composed and remote edits") { hub.text(id) == expected }
        try await until("persisted edits") { try await api.text(raw) == expected }
        precondition(hub.range(id, mark)?.location == word.location + prefix.utf16.count)
        print("disconnect")
        fflush(stdout)
        try await until("connection loss") { !hub.online.contains(id) }
        hub.edit(id, start: 0, remove: 0, insert: "% offline\n")
        try await until("reconnect") { hub.online.contains(id) }
        let merged = "% offline\n" + expected + "% remote\n"
        try await until("remote and offline edits") { hub.text(id) == merged }
        try await until("saved after reconnect") { try await api.text(raw) == merged }
        hub.release(id, mark)
        hub.closeAll()
        hub.open([id])
        try await until("reopen") { hub.online.contains(id) && hub.text(id) == merged }
        hub.edit(id, start: 0, remove: 0, insert: "% reopened\n")
        try await until("saved after reopening") { try await api.text(raw) == "% reopened\n" + merged }
        hub.closeAll()
        try await api.raw("POST", "/api/auth/logout")
        print("Swift client passed: session, project, CJK and math, composition, anchors, reconnect, edit after reopening")
    }
}
