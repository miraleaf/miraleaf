import Foundation

/// What the server answered instead of what was asked for.
struct APIError: LocalizedError {
    let status: Int
    let message: String
    var errorDescription: String? { message }
}

/// The server's messages come in both languages, "中文 / English": the half this device reads.
func localized(serverMessage: String) -> String {
    let parts = serverMessage.components(separatedBy: " / ")
    guard parts.count == 2 else { return serverMessage }
    let chinese = Locale.preferredLanguages.first?.hasPrefix("zh") ?? false
    return chinese ? parts[0] : parts[1]
}

/// One server, one session: the session cookie lives in the shared cookie store (it survives a restart),
/// the CSRF token of that session is sent with every write.
final class API: @unchecked Sendable {
    let base: URL
    let session: URLSession
    /// The event sockets' own session: a socket holds its connection for as long as it is open, and iOS gives a
    /// session few connections per host, so sockets sharing the requests' session leave requests waiting for one.
    let sockets: URLSession
    private let lock = NSLock()
    private var csrfToken: String?

    init(base: URL) {
        self.base = base
        let configuration = URLSessionConfiguration.default
        configuration.httpCookieStorage = .shared
        configuration.httpShouldSetCookies = true
        configuration.timeoutIntervalForRequest = 30
        configuration.httpAdditionalHeaders = ["x-miraleaf-client": "ios/\(Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "0")"]
        configuration.httpMaximumConnectionsPerHost = 6
        session = URLSession(configuration: configuration)
        let live = URLSessionConfiguration.default
        live.httpCookieStorage = .shared
        // One socket per event stream and one per text file being followed.
        live.httpMaximumConnectionsPerHost = 64
        live.timeoutIntervalForRequest = 30
        sockets = URLSession(configuration: live)
    }

    var csrf: String? {
        get { lock.withLock { csrfToken } }
        set { lock.withLock { csrfToken = newValue } }
    }

    func url(_ path: String) -> URL { URL(string: path, relativeTo: base)!.absoluteURL }

    /// `ws://` or `wss://` for the same server.
    func socketURL(_ path: String) -> URL {
        var components = URLComponents(url: url(path), resolvingAgainstBaseURL: true)!
        components.scheme = components.scheme == "http" ? "ws" : "wss"
        return components.url!
    }

    private func request(_ method: String, _ path: String, json: Any? = nil, body: Data? = nil, contentType: String? = nil) throws -> URLRequest {
        var request = URLRequest(url: url(path))
        request.httpMethod = method
        if let json {
            request.httpBody = try JSONSerialization.data(withJSONObject: json)
            request.setValue("application/json", forHTTPHeaderField: "content-type")
        } else if let body {
            request.httpBody = body
            request.setValue(contentType ?? "application/octet-stream", forHTTPHeaderField: "content-type")
        }
        if method != "GET", let csrf { request.setValue(csrf, forHTTPHeaderField: "x-csrf-token") }
        return request
    }

    @discardableResult
    func raw(_ method: String, _ path: String, json: Any? = nil) async throws -> (Data, HTTPURLResponse) {
        let (data, response) = try await session.data(for: try request(method, path, json: json))
        guard let http = response as? HTTPURLResponse else { throw APIError(status: 0, message: "No answer") }
        guard (200..<300).contains(http.statusCode) else {
            let text = (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["error"] as? String
            throw APIError(status: http.statusCode, message: localized(serverMessage: text ?? HTTPURLResponse.localizedString(forStatusCode: http.statusCode)))
        }
        // Signing in, signing up and changing the password start a session: its token comes in the answer.
        if method != "GET", let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any], let token = object["csrf"] as? String { csrf = token }
        return (data, http)
    }

    func get<T: Decodable>(_ path: String) async throws -> T {
        let (data, _) = try await raw("GET", path)
        return try JSONDecoder().decode(T.self, from: data)
    }

    func send<T: Decodable>(_ method: String, _ path: String, _ json: Any = [String: Any]()) async throws -> T {
        let (data, _) = try await raw(method, path, json: json)
        return try JSONDecoder().decode(T.self, from: data)
    }

    func data(_ path: String) async throws -> Data { try await raw("GET", path).0 }

    func text(_ path: String) async throws -> String { String(decoding: try await data(path), as: UTF8.self) }
}

/// Something the app has no model for: decoded and ignored, so an answer with more in it still reads.
struct Ignored: Decodable { init(from decoder: Decoder) throws {} }

enum Dates {
    private static let fractional: ISO8601DateFormatter = {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter
    }()
    private static let plain = ISO8601DateFormatter()
    private static let relative: RelativeDateTimeFormatter = {
        let formatter = RelativeDateTimeFormatter()
        formatter.unitsStyle = .short
        return formatter
    }()

    static func parse(_ text: String?) -> Date? {
        guard let text else { return nil }
        return fractional.date(from: text) ?? plain.date(from: text)
    }

    /// "3 min. ago"
    static func ago(_ text: String?) -> String {
        guard let date = parse(text) else { return "" }
        if abs(date.timeIntervalSinceNow) < 60 { return String(localized: "now") }
        return relative.localizedString(for: date, relativeTo: Date())
    }
}
