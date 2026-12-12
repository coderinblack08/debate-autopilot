#if os(macOS)
import AppKit
import FlowCore
import SwiftUI

/// Native macOS Peer-to-Peer Collaboration sheet (§8).
public struct CollabSheet: View {
    @ObservedObject private var state: AppState

    @State private var joinCodeInput: String = ""
    @State private var joinHostEndpointInput: String = ""
    @State private var newContactEndpointId: String = ""
    @State private var newContactName: String = ""
    @State private var newContactRelay: String = ""
    @State private var statusBanner: String?

    public init(state: AppState) {
        self.state = state
    }

    private var sortedContacts: [(endpointId: String, contact: SavedContact)] {
        state.config.contacts
            .map { (endpointId: $0.key, contact: $0.value) }
            .sorted { $0.contact.name.localizedCaseInsensitiveCompare($1.contact.name) == .orderedAscending }
    }

    public var body: some View {
        VStack(spacing: 0) {
            headerBar
            Divider()

            if !state.config.collabEnabled {
                privacyOptInView
            } else {
                ScrollView {
                    VStack(alignment: .leading, spacing: 18) {
                        if let banner = statusBanner {
                            HStack(spacing: 8) {
                                Image(systemName: "info.circle.fill")
                                    .foregroundStyle(Color.accentColor)
                                Text(banner)
                                    .font(.callout)
                                Spacer()
                                Button {
                                    statusBanner = nil
                                } label: {
                                    Image(systemName: "xmark")
                                        .font(.caption)
                                }
                                .buttonStyle(.plain)
                            }
                            .padding(10)
                            .background(Color.accentColor.opacity(0.1), in: RoundedRectangle(cornerRadius: 8))
                        }

                        if !state.pendingInvites.isEmpty {
                            pendingInvitesSection
                        }

                        activeSessionSection
                        pairingSection
                        savedContactsSection
                    }
                    .padding(18)
                }
            }

            Divider()
            footerBar
        }
        .frame(width: 580, height: 620)
        .onDisappear {
            closeActivePairingCodeIfNeeded()
        }
    }

    // MARK: - Header & Footer

    private var headerBar: some View {
        HStack(spacing: 10) {
            Image(systemName: "person.2.wave.2.fill")
                .font(.title3)
                .foregroundStyle(state.config.collabEnabled ? Color.accentColor : Color.secondary)

            VStack(alignment: .leading, spacing: 2) {
                Text("Real-Time Collaboration")
                    .font(.headline)
                Text("Peer-to-peer CRDT syncing scoped strictly to a single round.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }

            Spacer()

            if state.config.collabEnabled {
                Toggle("Enabled", isOn: Binding(
                    get: { state.config.collabEnabled },
                    set: { enabled in
                        state.updateConfig { $0.collabEnabled = enabled }
                        if !enabled {
                            state.activeCollabSession = nil
                            state.activePairingCode = nil
                            state.visiblePeerPresences = []
                        }
                    }
                ))
                .toggleStyle(.switch)
                .labelsHidden()
            }
        }
        .padding(.horizontal, 18)
        .padding(.vertical, 12)
    }

    private var footerBar: some View {
        HStack {
            Text("Local Endpoint: \(state.collabManager.identity.endpointId.prefix(12))…")
                .font(.caption.monospaced())
                .foregroundStyle(.secondary)

            Button("Copy ID") {
                copyToPasteboard(state.collabManager.identity.endpointId)
                statusBanner = "Copied local Endpoint ID to clipboard."
            }
            .buttonStyle(.borderless)
            .font(.caption)

            Spacer()

            Button("Done") {
                closeActivePairingCodeIfNeeded()
                state.activeModal = nil
            }
            .keyboardShortcut(.cancelAction)
            .buttonStyle(.borderedProminent)
        }
        .padding(.horizontal, 18)
        .padding(.vertical, 12)
    }

    // MARK: - Privacy Opt-In Card (§8.1)

    private var privacyOptInView: some View {
        VStack(spacing: 18) {
            Spacer()

            Image(systemName: "lock.shield.fill")
                .font(.system(size: 42))
                .foregroundStyle(Color.accentColor)

            Text("Collaboration is Off by Default")
                .font(.title2.weight(.semibold))

            Text("DebateAutopilot never binds a network socket, contacts a relay, or announces your device until you explicitly opt in. When enabled, sharing is strictly round-scoped — peers never see your folders, file paths, or other rounds.")
                .font(.body)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
                .frame(maxWidth: 440)

            VStack(alignment: .leading, spacing: 8) {
                privacyBullet(icon: "network.slash", text: "Zero DNS discovery registries — local mDNS or explicit pairing codes only.")
                privacyBullet(icon: "doc.badge.gearshape", text: "Per-round Editor or Read-Only Viewer roles enforced by the host.")
                privacyBullet(icon: "power", text: "Turning off collaboration immediately closes active sessions and unbinds.")
            }
            .padding(14)
            .background(Color.primary.opacity(0.04), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            .frame(maxWidth: 440)

            Button {
                state.updateConfig { $0.collabEnabled = true }
            } label: {
                Label("Enable Collaboration", systemImage: "person.2.wave.2")
                    .padding(.horizontal, 12)
                    .padding(.vertical, 4)
            }
            .buttonStyle(.borderedProminent)
            .controlSize(.large)

            Spacer()
        }
        .padding(24)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private func privacyBullet(icon: String, text: String) -> some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: icon)
                .foregroundStyle(Color.accentColor)
                .frame(width: 18)
            Text(text)
                .font(.callout)
                .foregroundStyle(.primary)
        }
    }

    // MARK: - Pending Invites

    private var pendingInvitesSection: some View {
        groupBoxCard(title: "Pending Invitations", icon: "envelope.badge.fill") {
            VStack(spacing: 8) {
                ForEach(state.pendingInvites) { invite in
                    HStack(spacing: 10) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(invite.roundTitle)
                                .font(.callout.weight(.semibold))
                            Text("From \(invite.fromDisplayName) · Role: \(invite.role.rawValue.capitalized)")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                        Spacer()
                        Button("Decline") {
                            try? state.collabManager.declineInvite(id: invite.id)
                            state.pendingInvites = state.collabManager.pendingInvites
                        }
                        .controlSize(.small)

                        Button("Accept") {
                            acceptInvite(invite)
                        }
                        .buttonStyle(.borderedProminent)
                        .controlSize(.small)
                    }
                    .padding(8)
                    .background(Color.primary.opacity(0.04), in: RoundedRectangle(cornerRadius: 8))
                }
            }
        }
    }

    // MARK: - Active Session

    private var activeSessionSection: some View {
        groupBoxCard(title: "Active Session", icon: "dot.radiowaves.left.and.right") {
            if let session = state.activeCollabSession {
                VStack(alignment: .leading, spacing: 10) {
                    HStack(spacing: 8) {
                        roleBadge(
                            text: session.isHost ? "Host" : "Guest",
                            color: session.isHost ? .blue : .purple
                        )
                        roleBadge(
                            text: session.localRole == .editor ? "Editor (Read/Write)" : "Viewer (Read-Only)",
                            color: session.localRole == .editor ? .green : .orange
                        )
                        Spacer()
                        Button(role: .destructive) {
                            state.execute(command: .collabEnd)
                            statusBanner = "Session ended gracefully."
                        } label: {
                            Label("End Session", systemImage: "xmark.circle")
                        }
                        .controlSize(.small)
                    }

                    Divider()

                    let peers = session.connectedPeers.values.sorted { $0.connectedAtMs < $1.connectedAtMs }
                    if peers.isEmpty {
                        Text("No peers connected yet. Share a pairing code or invite a saved contact below.")
                            .font(.callout)
                            .foregroundStyle(.secondary)
                    } else {
                        ForEach(peers, id: \.endpointId) { peer in
                            HStack(spacing: 10) {
                                Circle()
                                    .fill(Color(nsColor: AppTheme.peerColor(for: peer.endpointId)))
                                    .frame(width: 9, height: 9)

                                VStack(alignment: .leading, spacing: 1) {
                                    Text(peer.displayName)
                                        .font(.callout.weight(.medium))
                                    Text("\(peer.role.rawValue.capitalized) · \(peer.endpointId.prefix(12))…")
                                        .font(.caption.monospaced())
                                        .foregroundStyle(.secondary)
                                }

                                Spacer()

                                if session.isHost && !peer.isHost {
                                    Button("Disconnect", role: .destructive) {
                                        disconnectPeer(peer)
                                    }
                                    .controlSize(.small)
                                }
                            }
                            .padding(.vertical, 3)
                        }
                    }
                }
            } else {
                HStack {
                    Text(state.round == nil
                         ? "Open or create a round to host a shared session."
                         : "Not currently sharing this round. Generate a pairing code or join a host below.")
                        .font(.callout)
                        .foregroundStyle(.secondary)
                    Spacer()
                }
            }
        }
    }

    // MARK: - Pairing Codes

    private var pairingSection: some View {
        groupBoxCard(title: "Pairing Code", icon: "key.fill") {
            VStack(alignment: .leading, spacing: 12) {
                HStack(spacing: 10) {
                    Button {
                        generateCode(role: .editor)
                    } label: {
                        Label("Generate Editor Code", systemImage: "pencil.line")
                    }
                    .buttonStyle(.borderedProminent)
                    .disabled(state.round == nil || state.isViewer)

                    Button {
                        generateCode(role: .viewer)
                    } label: {
                        Label("Generate Viewer Code", systemImage: "eye")
                    }
                    .buttonStyle(.bordered)
                    .disabled(state.round == nil || state.isViewer)

                    Spacer()
                }

                if let code = state.activePairingCode, !code.isExpired() {
                    VStack(spacing: 8) {
                        HStack {
                            Text(code.formatted)
                                .font(.system(size: 28, weight: .bold, design: .monospaced))
                                .tracking(2)
                                .textSelection(.enabled)

                            Spacer()

                            Button {
                                copyToPasteboard(code.formatted)
                                statusBanner = "Copied pairing code \(code.formatted)."
                            } label: {
                                Label("Copy", systemImage: "doc.on.doc")
                            }
                            .buttonStyle(.bordered)
                        }

                        HStack {
                            roleBadge(
                                text: code.role == .editor ? "Editor Access" : "View-Only Access",
                                color: code.role == .editor ? .green : .orange
                            )
                            Text(expiryLabel(for: code))
                                .font(.caption)
                                .foregroundStyle(.secondary)
                            Spacer()
                            Text("Closes when this dialog dismisses")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                    }
                    .padding(12)
                    .background(Color.accentColor.opacity(0.08), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: 10, style: .continuous)
                            .strokeBorder(Color.accentColor.opacity(0.25), lineWidth: 1)
                    )
                }

                Divider()

                VStack(alignment: .leading, spacing: 6) {
                    Text("Join with Code")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.secondary)

                    HStack(spacing: 8) {
                        TextField("XXXX-XXXX", text: $joinCodeInput)
                            .textFieldStyle(.roundedBorder)
                            .font(.system(.body, design: .monospaced))
                            .frame(width: 150)

                        TextField("Host Endpoint ID (optional)", text: $joinHostEndpointInput)
                            .textFieldStyle(.roundedBorder)
                            .font(.system(.callout, design: .monospaced))

                        Button("Join") {
                            joinWithCode()
                        }
                        .buttonStyle(.borderedProminent)
                        .disabled(PairingCode.normalize(joinCodeInput) == nil)
                    }
                }
            }
        }
    }

    // MARK: - Saved Contacts

    private var savedContactsSection: some View {
        groupBoxCard(title: "Saved Contacts", icon: "person.crop.rectangle.stack") {
            VStack(alignment: .leading, spacing: 10) {
                if sortedContacts.isEmpty {
                    Text("No saved contacts yet. Add a partner's Endpoint ID below for one-click direct invites.")
                        .font(.callout)
                        .foregroundStyle(.secondary)
                } else {
                    ForEach(sortedContacts, id: \.endpointId) { entry in
                        HStack(spacing: 8) {
                            VStack(alignment: .leading, spacing: 1) {
                                Text(entry.contact.name)
                                    .font(.callout.weight(.medium))
                                HStack(spacing: 6) {
                                    Text("\(entry.endpointId.prefix(16))\(entry.endpointId.count > 16 ? "…" : "")")
                                        .font(.caption.monospaced())
                                        .foregroundStyle(.secondary)
                                    if let relay = entry.contact.relay, !relay.isEmpty {
                                        Text("· \(relay)")
                                            .font(.caption)
                                            .foregroundStyle(.secondary)
                                            .lineLimit(1)
                                    }
                                }
                            }

                            Spacer()

                            Button("Invite to Edit") {
                                inviteContact(endpointId: entry.endpointId, name: entry.contact.name, role: .editor)
                            }
                            .controlSize(.small)
                            .disabled(state.round == nil || state.isViewer)

                            Button("Invite to View") {
                                inviteContact(endpointId: entry.endpointId, name: entry.contact.name, role: .viewer)
                            }
                            .controlSize(.small)
                            .disabled(state.round == nil || state.isViewer)

                            Button(role: .destructive) {
                                deleteContact(endpointId: entry.endpointId)
                            } label: {
                                Image(systemName: "trash")
                            }
                            .buttonStyle(.borderless)
                            .help("Remove contact")
                        }
                        .padding(.vertical, 3)
                    }
                }

                Divider()

                VStack(alignment: .leading, spacing: 6) {
                    Text("Add Contact")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.secondary)

                    HStack(spacing: 8) {
                        TextField("Name", text: $newContactName)
                            .textFieldStyle(.roundedBorder)
                            .frame(width: 130)
                        TextField("EndpointId", text: $newContactEndpointId)
                            .textFieldStyle(.roundedBorder)
                            .font(.system(.callout, design: .monospaced))
                        TextField("Relay (optional)", text: $newContactRelay)
                            .textFieldStyle(.roundedBorder)
                            .frame(width: 130)
                        Button("Add") {
                            addContact()
                        }
                        .disabled(
                            newContactName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ||
                            newContactEndpointId.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                        )
                    }
                }
            }
        }
    }

    // MARK: - Helpers & Actions

    private func groupBoxCard<Content: View>(
        title: String,
        icon: String,
        @ViewBuilder content: () -> Content
    ) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Label(title, systemImage: icon)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(.primary)
            content()
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.primary.opacity(0.035), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 10, style: .continuous)
                .strokeBorder(Color.primary.opacity(0.08), lineWidth: 1)
        )
    }

    private func roleBadge(text: String, color: Color) -> some View {
        Text(text)
            .font(.system(size: 11, weight: .semibold))
            .foregroundStyle(color)
            .padding(.horizontal, 8)
            .padding(.vertical, 3)
            .background(color.opacity(0.14), in: Capsule())
    }

    private func expiryLabel(for code: PairingCode) -> String {
        let remainingSec = max(0, Int((code.expiresAtMs - FlowIds.nowMs()) / 1000))
        let mins = max(1, (remainingSec + 59) / 60)
        return "Expires in ~\(mins) min"
    }

    private func ensureHostingIfNeeded() throws {
        if state.collabManager.activeSession == nil {
            guard let round = state.round else {
                throw CollabSessionError.noActiveSession
            }
            let session = try state.collabManager.startHosting(round: round)
            state.activeCollabSession = session
        }
    }

    private func generateCode(role: PeerRole) {
        do {
            try ensureHostingIfNeeded()
            let code = try state.collabManager.createPairingCode(role: role)
            state.activePairingCode = code
            state.activeCollabSession = state.collabManager.activeSession
            statusBanner = "Generated \(role.rawValue) pairing code \(code.formatted)."
        } catch {
            statusBanner = "Could not generate pairing code: \(error.localizedDescription)"
        }
    }

    private func closeActivePairingCodeIfNeeded() {
        if let code = state.activePairingCode {
            state.collabManager.closePairingCode(code.code)
            state.activePairingCode = nil
        }
    }

    private func joinWithCode() {
        guard let normalized = PairingCode.normalize(joinCodeInput) else {
            statusBanner = "Invalid pairing code. Expected 8 Crockford Base32 characters."
            return
        }
        let hostId = joinHostEndpointInput.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !hostId.isEmpty else {
            statusBanner = "Pairing code \(PairingCode(code: normalized, role: .editor, roundId: "").formatted) validated. Enter the host Endpoint ID or accept a LAN/contact invite to dial."
            return
        }
        do {
            let roundId = state.round?.id ?? ""
            try state.collabManager.joinWithPairingCode(normalized, hostEndpointId: hostId, roundId: roundId)
            state.activeCollabSession = state.collabManager.activeSession
            statusBanner = "Dialed host with pairing code \(normalized)."
            joinCodeInput = ""
        } catch {
            statusBanner = "Failed to join: \(error.localizedDescription)"
        }
    }

    private func inviteContact(endpointId: String, name: String, role: PeerRole) {
        guard let round = state.round else { return }
        do {
            try ensureHostingIfNeeded()
            _ = try state.collabManager.sendInvite(
                to: endpointId,
                role: role,
                roundTitle: round.displayTitle()
            )
            state.activeCollabSession = state.collabManager.activeSession
            statusBanner = "Sent \(role.rawValue) invite to \(name)."
        } catch {
            statusBanner = "Invite recorded for \(name) (peer not currently reachable on local bus)."
        }
    }

    private func acceptInvite(_ invite: CollabInvite) {
        do {
            let session = try state.collabManager.acceptInvite(id: invite.id)
            state.activeCollabSession = session
            state.pendingInvites = state.collabManager.pendingInvites
            if let projected = try? state.collabManager.exportLocalRound() {
                state.loadRoundIntoSession(projected, fileURL: nil, mtimeMs: nil)
            }
            statusBanner = "Joined \(invite.roundTitle) as \(invite.role.rawValue)."
        } catch {
            statusBanner = "Failed to accept invite: \(error.localizedDescription)"
        }
    }

    private func disconnectPeer(_ peer: ConnectedPeer) {
        do {
            try state.collabManager.disconnectPeer(peer.endpointId)
            state.activeCollabSession = state.collabManager.activeSession
            state.visiblePeerPresences = state.collabManager.visiblePeers()
            statusBanner = "Disconnected \(peer.displayName)."
        } catch {
            statusBanner = "Could not disconnect peer: \(error.localizedDescription)"
        }
    }

    private func addContact() {
        let endpoint = newContactEndpointId.trimmingCharacters(in: .whitespacesAndNewlines)
        let name = newContactName.trimmingCharacters(in: .whitespacesAndNewlines)
        let relayRaw = newContactRelay.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !endpoint.isEmpty, !name.isEmpty else { return }

        state.updateConfig { cfg in
            cfg.contacts[endpoint] = SavedContact(name: name, relay: relayRaw.isEmpty ? nil : relayRaw)
        }
        newContactEndpointId = ""
        newContactName = ""
        newContactRelay = ""
        statusBanner = "Saved contact \(name)."
    }

    private func deleteContact(endpointId: String) {
        state.updateConfig { cfg in
            cfg.contacts.removeValue(forKey: endpointId)
        }
    }

    private func copyToPasteboard(_ text: String) {
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(text, forType: .string)
    }
}
#endif
