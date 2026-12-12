#if os(macOS)
import AppKit
import FlowCore
import SwiftUI

/// Native macOS inspector panel for `scouting.decision.rfd` with Edit/Preview modes,
/// quick Vote selector, optional Vim Normal/Insert mode, Flow-Cell blockquote autocomplete,
/// and read-only authored Peer Notes (§6).
public struct RFDEditorView: View {
    public enum EditorMode: String, CaseIterable, Hashable {
        case edit = "Edit"
        case preview = "Preview"
    }

    public enum VimMode: String, Equatable {
        case normal = "NORMAL"
        case insert = "INSERT"
    }

    @ObservedObject public var state: AppState

    @State private var mode: EditorMode = .edit
    @State private var vimMode: VimMode = .insert
    @State private var draftText: String = ""
    @State private var saveTask: Task<Void, Never>?

    // Flow-cell autocomplete state
    @State private var isAutocompleteOpen: Bool = false
    @State private var isManualAutocomplete: Bool = false
    @State private var autocompleteQuery: String = ""
    @State private var autocompletePrefix: String = "> "
    @State private var autocompleteTargetLineRange: NSRange?
    @State private var selectedSuggestionIndex: Int = 0
    @State private var pendingInsertion: RFDInsertionRequest?

    public init(state: AppState) {
        self.state = state
    }

    private var round: FlowRound? { state.round }

    private var suggestions: [RFDCellSuggestion] {
        guard let round, isAutocompleteOpen else { return [] }
        return Array(SearchEngine.autocompleteRFDCells(round: round, query: autocompleteQuery).prefix(25))
    }

    public var body: some View {
        VStack(spacing: 0) {
            headerBar
            Divider()

            if mode == .edit {
                editBody
            } else {
                previewBody
            }
        }
        .background(Color(nsColor: .controlBackgroundColor))
        .onAppear {
            syncFromRound()
            vimMode = state.config.rfdVim ? .normal : .insert
        }
        .onChange(of: state.round?.id) { _, _ in
            syncFromRound()
            dismissAutocomplete()
        }
        .onChange(of: state.round?.scouting.decision?.rfd) { _, newValue in
            let incoming = newValue ?? ""
            if incoming != draftText {
                draftText = incoming
            }
        }
        .onChange(of: state.config.rfdVim) { _, enabled in
            vimMode = enabled ? .normal : .insert
        }
    }

    // MARK: - Header

    private var headerBar: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                Label("RFD", systemImage: "doc.text")
                    .font(.headline)

                if state.config.rfdVim && mode == .edit {
                    Text(vimMode.rawValue)
                        .font(.system(size: 10, weight: .bold, design: .monospaced))
                        .padding(.horizontal, 6)
                        .padding(.vertical, 2)
                        .background(
                            (vimMode == .normal ? Color.orange : Color.green).opacity(0.18),
                            in: Capsule()
                        )
                        .foregroundStyle(vimMode == .normal ? Color.orange : Color.green)
                }

                if state.isViewer {
                    Text("Read-Only")
                        .font(.caption2.weight(.semibold))
                        .padding(.horizontal, 6)
                        .padding(.vertical, 2)
                        .background(Color.secondary.opacity(0.15), in: Capsule())
                        .foregroundStyle(.secondary)
                }

                Spacer()

                Picker("RFD Mode", selection: $mode) {
                    ForEach(EditorMode.allCases, id: \.self) { m in
                        Text(m.rawValue).tag(m)
                    }
                }
                .pickerStyle(.segmented)
                .labelsHidden()
                .frame(width: 132)
                .controlSize(.small)
            }

            voteSelectorBar
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 10)
        .background(.ultraThinMaterial)
    }

    private var voteSelectorBar: some View {
        let def = round?.eventDef ?? DebateEvents.policy
        let currentVote = round?.scouting.decision?.vote
        let affColor = AppTheme.sideColor(.aff, config: state.config)
        let negColor = AppTheme.sideColor(.neg, config: state.config)

        return HStack(spacing: 6) {
            Text("Vote")
                .font(.caption.weight(.medium))
                .foregroundStyle(.secondary)

            Spacer()

            HStack(spacing: 2) {
                voteButton(
                    title: def.affLabel.label,
                    isSelected: currentVote == .aff,
                    tint: affColor
                ) {
                    setVote(.aff)
                }

                voteButton(
                    title: "—",
                    isSelected: currentVote == nil,
                    tint: .secondary
                ) {
                    setVote(nil)
                }

                voteButton(
                    title: def.negLabel.label,
                    isSelected: currentVote == .neg,
                    tint: negColor
                ) {
                    setVote(.neg)
                }
            }
            .padding(2)
            .background(Color(nsColor: .quaternaryLabelColor).opacity(0.22), in: RoundedRectangle(cornerRadius: 7, style: .continuous))
            .disabled(state.isViewer)
        }
    }

    private func voteButton(
        title: String,
        isSelected: Bool,
        tint: Color,
        action: @escaping () -> Void
    ) -> some View {
        Button(action: action) {
            Text(title)
                .font(.caption.weight(isSelected ? .semibold : .regular))
                .foregroundStyle(isSelected ? (tint == .secondary ? Color.primary : tint) : .secondary)
                .padding(.horizontal, 10)
                .padding(.vertical, 3)
                .background(
                    isSelected
                        ? (tint == .secondary ? Color(nsColor: .controlBackgroundColor) : tint.opacity(0.18))
                        : Color.clear,
                    in: RoundedRectangle(cornerRadius: 5, style: .continuous)
                )
        }
        .buttonStyle(.plain)
    }

    // MARK: - Edit Mode

    private var editBody: some View {
        VStack(spacing: 0) {
            ZStack(alignment: .bottom) {
                RFDTextEditorRepresentable(
                    text: $draftText,
                    isEditable: !state.isViewer,
                    vimEnabled: state.config.rfdVim,
                    vimMode: $vimMode,
                    isAutocompleteOpen: isAutocompleteOpen,
                    pendingInsertion: $pendingInsertion,
                    onTextEdited: { updated in
                        commitRFDText(updated)
                    },
                    onBlockquoteContextChange: { context in
                        handleBlockquoteContext(context)
                    },
                    onManualAutocompleteTrigger: {
                        triggerManualAutocomplete()
                    },
                    onAutocompleteMove: { delta in
                        moveSuggestionSelection(delta: delta)
                    },
                    onAutocompleteAccept: {
                        acceptSelectedSuggestion()
                    },
                    onAutocompleteDismiss: {
                        dismissAutocomplete()
                    }
                )

                if isAutocompleteOpen {
                    autocompletePanel
                        .padding(8)
                        .transition(.move(edge: .bottom).combined(with: .opacity))
                }
            }

            Divider()

            // Compact editor footer with Insert Flow Cell button & status
            HStack(spacing: 8) {
                Button {
                    triggerManualAutocomplete()
                } label: {
                    Label("Insert Flow Cell", systemImage: "quote.bubble")
                        .font(.caption.weight(.medium))
                }
                .buttonStyle(.bordered)
                .controlSize(.small)
                .disabled(state.isViewer || round == nil)
                .help("Insert a quoted flow cell (⌃Space or type '> ')")

                Spacer()

                Text("Type > to quote · ⌃Space")
                    .font(.caption2)
                    .foregroundStyle(.tertiary)
                    .lineLimit(1)
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 7)
            .background(Color(nsColor: .windowBackgroundColor).opacity(0.7))
        }
        .animation(.easeInOut(duration: 0.14), value: isAutocompleteOpen)
    }

    private var autocompletePanel: some View {
        let items = suggestions

        return VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 6) {
                Image(systemName: "text.quote")
                    .font(.caption)
                    .foregroundStyle(Color.accentColor)

                if isManualAutocomplete {
                    TextField("Filter flow cells…", text: $autocompleteQuery)
                        .textFieldStyle(.plain)
                        .font(.caption)
                        .onSubmit {
                            acceptSelectedSuggestion()
                        }
                } else {
                    Text(autocompleteQuery.isEmpty ? "Quote flow cell" : "Matching \"\(autocompleteQuery)\"")
                        .font(.caption.weight(.medium))
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }

                Spacer()

                Button {
                    dismissAutocomplete()
                } label: {
                    Image(systemName: "xmark.circle.fill")
                        .font(.caption)
                        .foregroundStyle(.tertiary)
                }
                .buttonStyle(.plain)
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 7)
            .background(Color(nsColor: .controlBackgroundColor))

            Divider()

            if items.isEmpty {
                Text("No matching flow cells")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, alignment: .center)
                    .padding(.vertical, 16)
            } else {
                ScrollViewReader { proxy in
                    ScrollView(.vertical) {
                        LazyVStack(alignment: .leading, spacing: 0) {
                            ForEach(Array(items.enumerated()), id: \.offset) { idx, item in
                                suggestionRow(item, isSelected: idx == selectedSuggestionIndex)
                                    .id(idx)
                                    .onTapGesture {
                                        insertSuggestion(item)
                                    }
                                if idx < items.count - 1 {
                                    Divider().padding(.leading, 10)
                                }
                            }
                        }
                    }
                    .frame(maxHeight: 200)
                    .onChange(of: selectedSuggestionIndex) { _, nextIdx in
                        proxy.scrollTo(nextIdx, anchor: .center)
                    }
                }
            }
        }
        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 10, style: .continuous)
                .strokeBorder(Color(nsColor: .separatorColor).opacity(0.8), lineWidth: 0.75)
        )
        .shadow(color: .black.opacity(0.16), radius: 12, y: 4)
    }

    private func suggestionRow(_ item: RFDCellSuggestion, isSelected: Bool) -> some View {
        let sideColor: Color = item.side.map { AppTheme.sideColor($0, config: state.config) } ?? .secondary
        let badgeText = item.sideLabel ?? "CX"

        return VStack(alignment: .leading, spacing: 3) {
            HStack(spacing: 6) {
                Text(badgeText)
                    .font(.system(size: 9.5, weight: .bold))
                    .foregroundStyle(sideColor)
                    .padding(.horizontal, 5)
                    .padding(.vertical, 1)
                    .background(sideColor.opacity(0.14), in: Capsule())

                Text(item.sheetTitle)
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(.primary)
                    .lineLimit(1)

                Text(item.speechShort)
                    .font(.caption2)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)

                if item.isCard {
                    Image(systemName: "doc.text.fill")
                        .font(.system(size: 9))
                        .foregroundStyle(sideColor)
                }

                Spacer()
            }

            Text(item.text)
                .font(.caption)
                .foregroundStyle(.primary)
                .lineLimit(2)
                .multilineTextAlignment(.leading)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 7)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(isSelected ? Color.accentColor.opacity(0.15) : Color.clear)
        .contentShape(Rectangle())
    }

    // MARK: - Preview Mode

    private var previewBody: some View {
        ScrollView(.vertical) {
            VStack(alignment: .leading, spacing: 14) {
                let trimmedRFD = draftText.trimmingCharacters(in: .whitespacesAndNewlines)
                if trimmedRFD.isEmpty {
                    Text("No RFD written yet. Switch to Edit to draft your reason for decision.")
                        .font(.callout)
                        .foregroundStyle(.secondary)
                        .padding(.vertical, 8)
                } else {
                    MarkdownBlocksView(markdown: draftText)
                }

                let peerNotes = sortedPeerNotes()
                if !peerNotes.isEmpty {
                    Divider()
                        .padding(.vertical, 4)

                    Text("Peer Notes")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.secondary)
                        .textCase(.uppercase)

                    ForEach(peerNotes, id: \.peerId) { entry in
                        VStack(alignment: .leading, spacing: 6) {
                            HStack(spacing: 6) {
                                Circle()
                                    .fill(Color(nsColor: AppTheme.peerColor(for: entry.peerId)))
                                    .frame(width: 8, height: 8)
                                Text(entry.authorLabel)
                                    .font(.subheadline.weight(.semibold))
                                Spacer()
                                Text("Read-Only")
                                    .font(.caption2)
                                    .foregroundStyle(.tertiary)
                            }

                            MarkdownBlocksView(markdown: entry.body)
                        }
                        .padding(10)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(
                            Color(nsColor: .windowBackgroundColor).opacity(0.75),
                            in: RoundedRectangle(cornerRadius: 8, style: .continuous)
                        )
                        .overlay(
                            RoundedRectangle(cornerRadius: 8, style: .continuous)
                                .strokeBorder(Color(nsColor: .separatorColor).opacity(0.55), lineWidth: 0.75)
                        )
                    }
                }
            }
            .padding(14)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    // MARK: - Helpers & Persistence

    private func syncFromRound() {
        draftText = state.round?.scouting.decision?.rfd ?? ""
    }

    private func setVote(_ side: Side?) {
        guard !state.isViewer, var currentRound = state.round else { return }
        var decision = currentRound.scouting.decision ?? Decision()
        decision.vote = side
        currentRound.scouting.decision = decision.isEmpty ? nil : decision
        currentRound.updatedAt = FlowIds.nowMs()
        state.round = currentRound
        scheduleDebouncedSave()
    }

    private func commitRFDText(_ newText: String) {
        guard !state.isViewer, var currentRound = state.round else { return }
        var decision = currentRound.scouting.decision ?? Decision()
        let cleaned = newText.isEmpty ? nil : newText
        if decision.rfd == cleaned { return }
        decision.rfd = cleaned
        currentRound.scouting.decision = decision.isEmpty ? nil : decision
        currentRound.updatedAt = FlowIds.nowMs()
        state.round = currentRound
        scheduleDebouncedSave()
    }

    private func scheduleDebouncedSave() {
        guard state.currentFileURL != nil else { return }
        saveTask?.cancel()
        saveTask = Task {
            try? await Task.sleep(nanoseconds: 500_000_000)
            guard !Task.isCancelled else { return }
            state.saveImmediately(forceOverwrite: false)
        }
    }

    private func handleBlockquoteContext(_ context: RFDBlockquoteContext?) {
        if let context {
            isManualAutocomplete = false
            autocompleteQuery = context.query
            autocompletePrefix = context.prefix
            autocompleteTargetLineRange = context.lineRange
            isAutocompleteOpen = true
            selectedSuggestionIndex = 0
        } else if !isManualAutocomplete {
            isAutocompleteOpen = false
            autocompleteTargetLineRange = nil
        }
    }

    private func triggerManualAutocomplete() {
        guard !state.isViewer, round != nil else { return }
        if mode != .edit {
            mode = .edit
        }
        isManualAutocomplete = true
        autocompleteQuery = ""
        autocompletePrefix = "> "
        autocompleteTargetLineRange = nil
        selectedSuggestionIndex = 0
        isAutocompleteOpen = true
    }

    private func moveSuggestionSelection(delta: Int) {
        let count = suggestions.count
        guard count > 0 else { return }
        selectedSuggestionIndex = (selectedSuggestionIndex + delta + count) % count
    }

    private func acceptSelectedSuggestion() {
        let items = suggestions
        guard !items.isEmpty else {
            dismissAutocomplete()
            return
        }
        let clamped = max(0, min(items.count - 1, selectedSuggestionIndex))
        insertSuggestion(items[clamped])
    }

    private func insertSuggestion(_ suggestion: RFDCellSuggestion) {
        let formatted = SearchEngine.formatBlockquoteInsertion(
            cellText: suggestion.text,
            prefix: autocompletePrefix
        )
        pendingInsertion = RFDInsertionRequest(
            id: UUID(),
            replacementText: formatted,
            replaceRange: autocompleteTargetLineRange
        )
        dismissAutocomplete()
    }

    private func dismissAutocomplete() {
        isAutocompleteOpen = false
        isManualAutocomplete = false
        autocompleteTargetLineRange = nil
        selectedSuggestionIndex = 0
    }

    private struct PeerNoteDisplay {
        let peerId: String
        let authorLabel: String
        let body: String
    }

    private func sortedPeerNotes() -> [PeerNoteDisplay] {
        guard let notes = round?.scouting.decision?.peerNotes else { return [] }
        return notes.keys.sorted().compactMap { peerId in
            guard let body = notes[peerId],
                  !body.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            else { return nil }
            let contactName = state.config.contacts[peerId]?.name.trimmingCharacters(in: .whitespacesAndNewlines)
            let knownName = state.activeCollabSession?.knownPeers[peerId]?.displayName.trimmingCharacters(in: .whitespacesAndNewlines)
            let label: String
            if let contactName, !contactName.isEmpty {
                label = contactName
            } else if let knownName, !knownName.isEmpty {
                label = knownName
            } else {
                label = peerId
            }
            return PeerNoteDisplay(peerId: peerId, authorLabel: label, body: body)
        }
    }
}

// MARK: - Supporting Autocomplete & Insertion Models

private struct RFDBlockquoteContext: Equatable {
    let prefix: String
    let query: String
    let lineRange: NSRange
}

private struct RFDInsertionRequest: Equatable {
    let id: UUID
    let replacementText: String
    let replaceRange: NSRange?
}

// MARK: - Native AppKit NSTextView Wrapper (Vim Mode + Caret Blockquote Detection)

private struct RFDTextEditorRepresentable: NSViewRepresentable {
    @Binding var text: String
    var isEditable: Bool
    var vimEnabled: Bool
    @Binding var vimMode: RFDEditorView.VimMode
    var isAutocompleteOpen: Bool
    @Binding var pendingInsertion: RFDInsertionRequest?

    var onTextEdited: (String) -> Void
    var onBlockquoteContextChange: (RFDBlockquoteContext?) -> Void
    var onManualAutocompleteTrigger: () -> Void
    var onAutocompleteMove: (Int) -> Void
    var onAutocompleteAccept: () -> Void
    var onAutocompleteDismiss: () -> Void

    func makeCoordinator() -> Coordinator {
        Coordinator(parent: self)
    }

    func makeNSView(context: Context) -> NSScrollView {
        let scrollView = NSScrollView()
        scrollView.hasVerticalScroller = true
        scrollView.hasHorizontalScroller = false
        scrollView.autohidesScrollers = true
        scrollView.borderType = .noBorder
        scrollView.drawsBackground = false

        let textView = RFDNSTextView()
        textView.delegate = context.coordinator
        textView.coordinator = context.coordinator
        textView.isRichText = false
        textView.importsGraphics = false
        textView.allowsUndo = true
        textView.isAutomaticQuoteSubstitutionEnabled = false
        textView.isAutomaticDashSubstitutionEnabled = false
        textView.isAutomaticSpellingCorrectionEnabled = false
        textView.usesFindBar = true
        textView.drawsBackground = false
        textView.textContainerInset = NSSize(width: 10, height: 12)
        textView.font = NSFont.monospacedSystemFont(ofSize: 12.5, weight: .regular)
        textView.textColor = .labelColor
        textView.insertionPointColor = .controlAccentColor
        textView.isVerticallyResizable = true
        textView.isHorizontallyResizable = false
        textView.autoresizingMask = [.width]
        textView.textContainer?.widthTracksTextView = true
        textView.textContainer?.containerSize = NSSize(width: 0, height: CGFloat.greatestFiniteMagnitude)
        textView.string = text
        textView.isEditable = isEditable

        scrollView.documentView = textView
        context.coordinator.textView = textView
        return scrollView
    }

    func updateNSView(_ scrollView: NSScrollView, context: Context) {
        context.coordinator.parent = self
        guard let textView = scrollView.documentView as? RFDNSTextView else { return }

        textView.isEditable = isEditable
        textView.isVimEnabled = vimEnabled
        textView.currentVimMode = vimMode
        textView.isAutocompleteOpen = isAutocompleteOpen

        if textView.string != text && !context.coordinator.isUpdatingFromTextView {
            let savedSelection = textView.selectedRange()
            textView.string = text
            let clampedLoc = min(savedSelection.location, (text as NSString).length)
            textView.setSelectedRange(NSRange(location: clampedLoc, length: 0))
        }

        if let request = pendingInsertion, request.id != context.coordinator.lastAppliedInsertionId {
            context.coordinator.lastAppliedInsertionId = request.id
            context.coordinator.applyInsertion(request, in: textView)
            Task { @MainActor in
                self.pendingInsertion = nil
            }
        }
    }

    @MainActor
    final class Coordinator: NSObject, NSTextViewDelegate {
        var parent: RFDTextEditorRepresentable
        weak var textView: RFDNSTextView?
        var isUpdatingFromTextView = false
        var lastAppliedInsertionId: UUID?

        init(parent: RFDTextEditorRepresentable) {
            self.parent = parent
        }

        func textDidChange(_ notification: Notification) {
            guard let tv = notification.object as? NSTextView else { return }
            let updated = tv.string
            isUpdatingFromTextView = true
            parent.text = updated
            parent.onTextEdited(updated)
            isUpdatingFromTextView = false
            evaluateBlockquoteContext(in: tv)
        }

        func textViewDidChangeSelection(_ notification: Notification) {
            guard let tv = notification.object as? NSTextView else { return }
            evaluateBlockquoteContext(in: tv)
        }

        func applyInsertion(_ request: RFDInsertionRequest, in textView: NSTextView) {
            let nsText = textView.string as NSString
            let targetRange: NSRange
            if let explicit = request.replaceRange,
               explicit.location >= 0,
               explicit.location + explicit.length <= nsText.length {
                targetRange = explicit
            } else {
                targetRange = textView.selectedRange()
            }

            if textView.shouldChangeText(in: targetRange, replacementString: request.replacementText) {
                textView.replaceCharacters(in: targetRange, with: request.replacementText)
                textView.didChangeText()
                let endLoc = targetRange.location + (request.replacementText as NSString).length
                textView.setSelectedRange(NSRange(location: endLoc, length: 0))
                textView.scrollRangeToVisible(NSRange(location: endLoc, length: 0))
            }
        }

        func evaluateBlockquoteContext(in textView: NSTextView) {
            let nsString = textView.string as NSString
            let sel = textView.selectedRange()
            guard sel.length == 0, sel.location <= nsString.length else {
                parent.onBlockquoteContextChange(nil)
                return
            }

            let rawLineRange = nsString.lineRange(for: NSRange(location: sel.location, length: 0))
            var contentRange = rawLineRange
            if contentRange.length > 0 {
                let lastChar = nsString.character(at: contentRange.location + contentRange.length - 1)
                if lastChar == 0x0A || lastChar == 0x0D {
                    contentRange.length -= 1
                }
            }

            let lineText = nsString.substring(with: contentRange)
            let leadingSpaces = String(lineText.prefix { $0 == " " || $0 == "\t" })
            let afterSpaces = String(lineText.dropFirst(leadingSpaces.count))

            if afterSpaces.hasPrefix("> ") {
                let query = String(afterSpaces.dropFirst(2))
                let prefix = leadingSpaces + "> "
                parent.onBlockquoteContextChange(
                    RFDBlockquoteContext(prefix: prefix, query: query, lineRange: contentRange)
                )
            } else {
                parent.onBlockquoteContextChange(nil)
            }
        }
    }
}

private final class RFDNSTextView: NSTextView {
    weak var coordinator: RFDTextEditorRepresentable.Coordinator?
    var isVimEnabled: Bool = false
    var currentVimMode: RFDEditorView.VimMode = .insert
    var isAutocompleteOpen: Bool = false
    private var pendingDeleteOperator: Bool = false

    override func keyDown(with event: NSEvent) {
        let flags = event.modifierFlags.intersection(.deviceIndependentFlagsMask)

        // Ctrl+Space triggers manual flow-cell autocomplete
        if flags.contains(.control), event.keyCode == 49 {
            coordinator?.parent.onManualAutocompleteTrigger()
            return
        }

        // Autocomplete keyboard navigation
        if isAutocompleteOpen {
            switch event.keyCode {
            case 126: // Up arrow
                coordinator?.parent.onAutocompleteMove(-1)
                return
            case 125: // Down arrow
                coordinator?.parent.onAutocompleteMove(1)
                return
            case 36, 76: // Return / Enter
                coordinator?.parent.onAutocompleteAccept()
                return
            case 53: // Escape
                coordinator?.parent.onAutocompleteDismiss()
                return
            default:
                break
            }
        }

        // Lightweight Vim keybindings when enabled (§6)
        if isVimEnabled && isEditable {
            // Escape returns to NORMAL mode
            if event.keyCode == 53 {
                pendingDeleteOperator = false
                if currentVimMode != .normal {
                    currentVimMode = .normal
                    coordinator?.parent.vimMode = .normal
                }
                return
            }

            if currentVimMode == .normal {
                // Allow standard macOS Cmd shortcuts (copy, undo, etc.)
                if flags.contains(.command) {
                    super.keyDown(with: event)
                    return
                }
                if handleVimNormalKey(event) {
                    return
                }
                return
            }
        }

        super.keyDown(with: event)
    }

    private func handleVimNormalKey(_ event: NSEvent) -> Bool {
        guard let chars = event.charactersIgnoringModifiers, !chars.isEmpty else { return false }

        if pendingDeleteOperator {
            pendingDeleteOperator = false
            if chars == "d" {
                deleteCurrentLine()
                return true
            }
        }

        switch chars {
        case "i":
            currentVimMode = .insert
            coordinator?.parent.vimMode = .insert
            return true
        case "a":
            let len = (string as NSString).length
            let loc = selectedRange().location
            if loc < len {
                let ch = (string as NSString).character(at: loc)
                if ch != 0x0A {
                    setSelectedRange(NSRange(location: loc + 1, length: 0))
                }
            }
            currentVimMode = .insert
            coordinator?.parent.vimMode = .insert
            return true
        case "o":
            let nsString = string as NSString
            let loc = min(selectedRange().location, nsString.length)
            var lineRange = nsString.lineRange(for: NSRange(location: loc, length: 0))
            if lineRange.length > 0,
               nsString.character(at: lineRange.location + lineRange.length - 1) == 0x0A {
                lineRange.length -= 1
            }
            let insertAt = lineRange.location + lineRange.length
            let insertRange = NSRange(location: insertAt, length: 0)
            if shouldChangeText(in: insertRange, replacementString: "\n") {
                replaceCharacters(in: insertRange, with: "\n")
                didChangeText()
                setSelectedRange(NSRange(location: insertAt + 1, length: 0))
            }
            currentVimMode = .insert
            coordinator?.parent.vimMode = .insert
            return true
        case "h":
            moveLeft(nil)
            return true
        case "l":
            moveRight(nil)
            return true
        case "j":
            moveDown(nil)
            return true
        case "k":
            moveUp(nil)
            return true
        case "d":
            pendingDeleteOperator = true
            return true
        default:
            return true
        }
    }

    private func deleteCurrentLine() {
        let nsString = string as NSString
        guard nsString.length > 0 else { return }
        let loc = min(selectedRange().location, max(0, nsString.length - 1))
        var lineRange = nsString.lineRange(for: NSRange(location: loc, length: 0))
        // If deleting the last line and it has no trailing newline, also remove the preceding newline.
        if lineRange.location > 0 && lineRange.location + lineRange.length == nsString.length {
            let prevChar = nsString.character(at: lineRange.location - 1)
            if prevChar == 0x0A {
                lineRange = NSRange(location: lineRange.location - 1, length: lineRange.length + 1)
            }
        }
        if shouldChangeText(in: lineRange, replacementString: "") {
            replaceCharacters(in: lineRange, with: "")
            didChangeText()
            let nextLoc = min(lineRange.location, (string as NSString).length)
            setSelectedRange(NSRange(location: nextLoc, length: 0))
        }
    }
}

// MARK: - Native Markdown Preview Renderer

private struct MarkdownBlocksView: View {
    let markdown: String

    private enum Block: Identifiable {
        case heading(id: Int, level: Int, text: String)
        case blockquote(id: Int, lines: [String])
        case bullet(id: Int, text: String)
        case divider(id: Int)
        case paragraph(id: Int, text: String)

        var id: Int {
            switch self {
            case .heading(let id, _, _),
                 .blockquote(let id, _),
                 .bullet(let id, _),
                 .divider(let id),
                 .paragraph(let id, _):
                return id
            }
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            ForEach(parseBlocks(markdown)) { block in
                switch block {
                case .heading(_, let level, let text):
                    inlineMarkdownText(text)
                        .font(headingFont(level))
                        .foregroundStyle(.primary)
                        .padding(.top, level == 1 ? 4 : 2)

                case .blockquote(_, let lines):
                    HStack(alignment: .top, spacing: 0) {
                        RoundedRectangle(cornerRadius: 1.5)
                            .fill(Color.accentColor)
                            .frame(width: 3)

                        VStack(alignment: .leading, spacing: 3) {
                            ForEach(Array(lines.enumerated()), id: \.offset) { _, line in
                                inlineMarkdownText(line)
                                    .font(.callout)
                                    .foregroundStyle(.primary.opacity(0.9))
                            }
                        }
                        .padding(.horizontal, 10)
                        .padding(.vertical, 6)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(Color.accentColor.opacity(0.07), in: RoundedRectangle(cornerRadius: 6, style: .continuous))

                case .bullet(_, let text):
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        Text("•")
                            .font(.callout.weight(.bold))
                            .foregroundStyle(.secondary)
                        inlineMarkdownText(text)
                            .font(.callout)
                    }
                    .padding(.leading, 4)

                case .divider:
                    Divider()
                        .padding(.vertical, 2)

                case .paragraph(_, let text):
                    inlineMarkdownText(text)
                        .font(.callout)
                        .foregroundStyle(.primary)
                }
            }
        }
    }

    private func headingFont(_ level: Int) -> Font {
        switch level {
        case 1: return .title3.bold()
        case 2: return .headline.bold()
        default: return .subheadline.bold()
        }
    }

    private func inlineMarkdownText(_ raw: String) -> Text {
        let options = AttributedString.MarkdownParsingOptions(
            interpretedSyntax: .inlineOnlyPreservingWhitespace
        )
        if let attributed = try? AttributedString(markdown: raw, options: options) {
            return Text(attributed)
        }
        return Text(raw)
    }

    private func parseBlocks(_ source: String) -> [Block] {
        let normalized = source
            .replacingOccurrences(of: "\r\n", with: "\n")
            .replacingOccurrences(of: "\r", with: "\n")
        let lines = normalized.components(separatedBy: "\n")

        var blocks: [Block] = []
        var nextId = 0
        var i = 0

        while i < lines.count {
            let raw = lines[i]
            let trimmed = raw.trimmingCharacters(in: .whitespaces)

            if trimmed.isEmpty {
                i += 1
                continue
            }

            if trimmed == "---" || trimmed == "***" || trimmed == "___" {
                blocks.append(.divider(id: nextId))
                nextId += 1
                i += 1
                continue
            }

            if trimmed.hasPrefix("### ") {
                blocks.append(.heading(id: nextId, level: 3, text: String(trimmed.dropFirst(4))))
                nextId += 1
                i += 1
                continue
            }
            if trimmed.hasPrefix("## ") {
                blocks.append(.heading(id: nextId, level: 2, text: String(trimmed.dropFirst(3))))
                nextId += 1
                i += 1
                continue
            }
            if trimmed.hasPrefix("# ") {
                blocks.append(.heading(id: nextId, level: 1, text: String(trimmed.dropFirst(2))))
                nextId += 1
                i += 1
                continue
            }

            if trimmed.hasPrefix(">") {
                var quoteLines: [String] = []
                while i < lines.count {
                    let qt = lines[i].trimmingCharacters(in: .whitespaces)
                    guard qt.hasPrefix(">") else { break }
                    let stripped = qt.hasPrefix("> ") ? String(qt.dropFirst(2)) : String(qt.dropFirst(1))
                    quoteLines.append(stripped)
                    i += 1
                }
                blocks.append(.blockquote(id: nextId, lines: quoteLines))
                nextId += 1
                continue
            }

            if trimmed.hasPrefix("- ") || trimmed.hasPrefix("* ") {
                blocks.append(.bullet(id: nextId, text: String(trimmed.dropFirst(2))))
                nextId += 1
                i += 1
                continue
            }

            var paragraphLines: [String] = []
            while i < lines.count {
                let pt = lines[i].trimmingCharacters(in: .whitespaces)
                if pt.isEmpty || pt.hasPrefix("# ") || pt.hasPrefix("## ") || pt.hasPrefix("### ") ||
                    pt.hasPrefix(">") || pt.hasPrefix("- ") || pt.hasPrefix("* ") ||
                    pt == "---" || pt == "***" || pt == "___" {
                    break
                }
                paragraphLines.append(lines[i])
                i += 1
            }
            if !paragraphLines.isEmpty {
                blocks.append(.paragraph(id: nextId, text: paragraphLines.joined(separator: "\n")))
                nextId += 1
            }
        }

        return blocks
    }
}
#endif
