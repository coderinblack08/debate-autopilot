import XCTest
import Foundation
#if canImport(FoundationXML)
import FoundationXML
#endif
@testable import FlowCore

final class PersistenceAndExportTests: XCTestCase {
    private func makeTempDir(name: String = UUID().uuidString) throws -> URL {
        let dir = FileManager.default.temporaryDirectory
            .appendingPathComponent("flowcore-tests-\(name)", isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        addTeardownBlock {
            try? FileManager.default.removeItem(at: dir)
        }
        return dir
    }

    private func makeRichRound(event: EventId = .policy) -> FlowRound {
        var round = FlowRound.makeNew(event: event, includeCrossEx: true)
        round.scouting.tournament = "TOC"
        round.scouting.round = "Quarters"
        round.scouting.flight = "A"
        round.scouting.date = "2026-04-20"
        round.scouting.judge = "Pat Smith"
        round.scouting.affSchool = "Emory"
        round.scouting.negSchool = "Wake Forest"
        round.scouting.aff = TeamDebaters(
            first: Debater(first: "Amy", last: "Chen"),
            second: Debater(first: "Zoe", last: "Miller")
        )
        round.scouting.neg = TeamDebaters(
            first: Debater(first: "Jordan", last: "Lee"),
            second: Debater(first: "Sam", last: "Patel")
        )
        round.scouting.decision = Decision(
            vote: .aff,
            rfd: "Aff outweighs on **magnitude** & probability.",
            peerNotes: ["peer_1": "Agreed on framing."]
        )

        if let cxIdx = round.sheets.firstIndex(where: { $0.isCrossEx }) {
            round.sheets[cxIdx].setText("Plan text?", at: 0, col: 0)
            round.sheets[cxIdx].setText("Read in 1AC", at: 0, col: 1)
            round.sheets[cxIdx].setText("Link uniqueness?", at: 2, col: 2)
            round.sheets[cxIdx].setText("Now is key", at: 2, col: 3)
        }

        if let flowIdx = round.sheets.firstIndex(where: { !$0.isCrossEx }) {
            round.sheets[flowIdx].title = "Advantage 1: Climate"
            round.sheets[flowIdx].setText("Warming is real & <urgent>", at: 0, col: 0)
            round.sheets[flowIdx].setMeta(
                CellMeta(
                    bold: true,
                    highlight: true,
                    card: true,
                    group: true,
                    source: CellSource(app: "cardmirror", token: "tok_1", key: "k_1", title: "Aff.docx")
                ),
                at: 0,
                col: 0
            )
            round.sheets[flowIdx].setText("Kicked DA", at: 1, col: 1)
            round.sheets[flowIdx].setMeta(CellMeta(kicked: true), at: 1, col: 1)
        }
        return round
    }

    // MARK: - 1. EbbFileCodec Encode / Decode & Strict Validation

    func testEbbV3RoundTripEncodeDecode() throws {
        let round = makeRichRound(event: .policy)
        let data = try EbbFileCodec.encode(round)

        // Pretty-printed JSON ending with a single newline
        let text = try XCTUnwrap(String(data: data, encoding: .utf8))
        XCTAssertTrue(text.hasSuffix("\n"))
        XCTAssertTrue(text.contains("\"version\" : 3") || text.contains("\"version\": 3"))

        let decoded = try EbbFileCodec.decode(data)
        XCTAssertEqual(decoded, round.normalized())
    }

    func testEbbRejectsRetiredAndNewerVersions() throws {
        let validData = try EbbFileCodec.encode(FlowRound.makeNew())
        var json = try XCTUnwrap(JSONSerialization.jsonObject(with: validData) as? [String: Any])

        // Version 2 -> retired
        json["version"] = 2
        let v2Data = try JSONSerialization.data(withJSONObject: json)
        XCTAssertThrowsError(try EbbFileCodec.decode(v2Data)) { err in
            XCTAssertEqual(err as? EbbFileError, .retiredVersion(2))
        }

        // Version 4 -> unsupported newer
        json["version"] = 4
        let v4Data = try JSONSerialization.data(withJSONObject: json)
        XCTAssertThrowsError(try EbbFileCodec.decode(v4Data)) { err in
            XCTAssertEqual(err as? EbbFileError, .unsupportedNewerVersion(4))
        }

        // Boolean version -> missing/invalid version
        json["version"] = true
        let boolVersionData = try JSONSerialization.data(withJSONObject: json)
        XCTAssertThrowsError(try EbbFileCodec.decode(boolVersionData)) { err in
            XCTAssertEqual(err as? EbbFileError, .missingVersion)
        }
    }

    func testEbbRejectsPrototypePollutionKeys() throws {
        let validData = try EbbFileCodec.encode(FlowRound.makeNew())
        let text = try XCTUnwrap(String(data: validData, encoding: .utf8))

        for forbidden in ["__proto__", "constructor", "prototype"] {
            let injected = text.replacingOccurrences(
                of: "\"meta\" : {",
                with: "\"meta\" : { \"\(forbidden)\": {}, "
            )
            // Fallback for compact spacing if encoder formatting varies
            let payloadText = injected == text
                ? text.replacingOccurrences(of: "\"meta\":{", with: "\"meta\":{\"\(forbidden)\":{},")
                : injected
            let corrupted = Data(payloadText.utf8)
            XCTAssertThrowsError(try EbbFileCodec.decode(corrupted)) { err in
                XCTAssertEqual(err as? EbbFileError, .forbiddenKey(forbidden))
            }
        }
    }

    func testEbbRejectsInvalidMetaKeyAndInvalidVote() throws {
        var round = FlowRound.makeNew()
        round.sheets[0].meta["bad_key"] = CellMeta(bold: true)
        XCTAssertThrowsError(try EbbFileCodec.encode(round)) { err in
            XCTAssertEqual(err as? EbbFileError, .invalidMetaKey("bad_key"))
        }

        // Invalid meta key in JSON decode
        let cleanData = try EbbFileCodec.encode(FlowRound.makeNew())
        var root = try XCTUnwrap(JSONSerialization.jsonObject(with: cleanData) as? [String: Any])
        var rDict = try XCTUnwrap(root["round"] as? [String: Any])
        var sheets = try XCTUnwrap(rDict["sheets"] as? [[String: Any]])
        sheets[0]["meta"] = ["01,2": ["bold": true]] // leading zero invalid per CellCoord.parseMetaKey
        rDict["sheets"] = sheets
        root["round"] = rDict
        let badMetaData = try JSONSerialization.data(withJSONObject: root)
        XCTAssertThrowsError(try EbbFileCodec.decode(badMetaData)) { err in
            XCTAssertEqual(err as? EbbFileError, .invalidMetaKey("01,2"))
        }

        // Invalid decision.vote
        var rootVote = try XCTUnwrap(JSONSerialization.jsonObject(with: cleanData) as? [String: Any])
        var rVote = try XCTUnwrap(rootVote["round"] as? [String: Any])
        var scouting = try XCTUnwrap(rVote["scouting"] as? [String: Any])
        scouting["decision"] = ["vote": "gov"]
        rVote["scouting"] = scouting
        rootVote["round"] = rVote
        let badVoteData = try JSONSerialization.data(withJSONObject: rootVote)
        XCTAssertThrowsError(try EbbFileCodec.decode(badVoteData)) { err in
            XCTAssertEqual(err as? EbbFileError, .invalidVote("gov"))
        }
    }

    func testEbbRejectsOversizedCellsAndPayload() throws {
        // Excess cells via large coordinate in meta (fast to test without allocating 2M strings)
        var hugeRound = FlowRound.makeNew()
        hugeRound.sheets[0].meta["2000001,0"] = CellMeta(bold: true)
        XCTAssertThrowsError(try EbbFileCodec.encode(hugeRound)) { err in
            if case .tooManyCells(_, let limit) = err as? EbbFileError {
                XCTAssertEqual(limit, EbbFileCodec.maxRoundCells)
            } else {
                XCTFail("Expected tooManyCells error, got \(err)")
            }
        }

        // Oversized raw bytes (> 64 MiB)
        let oversized = Data(repeating: 0x20, count: EbbFileCodec.maxFlowBytes + 1)
        XCTAssertThrowsError(try EbbFileCodec.decode(oversized)) { err in
            XCTAssertEqual(err as? EbbFileError, .payloadTooLarge(bytes: EbbFileCodec.maxFlowBytes + 1, limit: EbbFileCodec.maxFlowBytes))
        }
    }

    func testLegacyBackupImportAssignsFreshRoundIds() throws {
        let legacyJSON = """
        {
          "version": 2,
          "rounds": [
            {
              "id": "old_round_1",
              "event": "ld",
              "sheets": [
                { "title": "Value Criterion", "group": "aff", "data": [["Morality"]] }
              ]
            },
            {
              "id": "old_round_2",
              "event": "pf",
              "firstSide": "neg",
              "sheets": [
                { "title": "Contention 1", "group": "neg", "data": [["Econ"]] }
              ]
            }
          ]
        }
        """
        let imported = try EbbFileCodec.importLegacyBackup(Data(legacyJSON.utf8))
        XCTAssertEqual(imported.count, 2)
        XCTAssertNotEqual(imported[0].id, "old_round_1")
        XCTAssertNotEqual(imported[1].id, "old_round_2")
        XCTAssertNotEqual(imported[0].id, imported[1].id)
        XCTAssertTrue(imported[0].id.hasPrefix("round_"))
        XCTAssertEqual(imported[0].event, .ld)
        XCTAssertEqual(imported[1].event, .pf)
        XCTAssertEqual(imported[1].firstSide, .neg)
        XCTAssertEqual(imported[0].sheets[0].text(at: 0, col: 0), "Morality")
    }

    // MARK: - 2. AtomicStore: Recents, Recovery Swap, Conflict Detection, AutosaveDebouncer

    func testRecentsStoreDeduplicatesAndCapsAt20() throws {
        let dir = try makeTempDir()
        let store = RecentsStore(fileURL: dir.appendingPathComponent("recents.json"))

        for i in 1...25 {
            try store.record(RecentFlowEntry(
                path: "/tmp/flows/round-\(i).ebb",
                title: "Round \(i)",
                event: .policy,
                updatedAt: Int64(i * 1000)
            ))
        }

        let loaded = store.load()
        XCTAssertEqual(loaded.count, 20)
        XCTAssertEqual(loaded.first?.title, "Round 25")
        XCTAssertEqual(loaded.last?.title, "Round 6")

        // Re-recording an existing entry moves it to front without duplicating
        try store.record(RecentFlowEntry(
            path: "/tmp/flows/../flows/round-10.ebb",
            title: "Round 10 Updated",
            event: .ld,
            updatedAt: 999_000
        ))
        let afterUpdate = store.load()
        XCTAssertEqual(afterUpdate.count, 20)
        XCTAssertEqual(afterUpdate.first?.path, "/tmp/flows/round-10.ebb")
        XCTAssertEqual(afterUpdate.first?.title, "Round 10 Updated")
    }

    func testFlowFileStoreRecoverySwapRestore() throws {
        let dir = try makeTempDir()
        let recoveryDir = dir.appendingPathComponent("recovery", isDirectory: true)
        let store = FlowFileStore(recoveryDirectory: recoveryDir)
        let primaryURL = dir.appendingPathComponent("round.ebb")

        var original = makeRichRound()
        original.updatedAt = 1_000
        let saved = try store.save(round: original, to: primaryURL)
        // Recovery copy must be cleaned up on successful save
        XCTAssertFalse(FileManager.default.fileExists(atPath: store.recoveryURL(for: primaryURL).path))

        // Simulate a crashed write leaving a newer valid recovery copy
        var newer = original
        newer.sheets[1].setText("Recovered text after crash", at: 5, col: 0)
        newer.updatedAt = 5_000
        let recoveryData = try EbbFileCodec.encode(newer)
        let recURL = store.recoveryURL(for: primaryURL)
        try FileManager.default.createDirectory(at: recoveryDir, withIntermediateDirectories: true)
        try recoveryData.write(to: recURL)
        // Bump recovery mtime 5 seconds ahead of primary
        let futureDate = Date(timeIntervalSince1970: Double(saved.mtimeMs) / 1000.0 + 5.0)
        try FileManager.default.setAttributes([.modificationDate: futureDate], ofItemAtPath: recURL.path)

        let opened = try store.open(url: primaryURL)
        XCTAssertTrue(opened.restoredFromRecovery)
        XCTAssertEqual(opened.round.sheets[1].text(at: 5, col: 0), "Recovered text after crash")
        // Recovery file is synced back to primary and cleaned up
        XCTAssertFalse(FileManager.default.fileExists(atPath: recURL.path))

        // Re-opening now reads directly from primary without recovery
        let reopened = try store.open(url: primaryURL)
        XCTAssertFalse(reopened.restoredFromRecovery)
        XCTAssertEqual(reopened.round.sheets[1].text(at: 5, col: 0), "Recovered text after crash")
    }

    func testFlowFileStoreExternalConflictDetection() throws {
        let dir = try makeTempDir()
        let store = FlowFileStore(recoveryDirectory: dir.appendingPathComponent("recovery", isDirectory: true))
        let fileURL = dir.appendingPathComponent("conflict.ebb")

        let round = makeRichRound()
        let initial = try store.save(round: round, to: fileURL)

        // Simulate external cloud-sync modification updating mtime on disk (+3 seconds)
        let externalDate = Date(timeIntervalSince1970: Double(initial.mtimeMs) / 1000.0 + 3.0)
        try FileManager.default.setAttributes([.modificationDate: externalDate], ofItemAtPath: fileURL.path)
        let expectedDiskMtime = try XCTUnwrap(store.fileMtimeMs(at: fileURL))

        var edited = round
        edited.scouting.judge = "New Judge"

        XCTAssertThrowsError(
            try store.save(round: edited, to: fileURL, expectedMtimeMs: initial.mtimeMs)
        ) { err in
            XCTAssertEqual(err as? FlowFileStoreError, .externalConflict(diskMtimeMs: expectedDiskMtime))
        }

        // Force overwrite succeeds
        let forced = try store.save(round: edited, to: fileURL, expectedMtimeMs: initial.mtimeMs, forceOverwrite: true)
        XCTAssertGreaterThan(forced.bytesWritten, 0)
        let reopened = try store.open(url: fileURL)
        XCTAssertEqual(reopened.round.scouting.judge, "New Judge")
    }

    func testAutosaveDebouncerMaxWaitAndFlushNow() async throws {
        actor Recorder {
            var writes: [(String, UInt64)] = []
            func append(_ judge: String, _ seq: UInt64) {
                writes.append((judge, seq))
            }
            func snapshot() -> [(String, UInt64)] { writes }
        }

        let recorder = Recorder()
        let debouncer = AutosaveDebouncer(debounceMs: 60, maxWaitMs: 140) { round, seq in
            await recorder.append(round.scouting.judge ?? "", seq)
        }

        // Rapid edits spaced 30ms apart (< debounceMs) should trigger maxWait ceiling
        for i in 1...6 {
            var r = FlowRound.makeNew()
            r.scouting.judge = "Edit \(i)"
            await debouncer.schedule(r)
            try await Task.sleep(nanoseconds: 30_000_000)
        }
        // Flush any final pending change synchronously
        try await debouncer.flushNow()

        let writes = await recorder.snapshot()
        XCTAssertGreaterThanOrEqual(writes.count, 1)
        XCTAssertEqual(writes.last?.0, "Edit 6")
        // Sequences must be strictly increasing
        for i in 1..<writes.count {
            XCTAssertGreaterThan(writes[i].1, writes[i - 1].1)
        }
        let committed = await debouncer.committedSequence
        let current = await debouncer.currentSequence
        XCTAssertEqual(committed, current)
    }

    // MARK: - 3. ConfigStore & ConfigTomlCodec

    func testConfigTomlRoundTripPreservesCommentsAndStructure() throws {
        let initialToml = """
        # User custom header comment
        theme = "dark" # prefer dark theme
        speakingWpm = 280
        # Custom side colors
        affColor = "#2563EB"
        cardmirrorEnabled = true
        cardmirrorTextType = "tag"
        collabEnabled = true
        collabName = "Judge Alice"

        # Update settings
        [update]
        # Keep manual updates
        autoCheckEnabled = false

        # Formatting shortcuts
        [keymap.format]
        # Bold toggle shortcut
        toggleBold = "Mod+Shift+B"

        [contacts.peer_emory]
        # Emory debate partner
        name = "Alex"
        relay = "https://relay.example.com"
        """

        var config = ConfigTomlCodec.decode(initialToml)
        XCTAssertEqual(config.theme, .dark)
        XCTAssertEqual(config.speakingWpm, 280)
        XCTAssertEqual(config.affColor, "#2563EB")
        XCTAssertNil(config.negColor)
        XCTAssertTrue(config.cardmirrorEnabled)
        XCTAssertEqual(config.cardmirrorTextType, .tag)
        XCTAssertTrue(config.collabEnabled)
        XCTAssertEqual(config.collabName, "Judge Alice")
        XCTAssertEqual(config.autoCheckEnabled, false)
        XCTAssertEqual(config.keymapOverrides["format.toggleBold"], "Mod+Shift+B")
        XCTAssertEqual(config.contacts["peer_emory"], SavedContact(name: "Alex", relay: "https://relay.example.com"))

        // Mutate values & add a new keymap override while preserving comments
        config.theme = .light
        config.autoCheckEnabled = true
        config.keymapOverrides["cell.insertBelow"] = "Mod+Enter"

        let updatedToml = ConfigTomlCodec.encode(config, preserving: initialToml)
        XCTAssertTrue(updatedToml.contains("# User custom header comment"))
        XCTAssertTrue(updatedToml.contains("theme = \"light\" # prefer dark theme"))
        XCTAssertTrue(updatedToml.contains("# Keep manual updates"))
        XCTAssertTrue(updatedToml.contains("autoCheckEnabled = true"))
        XCTAssertTrue(updatedToml.contains("# Bold toggle shortcut"))
        XCTAssertTrue(updatedToml.contains("# Emory debate partner"))
        XCTAssertTrue(updatedToml.contains("[keymap.cell]"))

        let redecoded = ConfigTomlCodec.decode(updatedToml)
        XCTAssertEqual(redecoded, config)
    }

    func testConfigTomlGracefulFallbackOnInvalidValues() {
        let brokenToml = """
        theme = "ultraviolet"
        defaultGridZoom = -3.0
        speakingWpm = "superfast"
        sidebarPosition = "floating"
        decisionSpeeches = 0
        cardmirrorTextType = "unknown_kind"
        scrollZoom = "not_a_bool"
        alignSpeeches = true
        argMarker = "[%Speech% #%Number%] "
        """

        let config = ConfigTomlCodec.decode(brokenToml)
        XCTAssertEqual(config.theme, .system)
        XCTAssertEqual(config.defaultGridZoom, 1.0)
        XCTAssertEqual(config.speakingWpm, 250)
        XCTAssertEqual(config.sidebarPosition, .left)
        XCTAssertEqual(config.decisionSpeeches, 2)
        XCTAssertEqual(config.cardmirrorTextType, .analytic)
        XCTAssertEqual(config.scrollZoom, true)
        // Valid lines alongside invalid ones still parse cleanly
        XCTAssertEqual(config.alignSpeeches, true)
        XCTAssertEqual(config.argMarker, "[%Speech% #%Number%] ")
    }

    // MARK: - 4. XlsxExporter ZIP Integrity & OOXML Structure

    func testXlsxExportValidZipAndWorksheets() throws {
        var round = makeRichRound(event: .policy)
        // Add a sheet with forbidden Excel chars & long duplicate names to test sanitization
        var extra = FlowSheet(title: "K: Cap / [Alt]*?VeryLongTitleOverThirtyOneCharacters", group: .neg, order: 2)
        extra.setText("Alt solves", at: 0, col: 0)
        round.sheets.append(extra)
        round.sheets.append(FlowSheet(title: "K: Cap / [Alt]*?VeryLongTitleOverThirtyOneCharacters", group: .neg, order: 3))

        let xlsxData = XlsxExporter.export(
            round: round,
            options: XlsxExportOptions(peerDisplayNames: ["peer_1": "Co-Judge Taylor"])
        )

        // Parse ZIP entries and verify every CRC-32 + signatures
        let entries = try parseZipArchive(xlsxData)
        XCTAssertNotNil(entries["[Content_Types].xml"])
        XCTAssertNotNil(entries["_rels/.rels"])
        XCTAssertNotNil(entries["xl/workbook.xml"])
        XCTAssertNotNil(entries["xl/_rels/workbook.xml.rels"])
        XCTAssertNotNil(entries["xl/styles.xml"])

        let workbookXML = try XCTUnwrap(entries["xl/workbook.xml"].flatMap { String(data: $0, encoding: .utf8) })
        // Worksheet order: Info -> RFD -> CX -> Advantage 1 Climate -> sanitized K sheets
        let infoPos = try XCTUnwrap(workbookXML.range(of: "name=\"Info\"")?.lowerBound)
        let rfdPos = try XCTUnwrap(workbookXML.range(of: "name=\"RFD\"")?.lowerBound)
        let cxPos = try XCTUnwrap(workbookXML.range(of: "name=\"CX\"")?.lowerBound)
        let advPos = try XCTUnwrap(workbookXML.range(of: "name=\"Advantage 1  Climate\"")?.lowerBound)
        XCTAssertLessThan(infoPos, rfdPos)
        XCTAssertLessThan(rfdPos, cxPos)
        XCTAssertLessThan(cxPos, advPos)
        // Duplicate sanitized name gets "(2)" suffix and <= 31 chars
        XCTAssertTrue(workbookXML.contains("(2)\""))

        // Verify Info sheet contains Policy speaker labels
        let infoXML = try XCTUnwrap(entries["xl/worksheets/sheet1.xml"].flatMap { String(data: $0, encoding: .utf8) })
        XCTAssertTrue(infoXML.contains("Aff 1A"))
        XCTAssertTrue(infoXML.contains("Amy Chen"))
        XCTAssertTrue(infoXML.contains("Neg 2N"))
        XCTAssertTrue(infoXML.contains("TOC"))

        // Verify RFD sheet contains vote, local RFD, and labeled peer note
        let rfdXML = try XCTUnwrap(entries["xl/worksheets/sheet2.xml"].flatMap { String(data: $0, encoding: .utf8) })
        XCTAssertTrue(rfdXML.contains("Peer Notes (Co-Judge Taylor)"))
        XCTAssertTrue(rfdXML.contains("Agreed on framing."))
        XCTAssertTrue(rfdXML.contains("&amp; probability"))

        // Verify CX sheet has frozen ySplit="2" and merged period headers
        let cxXML = try XCTUnwrap(entries["xl/worksheets/sheet3.xml"].flatMap { String(data: $0, encoding: .utf8) })
        XCTAssertTrue(cxXML.contains("ySplit=\"2\""))
        XCTAssertTrue(cxXML.contains("<mergeCell ref=\"A1:B1\"/>"))
        XCTAssertTrue(cxXML.contains("1AC CX"))

        // Verify flow sheet has frozen ySplit="1", side-colored tabColor, XML-escaped text
        let flowXML = try XCTUnwrap(entries["xl/worksheets/sheet4.xml"].flatMap { String(data: $0, encoding: .utf8) })
        XCTAssertTrue(flowXML.contains("ySplit=\"1\""))
        XCTAssertTrue(flowXML.contains("<tabColor rgb=\"FF1D4ED8\"/>"))
        XCTAssertTrue(flowXML.contains("Warming is real &amp; &lt;urgent&gt;"))

        // Verify styles.xml has highlight fill, bold, bottom card border, left group border, and diagonal kicked border
        let stylesXML = try XCTUnwrap(entries["xl/styles.xml"].flatMap { String(data: $0, encoding: .utf8) })
        XCTAssertTrue(stylesXML.contains("FFFEF08A"))
        XCTAssertTrue(stylesXML.contains("<b/>"))
        XCTAssertTrue(stylesXML.contains("<bottom style=\"medium\">"))
        XCTAssertTrue(stylesXML.contains("<left style=\"thick\">"))
        XCTAssertTrue(stylesXML.contains("diagonalUp=\"1\" diagonalDown=\"1\""))

        // Verify every XML entry inside the archive parses cleanly as well-formed XML
        for (path, content) in entries {
            let parser = XMLParser(data: content)
            XCTAssertTrue(parser.parse(), "XML well-formedness failed for \(path): \(parser.parserError?.localizedDescription ?? "unknown")")
        }
    }

    func testConfigStorePersistsAndPreservesUserCommentsOnDisk() throws {
        let dir = try makeTempDir()
        let configURL = dir.appendingPathComponent("config.toml")
        let seeded = """
        # My tournament setup
        theme = "dark" # night rounds
        speakingWpm = 260
        """
        try seeded.write(to: configURL, atomically: true, encoding: .utf8)

        let store = ConfigStore(fileURL: configURL)
        var loaded = store.load()
        XCTAssertEqual(loaded.theme, .dark)
        XCTAssertEqual(loaded.speakingWpm, 260)

        loaded.speakingWpm = 310
        loaded.contacts["peer_xyz"] = SavedContact(name: "Dana", relay: nil)
        try store.save(loaded)

        let rawOnDisk = try String(contentsOf: configURL, encoding: .utf8)
        XCTAssertTrue(rawOnDisk.contains("# My tournament setup"))
        XCTAssertTrue(rawOnDisk.contains("theme = \"dark\" # night rounds"))
        XCTAssertEqual(store.load().speakingWpm, 310)
        XCTAssertEqual(store.load().contacts["peer_xyz"]?.name, "Dana")
    }

    func testFlowFileStoreRestoresWhenPrimaryCorrupt() throws {
        let dir = try makeTempDir()
        let recoveryDir = dir.appendingPathComponent("recovery", isDirectory: true)
        let store = FlowFileStore(recoveryDirectory: recoveryDir)
        let primaryURL = dir.appendingPathComponent("broken.ebb")

        // Write corrupt bytes to primary and valid round to recovery
        try Data("{corrupt json".utf8).write(to: primaryURL)
        let validRound = makeRichRound(event: .ld)
        let recURL = store.recoveryURL(for: primaryURL)
        try FileManager.default.createDirectory(at: recoveryDir, withIntermediateDirectories: true)
        try EbbFileCodec.encode(validRound).write(to: recURL)

        let opened = try store.open(url: primaryURL)
        XCTAssertTrue(opened.restoredFromRecovery)
        XCTAssertEqual(opened.round.event, .ld)
    }

    func testXlsxOmitsRfdWhenDecisionEmptyAndUsesParliLabels() throws {
        var round = FlowRound.makeNew(event: .parli)
        round.scouting.aff.first = Debater(first: "Morgan", last: "Reed")
        round.scouting.decision = nil

        let xlsxData = XlsxExporter.export(round: round)
        let entries = try parseZipArchive(xlsxData)
        let workbookXML = try XCTUnwrap(entries["xl/workbook.xml"].flatMap { String(data: $0, encoding: .utf8) })
        XCTAssertFalse(workbookXML.contains("name=\"RFD\""))

        let infoXML = try XCTUnwrap(entries["xl/worksheets/sheet1.xml"].flatMap { String(data: $0, encoding: .utf8) })
        XCTAssertTrue(infoXML.contains("Gov PM"))
        XCTAssertTrue(infoXML.contains("Opp LO"))
        XCTAssertTrue(infoXML.contains("Morgan Reed"))
    }

    // MARK: - 5. DecisionBuilder & PrintDocumentBuilder

    func testDecisionBuilderCompactsCxAndSlicesTrailingSpeeches() {
        var round = FlowRound.makeNew(event: .policy, includeCrossEx: true)
        // Policy speeches: 1AC(0), 1NC(1), 2AC(2), Block(3), 1AR(4), 2NR(5), 2AR(6)
        // CX sheet: populate only period 2 (cols 4, 5) at row 3
        round.sheets[0].setText("2AC question", at: 3, col: 4)
        round.sheets[0].setText("2AC answer", at: 3, col: 5)

        // Sheet 1 ("1.", Aff): put text in 1AC (col 0), 2NR (col 5) row 2, 2AR (col 6) row 2 & row 5
        round.sheets[1].setText("1AC framing", at: 0, col: 0)
        round.sheets[1].setText("2NR impact turn", at: 2, col: 5)
        round.sheets[1].setText("2AR defense", at: 2, col: 6)
        round.sheets[1].setText("2AR overview", at: 5, col: 6)

        // Sheet 2 (empty in last 2 speeches, only text in 1NC)
        var quietSheet = FlowSheet(title: "Dropped T", group: .neg, order: 1, kind: .flow)
        quietSheet.setText("1NC interp", at: 0, col: 0)
        round.sheets.append(quietSheet)

        let vm = DecisionBuilder.build(
            round: round,
            decisionSpeeches: 2,
            visibilityOverrides: [quietSheet.id: true]
        )

        XCTAssertEqual(vm.decisionSpeeches, 2)
        XCTAssertEqual(vm.totalSpeeches, 7)

        // CX compacted to only the 1 non-empty period (2 columns) and 1 non-blank row
        let cxPanel = vm.panels[0]
        XCTAssertTrue(cxPanel.isCrossEx)
        XCTAssertEqual(cxPanel.columns.count, 2)
        XCTAssertEqual(cxPanel.rows.count, 1)
        XCTAssertEqual(cxPanel.rows[0].originalRow, 3)
        XCTAssertEqual(cxPanel.rows[0].cells.map(\.text), ["2AC question", "2AC answer"])
        XCTAssertTrue(cxPanel.isAutoVisible)

        // Flow sheet 1 sliced to [2NR, 2AR] with blank rows stripped while keeping horizontal alignment
        let affPanel = vm.panels[1]
        XCTAssertEqual(affPanel.columns.map(\.header), ["2NR", "2AR"])
        XCTAssertEqual(affPanel.rows.count, 2)
        XCTAssertEqual(affPanel.rows[0].originalRow, 2)
        XCTAssertEqual(affPanel.rows[0].cells.map(\.text), ["2NR impact turn", "2AR defense"])
        XCTAssertEqual(affPanel.rows[1].originalRow, 5)
        XCTAssertEqual(affPanel.rows[1].cells.map(\.text), ["", "2AR overview"])
        XCTAssertTrue(affPanel.isVisible)

        // Quiet sheet auto-hides because nothing in [2NR, 2AR], but visibilityOverride forces visible
        let quietPanel = vm.panels[2]
        XCTAssertFalse(quietPanel.hasContent)
        XCTAssertFalse(quietPanel.isAutoVisible)
        XCTAssertTrue(quietPanel.isVisible)

        // Clamping decisionSpeeches out of range
        let clampedLow = DecisionBuilder.build(round: round, decisionSpeeches: 0)
        XCTAssertEqual(clampedLow.decisionSpeeches, 1)
        let clampedHigh = DecisionBuilder.build(round: round, decisionSpeeches: 99)
        XCTAssertEqual(clampedHigh.decisionSpeeches, 7)
    }

    func testDecisionBuilderEmptyCxShowsAllPeriodsAndHidesByDefault() {
        let round = FlowRound.makeNew(event: .policy, includeCrossEx: true)
        let vm = DecisionBuilder.build(round: round)
        let cxPanel = vm.panels[0]
        XCTAssertEqual(cxPanel.columns.count, 8) // All 4 policy CX periods x 2 columns
        XCTAssertFalse(cxPanel.hasContent)
        XCTAssertFalse(cxPanel.isVisible)
    }

    func testPrintDocumentBuilderTrimsTrailingEmptyRowsAndPreservesOverflowAndMeta() {
        var round = makeRichRound(event: .policy)
        // Add overflow column at col 8, intermediate blank row at row 2, content at row 3, trailing blank rows 4..6
        round.sheets[1].ensureSize(rows: 7, cols: 9)
        round.sheets[1].setText("Overflow note", at: 3, col: 8)
        round.sheets[1].setMeta(CellMeta(highlight: true, card: true), at: 3, col: 8)

        let doc = PrintDocumentBuilder.build(round: round, peerDisplayNames: ["peer_1": "Partner"])
        XCTAssertEqual(doc.voteLabel, "Aff")
        XCTAssertEqual(doc.rfd, round.scouting.decision?.rfd)
        XCTAssertEqual(doc.peerNotes, [PrintPeerNote(peerId: "peer_1", authorLabel: "Partner", body: "Agreed on framing.")])

        let affPrint = doc.sheets[1]
        // Trailing blank rows 4..6 trimmed; rows 0..3 preserved including intermediate blank row 2
        XCTAssertEqual(affPrint.rows.count, 4)
        XCTAssertEqual(affPrint.columns.count, 9) // 7 policy speeches + 2 overflow columns
        XCTAssertEqual(affPrint.rows[3].cells[8].text, "Overflow note")
        XCTAssertEqual(affPrint.rows[3].cells[8].meta.highlight, true)
        XCTAssertEqual(affPrint.rows[3].cells[8].meta.card, true)
    }

    // MARK: - Minimal ZIP Reader Helper for Verification

    private func parseZipArchive(_ data: Data) throws -> [String: Data] {
        let bytes = [UInt8](data)
        func readU16(_ offset: Int) -> UInt16 {
            UInt16(bytes[offset]) | (UInt16(bytes[offset + 1]) << 8)
        }
        func readU32(_ offset: Int) -> UInt32 {
            UInt32(bytes[offset])
                | (UInt32(bytes[offset + 1]) << 8)
                | (UInt32(bytes[offset + 2]) << 16)
                | (UInt32(bytes[offset + 3]) << 24)
        }

        // Locate End of Central Directory (0x06054b50)
        guard bytes.count >= 22 else {
            XCTFail("ZIP archive too small")
            return [:]
        }
        var eocdOffset: Int?
        for i in stride(from: bytes.count - 22, through: max(0, bytes.count - 65557), by: -1) {
            if readU32(i) == 0x06054b50 {
                eocdOffset = i
                break
            }
        }
        let eocd = try XCTUnwrap(eocdOffset, "Missing EOCD signature")
        let entryCount = Int(readU16(eocd + 10))
        var cdOffset = Int(readU32(eocd + 16))

        var result: [String: Data] = [:]
        for _ in 0..<entryCount {
            XCTAssertEqual(readU32(cdOffset), 0x02014b50, "Invalid central directory signature")
            let method = readU16(cdOffset + 10)
            XCTAssertEqual(method, 0, "Expected Store compression method 0")
            let expectedCRC = readU32(cdOffset + 16)
            let compSize = Int(readU32(cdOffset + 20))
            let uncompSize = Int(readU32(cdOffset + 24))
            XCTAssertEqual(compSize, uncompSize)
            let nameLen = Int(readU16(cdOffset + 28))
            let extraLen = Int(readU16(cdOffset + 30))
            let commentLen = Int(readU16(cdOffset + 32))
            let localOffset = Int(readU32(cdOffset + 42))

            let nameData = Data(bytes[(cdOffset + 46)..<(cdOffset + 46 + nameLen)])
            let name = try XCTUnwrap(String(data: nameData, encoding: .utf8))

            // Verify local file header
            XCTAssertEqual(readU32(localOffset), 0x04034b50, "Invalid local header signature for \(name)")
            let localNameLen = Int(readU16(localOffset + 26))
            let localExtraLen = Int(readU16(localOffset + 28))
            let contentStart = localOffset + 30 + localNameLen + localExtraLen
            let content = Data(bytes[contentStart..<(contentStart + compSize)])

            XCTAssertEqual(ZipWriter.crc32(content), expectedCRC, "CRC-32 mismatch for \(name)")
            result[name] = content

            cdOffset += 46 + nameLen + extraLen + commentLen
        }
        return result
    }
}
