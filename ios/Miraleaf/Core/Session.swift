import Foundation
import Observation

/// Who is signed in, and to which server. Everything else hangs off `api`.
@MainActor
@Observable
final class Session {
    enum Phase { case starting, signedOut, signedIn }

    /// The hosted service; a self-hosted server's address can be entered on the sign-in screen (as in the desktop app).
    static let defaultServer = "https://miraleaf.lunemira.com"
    private static let serverKey = "miraleaf.server"

    let events = AccountEvents()
    private(set) var phase: Phase = .starting
    private(set) var api: API
    private(set) var user: User?
    private(set) var account: Account?
    private(set) var config: ServerConfig?
    private(set) var server: String

    init() {
        var address = UserDefaults.standard.string(forKey: Self.serverKey) ?? Self.defaultServer
        // A development build can be pointed at a local server: MIRALEAF_SERVER in the scheme or `simctl launch`.
        if let override = ProcessInfo.processInfo.environment["MIRALEAF_SERVER"], !override.isEmpty { address = override }
        server = address
        api = API(base: URL(string: address) ?? URL(string: Self.defaultServer)!)
    }

    /// Whether the app talks to its own service and not to a server whose address was entered. What the app
    /// does for that service alone asks this: any other server is run by someone else. It is the address the
    /// requests go to that is compared, letter for letter (a port, a path or another spelling is another server).
    var onDefaultServer: Bool {
        var address = api.base.absoluteString.lowercased()
        if address.hasSuffix("/") { address.removeLast() }
        return address == Self.defaultServer
    }

    func start() async {
        config = try? await api.get("/api/config")
        await refresh()
    }

    /// Reads the session again: who it is, its CSRF token, what the account has used.
    func refresh() async {
        do {
            let me: Me = try await api.get("/api/me")
            api.csrf = me.csrf
            if user?.id != me.user?.id {
                events.stop()
                if me.user != nil { events.start(api) }
            }
            user = me.user
            account = me.account
            phase = me.user == nil ? .signedOut : .signedIn
        } catch {
            // No answer (offline, a wrong address): the sign-in screen says so when one tries.
            if phase == .starting { phase = .signedOut }
        }
    }

    /// `https://` unless it is this device or the local network, where a self-hosted server may be plain http.
    static func normalise(_ text: String) throws -> URL {
        var address = text.trimmingCharacters(in: .whitespacesAndNewlines)
        while address.hasSuffix("/") { address.removeLast() }
        if !address.contains("://") { address = "https://" + address }
        guard let url = URL(string: address), let host = url.host, !host.isEmpty, let scheme = url.scheme else { throw APIError(status: 0, message: String(localized: "Not a server address")) }
        let local = host == "localhost" || host == "127.0.0.1" || host == "[::1]" || host.hasSuffix(".local") || !host.contains(".")
        guard scheme == "https" || (scheme == "http" && local) else { throw APIError(status: 0, message: String(localized: "Use https://")) }
        return url
    }

    func useServer(_ text: String) async throws {
        let url = try Self.normalise(text)
        let candidate = API(base: url)
        let found: ServerConfig = try await candidate.get("/api/config")
        events.stop()
        api = candidate
        config = found
        server = url.absoluteString
        UserDefaults.standard.set(server, forKey: Self.serverKey)
        await refresh()
    }

    func signIn(email: String, password: String) async throws {
        try await api.raw("POST", "/api/auth/login", json: ["email": email, "password": password])
        await refresh()
    }

    func sendSignupCode(email: String) async throws {
        try await api.raw("POST", "/api/auth/signup-code", json: ["email": email, "language": Locale.preferredLanguages.first ?? "en"])
    }

    func sendResetCode(email: String) async throws {
        try await api.raw("POST", "/api/auth/forgot-password", json: ["email": email, "language": Locale.preferredLanguages.first ?? "en"])
    }

    func resetPassword(email: String, code: String, password: String) async throws {
        try await api.raw("POST", "/api/auth/reset-password", json: [
            "email": email, "code": code, "password": password, "language": Locale.preferredLanguages.first ?? "en",
        ])
    }

    func changePassword(current: String, next: String) async throws {
        try await api.raw("POST", "/api/auth/password", json: ["current": current, "next": next])
    }

    func signUp(name: String, email: String, password: String, code: String) async throws {
        var body: [String: Any] = ["name": name, "email": email, "password": password]
        if !code.isEmpty { body["code"] = code }
        try await api.raw("POST", "/api/auth/register", json: body)
        await refresh()
    }

    func signOut() async throws {
        try await api.raw("POST", "/api/auth/logout", json: [String: Any]())
        api.csrf = nil
        user = nil
        account = nil
        events.stop()
        phase = .signedOut
        if let updated: ServerConfig = try? await api.get("/api/config") { config = updated }
    }
}
