import XCTest
@testable import FlowCore

final class ModelAndEventsTests: XCTestCase {
    func testEventSpeechOrdersAndSideLabels() {
        XCTAssertEqual(DebateEvents.policy.speechOrder().map(\.short), ["1AC", "1NC", "2AC", "Block", "1AR", "2NR", "2AR"])
        XCTAssertEqual(DebateEvents.pf.speechOrder(firstSide: .aff).map(\.short), ["AC", "NC", "AR", "NR", "AS", "NS", "AF", "NF"])
        XCTAssertEqual(DebateEvents.pf.speechOrder(firstSide: .neg).map(\.short), ["NC", "AC", "NR", "AR", "NS", "AS", "NF", "AF"])
        XCTAssertEqual(DebateEvents.ld.speechOrder().map(\.short), ["1AC", "1NC", "1AR", "2NR", "2AR"])
        XCTAssertEqual(DebateEvents.parli.speechOrder().map(\.short), ["PM", "LOC", "MGC", "Block", "PMR"])
        XCTAssertEqual(DebateEvents.parli.affLabel.label, "Gov")
        XCTAssertEqual(DebateEvents.parli.negLabel.label, "Opp")
        XCTAssertNil(DebateEvents.parli.crossEx)
    }

    func testNewRoundDefaultsAndTeamCodes() {
        let policyRound = FlowRound.makeNew(event: .policy)
        XCTAssertEqual(policyRound.sheets.count, 1)
        XCTAssertNil(policyRound.crossExSheet)
        XCTAssertEqual(policyRound.orderedSheets[0].title, "1.")

        let legacyPolicyRound = FlowRound.makeNew(event: .policy, includeCrossEx: true)
        XCTAssertEqual(legacyPolicyRound.sheets.count, 2)
        XCTAssertTrue(legacyPolicyRound.orderedSheets[0].isCrossEx)
        XCTAssertEqual(legacyPolicyRound.orderedSheets[0].order, -1)
        XCTAssertEqual(legacyPolicyRound.orderedSheets[1].title, "1.")

        let parliRound = FlowRound.makeNew(event: .parli)
        XCTAssertEqual(parliRound.sheets.count, 1)
        XCTAssertNil(parliRound.crossExSheet)

        var scouting = Scouting(
            affSchool: "Emory",
            negSchool: "Wake Forest",
            aff: TeamDebaters(first: Debater(first: "Zoe", last: "Miller"), second: Debater(first: "Amy", last: "Chen")),
            neg: TeamDebaters(first: Debater(first: "Jordan", last: "Lee"), second: Debater())
        )
        XCTAssertEqual(scouting.teamCode(for: .aff), "Emory CM")
        XCTAssertEqual(scouting.teamCode(for: .neg), "Wake Forest JL")
        scouting.neg.first = Debater()
        XCTAssertEqual(scouting.teamCode(for: .neg), "Wake Forest")
        scouting.affSchool = ""
        XCTAssertEqual(scouting.teamCode(for: .aff), "")
    }

    func testDerivedColumnsAlignmentAndOverflow() {
        var negSheet = FlowSheet(title: "T-USFG", group: .neg, order: 1, kind: .flow)
        negSheet.setText("Extra col", at: 0, col: 7)
        let aligned = DebateEvents.deriveColumns(eventId: .policy, firstSide: .aff, sheet: negSheet, alignSpeeches: true)
        XCTAssertTrue(aligned[0].isSpacer)
        XCTAssertNil(aligned[0].dataIndex)
        XCTAssertEqual(aligned[1].header, "1NC")
        XCTAssertEqual(aligned[1].dataIndex, 0)
        // 1 spacer + 6 speeches (1NC..2AR) + 2 overflow cols (data indices 6, 7)
        XCTAssertEqual(aligned.count, 9)
        XCTAssertEqual(aligned.last?.dataIndex, 7)
    }

    func testSheetReorderingAndSpeechTimer() {
        var round = FlowRound.makeNew(event: .policy)
        let added = SheetManager.addSheets(to: &round, side: .neg, count: 2, baseTitle: "DA")
        XCTAssertEqual(added.count, 2)
        let flowIds = round.flowSheets.map(\.id)
        XCTAssertEqual(flowIds.count, 3)

        // Move the 2-sheet neg block up by 1
        XCTAssertTrue(SheetManager.stepBlock(in: &round, selectedIds: Set(added.map(\.id)), delta: -1))
        XCTAssertEqual(round.flowSheets.map(\.id), [added[0].id, added[1].id, flowIds[0]])

        // Speech timer across sheets
        round.sheets[0].setText("one two three four five", at: 0, col: 0) // 1AC (5 words)
        let est = SpeechTimeEstimator.estimate(
            round: round,
            activeSheetId: round.sheets[0].id,
            selection: CellRange(single: CellCoord(row: 0, col: 0)),
            speakingWpm: 300
        )
        XCTAssertEqual(est?.wordCount, 5)
        XCTAssertEqual(est?.seconds, 1)
        XCTAssertEqual(est?.formattedDuration, "0:01")
    }
}
