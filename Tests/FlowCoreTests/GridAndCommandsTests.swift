import XCTest
@testable import FlowCore

final class GridAndCommandsTests: XCTestCase {

    // MARK: - UndoStack & GridUndoEntry

    func testUndoRedoRestoresDataMetaSelectionAndSupportsRebase() {
        var sheet = FlowSheet(id: "s1", title: "Aff", group: .aff, order: 0, kind: .flow)
        var stack = UndoStack(maxEntries: 3)
        let sel0 = CellRange(single: CellCoord(row: 0, col: 0))
        let sel1 = CellRange(single: CellCoord(row: 1, col: 0))

        let snap0 = SheetSnapshot(sheet: sheet, selection: sel0)
        GridEngine.setCellText(sheet: &sheet, row: 0, col: 0, text: "Plan text")
        GridEngine.toggleFormat(sheet: &sheet, range: sel0, flag: .bold)
        let snap1 = SheetSnapshot(sheet: sheet, selection: sel0)
        XCTAssertTrue(stack.record(sheetId: sheet.id, before: snap0, after: snap1, label: "Edit 1"))
        // Recording identical snapshots is a no-op.
        XCTAssertFalse(stack.record(sheetId: sheet.id, before: snap1, after: snap1))

        GridEngine.setCellText(sheet: &sheet, row: 1, col: 0, text: "Advantage 1")
        let snap2 = SheetSnapshot(sheet: sheet, selection: sel1)
        XCTAssertTrue(stack.record(sheetId: sheet.id, before: snap1, after: snap2, label: "Edit 2"))

        XCTAssertTrue(stack.canUndo)
        XCTAssertFalse(stack.canRedo)

        let restoredSel1 = stack.undo(applyingTo: &sheet)
        XCTAssertEqual(restoredSel1, sel0)
        XCTAssertEqual(sheet.text(at: 0, col: 0), "Plan text")
        XCTAssertEqual(sheet.text(at: 1, col: 0), "")
        XCTAssertEqual(sheet.cellMeta(at: 0, col: 0).bold, true)
        XCTAssertTrue(stack.canRedo)

        let restoredSel0 = stack.undo(applyingTo: &sheet)
        XCTAssertEqual(restoredSel0, sel0)
        XCTAssertEqual(sheet.text(at: 0, col: 0), "")
        XCTAssertNil(sheet.cellMeta(at: 0, col: 0).bold)
        XCTAssertFalse(stack.canUndo)

        // Redo brings state back atomically.
        let redoneSel = stack.redo(applyingTo: &sheet)
        XCTAssertEqual(redoneSel, sel0)
        XCTAssertEqual(sheet.text(at: 0, col: 0), "Plan text")
        XCTAssertEqual(sheet.cellMeta(at: 0, col: 0).bold, true)

        // Rebase hook transforms and drops entries across both undo & redo stacks.
        stack.rebase { entry in
            if entry.label == "Edit 2" { return nil }
            var copy = entry
            copy.label = "Rebased"
            return copy
        }
        XCTAssertEqual(stack.undoStack.count, 1)
        XCTAssertEqual(stack.undoStack.first?.label, "Rebased")
        XCTAssertTrue(stack.redoStack.isEmpty)

        // Max entries eviction.
        for i in 0..<5 {
            let before = SheetSnapshot(sheet: sheet, selection: sel0)
            GridEngine.setCellText(sheet: &sheet, row: 0, col: 0, text: "v\(i)")
            let after = SheetSnapshot(sheet: sheet, selection: sel0)
            stack.record(sheetId: sheet.id, before: before, after: after)
        }
        XCTAssertEqual(stack.undoStack.count, 3)
    }

    func testUndoRedoOnRound() {
        var round = FlowRound.makeNew(event: .policy)
        let flowId = round.flowSheets[0].id
        let flowIdx = round.sheets.firstIndex(where: { $0.id == flowId })!
        var stack = UndoStack()

        let before = SheetSnapshot(sheet: round.sheets[flowIdx], selection: CellRange(single: CellCoord(row: 0, col: 0)))
        GridEngine.setCellText(sheet: &round.sheets[flowIdx], row: 0, col: 0, text: "1AC framing")
        let after = SheetSnapshot(sheet: round.sheets[flowIdx], selection: CellRange(single: CellCoord(row: 0, col: 0)))
        stack.record(sheetId: flowId, before: before, after: after)

        let undone = stack.undo(applyingTo: &round)
        XCTAssertEqual(undone?.sheetId, flowId)
        XCTAssertEqual(round.sheets[flowIdx].text(at: 0, col: 0), "")

        let redone = stack.redo(applyingTo: &round)
        XCTAssertEqual(redone?.sheetId, flowId)
        XCTAssertEqual(round.sheets[flowIdx].text(at: 0, col: 0), "1AC framing")
    }

    // MARK: - Navigation: Move, SmartJump, CX Enter

    func testDirectionalMoveAndSpacerSkipping() {
        var negSheet = FlowSheet(title: "DA", group: .neg, order: 0, kind: .flow)
        negSheet.ensureSize(rows: 5, cols: 6)
        let alignedCols = DebateEvents.deriveColumns(eventId: .policy, firstSide: .aff, sheet: negSheet, alignSpeeches: true)
        XCTAssertTrue(alignedCols[0].isSpacer)
        XCTAssertEqual(alignedCols[1].header, "1NC")

        // Moving left from 1NC (visual col 1) cannot enter spacer col 0.
        let clampedLeft = GridEngine.move(from: CellCoord(row: 2, col: 1), direction: .left, rowCount: 5, columns: alignedCols)
        XCTAssertEqual(clampedLeft, CellCoord(row: 2, col: 1))

        let right = GridEngine.move(from: CellCoord(row: 2, col: 1), direction: .right, rowCount: 5, columns: alignedCols)
        XCTAssertEqual(right, CellCoord(row: 2, col: 2))

        let up = GridEngine.move(from: CellCoord(row: 0, col: 1), direction: .up, rowCount: 5, columns: alignedCols)
        XCTAssertEqual(up, CellCoord(row: 0, col: 1))

        let down = GridEngine.move(from: CellCoord(row: 4, col: 1), direction: .down, rowCount: 5, columns: alignedCols)
        XCTAssertEqual(down, CellCoord(row: 4, col: 1))
    }

    func testExcelStyleSmartJump() {
        var sheet = FlowSheet(title: "Case", group: .aff, order: 0, kind: .flow)
        // Row 0: [A, B, C, "", "", D, E, ""]
        sheet.setText("A", at: 0, col: 0)
        sheet.setText("B", at: 0, col: 1)
        sheet.setText("C", at: 0, col: 2)
        sheet.setText("D", at: 0, col: 5)
        sheet.setText("E", at: 0, col: 6)

        // Vertical column 0: [A, A1, "", "", A4, ""]
        sheet.setText("A1", at: 1, col: 0)
        sheet.setText("A4", at: 4, col: 0)

        // Horizontal jumps
        XCTAssertEqual(GridEngine.smartJump(sheet: sheet, from: CellCoord(row: 0, col: 0), direction: .right, rowCount: 6, colCount: 8), CellCoord(row: 0, col: 2))
        XCTAssertEqual(GridEngine.smartJump(sheet: sheet, from: CellCoord(row: 0, col: 2), direction: .right, rowCount: 6, colCount: 8), CellCoord(row: 0, col: 5))
        XCTAssertEqual(GridEngine.smartJump(sheet: sheet, from: CellCoord(row: 0, col: 5), direction: .right, rowCount: 6, colCount: 8), CellCoord(row: 0, col: 6))
        XCTAssertEqual(GridEngine.smartJump(sheet: sheet, from: CellCoord(row: 0, col: 6), direction: .right, rowCount: 6, colCount: 8), CellCoord(row: 0, col: 7))
        XCTAssertEqual(GridEngine.smartJump(sheet: sheet, from: CellCoord(row: 0, col: 7), direction: .left, rowCount: 6, colCount: 8), CellCoord(row: 0, col: 6))
        XCTAssertEqual(GridEngine.smartJump(sheet: sheet, from: CellCoord(row: 0, col: 3), direction: .left, rowCount: 6, colCount: 8), CellCoord(row: 0, col: 2))
        XCTAssertEqual(GridEngine.smartJump(sheet: sheet, from: CellCoord(row: 0, col: 2), direction: .left, rowCount: 6, colCount: 8), CellCoord(row: 0, col: 0))

        // Vertical jumps
        XCTAssertEqual(GridEngine.smartJump(sheet: sheet, from: CellCoord(row: 0, col: 0), direction: .down, rowCount: 6, colCount: 8), CellCoord(row: 1, col: 0))
        XCTAssertEqual(GridEngine.smartJump(sheet: sheet, from: CellCoord(row: 1, col: 0), direction: .down, rowCount: 6, colCount: 8), CellCoord(row: 4, col: 0))
        XCTAssertEqual(GridEngine.smartJump(sheet: sheet, from: CellCoord(row: 4, col: 0), direction: .down, rowCount: 6, colCount: 8), CellCoord(row: 5, col: 0))
        XCTAssertEqual(GridEngine.smartJump(sheet: sheet, from: CellCoord(row: 5, col: 0), direction: .up, rowCount: 6, colCount: 8), CellCoord(row: 4, col: 0))
        XCTAssertEqual(GridEngine.smartJump(sheet: sheet, from: CellCoord(row: 4, col: 0), direction: .up, rowCount: 6, colCount: 8), CellCoord(row: 1, col: 0))
        XCTAssertEqual(GridEngine.smartJump(sheet: sheet, from: CellCoord(row: 1, col: 0), direction: .up, rowCount: 6, colCount: 8), CellCoord(row: 0, col: 0))
    }

    func testCrossExAlternatingEnterAndOverflowFallback() {
        // Policy CX has 4 periods -> 8 CX columns (0..7); col 8 is overflow.
        XCTAssertEqual(GridEngine.cxEnterStep(from: CellCoord(row: 0, col: 0), reverse: false, event: .policy), CellCoord(row: 0, col: 1))
        XCTAssertEqual(GridEngine.cxEnterStep(from: CellCoord(row: 0, col: 1), reverse: false, event: .policy), CellCoord(row: 1, col: 0))
        XCTAssertEqual(GridEngine.cxEnterStep(from: CellCoord(row: 1, col: 0), reverse: false, event: .policy), CellCoord(row: 1, col: 1))

        // Reverse path & clamping at row 0 left column
        XCTAssertEqual(GridEngine.cxEnterStep(from: CellCoord(row: 1, col: 1), reverse: true, event: .policy), CellCoord(row: 1, col: 0))
        XCTAssertEqual(GridEngine.cxEnterStep(from: CellCoord(row: 1, col: 0), reverse: true, event: .policy), CellCoord(row: 0, col: 1))
        XCTAssertEqual(GridEngine.cxEnterStep(from: CellCoord(row: 0, col: 1), reverse: true, event: .policy), CellCoord(row: 0, col: 0))
        XCTAssertEqual(GridEngine.cxEnterStep(from: CellCoord(row: 0, col: 0), reverse: true, event: .policy), CellCoord(row: 0, col: 0))

        // Second CX period (cols 2, 3) clamps at (0, 2)
        XCTAssertEqual(GridEngine.cxEnterStep(from: CellCoord(row: 0, col: 2), reverse: true, event: .policy), CellCoord(row: 0, col: 2))

        // Overflow col 8 falls back to vertical movement
        XCTAssertEqual(GridEngine.cxEnterStep(from: CellCoord(row: 0, col: 8), reverse: false, event: .policy), CellCoord(row: 1, col: 8))
        XCTAssertEqual(GridEngine.cxEnterStep(from: CellCoord(row: 1, col: 8), reverse: true, event: .policy), CellCoord(row: 0, col: 8))
        XCTAssertEqual(GridEngine.cxEnterStep(from: CellCoord(row: 0, col: 8), reverse: true, event: .policy), CellCoord(row: 0, col: 8))
    }

    // MARK: - Provenance Hygiene, Clear, Insert Cell, Row Ops, Format Toggle

    func testSetCellTextAppendModeAndProvenanceHygiene() {
        var sheet = FlowSheet(title: "Case", group: .aff, order: 0, kind: .flow)
        let source = CellSource(app: "word", token: "tok_123", key: "k1", title: "1AC.docx")
        sheet.setText("Warming", at: 0, col: 0)
        sheet.setMeta(CellMeta(bold: true, card: true, extended: true, source: source), at: 0, col: 0)

        // Editing without emptying preserves source & extended.
        GridEngine.setCellText(sheet: &sheet, row: 0, col: 0, text: " is real", appendMode: true, preserveSource: true)
        XCTAssertEqual(sheet.text(at: 0, col: 0), "Warming is real")
        XCTAssertEqual(sheet.cellMeta(at: 0, col: 0).source, source)
        XCTAssertEqual(sheet.cellMeta(at: 0, col: 0).extended, true)

        // Emptying clears extended and source, while retaining visual flags.
        GridEngine.setCellText(sheet: &sheet, row: 0, col: 0, text: "", appendMode: false, preserveSource: true)
        XCTAssertEqual(sheet.text(at: 0, col: 0), "")
        XCTAssertNil(sheet.cellMeta(at: 0, col: 0).source)
        XCTAssertNil(sheet.cellMeta(at: 0, col: 0).extended)
        XCTAssertEqual(sheet.cellMeta(at: 0, col: 0).bold, true)
        XCTAssertEqual(sheet.cellMeta(at: 0, col: 0).card, true)
    }

    func testClearRangeDeleteVsCut() {
        var sheet = FlowSheet(title: "Case", group: .aff, order: 0, kind: .flow)
        let src = CellSource(app: "word", token: "t1")
        sheet.setText("A", at: 0, col: 0)
        sheet.setMeta(CellMeta(bold: true, highlight: true, extended: true, source: src), at: 0, col: 0)
        sheet.setText("B", at: 1, col: 0)
        sheet.setMeta(CellMeta(kicked: true, source: src), at: 1, col: 0)

        // Regular clear clears extended + source, keeps visual decorations.
        GridEngine.clearRange(sheet: &sheet, range: CellRange(single: CellCoord(row: 0, col: 0)), isCut: false)
        XCTAssertEqual(sheet.text(at: 0, col: 0), "")
        XCTAssertNil(sheet.cellMeta(at: 0, col: 0).extended)
        XCTAssertNil(sheet.cellMeta(at: 0, col: 0).source)
        XCTAssertEqual(sheet.cellMeta(at: 0, col: 0).bold, true)
        XCTAssertEqual(sheet.cellMeta(at: 0, col: 0).highlight, true)

        // Cut clears everything including visual decorations.
        GridEngine.clearRange(sheet: &sheet, range: CellRange(single: CellCoord(row: 1, col: 0)), isCut: true)
        XCTAssertEqual(sheet.text(at: 1, col: 0), "")
        XCTAssertTrue(sheet.cellMeta(at: 1, col: 0).isEmpty)
    }

    func testInsertCellColumnOnlyAndRowOperations() {
        var sheet = FlowSheet(title: "Case", group: .aff, order: 0, kind: .flow)
        sheet.setText("A0", at: 0, col: 0)
        sheet.setText("A1", at: 1, col: 0)
        sheet.setMeta(CellMeta(bold: true), at: 1, col: 0)
        sheet.setText("B0", at: 0, col: 1)
        sheet.setText("B1", at: 1, col: 1)
        sheet.setMeta(CellMeta(card: true), at: 1, col: 1)

        // Insert cell at (1, 0): shifts col 0 down, col 1 untouched, appends row 2.
        let inserted = GridEngine.insertCell(sheet: &sheet, row: 1, col: 0, below: false)
        XCTAssertEqual(inserted, CellCoord(row: 1, col: 0))
        XCTAssertEqual(sheet.text(at: 0, col: 0), "A0")
        XCTAssertEqual(sheet.text(at: 1, col: 0), "")
        XCTAssertEqual(sheet.text(at: 2, col: 0), "A1")
        XCTAssertNil(sheet.cellMeta(at: 1, col: 0).bold)
        XCTAssertEqual(sheet.cellMeta(at: 2, col: 0).bold, true)
        // Adjacent column untouched
        XCTAssertEqual(sheet.text(at: 0, col: 1), "B0")
        XCTAssertEqual(sheet.text(at: 1, col: 1), "B1")
        XCTAssertEqual(sheet.cellMeta(at: 1, col: 1).card, true)

        // insertCell below
        let insertedBelow = GridEngine.insertCell(sheet: &sheet, row: 0, col: 0, below: true)
        XCTAssertEqual(insertedBelow, CellCoord(row: 1, col: 0))
        XCTAssertEqual(sheet.text(at: 3, col: 0), "A1")
        XCTAssertEqual(sheet.cellMeta(at: 3, col: 0).bold, true)

        // Insert row across all columns
        let rowIdx = GridEngine.insertRow(sheet: &sheet, at: 1, below: false)
        XCTAssertEqual(rowIdx, 1)
        XCTAssertEqual(sheet.text(at: 2, col: 1), "B1")
        XCTAssertEqual(sheet.cellMeta(at: 2, col: 1).card, true)
        XCTAssertEqual(sheet.text(at: 4, col: 0), "A1")
        XCTAssertEqual(sheet.cellMeta(at: 4, col: 0).bold, true)

        // Delete row shifts everything back up
        XCTAssertTrue(GridEngine.deleteRow(sheet: &sheet, at: 1))
        XCTAssertEqual(sheet.text(at: 1, col: 1), "B1")
        XCTAssertEqual(sheet.cellMeta(at: 1, col: 1).card, true)
        XCTAssertEqual(sheet.text(at: 3, col: 0), "A1")
        XCTAssertEqual(sheet.cellMeta(at: 3, col: 0).bold, true)
    }

    func testToggleFormatUniformConvergenceFromFirstCell() {
        var sheet = FlowSheet(title: "Case", group: .aff, order: 0, kind: .flow)
        sheet.setMeta(CellMeta(highlight: true), at: 1, col: 0) // (0,0) is off, (1,0) is on

        let range = CellRange(start: CellCoord(row: 0, col: 0), end: CellCoord(row: 2, col: 0))
        // First cell (0,0) is off -> all cells turn ON uniformly.
        XCTAssertTrue(GridEngine.toggleFormat(sheet: &sheet, range: range, flag: .highlight))
        for r in 0...2 {
            XCTAssertEqual(sheet.cellMeta(at: r, col: 0).highlight, true)
        }

        // Toggle again -> first cell is ON -> all turn OFF uniformly.
        XCTAssertFalse(GridEngine.toggleFormat(sheet: &sheet, range: range, flag: .highlight))
        for r in 0...2 {
            XCTAssertNil(sheet.cellMeta(at: r, col: 0).highlight)
        }

        // Verify all 5 flags work cleanly.
        for flag in CellFormatFlag.allCases {
            XCTAssertTrue(GridEngine.toggleFormat(sheet: &sheet, range: CellRange(single: CellCoord(row: 0, col: 0)), flag: flag))
            XCTAssertTrue(flag.isSet(in: sheet.cellMeta(at: 0, col: 0)))
        }
    }

    // MARK: - BlockMoveSession

    func testBlockMoveStepSmartJumpCommitAndCancel() {
        var sheet = FlowSheet(title: "Case", group: .aff, order: 0, kind: .flow)
        sheet.setText("R0", at: 0, col: 0)
        sheet.setMeta(CellMeta(bold: true), at: 0, col: 0)
        sheet.setText("R1", at: 1, col: 0)
        sheet.setText("R2", at: 2, col: 0)
        sheet.setText("R5", at: 5, col: 0)
        sheet.setText("Side0", at: 0, col: 1)
        sheet.setText("Side1", at: 1, col: 1)
        sheet.setText("Untouched", at: 0, col: 2)

        // Capture 2x2 block: rows 0..1, cols 0..1
        var session = BlockMoveSession(sheet: sheet, range: CellRange(start: CellCoord(row: 0, col: 0), end: CellCoord(row: 1, col: 1)))

        // Clamps at row 0 when moving up
        XCTAssertFalse(session.step(delta: -1, in: &sheet))

        // Step down by 1 -> R2 rotates to row 0, block moves to rows 1..2
        XCTAssertTrue(session.step(delta: 1, in: &sheet))
        XCTAssertEqual(session.currentRange, CellRange(start: CellCoord(row: 1, col: 0), end: CellCoord(row: 2, col: 1)))
        XCTAssertEqual(sheet.text(at: 0, col: 0), "R2")
        XCTAssertEqual(sheet.text(at: 1, col: 0), "R0")
        XCTAssertEqual(sheet.cellMeta(at: 1, col: 0).bold, true)
        XCTAssertEqual(sheet.text(at: 2, col: 0), "R1")
        XCTAssertEqual(sheet.text(at: 1, col: 1), "Side0")
        XCTAssertEqual(sheet.text(at: 2, col: 1), "Side1")
        XCTAssertEqual(sheet.text(at: 0, col: 2), "Untouched")

        // Smart jump down -> jumps to next filled row (row 5: "R5"), placing block at rows 4..5
        XCTAssertTrue(session.smartJump(direction: .down, in: &sheet))
        XCTAssertEqual(session.currentRange, CellRange(start: CellCoord(row: 4, col: 0), end: CellCoord(row: 5, col: 1)))
        XCTAssertEqual(sheet.text(at: 4, col: 0), "R0")
        XCTAssertEqual(sheet.text(at: 5, col: 0), "R1")
        XCTAssertEqual(sheet.text(at: 3, col: 0), "R5")

        // Smart jump up -> jumps to nearest filled row above (row 3: "R5"), placing block at rows 3..4
        XCTAssertTrue(session.smartJump(direction: .up, in: &sheet))
        XCTAssertEqual(session.currentRange, CellRange(start: CellCoord(row: 3, col: 0), end: CellCoord(row: 4, col: 1)))

        // Commit produces a single atomic undo entry
        let undoEntry = session.commit(from: sheet)
        XCTAssertNotNil(undoEntry)
        XCTAssertFalse(session.isActive)

        var stack = UndoStack()
        stack.push(undoEntry!)
        stack.undo(applyingTo: &sheet)
        XCTAssertEqual(sheet.text(at: 0, col: 0), "R0")
        XCTAssertEqual(sheet.text(at: 1, col: 0), "R1")
        XCTAssertEqual(sheet.text(at: 2, col: 0), "R2")
        XCTAssertEqual(sheet.text(at: 5, col: 0), "R5")

        // Cancel reverts to exact entry state without pushing undo
        var cancelSession = BlockMoveSession(sheet: sheet, range: CellRange(single: CellCoord(row: 0, col: 0)))
        XCTAssertTrue(cancelSession.step(delta: 2, in: &sheet))
        XCTAssertEqual(sheet.text(at: 2, col: 0), "R0")
        let revertedSel = cancelSession.cancel(reverting: &sheet)
        XCTAssertEqual(revertedSel, CellRange(single: CellCoord(row: 0, col: 0)))
        XCTAssertEqual(sheet.text(at: 0, col: 0), "R0")
        XCTAssertEqual(sheet.text(at: 1, col: 0), "R1")
        XCTAssertEqual(sheet.text(at: 2, col: 0), "R2")
    }

    // MARK: - Extend to Next Speech (§2.3)

    func testExtendToNextSpeechMetadataShiftingAndAlignment() {
        var round = FlowRound.makeNew(event: .policy, includeCrossEx: true)
        let affSheetId = round.flowSheets[0].id
        let affIdx = round.sheets.firstIndex(where: { $0.id == affSheetId })!

        let src = CellSource(app: "word", token: "tok_99")
        // 1AC (col 0): row 0 empty, row 1 has card+bold+kicked+source, row 2 has prior extended+group
        round.sheets[affIdx].setText("Impact outweighs", at: 1, col: 0)
        round.sheets[affIdx].setMeta(CellMeta(bold: true, highlight: true, card: true, kicked: true, source: src), at: 1, col: 0)
        round.sheets[affIdx].setText("Timeframe first", at: 2, col: 0)
        round.sheets[affIdx].setMeta(CellMeta(group: true, extended: true), at: 2, col: 0)

        // Pre-existing content in 2AC (col 2) at row 1 must be shifted down, not overwritten!
        round.sheets[affIdx].setText("Existing 2AC note", at: 1, col: 2)
        round.sheets[affIdx].setMeta(CellMeta(highlight: true), at: 1, col: 2)

        // Extend rows 0..2 from 1AC (col 0) -> 2AC (col 2)
        let newSel = GridEngine.extendToNextSpeech(
            round: &round,
            sheetId: affSheetId,
            selection: CellRange(start: CellCoord(row: 0, col: 0), end: CellCoord(row: 2, col: 0)),
            alignSpeeches: false
        )
        XCTAssertEqual(newSel, CellRange(start: CellCoord(row: 0, col: 2), end: CellCoord(row: 2, col: 2)))

        let updated = round.sheets[affIdx]
        // Row 0 is empty -> extended NOT set on row 0
        XCTAssertEqual(updated.text(at: 0, col: 2), "")
        XCTAssertNil(updated.cellMeta(at: 0, col: 2).extended)

        // Row 1 is first non-empty cell -> extended = true, kicked stripped, bold/highlight/card/source preserved
        XCTAssertEqual(updated.text(at: 1, col: 2), "Impact outweighs")
        let m1 = updated.cellMeta(at: 1, col: 2)
        XCTAssertEqual(m1.extended, true)
        XCTAssertNil(m1.kicked)
        XCTAssertEqual(m1.bold, true)
        XCTAssertEqual(m1.highlight, true)
        XCTAssertEqual(m1.card, true)
        XCTAssertEqual(m1.source, src)

        // Row 2 is second non-empty cell -> prior extended stripped, group preserved
        XCTAssertEqual(updated.text(at: 2, col: 2), "Timeframe first")
        let m2 = updated.cellMeta(at: 2, col: 2)
        XCTAssertNil(m2.extended)
        XCTAssertEqual(m2.group, true)

        // Pre-existing 2AC cell at row 1 was shifted down by runHeight (3) -> row 4!
        XCTAssertEqual(updated.text(at: 4, col: 2), "Existing 2AC note")
        XCTAssertEqual(updated.cellMeta(at: 4, col: 2).highlight, true)

        // Preconditions: CX sheet, multi-col selection, all-empty, and final speech (2AR, col 6) return nil
        XCTAssertNil(GridEngine.extendToNextSpeech(round: &round, sheetId: round.crossExSheet!.id, selection: CellRange(single: CellCoord(row: 0, col: 0))))
        XCTAssertNil(GridEngine.extendToNextSpeech(round: &round, sheetId: affSheetId, selection: CellRange(start: CellCoord(row: 1, col: 0), end: CellCoord(row: 1, col: 1))))
        XCTAssertNil(GridEngine.extendToNextSpeech(round: &round, sheetId: affSheetId, selection: CellRange(single: CellCoord(row: 0, col: 0))))
        round.sheets[affIdx].setText("Final 2AR", at: 0, col: 6)
        XCTAssertNil(GridEngine.extendToNextSpeech(round: &round, sheetId: affSheetId, selection: CellRange(single: CellCoord(row: 0, col: 6))))

        // With alignSpeeches = true on a Neg sheet: spacer at visual 0, 1NC at visual 1 -> Block at visual 3
        let negSheet = SheetManager.addSheets(to: &round, side: .neg, count: 1, baseTitle: "DA")[0]
        let negIdx = round.sheets.firstIndex(where: { $0.id == negSheet.id })!
        round.sheets[negIdx].setText("Link", at: 0, col: 0) // data col 0 = 1NC
        let alignedSel = GridEngine.extendToNextSpeech(
            round: &round,
            sheetId: negSheet.id,
            selection: CellRange(single: CellCoord(row: 0, col: 1)), // visual col 1 = 1NC
            alignSpeeches: true
        )
        XCTAssertEqual(alignedSel, CellRange(single: CellCoord(row: 0, col: 3))) // visual col 3 = Block
        XCTAssertEqual(round.sheets[negIdx].text(at: 0, col: 2), "Link") // data col 2 = Block
        XCTAssertEqual(round.sheets[negIdx].cellMeta(at: 0, col: 2).extended, true)
    }

    // MARK: - Argument Numbering (§2.3)

    func testNumberArgumentScanningLooseMatchReplaceAndTemplates() {
        var sheet = FlowSheet(title: "Case", group: .aff, order: 0, kind: .flow)
        let src = CellSource(app: "word", token: "tok_arg")
        sheet.setText("Non-unique", at: 0, col: 0)
        sheet.setMeta(CellMeta(source: src), at: 0, col: 0)

        // First marker starts at 1 and preserves provenance
        let r0 = GridEngine.numberArgument(sheet: &sheet, row: 0, col: 0, speechShort: "2AC")
        XCTAssertEqual(r0.newText, "2AC #1 Non-unique")
        XCTAssertEqual(r0.caretOffset, "2AC #1 ".count)
        XCTAssertEqual(sheet.cellMeta(at: 0, col: 0).source, src)

        // Scans upward and increments
        let r1 = GridEngine.numberArgument(sheet: &sheet, row: 1, col: 0, speechShort: "2AC")
        XCTAssertEqual(r1.newText, "2AC #2 ")
        XCTAssertEqual(r1.caretOffset, "2AC #2 ".count)

        // Loose whitespace & case-insensitive match above (manual jump to #5)
        sheet.setText("  2ac#5   No link", at: 3, col: 0)
        let r4 = GridEngine.numberArgument(sheet: &sheet, row: 4, col: 0, speechShort: "2AC")
        XCTAssertEqual(r4.newText, "2AC #6 ")

        // Renumbering an existing marker replaces in place rather than stacking (and preserves relative caret)
        sheet.setText("2AC #99 Impact turn", at: 4, col: 0)
        let r4Renumbered = GridEngine.numberArgument(
            sheet: &sheet,
            row: 4,
            col: 0,
            speechShort: "2AC",
            existingCaretOffset: "2AC #99 Impact".count
        )
        XCTAssertEqual(r4Renumbered.newText, "2AC #6 Impact turn")
        XCTAssertEqual(r4Renumbered.caretOffset, "2AC #6 Impact".count)

        // Custom template omitting %Number% appends the count
        let custom = GridEngine.numberArgument(sheet: &sheet, row: 0, col: 1, speechShort: "1NC", template: "%Speech% Arg ")
        XCTAssertEqual(custom.newText, "1NC Arg 1")
        XCTAssertEqual(custom.caretOffset, "1NC Arg 1".count)
        let custom2 = GridEngine.numberArgument(sheet: &sheet, row: 1, col: 1, speechShort: "1NC", template: "%Speech% Arg ")
        XCTAssertEqual(custom2.newText, "1NC Arg 2")
    }

    // MARK: - Copy / Cut / Paste & Clipboard

    func testCopyCutPasteInternalExternalAndInsertPaste() {
        var sheet = FlowSheet(title: "Case", group: .aff, order: 0, kind: .flow)
        let src = CellSource(app: "word", token: "tok")
        sheet.setText("Tag", at: 0, col: 0)
        sheet.setMeta(CellMeta(bold: true, card: true, extended: true, source: src), at: 0, col: 0)
        sheet.setText("Response", at: 0, col: 1)
        sheet.setMeta(CellMeta(kicked: true), at: 0, col: 1)

        var clipboard = GridClipboard()
        let copied = GridEngine.copy(sheet: sheet, range: CellRange(start: CellCoord(row: 0, col: 0), end: CellCoord(row: 0, col: 1)))
        clipboard.storeInternal(copied)

        // Preserves bold/card/kicked, strips extended/source
        XCTAssertEqual(copied.rows[0][0].meta?.bold, true)
        XCTAssertEqual(copied.rows[0][0].meta?.card, true)
        XCTAssertNil(copied.rows[0][0].meta?.extended)
        XCTAssertNil(copied.rows[0][0].meta?.source)
        XCTAssertEqual(copied.rows[0][1].meta?.kicked, true)

        // Paste internally at (2, 0) with insertPaste shifting existing cell at (2, 0) down
        sheet.setText("Existing", at: 2, col: 0)
        sheet.setText("UntouchedCol2", at: 2, col: 2)
        let resolvedInternal = clipboard.resolvePayload(externalPlainText: copied.plainText)!
        XCTAssertFalse(resolvedInternal.isExternal)

        let pastedRange = GridEngine.paste(sheet: &sheet, at: CellCoord(row: 2, col: 0), payload: resolvedInternal, insertPaste: true)
        XCTAssertEqual(pastedRange, CellRange(start: CellCoord(row: 2, col: 0), end: CellCoord(row: 2, col: 1)))
        XCTAssertEqual(sheet.text(at: 2, col: 0), "Tag")
        XCTAssertEqual(sheet.cellMeta(at: 2, col: 0).card, true)
        XCTAssertEqual(sheet.text(at: 3, col: 0), "Existing")
        XCTAssertEqual(sheet.text(at: 2, col: 2), "UntouchedCol2")

        // Cut clears vacated cell text AND visual decorations
        _ = GridEngine.cut(sheet: &sheet, range: CellRange(single: CellCoord(row: 0, col: 0)))
        XCTAssertEqual(sheet.text(at: 0, col: 0), "")
        XCTAssertTrue(sheet.cellMeta(at: 0, col: 0).isEmpty)

        // External plain-text TSV paste (including quoted multiline cell) strips metadata
        let extText = "\"Line 1\nLine 2\"\tCol B\nRow 2A\tRow 2B"
        let externalPayload = clipboard.resolvePayload(externalPlainText: extText)!
        XCTAssertTrue(externalPayload.isExternal)
        XCTAssertEqual(externalPayload.rowCount, 2)
        XCTAssertEqual(externalPayload.colCount, 2)
        XCTAssertEqual(externalPayload.rows[0][0].text, "Line 1\nLine 2")
        XCTAssertEqual(externalPayload.rows[0][1].text, "Col B")
        XCTAssertNil(externalPayload.rows[0][0].meta)

        GridEngine.paste(sheet: &sheet, at: CellCoord(row: 5, col: 0), payload: externalPayload, insertPaste: false)
        XCTAssertEqual(sheet.text(at: 5, col: 0), "Line 1\nLine 2")
        XCTAssertEqual(sheet.text(at: 6, col: 1), "Row 2B")
    }

    // MARK: - CommandRegistry

    func testCommandRegistryExhaustivenessAndFiltering() {
        // Exhaustive coverage of all CommandId cases with zero duplicates
        XCTAssertEqual(CommandRegistry.all.count, CommandId.allCases.count)
        XCTAssertEqual(Set(CommandRegistry.all.map(\.id)).count, CommandId.allCases.count)
        XCTAssertGreaterThanOrEqual(CommandId.allCases.count, 67)

        // Exhaustive editsRound & gridScoped checks
        XCTAssertTrue(CommandRegistry.editsRoundCommands.contains(.formatToggleBold))
        XCTAssertTrue(CommandRegistry.editsRoundCommands.contains(.cellExtend))
        XCTAssertTrue(CommandRegistry.editsRoundCommands.contains(.sheetMoveUp))
        XCTAssertTrue(CommandRegistry.editsRoundCommands.contains(.roundSwapOrder))
        XCTAssertFalse(CommandRegistry.editsRoundCommands.contains(.flowSave))
        XCTAssertFalse(CommandRegistry.editsRoundCommands.contains(.sheetExtendUp))

        XCTAssertTrue(CommandRegistry.gridScopedCommands.contains(.editUndo))
        XCTAssertTrue(CommandRegistry.gridScopedCommands.contains(.formatToggleKicked))
        XCTAssertTrue(CommandRegistry.gridScopedCommands.contains(.cellJumpToSource))
        XCTAssertFalse(CommandRegistry.gridScopedCommands.contains(.paletteOpen))
        XCTAssertFalse(CommandRegistry.gridScopedCommands.contains(.flowSave))

        let policyRound = FlowRound.makeNew(event: .policy)
        let pfRound = FlowRound.makeNew(event: .pf)

        // Default Policy: cardmirror, collab, and variableOrder (round.swapOrder) excluded
        let policyAvail = Set(CommandRegistry.availableCommands(for: policyRound).map(\.id))
        XCTAssertFalse(policyAvail.contains(.roundSwapOrder))
        XCTAssertFalse(policyAvail.contains(.cellJumpToSource))
        XCTAssertFalse(policyAvail.contains(.collabShare))
        XCTAssertTrue(policyAvail.contains(.formatToggleBold))

        // PF with all features enabled: includes round.swapOrder, cardmirror, collab
        let pfAll = Set(CommandRegistry.availableCommands(for: pfRound, cardmirrorEnabled: true, collabEnabled: true).map(\.id))
        XCTAssertTrue(pfAll.contains(.roundSwapOrder))
        XCTAssertTrue(pfAll.contains(.cellJumpToSource))
        XCTAssertTrue(pfAll.contains(.cellSendToDoc))
        XCTAssertTrue(pfAll.contains(.collabShare))

        // Viewer role blocks all editsRound commands while keeping save/export/navigation
        let viewerCmds = Set(CommandRegistry.availableCommands(for: pfRound, cardmirrorEnabled: true, collabEnabled: true, isViewer: true).map(\.id))
        XCTAssertTrue(viewerCmds.isDisjoint(with: CommandRegistry.editsRoundCommands))
        XCTAssertTrue(viewerCmds.contains(.flowSave))
        XCTAssertTrue(viewerCmds.contains(.flowExport))
        XCTAssertTrue(viewerCmds.contains(.cellJumpToSource))
        XCTAssertTrue(viewerCmds.contains(.collabEnd))

        // Non-grid text input suppresses gridScoped commands
        XCTAssertFalse(CommandRegistry.isAllowed(.formatToggleBold, for: policyRound, inNonGridTextInput: true))
        XCTAssertTrue(CommandRegistry.isAllowed(.paletteOpen, for: policyRound, inNonGridTextInput: true))

        // Dynamic speech jump items follow event & speaking order
        let policyJumps = CommandRegistry.speechJumpItems(for: policyRound)
        XCTAssertEqual(policyJumps.map(\.speech.short), ["1AC", "1NC", "2AC", "Block", "1AR", "2NR", "2AR"])

        var pfNegFirst = FlowRound.makeNew(event: .pf, firstSide: .neg)
        XCTAssertEqual(CommandRegistry.speechJumpItems(for: pfNegFirst).map(\.speech.short), ["NC", "AC", "NR", "AR", "NS", "AS", "NF", "AF"])
        XCTAssertTrue(pfNegFirst.swapSpeakingOrder())
        XCTAssertEqual(CommandRegistry.speechJumpItems(for: pfNegFirst).map(\.speech.short), ["AC", "NC", "AR", "NR", "AS", "NS", "AF", "NF"])
    }

    // MARK: - KeyChord & Keymap

    func testKeyChordCanonicalParsingAndMacDisplay() {
        let bold = KeyChord("Meta+b")!
        XCTAssertEqual(bold.canonical, "Meta+b")
        XCTAssertEqual(bold.macDisplayString, "⌘B")
        XCTAssertFalse(bold.shift)

        let highlight = KeyChord("Meta+H")!
        XCTAssertEqual(highlight.canonical, "Meta+H")
        XCTAssertEqual(highlight.macDisplayString, "⌘⇧H")
        XCTAssertTrue(highlight.shift)
        XCTAssertEqual(highlight, KeyChord("Meta+Shift+h"))

        let split = KeyChord("Alt+\\")!
        XCTAssertEqual(split.canonical, "Alt+\\")
        XCTAssertEqual(split.macDisplayString, "⌥\\")

        let insertCell = KeyChord("Meta+Enter")!
        XCTAssertEqual(insertCell.canonical, "Meta+Enter")
        XCTAssertEqual(insertCell.macDisplayString, "⌘↩")

        let insertBelow = KeyChord("Meta+Shift+Enter")!
        XCTAssertEqual(insertBelow.canonical, "Meta+Shift+Enter")
        XCTAssertEqual(insertBelow.macDisplayString, "⌘⇧↩")

        let plusKey = KeyChord("Meta++")!
        XCTAssertEqual(plusKey.key, "+")
        XCTAssertEqual(plusKey.canonical, "Meta++")

        XCTAssertNil(KeyChord(""))
        XCTAssertNil(KeyChord("UnknownMod+b"))
    }

    func testKeymapDefaultsReservedOverridesAndNestedTreeRoundTrip() {
        // Every default binding is unique and non-reserved.
        let defaultValues = Array(Keymap.defaultBindings.values)
        XCTAssertEqual(Set(defaultValues).count, defaultValues.count, "Default keymap must not contain duplicate chords")
        for chord in defaultValues {
            XCTAssertFalse(Keymap.isReserved(chord), "Default chord \(chord.canonical) must not be reserved")
            XCTAssertEqual(KeyChord(chord.canonical), chord)
        }

        // All 10 OS-reserved chords are blocked.
        for raw in ["Meta+a", "Meta+c", "Meta+v", "Meta+x", "Meta+q", "Ctrl+a", "Ctrl+c", "Ctrl+v", "Ctrl+x", "Ctrl+q"] {
            XCTAssertTrue(Keymap.isReserved(raw))
        }

        // Overrides: valid override, reserved rejection, unbinding, and reset.
        var overrides: [CommandId: String] = [:]
        XCTAssertFalse(Keymap.setOverride(command: .formatToggleBold, chord: KeyChord("Meta+c"), in: &overrides))
        XCTAssertTrue(Keymap.setOverride(command: .formatToggleBold, chord: KeyChord("Meta+B"), in: &overrides))
        XCTAssertTrue(Keymap.setOverride(command: .sheetRename, chord: nil, in: &overrides)) // explicit unbind

        let effective = Keymap.effectiveBindings(overrides: overrides)
        XCTAssertEqual(effective[.formatToggleBold], KeyChord("Meta+B"))
        XCTAssertNil(effective[.sheetRename])
        XCTAssertEqual(Keymap.command(for: KeyChord("Meta+B")!, overrides: overrides), .formatToggleBold)

        // Direct reserved override injected via raw dictionary is still ignored.
        let tampered = Keymap.effectiveBindings(overrides: [.formatToggleBold: "Meta+x"])
        XCTAssertEqual(tampered[.formatToggleBold], Keymap.defaultBindings[.formatToggleBold])

        // Nested tree round-trip for config.toml.
        let tree = Keymap.toNestedTree(bindings: effective)
        XCTAssertEqual(tree["format"]?["toggleBold"], "Meta+B")
        XCTAssertEqual(tree["sheet"]?["rename"], "")
        XCTAssertEqual(tree["split"]?["toggle"], "Alt+\\")

        let parsedOverrides = Keymap.fromNestedTree(tree)
        XCTAssertEqual(Keymap.effectiveBindings(overrides: parsedOverrides), effective)

        // Default tree produces empty overrides.
        XCTAssertTrue(Keymap.fromNestedTree(Keymap.toNestedTree(bindings: Keymap.defaultBindings)).isEmpty)

        // Reset restores default.
        Keymap.resetOverride(command: .formatToggleBold, in: &overrides)
        XCTAssertEqual(Keymap.effectiveBindings(overrides: overrides)[.formatToggleBold], KeyChord("Meta+b"))
    }

    // MARK: - SearchEngine

    func testSearchCellsRankingAliasesCXAndTieBreaking() {
        var round = FlowRound.makeNew(event: .policy, includeCrossEx: true)
        let cxIdx = round.sheets.firstIndex(where: { $0.isCrossEx })!
        let affIdx = round.sheets.firstIndex(where: { !$0.isCrossEx })!
        round.sheets[affIdx].title = "Climate"

        // CX cell
        round.sheets[cxIdx].setText("Did warming trigger extinction?", at: 0, col: 0)

        // Flow sheet cells:
        // Row 0, col 2 (2AC): text "Warming impact" (matches "2ac warming" via text + column = secondary)
        round.sheets[affIdx].setText("Warming impact", at: 0, col: 2)
        round.sheets[affIdx].setMeta(CellMeta(card: true), at: 0, col: 2)
        // Row 1, col 3 (Block, alias 2NC/1NR): text "2ac warming overview" (matches both tokens in text = primary!)
        round.sheets[affIdx].setText("2ac warming overview", at: 1, col: 3)
        // Row 2, col 2 (2AC): text "Warming defense" (ties with row 0 col 2 -> row-major order preserves row 0 before row 2)
        round.sheets[affIdx].setText("Warming defense", at: 2, col: 2)

        // Multi-token order-independent search: primary (all in text) beats secondary (text + column)
        let hits = SearchEngine.searchCells(round: round, query: "warming 2ac")
        XCTAssertEqual(hits.count, 3)
        XCTAssertEqual(hits[0].text, "2ac warming overview")
        XCTAssertEqual(hits[0].speechShort, "Block")
        XCTAssertEqual(hits[0].side, .neg)
        XCTAssertEqual(hits[1].text, "Warming impact")
        XCTAssertEqual(hits[1].row, 0)
        XCTAssertTrue(hits[1].isCard)
        XCTAssertEqual(hits[2].text, "Warming defense")
        XCTAssertEqual(hits[2].row, 2)

        // Search includes CX sheet and preserves sheet order (CX before flow sheets)
        let warmingHits = SearchEngine.searchCells(round: round, query: "warming")
        XCTAssertEqual(warmingHits.count, 4)
        XCTAssertEqual(warmingHits[0].sheetId, round.sheets[cxIdx].id)
        XCTAssertEqual(warmingHits[0].side, .neg) // 1AC CX Questioner is Neg

        // Hidden speech aliases work ("1nr" -> Block)
        let aliasHits = SearchEngine.searchCells(round: round, query: "1nr overview")
        XCTAssertEqual(aliasHits.count, 1)
        XCTAssertEqual(aliasHits[0].speechShort, "Block")

        // Parli speech aliases ("mgc warming" and Policy equivalent "2ac warming")
        var parliRound = FlowRound.makeNew(event: .parli)
        parliRound.sheets[0].setText("Warming solvency", at: 0, col: 2) // MGC (alias 2AC)
        XCTAssertEqual(SearchEngine.searchCells(round: parliRound, query: "mgc warming").count, 1)
        XCTAssertEqual(SearchEngine.searchCells(round: parliRound, query: "2ac warming").count, 1)

        // Empty query returns empty
        XCTAssertTrue(SearchEngine.searchCells(round: round, query: "   ").isEmpty)
    }

    func testSearchPaletteRankingSpeechJumpsAndFiltering() {
        let policyRound = FlowRound.makeNew(event: .policy)

        // Hidden keyword "strikethrough" matches "Toggle kicked"
        let strikeResults = SearchEngine.searchPalette(query: "> strikethrough", round: policyRound)
        XCTAssertEqual(strikeResults.first?.kind, .command(.formatToggleKicked))
        XCTAssertEqual(strikeResults.first?.shortcutDisplay, "⌘⇧X")

        // Label matches outrank keyword-only matches
        let boldResults = SearchEngine.searchPalette(query: "bold", round: policyRound)
        XCTAssertEqual(boldResults.first?.kind, .command(.formatToggleBold))

        // Dynamic speech jump entries appear and match aliases ("2nc" -> Block)
        let blockJumps = SearchEngine.searchPalette(query: "2nc", round: policyRound)
        XCTAssertTrue(blockJumps.contains(where: {
            if case .speechJump(let sp) = $0.kind { return sp.id == "block" }
            return false
        }))

        // Parli adapts labels to Gov/Opp
        let parliRound = FlowRound.makeNew(event: .parli)
        let newGov = SearchEngine.searchPalette(query: "new gov", round: parliRound)
        XCTAssertEqual(newGov.first?.label, "New Gov sheet")
        XCTAssertEqual(newGov.first?.kind, .command(.sheetNewAff))

        // Swap order hidden on Policy, visible on PF, hidden for viewers
        XCTAssertTrue(SearchEngine.searchPalette(query: "swap speaking", round: policyRound).isEmpty)
        let pfRound = FlowRound.makeNew(event: .pf)
        XCTAssertEqual(SearchEngine.searchPalette(query: "swap speaking", round: pfRound).first?.kind, .command(.roundSwapOrder))
        XCTAssertTrue(SearchEngine.searchPalette(query: "swap speaking", round: pfRound, isViewer: true).isEmpty)
    }

    func testAutocompleteRFDCellsAndBlockquoteFormatting() {
        var round = FlowRound.makeNew(event: .parli)
        round.sheets[0].title = "Econ"
        round.sheets[0].setText("Nuclear war outweighs recession", at: 0, col: 0) // PM (Gov)
        round.sheets[0].setMeta(CellMeta(card: true), at: 0, col: 0)
        round.sheets[0].setText("Recession causes poverty", at: 0, col: 1) // LOC (Opp)

        // Empty query lists all filled cells tagged by side and event side label
        let all = SearchEngine.autocompleteRFDCells(round: round, query: "")
        XCTAssertEqual(all.count, 2)
        XCTAssertEqual(all[0].side, .aff)
        XCTAssertEqual(all[0].sideLabel, "Gov")
        XCTAssertTrue(all[0].isCard)
        XCTAssertEqual(all[1].side, .neg)
        XCTAssertEqual(all[1].sideLabel, "Opp")

        // Fuzzy subsequence match ("nucwr" -> "Nuclear war outweighs recession")
        let fuzzy = SearchEngine.autocompleteRFDCells(round: round, query: "nucwr")
        XCTAssertEqual(fuzzy.count, 1)
        XCTAssertEqual(fuzzy.first?.text, "Nuclear war outweighs recession")

        // Multi-line blockquote formatting prefixes every line
        let formatted = SearchEngine.formatBlockquoteInsertion(cellText: "Tag line\nAuthor 24\r\nWarrant text")
        XCTAssertEqual(formatted, "> Tag line\n> Author 24\n> Warrant text")

        let customPrefix = SearchEngine.formatBlockquoteInsertion(cellText: "Line 1\nLine 2", prefix: ">> ")
        XCTAssertEqual(customPrefix, ">> Line 1\n>> Line 2")

        let subsequentOnly = SearchEngine.formatBlockquoteInsertion(
            cellText: "Line 1\nLine 2\nLine 3",
            prefix: "> ",
            includePrefixOnFirstLine: false
        )
        XCTAssertEqual(subsequentOnly, "Line 1\n> Line 2\n> Line 3")
    }
}
