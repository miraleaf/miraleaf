import Foundation

/// An answer read without a model of its own: the panels that show what the server gathers (references, the graph,
/// review rounds, submission checks, history) take what is there and are not broken by a field more or less.
@dynamicMemberLookup
enum JSON: Decodable, Hashable {
    case null
    case bool(Bool)
    case number(Double)
    case string(String)
    case array([JSON])
    case object([String: JSON])

    init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        if container.decodeNil() { self = .null }
        else if let value = try? container.decode(Bool.self) { self = .bool(value) }
        else if let value = try? container.decode(Double.self) { self = .number(value) }
        else if let value = try? container.decode(String.self) { self = .string(value) }
        else if let value = try? container.decode([JSON].self) { self = .array(value) }
        else { self = .object((try? container.decode([String: JSON].self)) ?? [:]) }
    }

    subscript(dynamicMember key: String) -> JSON { self[key] }
    subscript(key: String) -> JSON { if case .object(let object) = self { return object[key] ?? .null }; return .null }

    var list: [JSON] { if case .array(let items) = self { return items }; return [] }
    var keys: [String] { if case .object(let object) = self { return object.keys.sorted() }; return [] }
    var bool: Bool { if case .bool(let value) = self { return value }; if case .number(let value) = self { return value != 0 }; return false }
    var number: Double? { if case .number(let value) = self { return value }; return nil }
    var int: Int? { number.map { Int($0) } }
    var exists: Bool { self != .null }

    /// The text of a value; of `{ zh, en }`, the half this device reads.
    var text: String {
        switch self {
        case .string(let value): return value
        case .number(let value): return value == value.rounded() ? String(Int(value)) : String(value)
        case .object(let object):
            let chinese = Locale.preferredLanguages.first?.hasPrefix("zh") ?? false
            return (object[chinese ? "zh" : "en"] ?? object["en"] ?? object["zh"] ?? .null).text
        default: return ""
        }
    }
}
