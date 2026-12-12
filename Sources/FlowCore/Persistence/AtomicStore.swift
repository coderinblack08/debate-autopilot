import Foundation
#if canImport(Darwin)
import Darwin
#elseif canImport(Glibc)
import Glibc
#endif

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
        let digest = CollabCrypto.hexString(CollabCrypto.sha256(Data(canonical.utf8)))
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

// MARK: - Internal Atomic I/O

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
            let rc = tempURL.path.withCString { src in
                destination.path.withCString { dst in
                    rename(src, dst)
                }
            }
            if rc != 0 {
                let code = errno
                throw POSIXError(POSIXErrorCode(rawValue: code) ?? .EIO)
            }
        } catch {
            try? fm.removeItem(at: tempURL)
            throw FlowFileStoreError.ioError(error.localizedDescription)
        }
    }
}
