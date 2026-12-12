import XCTest
@testable import FlowCore

final class CollabCRDTTests: XCTestCase {

    // MARK: - 1. HLC Ordering & Clock Merge

    func testHLCOrderingTickAndMerge() {
        var clockA = HLC(wallMs: 1_000, logical: 0, actor: "actor-a")
        var clockB = HLC(wallMs: 1_000, logical: 0, actor: "actor-b")

        // Actor tie-break when wall and logical match
        XCTAssertLessThan(clockA, clockB)

        // Tick with same or earlier wallMs increments logical
        let t1 = clockA.tick(nowMs: 1_000)
        XCTAssertEqual(t1, HLC(wallMs: 1_000, logical: 1, actor: "actor-a"))
        XCTAssertGreaterThan(t1, clockB)

        let t2 = clockA.tick(nowMs: 900)
        XCTAssertEqual(t2, HLC(wallMs: 1_000, logical: 2, actor: "actor-a"))

        // Tick with newer wallMs resets logical to 0
        let t3 = clockA.tick(nowMs: 1_500)
        XCTAssertEqual(t3, HLC(wallMs: 1_500, logical: 0, actor: "actor-a"))

        // Merge remote clock ahead of local wall clock
        let m1 = clockB.merge(remote: t3, nowMs: 1_200)
        XCTAssertEqual(m1, HLC(wallMs: 1_500, logical: 1, actor: "actor-b"))
        XCTAssertGreaterThan(m1, t3)

        // Merge when both wallMs equal local nowMs
        let m2 = clockA.merge(remote: m1, nowMs: 1_500)
        XCTAssertEqual(m2, HLC(wallMs: 1_500, logical: 2, actor: "actor-a"))
        XCTAssertGreaterThan(m2, m1)

        // Merge when physical wall clock is strictly ahead of both
        let m3 = clockB.merge(remote: m2, nowMs: 2_000)
        XCTAssertEqual(m3, HLC(wallMs: 2_000, logical: 0, actor: "actor-b"))
    }

    // MARK: - 2. Fractional Indexing & Concurrent Column Inserts

    func testFractionalRankOrderingAndDenseInserts() {
        let initial = FractionalRank.generateInitialRanks(count: 25)
        XCTAssertEqual(initial.count, 25)
        for i in 1..<initial.count {
            XCTAssertLessThan(initial[i - 1], initial[i])
        }

        // Repeated head insertions
        var head = initial.first!
        for _ in 0..<60 {
            let nextHead = FractionalRank.between(nil, head)
            XCTAssertLessThan(nextHead, head)
            XCTAssertFalse(nextHead.hasSuffix("0"))
            head = nextHead
        }

        // Repeated tail insertions
        var tail = initial.last!
        for _ in 0..<60 {
            let nextTail = FractionalRank.between(tail, nil)
            XCTAssertGreaterThan(nextTail, tail)
            XCTAssertFalse(nextTail.hasSuffix("0"))
            tail = nextTail
        }

        // Repeated midpoint insertions between adjacent ranks
        var lo = initial[5]
        let hi = initial[6]
        for _ in 0..<60 {
            let mid = FractionalRank.between(lo, hi)
            XCTAssertGreaterThan(mid, lo)
            XCTAssertLessThan(mid, hi)
            lo = mid
        }
    }

    func testConcurrentInsertsInSameColumnConvergeDeterministically() {
        var round = FlowRound.makeNew(event: .policy)
        let sheetId = round.flowSheets[0].id
        round.sheets[0].setText("Top", at: 0, col: 0)
        round.sheets[0].setText("Bottom", at: 1, col: 0)

        let base = CollabDoc.seed(from: round, actor: "host")
        var replicaA = base
        var replicaB = base

        // Both Alice and Bob concurrently insert at row 1 (between "Top" and "Bottom")
        let cellA = replicaA.insertCell(
            sheetId: sheetId, col: 0, atRow: 1, text: "Alice insert",
            actor: "alice", stamp: HLC(wallMs: 2_000, logical: 0, actor: "alice"), id: "cell-a"
        )
        let cellB = replicaB.insertCell(
            sheetId: sheetId, col: 0, atRow: 1, text: "Bob insert",
            actor: "bob", stamp: HLC(wallMs: 2_000, logical: 0, actor: "bob"), id: "cell-b"
        )
        // Same rank computed concurrently, tie-broken deterministically by creatorActor ("alice" < "bob")
        XCTAssertEqual(cellA?.rank, cellB?.rank)

        let ab = replicaA.merge(remote: replicaB, localActor: "alice", peerName: "Bob").doc
        let ba = replicaB.merge(remote: replicaA, localActor: "bob", peerName: "Alice").doc
        XCTAssertEqual(ab, ba)

        let projectedA = ab.project(localActor: "alice")
        let projectedB = ba.project(localActor: "bob")
        let textsA = projectedA.flowSheets[0].data.map { $0[0] ?? "" }
        let textsB = projectedB.flowSheets[0].data.map { $0[0] ?? "" }
        XCTAssertEqual(textsA, ["Top", "Alice insert", "Bob insert", "Bottom"])
        XCTAssertEqual(textsA, textsB)
    }

    // MARK: - 3. Independent Text & Meta Concurrent Merge + Foreign Source Tracking

    func testIndependentTextAndMetaMergeWithoutClobber() {
        var round = FlowRound.makeNew(event: .policy)
        let sheetId = round.flowSheets[0].id
        round.sheets[0].setText("Initial arg", at: 0, col: 0)
        round.sheets[0].setMeta(
            CellMeta(card: true, source: CellSource(app: "CardMirror", token: "tok-1", key: "k1", title: "Aff 1AC")),
            at: 0,
            col: 0
        )

        let base = CollabDoc.seed(from: round, actor: "alice")
        var replicaA = base
        var replicaB = base

        // Alice updates text only
        replicaA.setCellText(
            sheetId: sheetId, row: 0, col: 0, text: "Updated argument text",
            actor: "alice", stamp: HLC(wallMs: 5_000, logical: 0, actor: "alice")
        )
        // Bob concurrently toggles bold & highlight while preserving source
        var bobMeta = base.cellAt(sheetId: sheetId, row: 0, col: 0)?.meta.value ?? CellMeta()
        bobMeta.bold = true
        bobMeta.highlight = true
        replicaB.setCellMeta(
            sheetId: sheetId, row: 0, col: 0, meta: bobMeta,
            actor: "bob", stamp: HLC(wallMs: 5_000, logical: 0, actor: "bob")
        )

        let mergedAB = replicaA.merge(remote: replicaB, localActor: "alice", peerName: "Bob").doc
        let mergedBA = replicaB.merge(remote: replicaA, localActor: "bob", peerName: "Alice").doc
        XCTAssertEqual(mergedAB, mergedBA)

        let projected = mergedAB.project(localActor: "alice")
        XCTAssertEqual(projected.flowSheets[0].text(at: 0, col: 0), "Updated argument text")
        let meta = projected.flowSheets[0].cellMeta(at: 0, col: 0)
        XCTAssertEqual(meta.bold, true)
        XCTAssertEqual(meta.highlight, true)
        XCTAssertEqual(meta.card, true)
        XCTAssertEqual(meta.source?.token, "tok-1")

        // Source owner stayed "alice" even after Bob toggled bold/highlight!
        XCTAssertFalse(mergedAB.isForeignSource(sheetId: sheetId, row: 0, col: 0, localActor: "alice"))
        XCTAssertTrue(mergedBA.isForeignSource(sheetId: sheetId, row: 0, col: 0, localActor: "bob"))
    }

    // MARK: - 4. Delete-Wins Tombstones & Explicit Loss Reporting

    func testDeleteWinsAndExplicitLossNotifications() {
        var round = FlowRound.makeNew(event: .policy)
        let sheetId = round.flowSheets[0].id
        round.sheets[0].setText("Seeded contention 1", at: 0, col: 0)
        round.sheets[0].setText("Seeded contention 2", at: 1, col: 0)

        let base = CollabDoc.seed(from: round, actor: "alice")
        var replicaA = base
        var replicaB = base

        // Alice edits row 0 concurrently while Bob deletes row 0
        replicaA.setCellText(
            sheetId: sheetId, row: 0, col: 0, text: "Alice crucial impact turn",
            actor: "alice", stamp: HLC(wallMs: 6_000, logical: 0, actor: "alice")
        )
        XCTAssertTrue(replicaB.deleteCell(sheetId: sheetId, row: 0, col: 0, stamp: HLC(wallMs: 5_500, logical: 0, actor: "bob")))

        // Single loss: delete-wins even though Alice's text stamp (6000) is newer than Bob's delete stamp (5500)!
        let singleMerge = replicaA.merge(remote: replicaB, localActor: "alice", peerName: "Bob")
        XCTAssertEqual(singleMerge.losses.count, 1)
        XCTAssertEqual(singleMerge.losses[0].text, "Alice crucial impact turn")
        XCTAssertEqual(singleMerge.losses[0].deletedByActor, "bob")

        let singleNote = CollabDoc.formatLossNotification(losses: singleMerge.losses, peerName: "Bob")
        XCTAssertNotNil(singleNote)
        XCTAssertTrue(singleNote!.contains("Bob"))
        XCTAssertTrue(singleNote!.contains("Alice crucial impact turn"))

        // Deleted cell does not resurrect; row 1 shifts to row 0 cleanly.
        let projected = singleMerge.doc.project(localActor: "alice")
        XCTAssertEqual(projected.flowSheets[0].text(at: 0, col: 0), "Seeded contention 2")
        XCTAssertEqual(projected.flowSheets[0].rowCount, 1)

        // Multiple losses: Bob deletes BOTH seeded cells
        var replicaB2 = base
        XCTAssertTrue(replicaB2.deleteCell(sheetId: sheetId, row: 0, col: 0, stamp: HLC(wallMs: 5_500, logical: 0, actor: "bob")))
        XCTAssertTrue(replicaB2.deleteCell(sheetId: sheetId, row: 0, col: 0, stamp: HLC(wallMs: 5_501, logical: 0, actor: "bob")))

        let multiMerge = base.merge(remote: replicaB2, localActor: "alice", peerName: "Bob")
        XCTAssertEqual(multiMerge.losses.count, 2)
        let multiNote = CollabDoc.formatLossNotification(losses: multiMerge.losses, peerName: "Bob")
        XCTAssertEqual(multiNote, "Bob deleted 2 cells containing your text.")

        // Alice deleting her OWN seeded cell should NOT falsely report loss on Bob's replica
        var replicaADeletesOwn = base
        XCTAssertTrue(replicaADeletesOwn.deleteCell(sheetId: sheetId, row: 0, col: 0, stamp: HLC(wallMs: 5_500, logical: 0, actor: "alice")))
        let bobMerge = base.merge(remote: replicaADeletesOwn, localActor: "bob", peerName: "Alice")
        XCTAssertTrue(bobMerge.losses.isEmpty)
    }

    // MARK: - 5. Unknown Future Leaf-Path Preservation & Asymmetric Peer Notes

    func testUnknownFutureFieldsAndAsymmetricPeerNotes() throws {
        var round = FlowRound.makeNew(event: .policy)
        round.scouting.decision = Decision(vote: .aff, rfd: "Alice initial RFD", peerNotes: nil)
        let sheetId = round.flowSheets[0].id

        var docA = CollabDoc.seed(from: round, actor: "alice")
        var docB = docA

        // Future client B writes unknown leaf paths on round and sheet
        let futureStamp = HLC(wallMs: 8_000, logical: 0, actor: "bob")
        docB.setRoundField("future.v4.judgePanel", value: .array([.string("Judge 1"), .int(3)]), stamp: futureStamp)
        docB.setSheetField(sheetId: sheetId, field: "future.tabAccent", value: .object(["hex": .string("#ff00aa")]), stamp: futureStamp)

        // Asymmetric RFDs: Alice and Bob write their own RFDs independently
        docA.setLocalRFD("Alice final RFD: Aff wins framework.", actor: "alice", stamp: HLC(wallMs: 8_100, logical: 0, actor: "alice"))
        docB.setLocalRFD("Bob final RFD: Neg wins DA.", actor: "bob", stamp: HLC(wallMs: 8_100, logical: 0, actor: "bob"))

        let mergedForA = docA.merge(remote: docB, localActor: "alice", peerName: "Bob").doc
        let mergedForB = docB.merge(remote: docA, localActor: "bob", peerName: "Alice").doc
        XCTAssertEqual(mergedForA, mergedForB)

        // Unknown fields survive merge AND JSON Codable round-trip!
        let encoded = try JSONEncoder().encode(mergedForA)
        let decoded = try JSONDecoder().decode(CollabDoc.self, from: encoded)
        XCTAssertEqual(decoded.roundFields["future.v4.judgePanel"]?.value, .array([.string("Judge 1"), .int(3)]))
        XCTAssertEqual(decoded.sheets[sheetId]?.fields["future.tabAccent"]?.value, .object(["hex": .string("#ff00aa")]))

        // Asymmetric projection: each peer sees their own RFD in `decision.rfd` and partner's in `peerNotes`!
        let roundForAlice = decoded.project(localActor: "alice")
        XCTAssertEqual(roundForAlice.scouting.decision?.rfd, "Alice final RFD: Aff wins framework.")
        XCTAssertEqual(roundForAlice.scouting.decision?.peerNotes, ["bob": "Bob final RFD: Neg wins DA."])

        let roundForBob = decoded.project(localActor: "bob")
        XCTAssertEqual(roundForBob.scouting.decision?.rfd, "Bob final RFD: Neg wins DA.")
        XCTAssertEqual(roundForBob.scouting.decision?.peerNotes, ["alice": "Alice final RFD: Aff wins framework."])
    }

    func testProjectionRespectsMaxBytesBudget() throws {
        let round = FlowRound.makeNew(event: .policy)
        let sheetId = round.flowSheets[0].id
        var doc = CollabDoc.seed(from: round, actor: "alice")
        let payload = String(repeating: "argument ", count: 50)
        for r in 0..<20 {
            doc.setCellText(
                sheetId: sheetId, row: r, col: 0, text: "\(r): \(payload)",
                actor: "alice", stamp: HLC(wallMs: 1_000 + Int64(r), logical: 0, actor: "alice")
            )
        }

        let limit = 1_500
        let budgeted = doc.project(localActor: "alice", maxBytes: limit)
        let encoded = try JSONEncoder().encode(budgeted)
        XCTAssertLessThanOrEqual(encoded.count, limit)
    }

    // MARK: - 6. Presence TTL, Viewer Filtering & Soft Cell Locking

    func testPresenceTTLExpirationViewerFilterAndSoftLock() {
        var tracker = PresenceTracker(ttlMs: 15_000)
        let coord = CellCoord(row: 2, col: 1)

        // Editor passively hovering on coord
        tracker.update(PeerPresence(
            endpointId: "ed-1", displayName: "Editor 1", role: .editor,
            sheetId: "s1", coord: coord, isEditing: false, updatedAtMs: 10_000
        ))
        // Viewer hovering on same coord (even if isEditing was requested, viewer cannot edit)
        tracker.update(PeerPresence(
            endpointId: "vw-1", displayName: "Viewer 1", role: .viewer,
            sheetId: "s1", coord: coord, isEditing: true, updatedAtMs: 12_000
        ))

        // Passive cursor presence does NOT create a soft lock
        XCTAssertNil(tracker.softLockOwner(sheetId: "s1", coord: coord, nowMs: 12_500))

        // Viewer filtering via showViewers
        XCTAssertEqual(tracker.activePeers(showViewers: true, nowMs: 12_500).map(\.endpointId), ["ed-1", "vw-1"])
        XCTAssertEqual(tracker.activePeers(showViewers: false, nowMs: 12_500).map(\.endpointId), ["ed-1"])

        // Editor opens cell editor -> soft lock engages
        tracker.update(PeerPresence(
            endpointId: "ed-1", displayName: "Editor 1", role: .editor,
            sheetId: "s1", coord: coord, isEditing: true, updatedAtMs: 13_000
        ))
        let lockOwner = tracker.softLockOwner(sheetId: "s1", coord: coord, nowMs: 20_000)
        XCTAssertEqual(lockOwner?.endpointId, "ed-1")

        // TTL expiration: at 27_500, vw-1 (12_000 + 15_000 = 27_000) expired, ed-1 (13_000 + 15_000 = 28_000) still alive
        XCTAssertEqual(tracker.activePeers(showViewers: true, nowMs: 27_500).map(\.endpointId), ["ed-1"])

        // At 28_001, ed-1 also expires and soft lock clears
        XCTAssertTrue(tracker.activePeers(showViewers: true, nowMs: 28_001).isEmpty)
        XCTAssertNil(tracker.softLockOwner(sheetId: "s1", coord: coord, nowMs: 28_001))
    }

    // MARK: - 7. Crypto Vectors, Pairing Codes & Persistent Identity

    func testCollabCryptoSHA256HMACAndHKDFTestVectors() {
        // NIST SHA-256 vectors
        XCTAssertEqual(
            CollabCrypto.hexString(CollabCrypto.sha256(Data())),
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        )
        XCTAssertEqual(
            CollabCrypto.hexString(CollabCrypto.sha256(Data("abc".utf8))),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        )

        // RFC 5869 Appendix A.1 (HKDF-SHA256 Test Case 1)
        let ikm = Data(repeating: 0x0b, count: 22)
        let salt = Data([0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08, 0x09, 0x0a, 0x0b, 0x0c])
        let info = Data([0xf0, 0xf1, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8, 0xf9])
        let prk = CollabCrypto.hkdfExtract(salt: salt, ikm: ikm)
        XCTAssertEqual(
            CollabCrypto.hexString(prk),
            "077709362c2e32df0ddc3f0dc47bba6390b6c73bb50f9c3122ec844ad7c2b3e5"
        )
        let okm = CollabCrypto.hkdfSHA256(ikm: ikm, salt: salt, info: info, outputLength: 42)
        XCTAssertEqual(
            CollabCrypto.hexString(okm),
            "3cb25f25faacd57a90434f64d0362f2a2d2d0a90cf1a5a4c5db02d56ecc4c5bf34007208d5b887185865"
        )
    }

    func testPairingCodeGenerationNormalizationExpiryRedemptionLockAndHKDF() {
        let now: Int64 = 100_000
        var editorCode = PairingCode.generate(role: .editor, roundId: "round_1", nowMs: now)
        XCTAssertEqual(editorCode.code.count, 8)
        XCTAssertTrue(PairingCode.isValid(editorCode.code))
        XCTAssertTrue(PairingCode.isValid(editorCode.formatted))

        // Crockford Base32 normalization (I/L->1, O->0, case-insensitive, strips hyphens/spaces)
        XCTAssertEqual(PairingCode.normalize("ab1l-o0i2"), "AB110012")
        XCTAssertNil(PairingCode.normalize("ABCU1234")) // 'U' is excluded from Crockford Base32
        XCTAssertNil(PairingCode.normalize("SHORT"))

        // Deterministic 32-byte HKDF rendezvous key across normalized spellings
        let k1 = CollabCrypto.deriveRendezvousKey(pairingCode: "ab1l-o0i2")
        let k2 = CollabCrypto.deriveRendezvousKey(pairingCode: "AB110012")
        XCTAssertEqual(k1.count, 32)
        XCTAssertEqual(k1, k2)
        XCTAssertNotEqual(k1, CollabCrypto.deriveRendezvousKey(pairingCode: "AB110013"))

        // Editor redemption lock: first peer succeeds, same peer can retry, other peer is rejected
        XCTAssertTrue(editorCode.redeem(by: "peer-bob", nowMs: now + 5_000))
        XCTAssertEqual(editorCode.redeemedBy, "peer-bob")
        XCTAssertTrue(editorCode.redeem(by: "peer-bob", nowMs: now + 10_000))
        XCTAssertFalse(editorCode.redeem(by: "peer-eve", nowMs: now + 10_000))

        // 10-minute expiration
        XCTAssertFalse(editorCode.isExpired(nowMs: now + 9 * 60 * 1000))
        XCTAssertTrue(editorCode.isExpired(nowMs: now + 10 * 60 * 1000))
        XCTAssertFalse(editorCode.redeem(by: "peer-bob", nowMs: now + 10 * 60 * 1000))

        // Dialog close expires immediately
        var closable = PairingCode.generate(role: .editor, roundId: "round_1", nowMs: now)
        closable.close()
        XCTAssertTrue(closable.isExpired(nowMs: now + 1))
        XCTAssertFalse(closable.redeem(by: "peer-bob", nowMs: now + 1))

        // Viewer code expires on single redemption
        var viewerCode = PairingCode.generate(role: .viewer, roundId: "round_1", nowMs: now)
        XCTAssertTrue(viewerCode.redeem(by: "viewer-1", nowMs: now + 1_000))
        XCTAssertTrue(viewerCode.isExpired(nowMs: now + 1_001))
        XCTAssertFalse(viewerCode.redeem(by: "viewer-1", nowMs: now + 1_002))
    }

    func testPersistentIdentityWithoutSocketsAndHostnameFallback() throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("collab-id-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: dir) }
        let fileURL = dir.appendingPathComponent("identity.json")

        let first = try CollabIdentity.loadOrCreate(at: fileURL)
        let second = try CollabIdentity.loadOrCreate(at: fileURL)
        XCTAssertEqual(first.endpointId, second.endpointId)
        XCTAssertEqual(first.endpointId.count, 64)

        // Hostname fallback without persisting hostname on disk
        XCTAssertEqual(first.effectiveDisplayName(hostnameProvider: { "debate-laptop.local" }), "debate-laptop.local")
        var named = first
        named.displayNameOverride = "Alex (2A)"
        XCTAssertEqual(named.effectiveDisplayName(hostnameProvider: { "debate-laptop.local" }), "Alex (2A)")

        let rawJSON = try String(contentsOf: fileURL, encoding: .utf8)
        XCTAssertFalse(rawJSON.contains("debate-laptop"))
    }

    // MARK: - 8. Privacy Invariants, Roles, Invites, Graceful Bye, Backoff & Sidecar

    func testPrivacySwitchZeroActivityAndMidSessionTeardown() throws {
        let bus = InMemoryPeerBus()
        let hostId = CollabIdentity(endpointId: "host-ep")
        let guestId = CollabIdentity(endpointId: "guest-ep")

        // Even if listenEnabled is true, enabled == false binds ZERO endpoints
        let disabledHost = CollabSessionManager(
            identity: hostId,
            settings: CollabSettingsSnapshot(enabled: false, relayEnabled: false, listenEnabled: true),
            transport: bus.makeTransport()
        )
        XCTAssertTrue(bus.boundEndpoints.isEmpty)
        XCTAssertFalse(disabledHost.transport.isBound)

        let round = FlowRound.makeNew(event: .policy)
        XCTAssertThrowsError(try disabledHost.startHosting(round: round)) { err in
            XCTAssertEqual(err as? CollabSessionError, .collabDisabled)
        }
        XCTAssertTrue(bus.boundEndpoints.isEmpty)

        // Enable both peers and establish a live session
        disabledHost.updateSettings(CollabSettingsSnapshot(enabled: true, displayName: "Host"))
        let guest = CollabSessionManager(
            identity: guestId,
            settings: CollabSettingsSnapshot(enabled: true, displayName: "Guest"),
            transport: bus.makeTransport()
        )

        try disabledHost.startHosting(round: round)
        let code = try disabledHost.createPairingCode(role: .editor)
        try guest.joinWithPairingCode(code.code, hostEndpointId: hostId.endpointId, roundId: round.id)

        XCTAssertEqual(disabledHost.activeSession?.connectedPeers.count, 1)
        XCTAssertEqual(guest.activeSession?.roundId, round.id)

        // Turn master switch OFF mid-session: immediately tears down, sends bye, unbinds!
        disabledHost.updateSettings(CollabSettingsSnapshot(enabled: false, listenEnabled: true))
        XCTAssertNil(disabledHost.activeSession)
        XCTAssertFalse(disabledHost.transport.isBound)
        XCTAssertFalse(bus.boundEndpoints.contains(hostId.endpointId))

        // Guest received graceful bye, closed session, and did NOT schedule reconnect!
        XCTAssertNil(guest.activeSession)
        XCTAssertNil(guest.pendingReconnect)
        let sentByes = bus.sentEnvelopes.filter {
            if case .bye(let r, let s, _) = $0.message { return r == round.id && s == hostId.endpointId }
            return false
        }
        XCTAssertEqual(sentByes.count, 1)
    }

    func testHostRejectsViewerWritesWhileViewerReceivesUpdatesAndExportsEbb() throws {
        let bus = InMemoryPeerBus()
        let hostId = CollabIdentity(endpointId: "host-ep")
        let viewerId = CollabIdentity(endpointId: "viewer-ep")

        let host = CollabSessionManager(
            identity: hostId,
            settings: CollabSettingsSnapshot(enabled: true, displayName: "Host"),
            transport: bus.makeTransport()
        )
        let viewer = CollabSessionManager(
            identity: viewerId,
            settings: CollabSettingsSnapshot(enabled: true, displayName: "Viewer"),
            transport: bus.makeTransport()
        )

        var round = FlowRound.makeNew(event: .policy)
        let sheetId = round.flowSheets[0].id
        round.sheets[0].setText("1AC Plan", at: 0, col: 0)

        try host.startHosting(round: round)
        let viewerCode = try host.createPairingCode(role: .viewer)
        try viewer.joinWithPairingCode(viewerCode.code, hostEndpointId: hostId.endpointId, roundId: round.id)

        XCTAssertEqual(viewer.activeSession?.localRole, .viewer)

        // Viewer cannot edit via CollabSessionManager API
        XCTAssertThrowsError(try viewer.applyLocalMutation { doc, hlc in
            doc.setCellText(sheetId: sheetId, row: 0, col: 0, text: "Hacked", actor: viewerId.endpointId, stamp: hlc)
        }) { err in
            guard case CollabSessionError.permissionDenied = err else {
                return XCTFail("Expected permissionDenied, got \(err)")
            }
        }

        // Even if a malicious/buggy viewer sends a forged raw `.delta` over transport, host STRICTLY rejects it!
        var forgedDoc = viewer.activeSession!.doc
        forgedDoc.setCellText(
            sheetId: sheetId, row: 0, col: 0, text: "Forged viewer write",
            actor: viewerId.endpointId, stamp: HLC(wallMs: 9_999_999_999, logical: 0, actor: viewerId.endpointId)
        )
        try viewer.transport.send(
            .delta(roundId: round.id, senderEndpointId: viewerId.endpointId, doc: forgedDoc),
            from: viewerId.endpointId,
            to: hostId.endpointId
        )
        XCTAssertEqual(host.rejectedWriteCount, 1)
        XCTAssertEqual(try host.exportLocalRound().flowSheets[0].text(at: 0, col: 0), "1AC Plan")

        // Host writes an update -> viewer receives it and can export a local FlowRound (`.ebb`)!
        try host.applyLocalMutation { doc, hlc in
            doc.setCellText(sheetId: sheetId, row: 0, col: 1, text: "1NC Disad", actor: hostId.endpointId, stamp: hlc)
        }
        let viewerExport = try viewer.exportLocalRound()
        XCTAssertEqual(viewerExport.flowSheets[0].text(at: 0, col: 0), "1AC Plan")
        XCTAssertEqual(viewerExport.flowSheets[0].text(at: 0, col: 1), "1NC Disad")
    }

    private final class ManualClock: @unchecked Sendable {
        private let lock = NSLock()
        private var _now: Int64
        init(_ initial: Int64) { self._now = initial }
        var now: Int64 {
            get { lock.withLock { _now } }
            set { lock.withLock { _now = newValue } }
        }
    }

    func testGracefulByeHostDisconnectAndExponentialBackoffReconnect() throws {
        let clock = ManualClock(50_000)
        let nowProvider: @Sendable () -> Int64 = { clock.now }
        let bus = InMemoryPeerBus()

        let hostId = CollabIdentity(endpointId: "host-ep")
        let editorId = CollabIdentity(endpointId: "editor-ep")
        let viewerId = CollabIdentity(endpointId: "viewer-ep")

        let host = CollabSessionManager(
            identity: hostId,
            settings: CollabSettingsSnapshot(enabled: true, displayName: "Host"),
            transport: bus.makeTransport(),
            nowMsProvider: nowProvider
        )
        let editor = CollabSessionManager(
            identity: editorId,
            settings: CollabSettingsSnapshot(enabled: true, displayName: "Editor"),
            transport: bus.makeTransport(),
            nowMsProvider: nowProvider
        )
        let viewer = CollabSessionManager(
            identity: viewerId,
            settings: CollabSettingsSnapshot(enabled: true, displayName: "Viewer"),
            transport: bus.makeTransport(),
            nowMsProvider: nowProvider
        )

        let round = FlowRound.makeNew(event: .policy)
        let sheetId = round.flowSheets[0].id
        try host.startHosting(round: round)

        let edCode = try host.createPairingCode(role: .editor, nowMs: clock.now)
        let vwCode = try host.createPairingCode(role: .viewer, nowMs: clock.now)
        try editor.joinWithPairingCode(edCode.code, hostEndpointId: hostId.endpointId, roundId: round.id, nowMs: clock.now)
        try viewer.joinWithPairingCode(vwCode.code, hostEndpointId: hostId.endpointId, roundId: round.id, nowMs: clock.now)

        // Host disconnects just the viewer -> viewer gets graceful bye, editor stays connected
        try host.disconnectPeer(viewerId.endpointId)
        XCTAssertNil(viewer.activeSession)
        XCTAssertNil(viewer.pendingReconnect)
        XCTAssertEqual(host.activeSession?.connectedPeers.count, 1)
        XCTAssertNotNil(editor.activeSession)

        // Simulate unexpected network drop between host and editor (severed link)
        bus.simulateDrop(between: hostId.endpointId, and: editorId.endpointId, severLink: true)
        XCTAssertEqual(editor.pendingReconnect?.attempt, 1)
        XCTAssertEqual(editor.pendingReconnect?.delayMs, 1_000)
        XCTAssertEqual(editor.pendingReconnect?.nextRetryAtMs, 51_000)

        // Too early -> no attempt
        XCTAssertFalse(editor.attemptScheduledReconnect(nowMs: 50_500))

        // First retry while link still severed -> fails and backs off exponentially to 2_000ms
        clock.now = 51_000
        XCTAssertFalse(editor.attemptScheduledReconnect(nowMs: clock.now))
        XCTAssertEqual(editor.pendingReconnect?.attempt, 2)
        XCTAssertEqual(editor.pendingReconnect?.delayMs, 2_000)
        XCTAssertEqual(editor.pendingReconnect?.nextRetryAtMs, 53_000)

        // Restore link and retry at 53_000 -> reconnects cleanly and syncs missed host edit!
        try host.applyLocalMutation(nowMs: 52_000) { doc, hlc in
            doc.setCellText(sheetId: sheetId, row: 0, col: 0, text: "Edit during outage", actor: hostId.endpointId, stamp: hlc)
        }
        bus.restoreLink(between: hostId.endpointId, and: editorId.endpointId)
        clock.now = 53_000
        XCTAssertTrue(editor.attemptScheduledReconnect(nowMs: clock.now))
        XCTAssertNil(editor.pendingReconnect)
        XCTAssertEqual(try editor.exportLocalRound().flowSheets[0].text(at: 0, col: 0), "Edit during outage")

        // Graceful endSession() sends bye and stops redialing
        host.endSession()
        XCTAssertNil(host.activeSession)
        XCTAssertNil(editor.activeSession)
        XCTAssertNil(editor.pendingReconnect)
    }

    func testInviteInboxQueueAndSidecarPersistence() throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("collab-sidecar-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: dir) }

        let hostStore = SidecarStore(baseDirectory: dir.appendingPathComponent("host"))
        let guestStore = SidecarStore(baseDirectory: dir.appendingPathComponent("guest"))
        let bus = InMemoryPeerBus()

        let hostId = CollabIdentity(endpointId: "host-ep")
        let guestId = CollabIdentity(endpointId: "guest-ep")

        // Guest enables idle listening so invites arrive between rounds
        let guest = CollabSessionManager(
            identity: guestId,
            settings: CollabSettingsSnapshot(enabled: true, listenEnabled: true, displayName: "Partner"),
            transport: bus.makeTransport(),
            sidecarStore: guestStore
        )
        XCTAssertTrue(guest.transport.isBound)

        let host = CollabSessionManager(
            identity: hostId,
            settings: CollabSettingsSnapshot(enabled: true, displayName: "Host"),
            transport: bus.makeTransport(),
            sidecarStore: hostStore
        )

        var round = FlowRound.makeNew(event: .policy)
        let sheetId = round.flowSheets[0].id
        round.sheets[0].setText("1AC Case", at: 0, col: 0)
        try host.startHosting(round: round)

        // Send invite -> queued in guest's inbox
        let invite1 = try host.sendInvite(to: guestId.endpointId, role: .editor, roundTitle: "Round 1")
        XCTAssertEqual(guest.pendingInvites.count, 1)
        XCTAssertEqual(guest.pendingInvites[0].id, invite1.id)

        // Decline works
        try guest.declineInvite(id: invite1.id)
        XCTAssertTrue(guest.pendingInvites.isEmpty)

        // Send again and accept
        let invite2 = try host.sendInvite(to: guestId.endpointId, role: .editor, roundTitle: "Round 1")
        try guest.acceptInvite(id: invite2.id)
        XCTAssertTrue(guest.pendingInvites.isEmpty)
        XCTAssertEqual(try guest.exportLocalRound().flowSheets[0].text(at: 0, col: 0), "1AC Case")

        // Guest edits asymmetric RFD & cell -> replicates to host and saves to sidecar
        try guest.applyLocalMutation { doc, hlc in
            doc.setCellText(sheetId: sheetId, row: 0, col: 1, text: "1NC Response", actor: guestId.endpointId, stamp: hlc)
            doc.setLocalRFD("Partner notes on 1NC", actor: guestId.endpointId, stamp: hlc)
        }
        try host.applyLocalMutation { doc, hlc in
            doc.setLocalRFD("Host RFD", actor: hostId.endpointId, stamp: hlc)
        }

        // Verify sidecar file exists separately and survives fresh manager restart!
        let savedHostSidecar = try XCTUnwrap(hostStore.load(roundId: round.id))
        XCTAssertEqual(savedHostSidecar.peers[guestId.endpointId]?.role, .editor)
        XCTAssertEqual(try hostStore.listRoundIds(), [round.id])

        host.endSession()
        let restartedHost = CollabSessionManager(
            identity: hostId,
            settings: CollabSettingsSnapshot(enabled: true, displayName: "Host"),
            transport: bus.makeTransport(),
            sidecarStore: hostStore
        )
        let reloadedSession = try restartedHost.startHosting(round: round)
        XCTAssertEqual(reloadedSession.knownPeers[guestId.endpointId]?.role, .editor)

        let projectedAfterRestart = try restartedHost.exportLocalRound()
        XCTAssertEqual(projectedAfterRestart.flowSheets[0].text(at: 0, col: 1), "1NC Response")
        XCTAssertEqual(projectedAfterRestart.scouting.decision?.rfd, "Host RFD")
        XCTAssertEqual(projectedAfterRestart.scouting.decision?.peerNotes, [guestId.endpointId: "Partner notes on 1NC"])
    }
}
