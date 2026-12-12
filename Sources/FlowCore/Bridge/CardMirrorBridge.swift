import Foundation
#if canImport(Darwin)
import Darwin
#elseif canImport(Glibc)
import Glibc
#elseif canImport(Musl)
import Musl
#endif

// MARK: - Cross-Platform POSIX Helpers

private enum POSIXBridge {
    #if canImport(Darwin)
    static let sockStream: Int32 = Darwin.SOCK_STREAM
    static let shutRDWR: Int32 = Darwin.SHUT_RDWR
    #else
    static let sockStream: Int32 = Int32(SOCK_STREAM.rawValue)
    static let shutRDWR: Int32 = Int32(SHUT_RDWR)
    #endif

    static func closeFD(_ fd: Int32) {
        #if canImport(Darwin)
        _ = Darwin.close(fd)
        #else
        _ = Glibc.close(fd)
        #endif
    }

    static func shutdownFD(_ fd: Int32) {
        #if canImport(Darwin)
        _ = Darwin.shutdown(fd, shutRDWR)
        #else
        _ = Glibc.shutdown(fd, shutRDWR)
        #endif
    }

    static func makeLoopbackAddress(port: UInt16) -> sockaddr_in {
        var addr = sockaddr_in()
        #if canImport(Darwin)
        addr.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
        #endif
        addr.sin_family = sa_family_t(AF_INET)
        addr.sin_port = port.bigEndian
        addr.sin_addr = in_addr(s_addr: UInt32(INADDR_LOOPBACK).bigEndian)
        return addr
    }

    static func configureNoSigPipe(_ fd: Int32) {
        #if canImport(Darwin)
        var one: Int32 = 1
        _ = setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &one, socklen_t(MemoryLayout<Int32>.size))
        #endif
    }

    static func setSocketTimeouts(_ fd: Int32, timeoutMs: Int) {
        let clampedMs = max(1, timeoutMs)
        var tv = timeval(
            tv_sec: clampedMs / 1000,
            tv_usec: numericCast((clampedMs % 1000) * 1000)
        )
        _ = setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &tv, socklen_t(MemoryLayout<timeval>.size))
        _ = setsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, &tv, socklen_t(MemoryLayout<timeval>.size))
    }

    static func sendBytes(_ fd: Int32, _ pointer: UnsafeRawPointer, _ count: Int) -> Int {
        #if canImport(Darwin)
        return Darwin.send(fd, pointer, count, 0)
        #else
        return Glibc.send(fd, pointer, count, Int32(MSG_NOSIGNAL))
        #endif
    }

    static func recvBytes(_ fd: Int32, _ pointer: UnsafeMutableRawPointer, _ count: Int) -> Int {
        #if canImport(Darwin)
        return Darwin.recv(fd, pointer, count, 0)
        #else
        return Glibc.recv(fd, pointer, count, 0)
        #endif
    }

    static func readPipe(_ fd: Int32, _ pointer: UnsafeMutableRawPointer, _ count: Int) -> Int {
        #if canImport(Darwin)
        return Darwin.read(fd, pointer, count)
        #else
        return Glibc.read(fd, pointer, count)
        #endif
    }

    static func writePipe(_ fd: Int32, _ pointer: UnsafeRawPointer, _ count: Int) -> Int {
        #if canImport(Darwin)
        return Darwin.write(fd, pointer, count)
        #else
        return Glibc.write(fd, pointer, count)
        #endif
    }

    static func readChunkedBody(
        fd: Int32,
        initial: Data,
        maxBytes: Int,
        deadline: TimeInterval
    ) -> Result<Data, CardMirrorTransportError> {
        var raw = initial
        var decoded = Data()
        var scratch = [UInt8](repeating: 0, count: 8192)
        let crlf = Data([0x0D, 0x0A])

        func ensure(_ minCount: Int) -> CardMirrorTransportError? {
            while raw.count < minCount {
                let prc = pollSingle(fd: fd, events: Int16(POLLIN), deadline: deadline)
                if prc == 0 { return .timeout }
                if prc < 0 { return .badResponse }
                let n = recvBytes(fd, &scratch, scratch.count)
                if n < 0 {
                    if errno == EINTR { continue }
                    if errno == EAGAIN || errno == EWOULDBLOCK { return .timeout }
                    return .badResponse
                }
                if n == 0 { return .badResponse }
                raw.append(contentsOf: scratch[0..<n])
            }
            return nil
        }

        while true {
            var lineRange = raw.range(of: crlf)
            while lineRange == nil {
                if raw.count > 1024 { return .failure(.badResponse) }
                if let err = ensure(raw.count + 1) { return .failure(err) }
                lineRange = raw.range(of: crlf)
            }
            guard let range = lineRange,
                  let sizeLine = String(data: raw[..<range.lowerBound], encoding: .utf8)
            else { return .failure(.badResponse) }
            raw.removeSubrange(..<range.upperBound)

            let hex = sizeLine.split(separator: ";", maxSplits: 1).first
                .map(String.init)?.trimmingCharacters(in: .whitespaces) ?? ""
            guard let chunkSize = Int(hex, radix: 16), chunkSize >= 0 else {
                return .failure(.badResponse)
            }
            if chunkSize == 0 { return .success(decoded) }
            if decoded.count + chunkSize > maxBytes { return .failure(.badResponse) }
            if let err = ensure(chunkSize + 2) { return .failure(err) }
            decoded.append(raw.prefix(chunkSize))
            raw.removeFirst(chunkSize)
            guard raw.prefix(2) == crlf else { return .failure(.badResponse) }
            raw.removeFirst(2)
        }
    }

    static func pollSingle(fd: Int32, events: Int16, deadline: TimeInterval) -> Int32 {
        while true {
            let remainingMs = Int32(ceil((deadline - Date().timeIntervalSinceReferenceDate) * 1000.0))
            if remainingMs <= 0 { return 0 }
            var pfd = pollfd(fd: fd, events: events, revents: 0)
            let rc = poll(&pfd, 1, remainingMs)
            if rc < 0 && errno == EINTR { continue }
            return rc
        }
    }

    static func writeAll(fd: Int32, data: Data, deadline: TimeInterval) -> Result<Void, CardMirrorTransportError> {
        let total = data.count
        var sent = 0
        return data.withUnsafeBytes { rawBuf in
            guard let base = rawBuf.baseAddress else { return .success(()) }
            while sent < total {
                let prc = pollSingle(fd: fd, events: Int16(POLLOUT), deadline: deadline)
                if prc == 0 { return .failure(.timeout) }
                if prc < 0 { return .failure(.notRunning) }

                let n = sendBytes(fd, base.advanced(by: sent), total - sent)
                if n < 0 {
                    if errno == EINTR { continue }
                    if errno == EAGAIN || errno == EWOULDBLOCK { return .failure(.timeout) }
                    return .failure(.notRunning)
                }
                if n == 0 { return .failure(.notRunning) }
                sent += n
            }
            return .success(())
        }
    }

    static func writeFileAtomically(data: Data, to destination: URL) throws {
        let dir = destination.deletingLastPathComponent()
        try FileManager.default.createDirectory(
            at: dir,
            withIntermediateDirectories: true,
            attributes: [.posixPermissions: 0o700]
        )
        _ = chmod(dir.path, 0o700)

        let suffix = CardMirrorHandshakeStore.generateSessionToken(length: 12)
        let tmpName = ".\(destination.lastPathComponent).\(suffix).tmp"
        let tmpURL = dir.appendingPathComponent(tmpName)

        let fd = creat(tmpURL.path, 0o600)
        guard fd >= 0 else {
            throw POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO)
        }
        _ = fchmod(fd, 0o600)

        var writeError: Error?
        data.withUnsafeBytes { rawBuf in
            guard let base = rawBuf.baseAddress else { return }
            var offset = 0
            while offset < data.count {
                let n = writePipe(fd, base.advanced(by: offset), data.count - offset)
                if n < 0 {
                    if errno == EINTR { continue }
                    writeError = POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO)
                    break
                }
                offset += n
            }
        }

        closeFD(fd)

        if let writeError {
            _ = unlink(tmpURL.path)
            throw writeError
        }

        if rename(tmpURL.path, destination.path) != 0 {
            let err = errno
            _ = unlink(tmpURL.path)
            throw POSIXError(POSIXErrorCode(rawValue: err) ?? .EIO)
        }
    }

    static func readRegularFileBounded(at url: URL, maxBytes: Int) -> Data? {
        var st = stat()
        guard stat(url.path, &st) == 0 else { return nil }
        guard (st.st_mode & S_IFMT) == S_IFREG else { return nil }
        guard st.st_size >= 0 && Int64(st.st_size) <= Int64(maxBytes) else { return nil }

        guard let handle = try? FileHandle(forReadingFrom: url) else { return nil }
        defer { try? handle.close() }
        guard let data = try? handle.read(upToCount: maxBytes + 1) else { return nil }
        guard data.count <= maxBytes else { return nil }
        return data
    }
}

// MARK: - HTTP Wire Primitives

public struct HTTPRequest: Equatable, Sendable {
    public var method: String
    public var target: String
    public var headers: [(name: String, value: String)]
    public var body: Data

    public init(
        method: String,
        target: String,
        headers: [(name: String, value: String)] = [],
        body: Data = Data()
    ) {
        self.method = method
        self.target = target
        self.headers = headers
        self.body = body
    }

    public init(
        method: String,
        target: String,
        headers: [String: String],
        body: Data = Data()
    ) {
        self.method = method
        self.target = target
        self.headers = headers.map { (name: $0.key, value: $0.value) }
        self.body = body
    }

    public func headerValues(named name: String) -> [String] {
        let lower = name.lowercased()
        return headers.compactMap { $0.name.lowercased() == lower ? $0.value : nil }
    }

    public func firstHeader(named name: String) -> String? {
        headerValues(named: name).first
    }

    public static func == (lhs: HTTPRequest, rhs: HTTPRequest) -> Bool {
        lhs.method == rhs.method &&
        lhs.target == rhs.target &&
        lhs.body == rhs.body &&
        lhs.headers.count == rhs.headers.count &&
        zip(lhs.headers, rhs.headers).allSatisfy { $0.name == $1.name && $0.value == $1.value }
    }
}

public struct HTTPResponse: Equatable, Sendable {
    public var status: Int
    public var body: Data
    public var contentType: String

    public init(status: Int, body: Data, contentType: String = "application/json; charset=utf-8") {
        self.status = status
        self.body = body
        self.contentType = contentType
    }

    public static func fromReply(_ reply: BridgeReply) -> HTTPResponse {
        let data = (try? JSONEncoder().encode(reply.body)) ?? Data("{\"ok\":false,\"error\":\"internal\"}".utf8)
        return HTTPResponse(status: reply.status, body: data)
    }

    public static func statusReason(for status: Int) -> String {
        switch status {
        case 200: return "OK"
        case 202: return "Accepted"
        case 400: return "Bad Request"
        case 403: return "Forbidden"
        case 404: return "Not Found"
        case 409: return "Conflict"
        case 413: return "Payload Too Large"
        case 500: return "Internal Server Error"
        case 503: return "Service Unavailable"
        default: return "Status"
        }
    }
}

// MARK: - Pure Testable Request Router

/// Enforces all CardMirror loopback security invariants and routes `/ping`, `/flow`, `/reveal`.
public final class CardMirrorRouter: Sendable {
    public let token: String
    public let appVersion: String
    public let onFlow: (@Sendable (BridgeFlowRequest) -> BridgeReply)?
    public let onReveal: (@Sendable (BridgeRevealRequest) -> BridgeReply)?

    public init(
        token: String,
        appVersion: String = CardMirrorConstants.defaultAppVersion,
        onFlow: (@Sendable (BridgeFlowRequest) -> BridgeReply)? = nil,
        onReveal: (@Sendable (BridgeRevealRequest) -> BridgeReply)? = nil
    ) {
        self.token = token
        self.appVersion = appVersion
        self.onFlow = onFlow
        self.onReveal = onReveal
    }

    /// Constant-time comparison preventing timing side-channels on `X-Bridge-Token`.
    public static func constantTimeEqual(_ lhs: String, _ rhs: String) -> Bool {
        let a = Array(lhs.utf8)
        let b = Array(rhs.utf8)
        var diff: UInt8 = a.count == b.count ? 0 : 1
        let maxLen = max(a.count, b.count)
        for i in 0..<maxLen {
            let ab: UInt8 = i < a.count ? a[i] : 0
            let bb: UInt8 = i < b.count ? b[i] : 0
            diff |= ab ^ bb
        }
        return diff == 0 && !a.isEmpty
    }

    /// Validates `Host` header against loopback DNS-rebinding attacks (`127.0.0.1` or `localhost`, optional `:port`).
    public static func isAllowedLoopbackHost(_ rawHost: String) -> Bool {
        let trimmed = rawHost.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !trimmed.isEmpty else { return false }

        let parts = trimmed.split(separator: ":", omittingEmptySubsequences: false)
        let host: String
        switch parts.count {
        case 1:
            host = String(parts[0])
        case 2:
            host = String(parts[0])
            guard let portNum = Int(parts[1]), (1...65535).contains(portNum), String(portNum) == String(parts[1]) else {
                return false
            }
        default:
            return false
        }
        return host == "127.0.0.1" || host == "localhost"
    }

    /// Validates browser-origin, DNS-rebinding Host, and `X-Bridge-Token` headers prior to routing.
    public func validateSecurityHeaders(_ request: HTTPRequest) -> BridgeReply? {
        // 1. Reject any browser-originated request carrying Origin or Referer.
        if !request.headerValues(named: "origin").isEmpty || !request.headerValues(named: "referer").isEmpty {
            return .unauthorized()
        }

        // 2. DNS rebinding defense: Host header (when present) must be 127.0.0.1 or localhost (optional :port).
        let hostValues = request.headerValues(named: "host")
        if hostValues.count > 1 {
            return .unauthorized()
        }
        if let host = hostValues.first, !Self.isAllowedLoopbackHost(host) {
            return .unauthorized()
        }

        // 3. Constant-time compare X-Bridge-Token against active session token.
        let tokenValues = request.headerValues(named: "x-bridge-token")
        guard tokenValues.count == 1,
              Self.constantTimeEqual(tokenValues[0].trimmingCharacters(in: .whitespaces), token)
        else {
            return .unauthorized()
        }

        return nil
    }

    /// Executes full security validation, body/item caps, and route dispatch.
    public func handle(_ request: HTTPRequest) -> BridgeReply {
        if let rejected = validateSecurityHeaders(request) {
            return rejected
        }

        // 4. Body size cap (4 MiB).
        if request.body.count > CardMirrorConstants.maxBodyBytes {
            return .badRequest()
        }

        let method = request.method.uppercased()
        let path = request.target.split(separator: "?", maxSplits: 1, omittingEmptySubsequences: false).first.map(String.init) ?? request.target

        switch (method, path) {
        case ("GET", "/ping"):
            return .ok(.ping(
                app: CardMirrorConstants.appId,
                appVersion: appVersion,
                schema: CardMirrorConstants.schemaVersion,
                kind: CardMirrorConstants.appKind
            ))

        case ("POST", "/flow"):
            guard let decoded = try? JSONDecoder().decode(BridgeFlowRequest.self, from: request.body) else {
                return .badRequest()
            }
            // 5. Item count cap (512).
            if decoded.items.count > CardMirrorConstants.maxItems {
                return .badRequest()
            }
            if let onFlow {
                return onFlow(decoded)
            }
            return .ok(BridgeReplyBody(ok: true, written: 0))

        case ("POST", "/reveal"):
            guard let decoded = try? JSONDecoder().decode(BridgeRevealRequest.self, from: request.body),
                  !decoded.effectiveKeys.isEmpty
            else {
                return .badRequest()
            }
            if let onReveal {
                return onReveal(decoded)
            }
            return .ok(BridgeReplyBody(ok: true, matched: false))

        default:
            return .notFound()
        }
    }
}

// MARK: - Loopback HTTP/1.1 Server

public enum LoopbackServerError: Error, Sendable {
    case socketFailed(Int32)
    case bindFailed(Int32)
    case listenFailed(Int32)
    case getsocknameFailed(Int32)
    case pipeFailed(Int32)
}

/// Minimal cross-platform POSIX loopback HTTP/1.1 server bound strictly to `127.0.0.1:0`.
/// Uses a self-pipe with `poll()` so `stop()` terminates cleanly and immediately on both Linux and macOS.
public final class LoopbackHTTPServer: @unchecked Sendable {
    public let port: UInt16

    private let maxBodyBytes: Int
    private let maxHeaderBytes: Int
    private let connectionTimeoutMs: Int
    private let preBodyCheck: (@Sendable (HTTPRequest) -> HTTPResponse?)?
    private let handler: @Sendable (HTTPRequest) -> HTTPResponse

    private let stateLock = NSLock()
    private var listenFD: Int32
    private var wakeReadFD: Int32
    private var wakeWriteFD: Int32
    private var isStopped: Bool = false

    private let acceptQueue = DispatchQueue(label: "flowcore.cardmirror.server.accept")
    private let workerQueue = DispatchQueue(label: "flowcore.cardmirror.server.worker", attributes: .concurrent)
    private let activeGroup = DispatchGroup()

    public convenience init(
        router: CardMirrorRouter,
        maxBodyBytes: Int = CardMirrorConstants.maxBodyBytes,
        connectionTimeoutMs: Int = 5000
    ) throws {
        try self.init(
            maxBodyBytes: maxBodyBytes,
            connectionTimeoutMs: connectionTimeoutMs,
            preBodyCheck: { request in
                router.validateSecurityHeaders(request).map(HTTPResponse.fromReply)
            },
            handler: { request in
                HTTPResponse.fromReply(router.handle(request))
            }
        )
    }

    public init(
        maxBodyBytes: Int = CardMirrorConstants.maxBodyBytes,
        maxHeaderBytes: Int = 64 * 1024,
        connectionTimeoutMs: Int = 5000,
        preBodyCheck: (@Sendable (HTTPRequest) -> HTTPResponse?)? = nil,
        handler: @escaping @Sendable (HTTPRequest) -> HTTPResponse
    ) throws {
        self.maxBodyBytes = maxBodyBytes
        self.maxHeaderBytes = maxHeaderBytes
        self.connectionTimeoutMs = connectionTimeoutMs
        self.preBodyCheck = preBodyCheck
        self.handler = handler

        var pipeFDs: [Int32] = [-1, -1]
        guard pipe(&pipeFDs) == 0 else {
            throw LoopbackServerError.pipeFailed(errno)
        }

        let fd = socket(AF_INET, POSIXBridge.sockStream, 0)
        guard fd >= 0 else {
            let err = errno
            POSIXBridge.closeFD(pipeFDs[0])
            POSIXBridge.closeFD(pipeFDs[1])
            throw LoopbackServerError.socketFailed(err)
        }

        POSIXBridge.configureNoSigPipe(fd)
        var reuse: Int32 = 1
        _ = setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &reuse, socklen_t(MemoryLayout<Int32>.size))

        var addr = POSIXBridge.makeLoopbackAddress(port: 0)
        let bindRC = withUnsafePointer(to: &addr) { ptr in
            ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { saPtr in
                bind(fd, saPtr, socklen_t(MemoryLayout<sockaddr_in>.size))
            }
        }
        guard bindRC == 0 else {
            let err = errno
            POSIXBridge.closeFD(fd)
            POSIXBridge.closeFD(pipeFDs[0])
            POSIXBridge.closeFD(pipeFDs[1])
            throw LoopbackServerError.bindFailed(err)
        }

        guard listen(fd, 64) == 0 else {
            let err = errno
            POSIXBridge.closeFD(fd)
            POSIXBridge.closeFD(pipeFDs[0])
            POSIXBridge.closeFD(pipeFDs[1])
            throw LoopbackServerError.listenFailed(err)
        }

        var boundAddr = sockaddr_in()
        var boundLen = socklen_t(MemoryLayout<sockaddr_in>.size)
        let nameRC = withUnsafeMutablePointer(to: &boundAddr) { ptr in
            ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { saPtr in
                getsockname(fd, saPtr, &boundLen)
            }
        }
        guard nameRC == 0 else {
            let err = errno
            POSIXBridge.closeFD(fd)
            POSIXBridge.closeFD(pipeFDs[0])
            POSIXBridge.closeFD(pipeFDs[1])
            throw LoopbackServerError.getsocknameFailed(err)
        }

        self.port = UInt16(bigEndian: boundAddr.sin_port)
        self.listenFD = fd
        self.wakeReadFD = pipeFDs[0]
        self.wakeWriteFD = pipeFDs[1]

        activeGroup.enter()
        acceptQueue.async { [weak self] in
            self?.runAcceptLoop()
        }
    }

    deinit {
        stop()
    }

    public func stop() {
        let shouldWake: Bool
        let writeFD: Int32

        stateLock.lock()
        if isStopped {
            shouldWake = false
            writeFD = -1
        } else {
            isStopped = true
            shouldWake = true
            writeFD = wakeWriteFD
        }
        stateLock.unlock()

        if shouldWake && writeFD >= 0 {
            var byte: UInt8 = 1
            _ = POSIXBridge.writePipe(writeFD, &byte, 1)
        }

        activeGroup.wait()

        stateLock.lock()
        if listenFD >= 0 {
            POSIXBridge.closeFD(listenFD)
            listenFD = -1
        }
        if wakeReadFD >= 0 {
            POSIXBridge.closeFD(wakeReadFD)
            wakeReadFD = -1
        }
        if wakeWriteFD >= 0 {
            POSIXBridge.closeFD(wakeWriteFD)
            wakeWriteFD = -1
        }
        stateLock.unlock()
    }

    private func runAcceptLoop() {
        defer { activeGroup.leave() }

        while true {
            stateLock.lock()
            let stopped = isStopped
            let lfd = listenFD
            let wfd = wakeReadFD
            stateLock.unlock()

            if stopped || lfd < 0 || wfd < 0 { break }

            var pfds = [
                pollfd(fd: lfd, events: Int16(POLLIN), revents: 0),
                pollfd(fd: wfd, events: Int16(POLLIN), revents: 0),
            ]
            let rc = poll(&pfds, 2, -1)
            if rc < 0 {
                if errno == EINTR { continue }
                break
            }
            if (pfds[1].revents & Int16(POLLIN | POLLHUP | POLLERR)) != 0 {
                break
            }
            if (pfds[0].revents & Int16(POLLIN)) != 0 {
                var clientAddr = sockaddr_in()
                var clientLen = socklen_t(MemoryLayout<sockaddr_in>.size)
                let clientFD = withUnsafeMutablePointer(to: &clientAddr) { ptr in
                    ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { saPtr in
                        accept(lfd, saPtr, &clientLen)
                    }
                }
                if clientFD < 0 {
                    if errno == EINTR { continue }
                    continue
                }

                activeGroup.enter()
                workerQueue.async { [weak self] in
                    defer {
                        POSIXBridge.shutdownFD(clientFD)
                        POSIXBridge.closeFD(clientFD)
                        self?.activeGroup.leave()
                    }
                    self?.handleConnection(clientFD)
                }
            }
        }
    }

    private func handleConnection(_ fd: Int32) {
        POSIXBridge.configureNoSigPipe(fd)
        POSIXBridge.setSocketTimeouts(fd, timeoutMs: connectionTimeoutMs)
        let deadline = Date().timeIntervalSinceReferenceDate + Double(connectionTimeoutMs) / 1000.0

        let response: HTTPResponse
        switch readHTTPRequest(fd: fd, deadline: deadline) {
        case .request(let request):
            response = handler(request)
        case .early(let earlyResponse):
            response = earlyResponse
        }

        let wire = Self.serializeResponse(response)
        _ = POSIXBridge.writeAll(fd: fd, data: wire, deadline: deadline)
    }

    private enum ReadRequestOutcome {
        case request(HTTPRequest)
        case early(HTTPResponse)
    }

    private func readHTTPRequest(fd: Int32, deadline: TimeInterval) -> ReadRequestOutcome {
        let headerTerminator = Data([0x0D, 0x0A, 0x0D, 0x0A]) // \r\n\r\n
        var buffer = Data()
        var chunk = [UInt8](repeating: 0, count: 8192)
        var headerRange: Range<Data.Index>?

        while headerRange == nil {
            let prc = POSIXBridge.pollSingle(fd: fd, events: Int16(POLLIN), deadline: deadline)
            if prc <= 0 {
                return .early(HTTPResponse.fromReply(.badRequest()))
            }
            let n = POSIXBridge.recvBytes(fd, &chunk, chunk.count)
            if n < 0 {
                if errno == EINTR { continue }
                return .early(HTTPResponse.fromReply(.badRequest()))
            }
            if n == 0 {
                return .early(HTTPResponse.fromReply(.badRequest()))
            }
            buffer.append(contentsOf: chunk[0..<n])
            if let found = buffer.range(of: headerTerminator) {
                headerRange = found
            } else if buffer.count > maxHeaderBytes {
                return .early(HTTPResponse.fromReply(.badRequest()))
            }
        }

        guard let headerEnd = headerRange,
              headerEnd.lowerBound <= maxHeaderBytes,
              let headerString = String(data: buffer[..<headerEnd.lowerBound], encoding: .utf8)
        else {
            return .early(HTTPResponse.fromReply(.badRequest()))
        }

        let lines = headerString.components(separatedBy: "\r\n")
        guard let requestLine = lines.first, !requestLine.isEmpty else {
            return .early(HTTPResponse.fromReply(.badRequest()))
        }
        let reqParts = requestLine.split(separator: " ", omittingEmptySubsequences: true)
        guard reqParts.count == 3, reqParts[2].hasPrefix("HTTP/1.") else {
            return .early(HTTPResponse.fromReply(.badRequest()))
        }

        let method = String(reqParts[0])
        let target = String(reqParts[1])
        var headers: [(name: String, value: String)] = []
        for line in lines.dropFirst() {
            if line.isEmpty { continue }
            guard let colon = line.firstIndex(of: ":") else {
                return .early(HTTPResponse.fromReply(.badRequest()))
            }
            let name = String(line[..<colon]).trimmingCharacters(in: .whitespaces)
            let value = String(line[line.index(after: colon)...]).trimmingCharacters(in: .whitespaces)
            headers.append((name: name, value: value))
        }

        let headerOnlyRequest = HTTPRequest(method: method, target: target, headers: headers, body: Data())
        if let rejected = preBodyCheck?(headerOnlyRequest) {
            return .early(rejected)
        }

        var bodyBuffer = Data(buffer[headerEnd.upperBound...])
        let transferEncodings = headerOnlyRequest.headerValues(named: "transfer-encoding")
        let isChunked = transferEncodings.contains { $0.lowercased().contains("chunked") }

        if isChunked {
            switch POSIXBridge.readChunkedBody(fd: fd, initial: bodyBuffer, maxBytes: maxBodyBytes, deadline: deadline) {
            case .success(let body):
                return .request(HTTPRequest(method: method, target: target, headers: headers, body: body))
            case .failure:
                return .early(HTTPResponse.fromReply(.badRequest()))
            }
        }

        let contentLengths = headerOnlyRequest.headerValues(named: "content-length")
        let contentLength: Int
        if contentLengths.isEmpty {
            contentLength = 0
        } else {
            let parsedLengths = contentLengths.compactMap { Int($0.trimmingCharacters(in: .whitespaces)) }
            guard parsedLengths.count == contentLengths.count,
                  let firstLen = parsedLengths.first,
                  firstLen >= 0,
                  parsedLengths.allSatisfy({ $0 == firstLen })
            else {
                return .early(HTTPResponse.fromReply(.badRequest()))
            }
            contentLength = firstLen
        }

        if contentLength > maxBodyBytes {
            return .early(HTTPResponse.fromReply(.badRequest()))
        }

        while bodyBuffer.count < contentLength {
            let prc = POSIXBridge.pollSingle(fd: fd, events: Int16(POLLIN), deadline: deadline)
            if prc <= 0 {
                return .early(HTTPResponse.fromReply(.badRequest()))
            }
            let remaining = contentLength - bodyBuffer.count
            let toRead = min(chunk.count, remaining)
            let n = POSIXBridge.recvBytes(fd, &chunk, toRead)
            if n < 0 {
                if errno == EINTR { continue }
                return .early(HTTPResponse.fromReply(.badRequest()))
            }
            if n == 0 {
                return .early(HTTPResponse.fromReply(.badRequest()))
            }
            bodyBuffer.append(contentsOf: chunk[0..<n])
        }

        let body = bodyBuffer.count > contentLength ? Data(bodyBuffer.prefix(contentLength)) : bodyBuffer
        return .request(HTTPRequest(method: method, target: target, headers: headers, body: body))
    }

    private static func serializeResponse(_ response: HTTPResponse) -> Data {
        let reason = HTTPResponse.statusReason(for: response.status)
        let head = "HTTP/1.1 \(response.status) \(reason)\r\n" +
            "Content-Type: \(response.contentType)\r\n" +
            "Content-Length: \(response.body.count)\r\n" +
            "Connection: close\r\n\r\n"
        var out = Data(head.utf8)
        out.append(response.body)
        return out
    }
}

// MARK: - Loopback HTTP/1.1 Client

/// Minimal cross-platform POSIX loopback HTTP/1.1 client preserving 4xx/5xx JSON error bodies.
public enum LoopbackHTTPClient {
    public static func postJSON(
        port: UInt16,
        path: String,
        token: String,
        body: Data,
        appId: String = CardMirrorConstants.appId,
        timeoutMs: Int = CardMirrorConstants.defaultTimeoutMs
    ) -> Result<HTTPResponse, CardMirrorTransportError> {
        let headers: [(name: String, value: String)] = [
            ("Host", "127.0.0.1:\(port)"),
            ("Content-Type", "application/json"),
            ("X-Bridge-Token", token),
            ("X-App-Id", appId),
        ]
        return send(
            port: port,
            method: "POST",
            path: path,
            headers: headers,
            body: body,
            timeoutMs: timeoutMs
        )
    }

    public static func send(
        port: UInt16,
        method: String,
        path: String,
        headers: [(name: String, value: String)] = [],
        body: Data = Data(),
        timeoutMs: Int = CardMirrorConstants.defaultTimeoutMs
    ) -> Result<HTTPResponse, CardMirrorTransportError> {
        let fd = socket(AF_INET, POSIXBridge.sockStream, 0)
        guard fd >= 0 else { return .failure(.notRunning) }
        defer {
            POSIXBridge.shutdownFD(fd)
            POSIXBridge.closeFD(fd)
        }

        POSIXBridge.configureNoSigPipe(fd)
        POSIXBridge.setSocketTimeouts(fd, timeoutMs: timeoutMs)
        let deadline = Date().timeIntervalSinceReferenceDate + Double(max(1, timeoutMs)) / 1000.0

        var addr = POSIXBridge.makeLoopbackAddress(port: port)
        let connectRC = withUnsafePointer(to: &addr) { ptr in
            ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { saPtr in
                connect(fd, saPtr, socklen_t(MemoryLayout<sockaddr_in>.size))
            }
        }
        if connectRC != 0 {
            let err = errno
            if err == ETIMEDOUT || err == EAGAIN || err == EINPROGRESS {
                return .failure(.timeout)
            }
            return .failure(.notRunning)
        }

        var requestText = "\(method) \(path) HTTP/1.1\r\n"
        let hasHost = headers.contains { $0.name.lowercased() == "host" }
        if !hasHost {
            requestText += "Host: 127.0.0.1:\(port)\r\n"
        }
        for header in headers {
            requestText += "\(header.name): \(header.value)\r\n"
        }
        requestText += "Content-Length: \(body.count)\r\n"
        requestText += "Connection: close\r\n\r\n"

        var wire = Data(requestText.utf8)
        wire.append(body)

        if case .failure(let err) = POSIXBridge.writeAll(fd: fd, data: wire, deadline: deadline) {
            return .failure(err)
        }

        return readResponse(fd: fd, deadline: deadline)
    }

    private static func readResponse(fd: Int32, deadline: TimeInterval) -> Result<HTTPResponse, CardMirrorTransportError> {
        let terminator = Data([0x0D, 0x0A, 0x0D, 0x0A])
        var buffer = Data()
        var scratch = [UInt8](repeating: 0, count: 8192)
        var headerRange: Range<Data.Index>?

        while headerRange == nil {
            let prc = POSIXBridge.pollSingle(fd: fd, events: Int16(POLLIN), deadline: deadline)
            if prc == 0 { return .failure(.timeout) }
            if prc < 0 { return .failure(.badResponse) }

            let n = POSIXBridge.recvBytes(fd, &scratch, scratch.count)
            if n < 0 {
                if errno == EINTR { continue }
                if errno == EAGAIN || errno == EWOULDBLOCK { return .failure(.timeout) }
                return .failure(.badResponse)
            }
            if n == 0 {
                return .failure(.badResponse)
            }
            buffer.append(contentsOf: scratch[0..<n])
            if let found = buffer.range(of: terminator) {
                headerRange = found
            } else if buffer.count > 64 * 1024 {
                return .failure(.badResponse)
            }
        }

        guard let headerEnd = headerRange,
              let headerStr = String(data: buffer[..<headerEnd.lowerBound], encoding: .utf8)
        else {
            return .failure(.badResponse)
        }

        let lines = headerStr.components(separatedBy: "\r\n")
        guard let statusLine = lines.first else { return .failure(.badResponse) }
        let statusParts = statusLine.split(separator: " ", maxSplits: 2, omittingEmptySubsequences: true)
        guard statusParts.count >= 2,
              statusParts[0].hasPrefix("HTTP/1."),
              let statusCode = Int(statusParts[1])
        else {
            return .failure(.badResponse)
        }

        var contentLength: Int?
        var isChunked = false
        var contentType = "application/json"

        for line in lines.dropFirst() {
            guard let colon = line.firstIndex(of: ":") else { continue }
            let name = String(line[..<colon]).trimmingCharacters(in: .whitespaces).lowercased()
            let value = String(line[line.index(after: colon)...]).trimmingCharacters(in: .whitespaces)
            if name == "content-length", let parsed = Int(value), parsed >= 0 {
                contentLength = parsed
            } else if name == "transfer-encoding", value.lowercased().contains("chunked") {
                isChunked = true
            } else if name == "content-type" {
                contentType = value
            }
        }

        var bodyData = Data(buffer[headerEnd.upperBound...])

        if isChunked {
            switch POSIXBridge.readChunkedBody(
                fd: fd,
                initial: bodyData,
                maxBytes: CardMirrorConstants.maxBodyBytes,
                deadline: deadline
            ) {
            case .success(let decoded):
                return .success(HTTPResponse(status: statusCode, body: decoded, contentType: contentType))
            case .failure(let err):
                return .failure(err)
            }
        }

        if let expected = contentLength {
            guard expected <= CardMirrorConstants.maxBodyBytes else { return .failure(.badResponse) }
            while bodyData.count < expected {
                let prc = POSIXBridge.pollSingle(fd: fd, events: Int16(POLLIN), deadline: deadline)
                if prc == 0 { return .failure(.timeout) }
                if prc < 0 { return .failure(.badResponse) }
                let n = POSIXBridge.recvBytes(fd, &scratch, min(scratch.count, expected - bodyData.count))
                if n < 0 {
                    if errno == EINTR { continue }
                    if errno == EAGAIN || errno == EWOULDBLOCK { return .failure(.timeout) }
                    return .failure(.badResponse)
                }
                if n == 0 { return .failure(.badResponse) }
                bodyData.append(contentsOf: scratch[0..<n])
            }
            if bodyData.count > expected {
                bodyData = Data(bodyData.prefix(expected))
            }
            return .success(HTTPResponse(status: statusCode, body: bodyData, contentType: contentType))
        }

        // No Content-Length: read until EOF.
        while true {
            let prc = POSIXBridge.pollSingle(fd: fd, events: Int16(POLLIN), deadline: deadline)
            if prc == 0 { return .failure(.timeout) }
            if prc < 0 { return .failure(.badResponse) }
            let n = POSIXBridge.recvBytes(fd, &scratch, scratch.count)
            if n < 0 {
                if errno == EINTR { continue }
                if errno == EAGAIN || errno == EWOULDBLOCK { return .failure(.timeout) }
                return .failure(.badResponse)
            }
            if n == 0 { break }
            if bodyData.count + n > CardMirrorConstants.maxBodyBytes {
                return .failure(.badResponse)
            }
            bodyData.append(contentsOf: scratch[0..<n])
        }

        return .success(HTTPResponse(status: statusCode, body: bodyData, contentType: contentType))
    }
}

// MARK: - Handshake Store

public struct BridgeIdentityFile: Equatable, Hashable, Codable, Sendable {
    public var schema: Int
    public var app: String
    public var appVersion: String
    public var kind: String

    public init(
        schema: Int = CardMirrorConstants.schemaVersion,
        app: String = CardMirrorConstants.appId,
        appVersion: String = CardMirrorConstants.defaultAppVersion,
        kind: String = CardMirrorConstants.appKind
    ) {
        self.schema = schema
        self.app = app
        self.appVersion = appVersion
        self.kind = kind
    }
}

public struct BridgeSessionFile: Equatable, Hashable, Codable, Sendable {
    public var port: UInt16
    public var token: String
    public var pid: Int32

    public init(port: UInt16, token: String, pid: Int32 = ProcessInfo.processInfo.processIdentifier) {
        self.port = port
        self.token = token
        self.pid = pid
    }
}

public struct BridgePeerInfo: Equatable, Hashable, Sendable {
    public var port: UInt16
    public var token: String
    public var pid: Int32?
    public var app: String?
    public var appVersion: String?
    public var schema: Int?

    public init(
        port: UInt16,
        token: String,
        pid: Int32? = nil,
        app: String? = nil,
        appVersion: String? = nil,
        schema: Int? = nil
    ) {
        self.port = port
        self.token = token
        self.pid = pid
        self.app = app
        self.appVersion = appVersion
        self.schema = schema
    }
}

public enum BridgePeerLookup: Equatable, Hashable, Sendable {
    case notRegistered
    case notRunning
    case running(BridgePeerInfo)
}

/// Manages `cardmirror-bridge` handshake files with `0700` dir, `0600` atomic writes, and 64 KiB bounded reads.
public struct CardMirrorHandshakeStore: Sendable {
    public let directory: URL

    public init(directory: URL = CardMirrorHandshakeStore.defaultBridgeDirectory()) {
        self.directory = directory
    }

    public var identityFileURL: URL {
        directory.appendingPathComponent("\(CardMirrorConstants.appId).json")
    }

    public var sessionFileURL: URL {
        directory.appendingPathComponent("\(CardMirrorConstants.appId).session.json")
    }

    public var peerIdentityFileURL: URL {
        directory.appendingPathComponent("\(CardMirrorConstants.peerAppId).json")
    }

    public var peerSessionFileURL: URL {
        directory.appendingPathComponent("\(CardMirrorConstants.peerAppId).session.json")
    }

    /// Resolves bridge directory:
    /// 1. `CARDMIRROR_BRIDGE_DIR` if non-empty
    /// 2. macOS: `~/Library/Application Support/cardmirror-bridge`
    /// 3. Linux: `${XDG_DATA_HOME:-~/.local/share}/cardmirror-bridge`
    public static func defaultBridgeDirectory(
        environment: [String: String] = ProcessInfo.processInfo.environment,
        homeDirectory: URL = FileManager.default.homeDirectoryForCurrentUser
    ) -> URL {
        if let override = environment["CARDMIRROR_BRIDGE_DIR"]?.trimmingCharacters(in: .whitespacesAndNewlines),
           !override.isEmpty {
            return URL(fileURLWithPath: override, isDirectory: true)
        }
        #if os(macOS)
        return homeDirectory.appendingPathComponent("Library/Application Support/cardmirror-bridge", isDirectory: true)
        #else
        if let xdg = environment["XDG_DATA_HOME"]?.trimmingCharacters(in: .whitespacesAndNewlines),
           !xdg.isEmpty {
            return URL(fileURLWithPath: xdg, isDirectory: true)
                .appendingPathComponent("cardmirror-bridge", isDirectory: true)
        }
        return homeDirectory.appendingPathComponent(".local/share/cardmirror-bridge", isDirectory: true)
        #endif
    }

    public static func generateSessionToken(length: Int = CardMirrorConstants.sessionTokenLength) -> String {
        let alphabet = Array("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789")
        var rng = SystemRandomNumberGenerator()
        return String((0..<length).map { _ in alphabet[Int.random(in: 0..<alphabet.count, using: &rng)] })
    }

    public func writeIdentity(appVersion: String = CardMirrorConstants.defaultAppVersion) throws {
        let identity = BridgeIdentityFile(appVersion: appVersion)
        let data = try JSONEncoder().encode(identity)
        try POSIXBridge.writeFileAtomically(data: data, to: identityFileURL)
    }

    public func writeSession(port: UInt16, token: String, pid: Int32 = ProcessInfo.processInfo.processIdentifier) throws {
        let session = BridgeSessionFile(port: port, token: token, pid: pid)
        let data = try JSONEncoder().encode(session)
        try POSIXBridge.writeFileAtomically(data: data, to: sessionFileURL)
    }

    /// Removes only our session file; keeps `debate-autopilot.json` so CardMirror retains us in its picker.
    public func removeSession() {
        _ = unlink(sessionFileURL.path)
    }

    private struct RawPeerIdentity: Decodable {
        var schema: Int?
        var app: String?
        var appVersion: String?
        var port: UInt16?
        var token: String?
        var pid: Int32?
    }

    private struct RawPeerSession: Decodable {
        var port: UInt16?
        var token: String?
        var pid: Int32?
    }

    /// Reads CardMirror's peer handshake (`cardmirror.json` + `cardmirror.session.json`,
    /// falling back to pre-split combined `cardmirror.json` if it carries `port` & `token`).
    public func readPeer() -> BridgePeerLookup {
        let identityData = POSIXBridge.readRegularFileBounded(
            at: peerIdentityFileURL,
            maxBytes: CardMirrorConstants.maxHandshakeBytes
        )
        let identity = identityData.flatMap { try? JSONDecoder().decode(RawPeerIdentity.self, from: $0) }

        if let sessionData = POSIXBridge.readRegularFileBounded(
            at: peerSessionFileURL,
            maxBytes: CardMirrorConstants.maxHandshakeBytes
        ),
           let session = try? JSONDecoder().decode(RawPeerSession.self, from: sessionData),
           let port = session.port, port > 0,
           let token = session.token, !token.isEmpty
        {
            return .running(BridgePeerInfo(
                port: port,
                token: token,
                pid: session.pid,
                app: identity?.app ?? CardMirrorConstants.peerAppId,
                appVersion: identity?.appVersion,
                schema: identity?.schema
            ))
        }

        // Pre-split combined `cardmirror.json` fallback.
        if let identity,
           let port = identity.port, port > 0,
           let token = identity.token, !token.isEmpty
        {
            return .running(BridgePeerInfo(
                port: port,
                token: token,
                pid: identity.pid,
                app: identity.app ?? CardMirrorConstants.peerAppId,
                appVersion: identity.appVersion,
                schema: identity.schema
            ))
        }

        if identity != nil || FileManager.default.fileExists(atPath: peerIdentityFileURL.path) {
            return .notRunning
        }
        return .notRegistered
    }
}

// MARK: - Outbound Call Results & Protocol

public enum CardMirrorTransportError: String, Error, Equatable, Hashable, Sendable {
    case notRegistered = "not-registered"
    case notRunning = "not-running"
    case timeout = "timeout"
    case badResponse = "bad-response"
}

public struct CardMirrorSuccessPayload: Equatable, Hashable, Sendable {
    public var source: String?
    public var sources: [String]?
    public var key: String?
    public var keys: [String]?
    public var docTitle: String?

    public init(
        source: String? = nil,
        sources: [String]? = nil,
        key: String? = nil,
        keys: [String]? = nil,
        docTitle: String? = nil
    ) {
        self.source = source
        self.sources = sources
        self.key = key
        self.keys = keys
        self.docTitle = docTitle
    }
}

public enum CardMirrorCallResult: Equatable, Hashable, Sendable {
    case ok(CardMirrorSuccessPayload)
    case pending(message: String? = nil)
    case refused(code: String, status: Int, message: String? = nil)
    case transportError(CardMirrorTransportError)

    /// Distinct reason code used for session-once error notifications.
    public var failureReason: String? {
        switch self {
        case .ok:
            return nil
        case .pending:
            return "pending"
        case .refused(let code, _, _):
            return code
        case .transportError(let error):
            return error.rawValue
        }
    }
}

/// Abstract outbound bridge client (implemented by `CardMirrorBridge` and testable mocks).
public protocol CardMirrorBridgeClient: Sendable {
    func jump(source token: String) -> CardMirrorCallResult
    func sendToDoc(text: String, textType: CardMirrorTextType, newParagraph: Bool, omitted: Bool) -> CardMirrorCallResult
    func replace(source token: String, text: String) -> CardMirrorCallResult
    func insertAfter(source aboveToken: String, text: String) -> CardMirrorCallResult
}

public extension CardMirrorBridgeClient {
    func sendToDoc(text: String, textType: CardMirrorTextType) -> CardMirrorCallResult {
        sendToDoc(text: text, textType: textType, newParagraph: true, omitted: false)
    }
}

// MARK: - CardMirror Bridge Coordinator

/// Coordinates lazy loopback listener activation, handshake files, inbound callbacks, and outbound RPCs.
public final class CardMirrorBridge: CardMirrorBridgeClient, @unchecked Sendable {
    public let store: CardMirrorHandshakeStore
    public let appVersion: String
    public let timeoutMs: Int
    public let pollInterval: TimeInterval

    private let lock = NSLock()
    private let pollQueue = DispatchQueue(label: "flowcore.cardmirror.bridge.poll")

    private var enabled: Bool = false
    private var server: LoopbackHTTPServer?
    private var currentToken: String?
    private var pollTimer: DispatchSourceTimer?

    private var flowHandler: (@Sendable (BridgeFlowRequest) -> BridgeReply)?
    private var revealHandler: (@Sendable (BridgeRevealRequest) -> BridgeReply)?

    public init(
        store: CardMirrorHandshakeStore = CardMirrorHandshakeStore(),
        appVersion: String = CardMirrorConstants.defaultAppVersion,
        timeoutMs: Int = CardMirrorConstants.defaultTimeoutMs,
        pollInterval: TimeInterval = CardMirrorConstants.defaultPollIntervalSeconds
    ) {
        self.store = store
        self.appVersion = appVersion
        self.timeoutMs = timeoutMs
        self.pollInterval = pollInterval
    }

    deinit {
        shutdown()
    }

    public var isEnabled: Bool {
        lock.lock()
        defer { lock.unlock() }
        return enabled
    }

    public var isListening: Bool {
        lock.lock()
        defer { lock.unlock() }
        return server != nil
    }

    public var listeningPort: UInt16? {
        lock.lock()
        defer { lock.unlock() }
        return server?.port
    }

    public var activeToken: String? {
        lock.lock()
        defer { lock.unlock() }
        return currentToken
    }

    public func setHandlers(
        onFlow: (@Sendable (BridgeFlowRequest) -> BridgeReply)?,
        onReveal: (@Sendable (BridgeRevealRequest) -> BridgeReply)?
    ) {
        lock.lock()
        flowHandler = onFlow
        revealHandler = onReveal
        lock.unlock()
    }

    /// Toggles `cardmirrorEnabled`. When `false`, zero sockets are opened and any active session is torn down.
    public func setEnabled(_ isEnabled: Bool) {
        if isEnabled {
            lock.lock()
            enabled = true
            lock.unlock()

            try? store.writeIdentity(appVersion: appVersion)
            refreshPeerState()
            startPollingTimer()
        } else {
            stopInternal(disableFlag: true)
        }
    }

    /// Checks CardMirror's session file on demand and lazily binds or tears down our local listener.
    public func refreshPeerState() {
        lock.lock()
        let isCurrentlyEnabled = enabled
        let hasServer = server != nil
        lock.unlock()

        guard isCurrentlyEnabled else {
            if hasServer {
                teardownServer()
            }
            return
        }

        switch store.readPeer() {
        case .running:
            if !hasServer {
                startServerIfNeeded()
            }
        case .notRunning, .notRegistered:
            if hasServer {
                teardownServer()
            }
        }
    }

    /// Cleanly tears down polling, socket listener, and session file (leaving `debate-autopilot.json` intact).
    public func shutdown() {
        stopInternal(disableFlag: true)
    }

    private func startPollingTimer() {
        lock.lock()
        if pollTimer != nil {
            lock.unlock()
            return
        }
        let timer = DispatchSource.makeTimerSource(queue: pollQueue)
        let intervalNs = max(50_000_000, Int(pollInterval * 1_000_000_000))
        timer.schedule(deadline: .now() + .nanoseconds(intervalNs), repeating: .nanoseconds(intervalNs))
        timer.setEventHandler { [weak self] in
            self?.refreshPeerState()
        }
        pollTimer = timer
        lock.unlock()
        timer.resume()
    }

    private func startServerIfNeeded() {
        let token = CardMirrorHandshakeStore.generateSessionToken()
        let router = CardMirrorRouter(
            token: token,
            appVersion: appVersion,
            onFlow: { [weak self] req in
                guard let self else { return .badRequest() }
                self.lock.lock()
                let handler = self.flowHandler
                self.lock.unlock()
                return handler?(req) ?? .ok(BridgeReplyBody(ok: true, written: 0))
            },
            onReveal: { [weak self] req in
                guard let self else { return .badRequest() }
                self.lock.lock()
                let handler = self.revealHandler
                self.lock.unlock()
                return handler?(req) ?? .ok(BridgeReplyBody(ok: true, matched: false))
            }
        )

        guard let newServer = try? LoopbackHTTPServer(router: router) else {
            return
        }

        lock.lock()
        guard enabled, server == nil else {
            lock.unlock()
            newServer.stop()
            return
        }
        server = newServer
        currentToken = token
        let boundPort = newServer.port
        lock.unlock()

        try? store.writeIdentity(appVersion: appVersion)
        try? store.writeSession(port: boundPort, token: token)
    }

    private func teardownServer() {
        lock.lock()
        let runningServer = server
        server = nil
        currentToken = nil
        lock.unlock()

        store.removeSession()
        runningServer?.stop()
    }

    private func stopInternal(disableFlag: Bool) {
        lock.lock()
        if disableFlag {
            enabled = false
        }
        let timer = pollTimer
        pollTimer = nil
        let runningServer = server
        server = nil
        currentToken = nil
        lock.unlock()

        timer?.cancel()
        store.removeSession()
        runningServer?.stop()
    }

    // MARK: Outbound RPCs

    private struct JumpPayload: Encodable {
        let source: String
    }

    private struct InsertPayload: Encodable {
        let text: String
        let role: String
        let newParagraph: Bool
        let omitted: Bool
    }

    private struct ReplacePayload: Encodable {
        let source: String
        let text: String
    }

    private struct InsertAfterPayload: Encodable {
        let source: String
        let text: String
    }

    private struct RawPeerResponse: Decodable {
        let ok: Bool?
        let pending: Bool?
        let error: String?
        let message: String?
        let source: String?
        let sources: [String]?
        let key: String?
        let keys: [String]?
        let docTitle: String?
    }

    public func jump(source token: String) -> CardMirrorCallResult {
        callPeer(path: "/jump", payload: JumpPayload(source: token))
    }

    /// Jumps to a cell's source line, refusing foreign-sourced or unlinked cells without opening any socket.
    public func jumpToCell(
        sheet: FlowSheet,
        coord: CellCoord,
        isForeignProvenance: Bool = false
    ) -> CardMirrorCallResult {
        guard !isForeignProvenance else {
            return .refused(code: "foreign-source", status: 0)
        }
        guard let source = sheet.cellMeta(at: coord.row, col: coord.col).source,
              source.app == CardMirrorConstants.peerAppId,
              !source.token.isEmpty
        else {
            return .refused(code: "no-source", status: 0)
        }
        return jump(source: source.token)
    }

    public func sendToDoc(
        text: String,
        textType: CardMirrorTextType,
        newParagraph: Bool = true,
        omitted: Bool = false
    ) -> CardMirrorCallResult {
        callPeer(
            path: "/insert",
            payload: InsertPayload(
                text: text,
                role: textType.rawValue,
                newParagraph: newParagraph,
                omitted: omitted
            )
        )
    }

    public func replace(source token: String, text: String) -> CardMirrorCallResult {
        callPeer(path: "/replace", payload: ReplacePayload(source: token, text: text))
    }

    public func insertAfter(source aboveToken: String, text: String) -> CardMirrorCallResult {
        callPeer(path: "/insert-after", payload: InsertAfterPayload(source: aboveToken, text: text))
    }

    private func callPeer<T: Encodable>(path: String, payload: T) -> CardMirrorCallResult {
        guard isEnabled else {
            return .refused(code: "disabled", status: 0)
        }

        let peer: BridgePeerInfo
        switch store.readPeer() {
        case .notRegistered:
            return .transportError(.notRegistered)
        case .notRunning:
            return .transportError(.notRunning)
        case .running(let info):
            peer = info
        }

        guard let encodedBody = try? JSONEncoder().encode(payload) else {
            return .transportError(.badResponse)
        }

        let httpResult = LoopbackHTTPClient.postJSON(
            port: peer.port,
            path: path,
            token: peer.token,
            body: encodedBody,
            appId: CardMirrorConstants.appId,
            timeoutMs: timeoutMs
        )

        switch httpResult {
        case .failure(let transportError):
            return .transportError(transportError)
        case .success(let response):
            return Self.decodePeerResponse(response)
        }
    }

    public static func decodePeerResponse(_ response: HTTPResponse) -> CardMirrorCallResult {
        guard let decoded = try? JSONDecoder().decode(RawPeerResponse.self, from: response.body) else {
            return .transportError(.badResponse)
        }

        if decoded.pending == true || decoded.error == "pending" {
            return .pending(message: decoded.message)
        }

        if decoded.ok == true && (200..<300).contains(response.status) {
            return .ok(CardMirrorSuccessPayload(
                source: decoded.source,
                sources: decoded.sources,
                key: decoded.key,
                keys: decoded.keys,
                docTitle: decoded.docTitle
            ))
        }

        if let errorCode = decoded.error, !errorCode.isEmpty {
            return .refused(code: errorCode, status: response.status, message: decoded.message)
        }

        return .transportError(.badResponse)
    }
}

// MARK: - Push Edits Controller (§9)

public enum PushEditOrigin: Equatable, Hashable, Sendable {
    case manualLocal
    case remotePeer
    case structuredGridShift
}

public struct PushEditRequest: Equatable, Hashable, Sendable {
    public var sheetId: String
    public var coord: CellCoord
    public var previousText: String?
    public var newText: String
    public var origin: PushEditOrigin
    public var isForeignCell: Bool
    public var isAboveForeign: Bool
    public var isBelowForeign: Bool

    public init(
        sheetId: String,
        coord: CellCoord,
        previousText: String? = nil,
        newText: String,
        origin: PushEditOrigin = .manualLocal,
        isForeignCell: Bool = false,
        isAboveForeign: Bool = false,
        isBelowForeign: Bool = false
    ) {
        self.sheetId = sheetId
        self.coord = coord
        self.previousText = previousText
        self.newText = newText
        self.origin = origin
        self.isForeignCell = isForeignCell
        self.isAboveForeign = isAboveForeign
        self.isBelowForeign = isBelowForeign
    }
}

public enum PushEditOutcome: Equatable, Hashable, Sendable {
    case ignored
    case suppressed
    case replaced(CellSource)
    case inserted(CellSource)
    case failed(reason: String, notified: Bool, result: CardMirrorCallResult)
}

/// Implements `cardmirrorPushEdits` (§9):
/// - Pushes settled manual first-line edits on locally linked cells via `/replace`.
/// - Pushes mid-run insertions bounded immediately above & below by linked cells via `/insert-after`.
/// - Suppresses duplicate insert retries after ambiguous/timed-out insert outcomes for the session.
/// - Notifies each distinct failure reason at most once per session.
public final class PushEditsController: @unchecked Sendable {
    private struct CellAddress: Hashable {
        let sheetId: String
        let coord: CellCoord
    }

    private let lock = NSLock()
    private let client: any CardMirrorBridgeClient

    private var _isEnabled: Bool
    private var suppressedInsertCells: Set<CellAddress> = []
    private var notifiedFailureReasons: Set<String> = []
    private var notifyHandler: (@Sendable (String, CardMirrorCallResult) -> Void)?

    public init(
        client: any CardMirrorBridgeClient,
        isEnabled: Bool = false,
        onNotify: (@Sendable (String, CardMirrorCallResult) -> Void)? = nil
    ) {
        self.client = client
        self._isEnabled = isEnabled
        self.notifyHandler = onNotify
    }

    public var isEnabled: Bool {
        get {
            lock.lock()
            defer { lock.unlock() }
            return _isEnabled
        }
        set {
            lock.lock()
            _isEnabled = newValue
            lock.unlock()
        }
    }

    public func setNotifyHandler(_ handler: (@Sendable (String, CardMirrorCallResult) -> Void)?) {
        lock.lock()
        notifyHandler = handler
        lock.unlock()
    }

    public func resetSession() {
        lock.lock()
        suppressedInsertCells.removeAll()
        notifiedFailureReasons.removeAll()
        lock.unlock()
    }

    public static func firstLine(of text: String) -> String {
        let normalized = text.replacingOccurrences(of: "\r\n", with: "\n")
        if let nl = normalized.firstIndex(of: "\n") {
            return String(normalized[..<nl])
        }
        return normalized
    }

    /// Processes a settled cell edit and updates `sheet` provenance in place on success.
    @discardableResult
    public func handleSettledEdit(_ request: PushEditRequest, in sheet: inout FlowSheet) -> PushEditOutcome {
        guard isEnabled else { return .ignored }
        guard request.origin == .manualLocal else { return .ignored }
        guard !request.isForeignCell else { return .ignored }

        let newFirstLine = Self.firstLine(of: request.newText)
        guard !newFirstLine.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            // Never push emptied cells (never deletes document text).
            return .ignored
        }

        let currentMeta = sheet.cellMeta(at: request.coord.row, col: request.coord.col)

        // Path 1: Locally linked CardMirror cell -> `/replace` if first line actually changed.
        if let source = currentMeta.source {
            guard source.app == CardMirrorConstants.peerAppId, !source.token.isEmpty else {
                return .ignored
            }
            if let prev = request.previousText, Self.firstLine(of: prev) == newFirstLine {
                // Only lines after the first line (e.g., folded cite) changed.
                return .ignored
            }

            let result = client.replace(source: source.token, text: newFirstLine)
            switch result {
            case .ok(let payload):
                let updatedSource = CellSource(
                    app: source.app,
                    token: (payload.source?.isEmpty == false) ? payload.source! : source.token,
                    key: (payload.key?.isEmpty == false) ? payload.key : source.key,
                    title: (payload.docTitle?.isEmpty == false) ? payload.docTitle : source.title
                )
                var updatedMeta = currentMeta
                updatedMeta.source = updatedSource
                sheet.setMeta(updatedMeta, at: request.coord.row, col: request.coord.col)
                return .replaced(updatedSource)

            default:
                return recordFailure(result)
            }
        }

        // Path 2: Unlinked cell bounded immediately above AND below by non-empty locally linked cells -> `/insert-after`.
        guard request.coord.row > 0, !request.isAboveForeign, !request.isBelowForeign else {
            return .ignored
        }

        let aboveRow = request.coord.row - 1
        let belowRow = request.coord.row + 1
        let col = request.coord.col

        let aboveText = sheet.text(at: aboveRow, col: col)
        let belowText = sheet.text(at: belowRow, col: col)
        guard !aboveText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              !belowText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        else {
            return .ignored
        }

        guard let aboveSource = sheet.cellMeta(at: aboveRow, col: col).source,
              aboveSource.app == CardMirrorConstants.peerAppId,
              !aboveSource.token.isEmpty,
              let belowSource = sheet.cellMeta(at: belowRow, col: col).source,
              belowSource.app == CardMirrorConstants.peerAppId,
              !belowSource.token.isEmpty
        else {
            return .ignored
        }

        let address = CellAddress(sheetId: request.sheetId, coord: request.coord)
        if isSuppressed(address) {
            return .suppressed
        }

        let result = client.insertAfter(source: aboveSource.token, text: newFirstLine)
        switch result {
        case .ok(let payload):
            guard let mintedToken = payload.source, !mintedToken.isEmpty else {
                // Ambiguous success without a token: suppress retries to avoid duplicates.
                suppress(address)
                return recordFailure(.transportError(.badResponse), explicitReason: "missing-source")
            }
            let newSource = CellSource(
                app: CardMirrorConstants.peerAppId,
                token: mintedToken,
                key: (payload.key?.isEmpty == false) ? payload.key : nil,
                title: (payload.docTitle?.isEmpty == false) ? payload.docTitle : aboveSource.title
            )
            var updatedMeta = currentMeta
            updatedMeta.source = newSource
            sheet.setMeta(updatedMeta, at: request.coord.row, col: request.coord.col)
            return .inserted(newSource)

        case .pending, .transportError(.timeout), .transportError(.badResponse):
            // Ambiguous/timed-out insert outcomes may have committed on CardMirror -> suppress retries for session.
            suppress(address)
            return recordFailure(result)

        case .refused, .transportError(.notRegistered), .transportError(.notRunning):
            return recordFailure(result)
        }
    }

    private func isSuppressed(_ address: CellAddress) -> Bool {
        lock.lock()
        defer { lock.unlock() }
        return suppressedInsertCells.contains(address)
    }

    private func suppress(_ address: CellAddress) {
        lock.lock()
        suppressedInsertCells.insert(address)
        lock.unlock()
    }

    private func recordFailure(_ result: CardMirrorCallResult, explicitReason: String? = nil) -> PushEditOutcome {
        let reason = explicitReason ?? result.failureReason ?? "unknown"
        lock.lock()
        let isFirstOccurrence = notifiedFailureReasons.insert(reason).inserted
        let handler = notifyHandler
        lock.unlock()

        if isFirstOccurrence {
            handler?(reason, result)
        }
        return .failed(reason: reason, notified: isFirstOccurrence, result: result)
    }
}
