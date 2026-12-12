#if os(macOS)
import FlowCore
import SwiftUI

/// Grouped reference sheet displaying all active keyboard shortcuts (§4).
public struct ShortcutsHelpSheet: View {
    @ObservedObject private var state: AppState
    @State private var searchQuery: String = ""

    private struct ShortcutGroup: Identifiable {
        let id: String
        let title: String
        let icon: String
        let commands: [CommandDef]
    }

    public init(state: AppState) {
        self.state = state
    }

    private var effectiveBindings: [CommandId: KeyChord] {
        var typed: [CommandId: String] = [:]
        for (raw, chord) in state.config.keymapOverrides {
            if let cmd = CommandId(rawValue: raw) {
                typed[cmd] = chord
            }
        }
        return Keymap.effectiveBindings(overrides: typed)
    }

    private var groups: [ShortcutGroup] {
        let buckets: [(id: String, title: String, icon: String, namespaces: Set<String>)] = [
            ("file", "Files & Windows", "doc.text", ["window", "flow"]),
            ("format", "Debate Formatting", "textformat", ["format"]),
            ("grid", "Flow Grid, Cells & Rows", "tablecells", ["edit", "cell", "row"]),
            ("sheets", "Sheets & Split View", "rectangle.stack", ["sheet", "split", "round"]),
            ("workspace", "Workspace, Views & Search", "sidebar.left", ["palette", "view", "rfd", "info", "sidebar", "settings", "help", "theme"]),
            ("collab", "Collaboration", "person.2.wave.2", ["collab"]),
        ]

        let q = searchQuery.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let available = CommandRegistry.availableCommands(
            for: state.round,
            cardmirrorEnabled: state.config.cardmirrorEnabled,
            collabEnabled: state.config.collabEnabled,
            isViewer: state.isViewer
        )

        return buckets.compactMap { bucket in
            let matches = available.filter { def in
                guard bucket.namespaces.contains(def.id.namespaceAndAction.namespace) else { return false }
                guard !q.isEmpty else { return true }
                let label = def.displayLabel(for: state.round?.eventDef).lowercased()
                return label.contains(q)
                    || def.id.rawValue.lowercased().contains(q)
                    || def.keywords.contains(where: { $0.lowercased().contains(q) })
            }
            guard !matches.isEmpty else { return nil }
            return ShortcutGroup(id: bucket.id, title: bucket.title, icon: bucket.icon, commands: matches)
        }
    }

    public var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                Image(systemName: "keyboard")
                    .font(.title3)
                    .foregroundStyle(Color.accentColor)

                VStack(alignment: .leading, spacing: 2) {
                    Text("Keyboard Shortcuts")
                        .font(.headline)
                    Text("Customize any shortcut in Settings → Keyboard (⌘,).")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }

                Spacer()

                HStack(spacing: 6) {
                    Image(systemName: "magnifyingglass")
                        .foregroundStyle(.secondary)
                        .font(.caption)
                    TextField("Search shortcuts…", text: $searchQuery)
                        .textFieldStyle(.plain)
                        .frame(width: 170)
                }
                .padding(.horizontal, 8)
                .padding(.vertical, 5)
                .background(Color.primary.opacity(0.06), in: RoundedRectangle(cornerRadius: 7))
            }
            .padding(.horizontal, 18)
            .padding(.vertical, 12)

            Divider()

            ScrollView {
                let bindings = effectiveBindings
                VStack(alignment: .leading, spacing: 16) {
                    gridNavigationCard

                    LazyVGrid(columns: [GridItem(.flexible(), alignment: .top), GridItem(.flexible(), alignment: .top)], spacing: 14) {
                        ForEach(groups) { group in
                            VStack(alignment: .leading, spacing: 8) {
                                Label(group.title, systemImage: group.icon)
                                    .font(.subheadline.weight(.semibold))
                                    .foregroundStyle(.primary)

                                Divider()

                                ForEach(group.commands) { def in
                                    HStack(spacing: 8) {
                                        Text(def.displayLabel(for: state.round?.eventDef))
                                            .font(.callout)
                                            .lineLimit(1)
                                        Spacer(minLength: 4)
                                        if let chord = bindings[def.id] {
                                            Text(chord.macDisplayString)
                                                .font(.system(size: 11.5, weight: .semibold, design: .rounded))
                                                .foregroundStyle(.primary)
                                                .padding(.horizontal, 6)
                                                .padding(.vertical, 2)
                                                .background(Color.primary.opacity(0.08), in: RoundedRectangle(cornerRadius: 4))
                                        } else {
                                            Text("Palette")
                                                .font(.caption2)
                                                .foregroundStyle(.tertiary)
                                        }
                                    }
                                }
                            }
                            .padding(12)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(Color.primary.opacity(0.035), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                            .overlay(
                                RoundedRectangle(cornerRadius: 10, style: .continuous)
                                    .strokeBorder(Color.primary.opacity(0.08), lineWidth: 1)
                            )
                        }
                    }
                }
                .padding(18)
            }

            Divider()

            HStack {
                Button("Customize in Settings…") {
                    state.activeModal = nil
                    state.execute(command: .settingsOpen)
                }
                Spacer()
                Button("Done") {
                    state.activeModal = nil
                }
                .keyboardShortcut(.cancelAction)
                .buttonStyle(.borderedProminent)
            }
            .padding(.horizontal, 18)
            .padding(.vertical, 12)
        }
        .frame(width: 720, height: 580)
    }

    private var gridNavigationCard: some View {
        VStack(alignment: .leading, spacing: 6) {
            Label("Grid Navigation Basics", systemImage: "arrow.up.and.down.and.arrow.left.and.right")
                .font(.subheadline.weight(.semibold))
            HStack(spacing: 16) {
                quickTip("⌘ + Arrows", "Smart jump across filled/empty blocks")
                quickTip("⌥ + ↩", "Insert newline inside cell")
                quickTip("F2 / Type", "Edit selected cell")
                quickTip("⌘M then ↑↓", "Modal block move (↩ commit, ⎋ revert)")
            }
            .font(.caption)
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.accentColor.opacity(0.07), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
    }

    private func quickTip(_ keys: String, _ desc: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(keys)
                .font(.system(size: 11, weight: .semibold, design: .rounded))
                .foregroundStyle(Color.accentColor)
            Text(desc)
                .font(.caption)
                .foregroundStyle(.secondary)
        }
    }
}
#endif
