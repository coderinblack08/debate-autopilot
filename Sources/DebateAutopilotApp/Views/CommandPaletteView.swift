#if os(macOS)
import FlowCore
import SwiftUI

/// Native macOS Spotlight-style floating Command Palette & Cell Search overlay (§4).
public struct CommandPaletteView: View {
    @ObservedObject private var state: AppState
    @State private var query: String
    @State private var selectedIndex: Int = 0
    @FocusState private var isSearchFocused: Bool

    public init(state: AppState, initialPrefix: String = "") {
        self.state = state
        _query = State(initialValue: initialPrefix)
    }

    private var isCommandMode: Bool {
        query.trimmingCharacters(in: .whitespaces).hasPrefix(">")
    }

    private var trimmedQuery: String {
        query.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private var paletteItems: [PaletteItem] {
        guard isCommandMode else { return [] }
        return SearchEngine.searchPalette(
            query: query,
            round: state.round,
            cardmirrorEnabled: state.config.cardmirrorEnabled,
            collabEnabled: state.config.collabEnabled,
            isViewer: state.isViewer,
            effectiveKeymap: state.effectiveKeymap
        )
    }

    private var cellHits: [CellSearchHit] {
        guard !isCommandMode, let round = state.round, !trimmedQuery.isEmpty else { return [] }
        let cxIds = Set(round.sheets.filter(\.isCrossEx).map(\.id))
        let hits = SearchEngine.searchCells(round: round, query: trimmedQuery)
        return cxIds.isEmpty ? hits : hits.filter { !cxIds.contains($0.sheetId) }
    }

    private var quickSheets: [FlowSheet] {
        guard !isCommandMode, trimmedQuery.isEmpty, let round = state.round else { return [] }
        return round.flowSheets
    }

    private var resultCount: Int {
        if isCommandMode { return paletteItems.count }
        if trimmedQuery.isEmpty { return quickSheets.count }
        return cellHits.count
    }

    public var body: some View {
        ZStack {
            Color.black.opacity(0.24)
                .ignoresSafeArea()
                .onTapGesture {
                    dismiss()
                }

            VStack(spacing: 0) {
                searchHeader
                Divider()
                resultsBody
                Divider()
                footerBar
            }
            .frame(width: 640)
            .frame(maxHeight: 460)
            .background(.thickMaterial, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 20, style: .continuous)
                    .strokeBorder(
                        LinearGradient(
                            colors: [Color.white.opacity(0.32), Color(nsColor: .separatorColor).opacity(0.35)],
                            startPoint: .top,
                            endPoint: .bottom
                        ),
                        lineWidth: 0.75
                    )
                    .allowsHitTesting(false)
            )
            .shadow(color: Color.black.opacity(0.24), radius: 28, x: 0, y: 14)
            .padding(.top, 56)
            .frame(maxHeight: .infinity, alignment: .top)
        }
        .onAppear {
            selectedIndex = 0
            isSearchFocused = true
        }
        .onChange(of: query) { _, _ in
            selectedIndex = 0
        }
        .onKeyPress(.upArrow) {
            moveSelection(delta: -1)
            return .handled
        }
        .onKeyPress(.downArrow) {
            moveSelection(delta: 1)
            return .handled
        }
        .onKeyPress(.escape) {
            dismiss()
            return .handled
        }
        .onExitCommand {
            dismiss()
        }
    }

    // MARK: - Search Header

    private var searchHeader: some View {
        HStack(spacing: 10) {
            Image(systemName: isCommandMode ? "chevron.right" : "magnifyingglass")
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(isCommandMode ? Color.accentColor : Color.secondary)
                .frame(width: 22)

            TextField(
                isCommandMode ? "Type a command or speech name…" : "Search cells across all sheets, or type > for commands…",
                text: $query
            )
            .textFieldStyle(.plain)
            .font(.system(size: 16, weight: .regular))
            .focused($isSearchFocused)
            .onSubmit {
                executeSelected()
            }

            if !query.isEmpty {
                Button {
                    query = isCommandMode ? ">" : ""
                } label: {
                    Image(systemName: "xmark.circle.fill")
                        .foregroundStyle(.secondary)
                }
                .buttonStyle(.plain)
                .help("Clear search")
            }

            Text(isCommandMode ? "Commands" : (trimmedQuery.isEmpty ? "Sheets" : "\(cellHits.count) hits"))
                .font(.system(size: 11, weight: .medium))
                .foregroundStyle(.secondary)
                .padding(.horizontal, 8)
                .padding(.vertical, 3)
                .background(Color.primary.opacity(0.06), in: Capsule())
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 13)
    }

    // MARK: - Results List

    private var resultsBody: some View {
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(spacing: 2) {
                    if isCommandMode {
                        if paletteItems.isEmpty {
                            emptyState(
                                icon: "terminal",
                                title: "No matching commands",
                                subtitle: "Try another keyword like bold, extend, split, or a speech name."
                            )
                        } else {
                            ForEach(Array(paletteItems.enumerated()), id: \.offset) { index, item in
                                commandRow(item: item, isSelected: index == selectedIndex)
                                    .id(index)
                                    .onTapGesture {
                                        selectedIndex = index
                                        executePaletteItem(item)
                                    }
                            }
                        }
                    } else if trimmedQuery.isEmpty {
                        if quickSheets.isEmpty {
                            emptyState(
                                icon: "doc.text",
                                title: "No open round",
                                subtitle: "Type > to run application commands."
                            )
                        } else {
                            ForEach(Array(quickSheets.enumerated()), id: \.offset) { index, sheet in
                                quickSheetRow(sheet: sheet, isSelected: index == selectedIndex)
                                    .id(index)
                                    .onTapGesture {
                                        selectedIndex = index
                                        selectQuickSheet(sheet)
                                    }
                            }
                        }
                    } else {
                        if cellHits.isEmpty {
                            emptyState(
                                icon: "magnifyingglass",
                                title: "No matching cells",
                                subtitle: "Try multi-word search (e.g. \"2ac warming\") or prefix with > for commands."
                            )
                        } else {
                            ForEach(Array(cellHits.enumerated()), id: \.offset) { index, hit in
                                cellHitRow(hit: hit, isSelected: index == selectedIndex)
                                    .id(index)
                                    .onTapGesture {
                                        selectedIndex = index
                                        selectCellHit(hit)
                                    }
                            }
                        }
                    }
                }
                .padding(8)
            }
            .onChange(of: selectedIndex) { _, newValue in
                withAnimation(.easeOut(duration: 0.08)) {
                    proxy.scrollTo(newValue, anchor: .center)
                }
            }
        }
    }

    // MARK: - Rows

    private func commandRow(item: PaletteItem, isSelected: Bool) -> some View {
        HStack(spacing: 10) {
            Image(systemName: iconName(for: item))
                .font(.system(size: 13, weight: .medium))
                .foregroundStyle(isSelected ? Color.white : iconColor(for: item))
                .frame(width: 22, height: 22)
                .background(
                    (isSelected ? Color.white.opacity(0.18) : iconColor(for: item).opacity(0.12)),
                    in: RoundedRectangle(cornerRadius: 6, style: .continuous)
                )

            VStack(alignment: .leading, spacing: 1) {
                Text(item.label)
                    .font(.system(size: 13.5, weight: .medium))
                    .foregroundStyle(isSelected ? Color.white : Color.primary)
                    .lineLimit(1)

                if let subtitle = subtitle(for: item) {
                    Text(subtitle)
                        .font(.system(size: 11))
                        .foregroundStyle(isSelected ? Color.white.opacity(0.78) : Color.secondary)
                        .lineLimit(1)
                }
            }

            Spacer(minLength: 8)

            if let badge = item.shortcutDisplay, !badge.isEmpty {
                Text(badge)
                    .font(.system(size: 11.5, weight: .medium, design: .rounded))
                    .foregroundStyle(isSelected ? Color.white : Color.secondary)
                    .padding(.horizontal, 7)
                    .padding(.vertical, 2.5)
                    .background(
                        isSelected ? Color.white.opacity(0.2) : Color.primary.opacity(0.07),
                        in: RoundedRectangle(cornerRadius: 5, style: .continuous)
                    )
            }
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 7)
        .background(
            RoundedRectangle(cornerRadius: 8, style: .continuous)
                .fill(isSelected ? Color.accentColor : Color.clear)
        )
        .contentShape(Rectangle())
    }

    private func cellHitRow(hit: CellSearchHit, isSelected: Bool) -> some View {
        HStack(alignment: .top, spacing: 10) {
            speechPill(
                label: hit.speechShort,
                side: hit.side,
                isSelected: isSelected
            )

            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 6) {
                    Text(hit.sheetTitle)
                        .font(.system(size: 11.5, weight: .semibold))
                        .foregroundStyle(isSelected ? Color.white.opacity(0.9) : Color.secondary)
                        .lineLimit(1)

                    if hit.isCard {
                        Label("Card", systemImage: "doc.plaintext")
                            .font(.system(size: 10, weight: .semibold))
                            .foregroundStyle(isSelected ? Color.white : Color.accentColor)
                            .padding(.horizontal, 5)
                            .padding(.vertical, 1.5)
                            .background(
                                isSelected ? Color.white.opacity(0.18) : Color.accentColor.opacity(0.12),
                                in: Capsule()
                            )
                    }

                    Spacer(minLength: 4)

                    Text("Row \(hit.row + 1)")
                        .font(.system(size: 10.5, design: .monospaced))
                        .foregroundStyle(isSelected ? Color.white.opacity(0.75) : Color.secondary.opacity(0.8))
                }

                Text(highlightedSnippet(text: hit.text, query: trimmedQuery, isSelected: isSelected))
                    .font(.system(size: 13))
                    .lineLimit(2)
                    .multilineTextAlignment(.leading)
            }
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 7)
        .background(
            RoundedRectangle(cornerRadius: 8, style: .continuous)
                .fill(isSelected ? Color.accentColor : Color.clear)
        )
        .contentShape(Rectangle())
    }

    private func quickSheetRow(sheet: FlowSheet, isSelected: Bool) -> some View {
        let sideLabel = state.round?.eventDef.label(for: sheet.group).label ?? sheet.group.rawValue.uppercased()
        let nonEmptyCells = sheet.data.reduce(0) { acc, row in
            acc + row.compactMap { $0 }.filter { !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }.count
        }

        return HStack(spacing: 10) {
            speechPill(
                label: sideLabel,
                side: sheet.group,
                isSelected: isSelected
            )

            Text(sheet.title)
                .font(.system(size: 13.5, weight: .medium))
                .foregroundStyle(isSelected ? Color.white : Color.primary)
                .lineLimit(1)

            Spacer()

            Text("\(nonEmptyCells) cell\(nonEmptyCells == 1 ? "" : "s")")
                .font(.system(size: 11.5))
                .foregroundStyle(isSelected ? Color.white.opacity(0.8) : Color.secondary)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 7)
        .background(
            RoundedRectangle(cornerRadius: 8, style: .continuous)
                .fill(isSelected ? Color.accentColor : Color.clear)
        )
        .contentShape(Rectangle())
    }

    private func speechPill(label: String, side: Side?, isSelected: Bool) -> some View {
        let pillColor: Color = {
            if isSelected { return .white }
            if let side { return AppTheme.sideColor(side, config: state.config) }
            return .secondary
        }()
        return Text(label.isEmpty ? "Flow" : label)
            .font(.system(size: 10.5, weight: .semibold, design: .rounded))
            .foregroundStyle(pillColor)
            .padding(.horizontal, 7)
            .padding(.vertical, 3)
            .background(
                isSelected ? Color.white.opacity(0.2) : pillColor.opacity(0.14),
                in: RoundedRectangle(cornerRadius: 6, style: .continuous)
            )
            .frame(minWidth: 46, alignment: .center)
    }

    private func emptyState(icon: String, title: String, subtitle: String) -> some View {
        VStack(spacing: 6) {
            Image(systemName: icon)
                .font(.system(size: 22))
                .foregroundStyle(.secondary)
            Text(title)
                .font(.system(size: 13.5, weight: .semibold))
                .foregroundStyle(.primary)
            Text(subtitle)
                .font(.system(size: 12))
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 36)
        .padding(.horizontal, 24)
    }

    // MARK: - Footer

    private var footerBar: some View {
        HStack(spacing: 14) {
            footerHint("↑↓", label: "Navigate")
            footerHint("↩", label: isCommandMode ? "Run" : "Jump")
            footerHint("⎋", label: "Close")
            Spacer()
            Button(isCommandMode ? "Switch to Cell Search" : "Commands (>)") {
                if isCommandMode {
                    query = ""
                } else {
                    query = ">"
                }
            }
            .buttonStyle(.plain)
            .font(.system(size: 11, weight: .medium))
            .foregroundStyle(Color.accentColor)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 8)
        .background(Color.primary.opacity(0.03))
    }

    private func footerHint(_ key: String, label: String) -> some View {
        HStack(spacing: 4) {
            Text(key)
                .font(.system(size: 10.5, weight: .semibold, design: .rounded))
                .foregroundStyle(.secondary)
                .padding(.horizontal, 5)
                .padding(.vertical, 1.5)
                .background(Color.primary.opacity(0.07), in: RoundedRectangle(cornerRadius: 4, style: .continuous))
            Text(label)
                .font(.system(size: 11))
                .foregroundStyle(.secondary)
        }
    }

    // MARK: - Navigation & Execution

    private func moveSelection(delta: Int) {
        let count = resultCount
        guard count > 0 else { return }
        selectedIndex = (selectedIndex + delta + count) % count
    }

    private func executeSelected() {
        if isCommandMode {
            let items = paletteItems
            guard selectedIndex >= 0, selectedIndex < items.count else { return }
            executePaletteItem(items[selectedIndex])
        } else if trimmedQuery.isEmpty {
            let sheets = quickSheets
            guard selectedIndex >= 0, selectedIndex < sheets.count else { return }
            selectQuickSheet(sheets[selectedIndex])
        } else {
            let hits = cellHits
            guard selectedIndex >= 0, selectedIndex < hits.count else { return }
            selectCellHit(hits[selectedIndex])
        }
    }

    private func executePaletteItem(_ item: PaletteItem) {
        dismiss()
        switch item.kind {
        case .command(let commandId):
            state.execute(command: commandId)
        case .speechJump(let speech):
            state.jumpToSpeech(speech)
        }
    }

    private func selectCellHit(_ hit: CellSearchHit) {
        dismiss()
        state.jumpToCell(sheetId: hit.sheetId, row: hit.row, dataCol: hit.col)
    }

    private func selectQuickSheet(_ sheet: FlowSheet) {
        dismiss()
        state.isDecisionView = false
        state.selectSheet(sheet.id)
    }

    private func dismiss() {
        state.activeModal = nil
    }

    // MARK: - Formatting Helpers

    private func highlightedSnippet(text: String, query: String, isSelected: Bool) -> AttributedString {
        let singleLine = text.replacingOccurrences(of: "\n", with: " · ")
        var attributed = AttributedString(singleLine)
        attributed.foregroundColor = isSelected ? .white : .primary

        let tokens = query
            .lowercased()
            .split { $0.isWhitespace || $0.isNewline }
            .map(String.init)
            .filter { !$0.isEmpty }

        let lower = singleLine.lowercased()
        for token in tokens {
            var searchStart = lower.startIndex
            while searchStart < lower.endIndex,
                  let foundRange = lower.range(of: token, range: searchStart..<lower.endIndex) {
                if let attrLower = AttributedString.Index(foundRange.lowerBound, within: attributed),
                   let attrUpper = AttributedString.Index(foundRange.upperBound, within: attributed) {
                    attributed[attrLower..<attrUpper].font = .system(size: 13, weight: .bold)
                    if isSelected {
                        attributed[attrLower..<attrUpper].underlineStyle = .single
                    } else {
                        attributed[attrLower..<attrUpper].foregroundColor = .accentColor
                        attributed[attrLower..<attrUpper].backgroundColor = Color.accentColor.opacity(0.14)
                    }
                }
                searchStart = foundRange.upperBound
            }
        }
        return attributed
    }

    private func iconName(for item: PaletteItem) -> String {
        switch item.kind {
        case .speechJump:
            return "arrow.right.to.line"
        case .command(let cmd):
            let ns = cmd.namespaceAndAction.namespace
            switch ns {
            case "window": return "macwindow"
            case "flow": return "doc.text"
            case "edit": return "arrow.uturn.backward"
            case "format": return "textformat"
            case "row": return "tablecells"
            case "cell": return "square.grid.2x2"
            case "sheet": return "rectangle.stack"
            case "round": return "arrow.left.arrow.right"
            case "split": return "rectangle.split.2x1"
            case "theme": return "circle.lefthalf.filled"
            case "collab": return "person.2.wave.2"
            case "rfd": return "doc.richtext"
            case "view": return "eye"
            case "settings": return "gearshape"
            case "info": return "info.circle"
            case "help": return "questionmark.circle"
            case "sidebar": return "sidebar.left"
            case "palette": return "command"
            default: return "command"
            }
        }
    }

    private func iconColor(for item: PaletteItem) -> Color {
        switch item.kind {
        case .speechJump(let speech):
            return AppTheme.sideColor(speech.side, config: state.config)
        case .command(let cmd):
            switch cmd.namespaceAndAction.namespace {
            case "format": return .orange
            case "collab": return .green
            case "cell": return .purple
            case "sheet": return .blue
            case "theme": return .indigo
            default: return .accentColor
            }
        }
    }

    private func subtitle(for item: PaletteItem) -> String? {
        switch item.kind {
        case .speechJump(let speech):
            let side = state.round?.eventDef.label(for: speech.side).label ?? speech.side.rawValue.uppercased()
            return "Jump to \(speech.name) (\(side))"
        case .command(let cmd):
            let ns = cmd.namespaceAndAction.namespace
            switch ns {
            case "format": return "Format"
            case "flow": return "File & Flow"
            case "cell": return "Cell Action"
            case "row": return "Row Action"
            case "sheet": return "Sheet Navigation"
            case "split": return "Split View"
            case "collab": return "Collaboration"
            case "theme": return "Appearance"
            case "view", "rfd", "sidebar": return "Workspace View"
            default: return nil
            }
        }
    }
}
#endif
