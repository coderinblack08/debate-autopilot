import Foundation

// MARK: - Protocol Constants

public enum CardMirrorConstants {
    public static let schemaVersion: Int = 1
    public static let appId: String = "debate-autopilot"
    public static let defaultAppVersion: String = "1.0.0"
    public static let appKind: String = "flow"
    public static let peerAppId: String = "cardmirror"

    public static let maxBodyBytes: Int = 4 * 1024 * 1024 // 4 MiB
    public static let maxItems: Int = 512
    public static let maxHandshakeBytes: Int = 64 * 1024 // 64 KiB
    public static let maxSpace: Int = 10
    public static let defaultTimeoutMs: Int = 3000
    public static let defaultPollIntervalSeconds: TimeInterval = 5.0
    public static let sessionTokenLength: Int = 24
}

// MARK: - Wire Types

/// Item role sent by CardMirror on inbound `/flow` requests.
public enum BridgeItemKind: Equatable, Hashable, Sendable, Codable {
    case pocket
    case hat
    case block
    case tag
    case cite
    case analytic
    case unknown(String)

    public var rawValue: String {
        switch self {
        case .pocket: return "pocket"
        case .hat: return "hat"
        case .block: return "block"
        case .tag: return "tag"
        case .cite: return "cite"
        case .analytic: return "analytic"
        case .unknown(let value): return value
        }
    }

    public init(rawValue: String) {
        switch rawValue {
        case "pocket": self = .pocket
        case "hat": self = .hat
        case "block": self = .block
        case "tag": self = .tag
        case "cite": self = .cite
        case "analytic": self = .analytic
        default: self = .unknown(rawValue)
        }
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        let raw = try container.decode(String.self)
        self.init(rawValue: raw)
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        try container.encode(rawValue)
    }

    public var isHeading: Bool {
        switch self {
        case .pocket, .hat, .block: return true
        default: return false
        }
    }
}

/// Target layout mode for inbound `/flow` requests.
public enum BridgeFlowMode: String, Codable, CaseIterable, Hashable, Sendable {
    case column
    case cell
}

/// Target block style for outbound `cell.sendToDoc` (`/insert`) calls.
public enum CardMirrorTextType: String, Codable, CaseIterable, Hashable, Sendable {
    case analytic
    case tag
    case block
    case hat
    case pocket
    case body

    /// Heading and outline kinds support positional provenance token linking; `body` does not.
    public var supportsPositionalLinking: Bool {
        self != .body
    }
}

/// One extracted document item in a CardMirror `/flow` payload.
public struct BridgeFlowItem: Equatable, Hashable, Codable, Sendable {
    public var kind: BridgeItemKind
    public var text: String
    public var source: String?
    public var key: String?

    public init(kind: BridgeItemKind, text: String, source: String? = nil, key: String? = nil) {
        self.kind = kind
        self.text = text
        self.source = source
        self.key = key
    }
}

/// Inbound `POST /flow` request body.
public struct BridgeFlowRequest: Equatable, Hashable, Codable, Sendable {
    public var items: [BridgeFlowItem]
    public var mode: BridgeFlowMode?
    public var docTitle: String?
    public var space: Int?

    public init(
        items: [BridgeFlowItem],
        mode: BridgeFlowMode? = .column,
        docTitle: String? = nil,
        space: Int? = nil
    ) {
        self.items = items
        self.mode = mode
        self.docTitle = docTitle
        self.space = space
    }

    public var effectiveMode: BridgeFlowMode { mode ?? .column }
    public var effectiveSpace: Int { max(0, min(CardMirrorConstants.maxSpace, space ?? 0)) }
}

/// Inbound `POST /reveal` request body.
/// Supports both single `key` and array `keys` wire variants.
public struct BridgeRevealRequest: Equatable, Hashable, Codable, Sendable {
    public var key: String?
    public var keys: [String]?

    public init(key: String? = nil, keys: [String]? = nil) {
        self.key = key
        self.keys = keys
    }

    /// All non-empty candidate keys in order with duplicates removed.
    public var effectiveKeys: [String] {
        var result: [String] = []
        var seen: Set<String> = []
        if let key, !key.isEmpty, seen.insert(key).inserted {
            result.append(key)
        }
        if let keys {
            for k in keys where !k.isEmpty && seen.insert(k).inserted {
                result.append(k)
            }
        }
        return result
    }
}

/// JSON response payload returned by the local bridge HTTP server.
public struct BridgeReplyBody: Equatable, Hashable, Codable, Sendable {
    public var ok: Bool
    public var error: String?
    public var app: String?
    public var appVersion: String?
    public var schema: Int?
    public var kind: String?
    public var written: Int?
    public var matched: Bool?
    public var sheetId: String?
    public var row: Int?
    public var col: Int?

    public init(
        ok: Bool,
        error: String? = nil,
        app: String? = nil,
        appVersion: String? = nil,
        schema: Int? = nil,
        kind: String? = nil,
        written: Int? = nil,
        matched: Bool? = nil,
        sheetId: String? = nil,
        row: Int? = nil,
        col: Int? = nil
    ) {
        self.ok = ok
        self.error = error
        self.app = app
        self.appVersion = appVersion
        self.schema = schema
        self.kind = kind
        self.written = written
        self.matched = matched
        self.sheetId = sheetId
        self.row = row
        self.col = col
    }

    public static func ping(
        app: String = CardMirrorConstants.appId,
        appVersion: String = CardMirrorConstants.defaultAppVersion,
        schema: Int = CardMirrorConstants.schemaVersion,
        kind: String = CardMirrorConstants.appKind
    ) -> BridgeReplyBody {
        BridgeReplyBody(ok: true, app: app, appVersion: appVersion, schema: schema, kind: kind)
    }

    public static func error(_ code: String) -> BridgeReplyBody {
        BridgeReplyBody(ok: false, error: code)
    }
}

/// HTTP status + JSON body returned by bridge route handlers.
public struct BridgeReply: Equatable, Hashable, Sendable {
    public var status: Int
    public var body: BridgeReplyBody

    public init(status: Int, body: BridgeReplyBody) {
        self.status = status
        self.body = body
    }

    public static func ok(_ body: BridgeReplyBody = BridgeReplyBody(ok: true)) -> BridgeReply {
        BridgeReply(status: 200, body: body)
    }

    public static func badRequest(_ code: String = "bad-request") -> BridgeReply {
        BridgeReply(status: 400, body: .error(code))
    }

    public static func unauthorized(_ code: String = "unauthorized") -> BridgeReply {
        BridgeReply(status: 403, body: .error(code))
    }

    public static func notFound(_ code: String = "bad-request") -> BridgeReply {
        BridgeReply(status: 404, body: .error(code))
    }
}

// MARK: - Inbound Flow Planner

/// One planned grid cell produced from a CardMirror `/flow` payload.
public struct PlannedCell: Equatable, Hashable, Sendable {
    public var text: String
    public var meta: CellMeta

    public init(text: String, meta: CellMeta = CellMeta()) {
        self.text = text
        self.meta = meta
    }

    public static let blank = PlannedCell(text: "", meta: CellMeta())

    public var isBlank: Bool {
        text.isEmpty && meta.isEmpty
    }
}

/// Translates inbound CardMirror `/flow` items into grid cells per EBB_SPEC §9.
public enum CardMirrorFlowPlanner {
    public static func planWrite(
        items: [BridgeFlowItem],
        mode: BridgeFlowMode = .column,
        docTitle: String? = nil,
        space: Int = 0,
        spaceArguments: Bool = false
    ) -> [PlannedCell] {
        guard !items.isEmpty else { return [] }
        let trailingSpace = max(0, min(CardMirrorConstants.maxSpace, space))

        var cells: [PlannedCell]
        switch mode {
        case .cell:
            let joined = items.map(\.text).joined(separator: "\n")
            let firstSource = items.first.flatMap { makeSource(for: $0, docTitle: docTitle) }
            cells = [PlannedCell(text: joined, meta: CellMeta(source: firstSource))]

        case .column:
            cells = []
            cells.reserveCapacity(items.count + trailingSpace)
            var hasArgument = false
            var pendingHeadingStart: Int?

            for item in items {
                let source = makeSource(for: item, docTitle: docTitle)

                switch item.kind {
                case .pocket, .hat, .block:
                    if pendingHeadingStart == nil {
                        pendingHeadingStart = cells.count
                    }
                    cells.append(PlannedCell(
                        text: item.text,
                        meta: CellMeta(bold: true, source: source)
                    ))

                case .cite:
                    if !cells.isEmpty {
                        let lastIndex = cells.count - 1
                        cells[lastIndex].text += "\n" + item.text
                        if cells[lastIndex].meta.source == nil {
                            cells[lastIndex].meta.source = source
                        }
                    } else {
                        // Leading cite has no preceding cell to fold onto -> plain row.
                        hasArgument = true
                        pendingHeadingStart = nil
                        cells.append(PlannedCell(
                            text: item.text,
                            meta: CellMeta(source: source)
                        ))
                    }

                case .tag:
                    if spaceArguments && hasArgument {
                        let insertIndex = pendingHeadingStart ?? cells.count
                        cells.insert(.blank, at: insertIndex)
                    }
                    hasArgument = true
                    pendingHeadingStart = nil
                    cells.append(PlannedCell(
                        text: item.text,
                        meta: CellMeta(card: true, source: source)
                    ))

                case .analytic, .unknown:
                    if spaceArguments && hasArgument {
                        let insertIndex = pendingHeadingStart ?? cells.count
                        cells.insert(.blank, at: insertIndex)
                    }
                    hasArgument = true
                    pendingHeadingStart = nil
                    cells.append(PlannedCell(
                        text: item.text,
                        meta: CellMeta(source: source)
                    ))
                }
            }
        }

        if trailingSpace > 0 {
            cells.append(contentsOf: repeatElement(.blank, count: trailingSpace))
        }
        return cells
    }

    /// Applies planned cells vertically starting at `start`, optionally shifting existing cells
    /// in `start.col` downward when `insertPaste` is enabled.
    @discardableResult
    public static func applyWrite(
        _ planned: [PlannedCell],
        to sheet: inout FlowSheet,
        at start: CellCoord,
        insertPaste: Bool = false
    ) -> Int {
        guard !planned.isEmpty, start.row >= 0, start.col >= 0 else { return 0 }
        let count = planned.count

        if insertPaste {
            let currentRows = sheet.rowCount
            if start.row < currentRows {
                sheet.ensureSize(rows: currentRows + count, cols: start.col + 1)
                for row in stride(from: currentRows - 1, through: start.row, by: -1) {
                    let oldText = sheet.text(at: row, col: start.col)
                    let oldMeta = sheet.cellMeta(at: row, col: start.col)
                    sheet.setText(oldText, at: row + count, col: start.col)
                    sheet.setMeta(oldMeta, at: row + count, col: start.col)
                }
            }
        }

        sheet.ensureSize(rows: start.row + count, cols: start.col + 1)
        for (offset, cell) in planned.enumerated() {
            let targetRow = start.row + offset
            sheet.setText(cell.text, at: targetRow, col: start.col)
            sheet.setMeta(cell.meta, at: targetRow, col: start.col)
        }
        return count
    }

    private static func makeSource(for item: BridgeFlowItem, docTitle: String?) -> CellSource? {
        guard let token = item.source, !token.isEmpty else { return nil }
        let key = (item.key?.isEmpty == false) ? item.key : nil
        let title = (docTitle?.isEmpty == false) ? docTitle : nil
        return CellSource(
            app: CardMirrorConstants.peerAppId,
            token: token,
            key: key,
            title: title
        )
    }
}

// MARK: - Outbound Send Planner

/// One non-empty cell collected for outbound `cell.sendToDoc`.
public struct SentCellEntry: Equatable, Hashable, Sendable {
    public let coord: CellCoord
    public let lines: [String]

    public var lineCount: Int { lines.count }

    public init(coord: CellCoord, lines: [String]) {
        self.coord = coord
        self.lines = lines
    }
}

/// Prepared outbound payload and per-cell line offsets for positional provenance linking.
public struct CardMirrorSendPlan: Equatable, Hashable, Sendable {
    public let entries: [SentCellEntry]
    public let text: String
    public let totalLines: Int

    public var isEmpty: Bool { entries.isEmpty }

    public init(entries: [SentCellEntry]) {
        self.entries = entries
        self.text = entries.flatMap(\.lines).joined(separator: "\n")
        self.totalLines = entries.reduce(0) { $0 + $1.lineCount }
    }
}

/// Collects selected cells row-major for outbound `/insert` and positionally links returned tokens.
public enum CardMirrorSendPlanner {
    /// Collects all non-empty cells in `range` in row-major order, preserving folded-cite line counts.
    public static func planSend(from sheet: FlowSheet, range: CellRange) -> CardMirrorSendPlan {
        var entries: [SentCellEntry] = []
        for coord in range.coordinates {
            let raw = sheet.text(at: coord.row, col: coord.col)
            guard !raw.isEmpty else { continue }
            let normalized = raw.replacingOccurrences(of: "\r\n", with: "\n")
            let lines = normalized
                .split(separator: "\n", omittingEmptySubsequences: false)
                .map(String.init)
                .filter { !$0.trimmingCharacters(in: .whitespaces).isEmpty }
            guard !lines.isEmpty else { continue }
            entries.append(SentCellEntry(coord: coord, lines: lines))
        }
        return CardMirrorSendPlan(entries: entries)
    }

    /// Positionally maps returned `sources` tokens back onto sent cells (all-or-nothing).
    /// - Skipped for `.body`.
    /// - Requires `tokens.count == plan.totalLines` and all tokens non-empty.
    /// - Cells with folded cites consume `entry.lineCount` tokens and retain the first line's token.
    /// - Never overwrites existing `CellSource` provenance.
    @discardableResult
    public static func linkSentCells(
        plan: CardMirrorSendPlan,
        tokens: [String],
        keys: [String]? = nil,
        textType: CardMirrorTextType,
        docTitle: String? = nil,
        in sheet: inout FlowSheet
    ) -> Int {
        guard textType.supportsPositionalLinking,
              !plan.isEmpty,
              tokens.count == plan.totalLines,
              tokens.allSatisfy({ !$0.isEmpty })
        else {
            return 0
        }

        let validKeys: [String]? = (keys?.count == plan.totalLines) ? keys : nil
        let cleanTitle = (docTitle?.isEmpty == false) ? docTitle : nil
        var offset = 0
        var linkedCount = 0

        for entry in plan.entries {
            let token = tokens[offset]
            let key: String? = validKeys.flatMap { list in
                let candidate = list[offset]
                return candidate.isEmpty ? nil : candidate
            }
            offset += entry.lineCount

            var meta = sheet.cellMeta(at: entry.coord.row, col: entry.coord.col)
            if meta.source != nil {
                continue
            }
            meta.source = CellSource(
                app: CardMirrorConstants.peerAppId,
                token: token,
                key: key,
                title: cleanTitle
            )
            sheet.setMeta(meta, at: entry.coord.row, col: entry.coord.col)
            linkedCount += 1
        }

        return linkedCount
    }
}

// MARK: - Inbound Reveal Matcher

/// Coordinates of a cell matched by an inbound `/reveal` request.
public struct RevealMatch: Equatable, Hashable, Sendable {
    public let sheetId: String
    public let coord: CellCoord

    public var row: Int { coord.row }
    public var col: Int { coord.col }

    public init(sheetId: String, coord: CellCoord) {
        self.sheetId = sheetId
        self.coord = coord
    }

    public init(sheetId: String, row: Int, col: Int) {
        self.sheetId = sheetId
        self.coord = CellCoord(row: row, col: col)
    }
}

/// Locates cells across all sheets in a round by stable `source.key`.
public enum CardMirrorRevealMatcher {
    public static func find(key: String, in round: FlowRound) -> RevealMatch? {
        guard !key.isEmpty else { return nil }
        return find(keys: [key], in: round)
    }

    public static func find(keys: [String], in round: FlowRound) -> RevealMatch? {
        let validKeys = Set(keys.filter { !$0.isEmpty })
        guard !validKeys.isEmpty else { return nil }

        for sheet in round.orderedSheets {
            let sortedEntries: [(CellCoord, CellMeta)] = sheet.meta.compactMap { rawKey, meta in
                guard let coord = CellCoord.parseMetaKey(rawKey) else { return nil }
                return (coord, meta)
            }.sorted { lhs, rhs in
                if lhs.0.row != rhs.0.row { return lhs.0.row < rhs.0.row }
                return lhs.0.col < rhs.0.col
            }

            for (coord, meta) in sortedEntries {
                if let sourceKey = meta.source?.key, !sourceKey.isEmpty, validKeys.contains(sourceKey) {
                    return RevealMatch(sheetId: sheet.id, coord: coord)
                }
            }
        }
        return nil
    }
}
