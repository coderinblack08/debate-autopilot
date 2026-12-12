#if os(macOS)
import AppKit
import FlowCore
import SwiftUI

/// Native Apple HIG start screen for creating new `.ebb` rounds, opening existing flows,
/// reviewing recent rounds, and responding to incoming collaboration invites.
public struct StartScreenView: View {
    @ObservedObject public var state: AppState
    @State private var pfFirstSide: Side = .aff
    @State private var hoveredEvent: EventId?
    @State private var hoveredRecentPath: String?

    public init(state: AppState) {
        self.state = state
    }

    private let eventColumns: [GridItem] = [
        GridItem(.flexible(), spacing: 14),
        GridItem(.flexible(), spacing: 14),
    ]

    public var body: some View {
        ZStack(alignment: .bottom) {
            Color(nsColor: .windowBackgroundColor)
                .ignoresSafeArea()

            ScrollView(.vertical) {
                VStack(alignment: .leading, spacing: 28) {
                    heroHeader

                    if !state.pendingInvites.isEmpty {
                        pendingInvitesBanner
                    }

                    newRoundSection

                    recentRoundsSection
                }
                .padding(.horizontal, 40)
                .padding(.vertical, 36)
                .frame(maxWidth: 820)
                .frame(maxWidth: .infinity)
            }

            if let toast = state.toastMessage {
                HStack(spacing: 8) {
                    Image(systemName: "info.circle.fill")
                        .foregroundStyle(.secondary)
                    Text(toast)
                        .font(.callout)
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 9)
                .background(.regularMaterial, in: Capsule())
                .overlay(
                    Capsule()
                        .strokeBorder(Color(nsColor: .separatorColor).opacity(0.6), lineWidth: 0.75)
                )
                .shadow(color: .black.opacity(0.12), radius: 10, y: 4)
                .padding(.bottom, 20)
                .transition(.move(edge: .bottom).combined(with: .opacity))
            }
        }
        .animation(.easeInOut(duration: 0.2), value: state.toastMessage)
        .frame(minWidth: 640, minHeight: 520)
    }

    // MARK: - Hero Header

    private var heroHeader: some View {
        HStack(spacing: 18) {
            ZStack {
                RoundedRectangle(cornerRadius: 16, style: .continuous)
                    .fill(
                        LinearGradient(
                            colors: [
                                Color.accentColor,
                                Color.accentColor.opacity(0.75),
                            ],
                            startPoint: .topLeading,
                            endPoint: .bottomTrailing
                        )
                    )
                    .frame(width: 60, height: 60)
                    .overlay(
                        RoundedRectangle(cornerRadius: 16, style: .continuous)
                            .strokeBorder(.white.opacity(0.22), lineWidth: 1)
                    )
                    .shadow(color: Color.accentColor.opacity(0.28), radius: 10, y: 4)

                Image(systemName: "rectangle.split.3x1.fill")
                    .font(.system(size: 26, weight: .semibold))
                    .foregroundStyle(.white)
            }

            VStack(alignment: .leading, spacing: 4) {
                Text("DebateAutopilot")
                    .font(.system(size: 28, weight: .bold, design: .rounded))
                    .foregroundStyle(.primary)

                Text("Fast, local-first debate flowing for Policy, Public Forum, Lincoln-Douglas, and Parliamentary.")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
            }

            Spacer()

            Button {
                state.execute(command: .settingsOpen)
            } label: {
                Image(systemName: "gearshape")
                    .font(.system(size: 14, weight: .medium))
            }
            .buttonStyle(.bordered)
            .controlSize(.regular)
            .help("Settings (⌘,)")
        }
    }

    // MARK: - Pending Collaboration Invites

    private var pendingInvitesBanner: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                Image(systemName: "person.2.wave.2.fill")
                    .foregroundStyle(Color.accentColor)
                Text("Incoming Collaboration Invites")
                    .font(.headline)
                Spacer()
                Text("\(state.pendingInvites.count)")
                    .font(.caption.weight(.semibold))
                    .padding(.horizontal, 8)
                    .padding(.vertical, 2)
                    .background(Color.accentColor.opacity(0.14), in: Capsule())
                    .foregroundStyle(Color.accentColor)
            }

            ForEach(state.pendingInvites) { invite in
                HStack(spacing: 12) {
                    Circle()
                        .fill(Color(nsColor: AppTheme.peerColor(for: invite.fromEndpointId)))
                        .frame(width: 10, height: 10)

                    VStack(alignment: .leading, spacing: 2) {
                        HStack(spacing: 6) {
                            Text(invite.roundTitle)
                                .font(.body.weight(.semibold))
                                .lineLimit(1)

                            Text(invite.role == .editor ? "Editor" : "Viewer")
                                .font(.caption2.weight(.semibold))
                                .padding(.horizontal, 6)
                                .padding(.vertical, 2)
                                .background(
                                    (invite.role == .editor ? Color.accentColor : Color.secondary).opacity(0.14),
                                    in: Capsule()
                                )
                                .foregroundStyle(invite.role == .editor ? Color.accentColor : .secondary)
                        }

                        Text("Invited by \(invite.fromDisplayName)")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }

                    Spacer()

                    Button("Decline") {
                        declineInvite(invite)
                    }
                    .buttonStyle(.bordered)
                    .controlSize(.small)

                    Button("Accept") {
                        acceptInvite(invite)
                    }
                    .buttonStyle(.borderedProminent)
                    .controlSize(.small)
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 10)
                .background(Color(nsColor: .controlBackgroundColor), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: 10, style: .continuous)
                        .strokeBorder(Color(nsColor: .separatorColor).opacity(0.6), lineWidth: 0.75)
                )
            }
        }
        .padding(16)
        .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .strokeBorder(Color.accentColor.opacity(0.35), lineWidth: 1)
        )
    }

    // MARK: - New Round Section

    private var newRoundSection: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(alignment: .center, spacing: 12) {
                Text("New Round")
                    .font(.title3.weight(.semibold))

                Spacer()

                HStack(spacing: 8) {
                    Text("PF First Speaker:")
                        .font(.caption)
                        .foregroundStyle(.secondary)

                    Picker("PF First Speaker", selection: $pfFirstSide) {
                        Text("Aff First").tag(Side.aff)
                        Text("Neg First").tag(Side.neg)
                    }
                    .pickerStyle(.segmented)
                    .labelsHidden()
                    .frame(width: 170)
                    .controlSize(.small)
                }
            }

            LazyVGrid(columns: eventColumns, spacing: 14) {
                ForEach(EventId.allCases, id: \.self) { eventId in
                    eventCard(for: eventId)
                }
            }
        }
    }

    private func eventCard(for eventId: EventId) -> some View {
        let def = DebateEvents.event(for: eventId)
        let firstSide: Side = eventId == .pf ? pfFirstSide : .aff
        let speeches = def.speechOrder(firstSide: firstSide)
        let isHovered = hoveredEvent == eventId

        return Button {
            state.createNewRound(event: eventId, firstSide: firstSide)
        } label: {
            VStack(alignment: .leading, spacing: 10) {
                HStack(alignment: .top) {
                    VStack(alignment: .leading, spacing: 3) {
                        Text(def.name)
                            .font(.headline)
                            .foregroundStyle(.primary)

                        Text("\(speeches.count) speeches · \(def.affLabel.label)/\(def.negLabel.label)")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }

                    Spacer()

                    Image(systemName: eventSymbol(for: eventId))
                        .font(.system(size: 16, weight: .semibold))
                        .foregroundStyle(isHovered ? Color.accentColor : .secondary)
                        .frame(width: 30, height: 30)
                        .background(
                            (isHovered ? Color.accentColor.opacity(0.14) : Color(nsColor: .quaternaryLabelColor).opacity(0.25)),
                            in: RoundedRectangle(cornerRadius: 8, style: .continuous)
                        )
                }

                HStack(spacing: 6) {
                    sidePill(label: def.affLabel.label, side: .aff)
                    sidePill(label: def.negLabel.label, side: .neg)

                    if let cx = def.crossEx {
                        Text(cx.title)
                            .font(.caption2.weight(.medium))
                            .foregroundStyle(.secondary)
                            .padding(.horizontal, 7)
                            .padding(.vertical, 2)
                            .background(Color(nsColor: .quaternaryLabelColor).opacity(0.22), in: Capsule())
                    }

                    Spacer()

                    if eventId == .pf {
                        Text(pfFirstSide == .aff ? "Aff 1st" : "Neg 1st")
                            .font(.caption2.weight(.semibold))
                            .foregroundStyle(AppTheme.sideColor(pfFirstSide, config: state.config))
                    }
                }
            }
            .padding(16)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(
                RoundedRectangle(cornerRadius: 12, style: .continuous)
                    .fill(Color(nsColor: .controlBackgroundColor))
            )
            .overlay(
                RoundedRectangle(cornerRadius: 12, style: .continuous)
                    .strokeBorder(
                        isHovered ? Color.accentColor.opacity(0.65) : Color(nsColor: .separatorColor).opacity(0.65),
                        lineWidth: isHovered ? 1.25 : 0.75
                    )
            )
            .shadow(color: .black.opacity(isHovered ? 0.08 : 0.03), radius: isHovered ? 8 : 3, y: isHovered ? 3 : 1)
        }
        .buttonStyle(.plain)
        .onHover { hovering in
            hoveredEvent = hovering ? eventId : (hoveredEvent == eventId ? nil : hoveredEvent)
        }
    }

    private func sidePill(label: String, side: Side) -> some View {
        let color = AppTheme.sideColor(side, config: state.config)
        return HStack(spacing: 4) {
            Circle()
                .fill(color)
                .frame(width: 6, height: 6)
            Text(label)
                .font(.caption2.weight(.semibold))
                .foregroundStyle(color)
        }
        .padding(.horizontal, 7)
        .padding(.vertical, 2)
        .background(color.opacity(0.11), in: Capsule())
    }

    private func eventSymbol(for eventId: EventId) -> String {
        switch eventId {
        case .policy: return "doc.text.below.ecg"
        case .pf: return "person.2.fill"
        case .ld: return "scale.3d"
        case .parli: return "building.columns.fill"
        }
    }

    // MARK: - Recent Rounds Section

    private var recentRoundsSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .center) {
                Text("Recent Flows")
                    .font(.title3.weight(.semibold))

                Spacer()

                Button {
                    state.openFilePanel()
                } label: {
                    HStack(spacing: 6) {
                        Image(systemName: "folder")
                        Text("Open Flow…")
                        Text("O")
                            .font(.caption2.weight(.semibold))
                            .foregroundStyle(.secondary)
                            .padding(.horizontal, 5)
                            .padding(.vertical, 1)
                            .background(Color(nsColor: .quaternaryLabelColor).opacity(0.3), in: RoundedRectangle(cornerRadius: 4, style: .continuous))
                    }
                }
                .buttonStyle(.bordered)
                .controlSize(.regular)
                .keyboardShortcut("o", modifiers: [])
            }

            if state.recentFlows.isEmpty {
                VStack(spacing: 8) {
                    Image(systemName: "tray")
                        .font(.system(size: 24))
                        .foregroundStyle(.tertiary)
                    Text("No recent .ebb rounds")
                        .font(.callout.weight(.medium))
                        .foregroundStyle(.secondary)
                    Text("Start a new round above or press O to open an existing .ebb flow file.")
                        .font(.caption)
                        .foregroundStyle(.tertiary)
                }
                .frame(maxWidth: .infinity)
                .padding(.vertical, 32)
                .background(
                    RoundedRectangle(cornerRadius: 12, style: .continuous)
                        .fill(Color(nsColor: .controlBackgroundColor).opacity(0.6))
                )
                .overlay(
                    RoundedRectangle(cornerRadius: 12, style: .continuous)
                        .strokeBorder(Color(nsColor: .separatorColor).opacity(0.5), lineWidth: 0.75)
                )
            } else {
                VStack(spacing: 0) {
                    ForEach(Array(state.recentFlows.enumerated()), id: \.element.path) { index, entry in
                        recentRow(entry)
                        if index < state.recentFlows.count - 1 {
                            Divider()
                                .padding(.leading, 14)
                        }
                    }
                }
                .background(
                    RoundedRectangle(cornerRadius: 12, style: .continuous)
                        .fill(Color(nsColor: .controlBackgroundColor))
                )
                .overlay(
                    RoundedRectangle(cornerRadius: 12, style: .continuous)
                        .strokeBorder(Color(nsColor: .separatorColor).opacity(0.65), lineWidth: 0.75)
                )
            }
        }
    }

    private func recentRow(_ entry: RecentFlowEntry) -> some View {
        let isHovered = hoveredRecentPath == entry.path
        let fileURL = URL(fileURLWithPath: entry.path)

        return Button {
            state.openRound(at: fileURL)
        } label: {
            HStack(spacing: 12) {
                Text(shortEventBadge(for: entry.event))
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(Color.accentColor)
                    .padding(.horizontal, 8)
                    .padding(.vertical, 3)
                    .background(Color.accentColor.opacity(0.12), in: Capsule())
                    .frame(minWidth: 54)

                VStack(alignment: .leading, spacing: 2) {
                    Text(entry.title)
                        .font(.body.weight(.medium))
                        .foregroundStyle(.primary)
                        .lineLimit(1)

                    Text(abbreviatedPath(fileURL))
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                        .truncationMode(.middle)
                }

                Spacer()

                Text(relativeTimestamp(fromMs: entry.updatedAt))
                    .font(.caption)
                    .foregroundStyle(.tertiary)
                    .monospacedDigit()

                Image(systemName: "chevron.right")
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(.tertiary)
                    .opacity(isHovered ? 1 : 0.4)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 10)
            .background(isHovered ? Color.accentColor.opacity(0.08) : Color.clear)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { hovering in
            hoveredRecentPath = hovering ? entry.path : (hoveredRecentPath == entry.path ? nil : hoveredRecentPath)
        }
        .contextMenu {
            Button("Open") {
                state.openRound(at: fileURL)
            }
            Button("Reveal in Finder") {
                NSWorkspace.shared.activateFileViewerSelecting([fileURL])
            }
            Divider()
            Button("Remove from Recents", role: .destructive) {
                if let updated = try? state.recentsStore.remove(path: entry.path) {
                    state.recentFlows = updated
                }
            }
        }
    }

    // MARK: - Actions & Formatters

    private func acceptInvite(_ invite: CollabInvite) {
        do {
            let session = try state.collabManager.acceptInvite(id: invite.id)
            state.activeCollabSession = session
            state.pendingInvites = state.collabManager.pendingInvites
            if let projected = try? state.collabManager.exportLocalRound() {
                state.loadRoundIntoSession(projected, fileURL: nil, mtimeMs: nil)
            }
            state.showToast("Joined \"\(invite.roundTitle)\" from \(invite.fromDisplayName).")
        } catch {
            state.showToast("Could not accept invite: \(error.localizedDescription)")
        }
    }

    private func declineInvite(_ invite: CollabInvite) {
        do {
            try state.collabManager.declineInvite(id: invite.id)
            state.pendingInvites = state.collabManager.pendingInvites
        } catch {
            state.showToast("Could not decline invite: \(error.localizedDescription)")
        }
    }

    private func shortEventBadge(for event: EventId) -> String {
        switch event {
        case .policy: return "Policy"
        case .pf: return "PF"
        case .ld: return "LD"
        case .parli: return "Parli"
        }
    }

    private func abbreviatedPath(_ url: URL) -> String {
        let path = url.deletingLastPathComponent().path
        let home = NSHomeDirectory()
        if path.hasPrefix(home) {
            return "~" + path.dropFirst(home.count) + "/" + url.lastPathComponent
        }
        return url.path
    }

    private func relativeTimestamp(fromMs ms: Int64) -> String {
        let date = Date(timeIntervalSince1970: Double(ms) / 1000.0)
        let formatter = RelativeDateTimeFormatter()
        formatter.unitsStyle = .abbreviated
        return formatter.localizedString(for: date, relativeTo: Date())
    }
}
#endif
