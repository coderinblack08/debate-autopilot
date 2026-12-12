import Foundation

// MARK: - Search Result Types

public struct CellSearchHit: Equatable, Hashable, Sendable {
    public let sheetId: String
    public let sheetTitle: String
    public let row: Int
    public let col: Int
    public let speechShort: String
    public let side: Side?
    public let text: String
    public let isCard: Bool

    public init(
        sheetId: String,
        sheetTitle: String,
        row: Int,
        col: Int,
        speechShort: String,
        side: Side?,
        text: String,
        isCard: Bool
    ) {
        self.sheetId = sheetId
        self.sheetTitle = sheetTitle
        self.row = row
        self.col = col
        self.speechShort = speechShort
        self.side = side
        self.text = text
        self.isCard = isCard
    }
}

public struct PaletteItem: Identifiable, Equatable, Hashable, Sendable {
    public enum Kind: Equatable, Hashable, Sendable {
        case command(CommandId)
        case speechJump(SpeechDef)
    }

    public let id: String
    public let kind: Kind
    public let label: String
    public let keywords: [String]
    public let chord: KeyChord?
    public let shortcutDisplay: String?

    public init(
        id: String,
        kind: Kind,
        label: String,
        keywords: [String],
        chord: KeyChord? = nil,
        shortcutDisplay: String? = nil
    ) {
        self.id = id
        self.kind = kind
        self.label = label
        self.keywords = keywords
        self.chord = chord
        self.shortcutDisplay = shortcutDisplay
    }
}

public struct RFDCellSuggestion: Equatable, Hashable, Sendable {
    public let sheetId: String
    public let sheetTitle: String
    public let row: Int
    public let col: Int
    public let speechShort: String
    public let side: Side?
    public let sideLabel: String?
    public let text: String
    public let isCard: Bool
    public let score: Int

    public init(
        sheetId: String,
        sheetTitle: String,
        row: Int,
        col: Int,
        speechShort: String,
        side: Side?,
        sideLabel: String?,
        text: String,
        isCard: Bool,
        score: Int
    ) {
        self.sheetId = sheetId
        self.sheetTitle = sheetTitle
        self.row = row
        self.col = col
        self.speechShort = speechShort
        self.side = side
        self.sideLabel = sideLabel
        self.text = text
        self.isCard = isCard
        self.score = score
    }
}

// MARK: - Search Engine (§4 & §6)

public enum SearchEngine {
    /// Searches all non-empty cells across all sheets (including CX) (§4).
    /// - Order-independent multi-token AND matching across cell text (primary rank)
    ///   and sheet title + column name/short/aliases (secondary rank).
    /// - Ties preserve deterministic sheet order (`round.orderedSheets`) then row-major order.
    public static func searchCells(round: FlowRound, query: String) -> [CellSearchHit] {
        let tokens = tokenize(query)
        guard !tokens.isEmpty else { return [] }

        struct RankedHit {
            let hit: CellSearchHit
            let rank: Int
            let orderIndex: Int
        }

        let eventDef = round.eventDef
        var results: [RankedHit] = []
        var orderIndex = 0

        for sheet in round.orderedSheets {
            let cols = DebateEvents.deriveColumns(
                eventId: round.event,
                firstSide: round.firstSide,
                sheet: sheet,
                alignSpeeches: false
            )
            let sheetTitleLower = sheet.title.lowercased()

            for r in 0..<sheet.data.count {
                let rowCells = sheet.data[r]
                for c in 0..<rowCells.count {
                    guard let rawText = rowCells[c],
                          !rawText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                    else { continue }

                    let colInfo = columnContext(col: c, cols: cols, eventDef: eventDef)
                    let cellTextLower = rawText.lowercased()
                    let contextLower = "\(sheetTitleLower) \(colInfo.searchContextLower)"

                    var allMatched = true
                    var allInText = true
                    var anyInText = false

                    for token in tokens {
                        let inText = cellTextLower.contains(token)
                        if inText {
                            anyInText = true
                        } else if contextLower.contains(token) {
                            allInText = false
                        } else {
                            allMatched = false
                            break
                        }
                    }

                    guard allMatched else { continue }

                    // Rank 0: all tokens in cell text (primary)
                    // Rank 1: mix of cell text + sheet/column context (secondary, e.g. "2ac warming")
                    // Rank 2: all tokens only in sheet/column context (secondary fallback, e.g. "2ac")
                    let rank: Int
                    if allInText {
                        rank = 0
                    } else if anyInText {
                        rank = 1
                    } else {
                        rank = 2
                    }

                    let isCard = sheet.cellMeta(at: r, col: c).card == true
                    let hit = CellSearchHit(
                        sheetId: sheet.id,
                        sheetTitle: sheet.title,
                        row: r,
                        col: c,
                        speechShort: colInfo.speechShort,
                        side: colInfo.side,
                        text: rawText,
                        isCard: isCard
                    )
                    results.append(RankedHit(hit: hit, rank: rank, orderIndex: orderIndex))
                    orderIndex += 1
                }
            }
        }

        results.sort { lhs, rhs in
            if lhs.rank != rhs.rank { return lhs.rank < rhs.rank }
            return lhs.orderIndex < rhs.orderIndex
        }
        return results.map(\.hit)
    }

    /// Searches available application commands (label > keywords) plus dynamic speech-jump entries (§4).
    public static func searchPalette(
        query: String,
        round: FlowRound?,
        cardmirrorEnabled: Bool = false,
        collabEnabled: Bool = false,
        isViewer: Bool = false,
        effectiveKeymap: [CommandId: KeyChord] = Keymap.defaultBindings
    ) -> [PaletteItem] {
        let stripped = query.trimmingCharacters(in: .whitespacesAndNewlines)
        let effectiveQuery = stripped.hasPrefix(">")
            ? String(stripped.dropFirst()).trimmingCharacters(in: .whitespacesAndNewlines)
            : stripped
        let tokens = tokenize(effectiveQuery)
        let queryLower = effectiveQuery.lowercased()

        let commands = CommandRegistry.availableCommands(
            for: round,
            cardmirrorEnabled: cardmirrorEnabled,
            collabEnabled: collabEnabled,
            isViewer: isViewer
        )

        var candidates: [PaletteItem] = commands.map { def in
            let chord = effectiveKeymap[def.id]
            return PaletteItem(
                id: def.id.rawValue,
                kind: .command(def.id),
                label: def.displayLabel(for: round?.eventDef),
                keywords: def.keywords,
                chord: chord,
                shortcutDisplay: chord?.macDisplayString
            )
        }

        if let round {
            let speechItems = CommandRegistry.speechJumpItems(for: round).map { item in
                PaletteItem(
                    id: item.id,
                    kind: .speechJump(item.speech),
                    label: item.label,
                    keywords: item.keywords,
                    chord: nil,
                    shortcutDisplay: nil
                )
            }
            candidates.append(contentsOf: speechItems)
        }

        guard !tokens.isEmpty else { return candidates }

        struct RankedItem {
            let item: PaletteItem
            let rank: Int
            let orderIndex: Int
        }

        var ranked: [RankedItem] = []
        for (idx, item) in candidates.enumerated() {
            let labelLower = item.label.lowercased()
            let keywordsLower = item.keywords.joined(separator: " ").lowercased()

            var allMatched = true
            var allInLabel = true
            for token in tokens {
                if labelLower.contains(token) {
                    continue
                } else if keywordsLower.contains(token) {
                    allInLabel = false
                } else {
                    allMatched = false
                    break
                }
            }
            guard allMatched else { continue }

            // Label matches always outrank keyword-only matches (prefix > all-in-label > keywords).
            let rank: Int
            if labelLower.hasPrefix(queryLower) {
                rank = 0
            } else if allInLabel {
                rank = 1
            } else {
                rank = 2
            }
            ranked.append(RankedItem(item: item, rank: rank, orderIndex: idx))
        }

        ranked.sort { lhs, rhs in
            if lhs.rank != rhs.rank { return lhs.rank < rhs.rank }
            return lhs.orderIndex < rhs.orderIndex
        }
        return ranked.map(\.item)
    }

    /// Fuzzy and token-based autocomplete over all filled cells across `round`, tagged by side,
    /// for RFD `> ` blockquote completion (§6).
    public static func autocompleteRFDCells(round: FlowRound, query: String) -> [RFDCellSuggestion] {
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        let queryLower = trimmed.lowercased()
        let tokens = tokenize(trimmed)
        let eventDef = round.eventDef

        struct RankedSuggestion {
            let suggestion: RFDCellSuggestion
            let orderIndex: Int
        }

        var results: [RankedSuggestion] = []
        var orderIndex = 0

        for sheet in round.orderedSheets {
            let cols = DebateEvents.deriveColumns(
                eventId: round.event,
                firstSide: round.firstSide,
                sheet: sheet,
                alignSpeeches: false
            )
            let sheetTitleLower = sheet.title.lowercased()

            for r in 0..<sheet.data.count {
                let rowCells = sheet.data[r]
                for c in 0..<rowCells.count {
                    guard let rawText = rowCells[c],
                          !rawText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                    else { continue }

                    let colInfo = columnContext(col: c, cols: cols, eventDef: eventDef)
                    let effectiveSide = colInfo.side ?? (sheet.isCrossEx ? nil : sheet.group)
                    let sideLabel = effectiveSide.map { eventDef.label(for: $0).label }
                    let isCard = sheet.cellMeta(at: r, col: c).card == true

                    let score: Int
                    if tokens.isEmpty {
                        score = 1
                    } else {
                        let textLower = rawText.lowercased()
                        let contextLower = "\(sheetTitleLower) \(colInfo.searchContextLower) \(sideLabel?.lowercased() ?? "")"
                        score = rfdMatchScore(
                            queryLower: queryLower,
                            tokens: tokens,
                            textLower: textLower,
                            contextLower: contextLower
                        )
                    }

                    guard score > 0 else { continue }

                    let suggestion = RFDCellSuggestion(
                        sheetId: sheet.id,
                        sheetTitle: sheet.title,
                        row: r,
                        col: c,
                        speechShort: colInfo.speechShort,
                        side: effectiveSide,
                        sideLabel: sideLabel,
                        text: rawText,
                        isCard: isCard,
                        score: score
                    )
                    results.append(RankedSuggestion(suggestion: suggestion, orderIndex: orderIndex))
                    orderIndex += 1
                }
            }
        }

        results.sort { lhs, rhs in
            if lhs.suggestion.score != rhs.suggestion.score {
                return lhs.suggestion.score > rhs.suggestion.score
            }
            return lhs.orderIndex < rhs.orderIndex
        }
        return results.map(\.suggestion)
    }

    /// Formats a flow cell for Markdown blockquote insertion in the RFD editor (§6),
    /// prefixing every line of a multi-line cell with `prefix` (default `"> "`).
    public static func formatBlockquoteInsertion(
        cellText: String,
        prefix: String = "> ",
        includePrefixOnFirstLine: Bool = true
    ) -> String {
        let normalized = cellText
            .replacingOccurrences(of: "\r\n", with: "\n")
            .replacingOccurrences(of: "\r", with: "\n")
        let lines = normalized.components(separatedBy: "\n")
        return lines.enumerated().map { idx, line in
            if idx == 0 && !includePrefixOnFirstLine {
                return line
            }
            return prefix + line
        }.joined(separator: "\n")
    }

    // MARK: Private Helpers

    private static func tokenize(_ query: String) -> [String] {
        query
            .lowercased()
            .split { $0.isWhitespace || $0.isNewline }
            .map(String.init)
    }

    private struct ColumnContext {
        let speechShort: String
        let side: Side?
        let searchContextLower: String
    }

    private static func columnContext(col: Int, cols: [DerivedColumn], eventDef: EventDef) -> ColumnContext {
        guard col >= 0, col < cols.count else {
            let label = "Extra \(max(1, col - cols.count + 1))"
            return ColumnContext(speechShort: label, side: nil, searchContextLower: label.lowercased())
        }
        let colDef = cols[col]
        switch colDef.kind {
        case .speech(let speech):
            let sideLabel = eventDef.label(for: speech.side).label
            let terms = "\(speech.searchTerms) \(sideLabel)".lowercased()
            return ColumnContext(speechShort: speech.short, side: speech.side, searchContextLower: terms)

        case .cx(_, let periodLabel, _, let side):
            let sideLabel = eventDef.label(for: side).label
            let short = "\(periodLabel) \(colDef.header)"
            let terms = "\(periodLabel) \(colDef.header) \(sideLabel) cx".lowercased()
            return ColumnContext(speechShort: short, side: side, searchContextLower: terms)

        case .overflow:
            return ColumnContext(speechShort: colDef.header, side: nil, searchContextLower: colDef.header.lowercased())

        case .spacer:
            return ColumnContext(speechShort: "", side: nil, searchContextLower: "")
        }
    }

    private static func rfdMatchScore(
        queryLower: String,
        tokens: [String],
        textLower: String,
        contextLower: String
    ) -> Int {
        if textLower.hasPrefix(queryLower) {
            return 1000
        }
        if textLower.contains(queryLower) {
            return 850
        }

        // Token-based AND match across text + context.
        var allTokensMatched = true
        var textTokenHits = 0
        for token in tokens {
            if textLower.contains(token) {
                textTokenHits += 1
            } else if !contextLower.contains(token) {
                allTokensMatched = false
                break
            }
        }
        if allTokensMatched {
            if textTokenHits == tokens.count {
                return 700
            } else if textTokenHits > 0 {
                return 500 + textTokenHits * 20
            } else {
                return 350
            }
        }

        // Fuzzy subsequence match against cell text (ignoring query whitespace).
        let compactQuery = queryLower.filter { !$0.isWhitespace && !$0.isNewline }
        guard !compactQuery.isEmpty else { return 0 }
        return fuzzySubsequenceScore(pattern: compactQuery, in: textLower)
    }

    private static func fuzzySubsequenceScore(pattern: String, in text: String) -> Int {
        var pIdx = pattern.startIndex
        var score = 0
        var consecutive = 0
        var prevWasBoundary = true

        for ch in text {
            if pIdx < pattern.endIndex && ch == pattern[pIdx] {
                score += 10
                if prevWasBoundary { score += 12 }
                if consecutive > 0 { score += consecutive * 6 }
                consecutive += 1
                pIdx = pattern.index(after: pIdx)
            } else {
                consecutive = 0
            }
            prevWasBoundary = ch.isWhitespace || ch.isPunctuation || ch.isNewline
            if pIdx == pattern.endIndex {
                return min(340, 100 + score)
            }
        }
        return 0
    }
}
