import Foundation

// MARK: - Decision View Model & Builder (§6)

/// A single cell rendered inside a compacted Decision View panel.
public struct DecisionCell: Equatable, Hashable, Sendable {
    public let text: String
    public let meta: CellMeta
    public let originalRow: Int
    public let originalCol: Int

    public init(text: String, meta: CellMeta, originalRow: Int, originalCol: Int) {
        self.text = text
        self.meta = meta
        self.originalRow = originalRow
        self.originalCol = originalCol
    }
}

/// One horizontally aligned row inside a compacted Decision View panel.
public struct DecisionRow: Equatable, Hashable, Sendable {
    public let originalRow: Int
    public let cells: [DecisionCell]

    public init(originalRow: Int, cells: [DecisionCell]) {
        self.originalRow = originalRow
        self.cells = cells
    }
}

/// A single sheet panel in the read-only Decision View workspace (`EBB_SPEC.md` §6).
public struct DecisionPanel: Identifiable, Equatable, Sendable {
    public var id: String { sheetId }

    public let sheetId: String
    public let title: String
    public let group: Side
    public let isCrossEx: Bool
    public let columns: [DerivedColumn]
    public let rows: [DecisionRow]
    public let hasContent: Bool
    public let isAutoVisible: Bool
    public let isVisible: Bool

    public init(
        sheetId: String,
        title: String,
        group: Side,
        isCrossEx: Bool,
        columns: [DerivedColumn],
        rows: [DecisionRow],
        hasContent: Bool,
        isAutoVisible: Bool,
        isVisible: Bool
    ) {
        self.sheetId = sheetId
        self.title = title
        self.group = group
        self.isCrossEx = isCrossEx
        self.columns = columns
        self.rows = rows
        self.hasContent = hasContent
        self.isAutoVisible = isAutoVisible
        self.isVisible = isVisible
    }
}

/// Complete read-only Decision View projection (`EBB_SPEC.md` §6).
public struct DecisionViewModel: Equatable, Sendable {
    public let roundId: String
    public let event: EventId
    public let decisionSpeeches: Int
    public let totalSpeeches: Int
    public let panels: [DecisionPanel]
    public let decision: Decision?

    public var visiblePanels: [DecisionPanel] {
        panels.filter(\.isVisible)
    }

    public init(
        roundId: String,
        event: EventId,
        decisionSpeeches: Int,
        totalSpeeches: Int,
        panels: [DecisionPanel],
        decision: Decision?
    ) {
        self.roundId = roundId
        self.event = event
        self.decisionSpeeches = decisionSpeeches
        self.totalSpeeches = totalSpeeches
        self.panels = panels
        self.decision = decision
    }
}

/// Builds compacted Decision View panels from a `FlowRound` (`EBB_SPEC.md` §6).
public enum DecisionBuilder {
    /// Builds the Decision View model:
    /// - CX sheet compacts to only periods with non-empty text (or all periods if none have text yet),
    ///   stripping blank rows while preserving horizontal alignment.
    /// - Each flow sheet slices the last `N` speeches (`decisionSpeeches`, clamped to `1...totalSpeeches`),
    ///   stripping rows blank across all displayed columns while preserving alignment.
    /// - Panels with text in the displayed range auto-show; empty panels auto-hide unless overridden.
    public static func build(
        round: FlowRound,
        decisionSpeeches: Int = 2,
        visibilityOverrides: [String: Bool] = [:]
    ) -> DecisionViewModel {
        let normalized = round.normalized()
        let speechOrder = normalized.eventDef.speechOrder(firstSide: normalized.effectiveFirstSide)
        let totalSpeeches = max(1, speechOrder.count)
        let clampedN = max(1, min(totalSpeeches, decisionSpeeches))
        let targetSpeechIds = Set(speechOrder.suffix(clampedN).map(\.id))

        var panels: [DecisionPanel] = []
        panels.reserveCapacity(normalized.orderedSheets.count)

        for sheet in normalized.orderedSheets {
            let panel: DecisionPanel
            if sheet.isCrossEx {
                panel = buildCrossExPanel(
                    round: normalized,
                    sheet: sheet,
                    visibilityOverride: visibilityOverrides[sheet.id]
                )
            } else {
                panel = buildFlowPanel(
                    round: normalized,
                    sheet: sheet,
                    targetSpeechIds: targetSpeechIds,
                    visibilityOverride: visibilityOverrides[sheet.id]
                )
            }
            panels.append(panel)
        }

        return DecisionViewModel(
            roundId: normalized.id,
            event: normalized.effectiveEvent,
            decisionSpeeches: clampedN,
            totalSpeeches: totalSpeeches,
            panels: panels,
            decision: normalized.scouting.decision
        )
    }

    private static func buildCrossExPanel(
        round: FlowRound,
        sheet: FlowSheet,
        visibilityOverride: Bool?
    ) -> DecisionPanel {
        let allCols = DebateEvents.deriveColumns(
            eventId: round.event,
            firstSide: round.firstSide,
            sheet: sheet,
            alignSpeeches: false
        )

        // Partition CX columns by period index, keeping any overflow columns separate.
        var periodOrder: [Int] = []
        var colsByPeriod: [Int: [DerivedColumn]] = [:]
        var overflowCols: [DerivedColumn] = []

        for col in allCols {
            if case .cx(let periodIndex, _, _, _) = col.kind {
                if colsByPeriod[periodIndex] == nil {
                    periodOrder.append(periodIndex)
                }
                colsByPeriod[periodIndex, default: []].append(col)
            } else if case .overflow = col.kind {
                overflowCols.append(col)
            }
        }

        let nonEmptyPeriods = periodOrder.filter { pIdx in
            let pCols = colsByPeriod[pIdx] ?? []
            return hasNonEmptyText(in: sheet, columns: pCols)
        }
        let nonEmptyOverflows = overflowCols.filter { hasNonEmptyText(in: sheet, columns: [$0]) }

        let displayedPeriods = nonEmptyPeriods.isEmpty ? periodOrder : nonEmptyPeriods
        var selectedCols: [DerivedColumn] = []
        for pIdx in displayedPeriods {
            if let pCols = colsByPeriod[pIdx] {
                selectedCols.append(contentsOf: pCols)
            }
        }
        selectedCols.append(contentsOf: nonEmptyOverflows)

        let reindexedCols = reindexVisualColumns(selectedCols)
        let rows = compactRows(in: sheet, columns: reindexedCols)
        let hasContent = !rows.isEmpty
        let isAutoVisible = hasContent
        let isVisible = visibilityOverride ?? isAutoVisible

        return DecisionPanel(
            sheetId: sheet.id,
            title: sheet.title,
            group: sheet.group,
            isCrossEx: true,
            columns: reindexedCols,
            rows: rows,
            hasContent: hasContent,
            isAutoVisible: isAutoVisible,
            isVisible: isVisible
        )
    }

    private static func buildFlowPanel(
        round: FlowRound,
        sheet: FlowSheet,
        targetSpeechIds: Set<String>,
        visibilityOverride: Bool?
    ) -> DecisionPanel {
        let allCols = DebateEvents.deriveColumns(
            eventId: round.event,
            firstSide: round.firstSide,
            sheet: sheet,
            alignSpeeches: false
        )

        let sliced = allCols.filter { col in
            guard let speech = col.speech else { return false }
            return targetSpeechIds.contains(speech.id)
        }
        let reindexedCols = reindexVisualColumns(sliced)
        let rows = compactRows(in: sheet, columns: reindexedCols)
        let hasContent = !rows.isEmpty
        let isAutoVisible = hasContent
        let isVisible = visibilityOverride ?? isAutoVisible

        return DecisionPanel(
            sheetId: sheet.id,
            title: sheet.title,
            group: sheet.group,
            isCrossEx: false,
            columns: reindexedCols,
            rows: rows,
            hasContent: hasContent,
            isAutoVisible: isAutoVisible,
            isVisible: isVisible
        )
    }

    private static func hasNonEmptyText(in sheet: FlowSheet, columns: [DerivedColumn]) -> Bool {
        let totalRows = sheet.data.count
        guard totalRows > 0 else { return false }
        for r in 0..<totalRows {
            for col in columns {
                guard let dataCol = col.dataIndex else { continue }
                let text = sheet.text(at: r, col: dataCol)
                if !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                    return true
                }
            }
        }
        return false
    }

    private static func compactRows(in sheet: FlowSheet, columns: [DerivedColumn]) -> [DecisionRow] {
        let totalRows = sheet.data.count
        guard totalRows > 0, !columns.isEmpty else { return [] }

        var result: [DecisionRow] = []
        for r in 0..<totalRows {
            var rowHasText = false
            var cells: [DecisionCell] = []
            cells.reserveCapacity(columns.count)

            for col in columns {
                guard let dataCol = col.dataIndex else { continue }
                let text = sheet.text(at: r, col: dataCol)
                let meta = sheet.cellMeta(at: r, col: dataCol)
                if !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                    rowHasText = true
                }
                cells.append(DecisionCell(text: text, meta: meta, originalRow: r, originalCol: dataCol))
            }

            if rowHasText {
                result.append(DecisionRow(originalRow: r, cells: cells))
            }
        }
        return result
    }

    private static func reindexVisualColumns(_ columns: [DerivedColumn]) -> [DerivedColumn] {
        columns.enumerated().map { idx, col in
            DerivedColumn(
                visualIndex: idx,
                dataIndex: col.dataIndex,
                header: col.header,
                fullTitle: col.fullTitle,
                side: col.side,
                kind: col.kind
            )
        }
    }
}

// MARK: - Print Document Builder (§7)

/// Single static cell inside a `PrintSheet`, preserving text and all cell decorations.
public struct PrintCell: Equatable, Hashable, Sendable {
    public let text: String
    public let meta: CellMeta
    public let row: Int
    public let col: Int

    public init(text: String, meta: CellMeta, row: Int, col: Int) {
        self.text = text
        self.meta = meta
        self.row = row
        self.col = col
    }
}

/// One row inside a non-virtualized `PrintSheet`.
public struct PrintRow: Equatable, Hashable, Sendable {
    public let rowIndex: Int
    public let cells: [PrintCell]

    public init(rowIndex: Int, cells: [PrintCell]) {
        self.rowIndex = rowIndex
        self.cells = cells
    }
}

/// Non-virtualized static table for a sheet with trailing empty rows trimmed and overflow columns preserved.
public struct PrintSheet: Identifiable, Equatable, Sendable {
    public var id: String { sheetId }

    public let sheetId: String
    public let title: String
    public let group: Side
    public let isCrossEx: Bool
    public let columns: [DerivedColumn]
    public let rows: [PrintRow]

    public init(
        sheetId: String,
        title: String,
        group: Side,
        isCrossEx: Bool,
        columns: [DerivedColumn],
        rows: [PrintRow]
    ) {
        self.sheetId = sheetId
        self.title = title
        self.group = group
        self.isCrossEx = isCrossEx
        self.columns = columns
        self.rows = rows
    }
}

/// Authored peer note section rendered beneath the owner's RFD in Print output.
public struct PrintPeerNote: Equatable, Hashable, Sendable {
    public let peerId: String
    public let authorLabel: String
    public let body: String

    public init(peerId: String, authorLabel: String, body: String) {
        self.peerId = peerId
        self.authorLabel = authorLabel
        self.body = body
    }
}

/// Non-virtualized print document containing trimmed sheets, RFD, and peer notes (`EBB_SPEC.md` §7).
public struct PrintDocument: Equatable, Sendable {
    public let roundId: String
    public let title: String
    public let event: EventId
    public let scouting: Scouting
    public let sheets: [PrintSheet]
    public let voteLabel: String?
    public let rfd: String?
    public let peerNotes: [PrintPeerNote]

    public init(
        roundId: String,
        title: String,
        event: EventId,
        scouting: Scouting,
        sheets: [PrintSheet],
        voteLabel: String?,
        rfd: String?,
        peerNotes: [PrintPeerNote]
    ) {
        self.roundId = roundId
        self.title = title
        self.event = event
        self.scouting = scouting
        self.sheets = sheets
        self.voteLabel = voteLabel
        self.rfd = rfd
        self.peerNotes = peerNotes
    }
}

/// Builds a non-virtualized static print document per `EBB_SPEC.md` §7.
public enum PrintDocumentBuilder {
    public static func build(
        round: FlowRound,
        filenameStem: String? = nil,
        peerDisplayNames: [String: String] = [:]
    ) -> PrintDocument {
        let normalized = round.normalized()
        let def = normalized.eventDef

        let sheets: [PrintSheet] = normalized.orderedSheets.map { sheet in
            let columns = DebateEvents.deriveColumns(
                eventId: normalized.event,
                firstSide: normalized.firstSide,
                sheet: sheet,
                alignSpeeches: false
            )
            let rows = buildTrimmedRows(in: sheet, columns: columns)
            return PrintSheet(
                sheetId: sheet.id,
                title: sheet.title,
                group: sheet.group,
                isCrossEx: sheet.isCrossEx,
                columns: columns,
                rows: rows
            )
        }

        let voteLabel = normalized.scouting.decision?.vote.map { def.label(for: $0).label }
        let rawRfd = normalized.scouting.decision?.rfd
        let rfd: String? = {
            guard let text = rawRfd, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
            return text
        }()

        let peerNotes: [PrintPeerNote] = {
            guard let notes = normalized.scouting.decision?.peerNotes else { return [] }
            return notes.keys.sorted().compactMap { peerId in
                guard let body = notes[peerId], !body.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
                    return nil
                }
                let custom = peerDisplayNames[peerId]?.trimmingCharacters(in: .whitespacesAndNewlines)
                let label = (custom?.isEmpty == false) ? custom! : peerId
                return PrintPeerNote(peerId: peerId, authorLabel: label, body: body)
            }
        }()

        return PrintDocument(
            roundId: normalized.id,
            title: normalized.displayTitle(filenameStem: filenameStem),
            event: normalized.effectiveEvent,
            scouting: normalized.scouting,
            sheets: sheets,
            voteLabel: voteLabel,
            rfd: rfd,
            peerNotes: peerNotes
        )
    }

    private static func buildTrimmedRows(in sheet: FlowSheet, columns: [DerivedColumn]) -> [PrintRow] {
        let totalRows = sheet.rowCount
        guard totalRows > 0, !columns.isEmpty else { return [] }

        // Find last row containing any non-empty text or cell metadata (trim trailing empty rows only)
        var lastNonEmptyRow: Int?
        for r in stride(from: totalRows - 1, through: 0, by: -1) {
            let hasAny = columns.contains { col in
                guard let dataCol = col.dataIndex else { return false }
                return !sheet.text(at: r, col: dataCol).isEmpty || !sheet.cellMeta(at: r, col: dataCol).isEmpty
            }
            if hasAny {
                lastNonEmptyRow = r
                break
            }
        }

        guard let endRow = lastNonEmptyRow else { return [] }

        var rows: [PrintRow] = []
        rows.reserveCapacity(endRow + 1)
        for r in 0...endRow {
            let cells: [PrintCell] = columns.compactMap { col in
                guard let dataCol = col.dataIndex else { return nil }
                return PrintCell(
                    text: sheet.text(at: r, col: dataCol),
                    meta: sheet.cellMeta(at: r, col: dataCol),
                    row: r,
                    col: dataCol
                )
            }
            rows.append(PrintRow(rowIndex: r, cells: cells))
        }
        return rows
    }
}
