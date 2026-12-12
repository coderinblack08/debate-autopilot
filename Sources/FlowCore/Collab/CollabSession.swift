import Foundation

// MARK: - Settings Snapshot

/// Collaboration preferences snapshot matching EBB_SPEC §8.1 & §11.
public struct CollabSettingsSnapshot: Equatable, Hashable, Codable, Sendable {
    public var enabled: Bool
    public var relayEnabled: Bool
    public var listenEnabled: Bool
    public var showViewers: Bool
    public var displayName: String

    public init(
        enabled: Bool = false,
        relayEnabled: Bool = false,
        listenEnabled: Bool = false,
        showViewers: Bool = true,
        displayName: String = ""
    ) {
        self.enabled = enabled
        self.relayEnabled = relayEnabled
        self.listenEnabled = listenEnabled
        self.showViewers = showViewers
        self.displayName = displayName
    }
}

// MARK: - Wire Protocol

/// Authenticated P2P wire messages scoped strictly to a single shared round (§8.1, §8.2).
public enum CollabWireMessage: Equatable, Codable, Sendable {
    case hello(endpointId: EndpointId, displayName: String, roundId: String, pairingCode: String?)
    case ticket(CollabTicket)
    case delta(roundId: String, senderEndpointId: EndpointId, doc: CollabDoc)
    case presence(roundId: String, presence: PeerPresence)
    case invite(CollabInvite)
    case bye(roundId: String, senderEndpointId: EndpointId, reason: String?)
}

public struct TransportEnvelope: Equatable, Sendable {
    public let from: EndpointId
    public let to: EndpointId
    public let message: CollabWireMessage

    public init(from: EndpointId, to: EndpointId, message: CollabWireMessage) {
        self.from = from
        self.to = to
        self.message = message
    }
}

// MARK: - Transport Abstraction & Deterministic In-Memory Bus

public enum PeerTransportError: Error, Equatable, Sendable {
    case notBound
    case recipientUnreachable(EndpointId)
}

/// Abstract P2P message transport so collaboration logic is testable without sockets/ports.
public protocol PeerTransport: AnyObject, Sendable {
    var isBound: Bool { get }
    func bind(
        endpointId: EndpointId,
        onMessage: @escaping @Sendable (TransportEnvelope) -> Void,
        onDisconnect: @escaping @Sendable (EndpointId) -> Void
    ) throws
    func unbind(endpointId: EndpointId)
    func send(_ message: CollabWireMessage, from: EndpointId, to: EndpointId) throws
}

/// Deterministic in-memory peer bus for multi-peer collaboration tests without flaky sockets.
public final class InMemoryPeerBus: @unchecked Sendable {
    private struct Binding {
        let onMessage: @Sendable (TransportEnvelope) -> Void
        let onDisconnect: @Sendable (EndpointId) -> Void
    }

    private let lock = NSLock()
    private var bindings: [EndpointId: Binding] = [:]
    private var envelopes: [TransportEnvelope] = []
    private var droppedPairs: Set<String> = []

    public init() {}

    public func makeTransport() -> InMemoryPeerTransport {
        InMemoryPeerTransport(bus: self)
    }

    public var boundEndpoints: Set<EndpointId> {
        lock.withLock { Set(bindings.keys) }
    }

    public var sentEnvelopes: [TransportEnvelope] {
        lock.withLock { envelopes }
    }

    public func clearAuditLog() {
        lock.withLock { envelopes.removeAll() }
    }

    fileprivate func register(
        endpointId: EndpointId,
        onMessage: @escaping @Sendable (TransportEnvelope) -> Void,
        onDisconnect: @escaping @Sendable (EndpointId) -> Void
    ) {
        lock.withLock {
            bindings[endpointId] = Binding(onMessage: onMessage, onDisconnect: onDisconnect)
        }
    }

    fileprivate func unregister(endpointId: EndpointId) {
        lock.withLock {
            _ = bindings.removeValue(forKey: endpointId)
        }
    }

    fileprivate func isEndpointBound(_ endpointId: EndpointId) -> Bool {
        lock.withLock { bindings[endpointId] != nil }
    }

    fileprivate func dispatch(_ envelope: TransportEnvelope) throws {
        let targetHandler: (@Sendable (TransportEnvelope) -> Void)? = try lock.withLock {
            guard bindings[envelope.from] != nil else {
                throw PeerTransportError.notBound
            }
            let pairKey = Self.pairKey(envelope.from, envelope.to)
            if droppedPairs.contains(pairKey) {
                throw PeerTransportError.recipientUnreachable(envelope.to)
            }
            guard let target = bindings[envelope.to] else {
                throw PeerTransportError.recipientUnreachable(envelope.to)
            }
            envelopes.append(envelope)
            return target.onMessage
        }
        // Deliver outside the lock so synchronous replies never deadlock.
        targetHandler?(envelope)
    }

    /// Simulates an unexpected network drop between two peers (without sending `bye`).
    public func simulateDrop(between a: EndpointId, and b: EndpointId, severLink: Bool = false) {
        let (handlerA, handlerB): ((@Sendable (EndpointId) -> Void)?, (@Sendable (EndpointId) -> Void)?) = lock.withLock {
            if severLink {
                droppedPairs.insert(Self.pairKey(a, b))
            }
            return (bindings[a]?.onDisconnect, bindings[b]?.onDisconnect)
        }
        handlerA?(b)
        handlerB?(a)
    }

    /// Restores a previously severed link between two peers so reconnect attempts can succeed.
    public func restoreLink(between a: EndpointId, and b: EndpointId) {
        lock.withLock {
            _ = droppedPairs.remove(Self.pairKey(a, b))
        }
    }

    private static func pairKey(_ a: EndpointId, _ b: EndpointId) -> String {
        a < b ? "\(a)|\(b)" : "\(b)|\(a)"
    }
}

public final class InMemoryPeerTransport: PeerTransport, @unchecked Sendable {
    private let bus: InMemoryPeerBus
    private let lock = NSLock()
    private var boundEndpointId: EndpointId?

    public init(bus: InMemoryPeerBus) {
        self.bus = bus
    }

    public var isBound: Bool {
        lock.withLock {
            guard let id = boundEndpointId else { return false }
            return bus.isEndpointBound(id)
        }
    }

    public func bind(
        endpointId: EndpointId,
        onMessage: @escaping @Sendable (TransportEnvelope) -> Void,
        onDisconnect: @escaping @Sendable (EndpointId) -> Void
    ) throws {
        lock.withLock {
            if let prev = boundEndpointId, prev != endpointId {
                bus.unregister(endpointId: prev)
            }
            boundEndpointId = endpointId
            bus.register(endpointId: endpointId, onMessage: onMessage, onDisconnect: onDisconnect)
        }
    }

    public func unbind(endpointId: EndpointId) {
        lock.withLock {
            if boundEndpointId == endpointId {
                boundEndpointId = nil
            }
            bus.unregister(endpointId: endpointId)
        }
    }

    public func send(_ message: CollabWireMessage, from: EndpointId, to: EndpointId) throws {
        let bound: Bool = lock.withLock { boundEndpointId == from }
        guard bound else { throw PeerTransportError.notBound }
        try bus.dispatch(TransportEnvelope(from: from, to: to, message: message))
    }
}

// MARK: - Sidecar Storage (§8.3)

/// Persisted per-round peer record storing assigned per-round role.
public struct RoundPeerRecord: Equatable, Hashable, Codable, Sendable {
    public let endpointId: EndpointId
    public var displayName: String
    public var role: PeerRole
    public var relayURL: String?
    public var lastSeenAtMs: Int64

    public init(
        endpointId: EndpointId,
        displayName: String,
        role: PeerRole,
        relayURL: String? = nil,
        lastSeenAtMs: Int64 = FlowIds.nowMs()
    ) {
        self.endpointId = endpointId
        self.displayName = displayName
        self.role = role
        self.relayURL = relayURL
        self.lastSeenAtMs = lastSeenAtMs
    }
}

/// Complete CRDT state and known peer roles persisted in sidecar storage separate from `.ebb`.
public struct RoundSidecarState: Equatable, Codable, Sendable {
    public let roundId: String
    public var doc: CollabDoc
    public var peers: [EndpointId: RoundPeerRecord]
    public var updatedAtMs: Int64

    public init(
        roundId: String,
        doc: CollabDoc,
        peers: [EndpointId: RoundPeerRecord] = [:],
        updatedAtMs: Int64 = FlowIds.nowMs()
    ) {
        self.roundId = roundId
        self.doc = doc
        self.peers = peers
        self.updatedAtMs = updatedAtMs
    }
}

/// Stores CRDT `CollabDoc` and per-round peer records in sidecar JSON files separate from `.ebb`.
public final class SidecarStore: Sendable {
    public let baseDirectory: URL

    public init(baseDirectory: URL) {
        self.baseDirectory = baseDirectory
    }

    public func fileURL(for roundId: String) -> URL {
        let safe = roundId.map { ch -> Character in
            (ch.isLetter || ch.isNumber || ch == "-" || ch == "_") ? ch : "_"
        }
        return baseDirectory.appendingPathComponent("\(String(safe)).collab.json")
    }

    public func save(_ state: RoundSidecarState) throws {
        let fm = FileManager.default
        try fm.createDirectory(at: baseDirectory, withIntermediateDirectories: true)
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        let data = try encoder.encode(state)
        try data.write(to: fileURL(for: state.roundId), options: .atomic)
    }

    public func load(roundId: String) throws -> RoundSidecarState? {
        let url = fileURL(for: roundId)
        guard FileManager.default.fileExists(atPath: url.path) else { return nil }
        let data = try Data(contentsOf: url)
        return try JSONDecoder().decode(RoundSidecarState.self, from: data)
    }

    public func delete(roundId: String) throws {
        let url = fileURL(for: roundId)
        if FileManager.default.fileExists(atPath: url.path) {
            try FileManager.default.removeItem(at: url)
        }
    }

    public func listRoundIds() throws -> [String] {
        let fm = FileManager.default
        guard fm.fileExists(atPath: baseDirectory.path) else { return [] }
        let items = try fm.contentsOfDirectory(atPath: baseDirectory.path)
        return items
            .filter { $0.hasSuffix(".collab.json") }
            .map { String($0.dropLast(".collab.json".count)) }
            .sorted()
    }
}

// MARK: - Session State & Events

public enum CollabSessionError: Error, Equatable, Sendable {
    case collabDisabled
    case noActiveSession
    case notHost
    case permissionDenied(reason: String)
    case invalidPairingCode
    case pairingCodeExpired
    case inviteNotFound
    case peerNotFound
}

public struct ConnectedPeer: Equatable, Hashable, Codable, Sendable {
    public let endpointId: EndpointId
    public var displayName: String
    public var role: PeerRole
    public var isHost: Bool
    public var connectedAtMs: Int64

    public init(
        endpointId: EndpointId,
        displayName: String,
        role: PeerRole,
        isHost: Bool,
        connectedAtMs: Int64
    ) {
        self.endpointId = endpointId
        self.displayName = displayName
        self.role = role
        self.isHost = isHost
        self.connectedAtMs = connectedAtMs
    }
}

public struct ReconnectSchedule: Equatable, Hashable, Sendable {
    public static let baseDelayMs: Int64 = 1_000
    public static let maxDelayMs: Int64 = 30_000

    public let roundId: String
    public let targetEndpointId: EndpointId
    public let attempt: Int
    public let delayMs: Int64
    public let nextRetryAtMs: Int64

    public init(
        roundId: String,
        targetEndpointId: EndpointId,
        attempt: Int,
        nowMs: Int64
    ) {
        let clampedAttempt = max(1, attempt)
        let shift = min(clampedAttempt - 1, 10)
        let computed = min(Self.maxDelayMs, Self.baseDelayMs << shift)
        self.roundId = roundId
        self.targetEndpointId = targetEndpointId
        self.attempt = clampedAttempt
        self.delayMs = computed
        self.nextRetryAtMs = nowMs + computed
    }
}

public struct ActiveCollabSession: Equatable, Sendable {
    public let roundId: String
    public let isHost: Bool
    public let localRole: PeerRole
    public let hostEndpointId: EndpointId
    public var doc: CollabDoc
    public var connectedPeers: [EndpointId: ConnectedPeer]
    public var knownPeers: [EndpointId: RoundPeerRecord]
    public var activePairingCodes: [String: PairingCode]

    public init(
        roundId: String,
        isHost: Bool,
        localRole: PeerRole,
        hostEndpointId: EndpointId,
        doc: CollabDoc,
        connectedPeers: [EndpointId: ConnectedPeer] = [:],
        knownPeers: [EndpointId: RoundPeerRecord] = [:],
        activePairingCodes: [String: PairingCode] = [:]
    ) {
        self.roundId = roundId
        self.isHost = isHost
        self.localRole = localRole
        self.hostEndpointId = hostEndpointId
        self.doc = doc
        self.connectedPeers = connectedPeers
        self.knownPeers = knownPeers
        self.activePairingCodes = activePairingCodes
    }
}

public enum CollabEvent: Equatable, Sendable {
    case merged(roundId: String, losses: [DeletedTextLoss], notification: String?)
    case rejectedViewerWrite(roundId: String, fromEndpointId: EndpointId)
    case peerJoined(roundId: String, peer: ConnectedPeer)
    case peerLeft(roundId: String, endpointId: EndpointId, graceful: Bool)
    case reconnectScheduled(ReconnectSchedule)
    case inviteReceived(CollabInvite)
    case sessionEnded(roundId: String, reason: String?)
}

// MARK: - CollabSessionManager

/// Coordinates P2P session lifecycle, privacy invariants, pairing, invites, CRDT replication,
/// per-round role enforcement, presence, and sidecar persistence (§8).
public final class CollabSessionManager: @unchecked Sendable {
    private let lock = NSLock()
    public let identity: CollabIdentity
    public let transport: PeerTransport
    public let sidecarStore: SidecarStore?
    private let relayURL: String?
    private let clockNowMs: @Sendable () -> Int64

    private var _settings: CollabSettingsSnapshot
    private var _session: ActiveCollabSession?
    private var _hlc: HLC
    private var _presenceTracker: PresenceTracker
    private var _pendingInvites: [CollabInvite] = []
    private var _pendingReconnect: ReconnectSchedule?
    private var _lastDialPairingCode: String?
    private var _rejectedWriteCount: Int = 0
    private var _events: [CollabEvent] = []
    private var _onEvent: (@Sendable (CollabEvent) -> Void)?

    public init(
        identity: CollabIdentity,
        settings: CollabSettingsSnapshot = CollabSettingsSnapshot(),
        transport: PeerTransport,
        sidecarStore: SidecarStore? = nil,
        relayURL: String? = nil,
        presenceTTLMs: Int64 = PresenceTracker.defaultTTLMs,
        nowMsProvider: @escaping @Sendable () -> Int64 = { FlowIds.nowMs() },
        onEvent: (@Sendable (CollabEvent) -> Void)? = nil
    ) {
        self.identity = identity
        self._settings = settings
        self.transport = transport
        self.sidecarStore = sidecarStore
        self.relayURL = relayURL
        self._hlc = HLC.zero(actor: identity.endpointId)
        self._presenceTracker = PresenceTracker(ttlMs: presenceTTLMs)
        self.clockNowMs = nowMsProvider
        self._onEvent = onEvent

        // Privacy invariant (§8.1): only bind on init if BOTH enabled AND listenEnabled are true.
        if settings.enabled && settings.listenEnabled {
            try? bindTransportIfNeeded()
        }
    }

    // MARK: State Accessors

    public var settings: CollabSettingsSnapshot {
        lock.withLock { _settings }
    }

    public var activeSession: ActiveCollabSession? {
        lock.withLock { _session }
    }

    public var pendingInvites: [CollabInvite] {
        lock.withLock { _pendingInvites }
    }

    public var pendingReconnect: ReconnectSchedule? {
        lock.withLock { _pendingReconnect }
    }

    public var rejectedWriteCount: Int {
        lock.withLock { _rejectedWriteCount }
    }

    public var events: [CollabEvent] {
        lock.withLock { _events }
    }

    public var effectiveDisplayName: String {
        let configured = lock.withLock { _settings.displayName.trimmingCharacters(in: .whitespacesAndNewlines) }
        return configured.isEmpty ? identity.effectiveDisplayName() : configured
    }

    // MARK: Settings & Privacy Invariants (§8.1)

    /// Updates collaboration settings, immediately enforcing privacy invariants.
    /// Turning `enabled` off mid-session tears down active sessions, flushes `bye`, and unbinds.
    public func updateSettings(_ newSettings: CollabSettingsSnapshot, nowMs: Int64? = nil) {
        let ts = nowMs ?? clockNowMs()
        let wasEnabled = lock.withLock { _settings.enabled }

        if !newSettings.enabled {
            // Immediately tear down any active session, send bye, drop invites, and unbind.
            let teardown = lock.withLock { () -> (outgoing: [(EndpointId, CollabWireMessage)], endedRoundId: String?) in
                _settings = newSettings
                _pendingInvites.removeAll()
                _pendingReconnect = nil
                _lastDialPairingCode = nil
                _presenceTracker.removeAll()

                guard var session = _session else {
                    return ([], nil)
                }
                for key in session.activePairingCodes.keys {
                    session.activePairingCodes[key]?.close()
                }
                let byeMessages = session.connectedPeers.keys.map { peerId in
                    (peerId, CollabWireMessage.bye(roundId: session.roundId, senderEndpointId: identity.endpointId, reason: "collab_disabled"))
                }
                let roundId = session.roundId
                saveSidecarLocked(session: session, nowMs: ts)
                _session = nil
                return (byeMessages, roundId)
            }

            if wasEnabled {
                for (peerId, msg) in teardown.outgoing {
                    try? transport.send(msg, from: identity.endpointId, to: peerId)
                }
            }
            transport.unbind(endpointId: identity.endpointId)
            if let roundId = teardown.endedRoundId {
                emit(.sessionEnded(roundId: roundId, reason: "collab_disabled"))
            }
            return
        }

        let shouldBind: Bool = lock.withLock {
            _settings = newSettings
            return newSettings.listenEnabled || _session != nil
        }

        if shouldBind {
            try? bindTransportIfNeeded()
        } else {
            transport.unbind(endpointId: identity.endpointId)
        }
    }

    // MARK: Hosting & Pairing (§8.2)

    /// Starts hosting a shared session for `round`, loading any persisted sidecar state if present.
    @discardableResult
    public func startHosting(round: FlowRound, nowMs: Int64? = nil) throws -> ActiveCollabSession {
        let ts = nowMs ?? clockNowMs()
        let isEnabled = lock.withLock { _settings.enabled }
        guard isEnabled else { throw CollabSessionError.collabDisabled }

        var doc = CollabDoc.seed(from: round, actor: identity.endpointId)
        var knownPeers: [EndpointId: RoundPeerRecord] = [:]

        if let sidecar = try sidecarStore?.load(roundId: round.id) {
            let merged = doc.merge(remote: sidecar.doc, localActor: identity.endpointId, peerName: "Sidecar")
            doc = merged.doc
            knownPeers = sidecar.peers
        }

        try bindTransportIfNeeded()

        let session = lock.withLock { () -> ActiveCollabSession in
            _pendingReconnect = nil
            _lastDialPairingCode = nil
            _presenceTracker.removeAll()
            let active = ActiveCollabSession(
                roundId: round.id,
                isHost: true,
                localRole: .editor,
                hostEndpointId: identity.endpointId,
                doc: doc,
                connectedPeers: [:],
                knownPeers: knownPeers,
                activePairingCodes: [:]
            )
            _session = active
            saveSidecarLocked(session: active, nowMs: ts)
            return active
        }
        return session
    }

    /// Generates an 8-character Crockford Base32 pairing code for the active hosted session.
    public func createPairingCode(role: PeerRole, nowMs: Int64? = nil) throws -> PairingCode {
        let ts = nowMs ?? clockNowMs()
        return try lock.withLock {
            guard _settings.enabled else { throw CollabSessionError.collabDisabled }
            guard var session = _session else { throw CollabSessionError.noActiveSession }
            guard session.isHost else { throw CollabSessionError.notHost }
            let code = PairingCode.generate(role: role, roundId: session.roundId, nowMs: ts)
            session.activePairingCodes[code.code] = code
            _session = session
            return code
        }
    }

    /// Closes/expires an active pairing code (e.g. when the Share dialog closes).
    public func closePairingCode(_ rawCode: String) {
        let canonical = PairingCode.normalize(rawCode) ?? rawCode.uppercased()
        lock.withLock {
            _session?.activePairingCodes[canonical]?.close()
        }
    }

    /// Dials a host using a pairing code to join their round.
    public func joinWithPairingCode(
        _ rawCode: String,
        hostEndpointId: EndpointId,
        roundId: String,
        nowMs: Int64? = nil
    ) throws {
        let isEnabled = lock.withLock { _settings.enabled }
        guard isEnabled else { throw CollabSessionError.collabDisabled }
        guard let normalized = PairingCode.normalize(rawCode) else {
            throw CollabSessionError.invalidPairingCode
        }

        try bindTransportIfNeeded()
        let name = effectiveDisplayName
        lock.withLock {
            _lastDialPairingCode = normalized
            _pendingReconnect = nil
        }
        try transport.send(
            .hello(endpointId: identity.endpointId, displayName: name, roundId: roundId, pairingCode: normalized),
            from: identity.endpointId,
            to: hostEndpointId
        )
    }

    // MARK: Direct Invites & Inbox (§8.2)

    /// Sends a direct round-scoped invitation to a saved contact/peer.
    @discardableResult
    public func sendInvite(
        to recipientEndpointId: EndpointId,
        role: PeerRole,
        roundTitle: String,
        nowMs: Int64? = nil
    ) throws -> CollabInvite {
        let ts = nowMs ?? clockNowMs()
        let senderName = effectiveDisplayName

        let invite: CollabInvite = try lock.withLock {
            guard _settings.enabled else { throw CollabSessionError.collabDisabled }
            guard var session = _session else { throw CollabSessionError.noActiveSession }
            guard session.isHost else { throw CollabSessionError.notHost }

            let effectiveRelay = _settings.relayEnabled ? relayURL : nil
            let secret = CollabCrypto.sha256(Data("\(identity.endpointId)|\(session.roundId)".utf8))
            let ticket = CollabTicket.sign(
                roundId: session.roundId,
                hostEndpointId: identity.endpointId,
                role: role,
                relayURL: effectiveRelay,
                issuedAtMs: ts,
                secretKey: secret
            )
            let invite = CollabInvite(
                roundId: session.roundId,
                roundTitle: roundTitle,
                fromEndpointId: identity.endpointId,
                fromDisplayName: senderName,
                role: role,
                ticket: ticket,
                receivedAtMs: ts
            )

            // Record per-round role immediately so host authorizes the peer upon acceptance.
            session.knownPeers[recipientEndpointId] = RoundPeerRecord(
                endpointId: recipientEndpointId,
                displayName: session.knownPeers[recipientEndpointId]?.displayName ?? recipientEndpointId,
                role: role,
                relayURL: effectiveRelay,
                lastSeenAtMs: ts
            )
            _session = session
            saveSidecarLocked(session: session, nowMs: ts)
            return invite
        }

        try bindTransportIfNeeded()
        try transport.send(.invite(invite), from: identity.endpointId, to: recipientEndpointId)
        return invite
    }

    /// Accepts a queued invite from the inbox and dials the host to begin syncing.
    @discardableResult
    public func acceptInvite(id inviteId: String, nowMs: Int64? = nil) throws -> ActiveCollabSession {
        let ts = nowMs ?? clockNowMs()
        let invite: CollabInvite = try lock.withLock {
            guard _settings.enabled else { throw CollabSessionError.collabDisabled }
            guard let idx = _pendingInvites.firstIndex(where: { $0.id == inviteId }) else {
                throw CollabSessionError.inviteNotFound
            }
            return _pendingInvites.remove(at: idx)
        }

        try bindTransportIfNeeded()

        let session = lock.withLock { () -> ActiveCollabSession in
            let existingDoc = (try? sidecarStore?.load(roundId: invite.roundId))?.doc ?? CollabDoc(id: invite.roundId)
            let hostPeer = ConnectedPeer(
                endpointId: invite.ticket.hostEndpointId,
                displayName: invite.fromDisplayName,
                role: .editor,
                isHost: true,
                connectedAtMs: ts
            )
            let active = ActiveCollabSession(
                roundId: invite.roundId,
                isHost: false,
                localRole: invite.role,
                hostEndpointId: invite.ticket.hostEndpointId,
                doc: existingDoc,
                connectedPeers: [hostPeer.endpointId: hostPeer],
                knownPeers: [
                    hostPeer.endpointId: RoundPeerRecord(
                        endpointId: hostPeer.endpointId,
                        displayName: hostPeer.displayName,
                        role: .editor,
                        relayURL: invite.ticket.relayURL,
                        lastSeenAtMs: ts
                    )
                ],
                activePairingCodes: [:]
            )
            _session = active
            _pendingReconnect = nil
            _lastDialPairingCode = nil
            _presenceTracker.removeAll()
            saveSidecarLocked(session: active, nowMs: ts)
            return active
        }

        try transport.send(
            .hello(endpointId: identity.endpointId, displayName: effectiveDisplayName, roundId: invite.roundId, pairingCode: nil),
            from: identity.endpointId,
            to: invite.ticket.hostEndpointId
        )

        return lock.withLock { _session ?? session }
    }

    /// Declines and removes a queued invite from the inbox.
    public func declineInvite(id inviteId: String) throws {
        try lock.withLock {
            guard let idx = _pendingInvites.firstIndex(where: { $0.id == inviteId }) else {
                throw CollabSessionError.inviteNotFound
            }
            _pendingInvites.remove(at: idx)
        }
    }

    // MARK: Local Mutations & Local Projection

    /// Applies a local CRDT edit (editors only) and replicates the updated doc to connected peers.
    @discardableResult
    public func applyLocalMutation(
        nowMs: Int64? = nil,
        _ mutate: (inout CollabDoc, inout HLC) -> Void
    ) throws -> CollabDoc {
        let ts = nowMs ?? clockNowMs()
        let (doc, roundId, recipients): (CollabDoc, String, [EndpointId]) = try lock.withLock {
            guard _settings.enabled else { throw CollabSessionError.collabDisabled }
            guard var session = _session else { throw CollabSessionError.noActiveSession }
            guard session.localRole.canWrite else {
                throw CollabSessionError.permissionDenied(reason: "Viewers have read-only access to the shared round")
            }

            _hlc.tick(nowMs: ts)
            mutate(&session.doc, &_hlc)
            _session = session
            saveSidecarLocked(session: session, nowMs: ts)
            return (session.doc, session.roundId, Array(session.connectedPeers.keys))
        }

        let msg = CollabWireMessage.delta(roundId: roundId, senderEndpointId: identity.endpointId, doc: doc)
        for peerId in recipients {
            try? transport.send(msg, from: identity.endpointId, to: peerId)
        }
        return doc
    }

    /// Projects the active session's CRDT into a local `FlowRound` (permitted for BOTH editors and viewers).
    public func exportLocalRound(maxBytes: Int = CollabDoc.defaultMaxProjectedBytes) throws -> FlowRound {
        try lock.withLock {
            guard let session = _session else { throw CollabSessionError.noActiveSession }
            return session.doc.project(localActor: identity.endpointId, maxBytes: maxBytes)
        }
    }

    // MARK: Presence & Soft Cell Locking

    public func broadcastPresence(
        sheetId: String?,
        coord: CellCoord?,
        isEditing: Bool,
        nowMs: Int64? = nil
    ) throws {
        let ts = nowMs ?? clockNowMs()
        let displayName = effectiveDisplayName
        let (roundId, presence, recipients): (String, PeerPresence, [EndpointId]) = try lock.withLock {
            guard _settings.enabled else { throw CollabSessionError.collabDisabled }
            guard let session = _session else { throw CollabSessionError.noActiveSession }
            let p = PeerPresence(
                endpointId: identity.endpointId,
                displayName: displayName,
                role: session.localRole,
                sheetId: sheetId,
                coord: coord,
                isEditing: session.localRole.canWrite ? isEditing : false,
                updatedAtMs: ts
            )
            return (session.roundId, p, Array(session.connectedPeers.keys))
        }

        let msg = CollabWireMessage.presence(roundId: roundId, presence: presence)
        for peerId in recipients {
            try? transport.send(msg, from: identity.endpointId, to: peerId)
        }
    }

    public func visiblePeers(nowMs: Int64? = nil) -> [PeerPresence] {
        let ts = nowMs ?? clockNowMs()
        return lock.withLock {
            _presenceTracker.activePeers(
                showViewers: _settings.showViewers,
                nowMs: ts,
                excluding: identity.endpointId
            )
        }
    }

    public func softLockOwner(sheetId: String, coord: CellCoord, nowMs: Int64? = nil) -> PeerPresence? {
        let ts = nowMs ?? clockNowMs()
        return lock.withLock {
            _presenceTracker.softLockOwner(
                sheetId: sheetId,
                coord: coord,
                nowMs: ts,
                excluding: identity.endpointId
            )
        }
    }

    // MARK: Graceful Leave, Host Disconnect & Reconnect (§8.2)

    /// Gracefully ends the active session, closing pairing codes and flushing `bye` to all peers so they stop redialing.
    public func endSession(reason: String? = "ended", nowMs: Int64? = nil) {
        let ts = nowMs ?? clockNowMs()
        let result = lock.withLock { () -> (roundId: String?, outgoing: [(EndpointId, CollabWireMessage)], shouldUnbind: Bool) in
            _pendingReconnect = nil
            _lastDialPairingCode = nil
            _presenceTracker.removeAll()

            guard var session = _session else {
                return (nil, [], !_settings.enabled || !_settings.listenEnabled)
            }
            for key in session.activePairingCodes.keys {
                session.activePairingCodes[key]?.close()
            }
            let msgs = session.connectedPeers.keys.map { peerId in
                (peerId, CollabWireMessage.bye(roundId: session.roundId, senderEndpointId: identity.endpointId, reason: reason))
            }
            saveSidecarLocked(session: session, nowMs: ts)
            _session = nil
            return (session.roundId, msgs, !_settings.enabled || !_settings.listenEnabled)
        }

        for (peerId, msg) in result.outgoing {
            try? transport.send(msg, from: identity.endpointId, to: peerId)
        }
        if result.shouldUnbind {
            transport.unbind(endpointId: identity.endpointId)
        }
        if let roundId = result.roundId {
            emit(.sessionEnded(roundId: roundId, reason: reason))
        }
    }

    /// Host-only action to disconnect a single peer gracefully with a `bye` message.
    public func disconnectPeer(_ peerEndpointId: EndpointId, reason: String? = "disconnected_by_host") throws {
        let (roundId, msg): (String, CollabWireMessage) = try lock.withLock {
            guard _settings.enabled else { throw CollabSessionError.collabDisabled }
            guard var session = _session else { throw CollabSessionError.noActiveSession }
            guard session.isHost else { throw CollabSessionError.notHost }
            guard session.connectedPeers.removeValue(forKey: peerEndpointId) != nil else {
                throw CollabSessionError.peerNotFound
            }
            _presenceTracker.remove(endpointId: peerEndpointId)
            _session = session
            return (
                session.roundId,
                .bye(roundId: session.roundId, senderEndpointId: identity.endpointId, reason: reason)
            )
        }

        try? transport.send(msg, from: identity.endpointId, to: peerEndpointId)
        emit(.peerLeft(roundId: roundId, endpointId: peerEndpointId, graceful: true))
    }

    /// Executes a scheduled reconnect attempt on the dialing side once backoff `nextRetryAtMs` is reached.
    /// Returns `true` if a dial attempt was made; schedules next exponential backoff step if sending fails.
    @discardableResult
    public func attemptScheduledReconnect(nowMs: Int64? = nil) -> Bool {
        let ts = nowMs ?? clockNowMs()
        let attemptInfo = lock.withLock { () -> (schedule: ReconnectSchedule, pairingCode: String?, displayName: String)? in
            guard _settings.enabled, let schedule = _pendingReconnect, ts >= schedule.nextRetryAtMs else {
                return nil
            }
            let name = _settings.displayName.trimmingCharacters(in: .whitespacesAndNewlines)
            return (schedule, _lastDialPairingCode, name.isEmpty ? identity.effectiveDisplayName() : name)
        }

        guard let info = attemptInfo else { return false }

        do {
            try bindTransportIfNeeded()
            try transport.send(
                .hello(
                    endpointId: identity.endpointId,
                    displayName: info.displayName,
                    roundId: info.schedule.roundId,
                    pairingCode: info.pairingCode
                ),
                from: identity.endpointId,
                to: info.schedule.targetEndpointId
            )
            return true
        } catch {
            let next = lock.withLock { () -> ReconnectSchedule? in
                guard _settings.enabled, let current = _pendingReconnect else { return nil }
                let escalated = ReconnectSchedule(
                    roundId: current.roundId,
                    targetEndpointId: current.targetEndpointId,
                    attempt: current.attempt + 1,
                    nowMs: ts
                )
                _pendingReconnect = escalated
                return escalated
            }
            if let next {
                emit(.reconnectScheduled(next))
            }
            return false
        }
    }

    // MARK: Internal Transport Handling

    private func bindTransportIfNeeded() throws {
        guard !transport.isBound else { return }
        try transport.bind(
            endpointId: identity.endpointId,
            onMessage: { [weak self] envelope in
                self?.handleEnvelope(envelope)
            },
            onDisconnect: { [weak self] peerId in
                self?.handleUnexpectedDisconnect(peerEndpointId: peerId)
            }
        )
    }

    private func handleEnvelope(_ envelope: TransportEnvelope) {
        let isEnabled = lock.withLock { _settings.enabled }
        guard isEnabled else { return }

        switch envelope.message {
        case .hello(let senderId, let displayName, let roundId, let pairingCode):
            handleHello(from: envelope.from, claimedId: senderId, displayName: displayName, roundId: roundId, pairingCode: pairingCode)
        case .ticket(let ticket):
            handleTicket(from: envelope.from, ticket: ticket)
        case .delta(let roundId, let senderId, let remoteDoc):
            handleDelta(from: envelope.from, claimedSender: senderId, roundId: roundId, remoteDoc: remoteDoc)
        case .presence(let roundId, let presence):
            handlePresence(from: envelope.from, roundId: roundId, presence: presence)
        case .invite(let invite):
            handleInvite(from: envelope.from, invite: invite)
        case .bye(let roundId, let senderId, let reason):
            handleBye(from: envelope.from, claimedSender: senderId, roundId: roundId, reason: reason)
        }
    }

    private func handleHello(
        from authenticatedPeerId: EndpointId,
        claimedId: EndpointId,
        displayName: String,
        roundId: String,
        pairingCode: String?
    ) {
        // Transport-authenticated sender identity takes precedence (§8.2).
        guard authenticatedPeerId == claimedId else { return }
        let ts = clockNowMs()

        let outcome = lock.withLock { () -> (ticket: CollabTicket, doc: CollabDoc, peer: ConnectedPeer)? in
            guard var session = _session, session.isHost, session.roundId == roundId else { return nil }

            let assignedRole: PeerRole
            let signingKey: Data

            if let rawCode = pairingCode, let canonical = PairingCode.normalize(rawCode),
               var codeEntry = session.activePairingCodes[canonical] {
                guard codeEntry.roundId == roundId, codeEntry.redeem(by: authenticatedPeerId, nowMs: ts) else {
                    return nil
                }
                session.activePairingCodes[canonical] = codeEntry
                assignedRole = codeEntry.role
                signingKey = codeEntry.rendezvousKey
            } else if let known = session.knownPeers[authenticatedPeerId] {
                // Reconnecting or invite-accepting peer authorized by persisted round peer record.
                assignedRole = known.role
                signingKey = CollabCrypto.sha256(Data("\(identity.endpointId)|\(session.roundId)".utf8))
            } else {
                return nil
            }

            let effectiveRelay = _settings.relayEnabled ? relayURL : nil
            let ticket = CollabTicket.sign(
                roundId: session.roundId,
                hostEndpointId: identity.endpointId,
                role: assignedRole,
                relayURL: effectiveRelay,
                issuedAtMs: ts,
                secretKey: signingKey
            )

            let peer = ConnectedPeer(
                endpointId: authenticatedPeerId,
                displayName: displayName,
                role: assignedRole,
                isHost: false,
                connectedAtMs: ts
            )
            session.connectedPeers[authenticatedPeerId] = peer
            session.knownPeers[authenticatedPeerId] = RoundPeerRecord(
                endpointId: authenticatedPeerId,
                displayName: displayName,
                role: assignedRole,
                relayURL: effectiveRelay,
                lastSeenAtMs: ts
            )
            _session = session
            saveSidecarLocked(session: session, nowMs: ts)
            return (ticket, session.doc, peer)
        }

        guard let outcome else { return }
        emit(.peerJoined(roundId: roundId, peer: outcome.peer))
        try? transport.send(.ticket(outcome.ticket), from: identity.endpointId, to: authenticatedPeerId)
        try? transport.send(
            .delta(roundId: roundId, senderEndpointId: identity.endpointId, doc: outcome.doc),
            from: identity.endpointId,
            to: authenticatedPeerId
        )
    }

    private func handleTicket(from authenticatedPeerId: EndpointId, ticket: CollabTicket) {
        guard authenticatedPeerId == ticket.hostEndpointId else { return }
        let ts = clockNowMs()

        let joinedHost: ConnectedPeer = lock.withLock {
            let hostPeer = ConnectedPeer(
                endpointId: ticket.hostEndpointId,
                displayName: _session?.connectedPeers[ticket.hostEndpointId]?.displayName
                    ?? _session?.knownPeers[ticket.hostEndpointId]?.displayName
                    ?? ticket.hostEndpointId,
                role: .editor,
                isHost: true,
                connectedAtMs: ts
            )

            if var existing = _session, existing.roundId == ticket.roundId {
                existing.connectedPeers[hostPeer.endpointId] = hostPeer
                existing.knownPeers[hostPeer.endpointId] = RoundPeerRecord(
                    endpointId: hostPeer.endpointId,
                    displayName: hostPeer.displayName,
                    role: .editor,
                    relayURL: ticket.relayURL,
                    lastSeenAtMs: ts
                )
                _session = ActiveCollabSession(
                    roundId: existing.roundId,
                    isHost: false,
                    localRole: ticket.role,
                    hostEndpointId: ticket.hostEndpointId,
                    doc: existing.doc,
                    connectedPeers: existing.connectedPeers,
                    knownPeers: existing.knownPeers,
                    activePairingCodes: [:]
                )
            } else {
                let sidecarDoc = (try? sidecarStore?.load(roundId: ticket.roundId))?.doc ?? CollabDoc(id: ticket.roundId)
                _session = ActiveCollabSession(
                    roundId: ticket.roundId,
                    isHost: false,
                    localRole: ticket.role,
                    hostEndpointId: ticket.hostEndpointId,
                    doc: sidecarDoc,
                    connectedPeers: [hostPeer.endpointId: hostPeer],
                    knownPeers: [
                        hostPeer.endpointId: RoundPeerRecord(
                            endpointId: hostPeer.endpointId,
                            displayName: hostPeer.displayName,
                            role: .editor,
                            relayURL: ticket.relayURL,
                            lastSeenAtMs: ts
                        )
                    ],
                    activePairingCodes: [:]
                )
            }
            _pendingReconnect = nil
            if let active = _session {
                saveSidecarLocked(session: active, nowMs: ts)
            }
            return hostPeer
        }

        emit(.peerJoined(roundId: ticket.roundId, peer: joinedHost))
    }

    private func handleDelta(
        from authenticatedPeerId: EndpointId,
        claimedSender: EndpointId,
        roundId: String,
        remoteDoc: CollabDoc
    ) {
        guard authenticatedPeerId == claimedSender, remoteDoc.id == roundId else { return }
        let ts = clockNowMs()

        enum DeltaOutcome {
            case ignored
            case rejectedViewer
            case merged(doc: CollabDoc, losses: [DeletedTextLoss], notification: String?, relayTargets: [EndpointId])
        }

        let outcome: DeltaOutcome = lock.withLock {
            guard var session = _session, session.roundId == roundId else { return .ignored }

            if session.isHost {
                // Strictly enforce per-round roles on the host: reject writes from viewers or unknown peers!
                let role = session.connectedPeers[authenticatedPeerId]?.role ?? session.knownPeers[authenticatedPeerId]?.role
                guard role == .editor else {
                    _rejectedWriteCount += 1
                    return .rejectedViewer
                }
            }

            let peerName = session.connectedPeers[authenticatedPeerId]?.displayName
                ?? session.knownPeers[authenticatedPeerId]?.displayName
                ?? authenticatedPeerId

            let mergeResult = session.doc.merge(
                remote: remoteDoc,
                localActor: identity.endpointId,
                peerName: peerName
            )
            if let remoteMax = remoteDoc.maxStamp() {
                _hlc.merge(remote: remoteMax, nowMs: ts)
            }
            session.doc = mergeResult.doc
            _session = session
            _pendingReconnect = nil
            saveSidecarLocked(session: session, nowMs: ts)

            let notification = CollabDoc.formatLossNotification(losses: mergeResult.losses, peerName: peerName)
            let relayTargets: [EndpointId] = (session.isHost && mergeResult.changed)
                ? session.connectedPeers.keys.filter { $0 != authenticatedPeerId }
                : []
            return .merged(doc: mergeResult.doc, losses: mergeResult.losses, notification: notification, relayTargets: relayTargets)
        }

        switch outcome {
        case .ignored:
            return
        case .rejectedViewer:
            emit(.rejectedViewerWrite(roundId: roundId, fromEndpointId: authenticatedPeerId))
        case .merged(let doc, let losses, let notification, let relayTargets):
            emit(.merged(roundId: roundId, losses: losses, notification: notification))
            if !relayTargets.isEmpty {
                let msg = CollabWireMessage.delta(roundId: roundId, senderEndpointId: identity.endpointId, doc: doc)
                for target in relayTargets {
                    try? transport.send(msg, from: identity.endpointId, to: target)
                }
            }
        }
    }

    private func handlePresence(from authenticatedPeerId: EndpointId, roundId: String, presence: PeerPresence) {
        guard authenticatedPeerId == presence.endpointId else { return }

        let relayTargets: [(EndpointId, PeerPresence)] = lock.withLock {
            guard let session = _session, session.roundId == roundId else { return [] }
            var verified = presence
            if session.isHost {
                let role = session.connectedPeers[authenticatedPeerId]?.role
                    ?? session.knownPeers[authenticatedPeerId]?.role
                    ?? .viewer
                verified.role = role
                if !role.canWrite { verified.isEditing = false }
            }
            _presenceTracker.update(verified)

            if session.isHost {
                return session.connectedPeers.keys
                    .filter { $0 != authenticatedPeerId }
                    .map { ($0, verified) }
            }
            return []
        }

        for (target, verified) in relayTargets {
            try? transport.send(.presence(roundId: roundId, presence: verified), from: identity.endpointId, to: target)
        }
    }

    private func handleInvite(from authenticatedPeerId: EndpointId, invite: CollabInvite) {
        guard authenticatedPeerId == invite.fromEndpointId else { return }

        let accepted: Bool = lock.withLock {
            guard _settings.enabled else { return false }
            if let idx = _pendingInvites.firstIndex(where: { $0.id == invite.id || ($0.roundId == invite.roundId && $0.fromEndpointId == invite.fromEndpointId) }) {
                _pendingInvites[idx] = invite
            } else {
                _pendingInvites.append(invite)
            }
            return true
        }
        if accepted {
            emit(.inviteReceived(invite))
        }
    }

    private func handleBye(
        from authenticatedPeerId: EndpointId,
        claimedSender: EndpointId,
        roundId: String,
        reason: String?
    ) {
        guard authenticatedPeerId == claimedSender else { return }
        let ts = clockNowMs()

        let result = lock.withLock { () -> (handled: Bool, hostEnded: Bool, shouldUnbind: Bool) in
            guard var session = _session, session.roundId == roundId else { return (false, false, false) }
            session.connectedPeers.removeValue(forKey: authenticatedPeerId)
            _presenceTracker.remove(endpointId: authenticatedPeerId)

            if !session.isHost && authenticatedPeerId == session.hostEndpointId {
                // Graceful host bye: stop redialing and close session cleanly.
                _pendingReconnect = nil
                _lastDialPairingCode = nil
                saveSidecarLocked(session: session, nowMs: ts)
                _session = nil
                return (true, true, !_settings.enabled || !_settings.listenEnabled)
            }

            _session = session
            return (true, false, false)
        }

        guard result.handled else { return }
        if result.shouldUnbind {
            transport.unbind(endpointId: identity.endpointId)
        }
        emit(.peerLeft(roundId: roundId, endpointId: authenticatedPeerId, graceful: true))
        if result.hostEnded {
            emit(.sessionEnded(roundId: roundId, reason: reason))
        }
    }

    private func handleUnexpectedDisconnect(peerEndpointId: EndpointId) {
        let ts = clockNowMs()
        let result = lock.withLock { () -> (roundId: String?, scheduled: ReconnectSchedule?) in
            guard var session = _session else { return (nil, nil) }
            let wasConnected = session.connectedPeers.removeValue(forKey: peerEndpointId) != nil
            _presenceTracker.remove(endpointId: peerEndpointId)
            _session = session

            guard wasConnected else { return (nil, nil) }

            // Only the dialing side (guest) schedules exponential backoff reconnection on unexpected host drop.
            if !session.isHost && peerEndpointId == session.hostEndpointId && _settings.enabled {
                let nextAttempt = (_pendingReconnect?.attempt ?? 0) + 1
                let schedule = ReconnectSchedule(
                    roundId: session.roundId,
                    targetEndpointId: peerEndpointId,
                    attempt: nextAttempt,
                    nowMs: ts
                )
                _pendingReconnect = schedule
                return (session.roundId, schedule)
            }
            return (session.roundId, nil)
        }

        guard let roundId = result.roundId else { return }
        emit(.peerLeft(roundId: roundId, endpointId: peerEndpointId, graceful: false))
        if let schedule = result.scheduled {
            emit(.reconnectScheduled(schedule))
        }
    }

    private func saveSidecarLocked(session: ActiveCollabSession, nowMs: Int64) {
        guard let store = sidecarStore else { return }
        let state = RoundSidecarState(
            roundId: session.roundId,
            doc: session.doc,
            peers: session.knownPeers,
            updatedAtMs: nowMs
        )
        try? store.save(state)
    }

    private func emit(_ event: CollabEvent) {
        let callback = lock.withLock { () -> (@Sendable (CollabEvent) -> Void)? in
            _events.append(event)
            return _onEvent
        }
        callback?(event)
    }
}
