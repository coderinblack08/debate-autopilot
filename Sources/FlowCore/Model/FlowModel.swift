import Foundation

// MARK: - Coordinates & Ranges

public struct CellCoord: Equatable, Hashable, Codable, Sendable {
    public var row: Int
    public var col: Int

    public init(row: Int, col: Int) {
        self.row = row
        self.col = col
    }

    public var metaKey: String { "\(row),\(col)" }

    public static func parseMetaKey(_ key: String) -> CellCoord? {
        let parts = key.split(separator: ",", omittingEmptySubsequences: false)
        guard parts.count == 2,
              let r = Int(parts[0]), r >= 0,
              let c = Int(parts[1]), c >= 0,
              "\(r),\(c)" == key
        else { return nil }
        return CellCoord(row: r, col: c)
    }
}

public struct CellRange: Equatable, Hashable, Sendable {
    public var start: CellCoord
    public var end: CellCoord

    public init(start: CellCoord, end: CellCoord) {
        self.start = start
        self.end = end
    }

    public init(single coord: CellCoord) {
        self.start = coord
        self.end = coord
    }

    public var minRow: Int { min(start.row, end.row) }
    public var maxRow: Int { max(start.row, end.row) }
    public var minCol: Int { min(start.col, end.col) }
    public var maxCol: Int { max(start.col, end.col) }

    public var rowCount: Int { maxRow - minRow + 1 }
    public var colCount: Int { maxCol - minCol + 1 }
    public var isSingleCell: Bool { minRow == maxRow && minCol == maxCol }

    public var topLeft: CellCoord { CellCoord(row: minRow, col: minCol) }
    public var bottomRight: CellCoord { CellCoord(row: maxRow, col: maxCol) }

    public func contains(_ coord: CellCoord) -> Bool {
        coord.row >= minRow && coord.row <= maxRow && coord.col >= minCol && coord.col <= maxCol
    }

    /// All coordinates in row-major order.
    public var coordinates: [CellCoord] {
        var result: [CellCoord] = []
        result.reserveCapacity(rowCount * colCount)
        for r in minRow...maxRow {
            for c in minCol...maxCol {
                result.append(CellCoord(row: r, col: c))
            }
        }
        return result
    }
}

// MARK: - Scouting & Decision

public struct Debater: Equatable, Hashable, Codable, Sendable {
    public var first: String
    public var last: String

    public init(first: String = "", last: String = "") {
        self.first = first
        self.last = last
    }
}

public struct TeamDebaters: Equatable, Hashable, Codable, Sendable {
    public var first: Debater
    public var second: Debater

    public init(first: Debater = Debater(), second: Debater = Debater()) {
        self.first = first
        self.second = second
    }
}

public struct Decision: Equatable, Hashable, Codable, Sendable {
    public var vote: Side?
    public var rfd: String?
    public var peerNotes: [String: String]?

    public init(vote: Side? = nil, rfd: String? = nil, peerNotes: [String: String]? = nil) {
        self.vote = vote
        self.rfd = rfd
        self.peerNotes = peerNotes
    }

    public var isEmpty: Bool {
        let hasRfd = !(rfd?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ?? true)
        let hasPeer = peerNotes?.values.contains(where: { !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }) ?? false
        return vote == nil && !hasRfd && !hasPeer
    }
}

public struct Scouting: Equatable, Hashable, Codable, Sendable {
    public var affSchool: String?
    public var negSchool: String?
    public var aff: TeamDebaters
    public var neg: TeamDebaters
    public var tournament: String?
    public var round: String?
    public var flight: String?
    public var date: String?
    public var judge: String?
    public var decision: Decision?

    public init(
        affSchool: String? = nil,
        negSchool: String? = nil,
        aff: TeamDebaters = TeamDebaters(),
        neg: TeamDebaters = TeamDebaters(),
        tournament: String? = nil,
        round: String? = nil,
        flight: String? = nil,
        date: String? = nil,
        judge: String? = nil,
        decision: Decision? = nil
    ) {
        self.affSchool = affSchool
        self.negSchool = negSchool
        self.aff = aff
        self.neg = neg
        self.tournament = tournament
        self.round = round
        self.flight = flight
        self.date = date
        self.judge = judge
        self.decision = decision
    }

    /// Derives team code per EBB_SPEC §1.2:
    /// - Blank school -> ""
    /// - Two debaters with last names -> "<School> <alphabetized last-name initials>"
    /// - One debater -> "<School> <first initial><last initial>"
    /// - School only -> "<School>"
    public func teamCode(for side: Side) -> String {
        let schoolRaw = (side == .aff ? affSchool : negSchool) ?? ""
        let school = schoolRaw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !school.isEmpty else { return "" }

        let team = side == .aff ? aff : neg
        let d1First = team.first.first.trimmingCharacters(in: .whitespacesAndNewlines)
        let d1Last = team.first.last.trimmingCharacters(in: .whitespacesAndNewlines)
        let d2First = team.second.first.trimmingCharacters(in: .whitespacesAndNewlines)
        let d2Last = team.second.last.trimmingCharacters(in: .whitespacesAndNewlines)

        if !d1Last.isEmpty && !d2Last.isEmpty {
            let initials = [d1Last.prefix(1).uppercased(), d2Last.prefix(1).uppercased()].sorted().joined()
            return "\(school) \(initials)"
        }
        if !d1First.isEmpty || !d1Last.isEmpty {
            let initials = "\(d1First.prefix(1).uppercased())\(d1Last.prefix(1).uppercased())"
            return initials.isEmpty ? school : "\(school) \(initials)"
        }
        if !d2First.isEmpty || !d2Last.isEmpty {
            let initials = "\(d2First.prefix(1).uppercased())\(d2Last.prefix(1).uppercased())"
            return initials.isEmpty ? school : "\(school) \(initials)"
        }
        return school
    }
}

// MARK: - Cell Metadata & Provenance

public struct CellSource: Equatable, Hashable, Codable, Sendable {
    public var app: String
    public var token: String
    public var key: String?
    public var title: String?

    public init(app: String, token: String, key: String? = nil, title: String? = nil) {
        self.app = app
        self.token = token
        self.key = key
        self.title = title
    }
}

public struct CellAnswerRef: Equatable, Hashable, Codable, Sendable {
    public var sheetId: String
    public var row: Int
    public var col: Int

    public init(sheetId: String, row: Int, col: Int) {
        self.sheetId = sheetId
        self.row = row
        self.col = col
    }
}

public struct CellMeta: Equatable, Hashable, Codable, Sendable {
    public var bold: Bool?
    public var highlight: Bool?
    public var card: Bool?
    public var group: Bool?
    public var kicked: Bool?
    public var extended: Bool?
    public var source: CellSource?
    public var answers: CellAnswerRef?

    public init(
        bold: Bool? = nil,
        highlight: Bool? = nil,
        card: Bool? = nil,
        group: Bool? = nil,
        kicked: Bool? = nil,
        extended: Bool? = nil,
        source: CellSource? = nil,
        answers: CellAnswerRef? = nil
    ) {
        self.bold = bold
        self.highlight = highlight
        self.card = card
        self.group = group
        self.kicked = kicked
        self.extended = extended
        self.source = source
        self.answers = answers
    }

    public var isEmpty: Bool {
        bold != true && highlight != true && card != true && group != true &&
        kicked != true && extended != true && source == nil && answers == nil
    }

    /// Returns a normalized copy where `false` flags are stripped to `nil` so `.ebb` JSON stays compact.
    public var compacted: CellMeta? {
        let m = CellMeta(
            bold: bold == true ? true : nil,
            highlight: highlight == true ? true : nil,
            card: card == true ? true : nil,
            group: group == true ? true : nil,
            kicked: kicked == true ? true : nil,
            extended: extended == true ? true : nil,
            source: source,
            answers: answers
        )
        return m.isEmpty ? nil : m
    }
}

// MARK: - Sheet & Round

public enum SheetKind: String, Codable, Hashable, Sendable {
    case flow
    case cx
}

public struct FlowSheet: Identifiable, Equatable, Hashable, Codable, Sendable {
    public var id: String
    public var title: String
    public var group: Side
    public var order: Double
    public var kind: SheetKind?
    public var startSpeechId: String?
    public var data: [[String?]]
    public var meta: [String: CellMeta]

    public init(
        id: String = FlowIds.uid(prefix: "sheet"),
        title: String,
        group: Side,
        order: Double,
        kind: SheetKind? = .flow,
        startSpeechId: String? = nil,
        data: [[String?]] = [],
        meta: [String: CellMeta] = [:]
    ) {
        self.id = id
        self.title = title
        self.group = group
        self.order = order
        self.kind = kind
        self.startSpeechId = startSpeechId
        self.data = data
        self.meta = meta
    }

    public var effectiveKind: SheetKind { kind ?? .flow }
    public var isCrossEx: Bool { effectiveKind == .cx }

    public var rowCount: Int {
        var maxRow = data.count
        for key in meta.keys {
            if let coord = CellCoord.parseMetaKey(key), coord.row + 1 > maxRow {
                maxRow = coord.row + 1
            }
        }
        return maxRow
    }

    public var maxColumnCount: Int {
        var maxCol = data.reduce(0) { max($0, $1.count) }
        for key in meta.keys {
            if let coord = CellCoord.parseMetaKey(key), coord.col + 1 > maxCol {
                maxCol = coord.col + 1
            }
        }
        return maxCol
    }

    public func text(at row: Int, col: Int) -> String {
        guard row >= 0, col >= 0, row < data.count, col < data[row].count else { return "" }
        return data[row][col] ?? ""
    }

    public func cellMeta(at row: Int, col: Int) -> CellMeta {
        meta["\(row),\(col)"] ?? CellMeta()
    }

    public mutating func ensureSize(rows: Int, cols: Int) {
        while data.count < rows {
            data.append(Array(repeating: nil, count: cols))
        }
        for r in 0..<data.count where data[r].count < cols {
            data[r].append(contentsOf: Array(repeating: nil, count: cols - data[r].count))
        }
    }

    public mutating func setText(_ value: String?, at row: Int, col: Int) {
        guard row >= 0, col >= 0 else { return }
        let normalized: String? = (value?.isEmpty == true) ? nil : value
        if normalized == nil && (row >= data.count || col >= data[row].count) {
            return
        }
        ensureSize(rows: row + 1, cols: col + 1)
        data[row][col] = normalized
    }

    public mutating func setMeta(_ newMeta: CellMeta?, at row: Int, col: Int) {
        let key = "\(row),\(col)"
        if let compacted = newMeta?.compacted {
            meta[key] = compacted
        } else {
            meta.removeValue(forKey: key)
        }
    }
}

public struct FlowRound: Identifiable, Equatable, Hashable, Codable, Sendable {
    public var id: String
    public var createdAt: Int64
    public var updatedAt: Int64
    public var event: EventId?
    public var firstSide: Side?
    public var scouting: Scouting
    public var sheets: [FlowSheet]

    public init(
        id: String = FlowIds.uid(prefix: "round"),
        createdAt: Int64 = FlowIds.nowMs(),
        updatedAt: Int64 = FlowIds.nowMs(),
        event: EventId? = .policy,
        firstSide: Side? = .aff,
        scouting: Scouting = Scouting(),
        sheets: [FlowSheet] = []
    ) {
        self.id = id
        self.createdAt = createdAt
        self.updatedAt = updatedAt
        self.event = event
        self.firstSide = firstSide
        self.scouting = scouting
        self.sheets = sheets
    }

    public var effectiveEvent: EventId { event ?? .policy }
    public var eventDef: EventDef { DebateEvents.event(for: event) }
    public var effectiveFirstSide: Side {
        eventDef.variableOrder ? (firstSide ?? .aff) : .aff
    }

    /// Creates a new round with defaults (`"1."` on `firstSide`). Pass `includeCrossEx: true` only for legacy `.ebb` v3 CX compatibility tests.
    public static func makeNew(event: EventId = .policy, firstSide: Side = .aff, includeCrossEx: Bool = false) -> FlowRound {
        let def = DebateEvents.event(for: event)
        let effectiveFirst = def.variableOrder ? firstSide : .aff
        let now = FlowIds.nowMs()
        var sheets: [FlowSheet] = []
        if includeCrossEx, let cx = def.crossEx {
            sheets.append(FlowSheet(title: cx.title, group: .aff, order: -1, kind: .cx))
        }
        sheets.append(FlowSheet(title: "1.", group: effectiveFirst, order: 0, kind: .flow))
        return FlowRound(
            id: FlowIds.uid(prefix: "round"),
            createdAt: now,
            updatedAt: now,
            event: event,
            firstSide: effectiveFirst,
            scouting: Scouting(),
            sheets: sheets
        )
    }

    /// Display title per EBB_SPEC §1.2: `<AffCode> vs <NegCode>` (falling back to side labels) or filename stem if neither team entered.
    public func displayTitle(filenameStem: String? = nil) -> String {
        let affCode = scouting.teamCode(for: .aff)
        let negCode = scouting.teamCode(for: .neg)
        if affCode.isEmpty && negCode.isEmpty {
            if let stem = filenameStem, !stem.isEmpty { return stem }
            return "\(eventDef.affLabel.label) vs \(eventDef.negLabel.label)"
        }
        let affDisplay = affCode.isEmpty ? eventDef.affLabel.label : affCode
        let negDisplay = negCode.isEmpty ? eventDef.negLabel.label : negCode
        return "\(affDisplay) vs \(negDisplay)"
    }

    /// Deterministic ordering: CX sheets first (`order = -1`), then sorted by `(order, id)`.
    public var orderedSheets: [FlowSheet] {
        sheets.sorted { lhs, rhs in
            if lhs.isCrossEx != rhs.isCrossEx { return lhs.isCrossEx }
            if lhs.order != rhs.order { return lhs.order < rhs.order }
            return lhs.id < rhs.id
        }
    }

    public var flowSheets: [FlowSheet] {
        orderedSheets.filter { !$0.isCrossEx }
    }

    public var crossExSheet: FlowSheet? {
        orderedSheets.first(where: { $0.isCrossEx })
    }

    /// Normalizes a decoded round with defaults without mutating unknown valid data.
    public func normalized() -> FlowRound {
        var copy = self
        if copy.event == nil { copy.event = .policy }
        if copy.firstSide == nil { copy.firstSide = .aff }
        copy.sheets = copy.sheets.map { sheet in
            var s = sheet
            if s.kind == nil { s.kind = .flow }
            return s
        }
        return copy
    }

    /// Swaps speaking order mid-round for variable-order events (Public Forum).
    public mutating func swapSpeakingOrder() -> Bool {
        guard eventDef.variableOrder else { return false }
        firstSide = effectiveFirstSide.opposite
        updatedAt = FlowIds.nowMs()
        return true
    }
}

// MARK: - Speech Timing & Word Count (§5)

public struct SpeechEstimate: Equatable, Hashable, Sendable {
    public let label: String
    public let wordCount: Int
    public let seconds: Int
    public let isSelectionOverride: Bool

    public var formattedDuration: String {
        let mins = seconds / 60
        let secs = seconds % 60
        return String(format: "%d:%02d", mins, secs)
    }
}

public enum SpeechTimeEstimator {
    public static func countWords(in text: String) -> Int {
        text.split { $0.isWhitespace || $0.isNewline }.count
    }

    public static func durationSeconds(wordCount: Int, speakingWpm: Int) -> Int {
        guard wordCount > 0 else { return 0 }
        let wpm = max(1, speakingWpm)
        return Int(ceil(Double(wordCount) / Double(wpm) * 60.0))
    }

    /// Computes speech timing per EBB_SPEC §5:
    /// - Multi-cell selection: word count & duration of selected cells only.
    /// - Single cell / cursor in a flow speech column: sums words across all non-CX flow sheets for that speech.
    public static func estimate(
        round: FlowRound,
        activeSheetId: String,
        selection: CellRange?,
        speakingWpm: Int,
        alignSpeeches: Bool = false
    ) -> SpeechEstimate? {
        guard let sheet = round.sheets.first(where: { $0.id == activeSheetId }),
              let selection
        else { return nil }

        let cols = DebateEvents.deriveColumns(
            eventId: round.event,
            firstSide: round.firstSide,
            sheet: sheet,
            alignSpeeches: alignSpeeches
        )

        if !selection.isSingleCell {
            var words = 0
            for coord in selection.coordinates {
                guard coord.col >= 0, coord.col < cols.count, let dataCol = cols[coord.col].dataIndex else { continue }
                words += countWords(in: sheet.text(at: coord.row, col: dataCol))
            }
            return SpeechEstimate(
                label: "Selection",
                wordCount: words,
                seconds: durationSeconds(wordCount: words, speakingWpm: speakingWpm),
                isSelectionOverride: true
            )
        }

        guard !sheet.isCrossEx,
              selection.start.col >= 0, selection.start.col < cols.count,
              let speech = cols[selection.start.col].speech
        else { return nil }

        var totalWords = 0
        for flowSheet in round.flowSheets {
            let sCols = DebateEvents.deriveColumns(
                eventId: round.event,
                firstSide: round.firstSide,
                sheet: flowSheet,
                alignSpeeches: false
            )
            guard let col = sCols.first(where: { $0.speech?.id == speech.id }),
                  let dataCol = col.dataIndex
            else { continue }
            for row in flowSheet.data where dataCol < row.count {
                if let text = row[dataCol], !text.isEmpty {
                    totalWords += countWords(in: text)
                }
            }
        }
        return SpeechEstimate(
            label: speech.short,
            wordCount: totalWords,
            seconds: durationSeconds(wordCount: totalWords, speakingWpm: speakingWpm),
            isSelectionOverride: false
        )
    }
}

// MARK: - Sheet Ordering & Management (§3)

public enum SheetManager {
    public static func addSheets(
        to round: inout FlowRound,
        side: Side,
        count: Int = 1,
        baseTitle: String? = nil
    ) -> [FlowSheet] {
        guard count > 0 else { return [] }
        let existingFlow = round.flowSheets
        let nextOrder = (existingFlow.map(\.order).max() ?? -1) + 1
        var created: [FlowSheet] = []
        let sideCount = existingFlow.filter { $0.group == side }.count

        for i in 0..<count {
            let title: String
            if let baseTitle, !baseTitle.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                title = count == 1 ? baseTitle : "\(baseTitle) \(i + 1)"
            } else {
                title = "\(sideCount + i + 1)."
            }
            let sheet = FlowSheet(title: title, group: side, order: nextOrder + Double(i), kind: .flow)
            round.sheets.append(sheet)
            created.append(sheet)
        }
        round.updatedAt = FlowIds.nowMs()
        return created
    }

    public static func renameSheet(in round: inout FlowRound, id: String, newTitle: String) -> Bool {
        let trimmed = newTitle.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty,
              let idx = round.sheets.firstIndex(where: { $0.id == id })
        else { return false }
        round.sheets[idx].title = trimmed
        round.updatedAt = FlowIds.nowMs()
        return true
    }

    public static func deleteSheet(in round: inout FlowRound, id: String) -> FlowSheet? {
        guard let idx = round.sheets.firstIndex(where: { $0.id == id && !$0.isCrossEx }) else { return nil }
        let removed = round.sheets.remove(at: idx)
        round.updatedAt = FlowIds.nowMs()
        return removed
    }

    public static func restoreSheet(in round: inout FlowRound, sheet: FlowSheet) {
        guard !round.sheets.contains(where: { $0.id == sheet.id }) else { return }
        round.sheets.append(sheet)
        round.updatedAt = FlowIds.nowMs()
    }

    /// Reorders a contiguous block of selected flow sheet IDs to target index in the remaining flow sheets list.
    @discardableResult
    public static func moveBlock(in round: inout FlowRound, selectedIds: Set<String>, toIndex targetIndex: Int) -> Bool {
        let ordered = round.flowSheets
        let block = ordered.filter { selectedIds.contains($0.id) }
        guard !block.isEmpty else { return false }
        let rest = ordered.filter { !selectedIds.contains($0.id) }
        let clamped = max(0, min(rest.count, targetIndex))
        var reordered: [FlowSheet] = []
        reordered.reserveCapacity(ordered.count)
        reordered.append(contentsOf: rest.prefix(clamped))
        reordered.append(contentsOf: block)
        reordered.append(contentsOf: rest.dropFirst(clamped))

        let orderById = Dictionary(uniqueKeysWithValues: reordered.enumerated().map { ($0.element.id, Double($0.offset)) })
        for i in round.sheets.indices where !round.sheets[i].isCrossEx {
            if let newOrder = orderById[round.sheets[i].id] {
                round.sheets[i].order = newOrder
            }
        }
        round.updatedAt = FlowIds.nowMs()
        return true
    }

    /// Moves selected flow sheet block up (`delta = -1`) or down (`delta = +1`) as a contiguous unit.
    @discardableResult
    public static func stepBlock(in round: inout FlowRound, selectedIds: Set<String>, delta: Int) -> Bool {
        let ordered = round.flowSheets
        let indices = ordered.enumerated().compactMap { selectedIds.contains($0.element.id) ? $0.offset : nil }
        guard let firstIdx = indices.first, let lastIdx = indices.last else { return false }
        let blockCount = indices.count
        let restCount = ordered.count - blockCount
        let target: Int
        if delta < 0 {
            guard firstIdx > 0 else { return false }
            target = firstIdx - 1
        } else {
            guard lastIdx < ordered.count - 1 else { return false }
            let precedingRest = firstIdx
            target = min(restCount, precedingRest + 1)
        }
        return moveBlock(in: &round, selectedIds: selectedIds, toIndex: target)
    }
}

// MARK: - ID & Time Utilities

public enum FlowIds {
    private static let alphabet = Array("0123456789abcdefghijklmnopqrstuvwxyz")

    public static func uid(prefix: String) -> String {
        var rng = SystemRandomNumberGenerator()
        let suffix = (0..<12).map { _ in alphabet[Int.random(in: 0..<alphabet.count, using: &rng)] }
        return "\(prefix)_\(String(suffix))"
    }

    public static func nowMs() -> Int64 {
        Int64(Date().timeIntervalSince1970 * 1000.0)
    }
}
