#if os(macOS)
import AppKit
import FlowCore
import SwiftUI

public enum SettingsTab: String, CaseIterable, Hashable {
    case display
    case editor
    case cardMirror
    case collaboration
    case keyboard
    case updates
}

/// Native macOS Preferences window covering every configurable setting in `EBB_SPEC.md` §11.
public struct SettingsView: View {
    @ObservedObject private var state: AppState
    @State private var selectedTab: SettingsTab
    @State private var shortcutSearch: String = ""
    @State private var recordingCommand: CommandId?
    @State private var shortcutFeedback: String?
    @State private var keyMonitor: Any?

    private static let fontChoices: [(value: String, label: String)] = [
        ("", "System"),
        ("SF Mono", "SF Mono"),
        ("Helvetica Neue", "Helvetica Neue"),
        ("Georgia", "Georgia"),
    ]

    public init(state: AppState, initialTab: SettingsTab = .display) {
        self.state = state
        _selectedTab = State(initialValue: initialTab)
    }

    public var body: some View {
        TabView(selection: $selectedTab) {
            displayTab
                .tabItem { Label("Display", systemImage: "paintbrush") }
                .tag(SettingsTab.display)

            editorTab
                .tabItem { Label("Editor", systemImage: "square.and.pencil") }
                .tag(SettingsTab.editor)

            cardMirrorTab
                .tabItem { Label("CardMirror", systemImage: "link") }
                .tag(SettingsTab.cardMirror)

            collaborationTab
                .tabItem { Label("Collaboration", systemImage: "person.2.wave.2") }
                .tag(SettingsTab.collaboration)

            keyboardTab
                .tabItem { Label("Keyboard", systemImage: "keyboard") }
                .tag(SettingsTab.keyboard)

            updatesTab
                .tabItem { Label("Updates & Config", systemImage: "gearshape.2") }
                .tag(SettingsTab.updates)
        }
        .frame(width: 680, height: 520)
        .onDisappear {
            stopRecordingShortcut()
        }
    }

    // MARK: - Display Tab

    private var displayTab: some View {
        Form {
            Section("Appearance & Typography") {
                Picker("Theme", selection: configBinding(\.theme)) {
                    Text("Light").tag(ThemeMode.light)
                    Text("Dark").tag(ThemeMode.dark)
                    Text("System").tag(ThemeMode.system)
                }
                .pickerStyle(.segmented)

                Picker("Flow Font", selection: configBinding(\.flowFont)) {
                    ForEach(Self.fontChoices, id: \.value) { choice in
                        Text(choice.label).tag(choice.value)
                    }
                }

                VStack(alignment: .leading, spacing: 4) {
                    HStack {
                        Text("Default Grid Zoom")
                        Spacer()
                        Text("\(Int((state.config.defaultGridZoom * 100).rounded()))%")
                            .font(.callout.monospacedDigit())
                            .foregroundStyle(.secondary)
                    }
                    Slider(value: configBinding(\.defaultGridZoom), in: 0.7...1.6, step: 0.05)
                }

                Toggle("Enable Scroll / Pinch Zoom (⌘+Scroll)", isOn: configBinding(\.scrollZoom))
            }

            Section("Flow Grid Layout") {
                Toggle("Align Speeches Horizontally Across Sheets", isOn: configBinding(\.alignSpeeches))
                Toggle("Bold All Cells (Local Display Only)", isOn: configBinding(\.boldCells))
                Toggle("Show Hover Tooltips", isOn: configBinding(\.tooltips))

                Picker("Sidebar Position", selection: configBinding(\.sidebarPosition)) {
                    Text("Left").tag(SidebarPosition.left)
                    Text("Top").tag(SidebarPosition.top)
                    Text("Bottom").tag(SidebarPosition.bottom)
                }
                .pickerStyle(.segmented)

                Stepper(
                    value: configBinding(\.speakingWpm),
                    in: 100...450,
                    step: 10
                ) {
                    HStack {
                        Text("Speaking Speed (Speech Timer)")
                        Spacer()
                        Text("\(state.config.speakingWpm) WPM")
                            .font(.callout.monospacedDigit())
                            .foregroundStyle(.secondary)
                    }
                }
            }

            Section("Side Colors") {
                HStack {
                    ColorPicker(
                        "Affirmative / Gov Color",
                        selection: sideColorBinding(side: .aff),
                        supportsOpacity: false
                    )
                    Spacer()
                    Button("Reset to Default") {
                        state.updateConfig { $0.affColor = nil }
                    }
                    .controlSize(.small)
                    .disabled(state.config.affColor == nil)
                }

                HStack {
                    ColorPicker(
                        "Negative / Opp Color",
                        selection: sideColorBinding(side: .neg),
                        supportsOpacity: false
                    )
                    Spacer()
                    Button("Reset to Default") {
                        state.updateConfig { $0.negColor = nil }
                    }
                    .controlSize(.small)
                    .disabled(state.config.negColor == nil)
                }
            }
        }
        .formStyle(.grouped)
    }

    // MARK: - Editor Tab

    private var editorTab: some View {
        Form {
            Section("Grid Editing Behavior") {
                Toggle("Insert Paste (shift existing cells down instead of overwriting)", isOn: configBinding(\.insertPaste))
                Toggle("Append Edit (typing on a filled cell appends instead of replacing)", isOn: configBinding(\.appendEdit))
                Toggle("Cross-Ex Alternating Enter (Question ↔ Response)", isOn: configBinding(\.cxEnterAlternates))
                Toggle("Enable Vim Keybindings in RFD Editor", isOn: configBinding(\.rfdVim))
            }

            Section("Argument Numbering") {
                TextField("Argument Number Template", text: configBinding(\.argMarker))
                    .font(.system(.body, design: .monospaced))

                HStack {
                    Text("Live Preview")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    Spacer()
                    Text(argMarkerPreview)
                        .font(.system(size: 12.5, weight: .medium, design: .monospaced))
                        .padding(.horizontal, 8)
                        .padding(.vertical, 3)
                        .background(Color.primary.opacity(0.06), in: RoundedRectangle(cornerRadius: 5))
                }

                Text("Supports %Speech% (column short name) and %Number% (auto-incrementing counter).")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }

            Section("Files & Decision View") {
                HStack(spacing: 10) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Default Flows Folder")
                        Text(AppState.defaultFlowsDirectory(config: state.config).path)
                            .font(.caption.monospaced())
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                            .truncationMode(.middle)
                    }
                    Spacer()
                    Button("Choose…") {
                        chooseFlowsDirectory()
                    }
                    if state.config.flowsDir != nil {
                        Button("Reset") {
                            state.updateConfig { $0.flowsDir = nil }
                        }
                        .controlSize(.small)
                    }
                }

                Stepper(
                    value: configBinding(\.decisionSpeeches),
                    in: 1...8
                ) {
                    HStack {
                        Text("Decision View Trailing Speeches")
                        Spacer()
                        Text("\(state.config.decisionSpeeches) speech\(state.config.decisionSpeeches == 1 ? "" : "es")")
                            .font(.callout.monospacedDigit())
                            .foregroundStyle(.secondary)
                    }
                }
            }
        }
        .formStyle(.grouped)
    }

    // MARK: - CardMirror Tab

    private var cardMirrorTab: some View {
        Form {
            Section("CardMirror Loopback Bridge") {
                Toggle("Enable CardMirror Bridge", isOn: configBinding(\.cardmirrorEnabled))

                HStack(spacing: 8) {
                    Circle()
                        .fill(cardMirrorStatusColor)
                        .frame(width: 9, height: 9)
                    Text(cardMirrorStatusLabel)
                        .font(.callout)
                    Spacer()
                    Button("Refresh") {
                        state.syncServicesWithConfig()
                    }
                    .controlSize(.small)
                    .disabled(!state.config.cardmirrorEnabled)
                }

                VStack(alignment: .leading, spacing: 2) {
                    Text("Bridge Handshake Directory")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    Text(state.cardMirrorBridge.store.directory.path)
                        .font(.caption.monospaced())
                        .foregroundStyle(.secondary)
                        .textSelection(.enabled)
                        .lineLimit(2)
                }
            }

            Section("Inbound & Outbound Behavior") {
                Toggle("Insert Blank Row Between Consecutive Arguments", isOn: configBinding(\.cardmirrorSpaceArguments))
                    .disabled(!state.config.cardmirrorEnabled)

                Picker("Outbound Text Type (Send to Doc)", selection: configBinding(\.cardmirrorTextType)) {
                    ForEach(CardMirrorTextType.allCases, id: \.self) { kind in
                        Text(kind.rawValue.capitalized).tag(kind)
                    }
                }
                .disabled(!state.config.cardmirrorEnabled)
            }

            Section {
                Toggle("Push Local Edits Back to Source Document", isOn: configBinding(\.cardmirrorPushEdits))
                    .disabled(!state.config.cardmirrorEnabled)

                Text("Separate opt-in. When enabled, settled manual first-line edits on locally linked cells push /replace back to CardMirror, and mid-run insertions bounded by linked cells push /insert-after. Emptying a cell never deletes document text.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            } header: {
                Text("Two-Way Sync (Opt-In)")
            }
        }
        .formStyle(.grouped)
    }

    // MARK: - Collaboration Tab

    private var collaborationTab: some View {
        Form {
            Section("Privacy & Networking") {
                Toggle("Enable Peer-to-Peer Collaboration", isOn: configBinding(\.collabEnabled))

                Toggle("Allow Relay Fallback Across Networks", isOn: configBinding(\.collabRelayEnabled))
                    .disabled(!state.config.collabEnabled)

                Toggle("Keep Listening Between Rounds (Idle Invites & Auto-Resume)", isOn: configBinding(\.collabListenEnabled))
                    .disabled(!state.config.collabEnabled)

                Toggle("Show Read-Only Viewer Cursors on Grid", isOn: configBinding(\.collabShowViewers))
                    .disabled(!state.config.collabEnabled)
            }

            Section("Local Identity") {
                TextField(
                    "Broadcast Display Name",
                    text: configBinding(\.collabName),
                    prompt: Text(ProcessInfo.processInfo.hostName)
                )

                HStack(spacing: 8) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Local Endpoint ID")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                        Text(state.collabManager.identity.endpointId)
                            .font(.caption.monospaced())
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                            .truncationMode(.middle)
                            .textSelection(.enabled)
                    }
                    Spacer()
                    Button {
                        NSPasteboard.general.clearContents()
                        NSPasteboard.general.setString(state.collabManager.identity.endpointId, forType: .string)
                        state.showToast("Copied Endpoint ID.")
                    } label: {
                        Label("Copy", systemImage: "doc.on.doc")
                    }
                    .controlSize(.small)
                }
            }
        }
        .formStyle(.grouped)
    }

    // MARK: - Keyboard Tab

    private var filteredCommands: [CommandDef] {
        let q = shortcutSearch.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !q.isEmpty else { return CommandRegistry.all }
        return CommandRegistry.all.filter { def in
            def.label.lowercased().contains(q)
                || def.id.rawValue.lowercased().contains(q)
                || def.keywords.contains(where: { $0.lowercased().contains(q) })
        }
    }

    private var keyboardTab: some View {
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                HStack(spacing: 6) {
                    Image(systemName: "magnifyingglass")
                        .foregroundStyle(.secondary)
                    TextField("Filter commands…", text: $shortcutSearch)
                        .textFieldStyle(.plain)
                }
                .padding(.horizontal, 8)
                .padding(.vertical, 5)
                .background(Color.primary.opacity(0.06), in: RoundedRectangle(cornerRadius: 7))

                Button("Reset All Defaults") {
                    stopRecordingShortcut()
                    state.updateConfig { $0.keymapOverrides.removeAll() }
                    shortcutFeedback = "Restored all default keyboard shortcuts."
                }
                .disabled(state.config.keymapOverrides.isEmpty)
            }
            .padding(14)

            if let feedback = shortcutFeedback {
                HStack(spacing: 6) {
                    Image(systemName: "info.circle.fill")
                        .foregroundStyle(Color.accentColor)
                    Text(feedback)
                        .font(.caption)
                    Spacer()
                    Button {
                        shortcutFeedback = nil
                    } label: {
                        Image(systemName: "xmark")
                            .font(.caption2)
                    }
                    .buttonStyle(.plain)
                }
                .padding(.horizontal, 14)
                .padding(.bottom, 8)
            }

            Divider()

            List {
                ForEach(filteredCommands) { def in
                    let effective = effectiveBinding(for: def.id)
                    let isOverridden = state.config.keymapOverrides[def.id.rawValue] != nil
                    let isRecordingThis = recordingCommand == def.id

                    HStack(spacing: 10) {
                        VStack(alignment: .leading, spacing: 1) {
                            Text(def.displayLabel(for: state.round?.eventDef))
                                .font(.callout.weight(.medium))
                            Text(def.id.rawValue)
                                .font(.caption2.monospaced())
                                .foregroundStyle(.secondary)
                        }

                        Spacer()

                        if isRecordingThis {
                            Text("Press shortcut… (Esc cancels)")
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(Color.accentColor)
                                .padding(.horizontal, 8)
                                .padding(.vertical, 3)
                                .background(Color.accentColor.opacity(0.14), in: RoundedRectangle(cornerRadius: 5))
                        } else if let chord = effective {
                            Text(chord.macDisplayString)
                                .font(.system(size: 12, weight: .semibold, design: .rounded))
                                .padding(.horizontal, 8)
                                .padding(.vertical, 3)
                                .background(
                                    isOverridden ? Color.accentColor.opacity(0.16) : Color.primary.opacity(0.07),
                                    in: RoundedRectangle(cornerRadius: 5)
                                )
                        } else {
                            Text("Unbound")
                                .font(.caption)
                                .foregroundStyle(.tertiary)
                        }

                        Button(isRecordingThis ? "Cancel" : "Record…") {
                            if isRecordingThis {
                                stopRecordingShortcut()
                            } else {
                                beginRecordingShortcut(for: def.id)
                            }
                        }
                        .controlSize(.small)
                        .frame(width: 68)

                        Button("Reset") {
                            if isRecordingThis { stopRecordingShortcut() }
                            state.updateConfig { cfg in
                                cfg.keymapOverrides.removeValue(forKey: def.id.rawValue)
                            }
                            shortcutFeedback = "Reset \"\(def.label)\" to default."
                        }
                        .controlSize(.small)
                        .disabled(!isOverridden)
                    }
                    .padding(.vertical, 2)
                }
            }
            .listStyle(.inset)
        }
    }

    // MARK: - Updates & Config Tab

    private var updatesTab: some View {
        Form {
            Section("Desktop Updates") {
                Toggle("Check for Signed Updates Automatically", isOn: configBinding(\.autoCheckEnabled))
                Text("Update checks are opt-in and never install automatically without explicit confirmation.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }

            Section("Configuration File (config.toml)") {
                VStack(alignment: .leading, spacing: 4) {
                    Text("Live TOML Sync")
                        .font(.callout.weight(.medium))
                    Text(state.configStore.fileURL.path)
                        .font(.caption.monospaced())
                        .foregroundStyle(.secondary)
                        .textSelection(.enabled)
                }

                HStack {
                    Button {
                        try? state.configStore.save(state.config)
                        NSWorkspace.shared.activateFileViewerSelecting([state.configStore.fileURL])
                    } label: {
                        Label("Reveal config.toml in Finder", systemImage: "folder")
                    }
                    .buttonStyle(.borderedProminent)

                    Spacer()
                }
            }
        }
        .formStyle(.grouped)
    }

    // MARK: - Bindings & Helpers

    private func configBinding<T>(_ keyPath: WritableKeyPath<AppConfig, T>) -> Binding<T> {
        Binding(
            get: { state.config[keyPath: keyPath] },
            set: { newValue in
                state.updateConfig { cfg in
                    cfg[keyPath: keyPath] = newValue
                }
            }
        )
    }

    private func sideColorBinding(side: Side) -> Binding<Color> {
        Binding(
            get: { AppTheme.sideColor(side, config: state.config) },
            set: { newColor in
                let hex = Self.hexString(from: newColor)
                state.updateConfig { cfg in
                    switch side {
                    case .aff: cfg.affColor = hex
                    case .neg: cfg.negColor = hex
                    }
                }
            }
        )
    }

    private static func hexString(from color: Color) -> String {
        let nsColor = NSColor(color)
        guard let srgb = nsColor.usingColorSpace(.sRGB) else {
            return AppConfig.defaultAffColor
        }
        let r = Int((max(0, min(1, srgb.redComponent)) * 255).rounded())
        let g = Int((max(0, min(1, srgb.greenComponent)) * 255).rounded())
        let b = Int((max(0, min(1, srgb.blueComponent)) * 255).rounded())
        return String(format: "#%02X%02X%02X", r, g, b)
    }

    private var argMarkerPreview: String {
        let raw = state.config.argMarker.isEmpty ? GridEngine.defaultArgMarkerTemplate : state.config.argMarker
        let withNum = raw.contains("%Number%") ? raw : (raw + "%Number%")
        return withNum
            .replacingOccurrences(of: "%Speech%", with: "2AC")
            .replacingOccurrences(of: "%Number%", with: "1")
            + "Non-unique — economy already contracting"
    }

    private var cardMirrorStatusColor: Color {
        if !state.config.cardmirrorEnabled { return .secondary }
        return state.isCardMirrorPeerRunning ? .green : .orange
    }

    private var cardMirrorStatusLabel: String {
        if !state.config.cardmirrorEnabled {
            return "Bridge Disabled (no loopback socket open)"
        }
        if state.isCardMirrorPeerRunning {
            if let port = state.cardMirrorBridge.listeningPort {
                return "Connected — Listening on 127.0.0.1:\(port)"
            }
            return "Connected — CardMirror Active"
        }
        return "Waiting for CardMirror (listener activates lazily when CardMirror runs)"
    }

    private func chooseFlowsDirectory() {
        let panel = NSOpenPanel()
        panel.title = "Choose Default Flows Folder"
        panel.canChooseFiles = false
        panel.canChooseDirectories = true
        panel.allowsMultipleSelection = false
        panel.canCreateDirectories = true
        if panel.runModal() == .OK, let url = panel.url {
            state.updateConfig { $0.flowsDir = url.path }
        }
    }

    private func effectiveBinding(for command: CommandId) -> KeyChord? {
        var typedOverrides: [CommandId: String] = [:]
        for (rawId, rawChord) in state.config.keymapOverrides {
            if let cmd = CommandId(rawValue: rawId) {
                typedOverrides[cmd] = rawChord
            }
        }
        return Keymap.effectiveBindings(overrides: typedOverrides)[command]
    }

    // MARK: - Interactive Shortcut Recording

    private func beginRecordingShortcut(for command: CommandId) {
        stopRecordingShortcut()
        recordingCommand = command
        state.isRecordingShortcut = true
        shortcutFeedback = "Press any key combination with ⌘, ⌥, or ⌃ to bind \"\(CommandRegistry.definition(for: command).label)\". Press Escape to cancel."

        keyMonitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { event in
            let flags = event.modifierFlags.intersection(.deviceIndependentFlagsMask)
            let keyCode = event.keyCode
            let chars = event.charactersIgnoringModifiers
            let shouldConsume = MainActor.assumeIsolated {
                handleRecordedKeyEvent(flags: flags, keyCode: keyCode, charactersIgnoringModifiers: chars)
            }
            return shouldConsume ? nil : event
        }
    }

    private func stopRecordingShortcut() {
        if let monitor = keyMonitor {
            NSEvent.removeMonitor(monitor)
            keyMonitor = nil
        }
        recordingCommand = nil
        state.isRecordingShortcut = false
    }

    private func handleRecordedKeyEvent(
        flags: NSEvent.ModifierFlags,
        keyCode: UInt16,
        charactersIgnoringModifiers: String?
    ) -> Bool {
        guard let targetCommand = recordingCommand else { return false }

        let meta = flags.contains(.command)
        let ctrl = flags.contains(.control)
        let alt = flags.contains(.option)
        let shift = flags.contains(.shift)

        // Plain Escape cancels recording without changing binding.
        if keyCode == 53 && !meta && !ctrl && !alt && !shift {
            stopRecordingShortcut()
            shortcutFeedback = "Cancelled shortcut recording."
            return true
        }

        // Plain Delete/Backspace unbinds the command.
        if (keyCode == 51 || keyCode == 117) && !meta && !ctrl && !alt && !shift {
            state.updateConfig { cfg in
                if Keymap.defaultBindings[targetCommand] == nil {
                    cfg.keymapOverrides.removeValue(forKey: targetCommand.rawValue)
                } else {
                    cfg.keymapOverrides[targetCommand.rawValue] = ""
                }
            }
            stopRecordingShortcut()
            shortcutFeedback = "Unbound \"\(CommandRegistry.definition(for: targetCommand).label)\"."
            return true
        }

        guard let keyName = Self.canonicalKeyName(keyCode: keyCode, charactersIgnoringModifiers: charactersIgnoringModifiers) else {
            return true
        }

        let isFunctionKey = keyName.hasPrefix("F") && Int(keyName.dropFirst()) != nil
        guard meta || ctrl || alt || isFunctionKey else {
            shortcutFeedback = "Include ⌘, ⌥, or ⌃ in the shortcut."
            return true
        }

        let chord = KeyChord(meta: meta, ctrl: ctrl, alt: alt, shift: shift, key: keyName)
        if Keymap.isReserved(chord) {
            shortcutFeedback = "\(chord.macDisplayString) is reserved by macOS and cannot be bound."
            return true
        }

        state.updateConfig { cfg in
            if Keymap.defaultBindings[targetCommand] == chord {
                cfg.keymapOverrides.removeValue(forKey: targetCommand.rawValue)
            } else {
                cfg.keymapOverrides[targetCommand.rawValue] = chord.canonical
            }
        }
        stopRecordingShortcut()
        shortcutFeedback = "Bound \"\(CommandRegistry.definition(for: targetCommand).label)\" to \(chord.macDisplayString)."
        return true
    }

    private static func canonicalKeyName(keyCode: UInt16, charactersIgnoringModifiers: String?) -> String? {
        switch keyCode {
        case 36, 76: return "Enter"
        case 51: return "Backspace"
        case 117: return "Delete"
        case 53: return "Escape"
        case 48: return "Tab"
        case 49: return "Space"
        case 126: return "ArrowUp"
        case 125: return "ArrowDown"
        case 123: return "ArrowLeft"
        case 124: return "ArrowRight"
        case 122: return "F1"
        case 120: return "F2"
        case 99: return "F3"
        case 118: return "F4"
        case 96: return "F5"
        case 97: return "F6"
        case 98: return "F7"
        case 100: return "F8"
        case 101: return "F9"
        case 109: return "F10"
        case 103: return "F11"
        case 111: return "F12"
        default:
            guard let chars = charactersIgnoringModifiers, !chars.isEmpty else { return nil }
            let lower = chars.lowercased()
            guard lower.count == 1 else { return nil }
            return lower
        }
    }
}
#endif
