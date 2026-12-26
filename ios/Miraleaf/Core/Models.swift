import Foundation

struct User: Decodable, Equatable {
    let id: String
    let email: String
    let name: String
    var isAdmin: Bool?
}

/// What a person may use and has used (the server's `quota.summary`). The app shows it; it sells nothing.
struct Account: Decodable {
    struct Limits: Decodable { let aiTokens: Double? }
    struct Usage: Decodable { let aiTokens: Double? }
    let mode: String?
    let label: String?
    let limits: Limits?
    let usage: Usage?
}

struct Me: Decodable {
    let user: User?
    let csrf: String?
    let account: Account?
}

struct ServerConfig: Decodable {
    struct AI: Decodable { let ready: Bool?; let model: String? }
    let siteName: String?
    let mode: String?
    let registration: String?
    let version: String?
    let ai: AI?
    let signupCode: Bool?
    let passwordReset: Bool?
}

struct ProjectSummary: Decodable, Identifiable, Hashable {
    let id: String
    let name: String
    let updated: String?
    let role: String
    let ownerName: String?
    let members: Int?
}

struct ProjectFile: Decodable, Identifiable, Hashable {
    let id: String
    let path: String
    let type: String
    let size: Int?
    let hash: String?
    var isText: Bool { type == "text" }
}

struct Member: Decodable, Identifiable, Hashable {
    let id: String
    let name: String
    let role: String
}

struct SharedPdf: Decodable {
    struct By: Decodable { let name: String? }
    let hash: String
    let pages: Int?
    let created: String?
    let by: By?
    let stale: Bool?
}

struct ProjectDetail: Decodable {
    let id: String
    let name: String
    let main: String?
    let engine: String?
    let role: String
    let files: [ProjectFile]
    let members: [Member]
    let pdf: SharedPdf?
    var canEdit: Bool { role == "owner" || role == "editor" }
}

struct Created: Decodable { let id: String }
struct Done: Decodable { let ok: Bool? }

// MARK: - The paper as display blocks (shared/flowdoc.js)

struct Run: Decodable, Hashable {
    let t: String
    var v: String?
    var tex: String?
    var b: Bool?
    var i: Bool?
    var code: Bool?
    var sc: Bool?
    var u: Bool?
    var sup: Bool?
    var sub: Bool?
    var strike: Bool?
    var url: String?
    var n: Int?
    var display: Bool?
}

struct FlowItem: Decodable, Hashable {
    let runs: [Run]
    let label: String?
    let nested: Bool?
    let start: Int
    let end: Int
    let source: String?
}

struct FlowRow: Decodable, Hashable {
    let tex: String
    let number: String?
}

struct FlowCell: Decodable, Hashable {
    let runs: [Run]
    let span: Int?
    let align: String?
    let start: Int?
    let end: Int?
}

struct FlowEntry: Decodable, Hashable {
    let key: String
    let label: String?
    let runs: [Run]
}

struct FlowRange: Decodable, Hashable { let start: Int; let end: Int }

struct FlowBlock: Decodable, Identifiable, Hashable {
    let id: String
    let type: String
    let file: String
    let start: Int
    let end: Int
    var runs: [Run]?
    var source: String?
    var level: Int?
    var number: FlexibleString?
    var edit: FlowRange?
    var fixed: Bool?
    var authors: [[[Run]]]?
    var date: [Run]?
    var abstract: Bool?
    var align: String?
    var ordered: Bool?
    var items: [FlowItem]?
    var env: String?
    var rows: FlowRows?
    var caption: [Run]?
    var captionFirst: Bool?
    var images: [String]?
    var drawn: Bool?
    var head: Int?
    var aligns: [String]?
    var entries: [FlowEntry]?
    var notes: [[Run]]?
    var path: String?
}

/// `rows` is equation rows in an equation and rows of cells in a table.
enum FlowRows: Decodable, Hashable {
    case equation([FlowRow])
    case table([[FlowCell]])

    init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        if let rows = try? container.decode([FlowRow].self) { self = .equation(rows) } else { self = .table(try container.decode([[FlowCell]].self)) }
    }
}

/// A number the model writes as 1 or as "1".
struct FlexibleString: Decodable, Hashable {
    let value: String
    init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        if let text = try? container.decode(String.self) { value = text } else if let number = try? container.decode(Int.self) { value = String(number) } else { value = "" }
    }
}

struct OutlineItem: Decodable, Identifiable, Hashable {
    let id: String
    let level: Int
    let number: String
    let text: String
}

struct FlowDoc: Decodable {
    let main: String
    /// The script the paper is written in when it is Chinese, Japanese or Korean (its captions are then labelled so).
    let cjk: String?
    let title: String
    let blocks: [FlowBlock]
    let outline: [OutlineItem]
}

// MARK: - Comments, proposals, the agent

struct CommentReply: Decodable, Identifiable, Hashable {
    let id: String
    let authorName: String?
    let byAgent: Bool?
    let agentLabel: String?
    let content: String
    let created: String?
}

struct CommentThread: Decodable, Identifiable, Hashable {
    let id: String
    let fileId: String?
    let path: String?
    let authorName: String?
    let byAgent: Bool?
    let agentLabel: String?
    let quote: String?
    let content: String
    let resolved: Bool
    let created: String?
    let replies: [CommentReply]
    let start: Int?
    let end: Int?
}

struct Hunk: Decodable, Hashable {
    let removed: [String]
    let added: [String]
}

struct Proposal: Decodable, Identifiable, Hashable {
    let id: String
    let fileId: String
    let path: String
    let rationale: String?
    let source: String?
    let status: String
    let created: String?
    let authorName: String?
    let agentLabel: String?
    let hunks: [Hunk]
}

struct AgentMessage: Decodable, Identifiable, Hashable {
    struct Content: Decodable, Hashable {
        let text: String?
        let name: String?
        let note: String?

        private enum CodingKeys: String, CodingKey { case text, name, note }

        init(from decoder: Decoder) throws {
            let values = try decoder.container(keyedBy: CodingKeys.self)
            text = try values.decodeIfPresent(String.self, forKey: .text)
            name = try values.decodeIfPresent(String.self, forKey: .name)
            // 外部助手用 note: true 标记进度，正文在 name。兼容直接写入 note 的文本。
            if let progress = try? values.decode(Bool.self, forKey: .note) {
                note = progress ? name : nil
            } else {
                note = try values.decodeIfPresent(String.self, forKey: .note)
            }
        }
    }
    let id: String
    let role: String
    let content: Content
    let created: String?
}

struct AgentRequest: Decodable, Identifiable, Hashable {
    let id: String
    let shown: String?
    let text: String?
    let status: String?
}

struct AgentState: Decodable {
    struct Status: Decodable { let ready: Bool?; let model: String? }
    let status: Status
    let busy: Bool
    let messages: [AgentMessage]
    let requests: [AgentRequest]?
}

// MARK: - Library

struct LibraryCollection: Decodable, Identifiable, Hashable {
    let id: String
    let name: String
    let personal: Bool
    let ownerName: String?
    let role: String?
    let items: Int?
    let members: Int?
}

struct LibraryHome: Decodable {
    let collections: [LibraryCollection]
    let personal: String
}

struct LibraryItem: Decodable, Identifiable, Hashable {
    struct Ids: Decodable, Hashable { let arxiv: String?; let doi: String? }
    let id: String
    let collectionId: String
    let kind: String?
    let key: String?
    let citeKey: String?
    let volume: String?
    let issue: String?
    let pages: String?
    let publisher: String?
    let title: String
    let authors: [String]?
    let date: String?
    let venue: String?
    let abstract: String?
    let url: String?
    let pdfUrl: String?
    let note: String?
    let tags: [String]?
    let ids: Ids?
    let updated: String?

    var year: String { String((date ?? "").prefix(4)) }
    var byline: String {
        let names = authors ?? []
        let who = names.count > 2 ? "\(names[0]) et al." : names.joined(separator: ", ")
        return [who, venue ?? "", year].filter { !$0.isEmpty }.joined(separator: " · ")
    }
}

struct SavedItem: Decodable {
    let created: Bool?
}
