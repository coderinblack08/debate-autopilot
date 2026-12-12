#if os(macOS)
import AppKit
import Combine
import FlowCore
import Foundation
import SwiftUI
import UniformTypeIdentifiers

public enum GridPane: String, Equatable, Hashable, Sendable {
    case left
    case right
}

public enum ActiveModal: Identifiable, Equatable {
    case commandPalette(initialPrefix: String)
    case roundInfo
    case collab
    case shortcutsHelp
    case bulkAddSheets(Side)

    public var id: String {
        switch self {
        case .commandPalette(let prefix): return "palette:\(prefix)"
        case .roundInfo: return "roundInfo"
        case .collab: return "collab"
        case .shortcutsHelp: return "shortcutsHelp"
        case .bulkAddSheets(let side): return "bulkAdd:\(side.rawValue)"
        }
    }
}

public enum SaveStatus: Equatable {
    case idle
    case saving
    case saved(Date)
    case externalConflict(diskMtimeMs: Int64)
    case error(String)

    public var label: String {
        switch self {
        case .idle: return ""
        case .saving: return "Saving…"
        case .saved: return "Saved"
        case .externalConflict: return "Modified Externally"
        case .error(let msg): return "Save Error: \(msg)"
        }
    }
}

public struct DeletedSheetNotice: Equatable {
    public let sheet: FlowSheet
    public let previousActiveId: String
}

/// Primary `@MainActor` session state driving a DebateAutopilot macOS document window.
@MainActor
public final class AppState: ObservableObject {
    // MARK: - Open Round & Persistence State
    @Published public var round: FlowRound?
    @Published public var currentFileURL: URL?
    @Published public var currentMtimeMs: Int64?
    @Published public var saveStatus: SaveStatus = .idle
    @Published public var recentFlows: [RecentFlowEntry] = []

    // MARK: - Sheet, Pane & Selection State
    @Published public var activeSheetId: String = ""
    @Published public var secondarySheetId: String?
    @Published public var isSplitView: Bool = false
    @Published public var focusedPane: GridPane = .left
    @Published public var selectedSheetIds: Set<String> = []
    @Published public var renamingSheetId: String?
    @Published public var deletedSheetNotice: DeletedSheetNotice?

    @Published public var leftSelection: CellRange = CellRange(single: CellCoord(row: 0, col: 0))
    @Published public var rightSelection: CellRange = CellRange(single: CellCoord(row: 0, col: 0))
    @Published public var activeBlockMove: BlockMoveSession?
    @Published public var pendingNumberArgEdit: (sheetId: String, coord: CellCoord, caretOffset: Int)?

    // MARK: - Chrome, Panels & Modals
    @Published public var config: AppConfig
    @Published public var zoomScale: Double
    @Published public var isSidebarVisible: Bool
    @Published public var isRFDOpen: Bool
    @Published public var isDecisionView: Bool = false
    @Published public var decisionVisibilityOverrides: [String: Bool] = [:]
    @Published public var activeModal: ActiveModal?
    @Published public var toastMessage: String?
    @Published public var isRecordingShortcut: Bool = false

    // MARK: - CardMirror & Collaboration Status
    @Published public var isCardMirrorPeerRunning: Bool = false
    @Published public var activeCollabSession: ActiveCollabSession?
    @Published public var activePairingCode: PairingCode?
    @Published public var pendingInvites: [CollabInvite] = []
    @Published public var visiblePeerPresences: [PeerPresence] = []

    // MARK: - Revision Counter (fast grid repaint trigger)
    @Published public var gridRevision: UInt64 = 0

    // MARK: - Core Services
    public let configStore: ConfigStore
    public let recentsStore: RecentsStore
    public let fileStore: FlowFileStore
    public let sidecarStore: SidecarStore
    public let cardMirrorBridge: CardMirrorBridge
    public let pushEditsController: PushEditsController
    public let collabManager: CollabSessionManager

    public var undoStack = UndoStack(maxEntries: 200)
    public var clipboard = GridClipboard()
    private var autosaveDebouncer: AutosaveDebouncer?
    private var toastDismissTask: Task<Void, Never>?
    private let collabEventBox: CollabEventBox

    public init(
        appSupportDirectory: URL? = nil,
        startServices: Bool = true
    ) {
        let baseDir = appSupportDirectory ?? AppState.defaultAppSupportDirectory()
        try? FileManager.default.createDirectory(at: baseDir, withIntermediateDirectories: true)

        self.configStore = ConfigStore(fileURL: baseDir.appendingPathComponent("config.toml"))
        self.recentsStore = RecentsStore(fileURL: baseDir.appendingPathComponent("recents.json"))
        self.fileStore = FlowFileStore(recoveryDirectory: baseDir.appendingPathComponent("recovery"))
        self.sidecarStore = SidecarStore(baseDirectory: baseDir.appendingPathComponent("collab-sidecars"))

        let loadedConfig = configStore.load()
        self.config = loadedConfig
        self.zoomScale = loadedConfig.defaultGridZoom
        self.isSidebarVisible = !loadedConfig.sidebarCollapsed
        self.isRFDOpen = loadedConfig.rfdOpen
        self.recentFlows = recentsStore.load()

        self.cardMirrorBridge = CardMirrorBridge(
            store: CardMirrorHandshakeStore(),
            appVersion: "1.0.0"
        )
        self.pushEditsController = PushEditsController(
            client: cardMirrorBridge,
            isEnabled: loadedConfig.cardmirrorEnabled && loadedConfig.cardmirrorPushEdits
        )

        let identity = (try? CollabIdentity.loadOrCreate(at: baseDir.appendingPathComponent("collab-identity.json")))
            ?? CollabIdentity(endpointId: FlowIds.uid(prefix: "peer"))
        let bus = InMemoryPeerBus()
        let eventSink = CollabEventBox()
        self.collabEventBox = eventSink
        self.collabManager = CollabSessionManager(
            identity: identity,
            settings: Self.collabSettings(from: loadedConfig),
            transport: bus.makeTransport(),
            sidecarStore: sidecarStore,
            onEvent: { event in
                eventSink.dispatch(event)
            }
        )

        if startServices {
            wireBridgeHandlers()
            wireCollabEvents()
            syncServicesWithConfig()
        }
    }

    public static func defaultAppSupportDirectory() -> URL {
        let root = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? URL(fileURLWithPath: NSHomeDirectory()).appendingPathComponent("Library/Application Support")
        return root.appendingPathComponent("DebateAutopilot", isDirectory: true)
    }

    public static func defaultFlowsDirectory(config: AppConfig) -> URL {
        if let custom = config.flowsDir, !custom.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            return URL(fileURLWithPath: (custom as NSString).expandingTildeInPath, isDirectory: true)
        }
        let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first
            ?? URL(fileURLWithPath: NSHomeDirectory()).appendingPathComponent("Documents")
        return docs.appendingPathComponent("DebateAutopilot Flows", isDirectory: true)
    }

    // MARK: - Computed Helpers

    public var isViewer: Bool {
        activeCollabSession?.localRole == .viewer
    }

    public var effectiveKeymap: [CommandId: KeyChord] {
        var mapped: [CommandId: String] = [:]
        mapped.reserveCapacity(config.keymapOverrides.count)
        for (raw, chord) in config.keymapOverrides {
            if let cmd = CommandId(rawValue: raw) {
                mapped[cmd] = chord
            }
        }
        return Keymap.effectiveBindings(overrides: mapped)
    }

    public var currentPaneSheetId: String {
        if isSplitView && focusedPane == .right, let secondary = secondarySheetId {
            return secondary
        }
        return activeSheetId
    }

    public var currentSelection: CellRange {
        get { focusedPane == .right && isSplitView ? rightSelection : leftSelection }
        set {
            if focusedPane == .right && isSplitView {
                rightSelection = newValue
            } else {
                leftSelection = newValue
            }
        }
    }

    public func sheet(for pane: GridPane) -> FlowSheet? {
        guard let round else { return nil }
        let targetId = pane == .right ? (secondarySheetId ?? activeSheetId) : activeSheetId
        return round.flowSheets.first(where: { $0.id == targetId }) ?? round.flowSheets.first ?? round.orderedSheets.first
    }

    public func activeSheet() -> FlowSheet? {
        sheet(for: focusedPane)
    }

    public var windowTitle: String {
        guard let round else { return "DebateAutopilot" }
        let stem = currentFileURL?.deletingPathExtension().lastPathComponent
        return round.displayTitle(filenameStem: stem)
    }

    public var speechEstimate: SpeechEstimate? {
        guard let round else { return nil }
        return SpeechTimeEstimator.estimate(
            round: round,
            activeSheetId: currentPaneSheetId,
            selection: currentSelection,
            speakingWpm: config.speakingWpm,
            alignSpeeches: config.alignSpeeches
        )
    }

    // MARK: - Round Lifecycle & Persistence

    public func createNewRound(event: EventId = .policy, firstSide: Side = .aff, persistImmediately: Bool = true) {
        let newRound = FlowRound.makeNew(event: event, firstSide: firstSide)
        var targetURL: URL?
        if persistImmediately {
            let dir = Self.defaultFlowsDirectory(config: config)
            let formatter = DateFormatter()
            formatter.dateFormat = "yyyy-MM-dd_HH-mm-ss"
            let filename = "\(event.rawValue)-\(formatter.string(from: Date())).ebb"
            targetURL = dir.appendingPathComponent(filename)
        }
        loadRoundIntoSession(newRound, fileURL: targetURL, mtimeMs: nil)
        if persistImmediately, let url = targetURL {
            Task { @MainActor [weak self] in
                guard let self, self.currentFileURL == url else { return }
                let dir = url.deletingLastPathComponent()
                try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
                self.saveImmediately(to: url, forceOverwrite: true)
            }
        }
    }

    public func loadRoundIntoSession(_ loadedRound: FlowRound, fileURL: URL?, mtimeMs: Int64?) {
        self.round = loadedRound.normalized()
        self.currentFileURL = fileURL
        self.currentMtimeMs = mtimeMs
        self.saveStatus = fileURL == nil ? .idle : .saved(Date())
        self.undoStack = UndoStack(maxEntries: 200)
        self.activeBlockMove = nil
        self.deletedSheetNotice = nil
        self.isDecisionView = false
        self.decisionVisibilityOverrides = [:]
        self.zoomScale = config.defaultGridZoom
        self.pushEditsController.resetSession()

        let firstFlow = loadedRound.flowSheets.first ?? loadedRound.orderedSheets.first
        self.activeSheetId = firstFlow?.id ?? ""
        self.secondarySheetId = loadedRound.flowSheets.dropFirst().first?.id
        self.selectedSheetIds = firstFlow.map { [$0.id] } ?? []
        self.isSplitView = false
        self.focusedPane = .left
        self.leftSelection = CellRange(single: CellCoord(row: 0, col: 0))
        self.rightSelection = CellRange(single: CellCoord(row: 0, col: 0))
        self.gridRevision &+= 1

        configureAutosaveDebouncer()
        if let fileURL {
            recordRecent(url: fileURL, round: loadedRound)
        }
    }

    public func openRound(at url: URL) {
        do {
            let result = try fileStore.open(url: url)
            loadRoundIntoSession(result.round, fileURL: url, mtimeMs: result.mtimeMs)
            if result.restoredFromRecovery {
                showToast("Restored unsaved changes from recovery copy.")
            }
        } catch {
            showToast("Failed to open flow: \(error.localizedDescription)")
        }
    }

    public func openFilePanel() {
        let panel = NSOpenPanel()
        panel.title = "Open Flow"
        panel.allowsMultipleSelection = false
        panel.canChooseDirectories = false
        panel.allowedContentTypes = [UTType(filenameExtension: "ebb") ?? .json, .json]
        if panel.runModal() == .OK, let url = panel.url {
            openRound(at: url)
        }
    }

    public func saveAsPanel() {
        guard let round else { return }
        let panel = NSSavePanel()
        panel.title = "Save Flow As"
        panel.nameFieldStringValue = suggestedFilename(for: round, ext: "ebb")
        panel.allowedContentTypes = [UTType(filenameExtension: "ebb") ?? .json]
        if panel.runModal() == .OK, let url = panel.url {
            currentFileURL = url
            currentMtimeMs = nil
            saveImmediately(to: url, forceOverwrite: true)
        }
    }

    public func saveImmediately(to url: URL? = nil, forceOverwrite: Bool = false) {
        guard let round else { return }
        guard let destination = url ?? currentFileURL else {
            saveAsPanel()
            return
        }
        saveStatus = .saving
        do {
            let res = try fileStore.save(
                round: round,
                to: destination,
                expectedMtimeMs: forceOverwrite ? nil : currentMtimeMs,
                forceOverwrite: forceOverwrite
            )
            currentFileURL = destination
            currentMtimeMs = res.mtimeMs
            saveStatus = .saved(Date())
            recordRecent(url: destination, round: round)
        } catch let err as FlowFileStoreError {
            if case .externalConflict(let diskMtime) = err {
                saveStatus = .externalConflict(diskMtimeMs: diskMtime)
                showToast("File was modified externally. Reload or Overwrite from the banner.")
            } else {
                saveStatus = .error(err.localizedDescription)
                showToast(err.localizedDescription)
            }
        } catch {
            saveStatus = .error(error.localizedDescription)
            showToast(error.localizedDescription)
        }
    }

    public func flushBeforeExit() async {
        if let debouncer = autosaveDebouncer {
            try? await debouncer.flushNow()
        }
        collabManager.endSession(reason: "window_closed")
        cardMirrorBridge.shutdown()
    }

    public func exportToExcelPanel() {
        guard let round else { return }
        let panel = NSSavePanel()
        panel.title = "Export Flow to Excel"
        panel.nameFieldStringValue = suggestedFilename(for: round, ext: "xlsx")
        panel.allowedContentTypes = [UTType(filenameExtension: "xlsx") ?? .data]
        if panel.runModal() == .OK, let url = panel.url {
            let data = XlsxExporter.export(round: round, options: XlsxExportOptions(config: config))
            do {
                try data.write(to: url, options: .atomic)
                showToast("Exported \(url.lastPathComponent)")
            } catch {
                showToast("Export failed: \(error.localizedDescription)")
            }
        }
    }

    public func revealCurrentFileInFinder() {
        guard let url = currentFileURL else {
            showToast("Save this flow first to reveal it in Finder.")
            return
        }
        NSWorkspace.shared.activateFileViewerSelecting([url])
    }

    public func closeCurrentFlow() {
        Task {
            if let debouncer = autosaveDebouncer {
                try? await debouncer.flushNow()
            }
            self.round = nil
            self.currentFileURL = nil
            self.currentMtimeMs = nil
            self.saveStatus = .idle
            self.activeBlockMove = nil
            self.isDecisionView = false
            self.activeModal = nil
        }
    }

    /// Flushes pending autosaves synchronously and returns the `.ebb` file URL for macOS native file drag-out (§7).
    public func prepareFileForNativeDragOut() -> URL? {
        guard round != nil else { return nil }
        if currentFileURL == nil {
            let dir = Self.defaultFlowsDirectory(config: config)
            try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            let url = dir.appendingPathComponent(suggestedFilename(for: round!, ext: "ebb"))
            saveImmediately(to: url, forceOverwrite: true)
            return currentFileURL
        }
        saveImmediately(forceOverwrite: false)
        return currentFileURL
    }

    private func suggestedFilename(for round: FlowRound, ext: String) -> String {
        if let stem = currentFileURL?.deletingPathExtension().lastPathComponent, !stem.isEmpty {
            return "\(stem).\(ext)"
        }
        let rawTitle = round.displayTitle()
            .replacingOccurrences(of: "/", with: "-")
            .replacingOccurrences(of: ":", with: "-")
        let df = DateFormatter()
        df.dateFormat = "yyyy-MM-dd"
        return "\(rawTitle) \(df.string(from: Date())).\(ext)"
    }

    private func configureAutosaveDebouncer() {
        autosaveDebouncer = AutosaveDebouncer(
            debounceMs: 500,
            maxWaitMs: 2_000
        ) { [weak self] _, _ in
            guard let self else { return }
            await MainActor.run {
                guard self.currentFileURL != nil else { return }
                self.saveImmediately(forceOverwrite: false)
            }
        }
    }

    private func scheduleAutosave() {
        guard let round else { return }
        gridRevision &+= 1
        if currentFileURL != nil {
            saveStatus = .saving
            let debouncer = autosaveDebouncer
            Task { _ = await debouncer?.schedule(round) }
        }
    }

    private func recordRecent(url: URL, round: FlowRound) {
        let entry = RecentFlowEntry(
            path: url.path,
            title: round.displayTitle(filenameStem: url.deletingPathExtension().lastPathComponent),
            event: round.effectiveEvent,
            updatedAt: round.updatedAt
        )
        var next = recentFlows.filter { $0.path != entry.path }
        next.insert(entry, at: 0)
        if next.count > 20 {
            next = Array(next.prefix(20))
        }
        recentFlows = next

        let store = recentsStore
        Task.detached(priority: .utility) {
            _ = try? store.record(entry)
        }
    }

    // MARK: - Config Sync

    public func updateConfig(_ mutate: (inout AppConfig) -> Void) {
        var next = config
        mutate(&next)
        config = next
        try? configStore.save(next)
        AppTheme.applyAppearance(next.theme)
        syncServicesWithConfig()
        gridRevision &+= 1
    }

    public func syncServicesWithConfig() {
        cardMirrorBridge.setEnabled(config.cardmirrorEnabled)
        cardMirrorBridge.refreshPeerState()
        isCardMirrorPeerRunning = cardMirrorBridge.isListening
        pushEditsController.isEnabled = config.cardmirrorEnabled && config.cardmirrorPushEdits
        collabManager.updateSettings(Self.collabSettings(from: config))
    }

    private static func collabSettings(from config: AppConfig) -> CollabSettingsSnapshot {
        CollabSettingsSnapshot(
            enabled: config.collabEnabled,
            relayEnabled: config.collabRelayEnabled,
            listenEnabled: config.collabListenEnabled,
            showViewers: config.collabShowViewers,
            displayName: config.collabName
        )
    }

    // MARK: - Sheet Mutations & Navigation

    public func selectSheet(_ id: String, in pane: GridPane? = nil, extendSelection: Bool = false) {
        guard let round, round.sheets.contains(where: { $0.id == id }) else { return }
        let targetPane = pane ?? focusedPane
        if targetPane == .right && isSplitView {
            secondarySheetId = id
        } else {
            activeSheetId = id
        }

        if extendSelection, let targetSheet = round.sheets.first(where: { $0.id == id }), !targetSheet.isCrossEx {
            let flowIds = round.flowSheets.map(\.id)
            if let anchorId = selectedSheetIds.first,
               let aIdx = flowIds.firstIndex(of: anchorId),
               let bIdx = flowIds.firstIndex(of: id) {
                let lo = min(aIdx, bIdx), hi = max(aIdx, bIdx)
                selectedSheetIds = Set(flowIds[lo...hi])
            } else {
                selectedSheetIds = [id]
            }
        } else {
            selectedSheetIds = [id]
        }
        gridRevision &+= 1
    }

    public func addSheets(side: Side, count: Int = 1, baseTitle: String? = nil) {
        guard !isViewer, var round else { return }
        let created = SheetManager.addSheets(to: &round, side: side, count: count, baseTitle: baseTitle)
        self.round = round
        if let first = created.first {
            selectSheet(first.id)
        }
        scheduleAutosave()
    }

    public func renameSheet(id: String, newTitle: String) {
        guard !isViewer, var round else { return }
        if SheetManager.renameSheet(in: &round, id: id, newTitle: newTitle) {
            self.round = round
            scheduleAutosave()
        }
        renamingSheetId = nil
    }

    public func deleteSheet(id: String) {
        guard !isViewer, var round else { return }
        let prevActive = activeSheetId
        guard let removed = SheetManager.deleteSheet(in: &round, id: id) else { return }
        self.round = round
        deletedSheetNotice = DeletedSheetNotice(sheet: removed, previousActiveId: prevActive)
        if activeSheetId == id {
            activeSheetId = round.flowSheets.first?.id ?? round.orderedSheets.first?.id ?? ""
        }
        if secondarySheetId == id {
            secondarySheetId = round.flowSheets.first(where: { $0.id != activeSheetId })?.id
        }
        selectedSheetIds = activeSheetId.isEmpty ? [] : [activeSheetId]
        scheduleAutosave()
    }

    public func undoDeleteSheet() {
        guard !isViewer, let notice = deletedSheetNotice, var round else { return }
        SheetManager.restoreSheet(in: &round, sheet: notice.sheet)
        self.round = round
        activeSheetId = notice.sheet.id
        selectedSheetIds = [notice.sheet.id]
        deletedSheetNotice = nil
        scheduleAutosave()
    }

    // MARK: - Grid Editing & Undo-Tracked Mutations

    public func withMutableActiveSheet(
        label: String,
        pane: GridPane? = nil,
        _ mutate: (inout FlowSheet, [DerivedColumn], inout CellRange) -> Bool
    ) {
        guard !isViewer, var round else { return }
        let targetPane = pane ?? focusedPane
        let sheetId = targetPane == .right && isSplitView ? (secondarySheetId ?? activeSheetId) : activeSheetId
        guard let idx = round.sheets.firstIndex(where: { $0.id == sheetId }) else { return }

        var sheet = round.sheets[idx]
        let cols = DebateEvents.deriveColumns(
            eventId: round.event,
            firstSide: round.firstSide,
            sheet: sheet,
            alignSpeeches: config.alignSpeeches
        )
        var sel = targetPane == .right && isSplitView ? rightSelection : leftSelection
        let before = SheetSnapshot(sheet: sheet, selection: sel)

        let changed = mutate(&sheet, cols, &sel)
        guard changed else { return }

        let after = SheetSnapshot(sheet: sheet, selection: sel)
        undoStack.record(sheetId: sheet.id, before: before, after: after, label: label)
        round.sheets[idx] = sheet
        round.updatedAt = FlowIds.nowMs()
        self.round = round

        if targetPane == .right && isSplitView {
            rightSelection = sel
        } else {
            leftSelection = sel
        }
        scheduleAutosave()
    }

    public func commitCellEdit(
        pane: GridPane,
        visualRow: Int,
        visualCol: Int,
        newText: String,
        origin: PushEditOrigin = .manualLocal
    ) {
        guard !isViewer, var round else { return }
        let sheetId = pane == .right && isSplitView ? (secondarySheetId ?? activeSheetId) : activeSheetId
        guard let idx = round.sheets.firstIndex(where: { $0.id == sheetId }) else { return }

        var sheet = round.sheets[idx]
        let cols = DebateEvents.deriveColumns(
            eventId: round.event,
            firstSide: round.firstSide,
            sheet: sheet,
            alignSpeeches: config.alignSpeeches
        )
        guard visualCol >= 0, visualCol < cols.count, let dataCol = cols[visualCol].dataIndex else { return }

        let oldText = sheet.text(at: visualRow, col: dataCol)
        if oldText == newText { return }

        let sel = pane == .right && isSplitView ? rightSelection : leftSelection
        let before = SheetSnapshot(sheet: sheet, selection: sel)

        GridEngine.setCellText(
            sheet: &sheet,
            row: visualRow,
            col: dataCol,
            text: newText,
            appendMode: false,
            preserveSource: true
        )

        let after = SheetSnapshot(sheet: sheet, selection: sel)
        undoStack.record(sheetId: sheet.id, before: before, after: after, label: "Edit cell")
        round.sheets[idx] = sheet
        round.updatedAt = FlowIds.nowMs()
        self.round = round
        scheduleAutosave()

        // Optional CardMirror push-edits (§9)
        if config.cardmirrorEnabled && config.cardmirrorPushEdits && origin == .manualLocal {
            let req = PushEditRequest(
                sheetId: sheet.id,
                coord: CellCoord(row: visualRow, col: dataCol),
                previousText: oldText,
                newText: newText,
                origin: .manualLocal,
                isForeignCell: false
            )
            var updatedSheet = sheet
            let outcome = pushEditsController.handleSettledEdit(req, in: &updatedSheet)
            switch outcome {
            case .replaced, .inserted:
                if var latestRound = self.round,
                   let latestIdx = latestRound.sheets.firstIndex(where: { $0.id == sheet.id }) {
                    latestRound.sheets[latestIdx] = updatedSheet
                    self.round = latestRound
                    scheduleAutosave()
                }
            default:
                break
            }
        }
    }

    public func jumpToCell(sheetId: String, row: Int, dataCol: Int) {
        guard let round, let sheet = round.sheets.first(where: { $0.id == sheetId }) else { return }
        isDecisionView = false
        let cols = DebateEvents.deriveColumns(
            eventId: round.event,
            firstSide: round.firstSide,
            sheet: sheet,
            alignSpeeches: config.alignSpeeches
        )
        let visualCol = cols.first(where: { $0.dataIndex == dataCol })?.visualIndex ?? dataCol
        selectSheet(sheetId)
        currentSelection = CellRange(single: CellCoord(row: row, col: visualCol))
        gridRevision &+= 1
    }

    public func jumpToSpeech(_ speech: SpeechDef) {
        guard let round else { return }
        let targetSheet: FlowSheet?
        if isSplitView {
            targetSheet = sheet(for: focusedPane)
        } else {
            targetSheet = round.flowSheets.first
        }
        guard let target = targetSheet else { return }
        let cols = DebateEvents.deriveColumns(
            eventId: round.event,
            firstSide: round.firstSide,
            sheet: target,
            alignSpeeches: config.alignSpeeches
        )
        guard let col = cols.first(where: { $0.speech?.id == speech.id }) else { return }
        if !isSplitView {
            selectSheet(target.id)
        }
        currentSelection = CellRange(single: CellCoord(row: 0, col: col.visualIndex))
        isDecisionView = false
        gridRevision &+= 1
    }

    // MARK: - Unified Command Dispatch (§4)

    public func execute(command: CommandId) {
        guard CommandRegistry.isAllowed(
            command,
            for: round,
            cardmirrorEnabled: config.cardmirrorEnabled,
            collabEnabled: config.collabEnabled,
            isViewer: isViewer
        ) else {
            if isViewer && CommandRegistry.definition(for: command).editsRound {
                showToast("Read-only viewer cannot edit this shared round.")
            }
            return
        }

        switch command {
        case .windowNew:
            NSApp?.sendAction(Selector(("newWindowForTab:")), to: nil, from: nil)
        case .windowClose:
            NSApp?.keyWindow?.performClose(nil)
        case .flowNew:
            createNewRound(event: round?.effectiveEvent ?? .policy)
        case .flowOpen:
            openFilePanel()
        case .flowSave:
            saveImmediately()
        case .flowSaveAs:
            saveAsPanel()
        case .flowReveal:
            revealCurrentFileInFinder()
        case .flowExport:
            exportToExcelPanel()
        case .flowClose:
            closeCurrentFlow()

        case .editUndo:
            guard var round else { return }
            if let result = undoStack.undo(applyingTo: &round) {
                self.round = round
                activeSheetId = result.sheetId
                if let sel = result.selection { currentSelection = sel }
                scheduleAutosave()
            }
        case .editRedo:
            guard var round else { return }
            if let result = undoStack.redo(applyingTo: &round) {
                self.round = round
                activeSheetId = result.sheetId
                if let sel = result.selection { currentSelection = sel }
                scheduleAutosave()
            }

        case .formatToggleBold: toggleFormat(.bold)
        case .formatToggleHighlight: toggleFormat(.highlight)
        case .formatToggleCard: toggleFormat(.card)
        case .formatToggleGroup: toggleFormat(.group)
        case .formatToggleKicked: toggleFormat(.kicked)

        case .rowInsertAbove:
            withMutableActiveSheet(label: "Insert row above") { sheet, _, sel in
                GridEngine.insertRow(sheet: &sheet, at: sel.minRow, below: false)
                return true
            }
        case .rowInsertBelow:
            withMutableActiveSheet(label: "Insert row below") { sheet, _, sel in
                GridEngine.insertRow(sheet: &sheet, at: sel.maxRow, below: true)
                sel = CellRange(single: CellCoord(row: sel.maxRow + 1, col: sel.minCol))
                return true
            }
        case .rowDelete:
            withMutableActiveSheet(label: "Delete row") { sheet, _, sel in
                GridEngine.deleteRow(sheet: &sheet, at: sel.minRow)
                return true
            }

        case .cellInsert:
            withMutableActiveSheet(label: "Insert cell") { sheet, cols, sel in
                guard sel.minCol < cols.count, let dataCol = cols[sel.minCol].dataIndex else { return false }
                GridEngine.insertCell(sheet: &sheet, row: sel.minRow, col: dataCol, below: false)
                return true
            }
        case .cellInsertBelow:
            withMutableActiveSheet(label: "Insert cell below") { sheet, cols, sel in
                guard sel.minCol < cols.count, let dataCol = cols[sel.minCol].dataIndex else { return false }
                GridEngine.insertCell(sheet: &sheet, row: sel.minRow, col: dataCol, below: true)
                sel = CellRange(single: CellCoord(row: sel.minRow + 1, col: sel.minCol))
                return true
            }
        case .cellMove:
            startOrCommitBlockMove()
        case .cellExtend:
            extendSelectionToNextSpeech()
        case .cellNumberArg:
            insertArgumentNumber()
        case .cellJumpToSource:
            jumpToCardMirrorSource()
        case .cellSendToDoc:
            sendSelectionToCardMirror()

        case .sheetNext: stepSheet(delta: 1)
        case .sheetPrev: stepSheet(delta: -1)
        case .sheetMoveUp: moveSelectedSheets(delta: -1)
        case .sheetMoveDown: moveSelectedSheets(delta: 1)
        case .sheetExtendUp: extendSheetSelection(delta: -1)
        case .sheetExtendDown: extendSheetSelection(delta: 1)
        case .sheetNewAff: addSheets(side: .aff)
        case .sheetNewNeg: addSheets(side: .neg)
        case .sheetRename: renamingSheetId = currentPaneSheetId
        case .sheetQuickSwitch: activeModal = .commandPalette(initialPrefix: "")
        case .roundSwapOrder:
            guard var round else { return }
            if round.swapSpeakingOrder() {
                self.round = round
                scheduleAutosave()
                showToast("Swapped speaking order (\(round.effectiveFirstSide.rawValue.uppercased()) first).")
            }

        case .sheetJump1: jumpToFlowSheet(index: 0)
        case .sheetJump2: jumpToFlowSheet(index: 1)
        case .sheetJump3: jumpToFlowSheet(index: 2)
        case .sheetJump4: jumpToFlowSheet(index: 3)
        case .sheetJump5: jumpToFlowSheet(index: 4)
        case .sheetJump6: jumpToFlowSheet(index: 5)
        case .sheetJump7: jumpToFlowSheet(index: 6)
        case .sheetJump8: jumpToFlowSheet(index: 7)
        case .sheetJump9: jumpToFlowSheet(index: 8)

        case .settingsOpen:
            NSApp?.sendAction(Selector(("showSettingsWindow:")), to: nil, from: nil)
        case .infoOpen:
            activeModal = .roundInfo
        case .rfdToggle:
            isRFDOpen.toggle()
            updateConfig { $0.rfdOpen = isRFDOpen }
        case .viewDecision:
            isDecisionView.toggle()
        case .helpOpen:
            activeModal = .shortcutsHelp
        case .sidebarToggle:
            isSidebarVisible.toggle()
            updateConfig { $0.sidebarCollapsed = !isSidebarVisible }
        case .viewZoomIn:
            zoomScale = min(2.0, (zoomScale + 0.1).rounded(toPlaces: 2))
            gridRevision &+= 1
        case .viewZoomOut:
            zoomScale = max(0.6, (zoomScale - 0.1).rounded(toPlaces: 2))
            gridRevision &+= 1
        case .splitToggle:
            toggleSplitView()
        case .splitFocusLeft:
            if isSplitView { focusedPane = .left; gridRevision &+= 1 }
        case .splitFocusRight:
            if isSplitView { focusedPane = .right; gridRevision &+= 1 }
        case .paletteOpen:
            activeModal = .commandPalette(initialPrefix: ">")
        case .themeLight:
            updateConfig { $0.theme = .light }
        case .themeDark:
            updateConfig { $0.theme = .dark }
        case .themeSystem:
            updateConfig { $0.theme = .system }

        case .collabShare, .collabShareView, .collabJoin, .collabInvite, .collabInviteView:
            activeModal = .collab
        case .collabEnd:
            collabManager.endSession(reason: "user_ended")
            activeCollabSession = nil
            activePairingCode = nil
            visiblePeerPresences = []
            showToast("Shared session ended.")
        }
    }

    // MARK: - Specific Grid & Sheet Actions

    private func toggleFormat(_ flag: CellFormatFlag) {
        withMutableActiveSheet(label: "Toggle \(flag)") { sheet, cols, sel in
            guard let dataRange = dataRange(for: sel, cols: cols) else { return false }
            GridEngine.toggleFormat(sheet: &sheet, range: dataRange, flag: flag)
            return true
        }
    }

    private func extendSelectionToNextSpeech() {
        guard !isViewer, var round else { return }
        let sheetId = currentPaneSheetId
        guard let idx = round.sheets.firstIndex(where: { $0.id == sheetId }) else { return }
        let before = SheetSnapshot(sheet: round.sheets[idx], selection: currentSelection)
        guard let newSel = GridEngine.extendToNextSpeech(
            round: &round,
            sheetId: sheetId,
            selection: currentSelection,
            alignSpeeches: config.alignSpeeches
        ) else {
            showToast("Select non-empty cells in a single speech column with a later same-side speech.")
            return
        }
        let after = SheetSnapshot(sheet: round.sheets[idx], selection: newSel)
        undoStack.record(sheetId: sheetId, before: before, after: after, label: "Extend to next speech")
        self.round = round
        currentSelection = newSel
        scheduleAutosave()
    }

    private func insertArgumentNumber() {
        guard let round, let sheet = activeSheet() else { return }
        let cols = DebateEvents.deriveColumns(
            eventId: round.event,
            firstSide: round.firstSide,
            sheet: sheet,
            alignSpeeches: config.alignSpeeches
        )
        let sel = currentSelection
        guard sel.minCol < cols.count, let dataCol = cols[sel.minCol].dataIndex else { return }
        let speechShort = cols[sel.minCol].header.isEmpty ? "Arg" : cols[sel.minCol].header

        var resultingCaret = 0
        withMutableActiveSheet(label: "Number argument") { mutableSheet, _, _ in
            let res = GridEngine.numberArgument(
                sheet: &mutableSheet,
                row: sel.minRow,
                col: dataCol,
                speechShort: speechShort,
                template: config.argMarker
            )
            resultingCaret = res.caretOffset
            return true
        }
        pendingNumberArgEdit = (sheet.id, sel.topLeft, resultingCaret)
    }

    public func startOrCommitBlockMove() {
        if let session = activeBlockMove {
            commitBlockMove(session)
            return
        }
        guard !isViewer, let round, let sheet = activeSheet() else { return }
        let cols = DebateEvents.deriveColumns(
            eventId: round.event,
            firstSide: round.firstSide,
            sheet: sheet,
            alignSpeeches: config.alignSpeeches
        )
        guard let range = dataRange(for: currentSelection, cols: cols) else { return }
        activeBlockMove = BlockMoveSession(sheet: sheet, range: range)
        gridRevision &+= 1
    }

    public func stepBlockMove(delta: Int, smartJump: Bool = false) {
        guard var session = activeBlockMove, var round else { return }
        let sheetId = currentPaneSheetId
        guard let idx = round.sheets.firstIndex(where: { $0.id == sheetId }) else { return }
        var sheet = round.sheets[idx]
        let moved = smartJump
            ? session.smartJump(direction: delta < 0 ? .up : .down, in: &sheet)
            : session.step(delta: delta, in: &sheet)
        guard moved else { return }
        activeBlockMove = session
        applyPreviewSheet(sheet, dataRange: session.currentRange)
    }

    public func commitBlockMove(_ session: BlockMoveSession? = nil) {
        guard var target = session ?? activeBlockMove, var round else { return }
        let sheetId = currentPaneSheetId
        guard let idx = round.sheets.firstIndex(where: { $0.id == sheetId }) else { return }
        let sheet = round.sheets[idx]
        if let entry = target.commit(from: sheet) {
            undoStack.push(entry)
        }
        round.updatedAt = FlowIds.nowMs()
        self.round = round
        activeBlockMove = nil
        scheduleAutosave()
    }

    public func cancelBlockMove() {
        guard var session = activeBlockMove, var round else { return }
        let sheetId = currentPaneSheetId
        if let idx = round.sheets.firstIndex(where: { $0.id == sheetId }) {
            var sheet = round.sheets[idx]
            let revertedRange = session.cancel(reverting: &sheet)
            round.sheets[idx] = sheet
            self.round = round
            let cols = DebateEvents.deriveColumns(
                eventId: round.event,
                firstSide: round.firstSide,
                sheet: sheet,
                alignSpeeches: config.alignSpeeches
            )
            let startVis = cols.first(where: { $0.dataIndex == revertedRange.minCol })?.visualIndex ?? revertedRange.minCol
            let endVis = cols.first(where: { $0.dataIndex == revertedRange.maxCol })?.visualIndex ?? revertedRange.maxCol
            currentSelection = CellRange(
                start: CellCoord(row: revertedRange.minRow, col: startVis),
                end: CellCoord(row: revertedRange.maxRow, col: endVis)
            )
        }
        activeBlockMove = nil
        gridRevision &+= 1
    }

    private func applyPreviewSheet(_ preview: FlowSheet, dataRange: CellRange) {
        guard var round else { return }
        let sheetId = currentPaneSheetId
        guard let idx = round.sheets.firstIndex(where: { $0.id == sheetId }) else { return }
        round.sheets[idx] = preview
        self.round = round
        let cols = DebateEvents.deriveColumns(
            eventId: round.event,
            firstSide: round.firstSide,
            sheet: preview,
            alignSpeeches: config.alignSpeeches
        )
        let startVis = cols.first(where: { $0.dataIndex == dataRange.minCol })?.visualIndex ?? dataRange.minCol
        let endVis = cols.first(where: { $0.dataIndex == dataRange.maxCol })?.visualIndex ?? dataRange.maxCol
        currentSelection = CellRange(
            start: CellCoord(row: dataRange.minRow, col: startVis),
            end: CellCoord(row: dataRange.maxRow, col: endVis)
        )
        gridRevision &+= 1
    }

    private func stepSheet(delta: Int) {
        guard let round else { return }
        let list = round.flowSheets
        guard !list.isEmpty else { return }
        if let idx = list.firstIndex(where: { $0.id == currentPaneSheetId }) {
            let nextIdx = (idx + delta + list.count) % list.count
            selectSheet(list[nextIdx].id)
        } else {
            selectSheet(list[0].id)
        }
    }

    private func jumpToFlowSheet(index: Int) {
        guard let round else { return }
        let list = round.flowSheets
        guard index >= 0, index < list.count else { return }
        selectSheet(list[index].id)
    }

    private func moveSelectedSheets(delta: Int) {
        guard !isViewer, var round else { return }
        let ids = selectedSheetIds.isEmpty ? [currentPaneSheetId] : selectedSheetIds
        if SheetManager.stepBlock(in: &round, selectedIds: ids, delta: delta) {
            self.round = round
            scheduleAutosave()
        }
    }

    private func extendSheetSelection(delta: Int) {
        guard let round else { return }
        let ids = round.flowSheets.map(\.id)
        guard !ids.isEmpty else { return }
        let indices = ids.enumerated().compactMap { selectedSheetIds.contains($0.element) ? $0.offset : nil }
        guard let minIdx = indices.min(), let maxIdx = indices.max() else {
            selectSheet(ids[0])
            return
        }
        let targetIdx = delta < 0 ? max(0, minIdx - 1) : min(ids.count - 1, maxIdx + 1)
        selectedSheetIds.insert(ids[targetIdx])
        activeSheetId = ids[targetIdx]
        gridRevision &+= 1
    }

    private func toggleSplitView() {
        guard let round else { return }
        if isSplitView {
            let keepId = currentPaneSheetId
            isSplitView = false
            activeSheetId = keepId
            focusedPane = .left
        } else {
            let list = round.flowSheets
            if let curIdx = list.firstIndex(where: { $0.id == activeSheetId }), list.count > 1 {
                secondarySheetId = list[(curIdx + 1) % list.count].id
            } else {
                secondarySheetId = list.first(where: { $0.id != activeSheetId })?.id ?? activeSheetId
            }
            isSplitView = true
        }
        gridRevision &+= 1
    }

    public func dataRange(for visualRange: CellRange, cols: [DerivedColumn]) -> CellRange? {
        let validDataCols = (visualRange.minCol...visualRange.maxCol).compactMap { vc -> Int? in
            guard vc >= 0, vc < cols.count else { return nil }
            return cols[vc].dataIndex
        }
        guard let minC = validDataCols.min(), let maxC = validDataCols.max() else { return nil }
        return CellRange(
            start: CellCoord(row: visualRange.minRow, col: minC),
            end: CellCoord(row: visualRange.maxRow, col: maxC)
        )
    }

    // MARK: - CardMirror Integration (§9)

    private func wireBridgeHandlers() {
        cardMirrorBridge.setHandlers(
            onFlow: { [weak self] request in
                guard let self else { return .ok() }
                var reply = BridgeReply(status: 200, body: .error("no-active-round"))
                let sem = DispatchSemaphore(value: 0)
                Task { @MainActor in
                    reply = self.handleInboundCardMirrorFlow(request)
                    sem.signal()
                }
                _ = sem.wait(timeout: .now() + .milliseconds(2400))
                return reply
            },
            onReveal: { [weak self] request in
                guard let self else { return BridgeReply(status: 200, body: .error("no-active-round")) }
                var reply = BridgeReply(status: 200, body: .error("not-found"))
                let sem = DispatchSemaphore(value: 0)
                Task { @MainActor in
                    reply = self.handleInboundCardMirrorReveal(request)
                    sem.signal()
                }
                _ = sem.wait(timeout: .now() + .milliseconds(2400))
                return reply
            }
        )
    }

    public func handleInboundCardMirrorFlow(_ request: BridgeFlowRequest) -> BridgeReply {
        guard !isViewer, var round, let sheet = activeSheet(),
              let sheetIdx = round.sheets.firstIndex(where: { $0.id == sheet.id })
        else {
            return BridgeReply(status: 200, body: .error(isViewer ? "read-only" : "no-active-round"))
        }
        let cols = DebateEvents.deriveColumns(
            eventId: round.event,
            firstSide: round.firstSide,
            sheet: sheet,
            alignSpeeches: config.alignSpeeches
        )
        let sel = currentSelection
        guard sel.minCol < cols.count, let dataCol = cols[sel.minCol].dataIndex else {
            return BridgeReply(status: 200, body: .error("invalid-selection"))
        }

        let planned = CardMirrorFlowPlanner.planWrite(
            items: request.items,
            mode: request.mode ?? .column,
            docTitle: request.docTitle ?? "",
            space: request.space ?? 0,
            spaceArguments: config.cardmirrorSpaceArguments
        )
        guard !planned.isEmpty else { return BridgeReply(status: 200, body: .error("empty-items")) }

        var mutableSheet = sheet
        let before = SheetSnapshot(sheet: mutableSheet, selection: sel)
        let writtenCount = CardMirrorFlowPlanner.applyWrite(
            planned,
            to: &mutableSheet,
            at: CellCoord(row: sel.minRow, col: dataCol),
            insertPaste: config.insertPaste
        )
        let endRow = sel.minRow + max(0, writtenCount - 1)
        let newSel = CellRange(single: CellCoord(row: endRow, col: sel.minCol))
        let after = SheetSnapshot(sheet: mutableSheet, selection: newSel)
        undoStack.record(sheetId: mutableSheet.id, before: before, after: after, label: "Flow from CardMirror")
        round.sheets[sheetIdx] = mutableSheet
        round.updatedAt = FlowIds.nowMs()
        self.round = round
        currentSelection = newSel
        scheduleAutosave()
        showToast("Flowed \(planned.count) cell\(planned.count == 1 ? "" : "s") from CardMirror.")
        return .ok()
    }

    public func handleInboundCardMirrorReveal(_ request: BridgeRevealRequest) -> BridgeReply {
        guard let round, let match = CardMirrorRevealMatcher.find(keys: request.effectiveKeys, in: round) else {
            return BridgeReply(status: 200, body: .error("not-found"))
        }
        jumpToCell(sheetId: match.sheetId, row: match.row, dataCol: match.col)
        NSApp?.activate(ignoringOtherApps: true)
        return .ok()
    }

    public func jumpToCardMirrorSource() {
        guard config.cardmirrorEnabled, let round, let sheet = activeSheet() else { return }
        let cols = DebateEvents.deriveColumns(
            eventId: round.event,
            firstSide: round.firstSide,
            sheet: sheet,
            alignSpeeches: config.alignSpeeches
        )
        let sel = currentSelection
        guard sel.minCol < cols.count, let dataCol = cols[sel.minCol].dataIndex else { return }
        let meta = sheet.cellMeta(at: sel.minRow, col: dataCol)
        guard let source = meta.source else {
            showToast("This cell did not come from CardMirror.")
            return
        }
        Task.detached { [bridge = cardMirrorBridge] in
            let res = bridge.jump(source: source.token)
            await MainActor.run {
                if let msg = Self.describeBridgeResult(res) {
                    self.showToast(msg)
                }
            }
        }
    }

    public func sendSelectionToCardMirror() {
        guard config.cardmirrorEnabled, let round, let sheet = activeSheet() else { return }
        let cols = DebateEvents.deriveColumns(
            eventId: round.event,
            firstSide: round.firstSide,
            sheet: sheet,
            alignSpeeches: config.alignSpeeches
        )
        guard let range = dataRange(for: currentSelection, cols: cols) else { return }
        let plan = CardMirrorSendPlanner.planSend(from: sheet, range: range)
        guard !plan.isEmpty else {
            showToast("Select a non-empty cell to send to CardMirror.")
            return
        }
        let targetSheetId = sheet.id
        let textType = config.cardmirrorTextType
        Task.detached { [bridge = cardMirrorBridge] in
            let res = bridge.sendToDoc(text: plan.text, textType: textType)
            await MainActor.run {
                switch res {
                case .ok(let payload):
                    if let sources = payload.sources,
                       var latestRound = self.round,
                       let idx = latestRound.sheets.firstIndex(where: { $0.id == targetSheetId }) {
                        CardMirrorSendPlanner.linkSentCells(
                            plan: plan,
                            tokens: sources,
                            textType: textType,
                            docTitle: payload.docTitle,
                            in: &latestRound.sheets[idx]
                        )
                        self.round = latestRound
                        self.scheduleAutosave()
                    }
                    let title = payload.docTitle ?? "CardMirror"
                    self.showToast("Sent to \(title).")
                default:
                    if let msg = Self.describeBridgeResult(res) {
                        self.showToast(msg)
                    }
                }
            }
        }
    }

    private static func describeBridgeResult(_ result: CardMirrorCallResult) -> String? {
        switch result {
        case .ok: return nil
        case .pending(let msg): return msg ?? "Waiting for approval in CardMirror."
        case .refused(let code, _, let msg):
            if code == "doc-not-open" {
                return msg ?? "Open the document in CardMirror first."
            }
            return msg ?? "CardMirror refused request (\(code))."
        case .transportError(let err):
            switch err {
            case .notRegistered: return "CardMirror is not registered on this Mac."
            case .notRunning: return "CardMirror is not running."
            case .timeout: return "CardMirror timed out."
            case .badResponse: return "Unexpected response from CardMirror."
            }
        }
    }

    // MARK: - Collaboration Wiring (§8)

    private func wireCollabEvents() {
        collabEventBox.setHandler { [weak self] event in
            Task { @MainActor in
                guard let self else { return }
                switch event {
                case .merged(_, _, let notification):
                    if let projected = try? self.collabManager.exportLocalRound() {
                        self.round = projected
                        self.gridRevision &+= 1
                    }
                    self.activeCollabSession = self.collabManager.activeSession
                    self.visiblePeerPresences = self.collabManager.visiblePeers()
                    if let notification {
                        self.showToast(notification)
                    }
                case .rejectedViewerWrite:
                    self.showToast("Rejected write attempt from read-only viewer.")
                case .peerJoined(_, let peer):
                    self.activeCollabSession = self.collabManager.activeSession
                    self.showToast("\(peer.displayName) joined the shared round.")
                case .peerLeft(_, let peerId, let graceful):
                    self.activeCollabSession = self.collabManager.activeSession
                    self.visiblePeerPresences = self.collabManager.visiblePeers()
                    self.showToast(graceful ? "Peer left the session." : "Connection lost to \(peerId.prefix(8)).")
                case .reconnectScheduled:
                    self.showToast("Reconnecting to shared round…")
                case .inviteReceived(let invite):
                    self.pendingInvites = self.collabManager.pendingInvites
                    self.showToast("Invite received from \(invite.fromDisplayName).")
                case .sessionEnded:
                    self.activeCollabSession = nil
                    self.activePairingCode = nil
                    self.visiblePeerPresences = []
                }
            }
        }
    }

    // MARK: - Toast Helper

    public func showToast(_ message: String) {
        toastMessage = message
        toastDismissTask?.cancel()
        toastDismissTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 4_000_000_000)
            guard !Task.isCancelled else { return }
            self?.toastMessage = nil
        }
    }
}

private final class CollabEventBox: @unchecked Sendable {
    private let lock = NSLock()
    private var handler: (@Sendable (CollabEvent) -> Void)?

    func setHandler(_ newHandler: @escaping @Sendable (CollabEvent) -> Void) {
        lock.lock()
        handler = newHandler
        lock.unlock()
    }

    func dispatch(_ event: CollabEvent) {
        lock.lock()
        let fn = handler
        lock.unlock()
        fn?(event)
    }
}

private extension Double {
    func rounded(toPlaces places: Int) -> Double {
        let divisor = pow(10.0, Double(places))
        return (self * divisor).rounded() / divisor
    }
}
#endif
