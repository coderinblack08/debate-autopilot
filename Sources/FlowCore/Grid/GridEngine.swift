import Foundation

// MARK: - Direction & Format Flags

public enum MoveDirection: Equatable, Hashable, Sendable {
    case up
    case down
    case left
    case right
}

public enum VerticalDirection: Equatable, Hashable, Sendable {
    case up
    case down
}

public enum CellFormatFlag: String, CaseIterable, Hashable, Sendable {
    case bold
    case highlight
    case card
    case group
    case kicked

    public func isSet(in meta: CellMeta) -> Bool {
        switch self {
        case .bold: return meta.bold == true
        case .highlight: return meta.highlight == true
        case .card: return meta.card == true
        case .group: return meta.group == true
        case .kicked: return meta.kicked == true
        }
    }

    public func set(_ enabled: Bool, in meta: inout CellMeta) {
        let value: Bool? = enabled ? true : nil
        switch self {
        case .bold: meta.bold = value
        case .highlight: meta.highlight = value
        case .card: meta.card = value
        case .group: meta.group = value
        case .kicked: meta.kicked = value
        }
    }
}

// MARK: - Snapshots & Atomic Undo/Redo (§2.2)

public struct SheetSnapshot: Equatable, Sendable {
    public var data: [[String?]]
    public var meta: [String: CellMeta]
    public var selection: CellRange?

    public init(data: [[String?]], meta: [String: CellMeta], selection: CellRange? = nil) {
        self.data = data
        self.meta = meta
        self.selection = selection
    }

    public init(sheet: FlowSheet, selection: CellRange? = nil) {
        self.data = sheet.data
        self.meta = sheet.meta
        self.selection = selection
    }
}

public struct GridUndoEntry: Equatable, Sendable {
    public var sheetId: String
    public var before: SheetSnapshot
    public var after: SheetSnapshot
    public var label: String?

    public init(
        sheetId: String,
        before: SheetSnapshot,
        after: SheetSnapshot,
        label: String? = nil
    ) {
        self.sheetId = sheetId
        self.before = before
        self.after = after
        self.label = label
    }

    public init(
        sheetId: String,
        beforeData: [[String?]],
        beforeMeta: [String: CellMeta],
        beforeSelection: CellRange?,
        afterData: [[String?]],
        afterMeta: [String: CellMeta],
        afterSelection: CellRange?,
        label: String? = nil
    ) {
        self.sheetId = sheetId
        self.before = SheetSnapshot(data: beforeData, meta: beforeMeta, selection: beforeSelection)
        self.after = SheetSnapshot(data: afterData, meta: afterMeta, selection: afterSelection)
        self.label = label
    }

    public var hasContentChange: Bool {
        before.data != after.data || before.meta != after.meta
    }
}

public struct UndoStack: Equatable, Sendable {
    public private(set) var undoStack: [GridUndoEntry]
    public private(set) var redoStack: [GridUndoEntry]
    public var maxEntries: Int

    public init(maxEntries: Int = 200) {
        self.undoStack = []
        self.redoStack = []
        self.maxEntries = max(1, maxEntries)
    }

    public var canUndo: Bool { !undoStack.isEmpty }
    public var canRedo: Bool { !redoStack.isEmpty }

    public mutating func push(_ entry: GridUndoEntry) {
        undoStack.append(entry)
        if undoStack.count > maxEntries {
            undoStack.removeFirst(undoStack.count - maxEntries)
        }
        redoStack.removeAll(keepingCapacity: true)
    }

    /// Pushes an entry only when cell `data` or `meta` actually changed.
    @discardableResult
    public mutating func record(
        sheetId: String,
        before: SheetSnapshot,
        after: SheetSnapshot,
        label: String? = nil
    ) -> Bool {
        let entry = GridUndoEntry(sheetId: sheetId, before: before, after: after, label: label)
        guard entry.hasContentChange else { return false }
        push(entry)
        return true
    }

    @discardableResult
    public mutating func undo(applyingTo sheet: inout FlowSheet) -> CellRange? {
        guard let last = undoStack.last, last.sheetId == sheet.id else { return nil }
        let entry = undoStack.removeLast()
        sheet.data = entry.before.data
        sheet.meta = entry.before.meta
        redoStack.append(entry)
        return entry.before.selection
    }

    @discardableResult
    public mutating func redo(applyingTo sheet: inout FlowSheet) -> CellRange? {
        guard let last = redoStack.last, last.sheetId == sheet.id else { return nil }
        let entry = redoStack.removeLast()
        sheet.data = entry.after.data
        sheet.meta = entry.after.meta
        undoStack.append(entry)
        return entry.after.selection
    }

    @discardableResult
    public mutating func undo(applyingTo round: inout FlowRound) -> (sheetId: String, selection: CellRange?)? {
        guard let last = undoStack.last,
              let idx = round.sheets.firstIndex(where: { $0.id == last.sheetId })
        else { return nil }
        let entry = undoStack.removeLast()
        round.sheets[idx].data = entry.before.data
        round.sheets[idx].meta = entry.before.meta
        round.updatedAt = FlowIds.nowMs()
        redoStack.append(entry)
        return (entry.sheetId, entry.before.selection)
    }

    @discardableResult
    public mutating func redo(applyingTo round: inout FlowRound) -> (sheetId: String, selection: CellRange?)? {
        guard let last = redoStack.last,
              let idx = round.sheets.firstIndex(where: { $0.id == last.sheetId })
        else { return nil }
        let entry = redoStack.removeLast()
        round.sheets[idx].data = entry.after.data
        round.sheets[idx].meta = entry.after.meta
        round.updatedAt = FlowIds.nowMs()
        undoStack.append(entry)
        return (entry.sheetId, entry.after.selection)
    }

    public mutating func clear() {
        undoStack.removeAll(keepingCapacity: false)
        redoStack.removeAll(keepingCapacity: false)
    }

    /// Rebase hook for collaborative CRDT integration: transforms or drops entries
    /// across both undo and redo stacks when concurrent remote edits arrive.
    public mutating func rebase(_ transform: (GridUndoEntry) -> GridUndoEntry?) {
        undoStack = undoStack.compactMap(transform)
        redoStack = redoStack.compactMap(transform)
    }
}

// MARK: - Metadata-Preserving Clipboard (§2.2)

public struct ClipboardCell: Equatable, Hashable, Codable, Sendable {
    public var text: String?
    public var meta: CellMeta?

    public init(text: String? = nil, meta: CellMeta? = nil) {
        self.text = (text?.isEmpty == true) ? nil : text
        self.meta = meta.flatMap(Self.clipboardPreservedMeta)
    }

    /// Preserves only visual/semantic formatting flags (`bold`, `highlight`, `card`, `group`, `kicked`).
    /// Strips `extended`, `source`, and `answers`.
    public static func clipboardPreservedMeta(from meta: CellMeta) -> CellMeta? {
        CellMeta(
            bold: meta.bold == true ? true : nil,
            highlight: meta.highlight == true ? true : nil,
            card: meta.card == true ? true : nil,
            group: meta.group == true ? true : nil,
            kicked: meta.kicked == true ? true : nil
        ).compacted
    }
}

public struct GridClipboardPayload: Equatable, Hashable, Codable, Sendable {
    public var rows: [[ClipboardCell]]
    public var isExternal: Bool

    public init(rows: [[ClipboardCell]], isExternal: Bool = false) {
        self.rows = rows
        self.isExternal = isExternal
    }

    public var rowCount: Int { rows.count }
    public var colCount: Int { rows.reduce(0) { max($0, $1.count) } }
    public var isEmpty: Bool { rows.isEmpty || colCount == 0 }

    /// Tab-separated plain text representation for external clipboard interop.
    public var plainText: String {
        rows.map { row in
            row.map { cell in
                let text = cell.text ?? ""
                if text.contains("\t") || text.contains("\n") || text.contains("\"") {
                    let escaped = text.replacingOccurrences(of: "\"", with: "\"\"")
                    return "\"\(escaped)\""
                }
                return text
            }.joined(separator: "\t")
        }.joined(separator: "\n")
    }

    /// Parses external plain text (TSV with optional RFC-4180 quoting) into an external payload with no metadata.
    public static func fromPlainText(_ raw: String) -> GridClipboardPayload {
        guard !raw.isEmpty else {
            return GridClipboardPayload(rows: [], isExternal: true)
        }
        let normalized = raw
            .replacingOccurrences(of: "\r\n", with: "\n")
            .replacingOccurrences(of: "\r", with: "\n")

        var rows: [[ClipboardCell]] = []
        var currentRow: [ClipboardCell] = []
        var currentField = ""
        var inQuotes = false
        var fieldStarted = false

        var idx = normalized.startIndex
        while idx < normalized.endIndex {
            let ch = normalized[idx]
            if inQuotes {
                if ch == "\"" {
                    let next = normalized.index(after: idx)
                    if next < normalized.endIndex && normalized[next] == "\"" {
                        currentField.append("\"")
                        idx = normalized.index(after: next)
                        continue
                    } else {
                        inQuotes = false
                    }
                } else {
                    currentField.append(ch)
                }
            } else {
                if ch == "\"" && !fieldStarted {
                    inQuotes = true
                    fieldStarted = true
                } else if ch == "\t" {
                    currentRow.append(ClipboardCell(text: currentField, meta: nil))
                    currentField = ""
                    fieldStarted = false
                } else if ch == "\n" {
                    currentRow.append(ClipboardCell(text: currentField, meta: nil))
                    rows.append(currentRow)
                    currentRow = []
                    currentField = ""
                    fieldStarted = false
                } else {
                    currentField.append(ch)
                    fieldStarted = true
                }
            }
            idx = normalized.index(after: idx)
        }

        currentRow.append(ClipboardCell(text: currentField, meta: nil))
        rows.append(currentRow)

        return GridClipboardPayload(rows: rows, isExternal: true)
    }
}

public struct GridClipboard: Equatable, Sendable {
    public private(set) var internalPayload: GridClipboardPayload?

    public init(internalPayload: GridClipboardPayload? = nil) {
        self.internalPayload = internalPayload
    }

    public mutating func storeInternal(_ payload: GridClipboardPayload) {
        var copy = payload
        copy.isExternal = false
        internalPayload = copy
    }

    public mutating func clear() {
        internalPayload = nil
    }

    /// Returns the internal metadata-preserving payload when the OS pasteboard plain text still matches
    /// what was copied internally; otherwise falls back to plain-text external paste.
    public func resolvePayload(externalPlainText: String?) -> GridClipboardPayload? {
        if let external = externalPlainText {
            if let internalPayload, internalPayload.plainText == external {
                return internalPayload
            }
            let parsed = GridClipboardPayload.fromPlainText(external)
            return parsed.isEmpty ? nil : parsed
        }
        return internalPayload
    }
}

// MARK: - Modal Block Move Session (§2.2)

public struct BlockMoveSession: Equatable, Sendable {
    public let sheetId: String
    public let initialRange: CellRange
    public private(set) var currentRange: CellRange
    public let entrySnapshot: SheetSnapshot
    public private(set) var isActive: Bool

    public var netDisplacement: Int {
        currentRange.minRow - initialRange.minRow
    }

    public init(sheet: FlowSheet, range: CellRange) {
        let normalized = CellRange(start: range.topLeft, end: range.bottomRight)
        self.sheetId = sheet.id
        self.initialRange = normalized
        self.currentRange = normalized
        self.entrySnapshot = SheetSnapshot(sheet: sheet, selection: normalized)
        self.isActive = true
    }

    /// Shifts the block vertically by `delta` rows, rotating displaced cells in the block's columns cleanly.
    /// Negative deltas clamp at row 0. Returns `true` if the block moved at least one row.
    @discardableResult
    public mutating func step(delta: Int, in sheet: inout FlowSheet) -> Bool {
        guard isActive, delta != 0 else { return false }
        let steps: Int
        if delta < 0 {
            steps = -min(-delta, currentRange.minRow)
        } else {
            steps = delta
        }
        guard steps != 0 else { return false }

        let dir = steps > 0 ? 1 : -1
        for _ in 0..<abs(steps) {
            rotateOneRow(direction: dir, in: &sheet)
        }
        return true
    }

    /// Jumps vertically to the next filled cell in any column covered by the block.
    /// Moving down stops at the nearest filled row below the block; moving up stops at the nearest
    /// filled row above the block (or row 0 if none above).
    @discardableResult
    public mutating func smartJump(direction: VerticalDirection, in sheet: inout FlowSheet) -> Bool {
        guard isActive else { return false }
        let minCol = currentRange.minCol
        let maxCol = currentRange.maxCol

        switch direction {
        case .down:
            let totalRows = sheet.rowCount
            guard currentRange.maxRow + 1 < totalRows else { return false }
            for r in (currentRange.maxRow + 1)..<totalRows {
                if hasNonEmptyCell(in: sheet, row: r, cols: minCol...maxCol) {
                    return step(delta: r - currentRange.maxRow, in: &sheet)
                }
            }
            return false

        case .up:
            guard currentRange.minRow > 0 else { return false }
            for r in stride(from: currentRange.minRow - 1, through: 0, by: -1) {
                if hasNonEmptyCell(in: sheet, row: r, cols: minCol...maxCol) {
                    return step(delta: r - currentRange.minRow, in: &sheet)
                }
            }
            return step(delta: -currentRange.minRow, in: &sheet)
        }
    }

    /// Commits the modal session, returning a single atomic `GridUndoEntry` if any net change occurred.
    public mutating func commit(from sheet: FlowSheet) -> GridUndoEntry? {
        guard isActive else { return nil }
        isActive = false
        let after = SheetSnapshot(sheet: sheet, selection: currentRange)
        let entry = GridUndoEntry(sheetId: sheetId, before: entrySnapshot, after: after, label: "Move cells")
        return entry.hasContentChange ? entry : nil
    }

    /// Cancels the modal session and reverts `sheet` to its exact entry state without producing an undo entry.
    @discardableResult
    public mutating func cancel(reverting sheet: inout FlowSheet) -> CellRange {
        isActive = false
        sheet.data = entrySnapshot.data
        sheet.meta = entrySnapshot.meta
        currentRange = initialRange
        return initialRange
    }

    private mutating func rotateOneRow(direction: Int, in sheet: inout FlowSheet) {
        let r0 = currentRange.minRow
        let r1 = currentRange.maxRow
        let c0 = currentRange.minCol
        let c1 = currentRange.maxCol

        if direction > 0 {
            let displacedRow = r1 + 1
            for c in c0...c1 {
                let displacedText = sheet.text(at: displacedRow, col: c)
                let displacedMeta = sheet.cellMeta(at: displacedRow, col: c)

                for r in stride(from: r1, through: r0, by: -1) {
                    let t = sheet.text(at: r, col: c)
                    let m = sheet.cellMeta(at: r, col: c)
                    sheet.setText(t.isEmpty ? nil : t, at: r + 1, col: c)
                    sheet.setMeta(m, at: r + 1, col: c)
                }

                sheet.setText(displacedText.isEmpty ? nil : displacedText, at: r0, col: c)
                sheet.setMeta(displacedMeta, at: r0, col: c)
            }
            currentRange = CellRange(
                start: CellCoord(row: r0 + 1, col: c0),
                end: CellCoord(row: r1 + 1, col: c1)
            )
        } else {
            guard r0 > 0 else { return }
            let displacedRow = r0 - 1
            for c in c0...c1 {
                let displacedText = sheet.text(at: displacedRow, col: c)
                let displacedMeta = sheet.cellMeta(at: displacedRow, col: c)

                for r in r0...r1 {
                    let t = sheet.text(at: r, col: c)
                    let m = sheet.cellMeta(at: r, col: c)
                    sheet.setText(t.isEmpty ? nil : t, at: r - 1, col: c)
                    sheet.setMeta(m, at: r - 1, col: c)
                }

                sheet.setText(displacedText.isEmpty ? nil : displacedText, at: r1, col: c)
                sheet.setMeta(displacedMeta, at: r1, col: c)
            }
            currentRange = CellRange(
                start: CellCoord(row: r0 - 1, col: c0),
                end: CellCoord(row: r1 - 1, col: c1)
            )
        }
    }

    private func hasNonEmptyCell(in sheet: FlowSheet, row: Int, cols: ClosedRange<Int>) -> Bool {
        for c in cols {
            if !sheet.text(at: row, col: c).isEmpty {
                return true
            }
        }
        return false
    }
}

// MARK: - Grid Engine Operations (§2.1 – §2.3)

public enum GridEngine {
    public static let defaultArgMarkerTemplate = "%Speech% #%Number% "

    // MARK: Navigation (§2.1)

    /// Moves one cell in `direction`, clamping within valid row bounds and editable (non-spacer) columns.
    public static func move(
        from coord: CellCoord,
        direction: MoveDirection,
        rowCount: Int,
        columns: [DerivedColumn]
    ) -> CellCoord {
        let editableVisualCols = columns.compactMap { $0.isEditable ? $0.visualIndex : nil }
        guard let firstEditable = editableVisualCols.first, let lastEditable = editableVisualCols.last else {
            return coord
        }
        let maxRow = max(0, rowCount - 1)
        let clampedRow = max(0, min(maxRow, coord.row))
        let clampedCol = max(firstEditable, min(lastEditable, coord.col))

        switch direction {
        case .up:
            return CellCoord(row: max(0, clampedRow - 1), col: clampedCol)
        case .down:
            return CellCoord(row: min(maxRow, clampedRow + 1), col: clampedCol)
        case .left:
            if let prev = editableVisualCols.last(where: { $0 < clampedCol }) {
                return CellCoord(row: clampedRow, col: prev)
            }
            return CellCoord(row: clampedRow, col: clampedCol)
        case .right:
            if let next = editableVisualCols.first(where: { $0 > clampedCol }) {
                return CellCoord(row: clampedRow, col: next)
            }
            return CellCoord(row: clampedRow, col: clampedCol)
        }
    }

    /// Direct directional move in data coordinates (`0..<rowCount`, `0..<colCount`).
    public static func move(
        from coord: CellCoord,
        direction: MoveDirection,
        rowCount: Int,
        colCount: Int
    ) -> CellCoord {
        let maxRow = max(0, rowCount - 1)
        let maxCol = max(0, colCount - 1)
        let r = max(0, min(maxRow, coord.row))
        let c = max(0, min(maxCol, coord.col))
        switch direction {
        case .up: return CellCoord(row: max(0, r - 1), col: c)
        case .down: return CellCoord(row: min(maxRow, r + 1), col: c)
        case .left: return CellCoord(row: r, col: max(0, c - 1))
        case .right: return CellCoord(row: r, col: min(maxCol, c + 1))
        }
    }

    /// Excel-style smart jump (`Mod+Arrows`) across contiguous filled/empty runs to data boundaries
    /// within editable columns (respecting leading spacers when `columns` are derived with `alignSpeeches`).
    public static func smartJump(
        sheet: FlowSheet,
        from coord: CellCoord,
        direction: MoveDirection,
        rowCount: Int? = nil,
        columns: [DerivedColumn]
    ) -> CellCoord {
        let editableCols = columns.filter(\.isEditable)
        guard !editableCols.isEmpty else { return coord }

        let maxRow = max(0, max(rowCount ?? sheet.rowCount, sheet.rowCount) - 1, coord.row)
        let curRow = max(0, min(maxRow, coord.row))

        let colIndexInEditable: Int
        if let exact = editableCols.firstIndex(where: { $0.visualIndex == coord.col }) {
            colIndexInEditable = exact
        } else if coord.col < editableCols[0].visualIndex {
            colIndexInEditable = 0
        } else {
            colIndexInEditable = editableCols.count - 1
        }
        let activeCol = editableCols[colIndexInEditable]
        guard let activeDataCol = activeCol.dataIndex else { return coord }

        func isFilled(row: Int, dataCol: Int) -> Bool {
            !sheet.text(at: row, col: dataCol).isEmpty
        }

        switch direction {
        case .up, .down:
            let step = direction == .down ? 1 : -1
            let bound = direction == .down ? maxRow : 0
            let nextRow = curRow + step
            if nextRow < 0 || nextRow > maxRow {
                return CellCoord(row: curRow, col: activeCol.visualIndex)
            }
            if isFilled(row: curRow, dataCol: activeDataCol) && isFilled(row: nextRow, dataCol: activeDataCol) {
                var r = nextRow
                while r + step >= 0 && r + step <= maxRow && isFilled(row: r + step, dataCol: activeDataCol) {
                    r += step
                }
                return CellCoord(row: r, col: activeCol.visualIndex)
            } else {
                var r = nextRow
                while r >= 0 && r <= maxRow {
                    if isFilled(row: r, dataCol: activeDataCol) {
                        return CellCoord(row: r, col: activeCol.visualIndex)
                    }
                    r += step
                }
                return CellCoord(row: bound, col: activeCol.visualIndex)
            }

        case .left, .right:
            let step = direction == .right ? 1 : -1
            let boundIdx = direction == .right ? editableCols.count - 1 : 0
            let nextIdx = colIndexInEditable + step
            if nextIdx < 0 || nextIdx >= editableCols.count {
                return CellCoord(row: curRow, col: activeCol.visualIndex)
            }
            let curFilled = isFilled(row: curRow, dataCol: activeDataCol)
            let nextFilled = editableCols[nextIdx].dataIndex.map { isFilled(row: curRow, dataCol: $0) } ?? false
            if curFilled && nextFilled {
                var i = nextIdx
                while i + step >= 0 && i + step < editableCols.count,
                      let d = editableCols[i + step].dataIndex,
                      isFilled(row: curRow, dataCol: d) {
                    i += step
                }
                return CellCoord(row: curRow, col: editableCols[i].visualIndex)
            } else {
                var i = nextIdx
                while i >= 0 && i < editableCols.count {
                    if let d = editableCols[i].dataIndex, isFilled(row: curRow, dataCol: d) {
                        return CellCoord(row: curRow, col: editableCols[i].visualIndex)
                    }
                    i += step
                }
                return CellCoord(row: curRow, col: editableCols[boundIdx].visualIndex)
            }
        }
    }

    /// Excel-style smart jump in direct data coordinates (`0..<colCount`).
    public static func smartJump(
        sheet: FlowSheet,
        from coord: CellCoord,
        direction: MoveDirection,
        rowCount: Int? = nil,
        colCount: Int
    ) -> CellCoord {
        let count = max(1, colCount)
        let cols = (0..<count).map { idx in
            DerivedColumn(
                visualIndex: idx,
                dataIndex: idx,
                header: "",
                fullTitle: "",
                side: nil,
                kind: .overflow(index: idx)
            )
        }
        return smartJump(sheet: sheet, from: coord, direction: direction, rowCount: rowCount, columns: cols)
    }

    /// Cross-Ex alternating Enter navigation (§2.1):
    /// - Forward (`reverse == false`): Left (Question) -> Right (Response) same row; Right -> Left one row down.
    /// - Reverse (`reverse == true`): Reverses path, clamping at row 0 left column of the period.
    /// - Overflow columns (`col >= cxColumnCount`): falls back to vertical movement.
    public static func cxEnterStep(
        from coord: CellCoord,
        reverse: Bool = false,
        cxColumnCount: Int,
        maxRow: Int? = nil
    ) -> CellCoord {
        let clampedRow = max(0, coord.row)
        func clampDown(_ r: Int) -> Int {
            if let maxRow { return min(max(0, maxRow), r) }
            return r
        }

        // Overflow columns fall back to vertical movement.
        if coord.col < 0 || coord.col >= cxColumnCount {
            let nextRow = reverse ? max(0, clampedRow - 1) : clampDown(clampedRow + 1)
            return CellCoord(row: nextRow, col: coord.col)
        }

        let isLeft = (coord.col % 2 == 0)
        if !reverse {
            if isLeft {
                let targetCol = coord.col + 1 < cxColumnCount ? coord.col + 1 : coord.col
                return CellCoord(row: clampedRow, col: targetCol)
            } else {
                return CellCoord(row: clampDown(clampedRow + 1), col: coord.col - 1)
            }
        } else {
            if isLeft {
                if clampedRow == 0 {
                    return CellCoord(row: 0, col: coord.col)
                }
                let targetCol = coord.col + 1 < cxColumnCount ? coord.col + 1 : coord.col
                return CellCoord(row: clampedRow - 1, col: targetCol)
            } else {
                return CellCoord(row: clampedRow, col: coord.col - 1)
            }
        }
    }

    public static func cxEnterStep(
        from coord: CellCoord,
        reverse: Bool = false,
        event: EventId?,
        maxRow: Int? = nil
    ) -> CellCoord {
        let periods = DebateEvents.event(for: event).crossEx?.periods.count ?? 0
        return cxEnterStep(from: coord, reverse: reverse, cxColumnCount: periods * 2, maxRow: maxRow)
    }

    // MARK: Cell, Column, and Row Mutations (§2.2)

    /// Sets cell text with optional append mode and Provenance & Extension Hygiene (§2.2):
    /// - Emptying a cell clears `extended` and `source`.
    /// - Editing a non-empty cell preserves `source` when `preserveSource == true`.
    public static func setCellText(
        sheet: inout FlowSheet,
        row: Int,
        col: Int,
        text: String,
        appendMode: Bool = false,
        preserveSource: Bool = true
    ) {
        guard row >= 0, col >= 0 else { return }
        let finalText: String
        if appendMode {
            let existing = sheet.text(at: row, col: col)
            finalText = existing.isEmpty ? text : (existing + text)
        } else {
            finalText = text
        }

        sheet.setText(finalText.isEmpty ? nil : finalText, at: row, col: col)

        var meta = sheet.cellMeta(at: row, col: col)
        if finalText.isEmpty {
            meta.extended = nil
            meta.source = nil
            sheet.setMeta(meta, at: row, col: col)
        } else if !preserveSource {
            meta.source = nil
            sheet.setMeta(meta, at: row, col: col)
        }
    }

    /// Clears all cells in `range`.
    /// - Regular delete (`isCut == false`): clears text, `extended`, and `source` (preserving visual decorations).
    /// - Cut (`isCut == true`): clears text, visual decorations, and provenance from vacated cells.
    public static func clearRange(
        sheet: inout FlowSheet,
        range: CellRange,
        isCut: Bool = false
    ) {
        for coord in range.coordinates {
            guard coord.row >= 0, coord.col >= 0 else { continue }
            sheet.setText(nil, at: coord.row, col: coord.col)
            if isCut {
                sheet.setMeta(nil, at: coord.row, col: coord.col)
            } else {
                var meta = sheet.cellMeta(at: coord.row, col: coord.col)
                meta.extended = nil
                meta.source = nil
                sheet.setMeta(meta, at: coord.row, col: coord.col)
            }
        }
    }

    /// Inserts a blank cell in a single column (`col`), shifting only that column's text and metadata down by 1 row.
    /// Adjacent columns are completely untouched. Appends a row automatically if needed.
    /// Returns the coordinate of the newly inserted cell.
    @discardableResult
    public static func insertCell(
        sheet: inout FlowSheet,
        row: Int,
        col: Int,
        below: Bool = false
    ) -> CellCoord {
        let targetRow = max(0, below ? row + 1 : row)
        guard col >= 0 else { return CellCoord(row: targetRow, col: 0) }
        shiftColumnDown(sheet: &sheet, col: col, fromRow: targetRow, by: 1)
        return CellCoord(row: targetRow, col: col)
    }

    /// Inserts an empty row across all columns and shifts metadata keys cleanly.
    /// Returns the index of the newly inserted row.
    @discardableResult
    public static func insertRow(
        sheet: inout FlowSheet,
        at row: Int,
        below: Bool = false
    ) -> Int {
        let insertIndex = max(0, below ? row + 1 : row)
        let colCount = sheet.maxColumnCount

        if insertIndex <= sheet.data.count {
            sheet.data.insert(Array(repeating: nil, count: colCount), at: insertIndex)
        } else {
            sheet.ensureSize(rows: insertIndex + 1, cols: colCount)
        }

        var updatedMeta: [String: CellMeta] = [:]
        updatedMeta.reserveCapacity(sheet.meta.count)
        for (key, value) in sheet.meta {
            if let coord = CellCoord.parseMetaKey(key) {
                if coord.row >= insertIndex {
                    updatedMeta[CellCoord(row: coord.row + 1, col: coord.col).metaKey] = value
                } else {
                    updatedMeta[key] = value
                }
            } else {
                updatedMeta[key] = value
            }
        }
        sheet.meta = updatedMeta
        return insertIndex
    }

    /// Deletes a row across all columns and shifts subsequent metadata keys up by 1.
    @discardableResult
    public static func deleteRow(
        sheet: inout FlowSheet,
        at row: Int
    ) -> Bool {
        guard row >= 0 else { return false }
        let hasRowInData = row < sheet.data.count
        let hasAffectedMeta = sheet.meta.keys.contains { key in
            guard let coord = CellCoord.parseMetaKey(key) else { return false }
            return coord.row >= row
        }
        guard hasRowInData || hasAffectedMeta else { return false }

        if hasRowInData {
            sheet.data.remove(at: row)
        }

        var updatedMeta: [String: CellMeta] = [:]
        updatedMeta.reserveCapacity(sheet.meta.count)
        for (key, value) in sheet.meta {
            if let coord = CellCoord.parseMetaKey(key) {
                if coord.row == row {
                    continue
                } else if coord.row > row {
                    updatedMeta[CellCoord(row: coord.row - 1, col: coord.col).metaKey] = value
                } else {
                    updatedMeta[key] = value
                }
            } else {
                updatedMeta[key] = value
            }
        }
        sheet.meta = updatedMeta
        return true
    }

    // MARK: Debate-Native Markings & Workflows (§2.3)

    /// Toggles a semantic format flag uniformly across `range`.
    /// Target on/off state is determined by the first (top-left) cell of the selection.
    @discardableResult
    public static func toggleFormat(
        sheet: inout FlowSheet,
        range: CellRange,
        flag: CellFormatFlag
    ) -> Bool {
        let first = range.topLeft
        let targetOn = !flag.isSet(in: sheet.cellMeta(at: first.row, col: first.col))
        for coord in range.coordinates {
            guard coord.row >= 0, coord.col >= 0 else { continue }
            var meta = sheet.cellMeta(at: coord.row, col: coord.col)
            flag.set(targetOn, in: &meta)
            sheet.setMeta(meta, at: coord.row, col: coord.col)
        }
        return targetOn
    }

    /// Extends a vertical run from a single non-CX speech column into the same starting row of the next
    /// same-side speech column (§2.3), shifting existing cells downward so nothing is overwritten.
    ///
    /// - Returns: The new selection range (in visual column coordinates matching `alignSpeeches`),
    ///   or `nil` if the preconditions are not met.
    @discardableResult
    public static func extendToNextSpeech(
        round: inout FlowRound,
        sheetId: String,
        selection: CellRange,
        alignSpeeches: Bool = false
    ) -> CellRange? {
        guard selection.minCol == selection.maxCol,
              selection.minRow >= 0,
              let sheetIdx = round.sheets.firstIndex(where: { $0.id == sheetId })
        else { return nil }

        var sheet = round.sheets[sheetIdx]
        guard !sheet.isCrossEx else { return nil }

        let cols = DebateEvents.deriveColumns(
            eventId: round.event,
            firstSide: round.firstSide,
            sheet: sheet,
            alignSpeeches: alignSpeeches
        )
        let visualCol = selection.minCol
        guard visualCol >= 0, visualCol < cols.count else { return nil }

        let sourceCol = cols[visualCol]
        guard let sourceSpeech = sourceCol.speech,
              let sourceDataCol = sourceCol.dataIndex
        else { return nil }

        guard let targetCol = cols[(visualCol + 1)...].first(where: { $0.speech?.side == sourceSpeech.side }),
              let targetDataCol = targetCol.dataIndex
        else { return nil }

        let minRow = selection.minRow
        let maxRow = selection.maxRow
        let runHeight = maxRow - minRow + 1

        var sourceCells: [(text: String, meta: CellMeta)] = []
        sourceCells.reserveCapacity(runHeight)
        var hasNonEmpty = false
        for r in minRow...maxRow {
            let text = sheet.text(at: r, col: sourceDataCol)
            if !text.isEmpty { hasNonEmpty = true }
            sourceCells.append((text: text, meta: sheet.cellMeta(at: r, col: sourceDataCol)))
        }
        guard hasNonEmpty else { return nil }

        // Shift target column downward so nothing is overwritten.
        shiftColumnDown(sheet: &sheet, col: targetDataCol, fromRow: minRow, by: runHeight)
        sheet.ensureSize(rows: maxRow + 1, cols: targetDataCol + 1)

        var markedExtended = false
        for (offset, item) in sourceCells.enumerated() {
            let dstRow = minRow + offset
            sheet.setText(item.text.isEmpty ? nil : item.text, at: dstRow, col: targetDataCol)

            var dstMeta = CellMeta(
                bold: item.meta.bold == true ? true : nil,
                highlight: item.meta.highlight == true ? true : nil,
                card: item.meta.card == true ? true : nil,
                group: item.meta.group == true ? true : nil,
                kicked: nil,
                extended: nil,
                source: item.meta.source,
                answers: nil
            )
            if !item.text.isEmpty && !markedExtended {
                dstMeta.extended = true
                markedExtended = true
            }
            sheet.setMeta(dstMeta, at: dstRow, col: targetDataCol)
        }

        round.sheets[sheetIdx] = sheet
        round.updatedAt = FlowIds.nowMs()

        return CellRange(
            start: CellCoord(row: minRow, col: targetCol.visualIndex),
            end: CellCoord(row: maxRow, col: targetCol.visualIndex)
        )
    }

    /// Inserts or renumbers an argument marker at `(row, col)` (§2.3).
    /// - Supports `%Speech%` and `%Number%` in `template` (default `"%Speech% #%Number% "`;
    ///   if `%Number%` is omitted, count is appended).
    /// - Scans upward in the same column for the nearest matching marker (loose whitespace matching)
    ///   and increments by 1 (defaults to 1 if none above).
    /// - Replaces an existing leading marker in place rather than stacking.
    /// - Returns `(newText, caretOffset)` with caret positioned immediately after the marker
    ///   (or preserving relative offset when `existingCaretOffset` is supplied).
    @discardableResult
    public static func numberArgument(
        sheet: inout FlowSheet,
        row: Int,
        col: Int,
        speechShort: String,
        template: String = defaultArgMarkerTemplate,
        existingCaretOffset: Int? = nil
    ) -> (newText: String, caretOffset: Int) {
        let effectiveTemplate = resolveArgMarkerTemplate(template)
        let regex = buildArgMarkerRegex(template: effectiveTemplate, speechShort: speechShort)

        var nextNumber = 1
        if row > 0 {
            for r in stride(from: row - 1, through: 0, by: -1) {
                let candidate = sheet.text(at: r, col: col)
                if let match = matchArgMarker(in: candidate, regex: regex) {
                    nextNumber = match.number + 1
                    break
                }
            }
        }

        let marker = effectiveTemplate
            .replacingOccurrences(of: "%Speech%", with: speechShort)
            .replacingOccurrences(of: "%Number%", with: String(nextNumber))

        let currentText = sheet.text(at: row, col: col)
        let newText: String
        let oldPrefixLen: Int

        if let existingMatch = matchArgMarker(in: currentText, regex: regex) {
            let remainder = String(currentText[existingMatch.range.upperBound...])
            oldPrefixLen = currentText[..<existingMatch.range.upperBound].count
            newText = marker + remainder
        } else {
            oldPrefixLen = 0
            newText = marker + currentText
        }

        setCellText(sheet: &sheet, row: row, col: col, text: newText, appendMode: false, preserveSource: true)

        let caretOffset: Int
        if let existingCaret = existingCaretOffset, existingCaret >= oldPrefixLen {
            caretOffset = min(newText.count, marker.count + (existingCaret - oldPrefixLen))
        } else {
            caretOffset = marker.count
        }
        return (newText, caretOffset)
    }

    // MARK: Copy / Cut / Paste (§2.2)

    public static func copy(sheet: FlowSheet, range: CellRange) -> GridClipboardPayload {
        var rows: [[ClipboardCell]] = []
        rows.reserveCapacity(range.rowCount)
        for r in range.minRow...range.maxRow {
            var rowCells: [ClipboardCell] = []
            rowCells.reserveCapacity(range.colCount)
            for c in range.minCol...range.maxCol {
                let text = sheet.text(at: r, col: c)
                let meta = sheet.cellMeta(at: r, col: c)
                rowCells.append(ClipboardCell(text: text.isEmpty ? nil : text, meta: meta))
            }
            rows.append(rowCells)
        }
        return GridClipboardPayload(rows: rows, isExternal: false)
    }

    public static func cut(sheet: inout FlowSheet, range: CellRange) -> GridClipboardPayload {
        let payload = copy(sheet: sheet, range: range)
        clearRange(sheet: &sheet, range: range, isCut: true)
        return payload
    }

    @discardableResult
    public static func paste(
        sheet: inout FlowSheet,
        at origin: CellCoord,
        payload: GridClipboardPayload,
        insertPaste: Bool = false
    ) -> CellRange? {
        guard !payload.isEmpty, origin.row >= 0, origin.col >= 0 else { return nil }
        let pRows = payload.rowCount
        let pCols = payload.colCount

        if insertPaste {
            for dc in 0..<pCols {
                shiftColumnDown(sheet: &sheet, col: origin.col + dc, fromRow: origin.row, by: pRows)
            }
        }

        sheet.ensureSize(rows: origin.row + pRows, cols: origin.col + pCols)

        for dr in 0..<pRows {
            let rowCells = payload.rows[dr]
            for dc in 0..<pCols {
                let targetRow = origin.row + dr
                let targetCol = origin.col + dc
                let cell = dc < rowCells.count ? rowCells[dc] : ClipboardCell()

                if payload.isExternal {
                    setCellText(
                        sheet: &sheet,
                        row: targetRow,
                        col: targetCol,
                        text: cell.text ?? "",
                        appendMode: false,
                        preserveSource: true
                    )
                } else {
                    sheet.setText(cell.text, at: targetRow, col: targetCol)
                    sheet.setMeta(cell.meta, at: targetRow, col: targetCol)
                }
            }
        }

        return CellRange(
            start: origin,
            end: CellCoord(row: origin.row + pRows - 1, col: origin.col + pCols - 1)
        )
    }

    // MARK: Private Helpers

    /// Shifts a single column's text and metadata from `fromRow` downward by `count` rows,
    /// leaving rows `fromRow..<(fromRow + count)` blank and all other columns untouched.
    private static func shiftColumnDown(sheet: inout FlowSheet, col: Int, fromRow: Int, by count: Int) {
        guard count > 0, fromRow >= 0, col >= 0 else { return }

        var lastUsedRow = -1
        for r in 0..<sheet.data.count {
            if col < sheet.data[r].count, let t = sheet.data[r][col], !t.isEmpty {
                lastUsedRow = max(lastUsedRow, r)
            }
        }
        for key in sheet.meta.keys {
            if let coord = CellCoord.parseMetaKey(key), coord.col == col {
                lastUsedRow = max(lastUsedRow, coord.row)
            }
        }

        let requiredRows = max(sheet.data.count, max(fromRow + count, lastUsedRow + count + 1))
        if lastUsedRow >= fromRow {
            sheet.ensureSize(rows: requiredRows, cols: col + 1)
            for r in stride(from: lastUsedRow, through: fromRow, by: -1) {
                let t = sheet.text(at: r, col: col)
                let m = sheet.cellMeta(at: r, col: col)
                sheet.setText(t.isEmpty ? nil : t, at: r + count, col: col)
                sheet.setMeta(m, at: r + count, col: col)
                sheet.setText(nil, at: r, col: col)
                sheet.setMeta(nil, at: r, col: col)
            }
        } else {
            sheet.ensureSize(rows: max(sheet.data.count, fromRow + count), cols: col + 1)
        }
    }

    private static func resolveArgMarkerTemplate(_ template: String) -> String {
        let base = template.isEmpty ? defaultArgMarkerTemplate : template
        return base.contains("%Number%") ? base : (base + "%Number%")
    }

    private static func buildArgMarkerRegex(template: String, speechShort: String) -> NSRegularExpression? {
        let withSpeech = template.replacingOccurrences(of: "%Speech%", with: speechShort)
        let placeholder = "%Number%"
        guard let numRange = withSpeech.range(of: placeholder) else { return nil }

        let before = String(withSpeech[..<numRange.lowerBound])
        let after = String(withSpeech[numRange.upperBound...])

        func loosePattern(_ literal: String) -> String {
            var pattern = ""
            var i = literal.startIndex
            while i < literal.endIndex {
                if literal[i].isWhitespace {
                    while i < literal.endIndex && literal[i].isWhitespace {
                        i = literal.index(after: i)
                    }
                    pattern += "\\s*"
                } else {
                    let start = i
                    while i < literal.endIndex && !literal[i].isWhitespace {
                        i = literal.index(after: i)
                    }
                    pattern += NSRegularExpression.escapedPattern(for: String(literal[start..<i]))
                }
            }
            return pattern
        }

        let beforePat = loosePattern(before)
        let afterPat = loosePattern(after)
        let fullPattern = "^\\s*" + beforePat + "\\s*(\\d+)\\s*" + afterPat
        return try? NSRegularExpression(pattern: fullPattern, options: [.caseInsensitive])
    }

    private static func matchArgMarker(
        in text: String,
        regex: NSRegularExpression?
    ) -> (number: Int, range: Range<String.Index>)? {
        guard let regex, !text.isEmpty else { return nil }
        let nsRange = NSRange(text.startIndex..<text.endIndex, in: text)
        guard let match = regex.firstMatch(in: text, options: [], range: nsRange),
              let fullRange = Range(match.range, in: text),
              let numRange = Range(match.range(at: 1), in: text),
              let num = Int(text[numRange])
        else { return nil }
        return (num, fullRange)
    }
}
