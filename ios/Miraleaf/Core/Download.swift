import Foundation

/// Where a download may go when its address was written by someone else (the PDF link of a library item, which
/// any member of a shared collection can set): the rules of the desktop app's PDF store (`desktop/library.mjs`).
/// Only https, and only a host on the public internet: the address a name resolves to is checked, so a link
/// cannot make the phone ask itself, the router or another machine of the network it is on (App Transport
/// Security lets the app reach those, for a self-hosted server). Loopback, private, shared (100.64/10),
/// link-local, unique-local, multicast and documentation ranges are refused, in IPv4, IPv6 and IPv4 inside IPv6.
/// 198.18.0.0/15 is allowed: proxies in fake-IP mode answer every name with an address from it.
enum PublicAddress {
    static func allows(_ url: URL) -> Bool {
        guard url.scheme?.lowercased() == "https", url.user == nil, url.password == nil, let host = url.host, !host.isEmpty else { return false }
        return allows(host: host)
    }

    /// Looks the name up, which waits for the network: not to be called on the main thread.
    static func allows(host: String) -> Bool {
        var name = host.lowercased()
        if name.hasPrefix("["), name.hasSuffix("]") { name = String(name.dropFirst().dropLast()) }
        while name.hasSuffix(".") { name.removeLast() }
        // An IPv6 address has colons and no dot; any other name without a dot is one of the local network.
        guard !name.isEmpty, name.contains(".") || name.contains(":") else { return false }
        guard name != "localhost", !name.hasSuffix(".localhost"), !name.hasSuffix(".local") else { return false }
        // A name that ends in a number is an IPv4 address, and has to be written the one plain way: the other ways
        // (`0177.0.0.1`, `0x7f.0.0.1`, `2130706433`) are read differently by different resolvers.
        if !name.contains(":"), name.split(separator: ".").last?.first?.isNumber == true {
            var address = in_addr()
            var text = [CChar](repeating: 0, count: Int(INET_ADDRSTRLEN))
            guard inet_pton(AF_INET, name, &address) == 1, inet_ntop(AF_INET, &address, &text, socklen_t(INET_ADDRSTRLEN)) != nil, String(cString: text) == name else { return false }
        }
        let addresses = resolve(name)
        return !addresses.isEmpty && addresses.allSatisfy(isPublic)
    }

    /// Every address of a name, each as its 4 or 16 bytes (an address written out is its own).
    static func resolve(_ name: String) -> [[UInt8]] {
        var hints = addrinfo()
        hints.ai_family = AF_UNSPEC
        hints.ai_socktype = SOCK_STREAM
        var found: UnsafeMutablePointer<addrinfo>?
        guard getaddrinfo(name, nil, &hints, &found) == 0 else { return [] }
        defer { freeaddrinfo(found) }
        var addresses: [[UInt8]] = []
        var next = found
        while let entry = next {
            if let address = entry.pointee.ai_addr {
                if entry.pointee.ai_family == AF_INET {
                    address.withMemoryRebound(to: sockaddr_in.self, capacity: 1) { addresses.append(withUnsafeBytes(of: $0.pointee.sin_addr) { Array($0) }) }
                } else if entry.pointee.ai_family == AF_INET6 {
                    address.withMemoryRebound(to: sockaddr_in6.self, capacity: 1) { addresses.append(withUnsafeBytes(of: $0.pointee.sin6_addr) { Array($0) }) }
                }
            }
            next = entry.pointee.ai_next
        }
        return addresses
    }

    /// An address of 4 or 16 bytes; anything else is not public.
    static func isPublic(_ bytes: [UInt8]) -> Bool {
        if bytes.count == 4 { return publicV4(bytes) }
        guard bytes.count == 16 else { return false }
        let w = (0..<8).map { UInt16(bytes[$0 * 2]) << 8 | UInt16(bytes[$0 * 2 + 1]) }
        func zero(_ range: Range<Int>) -> Bool { w[range].allSatisfy { $0 == 0 } }
        func v4(_ high: UInt16, _ low: UInt16) -> [UInt8] { [UInt8(high >> 8), UInt8(high & 255), UInt8(low >> 8), UInt8(low & 255)] }
        if zero(0..<5), w[5] == 0xffff { return publicV4(v4(w[6], w[7])) }          // IPv4-mapped
        if zero(0..<6) { return false }                                                 // ::, ::1, IPv4-compatible
        if w[0] == 0x64, w[1] == 0xff9b, zero(2..<6) { return publicV4(v4(w[6], w[7])) } // NAT64
        if w[0] == 0x2002 { return publicV4(v4(w[1], w[2])) }                       // 6to4
        if w[0] & 0xfe00 == 0xfc00 || w[0] & 0xffc0 == 0xfe80 || w[0] & 0xffc0 == 0xfec0 || w[0] & 0xff00 == 0xff00 { return false }
        if (w[0] == 0x2001 && w[1] == 0x0db8) || (w[0] == 0x100 && zero(1..<4)) { return false }
        return true
    }

    private static func publicV4(_ b: [UInt8]) -> Bool {
        let (a, second, third) = (b[0], b[1], b[2])
        if a == 0 || a == 10 || a == 127 || a >= 224 { return false }
        if (a == 100 && second >= 64 && second < 128) || (a == 169 && second == 254) || (a == 172 && second >= 16 && second < 32) || (a == 192 && second == 168) { return false }
        if (a == 192 && second == 0 && (third == 0 || third == 2)) || (a == 198 && second == 51 && third == 100) || (a == 203 && second == 0 && third == 113) { return false }
        return true
    }
}

/// A file fetched into a scratch file under the rules a caller gives: where it may come from (asked for the first
/// address and for every redirect, before it is followed), how large it may be (the length announced and the
/// bytes that really come, since a server may send no length or a false one) and how it must begin. It carries
/// no cookies and keeps none: the address is someone else's.
final class Download: NSObject, URLSessionDataDelegate, @unchecked Sendable {
    /// As the desktop app's store: 200 MB.
    static let maxPDF: Int64 = 200 * 1024 * 1024

    private let limit: Int64
    private let prefix: Data
    private let allow: @Sendable (URL) -> Bool
    private let scratch: URL
    // All below is touched on the session's own queue only, one call after another.
    private var handle: FileHandle?
    private var received: Int64 = 0
    private var head = Data()
    private var hops = 0
    private var failure: Error?
    private var continuation: CheckedContinuation<URL, Error>?

    private init(limit: Int64, prefix: Data, allow: @escaping @Sendable (URL) -> Bool) {
        self.limit = limit
        self.prefix = prefix
        self.allow = allow
        scratch = FileManager.default.temporaryDirectory.appendingPathComponent("download-\(UUID().uuidString)")
    }

    /// The file's place on disk, for the caller to move; nothing is left behind when it throws.
    static func fetch(_ url: URL, limit: Int64, startingWith prefix: String, allow: @escaping @Sendable (URL) -> Bool = { PublicAddress.allows($0) }) async throws -> URL {
        // Off the main thread: the check looks names up.
        guard await Task.detached(operation: { allow(url) }).value else { throw refused }
        let download = Download(limit: limit, prefix: Data(prefix.utf8), allow: allow)
        let configuration = URLSessionConfiguration.ephemeral
        configuration.httpCookieStorage = nil
        configuration.urlCredentialStorage = nil
        configuration.urlCache = nil
        configuration.timeoutIntervalForRequest = 30
        configuration.timeoutIntervalForResource = 300
        let session = URLSession(configuration: configuration, delegate: download, delegateQueue: nil)
        defer { session.finishTasksAndInvalidate() }
        var request = URLRequest(url: url)
        request.setValue("application/pdf,*/*", forHTTPHeaderField: "accept")
        return try await withCheckedThrowingContinuation { continuation in
            download.continuation = continuation
            session.dataTask(with: request).resume()
        }
    }

    private static var refused: APIError { APIError(status: 0, message: String(localized: "Download refused: not a public https address")) }
    private static var tooLarge: APIError { APIError(status: 0, message: String(localized: "PDF larger than 200 MB")) }
    private static var notThat: APIError { APIError(status: 0, message: String(localized: "Not an open PDF")) }

    private func stop(_ task: URLSessionTask, _ error: Error) {
        if failure == nil { failure = error }
        task.cancel()
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        hops += 1
        guard hops <= 10, let url = request.url, allow(url) else {
            stop(task, Self.refused)
            completionHandler(nil)
            return
        }
        completionHandler(request)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse, completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
        guard failure == nil, let http = response as? HTTPURLResponse else {
            completionHandler(.cancel)
            return
        }
        // A publisher that wants a sign-in answers 403 or 404 as often as with a page: said the same way.
        guard (200..<300).contains(http.statusCode) else {
            failure = APIError(status: http.statusCode, message: Self.notThat.message)
            completionHandler(.cancel)
            return
        }
        guard response.expectedContentLength <= limit else {
            failure = Self.tooLarge
            completionHandler(.cancel)
            return
        }
        completionHandler(.allow)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        guard failure == nil else { return }
        received += Int64(data.count)
        guard received <= limit else { return stop(dataTask, Self.tooLarge) }
        // A publisher's sign-in page is not the paper: given up at its first bytes, not after all of it.
        if head.count < prefix.count {
            head.append(data.prefix(prefix.count - head.count))
            guard head == prefix.prefix(head.count) else { return stop(dataTask, Self.notThat) }
        }
        do {
            if handle == nil {
                FileManager.default.createFile(atPath: scratch.path, contents: nil)
                handle = try FileHandle(forWritingTo: scratch)
            }
            try handle?.write(contentsOf: data)
        } catch {
            stop(dataTask, error)
        }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        try? handle?.close()
        handle = nil
        let problem = failure ?? error ?? (head == prefix ? nil : Self.notThat)
        if let problem {
            try? FileManager.default.removeItem(at: scratch)
            continuation?.resume(throwing: problem)
        } else {
            continuation?.resume(returning: scratch)
        }
        continuation = nil
    }
}
