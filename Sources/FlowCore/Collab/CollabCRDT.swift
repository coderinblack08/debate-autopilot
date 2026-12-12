import Foundation

// MARK: - Core Identity & Role Types

public typealias EndpointId = String

/// Per-round collaboration role assigned per invitation or pairing code.
public enum PeerRole: String, Codable, CaseIterable, Hashable, Sendable {
    case editor
    case viewer

    public var canWrite: Bool { self == .editor }
}

// MARK: - Hybrid Logical Clock (HLC)

/// Hybrid Logical Clock providing a strict total order across distributed replicas.
public struct HLC: Equatable, Hashable, Comparable, Codable, Sendable {
    public var wallMs: Int64
    public var logical: UInt32
    public var actor: String

    public init(wallMs: Int64, logical: UInt32 = 0, actor: String) {
        self.wallMs = wallMs
        self.logical = logical
        self.actor = actor
    }

    public static func zero(actor: String) -> HLC {
        HLC(wallMs: 0, logical: 0, actor: actor)
    }

    public static func < (lhs: HLC, rhs: HLC) -> Bool {
        if lhs.wallMs != rhs.wallMs { return lhs.wallMs < rhs.wallMs }
        if lhs.logical != rhs.logical { return lhs.logical < rhs.logical }
        return lhs.actor < rhs.actor
    }

    /// Advances the local clock for a new local event.
    @discardableResult
    public mutating func tick(nowMs: Int64 = FlowIds.nowMs()) -> HLC {
        if nowMs > wallMs {
            wallMs = nowMs
            logical = 0
        } else {
            logical &+= 1
        }
        return self
    }

    /// Merges a remote clock into the local clock and advances past both.
    @discardableResult
    public mutating func merge(remote: HLC, nowMs: Int64 = FlowIds.nowMs()) -> HLC {
        let maxWall = max(nowMs, max(wallMs, remote.wallMs))
        if maxWall == wallMs && maxWall == remote.wallMs {
            logical = max(logical, remote.logical) &+ 1
        } else if maxWall == wallMs {
            logical &+= 1
        } else if maxWall == remote.wallMs {
            logical = remote.logical &+ 1
        } else {
            logical = 0
        }
        wallMs = maxWall
        return self
    }
}

// MARK: - Fractional Indexing (Base-62)

/// Immutable base-62 lexicographic string ranks for deterministic column ordering.
/// Digits follow ASCII order: `0-9` (0..9), `A-Z` (10..35), `a-z` (36..61).
public enum FractionalRank {
    public static let alphabet: [Character] = Array("0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz")
    private static let base: Int = 62

    private static let digitMap: [UInt8: Int] = {
        var map: [UInt8: Int] = [:]
        for (idx, ch) in alphabet.enumerated() {
            if let ascii = ch.asciiValue {
                map[ascii] = idx
            }
        }
        return map
    }()

    private static func digits(of rank: String) -> [Int] {
        rank.utf8.compactMap { digitMap[$0] }
    }

    /// Generates a canonical base-62 rank strictly between `a` and `b` (`a < result < b`).
    /// Never emits a trailing `'0'`, guaranteeing unbounded insertion density in `(0, 1)`.
    public static func between(_ a: String?, _ b: String?) -> String {
        let aDigits = a.map(digits(of:)) ?? []
        let bDigits = b.map(digits(of:)) ?? []

        // Guard against inverted bounds if a caller ever passes a >= b.
        if let a, let b, a >= b {
            return a + String(alphabet[base / 2])
        }

        var result: [Character] = []
        var bUnbounded = (b == nil)
        let maxLen = max(aDigits.count, bDigits.count) + 1

        var i = 0
        while i <= maxLen {
            let lo = i < aDigits.count ? aDigits[i] : 0
            let hi = bUnbounded ? base : (i < bDigits.count ? bDigits[i] : 0)

            if hi - lo >= 2 {
                let mid = (lo + hi) / 2
                result.append(alphabet[mid])
                return String(result)
            }

            if hi - lo == 1 {
                result.append(alphabet[lo])
                // Prefix is now strictly smaller than `b`, so subsequent digits are unbounded above.
                bUnbounded = true
            } else {
                // lo == hi (e.g. shared prefix digits)
                result.append(alphabet[lo])
            }
            i += 1
        }

        // Fallback for non-canonical trailing-zero collisions.
        result.append(alphabet[base / 2])
        return String(result)
    }

    /// Generates `count` strictly ascending, compact ranks via balanced midpoint bisection.
    public static func generateInitialRanks(count: Int) -> [String] {
        guard count > 0 else { return [] }
        var ranks = Array(repeating: "", count: count)
        func fill(_ start: Int, _ end: Int, lo: String?, hi: String?) {
            guard start < end else { return }
            let mid = start + (end - start) / 2
            let rank = between(lo, hi)
            ranks[mid] = rank
            fill(start, mid, lo: lo, hi: rank)
            fill(mid + 1, end, lo: rank, hi: hi)
        }
        fill(0, count, lo: nil, hi: nil)
        return ranks
    }
}

// MARK: - LWW Register & DynamicJSONValue

/// Last-Writer-Wins register stamped with a Hybrid Logical Clock.
public struct LWWRegister<Value: Equatable & Codable & Sendable>: Equatable, Codable, Sendable {
    public var value: Value
    public var stamp: HLC

    public init(value: Value, stamp: HLC) {
        self.value = value
        self.stamp = stamp
    }

    public func merged(with remote: LWWRegister<Value>) -> LWWRegister<Value> {
        remote.stamp > stamp ? remote : self
    }

    @discardableResult
    public mutating func merge(_ remote: LWWRegister<Value>) -> Bool {
        if remote.stamp > stamp {
            self = remote
            return true
        }
        return false
    }
}

/// Arbitrary JSON value preserving unknown future schema fields across builds (§8.3).
public enum DynamicJSONValue: Equatable, Hashable, Codable, Sendable {
    case null
    case bool(Bool)
    case int(Int64)
    case double(Double)
    case string(String)
    case array([DynamicJSONValue])
    case object([String: DynamicJSONValue])

    public init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        if container.decodeNil() {
            self = .null
        } else if let b = try? container.decode(Bool.self) {
            self = .bool(b)
        } else if let i = try? container.decode(Int64.self) {
            self = .int(i)
        } else if let d = try? container.decode(Double.self) {
            self = .double(d)
        } else if let s = try? container.decode(String.self) {
            self = .string(s)
        } else if let arr = try? container.decode([DynamicJSONValue].self) {
            self = .array(arr)
        } else if let obj = try? container.decode([String: DynamicJSONValue].self) {
            self = .object(obj)
        } else {
            throw DecodingError.dataCorruptedError(in: container, debugDescription: "Unsupported DynamicJSONValue")
        }
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        switch self {
        case .null: try container.encodeNil()
        case .bool(let b): try container.encode(b)
        case .int(let i): try container.encode(i)
        case .double(let d): try container.encode(d)
        case .string(let s): try container.encode(s)
        case .array(let arr): try container.encode(arr)
        case .object(let obj): try container.encode(obj)
        }
    }

    public var isNull: Bool {
        if case .null = self { return true }
        return false
    }

    public var stringValue: String? {
        if case .string(let s) = self { return s }
        return nil
    }

    public var boolValue: Bool? {
        if case .bool(let b) = self { return b }
        return nil
    }

    public var intValue: Int64? {
        switch self {
        case .int(let i): return i
        case .double(let d) where d.isFinite && d.rounded() == d: return Int64(d)
        default: return nil
        }
    }

    public var doubleValue: Double? {
        switch self {
        case .double(let d): return d
        case .int(let i): return Double(i)
        default: return nil
        }
    }
}

// MARK: - CRDT Cell & Sheet

/// A single flow cell in the CRDT with immutable identity/rank and independent text/meta LWW registers.
public struct CRDTCell: Identifiable, Equatable, Codable, Sendable {
    public let id: String
    public let rank: String
    public let creatorActor: String
    public var text: LWWRegister<String?>
    public var meta: LWWRegister<CellMeta?>
    /// Tracks which actor wrote `meta.value?.source` so foreign CardMirror sources can be detected.
    public var sourceOwner: String?
    /// Permanent delete-wins tombstone.
    public var deleted: HLC?
    /// True when the cell was seeded directly from an opened local `.ebb` file.
    public var seededFromFile: Bool

    public init(
        id: String = FlowIds.uid(prefix: "cell"),
        rank: String,
        creatorActor: String,
        text: LWWRegister<String?>,
        meta: LWWRegister<CellMeta?>,
        sourceOwner: String? = nil,
        deleted: HLC? = nil,
        seededFromFile: Bool = false
    ) {
        self.id = id
        self.rank = rank
        self.creatorActor = creatorActor
        self.text = text
        self.meta = meta
        self.sourceOwner = meta.value?.source != nil ? (sourceOwner ?? meta.stamp.actor) : nil
        self.deleted = deleted
        self.seededFromFile = seededFromFile
    }

    public var isDeleted: Bool { deleted != nil }

    /// Deterministic total ordering within a column: `(rank, creatorActor, id)`.
    public static func sortOrder(_ lhs: CRDTCell, _ rhs: CRDTCell) -> Bool {
        if lhs.rank != rhs.rank { return lhs.rank < rhs.rank }
        if lhs.creatorActor != rhs.creatorActor { return lhs.creatorActor < rhs.creatorActor }
        return lhs.id < rhs.id
    }

    /// Updates `meta` while preserving `sourceOwner` if `source` did not change.
    public mutating func applyMeta(_ newMeta: CellMeta?, stamp: HLC) {
        let compacted = newMeta?.compacted
        let oldSource = meta.value?.source
        let newSource = compacted?.source
        let nextOwner: String?
        if newSource == nil {
            nextOwner = nil
        } else if newSource != oldSource {
            nextOwner = stamp.actor
        } else {
            nextOwner = sourceOwner ?? meta.stamp.actor
        }

        if stamp > meta.stamp {
            meta = LWWRegister(value: compacted, stamp: stamp)
            sourceOwner = nextOwner
        }
    }

    /// Merges two replicas of the same cell (same `id`, `rank`, `creatorActor`).
    /// `text` and `meta` merge independently; `deleted` is permanent delete-wins.
    public func merged(with remote: CRDTCell) -> CRDTCell {
        precondition(id == remote.id, "Cannot merge CRDTCells with different IDs")
        let mergedText = text.merged(with: remote.text)

        let mergedMeta: LWWRegister<CellMeta?>
        let mergedSourceOwner: String?
        if remote.meta.stamp > meta.stamp {
            mergedMeta = remote.meta
            mergedSourceOwner = remote.meta.value?.source != nil ? (remote.sourceOwner ?? remote.meta.stamp.actor) : nil
        } else {
            mergedMeta = meta
            mergedSourceOwner = meta.value?.source != nil ? (sourceOwner ?? meta.stamp.actor) : nil
        }

        let mergedDeleted: HLC?
        switch (deleted, remote.deleted) {
        case (nil, nil): mergedDeleted = nil
        case (let l?, nil): mergedDeleted = l
        case (nil, let r?): mergedDeleted = r
        case (let l?, let r?): mergedDeleted = min(l, r) // Deterministic earliest tombstone
        }

        return CRDTCell(
            id: id,
            rank: rank,
            creatorActor: creatorActor,
            text: mergedText,
            meta: mergedMeta,
            sourceOwner: mergedSourceOwner,
            deleted: mergedDeleted,
            seededFromFile: seededFromFile || remote.seededFromFile
        )
    }
}

/// CRDT representation of a single `FlowSheet`.
public struct CRDTSheet: Identifiable, Equatable, Codable, Sendable {
    public let id: String
    public var fields: [String: LWWRegister<DynamicJSONValue>]
    /// Columns keyed by data column index, each maintained in deterministic `CRDTCell.sortOrder`.
    public var columns: [Int: [CRDTCell]]
    /// Permanent delete-wins tombstone for the sheet.
    public var deleted: HLC?

    public init(
        id: String,
        fields: [String: LWWRegister<DynamicJSONValue>] = [:],
        columns: [Int: [CRDTCell]] = [:],
        deleted: HLC? = nil
    ) {
        self.id = id
        self.fields = fields
        var sortedCols: [Int: [CRDTCell]] = [:]
        for (col, cells) in columns {
            sortedCols[col] = cells.sorted(by: CRDTCell.sortOrder)
        }
        self.columns = sortedCols
        self.deleted = deleted
    }

    public var isDeleted: Bool { deleted != nil }

    public var title: String {
        fields["title"]?.value.stringValue ?? ""
    }

    public func liveCells(in col: Int) -> [CRDTCell] {
        (columns[col] ?? []).filter { !$0.isDeleted }
    }

    // Custom Codable so `[Int: [CRDTCell]]` encodes as a clean string-keyed JSON object.
    private enum CodingKeys: String, CodingKey {
        case id, fields, columns, deleted
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        self.id = try container.decode(String.self, forKey: .id)
        self.fields = try container.decode([String: LWWRegister<DynamicJSONValue>].self, forKey: .fields)
        let rawCols = try container.decode([String: [CRDTCell]].self, forKey: .columns)
        var parsed: [Int: [CRDTCell]] = [:]
        for (k, v) in rawCols {
            if let idx = Int(k) {
                parsed[idx] = v.sorted(by: CRDTCell.sortOrder)
            }
        }
        self.columns = parsed
        self.deleted = try container.decodeIfPresent(HLC.self, forKey: .deleted)
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(id, forKey: .id)
        try container.encode(fields, forKey: .fields)
        var stringCols: [String: [CRDTCell]] = [:]
        for (k, v) in columns {
            stringCols[String(k)] = v
        }
        try container.encode(stringCols, forKey: .columns)
        try container.encodeIfPresent(deleted, forKey: .deleted)
    }
}

// MARK: - Deleted Text Loss & Merge Result

/// Describes local or file-seeded text buried by a remote partner's delete tombstone during merge.
public struct DeletedTextLoss: Equatable, Hashable, Codable, Sendable {
    public let sheetId: String
    public let sheetTitle: String
    public let cellId: String
    public let col: Int
    public let text: String
    public let deletedByActor: String
    public let deletedByName: String

    public init(
        sheetId: String,
        sheetTitle: String,
        cellId: String,
        col: Int,
        text: String,
        deletedByActor: String,
        deletedByName: String
    ) {
        self.sheetId = sheetId
        self.sheetTitle = sheetTitle
        self.cellId = cellId
        self.col = col
        self.text = text
        self.deletedByActor = deletedByActor
        self.deletedByName = deletedByName
    }
}

public struct MergeResult: Equatable, Sendable {
    public let doc: CollabDoc
    public let losses: [DeletedTextLoss]
    public let changed: Bool

    public init(doc: CollabDoc, losses: [DeletedTextLoss], changed: Bool) {
        self.doc = doc
        self.losses = losses
        self.changed = changed
    }
}

// MARK: - CollabDoc

/// State-based CRDT document replicating a single `FlowRound` across collaborating peers (§8.3).
public struct CollabDoc: Equatable, Codable, Sendable {
    public static let defaultMaxProjectedBytes: Int = 48 * 1024 * 1024
    public static let peerNotesPrefix: String = "scouting.decision.peerNotes."

    public var id: String
    /// Dotted leaf-path LWW registers for round/scouting/decision fields and unknown future fields.
    public var roundFields: [String: LWWRegister<DynamicJSONValue>]
    /// Sheets keyed by sheet ID.
    public var sheets: [String: CRDTSheet]

    public init(
        id: String,
        roundFields: [String: LWWRegister<DynamicJSONValue>] = [:],
        sheets: [String: CRDTSheet] = [:]
    ) {
        self.id = id
        self.roundFields = roundFields
        self.sheets = sheets
    }

    // MARK: Seeding

    /// Seeds a new `CollabDoc` from an opened local `FlowRound`.
    /// Baseline registers are stamped at `HLC.zero(actor:)` so any subsequent live edit supersedes the seeded snapshot.
    public static func seed(from round: FlowRound, actor: String) -> CollabDoc {
        let stamp = HLC.zero(actor: actor)

        var fields: [String: LWWRegister<DynamicJSONValue>] = [:]
        func set(_ path: String, _ value: DynamicJSONValue) {
            fields[path] = LWWRegister(value: value, stamp: stamp)
        }
        func setOpt(_ path: String, _ value: String?) {
            set(path, value.map(DynamicJSONValue.string) ?? .null)
        }

        set("id", .string(round.id))
        set("createdAt", .int(round.createdAt))
        set("updatedAt", .int(round.updatedAt))
        setOpt("event", round.event?.rawValue)
        setOpt("firstSide", round.firstSide?.rawValue)

        let s = round.scouting
        setOpt("scouting.affSchool", s.affSchool)
        setOpt("scouting.negSchool", s.negSchool)
        set("scouting.aff.first.first", .string(s.aff.first.first))
        set("scouting.aff.first.last", .string(s.aff.first.last))
        set("scouting.aff.second.first", .string(s.aff.second.first))
        set("scouting.aff.second.last", .string(s.aff.second.last))
        set("scouting.neg.first.first", .string(s.neg.first.first))
        set("scouting.neg.first.last", .string(s.neg.first.last))
        set("scouting.neg.second.first", .string(s.neg.second.first))
        set("scouting.neg.second.last", .string(s.neg.second.last))
        setOpt("scouting.tournament", s.tournament)
        setOpt("scouting.round", s.round)
        setOpt("scouting.flight", s.flight)
        setOpt("scouting.date", s.date)
        setOpt("scouting.judge", s.judge)

        if let decision = s.decision {
            setOpt("scouting.decision.vote", decision.vote?.rawValue)
            if let existingPeers = decision.peerNotes {
                for (peerId, note) in existingPeers {
                    set("\(peerNotesPrefix)\(peerId)", .string(note))
                }
            }
            if let localRfd = decision.rfd {
                set("\(peerNotesPrefix)\(actor)", .string(localRfd))
            }
        }

        var crdtSheets: [String: CRDTSheet] = [:]
        for sheet in round.sheets {
            var sFields: [String: LWWRegister<DynamicJSONValue>] = [:]
            sFields["title"] = LWWRegister(value: .string(sheet.title), stamp: stamp)
            sFields["group"] = LWWRegister(value: .string(sheet.group.rawValue), stamp: stamp)
            sFields["order"] = LWWRegister(value: .double(sheet.order), stamp: stamp)
            sFields["kind"] = LWWRegister(value: sheet.kind.map { .string($0.rawValue) } ?? .null, stamp: stamp)
            sFields["startSpeechId"] = LWWRegister(value: sheet.startSpeechId.map(DynamicJSONValue.string) ?? .null, stamp: stamp)

            let rowCount = sheet.rowCount
            let colCount = sheet.maxColumnCount
            var columns: [Int: [CRDTCell]] = [:]

            if rowCount > 0 && colCount > 0 {
                let ranks = FractionalRank.generateInitialRanks(count: rowCount)
                for col in 0..<colCount {
                    // Find deepest row in this column that has text or meta so we don't bloat empty columns.
                    var lastOccupied = -1
                    for r in 0..<rowCount {
                        let txt = (r < sheet.data.count && col < sheet.data[r].count) ? sheet.data[r][col] : nil
                        let m = sheet.meta["\(r),\(col)"]?.compacted
                        if (txt != nil && !(txt?.isEmpty ?? true)) || m != nil {
                            lastOccupied = r
                        }
                    }
                    guard lastOccupied >= 0 else { continue }
                    var colCells: [CRDTCell] = []
                    colCells.reserveCapacity(lastOccupied + 1)
                    for r in 0...lastOccupied {
                        let rawTxt = (r < sheet.data.count && col < sheet.data[r].count) ? sheet.data[r][col] : nil
                        let normalizedTxt: String? = (rawTxt?.isEmpty == true) ? nil : rawTxt
                        let m = sheet.meta["\(r),\(col)"]?.compacted
                        let cell = CRDTCell(
                            id: "\(sheet.id):c\(col):r\(r)",
                            rank: ranks[r],
                            creatorActor: actor,
                            text: LWWRegister(value: normalizedTxt, stamp: stamp),
                            meta: LWWRegister(value: m, stamp: stamp),
                            sourceOwner: m?.source != nil ? actor : nil,
                            deleted: nil,
                            seededFromFile: true
                        )
                        colCells.append(cell)
                    }
                    columns[col] = colCells
                }
            }

            crdtSheets[sheet.id] = CRDTSheet(
                id: sheet.id,
                fields: sFields,
                columns: columns,
                deleted: nil
            )
        }

        return CollabDoc(id: round.id, roundFields: fields, sheets: crdtSheets)
    }

    // MARK: Projection

    /// Projects the CRDT into a materialized `FlowRound` for `localActor`, enforcing `maxBytes`.
    public func project(localActor: String, maxBytes: Int = defaultMaxProjectedBytes) -> FlowRound {
        func str(_ path: String) -> String? {
            roundFields[path]?.value.stringValue
        }

        let createdAt = roundFields["createdAt"]?.value.intValue ?? 0
        let updatedAt = roundFields["updatedAt"]?.value.intValue ?? createdAt
        let event = str("event").flatMap(EventId.init(rawValue:)) ?? .policy
        let firstSide = str("firstSide").flatMap(Side.init(rawValue:)) ?? .aff

        var scouting = Scouting(
            affSchool: str("scouting.affSchool"),
            negSchool: str("scouting.negSchool"),
            aff: TeamDebaters(
                first: Debater(
                    first: str("scouting.aff.first.first") ?? "",
                    last: str("scouting.aff.first.last") ?? ""
                ),
                second: Debater(
                    first: str("scouting.aff.second.first") ?? "",
                    last: str("scouting.aff.second.last") ?? ""
                )
            ),
            neg: TeamDebaters(
                first: Debater(
                    first: str("scouting.neg.first.first") ?? "",
                    last: str("scouting.neg.first.last") ?? ""
                ),
                second: Debater(
                    first: str("scouting.neg.second.first") ?? "",
                    last: str("scouting.neg.second.last") ?? ""
                )
            ),
            tournament: str("scouting.tournament"),
            round: str("scouting.round"),
            flight: str("scouting.flight"),
            date: str("scouting.date"),
            judge: str("scouting.judge"),
            decision: nil
        )

        let vote = str("scouting.decision.vote").flatMap(Side.init(rawValue:))
        var localRfd = str("\(Self.peerNotesPrefix)\(localActor)")
        if localRfd == nil {
            localRfd = str("scouting.decision.rfd")
        }
        var peerNotes: [String: String] = [:]
        for (path, reg) in roundFields where path.hasPrefix(Self.peerNotesPrefix) {
            let peerId = String(path.dropFirst(Self.peerNotesPrefix.count))
            guard !peerId.isEmpty, peerId != localActor else { continue }
            if let note = reg.value.stringValue, !note.isEmpty {
                peerNotes[peerId] = note
            }
        }
        let decision = Decision(
            vote: vote,
            rfd: localRfd,
            peerNotes: peerNotes.isEmpty ? nil : peerNotes
        )
        if !decision.isEmpty {
            scouting.decision = decision
        }

        // Order live sheets deterministically matching FlowRound.orderedSheets
        let liveSheets: [(CRDTSheet, FlowSheet)] = sheets.values
            .filter { !$0.isDeleted }
            .map { crdtSheet in
                let title = crdtSheet.fields["title"]?.value.stringValue ?? ""
                let group = crdtSheet.fields["group"]?.value.stringValue.flatMap(Side.init(rawValue:)) ?? .aff
                let order = crdtSheet.fields["order"]?.value.doubleValue ?? 0
                let kind = crdtSheet.fields["kind"]?.value.stringValue.flatMap(SheetKind.init(rawValue:)) ?? .flow
                let startSpeechId = crdtSheet.fields["startSpeechId"]?.value.stringValue
                let skeleton = FlowSheet(
                    id: crdtSheet.id,
                    title: title,
                    group: group,
                    order: order,
                    kind: kind,
                    startSpeechId: startSpeechId
                )
                return (crdtSheet, skeleton)
            }
            .sorted { lhs, rhs in
                if lhs.1.isCrossEx != rhs.1.isCrossEx { return lhs.1.isCrossEx }
                if lhs.1.order != rhs.1.order { return lhs.1.order < rhs.1.order }
                return lhs.1.id < rhs.1.id
            }

        var budgetUsed = 256 + (scouting.decision?.rfd?.utf8.count ?? 0)
        for (_, note) in peerNotes {
            budgetUsed += note.utf8.count + 32
        }

        var projectedSheets: [FlowSheet] = []
        projectedSheets.reserveCapacity(liveSheets.count)

        let encoder = JSONEncoder()
        var hitBudget = false

        for (crdtSheet, skeleton) in liveSheets {
            var sheet = skeleton
            let colKeys = crdtSheet.columns.keys.sorted()
            var colLive: [(Int, [CRDTCell])] = []
            var maxRows = 0
            var maxCol = -1
            for col in colKeys {
                let cells = crdtSheet.liveCells(in: col)
                if !cells.isEmpty {
                    colLive.append((col, cells))
                    maxRows = max(maxRows, cells.count)
                    maxCol = max(maxCol, col)
                }
            }

            if !hitBudget && maxRows > 0 && maxCol >= 0 {
                // Project row-by-row while tracking conservative byte budget
                for r in 0..<maxRows {
                    if hitBudget { break }
                    for (col, cells) in colLive where r < cells.count {
                        let cell = cells[r]
                        let txt = cell.text.value
                        let m = cell.meta.value?.compacted
                        let estCost = (txt?.utf8.count ?? 4) + (m != nil ? 96 : 6)
                        if budgetUsed + estCost > maxBytes {
                            hitBudget = true
                            break
                        }
                        if let txt, !txt.isEmpty {
                            sheet.setText(txt, at: r, col: col)
                        }
                        if let m {
                            sheet.setMeta(m, at: r, col: col)
                        }
                        budgetUsed += estCost
                    }
                }
            }

            projectedSheets.append(sheet)
        }

        var round = FlowRound(
            id: id,
            createdAt: createdAt,
            updatedAt: updatedAt,
            event: event,
            firstSide: firstSide,
            scouting: scouting,
            sheets: projectedSheets
        )

        // Final exact byte-budget check only if close to limit (fast path for normal rounds).
        if maxBytes < Self.defaultMaxProjectedBytes || budgetUsed > (maxBytes * 3) / 4 {
            while let encoded = try? encoder.encode(round), encoded.count > maxBytes {
                guard let sheetIdx = round.sheets.lastIndex(where: { !$0.data.isEmpty || !$0.meta.isEmpty }) else {
                    break
                }
                if !round.sheets[sheetIdx].data.isEmpty {
                    let removedRow = round.sheets[sheetIdx].data.count - 1
                    round.sheets[sheetIdx].data.removeLast()
                    round.sheets[sheetIdx].meta = round.sheets[sheetIdx].meta.filter { key, _ in
                        guard let coord = CellCoord.parseMetaKey(key) else { return false }
                        return coord.row < removedRow
                    }
                } else {
                    round.sheets[sheetIdx].meta.removeAll()
                }
            }
        }

        return round
    }

    // MARK: Merge & Delete-Wins Loss Detection

    /// Merges `remote` into `self` cleanly, returning the converged `CollabDoc` and any buried-text losses.
    public func merge(remote: CollabDoc, localActor: String, peerName: String) -> MergeResult {
        var mergedFields = roundFields
        var changed = false

        for (path, remoteReg) in remote.roundFields {
            if let localReg = mergedFields[path] {
                if remoteReg.stamp > localReg.stamp {
                    mergedFields[path] = remoteReg
                    changed = true
                }
            } else {
                mergedFields[path] = remoteReg
                changed = true
            }
        }

        var mergedSheets = sheets
        var losses: [DeletedTextLoss] = []

        for (sheetId, remoteSheet) in remote.sheets {
            guard var localSheet = mergedSheets[sheetId] else {
                mergedSheets[sheetId] = remoteSheet
                changed = true
                continue
            }

            // Merge sheet fields
            for (fieldKey, remoteReg) in remoteSheet.fields {
                if let localReg = localSheet.fields[fieldKey] {
                    if remoteReg.stamp > localReg.stamp {
                        localSheet.fields[fieldKey] = remoteReg
                        changed = true
                    }
                } else {
                    localSheet.fields[fieldKey] = remoteReg
                    changed = true
                }
            }

            // Detect whole-sheet deletion burying local/seeded text
            let sheetNewlyDeletedByPartner = (localSheet.deleted == nil) &&
                (remoteSheet.deleted != nil) &&
                (remoteSheet.deleted!.actor != localActor)

            // Merge sheet tombstone (delete-wins)
            if let remoteDel = remoteSheet.deleted {
                if let localDel = localSheet.deleted {
                    let chosen = min(localDel, remoteDel)
                    if chosen != localDel {
                        localSheet.deleted = chosen
                        changed = true
                    }
                } else {
                    localSheet.deleted = remoteDel
                    changed = true
                }
            }

            // Merge columns & cells
            let allCols = Set(localSheet.columns.keys).union(remoteSheet.columns.keys).sorted()
            var nextColumns: [Int: [CRDTCell]] = [:]

            for col in allCols {
                let localList = localSheet.columns[col] ?? []
                let remoteList = remoteSheet.columns[col] ?? []

                var byId: [String: CRDTCell] = Dictionary(uniqueKeysWithValues: localList.map { ($0.id, $0) })

                for remoteCell in remoteList {
                    if let localCell = byId[remoteCell.id] {
                        // Check delete-wins loss before overwriting
                        if !localCell.isDeleted, let delStamp = remoteCell.deleted, delStamp.actor != localActor {
                            if let lostText = buriedLocalText(for: localCell, localActor: localActor, deleterActor: delStamp.actor) {
                                losses.append(DeletedTextLoss(
                                    sheetId: sheetId,
                                    sheetTitle: localSheet.title,
                                    cellId: localCell.id,
                                    col: col,
                                    text: lostText,
                                    deletedByActor: delStamp.actor,
                                    deletedByName: peerName
                                ))
                            }
                        }

                        let mergedCell = localCell.merged(with: remoteCell)
                        if mergedCell != localCell {
                            changed = true
                        }
                        byId[remoteCell.id] = mergedCell
                    } else {
                        byId[remoteCell.id] = remoteCell
                        changed = true
                    }
                }

                // If partner deleted the whole sheet, check remaining local-only live cells for buried text
                if sheetNewlyDeletedByPartner, let sheetDel = remoteSheet.deleted {
                    let remoteIds = Set(remoteList.map(\.id))
                    for localCell in localList where !localCell.isDeleted {
                        // Avoid duplicating loss if cell was already individually tombstoned in remoteList
                        if remoteIds.contains(localCell.id),
                           remoteList.first(where: { $0.id == localCell.id })?.isDeleted == true {
                            continue
                        }
                        if let lostText = buriedLocalText(for: localCell, localActor: localActor, deleterActor: sheetDel.actor) {
                            losses.append(DeletedTextLoss(
                                sheetId: sheetId,
                                sheetTitle: localSheet.title,
                                cellId: localCell.id,
                                col: col,
                                text: lostText,
                                deletedByActor: sheetDel.actor,
                                deletedByName: peerName
                            ))
                        }
                    }
                }

                let sorted = byId.values.sorted(by: CRDTCell.sortOrder)
                if !sorted.isEmpty {
                    nextColumns[col] = sorted
                }
            }

            localSheet.columns = nextColumns
            mergedSheets[sheetId] = localSheet
        }

        let mergedDoc = CollabDoc(id: id, roundFields: mergedFields, sheets: mergedSheets)
        return MergeResult(doc: mergedDoc, losses: losses, changed: changed)
    }

    private func buriedLocalText(for localCell: CRDTCell, localActor: String, deleterActor: String) -> String? {
        guard let raw = localCell.text.value, !raw.isEmpty else { return nil }
        let authoredByLocal = localCell.text.stamp.actor == localActor
        let seededAndNotDeleters = localCell.seededFromFile && localCell.text.stamp.actor != deleterActor
        return (authoredByLocal || seededAndNotDeleters) ? raw : nil
    }

    /// Formats a user-facing notification naming the partner and quoting affected text (or count if multiple).
    public static func formatLossNotification(losses: [DeletedTextLoss], peerName: String) -> String? {
        guard !losses.isEmpty else { return nil }
        if losses.count == 1 {
            let text = losses[0].text
            let snippet = text.count > 120 ? String(text.prefix(120)) + "…" : text
            return "\(peerName) deleted a cell containing your text: \"\(snippet)\""
        }
        return "\(peerName) deleted \(losses.count) cells containing your text."
    }

    // MARK: Provenance & Cell Queries

    /// Returns `true` if the live cell at `(sheetId, row, col)` carries a CardMirror `source`
    /// owned by a remote collaborator rather than `localActor`.
    public func isForeignSource(sheetId: String, row: Int, col: Int, localActor: String) -> Bool {
        guard let cell = cellAt(sheetId: sheetId, row: row, col: col),
              cell.meta.value?.source != nil
        else { return false }
        let owner = cell.sourceOwner ?? cell.meta.stamp.actor
        return owner != localActor
    }

    public func liveCells(sheetId: String, col: Int) -> [CRDTCell] {
        guard let sheet = sheets[sheetId], !sheet.isDeleted else { return [] }
        return sheet.liveCells(in: col)
    }

    public func cellAt(sheetId: String, row: Int, col: Int) -> CRDTCell? {
        guard row >= 0 else { return nil }
        let live = liveCells(sheetId: sheetId, col: col)
        guard row < live.count else { return nil }
        return live[row]
    }

    /// Returns the highest HLC stamp present anywhere in this document.
    public func maxStamp() -> HLC? {
        var best: HLC?
        func consider(_ hlc: HLC) {
            if let current = best {
                if hlc > current { best = hlc }
            } else {
                best = hlc
            }
        }
        for reg in roundFields.values { consider(reg.stamp) }
        for sheet in sheets.values {
            for reg in sheet.fields.values { consider(reg.stamp) }
            if let del = sheet.deleted { consider(del) }
            for cells in sheet.columns.values {
                for cell in cells {
                    consider(cell.text.stamp)
                    consider(cell.meta.stamp)
                    if let del = cell.deleted { consider(del) }
                }
            }
        }
        return best
    }

    // MARK: Local Mutation Helpers

    public mutating func setRoundField(_ path: String, value: DynamicJSONValue, stamp: HLC) {
        let reg = LWWRegister(value: value, stamp: stamp)
        if let existing = roundFields[path] {
            if stamp > existing.stamp {
                roundFields[path] = reg
            }
        } else {
            roundFields[path] = reg
        }
    }

    /// Writes the local peer's asymmetric RFD into `scouting.decision.peerNotes.<actor>`.
    public mutating func setLocalRFD(_ rfd: String?, actor: String, stamp: HLC) {
        let value: DynamicJSONValue = (rfd?.isEmpty == false) ? .string(rfd!) : .null
        setRoundField("\(Self.peerNotesPrefix)\(actor)", value: value, stamp: stamp)
    }

    public mutating func setSheetField(sheetId: String, field: String, value: DynamicJSONValue, stamp: HLC) {
        guard var sheet = sheets[sheetId] else { return }
        let reg = LWWRegister(value: value, stamp: stamp)
        if let existing = sheet.fields[field] {
            if stamp > existing.stamp {
                sheet.fields[field] = reg
            }
        } else {
            sheet.fields[field] = reg
        }
        sheets[sheetId] = sheet
    }

    public mutating func addSheet(_ sheet: FlowSheet, stamp: HLC) {
        let fields: [String: LWWRegister<DynamicJSONValue>] = [
            "title": LWWRegister(value: .string(sheet.title), stamp: stamp),
            "group": LWWRegister(value: .string(sheet.group.rawValue), stamp: stamp),
            "order": LWWRegister(value: .double(sheet.order), stamp: stamp),
            "kind": LWWRegister(value: sheet.kind.map { .string($0.rawValue) } ?? .null, stamp: stamp),
            "startSpeechId": LWWRegister(value: sheet.startSpeechId.map(DynamicJSONValue.string) ?? .null, stamp: stamp),
        ]
        sheets[sheet.id] = CRDTSheet(id: sheet.id, fields: fields, columns: [:], deleted: nil)
    }

    public mutating func deleteSheet(sheetId: String, stamp: HLC) {
        guard var sheet = sheets[sheetId] else { return }
        if sheet.deleted == nil {
            sheet.deleted = stamp
        }
        sheets[sheetId] = sheet
    }

    /// Inserts a new cell into `col` at visual row index `atRow` using fractional indexing.
    @discardableResult
    public mutating func insertCell(
        sheetId: String,
        col: Int,
        atRow: Int,
        text: String? = nil,
        meta: CellMeta? = nil,
        actor: String,
        stamp: HLC,
        id: String = FlowIds.uid(prefix: "cell")
    ) -> CRDTCell? {
        guard var sheet = sheets[sheetId], !sheet.isDeleted, col >= 0 else { return nil }
        let live = sheet.liveCells(in: col)
        let clampedRow = max(0, min(atRow, live.count))
        let prevRank: String? = clampedRow > 0 ? live[clampedRow - 1].rank : nil
        let nextRank: String? = clampedRow < live.count ? live[clampedRow].rank : nil
        let rank = FractionalRank.between(prevRank, nextRank)

        let normalizedText: String? = (text?.isEmpty == true) ? nil : text
        let compactedMeta = meta?.compacted
        let cell = CRDTCell(
            id: id,
            rank: rank,
            creatorActor: actor,
            text: LWWRegister(value: normalizedText, stamp: stamp),
            meta: LWWRegister(value: compactedMeta, stamp: stamp),
            sourceOwner: compactedMeta?.source != nil ? actor : nil,
            deleted: nil,
            seededFromFile: false
        )
        var colCells = sheet.columns[col] ?? []
        colCells.append(cell)
        colCells.sort(by: CRDTCell.sortOrder)
        sheet.columns[col] = colCells
        sheets[sheetId] = sheet
        return cell
    }

    /// Updates ONLY the `text` register of the live cell at `(row, col)`, creating placeholder cells if needed.
    public mutating func setCellText(
        sheetId: String,
        row: Int,
        col: Int,
        text: String?,
        actor: String,
        stamp: HLC
    ) {
        guard var sheet = sheets[sheetId], !sheet.isDeleted, row >= 0, col >= 0 else { return }
        ensureLiveRows(in: &sheet, col: col, count: row + 1, actor: actor, stamp: stamp)
        let live = sheet.liveCells(in: col)
        let targetId = live[row].id
        if let idx = sheet.columns[col]?.firstIndex(where: { $0.id == targetId }) {
            let normalized: String? = (text?.isEmpty == true) ? nil : text
            sheet.columns[col]![idx].text.merge(LWWRegister(value: normalized, stamp: stamp))
        }
        sheets[sheetId] = sheet
    }

    /// Updates ONLY the `meta` register of the live cell at `(row, col)`, leaving `text` untouched.
    public mutating func setCellMeta(
        sheetId: String,
        row: Int,
        col: Int,
        meta: CellMeta?,
        actor: String,
        stamp: HLC
    ) {
        guard var sheet = sheets[sheetId], !sheet.isDeleted, row >= 0, col >= 0 else { return }
        ensureLiveRows(in: &sheet, col: col, count: row + 1, actor: actor, stamp: stamp)
        let live = sheet.liveCells(in: col)
        let targetId = live[row].id
        if let idx = sheet.columns[col]?.firstIndex(where: { $0.id == targetId }) {
            sheet.columns[col]![idx].applyMeta(meta, stamp: stamp)
        }
        sheets[sheetId] = sheet
    }

    /// Permanently tombstones the live cell at `(row, col)`.
    @discardableResult
    public mutating func deleteCell(sheetId: String, row: Int, col: Int, stamp: HLC) -> Bool {
        guard var sheet = sheets[sheetId], !sheet.isDeleted, row >= 0, col >= 0 else { return false }
        let live = sheet.liveCells(in: col)
        guard row < live.count else { return false }
        let targetId = live[row].id
        guard let idx = sheet.columns[col]?.firstIndex(where: { $0.id == targetId }) else { return false }
        if sheet.columns[col]![idx].deleted == nil {
            sheet.columns[col]![idx].deleted = stamp
        }
        sheets[sheetId] = sheet
        return true
    }

    private func ensureLiveRows(in sheet: inout CRDTSheet, col: Int, count: Int, actor: String, stamp: HLC) {
        var live = sheet.liveCells(in: col)
        guard live.count < count else { return }
        var all = sheet.columns[col] ?? []
        let zeroStamp = HLC.zero(actor: actor)
        while live.count < count {
            let prevRank = live.last?.rank
            let rank = FractionalRank.between(prevRank, nil)
            let cell = CRDTCell(
                id: FlowIds.uid(prefix: "cell"),
                rank: rank,
                creatorActor: actor,
                text: LWWRegister(value: nil, stamp: zeroStamp),
                meta: LWWRegister(value: nil, stamp: zeroStamp),
                sourceOwner: nil,
                deleted: nil,
                seededFromFile: false
            )
            all.append(cell)
            live.append(cell)
        }
        all.sort(by: CRDTCell.sortOrder)
        sheet.columns[col] = all
    }
}

// MARK: - Presence & Soft Cell Locking

public struct PeerPresence: Equatable, Hashable, Codable, Sendable {
    public var endpointId: EndpointId
    public var displayName: String
    public var role: PeerRole
    public var sheetId: String?
    public var coord: CellCoord?
    public var isEditing: Bool
    public var updatedAtMs: Int64

    public init(
        endpointId: EndpointId,
        displayName: String,
        role: PeerRole,
        sheetId: String? = nil,
        coord: CellCoord? = nil,
        isEditing: Bool = false,
        updatedAtMs: Int64 = FlowIds.nowMs()
    ) {
        self.endpointId = endpointId
        self.displayName = displayName
        self.role = role
        self.sheetId = sheetId
        self.coord = coord
        self.isEditing = role.canWrite ? isEditing : false
        self.updatedAtMs = updatedAtMs
    }
}

/// Tracks live peer cursors with TTL expiration, viewer filtering, and active-editor soft locks (§8.3).
public struct PresenceTracker: Equatable, Sendable {
    public static let defaultTTLMs: Int64 = 15_000

    public let ttlMs: Int64
    private var entries: [EndpointId: PeerPresence] = [:]

    public init(ttlMs: Int64 = defaultTTLMs) {
        self.ttlMs = ttlMs
    }

    public mutating func update(_ presence: PeerPresence) {
        if let existing = entries[presence.endpointId], presence.updatedAtMs < existing.updatedAtMs {
            return
        }
        var sanitized = presence
        if !sanitized.role.canWrite {
            sanitized.isEditing = false
        }
        entries[sanitized.endpointId] = sanitized
    }

    public mutating func remove(endpointId: EndpointId) {
        entries.removeValue(forKey: endpointId)
    }

    public mutating func removeAll() {
        entries.removeAll()
    }

    public mutating func pruneExpired(nowMs: Int64 = FlowIds.nowMs()) {
        entries = entries.filter { !isExpired($0.value, nowMs: nowMs) }
    }

    private func isExpired(_ presence: PeerPresence, nowMs: Int64) -> Bool {
        nowMs - presence.updatedAtMs > ttlMs
    }

    public func activePeers(
        showViewers: Bool,
        nowMs: Int64 = FlowIds.nowMs(),
        excluding localEndpointId: EndpointId? = nil
    ) -> [PeerPresence] {
        entries.values
            .filter { p in
                guard !isExpired(p, nowMs: nowMs) else { return false }
                if let local = localEndpointId, p.endpointId == local { return false }
                if !showViewers && p.role == .viewer { return false }
                return true
            }
            .sorted { $0.endpointId < $1.endpointId }
    }

    public func activePeers(
        onSheet sheetId: String,
        showViewers: Bool,
        nowMs: Int64 = FlowIds.nowMs(),
        excluding localEndpointId: EndpointId? = nil
    ) -> [PeerPresence] {
        activePeers(showViewers: showViewers, nowMs: nowMs, excluding: localEndpointId)
            .filter { $0.sheetId == sheetId }
    }

    /// Returns the remote editor actively editing `(sheetId, coord)`, distinguishing
    /// active editing (`isEditing == true`) from passive cursor presence (`isEditing == false`).
    public func softLockOwner(
        sheetId: String,
        coord: CellCoord,
        nowMs: Int64 = FlowIds.nowMs(),
        excluding localEndpointId: EndpointId? = nil
    ) -> PeerPresence? {
        entries.values
            .filter { p in
                guard !isExpired(p, nowMs: nowMs) else { return false }
                if let local = localEndpointId, p.endpointId == local { return false }
                return p.role == .editor && p.isEditing && p.sheetId == sheetId && p.coord == coord
            }
            .sorted { lhs, rhs in
                if lhs.updatedAtMs != rhs.updatedAtMs { return lhs.updatedAtMs < rhs.updatedAtMs }
                return lhs.endpointId < rhs.endpointId
            }
            .first
    }
}

// MARK: - Pure Swift Cryptography (SHA-256, HMAC-SHA256, HKDF-SHA256)

/// Zero-dependency pure Swift SHA-256, HMAC-SHA256, and HKDF-SHA256 (identical on Linux & macOS).
public enum CollabCrypto {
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

    @inline(__always)
    private static func rotr(_ x: UInt32, _ n: UInt32) -> UInt32 {
        (x >> n) | (x << (32 - n))
    }

    public static func sha256(_ data: Data) -> Data {
        var bytes = [UInt8](data)
        let bitLen = UInt64(bytes.count) &* 8
        bytes.append(0x80)
        while (bytes.count % 64) != 56 {
            bytes.append(0x00)
        }
        for shift in stride(from: 56, through: 0, by: -8) {
            bytes.append(UInt8((bitLen >> shift) & 0xff))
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

            var a = h0, b = h1, c = h2, d = h3
            var e = h4, f = h5, g = h6, h = h7

            for i in 0..<64 {
                let s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)
                let ch = (e & f) ^ ((~e) & g)
                let temp1 = h &+ s1 &+ ch &+ k[i] &+ w[i]
                let s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)
                let maj = (a & b) ^ (a & c) ^ (b & c)
                let temp2 = s0 &+ maj

                h = g
                g = f
                f = e
                e = d &+ temp1
                d = c
                c = b
                b = a
                a = temp1 &+ temp2
            }

            h0 &+= a; h1 &+= b; h2 &+= c; h3 &+= d
            h4 &+= e; h5 &+= f; h6 &+= g; h7 &+= h
        }

        var out = [UInt8]()
        out.reserveCapacity(32)
        for word in [h0, h1, h2, h3, h4, h5, h6, h7] {
            out.append(UInt8((word >> 24) & 0xff))
            out.append(UInt8((word >> 16) & 0xff))
            out.append(UInt8((word >> 8) & 0xff))
            out.append(UInt8(word & 0xff))
        }
        return Data(out)
    }

    public static func hmacSHA256(key: Data, message: Data) -> Data {
        let blockSize = 64
        var keyBytes = key.count > blockSize ? [UInt8](sha256(key)) : [UInt8](key)
        if keyBytes.count < blockSize {
            keyBytes.append(contentsOf: repeatElement(0, count: blockSize - keyBytes.count))
        }

        var oKeyPad = [UInt8](repeating: 0, count: blockSize)
        var iKeyPad = [UInt8](repeating: 0, count: blockSize)
        for i in 0..<blockSize {
            oKeyPad[i] = keyBytes[i] ^ 0x5c
            iKeyPad[i] = keyBytes[i] ^ 0x36
        }

        var inner = Data(iKeyPad)
        inner.append(message)
        let innerHash = sha256(inner)

        var outer = Data(oKeyPad)
        outer.append(innerHash)
        return sha256(outer)
    }

    public static func hkdfExtract(salt: Data, ikm: Data) -> Data {
        let effectiveSalt = salt.isEmpty ? Data(repeating: 0, count: 32) : salt
        return hmacSHA256(key: effectiveSalt, message: ikm)
    }

    public static func hkdfExpand(prk: Data, info: Data, outputLength: Int) -> Data {
        precondition(outputLength >= 0 && outputLength <= 255 * 32, "Invalid HKDF outputLength")
        var result = Data()
        result.reserveCapacity(outputLength)
        var previousBlock = Data()
        var counter: UInt8 = 1

        while result.count < outputLength {
            var input = Data()
            input.append(previousBlock)
            input.append(info)
            input.append(counter)
            previousBlock = hmacSHA256(key: prk, message: input)
            let needed = min(previousBlock.count, outputLength - result.count)
            result.append(previousBlock.prefix(needed))
            counter &+= 1
        }
        return result
    }

    public static func hkdfSHA256(ikm: Data, salt: Data, info: Data, outputLength: Int = 32) -> Data {
        let prk = hkdfExtract(salt: salt, ikm: ikm)
        return hkdfExpand(prk: prk, info: info, outputLength: outputLength)
    }

    /// Derives a deterministic 32-byte rendezvous key from a Crockford Base32 pairing code.
    public static func deriveRendezvousKey(
        pairingCode: String,
        salt: String = "ebb-collab-pairing-v1",
        info: String = "rendezvous-ed25519-seed"
    ) -> Data {
        let canonical = PairingCode.normalize(pairingCode) ?? pairingCode.uppercased()
        return hkdfSHA256(
            ikm: Data(canonical.utf8),
            salt: Data(salt.utf8),
            info: Data(info.utf8),
            outputLength: 32
        )
    }

    public static func hexString(_ data: Data) -> String {
        data.map { String(format: "%02x", $0) }.joined()
    }
}

// MARK: - Pairing Codes, Identity, Contacts, Tickets & Invites

/// 8-character Crockford Base32 pairing code with 10-minute TTL and editor redemption lock (§8.2).
public struct PairingCode: Equatable, Hashable, Codable, Sendable {
    public static let alphabet: [Character] = Array("0123456789ABCDEFGHJKMNPQRSTVWXYZ")
    public static let codeLength: Int = 8
    public static let defaultTTLMs: Int64 = 10 * 60 * 1000

    public let code: String
    public let role: PeerRole
    public let roundId: String
    public let createdAtMs: Int64
    public let expiresAtMs: Int64
    public var isClosed: Bool
    /// For editor codes, locks redemption to the first peer's `EndpointId` so they can retry on drop.
    public var redeemedBy: EndpointId?

    public init(
        code: String,
        role: PeerRole,
        roundId: String,
        createdAtMs: Int64 = FlowIds.nowMs(),
        expiresAtMs: Int64? = nil,
        isClosed: Bool = false,
        redeemedBy: EndpointId? = nil
    ) {
        self.code = Self.normalize(code) ?? code.uppercased()
        self.role = role
        self.roundId = roundId
        self.createdAtMs = createdAtMs
        self.expiresAtMs = expiresAtMs ?? (createdAtMs + Self.defaultTTLMs)
        self.isClosed = isClosed
        self.redeemedBy = redeemedBy
    }

    public static func generate(
        role: PeerRole,
        roundId: String,
        nowMs: Int64 = FlowIds.nowMs(),
        ttlMs: Int64 = defaultTTLMs
    ) -> PairingCode {
        var rng = SystemRandomNumberGenerator()
        let chars = (0..<codeLength).map { _ in alphabet[Int.random(in: 0..<alphabet.count, using: &rng)] }
        return PairingCode(
            code: String(chars),
            role: role,
            roundId: roundId,
            createdAtMs: nowMs,
            expiresAtMs: nowMs + ttlMs,
            isClosed: false,
            redeemedBy: nil
        )
    }

    /// Normalizes user-entered Crockford Base32 text (strips spaces/hyphens, maps I/L->1 and O->0).
    /// Returns `nil` if the result is not an 8-character valid Crockford Base32 code.
    public static func normalize(_ input: String) -> String? {
        var cleaned: [Character] = []
        cleaned.reserveCapacity(codeLength)
        for ch in input.uppercased() {
            if ch == "-" || ch.isWhitespace { continue }
            let mapped: Character
            switch ch {
            case "I", "L": mapped = "1"
            case "O": mapped = "0"
            default: mapped = ch
            }
            guard alphabet.contains(mapped) else { return nil }
            cleaned.append(mapped)
        }
        guard cleaned.count == codeLength else { return nil }
        return String(cleaned)
    }

    public static func isValid(_ input: String) -> Bool {
        normalize(input) != nil
    }

    /// Human-readable grouped code (`XXXX-XXXX`).
    public var formatted: String {
        guard code.count == 8 else { return code }
        return "\(code.prefix(4))-\(code.suffix(4))"
    }

    /// Deterministic 32-byte rendezvous key derived via HKDF-SHA256.
    public var rendezvousKey: Data {
        CollabCrypto.deriveRendezvousKey(pairingCode: code)
    }

    public func isExpired(nowMs: Int64 = FlowIds.nowMs()) -> Bool {
        isClosed || nowMs >= expiresAtMs
    }

    /// Expires the code on dialog close or session end.
    public mutating func close() {
        isClosed = true
    }

    /// Attempts to redeem the code for `endpointId`.
    /// - Editor codes lock to `redeemedBy` so the same peer can retry if join drops, rejecting all others.
    /// - Viewer codes expire immediately upon first redemption.
    @discardableResult
    public mutating func redeem(by endpointId: EndpointId, nowMs: Int64 = FlowIds.nowMs()) -> Bool {
        guard !isExpired(nowMs: nowMs) else { return false }
        switch role {
        case .editor:
            if let existing = redeemedBy {
                return existing == endpointId
            }
            redeemedBy = endpointId
            return true
        case .viewer:
            guard redeemedBy == nil else { return false }
            redeemedBy = endpointId
            isClosed = true
            return true
        }
    }
}

/// Saved peer contact directory entry (carries NO global role per §8.2).
public struct CollabContact: Equatable, Hashable, Codable, Sendable {
    public let endpointId: EndpointId
    public var name: String
    public var relay: String?

    public init(endpointId: EndpointId, name: String, relay: String? = nil) {
        self.endpointId = endpointId
        self.name = name
        self.relay = relay
    }
}

/// Persistent local collaboration identity loaded/created on disk without binding any socket (§8.2).
public struct CollabIdentity: Equatable, Hashable, Codable, Sendable {
    public let endpointId: EndpointId
    /// Optional explicit display name override; machine hostname is never persisted into synced config.
    public var displayNameOverride: String?

    private struct StoredIdentity: Codable {
        let endpointId: EndpointId
    }

    public init(endpointId: EndpointId, displayNameOverride: String? = nil) {
        self.endpointId = endpointId
        self.displayNameOverride = displayNameOverride
    }

    /// Returns the display name override if non-empty, otherwise falls back to machine hostname.
    public func effectiveDisplayName(
        hostnameProvider: () -> String = { ProcessInfo.processInfo.hostName }
    ) -> String {
        if let override = displayNameOverride?.trimmingCharacters(in: .whitespacesAndNewlines), !override.isEmpty {
            return override
        }
        let host = hostnameProvider().trimmingCharacters(in: .whitespacesAndNewlines)
        return host.isEmpty ? "Peer" : host
    }

    /// Generates a new random endpoint identifier (64 hex chars / 256 bits) without touching the network.
    public static func generateEndpointId() -> EndpointId {
        var rng = SystemRandomNumberGenerator()
        var bytes = [UInt8](repeating: 0, count: 32)
        for i in 0..<bytes.count {
            bytes[i] = UInt8.random(in: 0...255, using: &rng)
        }
        return CollabCrypto.hexString(Data(bytes))
    }

    /// Loads the persistent `endpointId` from disk, or creates and atomically saves one without binding any socket.
    public static func loadOrCreate(at fileURL: URL, displayNameOverride: String? = nil) throws -> CollabIdentity {
        let fm = FileManager.default
        if fm.fileExists(atPath: fileURL.path) {
            let data = try Data(contentsOf: fileURL)
            let stored = try JSONDecoder().decode(StoredIdentity.self, from: data)
            return CollabIdentity(endpointId: stored.endpointId, displayNameOverride: displayNameOverride)
        }
        let dir = fileURL.deletingLastPathComponent()
        try fm.createDirectory(at: dir, withIntermediateDirectories: true)
        let id = generateEndpointId()
        let encoded = try JSONEncoder().encode(StoredIdentity(endpointId: id))
        try encoded.write(to: fileURL, options: .atomic)
        return CollabIdentity(endpointId: id, displayNameOverride: displayNameOverride)
    }
}

/// Authenticated round-scoped session ticket exchanged during pairing or direct invite.
public struct CollabTicket: Equatable, Hashable, Codable, Sendable {
    public let roundId: String
    public let hostEndpointId: EndpointId
    public let role: PeerRole
    public let relayURL: String?
    public let issuedAtMs: Int64
    public let expiresAtMs: Int64?
    public let authTag: String

    public init(
        roundId: String,
        hostEndpointId: EndpointId,
        role: PeerRole,
        relayURL: String? = nil,
        issuedAtMs: Int64 = FlowIds.nowMs(),
        expiresAtMs: Int64? = nil,
        authTag: String
    ) {
        self.roundId = roundId
        self.hostEndpointId = hostEndpointId
        self.role = role
        self.relayURL = relayURL
        self.issuedAtMs = issuedAtMs
        self.expiresAtMs = expiresAtMs
        self.authTag = authTag
    }

    /// Creates a ticket authenticated with HMAC-SHA256 under `secretKey`.
    public static func sign(
        roundId: String,
        hostEndpointId: EndpointId,
        role: PeerRole,
        relayURL: String? = nil,
        issuedAtMs: Int64 = FlowIds.nowMs(),
        expiresAtMs: Int64? = nil,
        secretKey: Data
    ) -> CollabTicket {
        let payload = Self.canonicalPayload(
            roundId: roundId,
            hostEndpointId: hostEndpointId,
            role: role,
            relayURL: relayURL,
            issuedAtMs: issuedAtMs,
            expiresAtMs: expiresAtMs
        )
        let tag = CollabCrypto.hexString(CollabCrypto.hmacSHA256(key: secretKey, message: Data(payload.utf8)))
        return CollabTicket(
            roundId: roundId,
            hostEndpointId: hostEndpointId,
            role: role,
            relayURL: relayURL,
            issuedAtMs: issuedAtMs,
            expiresAtMs: expiresAtMs,
            authTag: tag
        )
    }

    public func verify(secretKey: Data, nowMs: Int64 = FlowIds.nowMs()) -> Bool {
        if let exp = expiresAtMs, nowMs >= exp { return false }
        let payload = Self.canonicalPayload(
            roundId: roundId,
            hostEndpointId: hostEndpointId,
            role: role,
            relayURL: relayURL,
            issuedAtMs: issuedAtMs,
            expiresAtMs: expiresAtMs
        )
        let expected = CollabCrypto.hexString(CollabCrypto.hmacSHA256(key: secretKey, message: Data(payload.utf8)))
        return expected == authTag
    }

    private static func canonicalPayload(
        roundId: String,
        hostEndpointId: EndpointId,
        role: PeerRole,
        relayURL: String?,
        issuedAtMs: Int64,
        expiresAtMs: Int64?
    ) -> String {
        "\(roundId)|\(hostEndpointId)|\(role.rawValue)|\(relayURL ?? "")|\(issuedAtMs)|\(expiresAtMs.map(String.init) ?? "")"
    }
}

/// Incoming direct collaboration invitation queued in the peer's inbox (§8.2).
public struct CollabInvite: Identifiable, Equatable, Hashable, Codable, Sendable {
    public let id: String
    public let roundId: String
    public let roundTitle: String
    public let fromEndpointId: EndpointId
    public let fromDisplayName: String
    public let role: PeerRole
    public let ticket: CollabTicket
    public let receivedAtMs: Int64

    public init(
        id: String = FlowIds.uid(prefix: "inv"),
        roundId: String,
        roundTitle: String,
        fromEndpointId: EndpointId,
        fromDisplayName: String,
        role: PeerRole,
        ticket: CollabTicket,
        receivedAtMs: Int64 = FlowIds.nowMs()
    ) {
        self.id = id
        self.roundId = roundId
        self.roundTitle = roundTitle
        self.fromEndpointId = fromEndpointId
        self.fromDisplayName = fromDisplayName
        self.role = role
        self.ticket = ticket
        self.receivedAtMs = receivedAtMs
    }
}
