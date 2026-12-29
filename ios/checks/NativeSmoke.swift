import CoreGraphics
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

    @MainActor static func inboxCheck(_ api: API, project: String, entry: Capture) async throws {
        let root = "/api/projects/\(project)"
        let name = "captures/纸 #1 & 2+3.txt"
        let file = try await api.createFile(project: project, name: name, bytes: Data(entry.text.utf8))
        do {
            let _: Created = try await api.upload(root + "/files", query: "path", name: name, bytes: Data("wrong".utf8))
            preconditionFailure("an upload overwrote a file")
        } catch let error as APIError { precondition(error.status == 412) }
        let retrieved = try await api.text(root + "/files/\(file.id)/raw")
        precondition(retrieved == entry.text)
        let empty = try await api.createFile(project: project, name: "captured.tex", bytes: Data())
        try await api.raw("PATCH", root + "/files/\(empty.id)", json: ["path": "appendix.tex"])
        let detail: ProjectDetail = try await api.get(root)
        precondition(detail.files.contains { $0.path == name } && detail.files.contains { $0.path == "appendix.tex" })
        let exported = try await api.data(root + "/zip")
        let archived: Created = try await api.upload("/api/projects/import", query: "name", name: "Test 2", bytes: exported)
        let other: ProjectDetail = try await api.get("/api/projects/\(archived.id)")
        precondition(other.files.contains { $0.path == name })
        let change: Created = try await api.send("POST", root + "/proposals",
            ["fileId": empty.id, "base": "", "proposed": "\\section{First draft}", "rationale": "Try a section"])
        let unchanged = try await api.text(root + "/files/\(empty.id)/raw")
        precondition(unchanged.isEmpty)
        try await api.raw("POST", root + "/proposals/\(change.id)/accept", json: ["hunk": "all"])
        try await until("accepted suggestion") { try await api.text(root + "/files/\(empty.id)/raw") == "\\section{First draft}" }
        try await api.raw("DELETE", root + "/files/\(empty.id)")
    }

    @MainActor static func researchCheck(_ api: API, project: String) async throws {
        let updates = AccountEvents()
        updates.start(api)
        defer { updates.stop() }
        try await until("account events ready") { updates.subscriptions > 0 }
        let revision = updates.library
        let collection: Created = try await api.send("POST", "/api/library/collections", ["name": "Thermals"])
        try await until("library sync") { updates.library > revision }
        let bib = "@article{skyfoil,author={Finch, Kit},title={Drafting the sky foil},year={2025},journal={Fictional Flight}}"
        let input = ["collection_id": collection.id, "filename": "glide.bib", "text": bib]
        let imported: JSON = try await api.send("POST", "/api/sdk/tools/library_import_references", input)
        let duplicate: JSON = try await api.send("POST", "/api/sdk/tools/library_import_references", input)
        precondition(imported.added.int == 1 && duplicate.existing.int == 1)
        let items: [LibraryItem] = try await api.get("/api/library/collections/\(collection.id)/items")
        precondition(items.count == 1 && items[0].citeKey == "skyfoil")
        let relations: JSON = try await api.get("/api/library/collections/\(collection.id)/relations")
        precondition(relations.papers.list.first?.id.text == items[0].id)
        let exported = try await api.libraryExport(collection.id, ids: [items[0].id])
        let linked = try await api.libraryExport(collection.id, jsonld: true)
        precondition(String(decoding: exported, as: UTF8.self).contains("skyfoil"))
        precondition(String(decoding: linked, as: UTF8.self).contains("@graph"))
        let home: LibraryHome = try await api.get("/api/library")
        let copy = try await api.copyItem(items[0].id, into: home.personal)
        precondition(copy.created == true)
        let root = "/api/projects/\(project)"
        let mounted: JSON = try await api.send("POST", root + "/library", ["collectionId": collection.id])
        precondition(mounted.entries.int == 0)
        let sources: [JSON] = try await api.get(root + "/library/sources/\(collection.id)")
        precondition(sources.first?.citeKey.text == "skyfoil")
        let initial: JSON = try await api.get(root + "/bibliography")
        precondition(!initial.entries.list.contains { $0.key.text == "skyfoil" })
        try await api.raw("POST", root + "/bibliography/import", json: ["projectItemId": items[0].id])
        let audit: JSON = try await api.get(root + "/bibliography/audit")
        precondition(audit.entries.list.contains { $0.key.text == "skyfoil" })
        let removed: JSON = try await api.send("DELETE", root + "/library/\(collection.id)")
        precondition(removed.collections.list.isEmpty)
        let source: JSON = try await api.send("POST", "/api/library/collections/\(collection.id)/items",
            ["kind": "paper", "title": "Wing pressure and drift", "ids": ["arxiv": "2601.99998"]] as [String: Any])
        let citations = try ResearchCore.call("parseReferences", [["References\nKit Finch. Wing pressure and drift. arXiv:2601.99998, 2026."]])
        let indexed: JSON = try await api.send("PUT", "/api/library/items/\(items[0].id)/references", ["references": citations.payload])
        precondition(indexed.count.int == 1)
        let graph: JSON = try await api.get("/api/library/collections/\(collection.id)/relations")
        precondition(graph.citations.list.contains { $0.from.text == items[0].id && $0.to.text == source.item.id.text })

        let round: JSON = try await api.send("POST", root + "/revisions", [
            "title": "Second flight", "reviewers": [["name":"Field editor", "points":[["text":"Report path length."]]] as [String:Any]]
        ] as [String:Any])
        let point = round.reviewers.list[0].points.list[0]
        let answered: JSON = try await api.send("PATCH", root + "/revision-points/" + point.id.text, ["response":"The revised note gives the length."])
        precondition(answered.answered.int == 1)
        for format in ["md","txt","tex"] {
            let letter = try await api.text(root + "/revisions/" + round.id.text + "/letter?format=" + format)
            precondition(letter.contains("The revised note gives the length."))
        }
        print("Revision passed: thread, response, plain text, Markdown and LaTeX letters")
        var plan = FeedPlan()
        precondition(plan.sources.contains("arxiv") && !ResearchCore.sources.isEmpty)
        let answer = try ResearchCore.call("aiBlocks", ["**平均值**\n\n1. 求和 $x_i$\n2. 除以项数\n\n\\[\\bar{x}\\]"]).list
        precondition(answer.count == 4 && answer[0].runs.list.first?.b.bool == true)
        precondition(answer[1].marker.text == "1." && answer[1].runs.list.last?.tex.text == "x_i")
        precondition(answer[2].marker.text == "2." && answer[3].tex.text == "\\bar{x}")
        let citationBlocks = try ResearchCore.call("aiBlocks", ["[p. 2](#page=2 \"温度 & 压力\")，图 3。", true]).list
        let refs = try citationBlocks[0].runs.list.filter { $0.t.text == "pdfCitation" }.map { run -> JSON in
            let link = URL(string: run.url.text)
            precondition(link?.scheme == "miraleaf-citation" && link?.host == "reader")
            return try JSONDecoder().decode(JSON.self, from: Data((link?.query?.removingPercentEncoding ?? "").utf8))
        }
        precondition(refs.count == 2 && refs[0].page.number == 2 && refs[0].quote.text == "温度 & 压力" && refs[1].figure.text == "3")
        let oneLine = try await plan.adjust(api, request: "关注纸飞机轨迹，每周一 09:30，最多 5 篇", history: [])
        let proposed = FeedPlan(oneLine.draft)
        precondition(proposed.canConfirm(message: "", question: false, ai: false, existing: false))
        precondition(!proposed.canConfirm(message: "继续修改", question: false, ai: false, existing: false))
        precondition(!proposed.canConfirm(message: "", question: true, ai: false, existing: false))
        let overview = try ResearchCore.call("planOverview", [proposed.values, Date.now.timeIntervalSince1970 * 1000, 4, false])
        precondition(overview.next.exists && !overview.sources.list.isEmpty)
        let inboxPath = try ResearchCore.call("inboxPath", [["query":"城市 & 声景", "view":"unread"]]).text
        precondition(inboxPath.contains("view=unread") && inboxPath.contains("%26"))
        let refreshed: JSON = try await api.get(inboxPath)
        precondition(refreshed.articles.exists)
        let batches = try ResearchCore.call("readBatches", [(0...42).map(String.init), false]).list
        precondition(batches.count == 2 && batches[1].ids.list.count == 3)
        print("Shared subscription planner and inbox passed")
        plan.values["name"] = "Gliding maps"
        plan.values["query"] = "paper glider"
        plan.values["enabled"] = false
        plan.values["checks"] = ["facts": true, "people": false]
        plan.values["research"] = [
            "goal":"Compare glider paths", "milestones":["Measure drift"], "exclude":["Wind tunnels"],
            "topics":[["level":"A", "name":"Folding", "test":"Measured distances", "terms":["paper glider"]] as [String:Any]],
            "priority":["Outdoor trials"], "fields":["range"], "weekly": 2
        ] as [String:Any]
        plan.values["semantic"] = true
        let checks = try ResearchCore.call("researchChecks", [plan.values]).list
        precondition(checks.first { $0.key.text == "facts" }?.enabled.bool == true)
        precondition(checks.first { $0.key.text == "people" }?.enabled.bool == false)
        plan.values["semantic"] = false
        let beforeSave = updates.subscriptions
        let feed = try await plan.save(api, id: nil)
        precondition(feed.runNow)
        try await until("subscription sync") { updates.subscriptions > beforeSave }
        try await api.raw("PATCH", "/api/library/items/\(items[0].id)", json: ["folder": "Model flights"])
        let options: JSON = try await api.get("/api/library/collections/\(collection.id)/project-options")
        precondition(options.feeds.list.contains { $0.id.text == feed.id })
        let folder = options.folders.list.first!
        try await api.raw("POST", root + "/library", json: [
            "collectionId": collection.id, "folder": ["kind": folder.kind.text, "key": folder.key.text], "feeds": [feed.id]
        ] as [String: Any])
        let scope: JSON = try await api.get(root + "/library/context")
        precondition(scope.feeds.list.first?.id.text == feed.id && scope.collections.list.first?.items.int == 1)
        let opened: JSON = try await api.get(root + "/library/read/" + items[0].id)
        precondition(opened.citeKey.text == "skyfoil")
        let unchanged: JSON = try await api.get(root + "/bibliography")
        precondition(unchanged.entries.list.filter { $0.key.text == "skyfoil" }.count == 1)
        try await api.raw("DELETE", root + "/library/" + collection.id)
        print("Project folder, subscription, reading and on-demand import passed")
        updates.stop()
        let beforeReconnect = updates.subscriptions
        updates.start(api)
        try await until("catch up after reconnect") { updates.subscriptions > beforeReconnect }
        print("Native library and subscription events passed")
        let example = String(repeating: "A", count: 32)
        precondition(api.subscriptionToken(api.base.absoluteString + "/s/" + example) == example)
        precondition(api.subscriptionToken("https://another.example.org/s/" + example) == nil)
        precondition(api.subscriptionToken(api.base.absoluteString + "/s/" + example + "/extra") == nil)
        let first: JSON = try await api.get("/api/subscriptions")
        let original = first.feeds.list.first { $0.id.text == feed.id }!.config
        let adjustment = try await FeedPlan(original).adjust(api, request: "每周一 09:30，最多 5 篇", history: [])
        var edited = FeedPlan(adjustment.draft)
        precondition(edited.canConfirm(message: "", question: false, ai: false, existing: false) && (edited.values["limit"] as? Int) == 5)
        edited.values["enabled"] = true
        _ = try await edited.save(api, id: feed.id)
        let after: JSON = try await api.get("/api/subscriptions")
        let row = after.feeds.list.first { $0.id.text == feed.id }!
        precondition(row.config.research == original.research && row.config.checks == original.checks)
        precondition(row.config.weekday.int == 1 && row.config.limit.int == 5 && row.next.exists)
        edited.values["enabled"] = false
        _ = try await edited.save(api, id: feed.id)
        let issue: JSON = try await api.get("/api/subscriptions/\(feed.id)")
        precondition(issue.runs.list.isEmpty)
        try await api.raw("DELETE", "/api/subscriptions/\(feed.id)")
        print("Research passed: import, duplicate, export, copy, mount, audit, feed plan, schedule and nested settings")
    }

    @MainActor static func localPDFCheck(_ api: API, user: User, root: URL, inbox: Inbox) async throws {
        var entry = Capture(.pdf, title: "Test flight chart")
        let item = try await api.fileNote(entry)
        entry.libraryID = item.id
        try inbox.save(entry)

        let bytes = NSMutableData()
        let sink = CGDataConsumer(data: bytes as CFMutableData)!
        var page = CGRect(x: 0, y: 0, width: 300, height: 400)
        let document = CGContext(consumer: sink, mediaBox: &page, nil)!
        document.beginPDFPage(nil)
        document.endPDFPage()
        document.closePDF()
        let scanned = inbox.asset(entry)
        try (bytes as Data).write(to: scanned)

        let pdfs = LibraryPDFs(server: api.base, user: user.id, root: root)
        await pdfs.loadLinkedPDFs()
        precondition(pdfs.linkedPDFs[item.id]?.standardizedFileURL == scanned.standardizedFileURL,
                     "The earlier scan must still resolve to its library item")
        precondition(pdfs.attachment(item) == inbox.attachment(item))
        try await pdfs.attach(bytes as Data, to: item)
        precondition(pdfs.attachedPDF(item) == inbox.attachment(item))
        let other = LibraryPDFs(server: api.base, user: "other", root: root)
        await other.loadLinkedPDFs()
        precondition(other.linkedPDFs.isEmpty && other.attachedPDF(item) == nil)
        try inbox.remove(entry)
        print("Library PDF attachments and links from an older version passed")
    }

    @MainActor static func projectOperationsCheck(_ api: API, project: String, root: URL) async throws {
        let endpoint = "/api/projects/\(project)"
        let invite: JSON = try await api.send("POST", endpoint + "/invites", ["role": "editor"])
        guard let token = api.projectInviteToken(invite.url.text) else {
            preconditionFailure("The current server's project invitation should be accepted")
        }
        precondition(api.projectInviteToken("https://elsewhere.example.org/invite/" + token) == nil)
        precondition(api.projectInviteToken(api.base.absoluteString + "/s/" + token) == nil)
        let preview = try await api.previewProjectInvitation(token)
        let joined = try await api.acceptProjectInvitation(token)
        precondition(preview.role == "editor" && joined == project)
        try await api.raw("DELETE", endpoint + "/invites/" + invite.id.text)
        do {
            _ = try await api.previewProjectInvitation(token)
            preconditionFailure("The revoked invitation was still usable")
        } catch let error as APIError { precondition(error.status == 404) }
        do {
            _ = try await api.desktopBuild(project)
            preconditionFailure("The desktop was offline")
        } catch let error as APIError { precondition(error.status == 409) }
        let failed: DesktopBuild = try await api.send("POST", endpoint + "/builds", [
            "status": "partial", "durationMs": 72,
            "issues": [["level": "error", "message": "Missing $ inserted.", "file": "main.tex", "line": 3]]
        ] as [String: Any])
        let before: AgentState = try await api.get(endpoint + "/agent")
        precondition(before.requests?.isEmpty == true)
        try await api.askForBuildFix(project, build: failed, builtin: false)
        let after: AgentState = try await api.get(endpoint + "/agent")
        precondition(after.requests?.count == 1 && after.requests?.first?.status == "waiting")
        let tools = "/api/sdk/projects/\(project)/tools/"
        let taken: JSON = try await api.send("POST", tools + "take_request")
        precondition(taken.diagnosis.buildId.text == failed.id)
        try await api.raw("POST", tools + "reply_request", json: [
            "request_id": taken.requestId.text, "progress": true, "text": "Checking the math delimiters."
        ] as [String: Any])
        try await api.raw("POST", tools + "finish_request", json: [
            "request_id": taken.requestId.text, "text": "Verify math delimiters near line 3."
        ])
        let answered: AgentState = try await api.get(endpoint + "/agent")
        precondition(answered.messages.contains { $0.content.note == "Checking the math delimiters." })
        precondition(answered.requests?.isEmpty == true && answered.messages.last?.content.text == "Verify math delimiters near line 3.")
        print("Native manual compile fix request and external reply passed")
        let file = root.appending(path: "Paper.docx")
        let report = try await api.downloadWord(project, to: file)
        precondition(report.lossy.int != nil)
        print("Native project invitation, desktop build availability and Word export passed")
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
        let local = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: local) }
        let inbox = Inbox(server: api.base, user: user.id, root: local)
        let entry = Capture(.note, title: "纸翼", text: "风速 8% & x_1 # \\test{a} $5 ~ ^")
        precondition(entry.latex == ##"风速 8\% \& x\_1 \# \textbackslash{}test\{a\} \$5 \textasciitilde{} \textasciicircum{}"##)
        try inbox.save(entry)
        precondition(Inbox(server: api.base, user: user.id, root: local).entries == [entry])
        precondition(Inbox(server: api.base, user: "other", root: local).entries.isEmpty)
        precondition(Inbox(server: URL(string: "https://other.example.org")!, user: user.id, root: local).entries.isEmpty)
        var voice = Capture(.audio, title: "纸翼讨论", text: "风速")
        voice.transcript = ["00000000.m4a": .init(start: 3710, text: "决定保留一组。小林负责记录。", complete: true)]
        voice.transcript?["00000001.m4a"] = .init(start: 3765, text: "", complete: true, cues: [])
        precondition(voice.transcriptText == "[1:01:50] 决定保留一组。小林负责记录。")
        let batches = try ResearchCore.call("minutesRequests", [voice.transcriptText, "zh"]).list
        precondition(batches.count == 1 && batches[0]["rows"].list.map(\.text) == ["决定保留一组。小林负责记录。"])
        let spoken = "[03:15] 纸翼试飞还没有办法估算降落位置。"
        let checked = try ResearchCore.call("minutesResponse", [spoken, "", "zh", ["1-1|落点测量|纸翼试飞难以估算降落位置。"]]).text
        precondition(checked.contains("[03:15] 纸翼试飞难以估算降落位置。"))
        var sample = Capture.Segment(start: 3595, text: "准备好了吗？开始测试。", complete: true)
        sample.split(at: [(0, 1.25), (6, 6.5)])
        precondition(sample.lines.map(\.stamp) == ["59:56", "1:00:01"] && sample.lines.last?.text == "开始测试。")
        let minutes = try ResearchCore.call("meetingDraft", [voice.sourceText, "meeting", "zh"]).text
        precondition(minutes.contains("- [ ] [1:01:50] 小林负责记录。"))
        voice.result = .init(content: minutes, original: voice.sourceText, style: "meeting")
        try inbox.save(voice)
        precondition(Inbox(server: api.base, user: user.id, root: local).entries.contains(voice))
        let export = URL(fileURLWithPath: CommandLine.arguments[2], isDirectory: true)
        let name = try await inbox.handoff(voice, to: export, originals: false)
        precondition(!FileManager.default.fileExists(atPath: export.appending(path: name + "/00000000.m4a").path))
        try inbox.remove(voice)
        var picture = Capture(.photo, title: "折痕")
        let tex = try ResearchCore.call("documentDraft", [[["lines": [["text": "a = 1/2"]]]]]).source.text
        picture.result = .init(content: tex, original: "a = 1/2")
        precondition(picture.resultBody?.contains("\\frac{1}{2}") == true && picture.resultBody?.contains("\\documentclass") == false)
        _ = try await inbox.handoff(picture, to: export, originals: false)
        let saved = try await api.fileNote(entry)
        precondition(saved.note == entry.text)
        let repeated = try await api.fileNote(entry)
        precondition(repeated.id == saved.id && repeated.note == entry.text)
        let key = try await api.importReference(project: created.id, item: saved.id)
        let existing = try await api.importReference(project: created.id, item: saved.id)
        precondition(key == existing)
        let annotated: Created = try await api.send("POST", "/api/library/items/\(saved.id)/annotations",
            ["page": 2, "text": "折线", "rects": [[20, 100, 47, 12]]] as [String: Any])
        let marks: [Created] = try await api.get("/api/library/items/\(saved.id)/annotations")
        precondition(marks.first?.id == annotated.id)
        try await inboxCheck(api, project: created.id, entry: entry)
        try await researchCheck(api, project: created.id)
        try await localPDFCheck(api, user: user, root: local, inbox: inbox)
        try await projectOperationsCheck(api, project: created.id, root: URL(fileURLWithPath: CommandLine.arguments[2], isDirectory: true))
        try inbox.remove(entry)
        precondition(Inbox(server: api.base, user: user.id, root: local).entries.isEmpty)
        print("Capture passed: local isolation, TeX, note, cite, annotation, file management, archive, suggestion")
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
