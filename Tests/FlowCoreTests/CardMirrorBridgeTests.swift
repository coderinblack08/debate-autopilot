import XCTest
import Foundation
#if canImport(Darwin)
import Darwin
#elseif canImport(Glibc)
import Glibc
#endif
@testable import FlowCore

private final class LockedBox<Value>: @unchecked Sendable {
    private let lock = NSLock()
    private var value: Value

    init(_ value: Value) {
        self.value = value
    }

    func withLock<R>(_ body: (inout Value) -> R) -> R {
        lock.lock()
        defer { lock.unlock() }
        return body(&value)
    }
}

final class CardMirrorBridgeTests: XCTestCase {

    // MARK: - Helpers

    private func makeTempDir() throws -> URL {
        let dir = FileManager.default.temporaryDirectory
            .appendingPathComponent("flowcore-cardmirror-tests-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        addTeardownBlock {
            try? FileManager.default.removeItem(at: dir)
        }
        return dir
    }

    private func posixMode(of url: URL) throws -> UInt16 {
        var st = stat()
        guard stat(url.path, &st) == 0 else {
            throw POSIXError(POSIXErrorCode(rawValue: errno) ?? .ENOENT)
        }
        return UInt16(st.st_mode & 0o777)
    }

    // MARK: - 1. CardMirrorFlowPlanner Tests

    func testFlowPlannerColumnModeKindsAndCiteFolding() {
        let items: [BridgeFlowItem] = [
            BridgeFlowItem(kind: .pocket, text: "1AC", source: "tok_pocket", key: "k_pocket"),
            BridgeFlowItem(kind: .hat, text: "Advantage 1", source: "tok_hat", key: "k_hat"),
            BridgeFlowItem(kind: .block, text: "Warming", source: "tok_block", key: "k_block"),
            BridgeFlowItem(kind: .tag, text: "Emissions cause tipping points", source: "tok_tag1", key: "k_tag1"),
            BridgeFlowItem(kind: .cite, text: "IPCC 24", source: "tok_cite1", key: "k_cite1"),
            BridgeFlowItem(kind: .analytic, text: "Prefer recent modeling", source: "tok_an1", key: "k_an1"),
        ]

        let planned = CardMirrorFlowPlanner.planWrite(
            items: items,
            mode: .column,
            docTitle: "1AC Master",
            space: 2,
            spaceArguments: false
        )

        // 5 content cells (cite folded into tag) + 2 trailing blank cells
        XCTAssertEqual(planned.count, 7)

        XCTAssertEqual(planned[0].text, "1AC")
        XCTAssertEqual(planned[0].meta.bold, true)
        XCTAssertNil(planned[0].meta.card)
        XCTAssertEqual(planned[0].meta.source, CellSource(app: "cardmirror", token: "tok_pocket", key: "k_pocket", title: "1AC Master"))

        XCTAssertEqual(planned[1].text, "Advantage 1")
        XCTAssertEqual(planned[1].meta.bold, true)

        XCTAssertEqual(planned[2].text, "Warming")
        XCTAssertEqual(planned[2].meta.bold, true)

        // Tag with folded cite retains card=true and tag's provenance
        XCTAssertEqual(planned[3].text, "Emissions cause tipping points\nIPCC 24")
        XCTAssertEqual(planned[3].meta.card, true)
        XCTAssertNil(planned[3].meta.bold)
        XCTAssertEqual(planned[3].meta.source, CellSource(app: "cardmirror", token: "tok_tag1", key: "k_tag1", title: "1AC Master"))

        // Analytic is plain cell
        XCTAssertEqual(planned[4].text, "Prefer recent modeling")
        XCTAssertNil(planned[4].meta.bold)
        XCTAssertNil(planned[4].meta.card)
        XCTAssertEqual(planned[4].meta.source?.token, "tok_an1")

        // Trailing blank cells
        XCTAssertTrue(planned[5].isBlank)
        XCTAssertTrue(planned[6].isBlank)
    }

    func testFlowPlannerLeadingCiteIsPlainRow() {
        let items: [BridgeFlowItem] = [
            BridgeFlowItem(kind: .cite, text: "Smith 24", source: "tok_cite", key: "k_cite"),
            BridgeFlowItem(kind: .tag, text: "Next tag", source: "tok_tag", key: "k_tag"),
        ]

        let planned = CardMirrorFlowPlanner.planWrite(items: items, mode: .column, spaceArguments: true)
        XCTAssertEqual(planned.count, 3)
        XCTAssertEqual(planned[0].text, "Smith 24")
        XCTAssertNil(planned[0].meta.bold)
        XCTAssertNil(planned[0].meta.card)
        XCTAssertEqual(planned[0].meta.source?.token, "tok_cite")
        XCTAssertTrue(planned[1].isBlank)
        XCTAssertEqual(planned[2].text, "Next tag")
        XCTAssertEqual(planned[2].meta.card, true)
    }

    func testFlowPlannerSpaceArgumentsInsertsBlankBeforePendingHeadings() {
        let items: [BridgeFlowItem] = [
            BridgeFlowItem(kind: .block, text: "Block A", source: "t0"),
            BridgeFlowItem(kind: .tag, text: "Arg 1", source: "t1"),
            BridgeFlowItem(kind: .cite, text: "Author 23", source: "t2"),
            BridgeFlowItem(kind: .hat, text: "Hat B", source: "t3"),
            BridgeFlowItem(kind: .block, text: "Block B", source: "t4"),
            BridgeFlowItem(kind: .tag, text: "Arg 2", source: "t5"),
            BridgeFlowItem(kind: .cite, text: "Author 24", source: "t6"),
            BridgeFlowItem(kind: .analytic, text: "Analytic 3", source: "t7"),
        ]

        let planned = CardMirrorFlowPlanner.planWrite(items: items, mode: .column, spaceArguments: true)
        XCTAssertEqual(planned.map(\.text), [
            "Block A",
            "Arg 1\nAuthor 23",
            "",
            "Hat B",
            "Block B",
            "Arg 2\nAuthor 24",
            "",
            "Analytic 3",
        ])
        XCTAssertEqual(planned[3].meta.bold, true)
        XCTAssertEqual(planned[4].meta.bold, true)
        XCTAssertEqual(planned[5].meta.card, true)
    }

    func testFlowPlannerCellModeAndSpaceClamping() {
        let items: [BridgeFlowItem] = [
            BridgeFlowItem(kind: .block, text: "Heading", source: "tok_first", key: "k_first"),
            BridgeFlowItem(kind: .tag, text: "Tag line", source: "tok_second", key: "k_second"),
            BridgeFlowItem(kind: .cite, text: "Cite line", source: "tok_third", key: "k_third"),
        ]

        let clampedHigh = CardMirrorFlowPlanner.planWrite(
            items: items,
            mode: .cell,
            docTitle: "Blockfile",
            space: 99,
            spaceArguments: true
        )
        // 1 combined cell + 10 clamped blank cells
        XCTAssertEqual(clampedHigh.count, 11)
        XCTAssertEqual(clampedHigh[0].text, "Heading\nTag line\nCite line")
        XCTAssertNil(clampedHigh[0].meta.bold)
        XCTAssertNil(clampedHigh[0].meta.card)
        XCTAssertEqual(
            clampedHigh[0].meta.source,
            CellSource(app: "cardmirror", token: "tok_first", key: "k_first", title: "Blockfile")
        )
        XCTAssertTrue(clampedHigh.dropFirst().allSatisfy(\.isBlank))

        let clampedLow = CardMirrorFlowPlanner.planWrite(items: items, mode: .cell, space: -5)
        XCTAssertEqual(clampedLow.count, 1)

        XCTAssertTrue(CardMirrorFlowPlanner.planWrite(items: [], mode: .column, space: 3).isEmpty)
    }

    func testFlowPlannerApplyWriteWithInsertPaste() {
        var sheet = FlowSheet(title: "1.", group: .aff, order: 0)
        sheet.setText("Existing 0", at: 0, col: 0)
        sheet.setText("Existing 1", at: 1, col: 0)
        sheet.setMeta(CellMeta(highlight: true), at: 1, col: 0)
        sheet.setText("Adjacent Col", at: 1, col: 1)

        let planned = CardMirrorFlowPlanner.planWrite(
            items: [
                BridgeFlowItem(kind: .tag, text: "Inserted Tag", source: "tok_in"),
                BridgeFlowItem(kind: .cite, text: "Doe 25", source: "tok_c"),
            ],
            mode: .column,
            space: 1
        )
        let written = CardMirrorFlowPlanner.applyWrite(planned, to: &sheet, at: CellCoord(row: 1, col: 0), insertPaste: true)
        XCTAssertEqual(written, 2)

        XCTAssertEqual(sheet.text(at: 0, col: 0), "Existing 0")
        XCTAssertEqual(sheet.text(at: 1, col: 0), "Inserted Tag\nDoe 25")
        XCTAssertEqual(sheet.cellMeta(at: 1, col: 0).card, true)
        XCTAssertEqual(sheet.text(at: 2, col: 0), "")
        XCTAssertEqual(sheet.text(at: 3, col: 0), "Existing 1")
        XCTAssertEqual(sheet.cellMeta(at: 3, col: 0).highlight, true)
        // Adjacent speech column is untouched
        XCTAssertEqual(sheet.text(at: 1, col: 1), "Adjacent Col")
    }

    // MARK: - 2. CardMirrorSendPlanner & RevealMatcher Tests

    func testSendPlannerRowMajorFoldedCitesAndPositionalLinking() {
        var sheet = FlowSheet(title: "DA", group: .neg, order: 0)
        sheet.setText("Tag 1\nSmith 24", at: 0, col: 0) // 2 lines
        sheet.setText("Existing linked", at: 0, col: 1)  // 1 line, already has source
        let existingSource = CellSource(app: "cardmirror", token: "tok_keep", key: "k_keep", title: "Original")
        sheet.setMeta(CellMeta(source: existingSource), at: 0, col: 1)
        sheet.setText("", at: 1, col: 0)                 // empty -> skipped
        sheet.setText("Analytic 2", at: 1, col: 1)       // 1 line

        let range = CellRange(start: CellCoord(row: 0, col: 0), end: CellCoord(row: 1, col: 1))
        let plan = CardMirrorSendPlanner.planSend(from: sheet, range: range)

        XCTAssertEqual(plan.entries.count, 3)
        XCTAssertEqual(plan.entries[0].coord, CellCoord(row: 0, col: 0))
        XCTAssertEqual(plan.entries[0].lineCount, 2)
        XCTAssertEqual(plan.entries[1].coord, CellCoord(row: 0, col: 1))
        XCTAssertEqual(plan.entries[1].lineCount, 1)
        XCTAssertEqual(plan.entries[2].coord, CellCoord(row: 1, col: 1))
        XCTAssertEqual(plan.entries[2].lineCount, 1)
        XCTAssertEqual(plan.totalLines, 4)
        XCTAssertEqual(plan.text, "Tag 1\nSmith 24\nExisting linked\nAnalytic 2")

        // Body textType skips linking completely
        let bodyLinked = CardMirrorSendPlanner.linkSentCells(
            plan: plan,
            tokens: ["t0", "t1", "t2", "t3"],
            textType: .body,
            docTitle: "Doc",
            in: &sheet
        )
        XCTAssertEqual(bodyLinked, 0)
        XCTAssertNil(sheet.cellMeta(at: 0, col: 0).source)

        // Mismatched token count -> all-or-nothing (0 linked)
        let mismatchLinked = CardMirrorSendPlanner.linkSentCells(
            plan: plan,
            tokens: ["t0", "t1", "t2"],
            textType: .tag,
            docTitle: "Doc",
            in: &sheet
        )
        XCTAssertEqual(mismatchLinked, 0)
        XCTAssertNil(sheet.cellMeta(at: 0, col: 0).source)
        XCTAssertNil(sheet.cellMeta(at: 1, col: 1).source)

        // Exact token count -> links unlinked cells positionally, preserves existing provenance
        let linked = CardMirrorSendPlanner.linkSentCells(
            plan: plan,
            tokens: ["tok_tag1", "tok_cite1", "tok_ignored_existing", "tok_an2"],
            keys: ["k_tag1", "k_cite1", "k_existing", "k_an2"],
            textType: .tag,
            docTitle: "Speech Doc",
            in: &sheet
        )
        XCTAssertEqual(linked, 2)
        // Folded cite cell retains the FIRST line's token
        XCTAssertEqual(
            sheet.cellMeta(at: 0, col: 0).source,
            CellSource(app: "cardmirror", token: "tok_tag1", key: "k_tag1", title: "Speech Doc")
        )
        // Existing provenance is never overwritten
        XCTAssertEqual(sheet.cellMeta(at: 0, col: 1).source, existingSource)
        // Third cell receives token at offset 3 (2 + 1)
        XCTAssertEqual(
            sheet.cellMeta(at: 1, col: 1).source,
            CellSource(app: "cardmirror", token: "tok_an2", key: "k_an2", title: "Speech Doc")
        )
    }

    func testRevealMatcherFindsAcrossSheetsDeterministically() {
        var round = FlowRound.makeNew(event: .policy)
        let extra = SheetManager.addSheets(to: &round, side: .neg, count: 1, baseTitle: "Politics DA")
        let daId = extra[0].id
        if let idx = round.sheets.firstIndex(where: { $0.id == daId }) {
            round.sheets[idx].setText("Link card", at: 4, col: 1)
            round.sheets[idx].setMeta(
                CellMeta(source: CellSource(app: "cardmirror", token: "tok_p", key: "stable-key-42", title: "Neg")),
                at: 4,
                col: 1
            )
        }

        let match = CardMirrorRevealMatcher.find(key: "stable-key-42", in: round)
        XCTAssertEqual(match, RevealMatch(sheetId: daId, row: 4, col: 1))
        XCTAssertNil(CardMirrorRevealMatcher.find(key: "missing-key", in: round))
        XCTAssertNil(CardMirrorRevealMatcher.find(key: "", in: round))
    }

    // MARK: - 3. CardMirrorRouter Security & Routing Tests

    func testRouterSecurityRejectionsAndRoutes() throws {
        let validToken = "AbCdEf1234567890GhIjKlMn"
        let router = CardMirrorRouter(
            token: validToken,
            appVersion: "1.2.3",
            onFlow: { req in
                .ok(BridgeReplyBody(ok: true, written: req.items.count))
            },
            onReveal: { req in
                .ok(BridgeReplyBody(ok: true, matched: true, sheetId: "sheet_1", row: 2, col: 1))
            }
        )

        // 1. Origin / Referer rejected (case-insensitive)
        let originReq = HTTPRequest(
            method: "GET",
            target: "/ping",
            headers: ["X-Bridge-Token": validToken, "oRiGiN": "https://evil.example"]
        )
        XCTAssertEqual(router.handle(originReq), .unauthorized())

        let refererReq = HTTPRequest(
            method: "GET",
            target: "/ping",
            headers: ["X-Bridge-Token": validToken, "Referer": "http://127.0.0.1/page"]
        )
        XCTAssertEqual(router.handle(refererReq), .unauthorized())

        // 2. Host DNS rebinding defense
        for badHost in ["evil.com", "evil.com:8080", "127.0.0.1.evil.com", "localhost.evil.com", "127.0.0.1:99999", "0.0.0.0:8080"] {
            let req = HTTPRequest(
                method: "GET",
                target: "/ping",
                headers: ["X-Bridge-Token": validToken, "Host": badHost]
            )
            XCTAssertEqual(router.handle(req), .unauthorized(), "Expected 403 for Host: \(badHost)")
        }
        for goodHost in ["127.0.0.1", "127.0.0.1:41234", "localhost", "LOCALHOST:8080"] {
            let req = HTTPRequest(
                method: "GET",
                target: "/ping",
                headers: ["X-Bridge-Token": validToken, "Host": goodHost]
            )
            XCTAssertEqual(router.handle(req).status, 200, "Expected 200 for Host: \(goodHost)")
        }

        // 3. Invalid or missing token -> 403
        XCTAssertEqual(
            router.handle(HTTPRequest(method: "GET", target: "/ping", headers: ["X-Bridge-Token": "wrong"])),
            .unauthorized()
        )
        XCTAssertEqual(
            router.handle(HTTPRequest(method: "GET", target: "/ping", headers: [:])),
            .unauthorized()
        )

        // 4. Oversized body (> 4 MiB) -> 400
        let oversized = Data(repeating: 0x41, count: CardMirrorConstants.maxBodyBytes + 1)
        XCTAssertEqual(
            router.handle(HTTPRequest(method: "POST", target: "/flow", headers: ["X-Bridge-Token": validToken], body: oversized)),
            .badRequest()
        )

        // 5. Oversized items (> 512) -> 400
        let tooManyItems = (0..<(CardMirrorConstants.maxItems + 1)).map {
            BridgeFlowItem(kind: .analytic, text: "item \($0)")
        }
        let tooManyBody = try JSONEncoder().encode(BridgeFlowRequest(items: tooManyItems))
        XCTAssertEqual(
            router.handle(HTTPRequest(method: "POST", target: "/flow", headers: ["X-Bridge-Token": validToken], body: tooManyBody)),
            .badRequest()
        )

        // 6. GET /ping strips query string and returns exact identity
        let pingReply = router.handle(HTTPRequest(method: "GET", target: "/ping?t=123", headers: ["X-Bridge-Token": validToken]))
        XCTAssertEqual(pingReply.status, 200)
        XCTAssertEqual(pingReply.body, .ping(app: "debate-autopilot", appVersion: "1.2.3", schema: 1, kind: "flow"))

        // 7. POST /flow
        let flowBody = try JSONEncoder().encode(BridgeFlowRequest(items: [BridgeFlowItem(kind: .tag, text: "Card")]))
        let flowReply = router.handle(HTTPRequest(method: "POST", target: "/flow?v=1", headers: ["X-Bridge-Token": validToken], body: flowBody))
        XCTAssertEqual(flowReply.status, 200)
        XCTAssertEqual(flowReply.body.written, 1)

        // 8. POST /reveal
        let revealBody = try JSONEncoder().encode(BridgeRevealRequest(key: "k1"))
        let revealReply = router.handle(HTTPRequest(method: "POST", target: "/reveal", headers: ["X-Bridge-Token": validToken], body: revealBody))
        XCTAssertEqual(revealReply.status, 200)
        XCTAssertEqual(revealReply.body.matched, true)
        XCTAssertEqual(revealReply.body.sheetId, "sheet_1")

        // 9. Unknown route / wrong method -> 404 bad-request
        XCTAssertEqual(
            router.handle(HTTPRequest(method: "GET", target: "/unknown", headers: ["X-Bridge-Token": validToken])),
            .notFound()
        )
        XCTAssertEqual(
            router.handle(HTTPRequest(method: "POST", target: "/ping", headers: ["X-Bridge-Token": validToken])),
            .notFound()
        )
    }

    // MARK: - 4. Handshake Store Tests

    func testHandshakeStorePermissionsAndPeerFallback() throws {
        let baseDir = try makeTempDir()
        let bridgeDir = baseDir.appendingPathComponent("bridge-secure", isDirectory: true)
        let store = CardMirrorHandshakeStore(directory: bridgeDir)

        // Directory resolution respects CARDMIRROR_BRIDGE_DIR
        let resolved = CardMirrorHandshakeStore.defaultBridgeDirectory(environment: ["CARDMIRROR_BRIDGE_DIR": bridgeDir.path])
        XCTAssertEqual(resolved.path, bridgeDir.path)

        XCTAssertEqual(store.readPeer(), .notRegistered)

        try store.writeIdentity(appVersion: "1.0.0")
        try store.writeSession(port: 43210, token: "abcdefghijklmnopqrstuvwx")

        XCTAssertEqual(try posixMode(of: bridgeDir), 0o700)
        XCTAssertEqual(try posixMode(of: store.identityFileURL), 0o600)
        XCTAssertEqual(try posixMode(of: store.sessionFileURL), 0o600)

        // Identity persists when session is removed
        store.removeSession()
        XCTAssertTrue(FileManager.default.fileExists(atPath: store.identityFileURL.path))
        XCTAssertFalse(FileManager.default.fileExists(atPath: store.sessionFileURL.path))

        // Pre-split combined cardmirror.json fallback
        let combinedPeer = Data("{\"schema\":1,\"app\":\"cardmirror\",\"port\":55123,\"token\":\"legacyToken1234567890123\"}".utf8)
        try combinedPeer.write(to: store.peerIdentityFileURL)
        if case .running(let peer) = store.readPeer() {
            XCTAssertEqual(peer.port, 55123)
            XCTAssertEqual(peer.token, "legacyToken1234567890123")
        } else {
            XCTFail("Expected combined cardmirror.json fallback to succeed")
        }

        // Split cardmirror.json (no port) without session -> notRunning
        try Data("{\"schema\":1,\"app\":\"cardmirror\",\"appVersion\":\"2.0.0\"}".utf8).write(to: store.peerIdentityFileURL)
        XCTAssertEqual(store.readPeer(), .notRunning)

        // Split cardmirror.session.json -> running
        try Data("{\"port\":55999,\"token\":\"splitToken12345678901234\",\"pid\":999}".utf8).write(to: store.peerSessionFileURL)
        if case .running(let peer) = store.readPeer() {
            XCTAssertEqual(peer.port, 55999)
            XCTAssertEqual(peer.token, "splitToken12345678901234")
            XCTAssertEqual(peer.appVersion, "2.0.0")
        } else {
            XCTFail("Expected split peer session to succeed")
        }

        // Oversized (> 64 KiB) session file is ignored safely
        try Data(repeating: 0x20, count: CardMirrorConstants.maxHandshakeBytes + 100).write(to: store.peerSessionFileURL)
        XCTAssertEqual(store.readPeer(), .notRunning)
    }

    // MARK: - 5. Full Loopback HTTP Integration Tests

    func testLoopbackBridgeLifecycleInboundAndOutboundRPCs() throws {
        let dir = try makeTempDir()
        let store = CardMirrorHandshakeStore(directory: dir)
        let peerToken = "PeerTok12345678901234567"

        // Track requests received by our mock CardMirror server
        struct MockState {
            var captured: [(path: String, headers: [(name: String, value: String)], body: [String: Any])] = []
            var nextOverride: (status: Int, json: String)?
        }
        let mockState = LockedBox(MockState())

        let mockCardMirror = try LoopbackHTTPServer { req in
            let path = req.target.split(separator: "?", maxSplits: 1).first.map(String.init) ?? req.target
            let parsed = (try? JSONSerialization.jsonObject(with: req.body) as? [String: Any]) ?? [:]

            let override: (status: Int, json: String)? = mockState.withLock { state in
                state.captured.append((path: path, headers: req.headers, body: parsed))
                let pending = state.nextOverride
                state.nextOverride = nil
                return pending
            }

            guard req.firstHeader(named: "X-Bridge-Token") == peerToken,
                  req.firstHeader(named: "X-App-Id") == CardMirrorConstants.appId
            else {
                return HTTPResponse(status: 403, body: Data("{\"ok\":false,\"error\":\"unauthorized\"}".utf8))
            }

            if let override {
                return HTTPResponse(status: override.status, body: Data(override.json.utf8))
            }

            switch path {
            case "/jump":
                return HTTPResponse(status: 200, body: Data("{\"ok\":true}".utf8))
            case "/insert":
                return HTTPResponse(
                    status: 200,
                    body: Data("{\"ok\":true,\"sources\":[\"cm_tok_1\",\"cm_tok_2\",\"cm_tok_3\"],\"docTitle\":\"Aff Blocks\"}".utf8)
                )
            case "/replace":
                return HTTPResponse(
                    status: 200,
                    body: Data("{\"ok\":true,\"source\":\"cm_tok_replaced\",\"docTitle\":\"Aff Blocks\"}".utf8)
                )
            case "/insert-after":
                return HTTPResponse(
                    status: 200,
                    body: Data("{\"ok\":true,\"source\":\"cm_tok_inserted_mid\",\"key\":\"k_mid\",\"docTitle\":\"Aff Blocks\"}".utf8)
                )
            default:
                return HTTPResponse(status: 404, body: Data("{\"ok\":false,\"error\":\"not-found\"}".utf8))
            }
        }
        defer { mockCardMirror.stop() }

        let bridge = CardMirrorBridge(store: store, appVersion: "1.0.0", timeoutMs: 1500, pollInterval: 60.0)
        defer { bridge.shutdown() }

        // Disabled by default -> zero sockets, no session file
        XCTAssertFalse(bridge.isEnabled)
        XCTAssertFalse(bridge.isListening)
        XCTAssertFalse(FileManager.default.fileExists(atPath: store.sessionFileURL.path))

        // Enable while CardMirror is NOT registered yet -> identity written, still NOT listening
        bridge.setEnabled(true)
        XCTAssertTrue(FileManager.default.fileExists(atPath: store.identityFileURL.path))
        XCTAssertFalse(bridge.isListening)
        XCTAssertEqual(bridge.jump(source: "tok"), .transportError(.notRegistered))

        // Write CardMirror identity only (not running yet)
        try Data("{\"schema\":1,\"app\":\"cardmirror\"}".utf8).write(to: store.peerIdentityFileURL)
        bridge.refreshPeerState()
        XCTAssertFalse(bridge.isListening)
        XCTAssertEqual(bridge.jump(source: "tok"), .transportError(.notRunning))

        // Publish mock CardMirror session -> bridge lazily activates listener!
        let peerSessionJSON = "{\"port\":\(mockCardMirror.port),\"token\":\"\(peerToken)\",\"pid\":\(getpid())}"
        try Data(peerSessionJSON.utf8).write(to: store.peerSessionFileURL)
        bridge.refreshPeerState()

        XCTAssertTrue(bridge.isListening)
        let ourPort = try XCTUnwrap(bridge.listeningPort)
        let ourToken = try XCTUnwrap(bridge.activeToken)
        XCTAssertEqual(ourToken.count, 24)
        XCTAssertTrue(FileManager.default.fileExists(atPath: store.sessionFileURL.path))

        // Wire up inbound /flow & /reveal handlers backed by a live FlowRound
        let initialRound = FlowRound.makeNew(event: .policy)
        let flowSheetId = initialRound.flowSheets[0].id
        let roundBox = LockedBox(initialRound)

        bridge.setHandlers(
            onFlow: { req in
                let planned = CardMirrorFlowPlanner.planWrite(
                    items: req.items,
                    mode: req.effectiveMode,
                    docTitle: req.docTitle,
                    space: req.effectiveSpace,
                    spaceArguments: true
                )
                let written = roundBox.withLock { round -> Int in
                    guard let idx = round.sheets.firstIndex(where: { $0.id == flowSheetId }) else { return 0 }
                    return CardMirrorFlowPlanner.applyWrite(planned, to: &round.sheets[idx], at: CellCoord(row: 0, col: 0))
                }
                return .ok(BridgeReplyBody(ok: true, written: written))
            },
            onReveal: { req in
                let match = roundBox.withLock { round in
                    CardMirrorRevealMatcher.find(keys: req.effectiveKeys, in: round)
                }
                if let match {
                    return .ok(BridgeReplyBody(ok: true, matched: true, sheetId: match.sheetId, row: match.row, col: match.col))
                }
                return .ok(BridgeReplyBody(ok: true, matched: false))
            }
        )

        // Inbound TCP GET /ping
        let pingRes = try LoopbackHTTPClient.send(
            port: ourPort,
            method: "GET",
            path: "/ping",
            headers: [("X-Bridge-Token", ourToken)]
        ).get()
        XCTAssertEqual(pingRes.status, 200)
        let pingBody = try JSONDecoder().decode(BridgeReplyBody.self, from: pingRes.body)
        XCTAssertEqual(pingBody, .ping(app: "debate-autopilot", appVersion: "1.0.0", schema: 1, kind: "flow"))

        // Inbound TCP security rejection (Origin + bad Host)
        let originRes = try LoopbackHTTPClient.send(
            port: ourPort,
            method: "GET",
            path: "/ping",
            headers: [("X-Bridge-Token", ourToken), ("Origin", "https://attacker.test")]
        ).get()
        XCTAssertEqual(originRes.status, 403)

        let hostRes = try LoopbackHTTPClient.send(
            port: ourPort,
            method: "GET",
            path: "/ping",
            headers: [("Host", "rebind.attacker.test"), ("X-Bridge-Token", ourToken)]
        ).get()
        XCTAssertEqual(hostRes.status, 403)

        // Inbound TCP POST /flow
        let flowReq = BridgeFlowRequest(
            items: [
                BridgeFlowItem(kind: .tag, text: "Plan solves warming", source: "tok_in_1", key: "key_in_1"),
                BridgeFlowItem(kind: .cite, text: "Jones 25", source: "tok_in_c", key: "key_in_c"),
                BridgeFlowItem(kind: .analytic, text: "Outweighs on magnitude", source: "tok_in_2", key: "key_in_2"),
            ],
            mode: .column,
            docTitle: "1AC",
            space: 0
        )
        let flowRes = try LoopbackHTTPClient.postJSON(
            port: ourPort,
            path: "/flow",
            token: ourToken,
            body: JSONEncoder().encode(flowReq)
        ).get()
        XCTAssertEqual(flowRes.status, 200)
        let flowReply = try JSONDecoder().decode(BridgeReplyBody.self, from: flowRes.body)
        XCTAssertEqual(flowReply.written, 3) // tag+cite, blank (spaceArguments), analytic

        // Inbound TCP POST /reveal matching the cell written by /flow
        let revealRes = try LoopbackHTTPClient.postJSON(
            port: ourPort,
            path: "/reveal",
            token: ourToken,
            body: JSONEncoder().encode(BridgeRevealRequest(key: "key_in_2"))
        ).get()
        XCTAssertEqual(revealRes.status, 200)
        let revealReply = try JSONDecoder().decode(BridgeReplyBody.self, from: revealRes.body)
        XCTAssertEqual(revealReply.matched, true)
        XCTAssertEqual(revealReply.sheetId, flowSheetId)
        XCTAssertEqual(revealReply.row, 2)
        XCTAssertEqual(revealReply.col, 0)

        // Outbound TCP POST /jump
        XCTAssertEqual(bridge.jump(source: "tok_in_1"), .ok(CardMirrorSuccessPayload()))

        // Outbound TCP POST /insert
        let insertResult = bridge.sendToDoc(text: "Line 1\nCite 1\nLine 2", textType: .tag)
        XCTAssertEqual(
            insertResult,
            .ok(CardMirrorSuccessPayload(sources: ["cm_tok_1", "cm_tok_2", "cm_tok_3"], docTitle: "Aff Blocks"))
        )

        // Verify exact wire payload sent to /insert
        let lastInsert = mockState.withLock { $0.captured.last }
        XCTAssertEqual(lastInsert?.path, "/insert")
        XCTAssertEqual(lastInsert?.body["role"] as? String, "tag")
        XCTAssertEqual(lastInsert?.body["newParagraph"] as? Bool, true)
        XCTAssertEqual(lastInsert?.body["omitted"] as? Bool, false)

        // Outbound TCP 4xx refusal body preservation (doc-not-open, no-consent) and pending approval
        mockState.withLock { $0.nextOverride = (409, "{\"ok\":false,\"error\":\"doc-not-open\",\"message\":\"Open a doc\"}") }
        XCTAssertEqual(
            bridge.jump(source: "tok_in_1"),
            .refused(code: "doc-not-open", status: 409, message: "Open a doc")
        )

        mockState.withLock { $0.nextOverride = (403, "{\"ok\":false,\"error\":\"no-consent\"}") }
        XCTAssertEqual(
            bridge.jump(source: "tok_in_1"),
            .refused(code: "no-consent", status: 403, message: nil)
        )

        mockState.withLock { $0.nextOverride = (202, "{\"ok\":false,\"pending\":true,\"message\":\"Waiting for approval\"}") }
        XCTAssertEqual(
            bridge.jump(source: "tok_in_1"),
            .pending(message: "Waiting for approval")
        )

        // PushEditsController over real TCP (/replace + mid-run /insert-after)
        var sheet = FlowSheet(id: "s1", title: "1.", group: .aff, order: 0)
        sheet.setText("First arg\nAuthor 24", at: 0, col: 0)
        sheet.setMeta(CellMeta(source: CellSource(app: "cardmirror", token: "tok_row0", key: "k0", title: "1AC")), at: 0, col: 0)
        sheet.setText("", at: 1, col: 0) // unlinked slot bounded by row 0 & row 2
        sheet.setText("Second arg", at: 2, col: 0)
        sheet.setMeta(CellMeta(source: CellSource(app: "cardmirror", token: "tok_row2", key: "k2", title: "1AC")), at: 2, col: 0)

        let pushController = PushEditsController(client: bridge, isEnabled: true)

        // First-line edit on linked row 0 -> calls /replace over TCP and updates token
        sheet.setText("Updated first arg\nAuthor 24", at: 0, col: 0)
        let replaceOutcome = pushController.handleSettledEdit(
            PushEditRequest(
                sheetId: "s1",
                coord: CellCoord(row: 0, col: 0),
                previousText: "First arg\nAuthor 24",
                newText: "Updated first arg\nAuthor 24"
            ),
            in: &sheet
        )
        if case .replaced(let updated) = replaceOutcome {
            XCTAssertEqual(updated.token, "cm_tok_replaced")
            XCTAssertEqual(sheet.cellMeta(at: 0, col: 0).source?.token, "cm_tok_replaced")
        } else {
            XCTFail("Expected .replaced, got \(replaceOutcome)")
        }

        // Mid-run insert into unlinked row 1 bounded above (row 0) & below (row 2) -> calls /insert-after over TCP!
        sheet.setText("Mid-run argument", at: 1, col: 0)
        let insertOutcome = pushController.handleSettledEdit(
            PushEditRequest(
                sheetId: "s1",
                coord: CellCoord(row: 1, col: 0),
                previousText: "",
                newText: "Mid-run argument"
            ),
            in: &sheet
        )
        if case .inserted(let linkedSource) = insertOutcome {
            XCTAssertEqual(linkedSource.token, "cm_tok_inserted_mid")
            XCTAssertEqual(linkedSource.key, "k_mid")
            XCTAssertEqual(sheet.cellMeta(at: 1, col: 0).source?.token, "cm_tok_inserted_mid")
        } else {
            XCTFail("Expected .inserted, got \(insertOutcome)")
        }

        // Verify /insert-after received row 0's updated token as aboveToken
        let lastInsertAfter = mockState.withLock { $0.captured.last }
        XCTAssertEqual(lastInsertAfter?.path, "/insert-after")
        XCTAssertEqual(lastInsertAfter?.body["source"] as? String, "cm_tok_replaced")
        XCTAssertEqual(lastInsertAfter?.body["text"] as? String, "Mid-run argument")

        // When CardMirror session disappears, bridge tears down cleanly while keeping identity file
        _ = unlink(store.peerSessionFileURL.path)
        bridge.refreshPeerState()
        XCTAssertFalse(bridge.isListening)
        XCTAssertFalse(FileManager.default.fileExists(atPath: store.sessionFileURL.path))
        XCTAssertTrue(FileManager.default.fileExists(atPath: store.identityFileURL.path))
    }

    // MARK: - 6. Timeout, PushEdits Guards, Suppression & Session-Once Notifications

    func testLoopbackClientTimeoutClassification() throws {
        let dir = try makeTempDir()
        let store = CardMirrorHandshakeStore(directory: dir)
        let peerToken = "TimeoutToken123456789012"

        let slowServer = try LoopbackHTTPServer(connectionTimeoutMs: 1000) { _ in
            Thread.sleep(forTimeInterval: 0.35)
            return HTTPResponse(status: 200, body: Data("{\"ok\":true}".utf8))
        }
        defer { slowServer.stop() }

        try Data("{\"port\":\(slowServer.port),\"token\":\"\(peerToken)\",\"pid\":\(getpid())}".utf8)
            .write(to: store.peerSessionFileURL)

        let bridge = CardMirrorBridge(store: store, timeoutMs: 80, pollInterval: 60.0)
        defer { bridge.shutdown() }
        bridge.setEnabled(true)

        XCTAssertEqual(bridge.jump(source: "tok"), .transportError(.timeout))
    }

    func testPushEditsGuardsTimeoutDedupAndSessionOnceNotifications() {
        final class StubClient: CardMirrorBridgeClient, @unchecked Sendable {
            private let lock = NSLock()
            var replaceCalls: [(String, String)] = []
            var insertAfterCalls: [(String, String)] = []
            var nextReplaceResult: CardMirrorCallResult = .ok(CardMirrorSuccessPayload(source: "new_tok"))
            var nextInsertAfterResult: CardMirrorCallResult = .ok(CardMirrorSuccessPayload(source: "ins_tok"))

            func jump(source token: String) -> CardMirrorCallResult { .ok(CardMirrorSuccessPayload()) }
            func sendToDoc(text: String, textType: CardMirrorTextType, newParagraph: Bool, omitted: Bool) -> CardMirrorCallResult {
                .ok(CardMirrorSuccessPayload())
            }
            func replace(source token: String, text: String) -> CardMirrorCallResult {
                lock.lock()
                replaceCalls.append((token, text))
                let res = nextReplaceResult
                lock.unlock()
                return res
            }
            func insertAfter(source aboveToken: String, text: String) -> CardMirrorCallResult {
                lock.lock()
                insertAfterCalls.append((aboveToken, text))
                let res = nextInsertAfterResult
                lock.unlock()
                return res
            }
        }

        let stub = StubClient()
        let notifiedReasons = LockedBox<[String]>([])
        let controller = PushEditsController(client: stub, isEnabled: false) { reason, _ in
            notifiedReasons.withLock { $0.append(reason) }
        }

        var sheet = FlowSheet(id: "s1", title: "1.", group: .aff, order: 0)
        sheet.setText("Tag 0\nCite 0", at: 0, col: 0)
        sheet.setMeta(CellMeta(source: CellSource(app: "cardmirror", token: "t0")), at: 0, col: 0)
        sheet.setText("", at: 1, col: 0)
        sheet.setText("Tag 2", at: 2, col: 0)
        sheet.setMeta(CellMeta(source: CellSource(app: "cardmirror", token: "t2")), at: 2, col: 0)

        // Disabled by default -> ignored
        XCTAssertEqual(
            controller.handleSettledEdit(
                PushEditRequest(sheetId: "s1", coord: CellCoord(row: 0, col: 0), previousText: "Tag 0\nCite 0", newText: "Changed\nCite 0"),
                in: &sheet
            ),
            .ignored
        )
        XCTAssertTrue(stub.replaceCalls.isEmpty)

        controller.isEnabled = true

        // Emptied cell -> never pushed
        XCTAssertEqual(
            controller.handleSettledEdit(
                PushEditRequest(sheetId: "s1", coord: CellCoord(row: 0, col: 0), previousText: "Tag 0\nCite 0", newText: "   "),
                in: &sheet
            ),
            .ignored
        )

        // Foreign cell, remote peer write, structured grid shift -> never pushed
        XCTAssertEqual(
            controller.handleSettledEdit(
                PushEditRequest(sheetId: "s1", coord: CellCoord(row: 0, col: 0), previousText: "Tag 0", newText: "Edited", isForeignCell: true),
                in: &sheet
            ),
            .ignored
        )
        XCTAssertEqual(
            controller.handleSettledEdit(
                PushEditRequest(sheetId: "s1", coord: CellCoord(row: 0, col: 0), previousText: "Tag 0", newText: "Edited", origin: .remotePeer),
                in: &sheet
            ),
            .ignored
        )
        XCTAssertEqual(
            controller.handleSettledEdit(
                PushEditRequest(sheetId: "s1", coord: CellCoord(row: 0, col: 0), previousText: "Tag 0", newText: "Edited", origin: .structuredGridShift),
                in: &sheet
            ),
            .ignored
        )

        // Second-line-only edit (first line unchanged) -> ignored
        XCTAssertEqual(
            controller.handleSettledEdit(
                PushEditRequest(sheetId: "s1", coord: CellCoord(row: 0, col: 0), previousText: "Tag 0\nCite 0", newText: "Tag 0\nUpdated Cite"),
                in: &sheet
            ),
            .ignored
        )
        XCTAssertTrue(stub.replaceCalls.isEmpty)

        // Unbounded cell (row 3 has linked cell above at row 2, but blank below at row 4) -> ignored
        sheet.setText("Trailing note", at: 3, col: 0)
        XCTAssertEqual(
            controller.handleSettledEdit(
                PushEditRequest(sheetId: "s1", coord: CellCoord(row: 3, col: 0), previousText: "", newText: "Trailing note"),
                in: &sheet
            ),
            .ignored
        )
        XCTAssertTrue(stub.insertAfterCalls.isEmpty)

        // Mid-run insert times out -> fails + notifies once + suppresses subsequent retries on same cell for the session
        stub.nextInsertAfterResult = .transportError(.timeout)
        sheet.setText("Inserted once", at: 1, col: 0)
        let timeoutOutcome = controller.handleSettledEdit(
            PushEditRequest(sheetId: "s1", coord: CellCoord(row: 1, col: 0), previousText: "", newText: "Inserted once"),
            in: &sheet
        )
        XCTAssertEqual(timeoutOutcome, .failed(reason: "timeout", notified: true, result: .transportError(.timeout)))
        XCTAssertEqual(stub.insertAfterCalls.count, 1)

        // Retrying edit on same unlinked cell is suppressed (zero extra network calls -> avoids duplicates!)
        stub.nextInsertAfterResult = .ok(CardMirrorSuccessPayload(source: "should_not_be_called"))
        let retryOutcome = controller.handleSettledEdit(
            PushEditRequest(sheetId: "s1", coord: CellCoord(row: 1, col: 0), previousText: "Inserted once", newText: "Inserted retry"),
            in: &sheet
        )
        XCTAssertEqual(retryOutcome, .suppressed)
        XCTAssertEqual(stub.insertAfterCalls.count, 1)

        // Distinct failure reasons notify at most ONCE per session
        stub.nextReplaceResult = .refused(code: "doc-not-open", status: 409)
        let f1 = controller.handleSettledEdit(
            PushEditRequest(sheetId: "s1", coord: CellCoord(row: 0, col: 0), previousText: "Tag 0", newText: "Edit A"),
            in: &sheet
        )
        let f2 = controller.handleSettledEdit(
            PushEditRequest(sheetId: "s1", coord: CellCoord(row: 0, col: 0), previousText: "Edit A", newText: "Edit B"),
            in: &sheet
        )
        XCTAssertEqual(f1, .failed(reason: "doc-not-open", notified: true, result: .refused(code: "doc-not-open", status: 409)))
        XCTAssertEqual(f2, .failed(reason: "doc-not-open", notified: false, result: .refused(code: "doc-not-open", status: 409)))

        stub.nextReplaceResult = .refused(code: "no-consent", status: 403)
        let f3 = controller.handleSettledEdit(
            PushEditRequest(sheetId: "s1", coord: CellCoord(row: 0, col: 0), previousText: "Edit B", newText: "Edit C"),
            in: &sheet
        )
        XCTAssertEqual(f3, .failed(reason: "no-consent", notified: true, result: .refused(code: "no-consent", status: 403)))

        let recorded = notifiedReasons.withLock { $0 }
        XCTAssertEqual(recorded, ["timeout", "doc-not-open", "no-consent"])
    }
}
