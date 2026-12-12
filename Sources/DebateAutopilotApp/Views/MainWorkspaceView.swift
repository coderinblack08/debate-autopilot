#if os(macOS)
import AppKit
import FlowCore
import SwiftUI
import UniformTypeIdentifiers

/// Primary native macOS workspace hosting the sheet sidebar/ribbon, banners, single or split
/// flowing grid panes, collapsible RFD inspector, Decision View, native toolbar, and status bar.
public struct MainWorkspaceView: View {
    @ObservedObject public var state: AppState
    @State private var isWpmPopoverPresented: Bool = false

    public init(state: AppState) {
        self.state = state
    }

    private var sidebarVisibilityBinding: Binding<NavigationSplitViewVisibility> {
        Binding(
            get: { (state.isSidebarVisible && !state.isDecisionView) ? .all : .detailOnly },
            set: { newValue in
                guard !state.isDecisionView else { return }
                let shouldShow = (newValue != .detailOnly)
                if state.isSidebarVisible != shouldShow {
                    state.isSidebarVisible = shouldShow
                }
            }
        )
    }

    private var rfdInspectorBinding: Binding<Bool> {
        Binding(
            get: { state.isRFDOpen && !state.isDecisionView },
            set: { newValue in
                if state.isRFDOpen != newValue {
                    state.isRFDOpen = newValue
                }
            }
        )
    }

    public var body: some View {
        ZStack(alignment: .bottom) {
            if state.config.sidebarPosition == .left {
                NavigationSplitView(columnVisibility: sidebarVisibilityBinding) {
                    SheetSidebarView(state: state)
                        .navigationSplitViewColumnWidth(
                            min: 190,
                            ideal: CGFloat(max(200, min(320, state.config.sidebarWidth))),
                            max: 320
                        )
                } detail: {
                    workspaceDetailColumn
                        .inspector(isPresented: rfdInspectorBinding) {
                            RFDEditorView(state: state)
                                .inspectorColumnWidth(min: 280, ideal: 340, max: 520)
                        }
                }
                .navigationSplitViewStyle(.balanced)
            } else {
                workspaceDetailColumn
                    .inspector(isPresented: rfdInspectorBinding) {
                        RFDEditorView(state: state)
                            .inspectorColumnWidth(min: 280, ideal: 340, max: 520)
                    }
            }

            if let toast = state.toastMessage {
                HStack(spacing: 8) {
                    Image(systemName: "info.circle.fill")
                        .foregroundStyle(.secondary)
                    Text(toast)
                        .font(.callout)
                        .lineLimit(2)
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 8)
                .liquidGlassSurface(in: Capsule())
                .shadow(color: .black.opacity(0.14), radius: 12, y: 4)
                .padding(.bottom, 38)
                .allowsHitTesting(false)
                .transition(.move(edge: .bottom).combined(with: .opacity))
            }
        }
        .animation(.easeInOut(duration: 0.18), value: state.toastMessage)
        .toolbar {
            leadingToolbarItems
            trailingToolbarItems
        }
        .navigationTitle(state.windowTitle)
    }

    // MARK: - Main Content Area

    private var workspaceDetailColumn: some View {
        VStack(spacing: 0) {
            if state.isSidebarVisible && !state.isDecisionView && state.config.sidebarPosition == .top {
                SheetRibbonBar(state: state)
                Divider()
            }

            workspaceBanners

            mainSplitContent
                .frame(maxWidth: .infinity, maxHeight: .infinity)

            if state.isSidebarVisible && !state.isDecisionView && state.config.sidebarPosition == .bottom {
                Divider()
                SheetRibbonBar(state: state)
            }

            Divider()
            statusBar
        }
        .background(Color(nsColor: .textBackgroundColor))
    }

    @ViewBuilder
    private var mainSplitContent: some View {
        if state.isDecisionView {
            DecisionView(state: state)
        } else {
            centerGridWorkspace
                .frame(minWidth: 360, maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    @ViewBuilder
    private var centerGridWorkspace: some View {
        if state.isSplitView {
            HSplitView {
                gridPaneContainer(pane: .left)
                    .frame(minWidth: 240, maxWidth: .infinity, maxHeight: .infinity)
                gridPaneContainer(pane: .right)
                    .frame(minWidth: 240, maxWidth: .infinity, maxHeight: .infinity)
            }
        } else {
            gridPaneContainer(pane: .left)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    private func gridPaneContainer(pane: GridPane) -> some View {
        let sheet = state.sheet(for: pane)
        let isFocusedPane = !state.isSplitView || state.focusedPane == pane

        return VStack(spacing: 0) {
            paneHeaderBar(pane: pane, sheet: sheet, isFocused: isFocusedPane)
            Divider()
            FlowGridRepresentable(state: state, pane: pane)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .background(Color(nsColor: .textBackgroundColor))
        .overlay(
            Rectangle()
                .strokeBorder(
                    state.isSplitView && isFocusedPane ? Color.accentColor.opacity(0.45) : Color.clear,
                    lineWidth: 1.5
                )
                .allowsHitTesting(false)
        )
    }

    private func paneHeaderBar(pane: GridPane, sheet: FlowSheet?, isFocused: Bool) -> some View {
        let def = state.round?.eventDef ?? DebateEvents.policy
        let sideTint: Color = {
            guard let sheet else { return .secondary }
            return sheet.isCrossEx ? .secondary : AppTheme.sideColor(sheet.group, config: state.config)
        }()

        return HStack(spacing: 8) {
            if let sheet {
                if sheet.isCrossEx {
                    Image(systemName: "questionmark.bubble")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.secondary)
                } else {
                    Circle()
                        .fill(sideTint)
                        .frame(width: 8, height: 8)
                }

                if state.isSplitView, let round = state.round {
                    Menu {
                        if let cx = round.crossExSheet {
                            Button {
                                state.focusedPane = pane
                                state.selectSheet(cx.id, in: pane)
                            } label: {
                                Label(cx.title, systemImage: "questionmark.bubble")
                            }
                            Divider()
                        }
                        ForEach(round.flowSheets) { candidate in
                            Button {
                                state.focusedPane = pane
                                state.selectSheet(candidate.id, in: pane)
                            } label: {
                                Text("\(def.label(for: candidate.group).label) · \(candidate.title)")
                            }
                        }
                    } label: {
                        HStack(spacing: 4) {
                            Text(sheet.title)
                                .font(.callout.weight(.semibold))
                                .foregroundStyle(.primary)
                                .lineLimit(1)
                            Image(systemName: "chevron.up.chevron.down")
                                .font(.system(size: 9, weight: .semibold))
                                .foregroundStyle(.secondary)
                        }
                    }
                    .menuStyle(.borderlessButton)
                    .fixedSize()
                } else {
                    Text(sheet.title)
                        .font(.callout.weight(.semibold))
                        .foregroundStyle(.primary)
                        .lineLimit(1)
                }

                Text(sheet.isCrossEx ? "CX" : def.label(for: sheet.group).label)
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(sideTint)
                    .lineLimit(1)
                    .fixedSize()
                    .padding(.horizontal, 6)
                    .padding(.vertical, 1.5)
                    .background(sideTint.opacity(0.13), in: Capsule())
            } else {
                Text("No Sheet Selected")
                    .font(.callout)
                    .foregroundStyle(.secondary)
            }

            Spacer(minLength: 4)

            if state.activeBlockMove != nil && isFocused {
                HStack(spacing: 5) {
                    Image(systemName: "arrow.up.and.down.circle.fill")
                        .font(.caption)
                    Text("Block Move · ↑/↓ shift · Enter commit · Esc cancel")
                        .font(.caption2.weight(.medium))
                        .lineLimit(1)
                }
                .foregroundStyle(Color.accentColor)
                .padding(.horizontal, 8)
                .padding(.vertical, 2)
                .background(Color.accentColor.opacity(0.12), in: Capsule())
            }

            if state.isSplitView {
                Text(pane == .left ? "Left" : "Right")
                    .font(.caption2.weight(isFocused ? .semibold : .regular))
                    .foregroundStyle(isFocused ? Color.accentColor : Color(nsColor: .tertiaryLabelColor))
                    .lineLimit(1)
                    .fixedSize()
                    .padding(.horizontal, 6)
                    .padding(.vertical, 1.5)
                    .background(
                        (isFocused ? Color.accentColor : Color.secondary).opacity(0.12),
                        in: Capsule()
                    )
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 6)
        .background(
            isFocused
                ? Color(nsColor: .controlBackgroundColor)
                : Color(nsColor: .windowBackgroundColor).opacity(0.85)
        )
        .contentShape(Rectangle())
        .onTapGesture {
            if state.isSplitView && state.focusedPane != pane {
                state.focusedPane = pane
                state.gridRevision &+= 1
            }
        }
    }

    // MARK: - Workspace Banners

    @ViewBuilder
    private var workspaceBanners: some View {
        VStack(spacing: 0) {
            if case .externalConflict = state.saveStatus {
                HStack(spacing: 10) {
                    Image(systemName: "exclamationmark.triangle.fill")
                        .foregroundStyle(.orange)
                    Text("This .ebb file was modified externally on disk.")
                        .font(.callout.weight(.medium))
                    Spacer()
                    Button("Reload from Disk") {
                        if let url = state.currentFileURL {
                            state.openRound(at: url)
                        }
                    }
                    .buttonStyle(.bordered)
                    .controlSize(.small)

                    Button("Overwrite Disk") {
                        state.saveImmediately(forceOverwrite: true)
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(.orange)
                    .controlSize(.small)
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 8)
                .background(Color.orange.opacity(0.13))
                Divider()
            }

            if let notice = state.deletedSheetNotice {
                HStack(spacing: 10) {
                    Image(systemName: "trash")
                        .foregroundStyle(.secondary)
                    Text("Deleted sheet \"\(notice.sheet.title)\".")
                        .font(.callout)
                    Spacer()
                    Button("Undo") {
                        state.undoDeleteSheet()
                    }
                    .buttonStyle(.borderedProminent)
                    .controlSize(.small)

                    Button {
                        state.deletedSheetNotice = nil
                    } label: {
                        Image(systemName: "xmark")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(.secondary)
                    }
                    .buttonStyle(.plain)
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 7)
                .background(.ultraThinMaterial)
                Divider()
            }

            if state.isViewer {
                HStack(spacing: 8) {
                    Image(systemName: "eye.fill")
                        .foregroundStyle(Color.accentColor)
                    Text("Read-Only Viewer")
                        .font(.callout.weight(.semibold))
                    Text("You are viewing a shared round. Editing is disabled; local save & export remain available.")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    Spacer()
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 6)
                .background(Color.accentColor.opacity(0.10))
                Divider()
            }
        }
    }

    // MARK: - Native macOS Liquid Glass Toolbar

    @ToolbarContentBuilder
    private var leadingToolbarItems: some ToolbarContent {
        ToolbarItemGroup(placement: .navigation) {
            if state.config.sidebarPosition != .left || state.isDecisionView {
                Button {
                    state.execute(command: .sidebarToggle)
                } label: {
                    Image(systemName: "sidebar.left")
                }
                .help("Toggle Sheet Sidebar (⌘B)")
            }

            if let round = state.round {
                roundDragChip(round: round)

                if round.eventDef.variableOrder {
                    let firstLabel = round.eventDef.label(for: round.effectiveFirstSide).label
                    Button {
                        state.execute(command: .roundSwapOrder)
                    } label: {
                        HStack(spacing: 4) {
                            Image(systemName: "arrow.left.arrow.right")
                                .font(.caption.weight(.semibold))
                            Text("\(firstLabel) 1st")
                                .font(.caption.weight(.semibold))
                        }
                    }
                    .disabled(state.isViewer)
                    .help("Swap Speaking Order (PF)")
                }
            }
        }
    }

    private func roundDragChip(round: FlowRound) -> some View {
        HStack(spacing: 6) {
            Image(systemName: "doc.text")
                .font(.caption)
                .foregroundStyle(.secondary)

            Text(state.windowTitle)
                .font(.callout.weight(.semibold))
                .lineLimit(1)

            Text(shortEventLabel(for: round.effectiveEvent))
                .font(.caption2.weight(.semibold))
                .foregroundStyle(Color.accentColor)
                .padding(.horizontal, 6)
                .padding(.vertical, 1.5)
                .background(Color.accentColor.opacity(0.14), in: Capsule())
        }
        .padding(.horizontal, 8)
        .padding(.vertical, 3)
        .help("Drag to share or drop the .ebb file into another app")
        .onDrag {
            if let url = state.prepareFileForNativeDragOut() {
                let provider = NSItemProvider(contentsOf: url) ?? NSItemProvider(object: url as NSURL)
                provider.suggestedName = url.lastPathComponent
                return provider
            }
            return NSItemProvider()
        }
    }

    @ToolbarContentBuilder
    private var trailingToolbarItems: some ToolbarContent {
        ToolbarItemGroup(placement: .primaryAction) {
            Button {
                state.execute(command: .sheetQuickSwitch)
            } label: {
                Image(systemName: "magnifyingglass")
            }
            .help("Search Cells & Commands (⌘P)")

            Button {
                state.execute(command: .splitToggle)
            } label: {
                Image(systemName: "rectangle.split.2x1")
                    .foregroundStyle(state.isSplitView ? Color.accentColor : .primary)
            }
            .help("Toggle Split View (⌥\\)")

            Button {
                state.execute(command: .viewDecision)
            } label: {
                Image(systemName: "rectangle.3.group")
                    .foregroundStyle(state.isDecisionView ? Color.accentColor : .primary)
            }
            .help("Decision View (⌘⇧J)")

            Button {
                state.execute(command: .rfdToggle)
            } label: {
                Image(systemName: "sidebar.right")
                    .foregroundStyle(state.isRFDOpen ? Color.accentColor : .primary)
            }
            .help("Toggle RFD Inspector (⌘J)")
        }

        #if compiler(>=6.2)
        if #available(macOS 26.0, *) {
            ToolbarSpacer(.fixed, placement: .primaryAction)
        }
        #endif

        if state.config.cardmirrorEnabled || state.config.collabEnabled {
            ToolbarItemGroup(placement: .primaryAction) {
                if state.config.cardmirrorEnabled {
                    HStack(spacing: 5) {
                        Circle()
                            .fill(state.isCardMirrorPeerRunning ? Color.green : Color.secondary.opacity(0.5))
                            .frame(width: 7, height: 7)
                        Text("CardMirror")
                            .font(.caption.weight(.medium))
                    }
                    .padding(.horizontal, 6)
                    .help(state.isCardMirrorPeerRunning ? "CardMirror bridge active" : "CardMirror enabled (waiting)")
                }

                if state.config.collabEnabled {
                    let peerCount = state.activeCollabSession?.connectedPeers.count ?? 0
                    Button {
                        state.activeModal = .collab
                    } label: {
                        HStack(spacing: 4) {
                            Circle()
                                .fill(state.activeCollabSession != nil ? Color.green : Color.secondary.opacity(0.5))
                                .frame(width: 7, height: 7)
                            Image(systemName: "person.2.fill")
                                .font(.caption)
                            if state.activeCollabSession != nil {
                                Text("\(peerCount)")
                                    .font(.caption.weight(.semibold))
                                    .monospacedDigit()
                            }
                        }
                    }
                    .help("Collaboration Session")
                }
            }

            #if compiler(>=6.2)
            if #available(macOS 26.0, *) {
                ToolbarSpacer(.fixed, placement: .primaryAction)
            }
            #endif
        }

        ToolbarItemGroup(placement: .primaryAction) {
            Button {
                state.execute(command: .infoOpen)
            } label: {
                Image(systemName: "info.circle")
            }
            .help("Round Info & Scouting")

            Button {
                PrintCoordinator.printCurrentRound(state: state)
            } label: {
                Image(systemName: "printer")
            }
            .help("Print Round (⌘⌥P)")

            Button {
                state.execute(command: .flowExport)
            } label: {
                Image(systemName: "tablecells.badge.ellipsis")
            }
            .help("Export to Excel (.xlsx)")

            Button {
                state.execute(command: .settingsOpen)
            } label: {
                Image(systemName: "gearshape")
            }
            .help("Settings (⌘,)")
        }
    }

    // MARK: - Compact Native Status Bar

    private var statusBar: some View {
        HStack(spacing: 12) {
            // Speech timing & word count (§5)
            if let est = state.speechEstimate {
                HStack(spacing: 6) {
                    Image(systemName: est.isSelectionOverride ? "selection.pin.in.out" : "timer")
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                    Text("\(est.label) · \(est.wordCount) \(est.wordCount == 1 ? "word" : "words") · \(est.formattedDuration)")
                        .font(.caption.weight(.medium))
                        .monospacedDigit()
                }
            } else {
                Text("Ready")
                    .font(.caption)
                    .foregroundStyle(.tertiary)
            }

            Button {
                isWpmPopoverPresented.toggle()
            } label: {
                Text("\(state.config.speakingWpm) WPM")
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(.secondary)
                    .monospacedDigit()
                    .padding(.horizontal, 6)
                    .padding(.vertical, 2)
                    .background(Color(nsColor: .quaternaryLabelColor).opacity(0.24), in: Capsule())
            }
            .buttonStyle(.plain)
            .popover(isPresented: $isWpmPopoverPresented, arrowEdge: .top) {
                VStack(alignment: .leading, spacing: 10) {
                    Text("Speaking Rate")
                        .font(.headline)

                    HStack {
                        Stepper(
                            value: Binding(
                                get: { state.config.speakingWpm },
                                set: { newVal in
                                    state.updateConfig { $0.speakingWpm = max(80, min(600, newVal)) }
                                }
                            ),
                            in: 80...600,
                            step: 10
                        ) {
                            Text("\(state.config.speakingWpm) WPM")
                                .font(.body.weight(.semibold))
                                .monospacedDigit()
                        }
                    }

                    Slider(
                        value: Binding(
                            get: { Double(state.config.speakingWpm) },
                            set: { newVal in
                                state.updateConfig { $0.speakingWpm = Int(newVal.rounded()) }
                            }
                        ),
                        in: 120...450,
                        step: 10
                    )
                    .frame(width: 190)

                    Text("Used to estimate speech duration across flow sheets.")
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                }
                .padding(12)
                .frame(width: 220)
            }
            .help("Adjust speaking words per minute")

            Spacer()

            if state.config.cardmirrorEnabled {
                HStack(spacing: 4) {
                    Circle()
                        .fill(state.isCardMirrorPeerRunning ? Color.green : Color.secondary.opacity(0.5))
                        .frame(width: 6, height: 6)
                    Text(state.isCardMirrorPeerRunning ? "CardMirror Live" : "CardMirror")
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                }
            }

            if state.config.collabEnabled {
                let peers = state.activeCollabSession?.connectedPeers.count ?? 0
                HStack(spacing: 4) {
                    Image(systemName: "person.2")
                        .font(.caption2)
                        .foregroundStyle(state.activeCollabSession != nil ? Color.green : .secondary)
                    Text(state.activeCollabSession != nil ? "\(peers) \(peers == 1 ? "peer" : "peers")" : "Collab Off")
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                        .monospacedDigit()
                }
            }

            Divider()
                .frame(height: 12)

            // Zoom controls
            HStack(spacing: 4) {
                Button {
                    state.execute(command: .viewZoomOut)
                } label: {
                    Image(systemName: "minus")
                        .font(.system(size: 10, weight: .semibold))
                        .frame(width: 18, height: 18)
                }
                .buttonStyle(.plain)
                .help("Zoom Out")

                Button {
                    state.zoomScale = state.config.defaultGridZoom
                    state.gridRevision &+= 1
                } label: {
                    Text("\(Int((state.zoomScale * 100).rounded()))%")
                        .font(.caption2.weight(.medium))
                        .monospacedDigit()
                        .frame(minWidth: 36)
                }
                .buttonStyle(.plain)
                .help("Reset Zoom")

                Button {
                    state.execute(command: .viewZoomIn)
                } label: {
                    Image(systemName: "plus")
                        .font(.system(size: 10, weight: .semibold))
                        .frame(width: 18, height: 18)
                }
                .buttonStyle(.plain)
                .help("Zoom In")
            }

            Divider()
                .frame(height: 12)

            saveStatusIndicator
        }
        .padding(.horizontal, 12)
        .frame(height: 26)
        .background(Color(nsColor: .controlBackgroundColor))
    }

    @ViewBuilder
    private var saveStatusIndicator: some View {
        switch state.saveStatus {
        case .idle:
            Text("Unsaved")
                .font(.caption2)
                .foregroundStyle(.tertiary)
        case .saving:
            HStack(spacing: 4) {
                ProgressView()
                    .controlSize(.mini)
                    .scaleEffect(0.75)
                Text("Saving…")
                    .font(.caption2)
                    .foregroundStyle(.secondary)
            }
        case .saved:
            HStack(spacing: 4) {
                Image(systemName: "checkmark.circle.fill")
                    .font(.caption2)
                    .foregroundStyle(.green.opacity(0.85))
                Text("Saved")
                    .font(.caption2)
                    .foregroundStyle(.secondary)
            }
        case .externalConflict:
            HStack(spacing: 4) {
                Image(systemName: "exclamationmark.triangle.fill")
                    .font(.caption2)
                    .foregroundStyle(.orange)
                Text("Conflict")
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(.orange)
            }
        case .error:
            HStack(spacing: 4) {
                Image(systemName: "xmark.octagon.fill")
                    .font(.caption2)
                    .foregroundStyle(.red)
                Text("Save Error")
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(.red)
            }
        }
    }

    private func shortEventLabel(for event: EventId) -> String {
        switch event {
        case .policy: return "Policy"
        case .pf: return "PF"
        case .ld: return "LD"
        case .parli: return "Parli"
        }
    }
}

// MARK: - Sheet Sidebar (Vertical Left Mode)

/// Native macOS sheet sidebar supporting pinned CX, side color dots, `⌘1`–`⌘9` badges,
/// Shift-click multi-select, in-place rename, drag-and-drop reorder, context menus, and `+ Aff` / `+ Neg`.
public struct SheetSidebarView: View {
    @ObservedObject public var state: AppState

    public init(state: AppState) {
        self.state = state
    }

    public var body: some View {
        let round = state.round
        let def = round?.eventDef ?? DebateEvents.policy
        let flowSheets = round?.flowSheets ?? []

        List {
            if let cxSheet = round?.crossExSheet {
                Section("Cross-Examination") {
                    SheetSidebarRow(
                        state: state,
                        sheet: cxSheet,
                        shortcutIndex: nil
                    )
                }
            }

            Section("Flows (\(flowSheets.count))") {
                ForEach(Array(flowSheets.enumerated()), id: \.element.id) { index, sheet in
                    SheetSidebarRow(
                        state: state,
                        sheet: sheet,
                        shortcutIndex: index < 9 ? index + 1 : nil
                    )
                }
                .onMove(perform: handleMove)
            }
        }
        .listStyle(.sidebar)
        .safeAreaInset(edge: .bottom, spacing: 0) {
            sidebarFooter(eventDef: def)
        }
    }

    private func sidebarFooter(eventDef: EventDef) -> some View {
        let affColor = AppTheme.sideColor(.aff, config: state.config)
        let negColor = AppTheme.sideColor(.neg, config: state.config)

        return LiquidGlassGroup(spacing: 8) {
            HStack(spacing: 6) {
                Button {
                    state.addSheets(side: .aff)
                } label: {
                    HStack(spacing: 4) {
                        Image(systemName: "plus")
                            .font(.caption2.weight(.bold))
                        Text(eventDef.affLabel.label)
                            .font(.caption.weight(.semibold))
                    }
                    .foregroundStyle(affColor)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 5)
                }
                .buttonStyle(.plain)
                .liquidGlassSurface(in: Capsule(), tint: affColor.opacity(0.14), interactive: true)
                .disabled(state.isViewer)
                .help("Add \(eventDef.affLabel.label) Sheet")

                Button {
                    state.addSheets(side: .neg)
                } label: {
                    HStack(spacing: 4) {
                        Image(systemName: "plus")
                            .font(.caption2.weight(.bold))
                        Text(eventDef.negLabel.label)
                            .font(.caption.weight(.semibold))
                    }
                    .foregroundStyle(negColor)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 5)
                }
                .buttonStyle(.plain)
                .liquidGlassSurface(in: Capsule(), tint: negColor.opacity(0.14), interactive: true)
                .disabled(state.isViewer)
                .help("Add \(eventDef.negLabel.label) Sheet")

                Menu {
                    Button("Add Multiple \(eventDef.affLabel.label) Sheets…") {
                        state.activeModal = .bulkAddSheets(.aff)
                    }
                    Button("Add Multiple \(eventDef.negLabel.label) Sheets…") {
                        state.activeModal = .bulkAddSheets(.neg)
                    }
                } label: {
                    Image(systemName: "ellipsis")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.secondary)
                        .frame(width: 26, height: 26)
                }
                .menuStyle(.borderlessButton)
                .menuIndicator(.hidden)
                .fixedSize()
                .liquidGlassSurface(in: Circle(), interactive: true)
                .disabled(state.isViewer)
                .help("Add Multiple Sheets…")
            }
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 8)
    }

    private func handleMove(from source: IndexSet, to destination: Int) {
        guard !state.isViewer, var round = state.round else { return }
        let ordered = round.flowSheets
        let movedIds = Set(source.compactMap { idx -> String? in
            guard idx >= 0, idx < ordered.count else { return nil }
            return ordered[idx].id
        })
        guard !movedIds.isEmpty else { return }

        let idsToMove: Set<String>
        if movedIds.isSubset(of: state.selectedSheetIds) && state.selectedSheetIds.count > 1 {
            idsToMove = state.selectedSheetIds
        } else {
            idsToMove = movedIds
        }

        let clampedDest = max(0, min(ordered.count, destination))
        let removedBeforeDest = ordered.prefix(clampedDest).filter { idsToMove.contains($0.id) }.count
        let targetIndexInRest = max(0, clampedDest - removedBeforeDest)

        if SheetManager.moveBlock(in: &round, selectedIds: idsToMove, toIndex: targetIndexInRest) {
            state.round = round
            state.gridRevision &+= 1
            if state.currentFileURL != nil {
                state.saveImmediately(forceOverwrite: false)
            }
        }
    }
}

private struct SheetSidebarRow: View {
    @ObservedObject var state: AppState
    let sheet: FlowSheet
    let shortcutIndex: Int?

    @State private var renameDraft: String = ""
    @State private var lastTapTimestamp: TimeInterval = 0
    @FocusState private var isRenameFocused: Bool

    private var isActivePrimary: Bool { state.activeSheetId == sheet.id }
    private var isActiveSecondary: Bool { state.isSplitView && state.secondarySheetId == sheet.id }
    private var isMultiSelected: Bool { state.selectedSheetIds.contains(sheet.id) }
    private var isRenaming: Bool { state.renamingSheetId == sheet.id }

    var body: some View {
        let sideColor = AppTheme.sideColor(sheet.group, config: state.config)

        HStack(spacing: 8) {
            if sheet.isCrossEx {
                Image(systemName: "questionmark.bubble")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(isActivePrimary ? Color.accentColor : .secondary)
                    .frame(width: 14)
            } else {
                Capsule()
                    .fill(sideColor)
                    .frame(width: 4, height: 15)
            }

            if isRenaming {
                TextField("Sheet Title", text: $renameDraft)
                    .textFieldStyle(.plain)
                    .font(.callout)
                    .focused($isRenameFocused)
                    .onAppear {
                        renameDraft = sheet.title
                        Task { @MainActor in
                            isRenameFocused = true
                        }
                    }
                    .onSubmit {
                        state.renameSheet(id: sheet.id, newTitle: renameDraft)
                    }
                    .onExitCommand {
                        state.renamingSheetId = nil
                    }
                    .onChange(of: isRenameFocused) { _, focused in
                        if !focused && state.renamingSheetId == sheet.id {
                            state.renameSheet(id: sheet.id, newTitle: renameDraft)
                        }
                    }
            } else {
                Text(sheet.title)
                    .font(.callout.weight(isActivePrimary || isActiveSecondary ? .semibold : .regular))
                    .foregroundStyle(.primary)
                    .lineLimit(1)
            }

            Spacer(minLength: 4)

            if state.isSplitView && (isActivePrimary || isActiveSecondary) {
                Text(isActivePrimary && isActiveSecondary ? "L·R" : (isActivePrimary ? "L" : "R"))
                    .font(.system(size: 9, weight: .bold))
                    .foregroundStyle(Color.accentColor)
                    .padding(.horizontal, 4)
                    .padding(.vertical, 1)
                    .background(Color.accentColor.opacity(0.14), in: RoundedRectangle(cornerRadius: 3, style: .continuous))
            }

            if let shortcutIndex {
                Text("⌘\(shortcutIndex)")
                    .font(.system(size: 10, weight: .medium, design: .rounded))
                    .foregroundStyle(.tertiary)
                    .monospacedDigit()
            }
        }
        .padding(.horizontal, 6)
        .padding(.vertical, 4)
        .background(rowBackground, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
        .contentShape(Rectangle())
        .onTapGesture {
            guard !isRenaming else { return }
            let now = ProcessInfo.processInfo.systemUptime
            let isDoubleClick = (now - lastTapTimestamp) <= NSEvent.doubleClickInterval
            lastTapTimestamp = now

            if isDoubleClick && isActivePrimary && !state.isViewer && !sheet.isCrossEx {
                lastTapTimestamp = 0
                state.renamingSheetId = sheet.id
                return
            }

            let isShift = NSEvent.modifierFlags.contains(.shift)
            state.selectSheet(sheet.id, extendSelection: isShift)
        }
        .contextMenu {
            if !sheet.isCrossEx {
                Button("Rename") {
                    state.renamingSheetId = sheet.id
                }
                .disabled(state.isViewer)

                Button("Move Up") {
                    if !state.selectedSheetIds.contains(sheet.id) {
                        state.selectSheet(sheet.id)
                    }
                    state.execute(command: .sheetMoveUp)
                }
                .disabled(state.isViewer)

                Button("Move Down") {
                    if !state.selectedSheetIds.contains(sheet.id) {
                        state.selectSheet(sheet.id)
                    }
                    state.execute(command: .sheetMoveDown)
                }
                .disabled(state.isViewer)

                Divider()
            }

            Button("Open in Split Pane") {
                state.secondarySheetId = sheet.id
                state.isSplitView = true
                state.focusedPane = .right
                state.gridRevision &+= 1
            }

            if !sheet.isCrossEx {
                Divider()
                Button("Delete", role: .destructive) {
                    state.deleteSheet(id: sheet.id)
                }
                .disabled(state.isViewer)
            }
        }
    }

    private var rowBackground: Color {
        if isActivePrimary {
            return Color.accentColor.opacity(0.18)
        }
        if isMultiSelected || isActiveSecondary {
            return Color.accentColor.opacity(0.10)
        }
        return Color.clear
    }
}

// MARK: - Horizontal Sheet Ribbon (Top / Bottom Sidebar Position)

private struct SheetRibbonBar: View {
    @ObservedObject var state: AppState

    var body: some View {
        let round = state.round
        let def = round?.eventDef ?? DebateEvents.policy
        let flowSheets = round?.flowSheets ?? []
        let affColor = AppTheme.sideColor(.aff, config: state.config)
        let negColor = AppTheme.sideColor(.neg, config: state.config)

        HStack(spacing: 8) {
            if let cx = round?.crossExSheet {
                ribbonTab(sheet: cx, shortcutIndex: nil)
                Divider()
                    .frame(height: 16)
            }

            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 6) {
                    ForEach(Array(flowSheets.enumerated()), id: \.element.id) { idx, sheet in
                        ribbonTab(sheet: sheet, shortcutIndex: idx < 9 ? idx + 1 : nil)
                    }
                }
                .padding(.vertical, 2)
            }

            Divider()
                .frame(height: 16)

            HStack(spacing: 4) {
                Button {
                    state.addSheets(side: .aff)
                } label: {
                    Text("+ \(def.affLabel.label)")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(affColor)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 3)
                        .background(affColor.opacity(0.12), in: Capsule())
                }
                .buttonStyle(.plain)
                .disabled(state.isViewer)

                Button {
                    state.addSheets(side: .neg)
                } label: {
                    Text("+ \(def.negLabel.label)")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(negColor)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 3)
                        .background(negColor.opacity(0.12), in: Capsule())
                }
                .buttonStyle(.plain)
                .disabled(state.isViewer)

                Menu {
                    Button("Add Multiple \(def.affLabel.label) Sheets…") {
                        state.activeModal = .bulkAddSheets(.aff)
                    }
                    Button("Add Multiple \(def.negLabel.label) Sheets…") {
                        state.activeModal = .bulkAddSheets(.neg)
                    }
                } label: {
                    Image(systemName: "ellipsis.circle")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
                .menuStyle(.borderlessButton)
                .menuIndicator(.hidden)
                .fixedSize()
                .disabled(state.isViewer)
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 6)
        .background(.ultraThinMaterial)
    }

    private func ribbonTab(sheet: FlowSheet, shortcutIndex: Int?) -> some View {
        RibbonTabView(state: state, sheet: sheet, shortcutIndex: shortcutIndex)
    }
}

private struct RibbonTabView: View {
    @ObservedObject var state: AppState
    let sheet: FlowSheet
    let shortcutIndex: Int?

    @State private var renameDraft: String = ""
    @State private var lastTapTimestamp: TimeInterval = 0
    @FocusState private var isRenameFocused: Bool

    private var isActive: Bool {
        state.activeSheetId == sheet.id || (state.isSplitView && state.secondarySheetId == sheet.id)
    }

    private var isSelected: Bool {
        state.selectedSheetIds.contains(sheet.id)
    }

    private var isRenaming: Bool {
        state.renamingSheetId == sheet.id
    }

    var body: some View {
        let sideColor = AppTheme.sideColor(sheet.group, config: state.config)

        HStack(spacing: 5) {
            if sheet.isCrossEx {
                Image(systemName: "questionmark.bubble")
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(isActive ? Color.accentColor : .secondary)
            } else {
                Circle()
                    .fill(sideColor)
                    .frame(width: 7, height: 7)
            }

            if isRenaming {
                TextField("Title", text: $renameDraft)
                    .textFieldStyle(.plain)
                    .font(.caption)
                    .frame(width: 80)
                    .focused($isRenameFocused)
                    .onAppear {
                        renameDraft = sheet.title
                        Task { @MainActor in isRenameFocused = true }
                    }
                    .onSubmit {
                        state.renameSheet(id: sheet.id, newTitle: renameDraft)
                    }
                    .onExitCommand {
                        state.renamingSheetId = nil
                    }
                    .onChange(of: isRenameFocused) { _, focused in
                        if !focused && state.renamingSheetId == sheet.id {
                            state.renameSheet(id: sheet.id, newTitle: renameDraft)
                        }
                    }
            } else {
                Text(sheet.title)
                    .font(.caption.weight(isActive ? .semibold : .regular))
                    .lineLimit(1)
            }

            if let shortcutIndex {
                Text("⌘\(shortcutIndex)")
                    .font(.system(size: 9))
                    .foregroundStyle(.tertiary)
            }
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 4)
        .liquidGlassSurface(
            in: Capsule(),
            tint: isActive ? Color.accentColor.opacity(0.16) : (isSelected ? Color.accentColor.opacity(0.08) : nil),
            interactive: true
        )
        .contentShape(Capsule())
        .onTapGesture {
            guard !isRenaming else { return }
            let now = ProcessInfo.processInfo.systemUptime
            let isDoubleClick = (now - lastTapTimestamp) <= NSEvent.doubleClickInterval
            lastTapTimestamp = now

            if isDoubleClick && isActive && !state.isViewer && !sheet.isCrossEx {
                lastTapTimestamp = 0
                state.renamingSheetId = sheet.id
                return
            }

            let isShift = NSEvent.modifierFlags.contains(.shift)
            state.selectSheet(sheet.id, extendSelection: isShift)
        }
        .contextMenu {
            if !sheet.isCrossEx {
                Button("Rename") { state.renamingSheetId = sheet.id }
                    .disabled(state.isViewer)
                Button("Move Up") {
                    if !state.selectedSheetIds.contains(sheet.id) { state.selectSheet(sheet.id) }
                    state.execute(command: .sheetMoveUp)
                }
                .disabled(state.isViewer)
                Button("Move Down") {
                    if !state.selectedSheetIds.contains(sheet.id) { state.selectSheet(sheet.id) }
                    state.execute(command: .sheetMoveDown)
                }
                .disabled(state.isViewer)
                Divider()
            }
            Button("Open in Split Pane") {
                state.secondarySheetId = sheet.id
                state.isSplitView = true
                state.focusedPane = .right
                state.gridRevision &+= 1
            }
            if !sheet.isCrossEx {
                Divider()
                Button("Delete", role: .destructive) {
                    state.deleteSheet(id: sheet.id)
                }
                .disabled(state.isViewer)
            }
        }
    }
}
#endif
