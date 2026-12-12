import Foundation

// MARK: - Recent Files Store

/// Entry recorded in the persisted recent flows list (`EBB_SPEC.md` §10).
public struct RecentFlowEntry: Codable, Equatable, Hashable, Sendable {
    public var path: String
    public var title: String
    public var event: EventId
    public var updatedAt: Int64

    public init(path: String, title: String, event: EventId, updatedAt: Int64 = FlowIds.nowMs()) {
        self.path = path
        self.title = title
        self.event = event
        self.updatedAt = updatedAt
    }
}

/// JSON-persisted recent files store, deduplicated by standardized path and capped at 20 entries.
public struct RecentsStore: Sendable {
    public static let maxEntries: Int = 20

    public let fileURL: URL

    public init(fileURL: URL) {
        self.fileURL = fileURL
    }

    /// Loads recent flow entries ordered most-recent-first. Returns empty on missing or corrupt store.
    public func load() -> [RecentFlowEntry] {
        guard let data = try? Data(contentsOf: fileURL),
              let decoded = try? JSONDecoder().decode([RecentFlowEntry].self, from: data)
        else { return [] }
        return deduplicatedAndCapped(decoded)
    }

    /// Inserts or updates a recent flow entry at the top of the list and writes atomically.
    @discardableResult
    public func record(_ entry: RecentFlowEntry) throws -> [RecentFlowEntry] {
        var normalized = entry
        normalized.path = Self.normalizePath(entry.path)

        var existing = load().filter { Self.normalizePath($0.path) != normalized.path }
        existing.insert(normalized, at: 0)
        let capped = Array(existing.prefix(Self.maxEntries))
        try persist(capped)
        return capped
    }

    /// Removes a path from the recent files list and writes atomically.
    @discardableResult
    public func remove(path: String) throws -> [RecentFlowEntry] {
        let target = Self.normalizePath(path)
        let filtered = load().filter { Self.normalizePath($0.path) != target }
        try persist(filtered)
        return filtered
    }

    /// Clears all entries from the recent files store.
    public func clear() throws {
        try persist([])
    }

    private func deduplicatedAndCapped(_ entries: [RecentFlowEntry]) -> [RecentFlowEntry] {
        var seen: Set<String> = []
        var result: [RecentFlowEntry] = []
        result.reserveCapacity(min(entries.count, Self.maxEntries))
        for var entry in entries {
            let norm = Self.normalizePath(entry.path)
            guard seen.insert(norm).inserted else { continue }
            entry.path = norm
            result.append(entry)
            if result.count == Self.maxEntries { break }
        }
        return result
    }

    private func persist(_ entries: [RecentFlowEntry]) throws {
        let parent = fileURL.deletingLastPathComponent()
        try FileManager.default.createDirectory(at: parent, withIntermediateDirectories: true)
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
        var data = try encoder.encode(entries)
        data.append(0x0A)
        try AtomicFileIO.writeAtomically(data, to: fileURL)
    }

    private static func normalizePath(_ path: String) -> String {
        URL(fileURLWithPath: path).standardizedFileURL.path
    }
}

// MARK: - Flow File Store (Recovery Swap & External Conflict Detection)

public enum FlowFileStoreError: Error, LocalizedError, Equatable, Sendable {
    case externalConflict(diskMtimeMs: Int64)
    case fileNotFound(String)
    case ioError(String)

    public var errorDescription: String? {
        switch self {
        case .externalConflict(let diskMtimeMs):
            return "File was modified externally on disk (mtime \(diskMtimeMs) ms)."
        case .fileNotFound(let path):
            return "Flow file not found at '\(path)'."
        case .ioError(let detail):
            return "File I/O error: \(detail)"
        }
    }
}

/// Result of opening a `.ebb` file through `FlowFileStore`.
public struct OpenResult: Equatable, Sendable {
    public let round: FlowRound
    public let mtimeMs: Int64
    public let restoredFromRecovery: Bool

    public init(round: FlowRound, mtimeMs: Int64, restoredFromRecovery: Bool) {
        self.round = round
        self.mtimeMs = mtimeMs
        self.restoredFromRecovery = restoredFromRecovery
    }
}

/// Result of saving a `.ebb` file through `FlowFileStore`.
public struct SaveResult: Equatable, Sendable {
    public let mtimeMs: Int64
    public let bytesWritten: Int

    public init(mtimeMs: Int64, bytesWritten: Int) {
        self.mtimeMs = mtimeMs
        self.bytesWritten = bytesWritten
    }
}

/// Local-first `.ebb` persistence store with crash recovery swap copy and external `mtimeMs` conflict detection (`EBB_SPEC.md` §10).
public struct FlowFileStore: Sendable {
    public let recoveryDirectory: URL

    public init(recoveryDirectory: URL) {
        self.recoveryDirectory = recoveryDirectory
    }

    /// Deterministic recovery copy path: `<recoveryDirectory>/<sha256(path)>.recovery.ebb`.
    public func recoveryURL(for primaryURL: URL) -> URL {
        let canonical = primaryURL.standardizedFileURL.path
        let digest = PureSHA256.hexDigest(of: Data(canonical.utf8))
        return recoveryDirectory.appendingPathComponent("\(digest).recovery.ebb")
    }

    /// Reads the file's modification timestamp in milliseconds since Unix epoch, if it exists.
    public func fileMtimeMs(at url: URL) -> Int64? {
        guard let attrs = try? FileManager.default.attributesOfItem(atPath: url.path),
              let modDate = attrs[.modificationDate] as? Date
        else { return nil }
        return Int64((modDate.timeIntervalSince1970 * 1000.0).rounded())
    }

    /// Opens a `.ebb` file, automatically restoring from a newer or valid recovery swap copy when present.
    public func open(url: URL) throws -> OpenResult {
        let fm = FileManager.default
        let primaryExists = fm.fileExists(atPath: url.path)
        let primaryMtime = fileMtimeMs(at: url)

        let recURL = recoveryURL(for: url)
        let recoveryExists = fm.fileExists(atPath: recURL.path)
        let recoveryMtime = fileMtimeMs(at: recURL)

        var decodedRecovery: (round: FlowRound, data: Data)?
        if recoveryExists, let recData = try? Data(contentsOf: recURL), let recRound = try? EbbFileCodec.decode(recData) {
            decodedRecovery = (recRound, recData)
        }

        var primaryDecodeError: Error?
        var decodedPrimary: FlowRound?
        if primaryExists {
            do {
                let primaryData = try Data(contentsOf: url)
                decodedPrimary = try EbbFileCodec.decode(primaryData)
            } catch {
                primaryDecodeError = error
            }
        }

        // Determine whether recovery should win:
        // 1. Primary is missing or unreadable/corrupt, and recovery is valid.
        // 2. Both are valid and recovery is strictly newer by mtime (or same mtime with newer round.updatedAt).
        if let rec = decodedRecovery {
            let shouldRestore: Bool
            if let primaryRound = decodedPrimary {
                if let rMtime = recoveryMtime, let pMtime = primaryMtime {
                    if rMtime > pMtime {
                        shouldRestore = true
                    } else if rMtime == pMtime && rec.round.updatedAt > primaryRound.updatedAt {
                        shouldRestore = true
                    } else {
                        shouldRestore = false
                    }
                } else {
                    shouldRestore = rec.round.updatedAt > primaryRound.updatedAt
                }
            } else {
                shouldRestore = true
            }

            if shouldRestore {
                // Best-effort sync of recovered payload back to primary and cleanup of recovery copy.
                let parent = url.deletingLastPathComponent()
                var finalMtime = primaryMtime ?? recoveryMtime ?? FlowIds.nowMs()
                if (try? fm.createDirectory(at: parent, withIntermediateDirectories: true)) != nil,
                   (try? AtomicFileIO.writeAtomically(rec.data, to: url)) != nil
                {
                    try? fm.removeItem(at: recURL)
                    finalMtime = fileMtimeMs(at: url) ?? finalMtime
                }
                return OpenResult(round: rec.round, mtimeMs: finalMtime, restoredFromRecovery: true)
            }
        }

        if let primaryRound = decodedPrimary {
            return OpenResult(
                round: primaryRound,
                mtimeMs: primaryMtime ?? FlowIds.nowMs(),
                restoredFromRecovery: false
            )
        }

        if let error = primaryDecodeError {
            throw error
        }
        throw FlowFileStoreError.fileNotFound(url.path)
    }

    /// Saves a `FlowRound` using the recovery-swap protocol:
    /// 1. Checks `expectedMtimeMs` against on-disk mtime unless `forceOverwrite` is true.
    /// 2. Writes recovery copy under `recoveryDirectory/<hash>.recovery.ebb`.
    /// 3. Atomically writes primary `.ebb` file.
    /// 4. Deletes recovery copy on success.
    @discardableResult
    public func save(
        round: FlowRound,
        to url: URL,
        expectedMtimeMs: Int64? = nil,
        forceOverwrite: Bool = false,
        conflictToleranceMs: Int64 = 0
    ) throws -> SaveResult {
        let fm = FileManager.default

        if !forceOverwrite, let expected = expectedMtimeMs, let diskMtime = fileMtimeMs(at: url) {
            let diff = abs(diskMtime - expected)
            if diff > max(0, conflictToleranceMs) {
                throw FlowFileStoreError.externalConflict(diskMtimeMs: diskMtime)
            }
        }

        let payload = try EbbFileCodec.encode(round)

        // Ensure directories exist
        try fm.createDirectory(at: recoveryDirectory, withIntermediateDirectories: true)
        try fm.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)

        // Step 1: Write recovery swap copy before touching primary file
        let recURL = recoveryURL(for: url)
        try AtomicFileIO.writeAtomically(payload, to: recURL)

        // Step 2: Atomically write primary file
        try AtomicFileIO.writeAtomically(payload, to: url)

        // Step 3: Remove recovery copy now that primary write succeeded
        try? fm.removeItem(at: recURL)

        let newMtime = fileMtimeMs(at: url) ?? FlowIds.nowMs()
        return SaveResult(mtimeMs: newMtime, bytesWritten: payload.count)
    }
}

// MARK: - Autosave Debouncer (§10)

/// Debounced autosave scheduler (`500ms` debounce, `2000ms` max-wait ceiling during continuous typing)
/// with monotonically increasing sequence guards and synchronous `flushNow()` for clean shutdown / drag-out.
public actor AutosaveDebouncer {
    public typealias SaveHandler = @Sendable (FlowRound, UInt64) async throws -> Void

    public let debounceMs: Int
    public let maxWaitMs: Int

    private let saveHandler: SaveHandler
    private var latestSequence: UInt64 = 0
    private var lastCommittedSequence: UInt64 = 0
    private var pendingRound: FlowRound?
    private var pendingSequence: UInt64 = 0
    private var debounceTask: Task<Void, Never>?
    private var maxWaitTask: Task<Void, Never>?
    private var inFlightSave: Task<Void, Error>?
    private var lastSaveError: Error?

    public init(
        debounceMs: Int = 500,
        maxWaitMs: Int = 2_000,
        onSave: @escaping SaveHandler
    ) {
        self.debounceMs = max(1, debounceMs)
        self.maxWaitMs = max(self.debounceMs, maxWaitMs)
        self.saveHandler = onSave
    }

    public var currentSequence: UInt64 { latestSequence }
    public var committedSequence: UInt64 { lastCommittedSequence }
    public var hasPendingChanges: Bool { pendingRound != nil || inFlightSave != nil }
    public var lastError: Error? { lastSaveError }

    /// Enqueues a round snapshot for debounced autosave and returns its monotonic sequence number.
    @discardableResult
    public func schedule(_ round: FlowRound) -> UInt64 {
        latestSequence &+= 1
        let seq = latestSequence
        pendingRound = round
        pendingSequence = seq

        debounceTask?.cancel()
        let debounceDelayNs = UInt64(debounceMs) * 1_000_000
        debounceTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: debounceDelayNs)
            guard !Task.isCancelled else { return }
            await self?.triggerScheduledFlush()
        }

        if maxWaitTask == nil {
            let maxWaitDelayNs = UInt64(maxWaitMs) * 1_000_000
            maxWaitTask = Task { [weak self] in
                try? await Task.sleep(nanoseconds: maxWaitDelayNs)
                guard !Task.isCancelled else { return }
                await self?.triggerScheduledFlush()
            }
        }

        return seq
    }

    /// Immediately flushes any pending round snapshot (waiting for any in-flight write to complete first)
    /// so clean shutdown and native file drag-out observe the latest persisted bytes on disk.
    public func flushNow() async throws {
        cancelTimers()
        if let active = inFlightSave {
            try await active.value
        }
        while pendingRound != nil {
            try await drainPendingOnce()
        }
    }

    /// Cancels scheduled timers without executing pending saves.
    public func cancel() {
        cancelTimers()
        pendingRound = nil
        pendingSequence = 0
    }

    private func triggerScheduledFlush() async {
        cancelTimers()
        do {
            if let active = inFlightSave {
                _ = try? await active.value
            }
            while pendingRound != nil {
                try await drainPendingOnce()
            }
        } catch {
            lastSaveError = error
        }
    }

    private func drainPendingOnce() async throws {
        guard let round = pendingRound else { return }
        let seq = pendingSequence
        pendingRound = nil

        // Sequence guard: never write a stale sequence older than already-committed or superseding state.
        guard seq > lastCommittedSequence else { return }
        if seq < latestSequence, pendingRound != nil {
            return
        }

        let handler = saveHandler
        let task = Task<Void, Error> {
            try await handler(round, seq)
        }
        inFlightSave = task
        do {
            try await task.value
            inFlightSave = nil
            lastSaveError = nil
            if seq > lastCommittedSequence {
                lastCommittedSequence = seq
            }
        } catch {
            inFlightSave = nil
            lastSaveError = error
            throw error
        }
    }

    private func cancelTimers() {
        debounceTask?.cancel()
        debounceTask = nil
        maxWaitTask?.cancel()
        maxWaitTask = nil
    }
}

// MARK: - Internal Atomic I/O & Pure-Swift SHA-256

enum AtomicFileIO {
    /// Writes data to a sibling temporary file and atomically replaces the destination URL.
    static func writeAtomically(_ data: Data, to destination: URL) throws {
        let fm = FileManager.default
        let dir = destination.deletingLastPathComponent()
        try fm.createDirectory(at: dir, withIntermediateDirectories: true)

        let tempName = ".\(destination.lastPathComponent).tmp.\(FlowIds.uid(prefix: "w"))"
        let tempURL = dir.appendingPathComponent(tempName)
        do {
            try data.write(to: tempURL, options: [])
            if fm.fileExists(atPath: destination.path) {
                _ = try fm.replaceItemAt(destination, withItemAt: tempURL)
            } else {
                try fm.moveItem(at: tempURL, to: destination)
            }
        } catch {
            try? fm.removeItem(at: tempURL)
            throw FlowFileStoreError.ioError(error.localizedDescription)
        }
    }
}

/// Pure-Swift FIPS 180-4 SHA-256 for deterministic cross-platform recovery file naming (zero external dependencies).
enum PureSHA256 {
    private static let k: [UInt32] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
        0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
        0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
        0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
        0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
        0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
        0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
    ]

    static func hexDigest(of data: Data) -> String {
        var bytes = [UInt8](data)
        let bitLength = UInt64(bytes.count) &* 8
        bytes.append(0x80)
        while bytes.count % 64 != 56 {
            bytes.append(0x00)
        }
        for shift in stride(from: 56, through: 0, by: -8) {
            bytes.append(UInt8((bitLength >> shift) & 0xFF))
        }

        var h0: UInt32 = 0x6a09e667
        var h1: UInt32 = 0xbb67ae85
        var h2: UInt32 = 0x3c6ef372
        var h3: UInt32 = 0xa54ff53a
        var h4: UInt32 = 0x510e527f
        var h5: UInt32 = 0x9b05688c
        var h6: UInt32 = 0x1f83d9ab
        var h7: UInt32 = 0x5be0cd19

        var w = [UInt32](repeating: 0, count: 64)
        for chunkStart in stride(from: 0, to: bytes.count, by: 64) {
            for i in 0..<16 {
                let b = chunkStart + i * 4
                w[i] = (UInt32(bytes[b]) << 24)
                    | (UInt32(bytes[b + 1]) << 16)
                    | (UInt32(bytes[b + 2]) << 8)
                    | UInt32(bytes[b + 3])
            }
            for i in 16..<64 {
                let s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >> 3)
                let s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >> 10)
                w[i] = w[i - 16] &+ s0 &+ w[i - 7] &+ s1
            }

            var a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7
            for i in 0..<64 {
                let s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)
                let ch = (e & f) ^ ((~e) & g)
                let temp1 = h &+ s1 &+ ch &+ k[i] &+ w[i]
                let s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)
                let maj = (a & b) ^ (a & c) ^ (b & c)
                let temp2 = s0 &+ maj

                h = g; g = f; f = e
                e = d &+ temp1
                d = c; c = b; b = a
                a = temp1 &+ temp2
            }

            h0 &+= a; h1 &+= b; h2 &+= c; h3 &+= d
            h4 &+= e; h5 &+= f; h6 &+= g; h7 &+= h
        }

        let words = [h0, h1, h2, h3, h4, h5, h6, h7]
        return words.map { String(format: "%08x", $0) }.joined()
    }

    @inline(__always)
    private static func rotr(_ x: UInt32, _ n: UInt32) -> UInt32 {
        (x >> n) | (x << (32 - n))
    }
}
