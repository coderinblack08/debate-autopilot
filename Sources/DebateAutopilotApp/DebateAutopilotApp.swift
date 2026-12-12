#if os(macOS)
import AppKit
import FlowCore
import Foundation
import SwiftUI

// MARK: - CLI & App Entrypoint

@main
enum DebateAutopilotEntry {
    @MainActor
    static func main() {
        let args = CommandLine.arguments
        if let flagIndex = args.firstIndex(of: "--showcase") {
            let outputPath: String
            if flagIndex + 1 < args.count && !args[flagIndex + 1].hasPrefix("-") {
                outputPath = args[flagIndex + 1]
            } else {
                outputPath = "./showcase-media"
            }
            let outputURL = URL(fileURLWithPath: outputPath, isDirectory: true)
            do {
                try ShowcaseRunner.run(outputDirectory: outputURL)
                Foundation.exit(0)
            } catch {
                fputs("ShowcaseRunner failed: \(error)\n", stderr)
                Foundation.exit(1)
            }
        }
        DebateAutopilotApp.main()
    }
}

// MARK: - Multi-Window Registry & Lifecycle Delegate

@MainActor
final class WindowRegistry: ObservableObject {
    static let shared = WindowRegistry()

    private final class WeakBox {
        weak var value: AppState?
        init(_ value: AppState) { self.value = value }
    }

    private var boxes: [ObjectIdentifier: WeakBox] = [:]
    @Published private(set) var activeState: AppState?
    private lazy var fallbackSettingsState = AppState()

    var settingsState: AppState {
        activeState ?? allStates.first ?? fallbackSettingsState
    }

    var allStates: [AppState] {
        prune()
        return boxes.values.compactMap(\.value)
    }

    var isAnyWindowRecordingShortcut: Bool {
        allStates.contains(where: \.isRecordingShortcut)
    }

    func register(_ state: AppState) {
        boxes[ObjectIdentifier(state)] = WeakBox(state)
        activeState = state
        AppTheme.applyAppearance(state.config.theme)
    }

    func markFocused(_ state: AppState) {
        activeState = state
    }

    func unregister(_ state: AppState) {
        boxes.removeValue(forKey: ObjectIdentifier(state))
        if activeState === state {
            activeState = allStates.first
        }
    }

    func openExternalURLs(_ urls: [URL]) {
        guard let first = urls.first else { return }
        if let target = activeState ?? allStates.first {
            target.openRound(at: first)
        }
    }

    private func prune() {
        boxes = boxes.filter { $0.value.value != nil }
    }
}

final class DebateAutopilotAppDelegate: NSObject, NSApplicationDelegate {
    func application(_ application: NSApplication, open urls: [URL]) {
        Task { @MainActor in
            WindowRegistry.shared.openExternalURLs(urls)
        }
    }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        let states = MainActor.assumeIsolated { WindowRegistry.shared.allStates }
        guard !states.isEmpty else { return .terminateNow }

        Task { @MainActor in
            for state in states {
                await state.flushBeforeExit()
            }
            sender.reply(toApplicationShouldTerminate: true)
        }
        return .terminateLater
    }
}

// MARK: - SwiftUI Application Scene

struct DebateAutopilotApp: App {
    @NSApplicationDelegateAdaptor(DebateAutopilotAppDelegate.self) private var appDelegate
    @ObservedObject private var registry = WindowRegistry.shared

    var body: some Scene {
        WindowGroup("DebateAutopilot", id: "main") {
            DocumentWindowHost()
        }
        .defaultSize(width: 1360, height: 860)
        .commands {
            DebateAutopilotCommands()
            HelpMenuCommands()
        }

        Settings {
            SettingsSceneHost(registry: registry)
        }
    }
}

private struct DocumentWindowHost: View {
    @StateObject private var state = AppState()
    @Environment(\.controlActiveState) private var controlActiveState

    var body: some View {
        RootContentView(state: state)
            .focusedSceneObject(state)
            .navigationTitle(state.windowTitle)
            .preferredColorScheme(AppTheme.colorScheme(for: state.config.theme))
            .onAppear {
                WindowRegistry.shared.register(state)
            }
            .onDisappear {
                WindowRegistry.shared.unregister(state)
                let captured = state
                Task { @MainActor in
                    await captured.flushBeforeExit()
                }
            }
            .onChange(of: controlActiveState) { _, newValue in
                if newValue == .key {
                    WindowRegistry.shared.markFocused(state)
                }
            }
            .onOpenURL { url in
                state.openRound(at: url)
            }
    }
}

private struct SettingsSceneHost: View {
    @ObservedObject var registry: WindowRegistry

    var body: some View {
        SettingsView(state: registry.settingsState)
            .preferredColorScheme(AppTheme.colorScheme(for: registry.settingsState.config.theme))
    }
}

// MARK: - Root Content View (Start Screen + Workspace + Modals + Toast)

public struct RootContentView: View {
    @ObservedObject private var state: AppState

    private enum PresentedSheet: Identifiable, Equatable {
        case roundInfo
        case collab
        case shortcutsHelp
        case bulkAddSheets(Side)

        var id: String {
            switch self {
            case .roundInfo: return "roundInfo"
            case .collab: return "collab"
            case .shortcutsHelp: return "shortcutsHelp"
            case .bulkAddSheets(let side): return "bulkAdd:\(side.rawValue)"
            }
        }
    }

    public init(state: AppState) {
        self.state = state
    }

    private var presentedSheetBinding: Binding<PresentedSheet?> {
        Binding(
            get: {
                switch state.activeModal {
                case .roundInfo: return .roundInfo
                case .collab: return .collab
                case .shortcutsHelp: return .shortcutsHelp
                case .bulkAddSheets(let side): return .bulkAddSheets(side)
                case .commandPalette, nil: return nil
                }
            },
            set: { newValue in
                if newValue == nil {
                    if case .commandPalette = state.activeModal {
                        return
                    }
                    state.activeModal = nil
                }
            }
        )
    }

    public var body: some View {
        ZStack {
            if state.round == nil {
                StartScreenView(state: state)
            } else {
                MainWorkspaceView(state: state)
            }

            if case .commandPalette(let prefix) = state.activeModal {
                CommandPaletteView(state: state, initialPrefix: prefix)
                    .transition(.opacity)
                    .zIndex(50)
            }

            if let toast = state.toastMessage, !toast.isEmpty {
                VStack {
                    Spacer()
                    HStack(spacing: 8) {
                        Image(systemName: "info.circle.fill")
                            .foregroundStyle(Color.accentColor)
                        Text(toast)
                            .font(.callout.weight(.medium))
                    }
                    .padding(.horizontal, 14)
                    .padding(.vertical, 9)
                    .background(.regularMaterial, in: Capsule())
                    .overlay(
                        Capsule().strokeBorder(Color.primary.opacity(0.12), lineWidth: 1)
                    )
                    .shadow(color: Color.black.opacity(0.18), radius: 12, x: 0, y: 6)
                    .padding(.bottom, 22)
                }
                .allowsHitTesting(false)
                .transition(.move(edge: .bottom).combined(with: .opacity))
                .zIndex(60)
            }
        }
        .sheet(item: presentedSheetBinding) { modal in
            switch modal {
            case .roundInfo:
                RoundInfoSheet(state: state)
            case .collab:
                CollabSheet(state: state)
            case .shortcutsHelp:
                ShortcutsHelpSheet(state: state)
            case .bulkAddSheets(let side):
                BulkAddSheetsModal(state: state, side: side)
            }
        }
        .animation(.easeOut(duration: 0.14), value: state.activeModal)
        .animation(.easeOut(duration: 0.18), value: state.toastMessage)
    }
}

// MARK: - Native macOS Menu Bar Commands (§4)

struct DebateAutopilotCommands: Commands {
    @FocusedObject private var focusedState: AppState?
    @Environment(\.openWindow) private var openWindow

    private var activeState: AppState? {
        focusedState ?? WindowRegistry.shared.activeState
    }

    private var isRecording: Bool {
        activeState?.isRecordingShortcut == true || WindowRegistry.shared.isAnyWindowRecordingShortcut
    }

    private var hasRound: Bool {
        activeState?.round != nil
    }

    private var isViewer: Bool {
        activeState?.isViewer == true
    }

    private var eventDef: EventDef {
        activeState?.round?.eventDef ?? DebateEvents.policy
    }

    private var effectiveBindings: [CommandId: KeyChord] {
        guard let overrides = activeState?.config.keymapOverrides else {
            return Keymap.defaultBindings
        }
        var typed: [CommandId: String] = [:]
        for (raw, chord) in overrides {
            if let cmd = CommandId(rawValue: raw) {
                typed[cmd] = chord
            }
        }
        return Keymap.effectiveBindings(overrides: typed)
    }

    private func menuShortcut(for command: CommandId) -> KeyboardShortcut? {
        guard !isRecording, let chord = effectiveBindings[command] else {
            return nil
        }
        return Self.swiftUIShortcut(for: chord)
    }

    private func run(_ command: CommandId) {
        if command == .windowNew {
            openWindow(id: "main")
            return
        }
        activeState?.execute(command: command)
    }

    var body: some Commands {
        // MARK: File Menu
        CommandGroup(replacing: .newItem) {
            Button("New Flow") {
                run(.flowNew)
            }
            .keyboardShortcut(menuShortcut(for: .flowNew))

            Menu("New Round by Event") {
                ForEach(EventId.allCases, id: \.self) { eventId in
                    Button(DebateEvents.event(for: eventId).name) {
                        activeState?.createNewRound(event: eventId)
                    }
                }
            }

            Button("New Window") {
                run(.windowNew)
            }
            .keyboardShortcut(menuShortcut(for: .windowNew))

            Divider()

            Button("Open Flow…") {
                run(.flowOpen)
            }
            .keyboardShortcut(menuShortcut(for: .flowOpen))
        }

        CommandGroup(replacing: .saveItem) {
            Button("Save") {
                run(.flowSave)
            }
            .keyboardShortcut(menuShortcut(for: .flowSave))
            .disabled(!hasRound)

            Button("Save As…") {
                run(.flowSaveAs)
            }
            .keyboardShortcut(menuShortcut(for: .flowSaveAs))
            .disabled(!hasRound)

            Divider()

            Button("Export to Excel (.xlsx)…") {
                run(.flowExport)
            }
            .keyboardShortcut(menuShortcut(for: .flowExport))
            .disabled(!hasRound)

            Button("Reveal in Finder") {
                run(.flowReveal)
            }
            .keyboardShortcut(menuShortcut(for: .flowReveal))
            .disabled(activeState?.currentFileURL == nil)

            Divider()

            Button("Close Flow") {
                run(.flowClose)
            }
            .keyboardShortcut(menuShortcut(for: .flowClose))
            .disabled(!hasRound)
        }

        CommandGroup(replacing: .printItem) {
            Button("Print Round…") {
                if let state = activeState {
                    PrintCoordinator.printCurrentRound(state: state)
                }
            }
            .keyboardShortcut(isRecording ? nil : KeyboardShortcut("p", modifiers: [.command, .option]))
            .disabled(!hasRound)
        }

        // MARK: Edit Menu
        CommandGroup(replacing: .undoRedo) {
            Button("Undo") {
                run(.editUndo)
            }
            .keyboardShortcut(menuShortcut(for: .editUndo))
            .disabled(!hasRound || isViewer)

            Button("Redo") {
                run(.editRedo)
            }
            .keyboardShortcut(menuShortcut(for: .editRedo))
            .disabled(!hasRound || isViewer)
        }

        CommandGroup(after: .textEditing) {
            Divider()

            Button("Find Cells & Switch Sheet…") {
                run(.sheetQuickSwitch)
            }
            .keyboardShortcut(menuShortcut(for: .sheetQuickSwitch))
            .disabled(!hasRound)

            Button("Command Palette…") {
                run(.paletteOpen)
            }
            .keyboardShortcut(menuShortcut(for: .paletteOpen))
        }

        // MARK: Format Menu
        CommandMenu("Format") {
            Button("Bold") {
                run(.formatToggleBold)
            }
            .keyboardShortcut(menuShortcut(for: .formatToggleBold))
            .disabled(!hasRound || isViewer)

            Button("Highlight") {
                run(.formatToggleHighlight)
            }
            .keyboardShortcut(menuShortcut(for: .formatToggleHighlight))
            .disabled(!hasRound || isViewer)

            Button("Card (Evidence)") {
                run(.formatToggleCard)
            }
            .keyboardShortcut(menuShortcut(for: .formatToggleCard))
            .disabled(!hasRound || isViewer)

            Button("Group") {
                run(.formatToggleGroup)
            }
            .keyboardShortcut(menuShortcut(for: .formatToggleGroup))
            .disabled(!hasRound || isViewer)

            Button("Kicked (Strikethrough)") {
                run(.formatToggleKicked)
            }
            .keyboardShortcut(menuShortcut(for: .formatToggleKicked))
            .disabled(!hasRound || isViewer)
        }

        // MARK: Flow Menu
        CommandMenu("Flow") {
            Button("Insert Cell") {
                run(.cellInsert)
            }
            .keyboardShortcut(menuShortcut(for: .cellInsert))
            .disabled(!hasRound || isViewer)

            Button("Insert Cell Below") {
                run(.cellInsertBelow)
            }
            .keyboardShortcut(menuShortcut(for: .cellInsertBelow))
            .disabled(!hasRound || isViewer)

            Divider()

            Button("Insert Row Above") {
                run(.rowInsertAbove)
            }
            .keyboardShortcut(menuShortcut(for: .rowInsertAbove))
            .disabled(!hasRound || isViewer)

            Button("Insert Row Below") {
                run(.rowInsertBelow)
            }
            .keyboardShortcut(menuShortcut(for: .rowInsertBelow))
            .disabled(!hasRound || isViewer)

            Button("Delete Row") {
                run(.rowDelete)
            }
            .keyboardShortcut(menuShortcut(for: .rowDelete))
            .disabled(!hasRound || isViewer)

            Divider()

            Button("Extend to Next Speech") {
                run(.cellExtend)
            }
            .keyboardShortcut(menuShortcut(for: .cellExtend))
            .disabled(!hasRound || isViewer)

            Button("Insert Argument Number") {
                run(.cellNumberArg)
            }
            .keyboardShortcut(menuShortcut(for: .cellNumberArg))
            .disabled(!hasRound || isViewer)

            Button("Move Cells") {
                run(.cellMove)
            }
            .keyboardShortcut(menuShortcut(for: .cellMove))
            .disabled(!hasRound || isViewer)

            Divider()

            Button("New \(eventDef.affLabel.label) Sheet") {
                run(.sheetNewAff)
            }
            .keyboardShortcut(menuShortcut(for: .sheetNewAff))
            .disabled(!hasRound || isViewer)

            Button("New \(eventDef.negLabel.label) Sheet") {
                run(.sheetNewNeg)
            }
            .keyboardShortcut(menuShortcut(for: .sheetNewNeg))
            .disabled(!hasRound || isViewer)

            Button("Bulk Add \(eventDef.affLabel.label) Sheets…") {
                activeState?.activeModal = .bulkAddSheets(.aff)
            }
            .disabled(!hasRound || isViewer)

            Button("Bulk Add \(eventDef.negLabel.label) Sheets…") {
                activeState?.activeModal = .bulkAddSheets(.neg)
            }
            .disabled(!hasRound || isViewer)

            Button("Rename Sheet") {
                run(.sheetRename)
            }
            .keyboardShortcut(menuShortcut(for: .sheetRename))
            .disabled(!hasRound || isViewer)

            Divider()

            Button("Next Sheet") {
                run(.sheetNext)
            }
            .keyboardShortcut(menuShortcut(for: .sheetNext))
            .disabled(!hasRound)

            Button("Previous Sheet") {
                run(.sheetPrev)
            }
            .keyboardShortcut(menuShortcut(for: .sheetPrev))
            .disabled(!hasRound)

            Button("Move Sheet Up") {
                run(.sheetMoveUp)
            }
            .keyboardShortcut(menuShortcut(for: .sheetMoveUp))
            .disabled(!hasRound || isViewer)

            Button("Move Sheet Down") {
                run(.sheetMoveDown)
            }
            .keyboardShortcut(menuShortcut(for: .sheetMoveDown))
            .disabled(!hasRound || isViewer)

            Divider()

            Button("Swap Speaking Order") {
                run(.roundSwapOrder)
            }
            .keyboardShortcut(menuShortcut(for: .roundSwapOrder))
            .disabled(!(activeState?.round?.eventDef.variableOrder == true) || isViewer)

            Button("Round Info & Scouting…") {
                run(.infoOpen)
            }
            .keyboardShortcut(menuShortcut(for: .infoOpen))
            .disabled(!hasRound)
        }

        // MARK: View Menu
        CommandGroup(after: .sidebar) {
            Button("Toggle Split View") {
                run(.splitToggle)
            }
            .keyboardShortcut(menuShortcut(for: .splitToggle))
            .disabled(!hasRound)

            Button("Focus Left Pane") {
                run(.splitFocusLeft)
            }
            .keyboardShortcut(menuShortcut(for: .splitFocusLeft))
            .disabled(!(activeState?.isSplitView == true))

            Button("Focus Right Pane") {
                run(.splitFocusRight)
            }
            .keyboardShortcut(menuShortcut(for: .splitFocusRight))
            .disabled(!(activeState?.isSplitView == true))

            Divider()

            Button("Toggle Decision View") {
                run(.viewDecision)
            }
            .keyboardShortcut(menuShortcut(for: .viewDecision))
            .disabled(!hasRound)

            Button("Toggle RFD Editor") {
                run(.rfdToggle)
            }
            .keyboardShortcut(menuShortcut(for: .rfdToggle))
            .disabled(!hasRound)

            Button("Toggle Sidebar") {
                run(.sidebarToggle)
            }
            .keyboardShortcut(menuShortcut(for: .sidebarToggle))
            .disabled(!hasRound)

            Divider()

            Button("Zoom In") {
                run(.viewZoomIn)
            }
            .keyboardShortcut(menuShortcut(for: .viewZoomIn))
            .disabled(!hasRound)

            Button("Zoom Out") {
                run(.viewZoomOut)
            }
            .keyboardShortcut(menuShortcut(for: .viewZoomOut))
            .disabled(!hasRound)

            Divider()

            Menu("Theme") {
                Button("Light") { run(.themeLight) }
                Button("Dark") { run(.themeDark) }
                Button("System") { run(.themeSystem) }
            }
        }

        // MARK: CardMirror Menu
        CommandMenu("CardMirror") {
            Button("Jump to Source in Document") {
                run(.cellJumpToSource)
            }
            .keyboardShortcut(menuShortcut(for: .cellJumpToSource))
            .disabled(!(activeState?.config.cardmirrorEnabled == true) || !hasRound)

            Button("Send Selection to CardMirror") {
                run(.cellSendToDoc)
            }
            .keyboardShortcut(menuShortcut(for: .cellSendToDoc))
            .disabled(!(activeState?.config.cardmirrorEnabled == true) || !hasRound || isViewer)

            Divider()

            Button(activeState?.config.cardmirrorEnabled == true ? "Disable CardMirror Bridge" : "Enable CardMirror Bridge") {
                activeState?.updateConfig { $0.cardmirrorEnabled.toggle() }
            }
        }

        // MARK: Collaborate Menu
        CommandMenu("Collaborate") {
            Button("Share Round (Editor Code)…") {
                run(.collabShare)
            }
            .keyboardShortcut(menuShortcut(for: .collabShare))
            .disabled(!hasRound)

            Button("Share Round (View-Only Code)…") {
                run(.collabShareView)
            }
            .keyboardShortcut(menuShortcut(for: .collabShareView))
            .disabled(!hasRound)

            Button("Join Shared Round…") {
                run(.collabJoin)
            }
            .keyboardShortcut(menuShortcut(for: .collabJoin))

            Divider()

            Button("Invite Contact as Editor…") {
                run(.collabInvite)
            }
            .keyboardShortcut(menuShortcut(for: .collabInvite))
            .disabled(!hasRound)

            Button("Invite Contact as Viewer…") {
                run(.collabInviteView)
            }
            .keyboardShortcut(menuShortcut(for: .collabInviteView))
            .disabled(!hasRound)

            Divider()

            Button("End Session") {
                run(.collabEnd)
            }
            .keyboardShortcut(menuShortcut(for: .collabEnd))
            .disabled(activeState?.activeCollabSession == nil)
        }
    }

    // MARK: - KeyChord -> SwiftUI KeyboardShortcut

    private static func swiftUIShortcut(for chord: KeyChord) -> KeyboardShortcut? {
        guard let equivalent = keyEquivalent(for: chord.key) else { return nil }
        var modifiers: EventModifiers = []
        if chord.meta { modifiers.insert(.command) }
        if chord.ctrl { modifiers.insert(.control) }
        if chord.alt { modifiers.insert(.option) }
        if chord.shift { modifiers.insert(.shift) }
        return KeyboardShortcut(equivalent, modifiers: modifiers)
    }

    private static func keyEquivalent(for key: String) -> KeyEquivalent? {
        switch key {
        case "Enter": return .return
        case "Backspace": return .delete
        case "Delete": return .deleteForward
        case "Escape": return .escape
        case "Tab": return .tab
        case "Space": return .space
        case "ArrowUp": return .upArrow
        case "ArrowDown": return .downArrow
        case "ArrowLeft": return .leftArrow
        case "ArrowRight": return .rightArrow
        default:
            if key.count == 1, let ch = key.first {
                return KeyEquivalent(ch)
            }
            return nil
        }
    }
}
struct HelpMenuCommands: Commands {
    @FocusedObject private var focusedState: AppState?

    private var activeState: AppState? {
        focusedState ?? WindowRegistry.shared.activeState
    }

    var body: some Commands {
        CommandGroup(replacing: .help) {
            Button("Keyboard Shortcuts…") {
                activeState?.execute(command: .helpOpen)
            }
            .disabled(activeState == nil)
        }
    }
}
#endif
