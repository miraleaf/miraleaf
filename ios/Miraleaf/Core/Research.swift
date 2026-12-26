import Foundation
import JavaScriptCore

extension JSON {
    /// Retain nested research plans and optional fields when editing only part of a desktop subscription.
    var payload: Any {
        switch self {
        case .object(let fields): fields.mapValues(\.payload)
        case .array(let rows): rows.map(\.payload)
        case .bool(let value): value
        case .number(let value): NSNumber(value: value)
        case .string(let value): value
        case .null: NSNull()
        }
    }

    var displayValue: String {
        if case .array = self { return list.map(\.text).joined(separator: ", ") }
        return text
    }
}

/// 用与桌面端相同的订阅规则。JSContext 限定在主线程，调用只传 JSON。
@MainActor enum ResearchCore {
    private static var context: JSContext?

    static func decode<T: Decodable>(_ method: String, _ args: [Any], as: T.Type) throws -> T {
        if context == nil {
            let js = JSContext()!
            try JSBundle.load(into: js)
            context = js
        }
        let input = String(decoding: try JSONSerialization.data(withJSONObject: args), as: UTF8.self)
        guard let bridge = context?.objectForKeyedSubscript("MiraleafResearch"),
              let result = bridge.invokeMethod("call", withArguments: [method, input]), result.isString,
              let text = result.toString() else {
            throw APIError(status: 0, message: context?.exception?.toString() ?? String(localized: "Could not load subscription settings"))
        }
        return try JSONDecoder().decode(T.self, from: Data(text.utf8))
    }

    static func call(_ method: String, _ args: [Any] = []) throws -> JSON {
        try decode(method, args, as: JSON.self)
    }

    static let defaults = try? call("defaults")
    static let sources: [(String, String)] = (try? call("sources").list.compactMap { row in
        guard row.list.count == 2 else { return nil }
        return (row.list[0].text, row.list[1].text)
    }) ?? []
}

@MainActor struct FeedPlan {
    var values: [String: Any]

    init(_ config: JSON = .null) {
        let language = Locale.preferredLanguages.first?.hasPrefix("zh") == true ? "zh" : "en"
        let zone = TimeZone.current.identifier
        let draft = config.exists ? config : (try? ResearchCore.call("draft", [language, zone])) ?? .null
        values = draft.payload as? [String: Any] ?? [:]
    }

    var sources: [String] { values["sources"] as? [String] ?? [] }

    func canConfirm(message: String, question: Bool, ai: Bool, existing: Bool) -> Bool {
        let options: [String: Any] = ["message": message, "question": question, "hasAi": ai, "existingSemantic": existing]
        return (try? ResearchCore.call("canConfirm", [values, options]).bool) == true
    }

    func save(_ api: API, id: String?, updated: JSON = .null) async throws -> (id: String, runNow: Bool) {
        let request = try ResearchCore.call("savePlanRequest", [id ?? "", values, updated.payload])
        let saved: Created = try await api.send(request.method.text, request.path.text, request.body.payload)
        return (saved.id, request.runNow.bool)
    }

    func adjust(_ api: API, request: String, history: [[String: String]]) async throws -> JSON {
        let body = try ResearchCore.call("planRequest", [values, request, history])
        return try await api.send("POST", "/api/subscriptions/adjust", body.payload)
    }
}

extension API {
    /// Never send a session or a private share token to a pasted address.
    func subscriptionToken(_ raw: String) -> String? {
        shareToken(raw, route: "s")
    }

    func libraryExport(_ collection: String, jsonld: Bool = false, ids: [String] = []) async throws -> Data {
        let path = "/api/library/collections/\(collection)/export." + (jsonld ? "jsonld" : "bib")
        return try await data(path + (ids.isEmpty ? "" : "?ids=" + ids.joined(separator: ",")))
    }

    func copyItem(_ item: String, into collection: String) async throws -> SavedItem {
        try await send("POST", "/api/library/items/\(item)/copy", ["collectionId": collection])
    }
}
