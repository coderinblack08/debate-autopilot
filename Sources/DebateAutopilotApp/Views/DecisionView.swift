#if os(macOS)
import AppKit
import FlowCore
import SwiftUI

/// Read-only post-round Decision Comparison workspace (§6) powered by `DecisionBuilder.build(...)`,
/// pairing compacted CX + trailing speech cards with the live `RFDEditorView` side-by-side.
public struct DecisionView: View {
    @ObservedObject public var state: AppState
    @State private var hoveredCellKey: String?

    public init(state: AppState) {
        self.state = state
    }

    public var body: some View {
        if let round = state.round {
            let model = DecisionBuilder.build(
                round: round,
                decisionSpeeches: state.config.decisionSpeeches,
                visibilityOverrides: state.decisionVisibilityOverrides
            )

            VStack(spacing: 0) {
                topBar(model: model, round: round)
                Divider()

                HSplitView {
                    comparisonColumn(model: model, round: round)
                        .frame(minWidth: 420, idealWidth: 760, maxWidth: .infinity, maxHeight: .infinity)

                    RFDEditorView(state: state)
                        .frame(minWidth: 280, idealWidth: 340, maxWidth: 520, maxHeight: .infinity)
                }
            }
            .background(Color(nsColor: .windowBackgroundColor))
        } else {
            ContentUnavailableView(
                "No Active Round",
                systemImage: "doc.text.magnifyingglass",
                description: Text("Open or create a round to inspect Decision View.")
            )
        }
    }

    // MARK: - Top Bar

    private func topBar(model: DecisionViewModel, round: FlowRound) -> some View {
        let minSpeeches = min(2, model.totalSpeeches)
        let maxSpeeches = max(minSpeeches, model.totalSpeeches)

        return VStack(spacing: 0) {
            HStack(spacing: 14) {
                HStack(spacing: 8) {
                    Image(systemName: "rectangle.3.group")
                        .foregroundStyle(Color.accentColor)
                    Text("Decision View")
                        .font(.headline)
                    Text("Last \(model.decisionSpeeches) of \(model.totalSpeeches) speeches")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }

                Divider()
                    .frame(height: 16)

                HStack(spacing: 6) {
                    Text("Speeches:")
                        .font(.caption.weight(.medium))
                        .foregroundStyle(.secondary)

                    Stepper(
                        value: Binding(
                            get: { model.decisionSpeeches },
                            set: { newValue in
                                let clamped = max(minSpeeches, min(maxSpeeches, newValue))
                                state.updateConfig { $0.decisionSpeeches = clamped }
                            }
                        ),
                        in: minSpeeches...maxSpeeches
                    ) {
                        Text("\(model.decisionSpeeches)")
                            .font(.callout.weight(.semibold))
                            .monospacedDigit()
                            .frame(minWidth: 18, alignment: .center)
                    }
                    .controlSize(.small)
                }

                Divider()
                    .frame(height: 16)

                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 6) {
                        ForEach(model.panels.filter { !$0.isCrossEx }) { panel in
                            sheetVisibilityPill(panel: panel)
                        }
                    }
                    .padding(.vertical, 2)
                }

                if !state.decisionVisibilityOverrides.isEmpty {
                    Button("Auto") {
                        state.decisionVisibilityOverrides = [:]
                    }
                    .buttonStyle(.bordered)
                    .controlSize(.small)
                    .help("Reset manual sheet visibility overrides")
                }

                Button("Back to Flow") {
                    state.isDecisionView = false
                }
                .buttonStyle(.borderedProminent)
                .controlSize(.small)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 9)
            .background(.ultraThinMaterial)
        }
    }

    private func sheetVisibilityPill(panel: DecisionPanel) -> some View {
        let tint = AppTheme.sideColor(panel.group, config: state.config)

        return Button {
            state.decisionVisibilityOverrides[panel.sheetId] = !panel.isVisible
        } label: {
            HStack(spacing: 5) {
                Circle()
                    .fill(tint)
                    .frame(width: 7, height: 7)

                Text(panel.title)
                    .font(.caption.weight(panel.isVisible ? .semibold : .regular))
                    .lineLimit(1)

                if !panel.hasContent {
                    Text("empty")
                        .font(.system(size: 9))
                        .foregroundStyle(.tertiary)
                }
            }
            .padding(.horizontal, 9)
            .padding(.vertical, 4)
            .background(
                panel.isVisible
                    ? tint.opacity(0.16)
                    : Color(nsColor: .controlBackgroundColor).opacity(0.6),
                in: Capsule()
            )
            .overlay(
                Capsule()
                    .strokeBorder(
                        panel.isVisible
                            ? tint.opacity(0.55)
                            : Color(nsColor: .separatorColor).opacity(0.5),
                        lineWidth: 0.75
                    )
            )
            .opacity(panel.isVisible ? 1.0 : 0.52)
        }
        .buttonStyle(.plain)
        .help(panel.isVisible ? "Hide \(panel.title) in Decision View" : "Show \(panel.title) in Decision View")
    }

    // MARK: - Comparison Cards Column

    private func comparisonColumn(model: DecisionViewModel, round: FlowRound) -> some View {
        let visible = model.visiblePanels.filter { !$0.isCrossEx }

        return ScrollView(.vertical) {
            if visible.isEmpty {
                VStack(spacing: 10) {
                    Image(systemName: "doc.plaintext")
                        .font(.system(size: 28))
                        .foregroundStyle(.tertiary)
                    Text("No sheets visible in this range")
                        .font(.headline)
                        .foregroundStyle(.secondary)
                    Text("Increase the speech count above or click a sheet pill to reveal empty sheets.")
                        .font(.caption)
                        .foregroundStyle(.tertiary)
                }
                .frame(maxWidth: .infinity)
                .padding(.vertical, 64)
            } else {
                LazyVStack(alignment: .leading, spacing: 14) {
                    ForEach(visible) { panel in
                        panelCard(panel: panel, eventDef: round.eventDef)
                    }
                }
                .padding(16)
            }
        }
        .background(Color(nsColor: .windowBackgroundColor))
    }

    private func panelCard(panel: DecisionPanel, eventDef: EventDef) -> some View {
        let sideTint = AppTheme.sideColor(panel.group, config: state.config)
        let badgeLabel = eventDef.label(for: panel.group).label

        return VStack(alignment: .leading, spacing: 0) {
            // Card Header
            HStack(spacing: 8) {
                RoundedRectangle(cornerRadius: 2)
                    .fill(sideTint)
                    .frame(width: 4, height: 16)

                Text(panel.title)
                    .font(.headline)

                Text(badgeLabel)
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(sideTint)
                    .padding(.horizontal, 6)
                    .padding(.vertical, 2)
                    .background(sideTint.opacity(0.14), in: Capsule())

                Spacer()

                Text("\(panel.rows.count) \(panel.rows.count == 1 ? "row" : "rows")")
                    .font(.caption)
                    .foregroundStyle(.tertiary)
                    .monospacedDigit()
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 9)
            .background(Color(nsColor: .controlBackgroundColor))

            Divider()

            if panel.columns.isEmpty {
                Text("No columns in selected speech range.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .padding(12)
            } else {
                panelTable(panel: panel)
            }
        }
        .background(Color(nsColor: .textBackgroundColor))
        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 10, style: .continuous)
                .strokeBorder(Color(nsColor: .separatorColor).opacity(0.75), lineWidth: 0.75)
        )
        .shadow(color: .black.opacity(0.04), radius: 4, y: 1)
    }

    private func panelTable(panel: DecisionPanel) -> some View {
        let minColWidth: CGFloat = 185
        let needsHorizontalScroll = panel.columns.count > 4

        let tableContent = VStack(alignment: .leading, spacing: 0) {

            // Column headers
            HStack(spacing: 0) {
                ForEach(Array(panel.columns.enumerated()), id: \.offset) { idx, col in
                    let colColor: Color = col.side.map { AppTheme.sideColor($0, config: state.config) } ?? .primary
                    Text(col.header)
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(colColor)
                        .frame(minWidth: minColWidth, maxWidth: .infinity, alignment: .leading)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 6)
                        .background(Color(nsColor: .controlBackgroundColor).opacity(0.45))

                    if idx < panel.columns.count - 1 {
                        Divider()
                    }
                }
            }

            Divider()

            // Compacted aligned rows
            if panel.rows.isEmpty {
                Text("No entries in selected speeches.")
                    .font(.caption)
                    .foregroundStyle(.tertiary)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 10)
            } else {
                ForEach(Array(panel.rows.enumerated()), id: \.offset) { rowIdx, row in
                    HStack(alignment: .top, spacing: 0) {
                        ForEach(Array(panel.columns.enumerated()), id: \.offset) { colIdx, col in
                            let cell = colIdx < row.cells.count ? row.cells[colIdx] : nil
                            decisionCellView(
                                cell: cell,
                                column: col,
                                sheetId: panel.sheetId,
                                minWidth: minColWidth
                            )
                            if colIdx < panel.columns.count - 1 {
                                Divider()
                            }
                        }
                    }
                    .fixedSize(horizontal: false, vertical: true)

                    if rowIdx < panel.rows.count - 1 {
                        Divider()
                    }
                }
            }
        }

        return Group {
            if needsHorizontalScroll {
                ScrollView(.horizontal, showsIndicators: true) {
                    tableContent
                        .padding(.bottom, 20)
                }
                .fixedSize(horizontal: false, vertical: true)
            } else {
                tableContent
            }
        }
    }

    private func decisionCellView(
        cell: DecisionCell?,
        column: DerivedColumn,
        sheetId: String,
        minWidth: CGFloat
    ) -> some View {
        let meta = cell?.meta ?? CellMeta()
        let text = cell?.text ?? ""
        let sideColor: Color = column.side.map { AppTheme.sideColor($0, config: state.config) } ?? .primary
        let isBold = meta.bold == true || state.config.boldCells
        let isKicked = meta.kicked == true
        let cellKey = cell.map { "\(sheetId):\($0.originalRow):\($0.originalCol)" } ?? ""
        let isHovered = !cellKey.isEmpty && hoveredCellKey == cellKey

        return Button {
            if let cell {
                state.jumpToCell(sheetId: sheetId, row: cell.originalRow, dataCol: cell.originalCol)
            }
        } label: {
            ZStack(alignment: .topLeading) {
                // Background highlight & hover tint
                if meta.highlight == true {
                    Color(nsColor: AppTheme.highlightFillNSColor)
                } else if isHovered {
                    Color.accentColor.opacity(0.07)
                } else {
                    Color.clear
                }

                // Kicked diagonal overlay line
                if isKicked {
                    GeometryReader { geo in
                        Path { path in
                            path.move(to: CGPoint(x: 3, y: geo.size.height - 3))
                            path.addLine(to: CGPoint(x: geo.size.width - 3, y: 3))
                        }
                        .stroke(Color.secondary.opacity(0.32), lineWidth: 1)
                    }
                }

                HStack(alignment: .top, spacing: 0) {
                    // Group left rail
                    if meta.group == true {
                        Rectangle()
                            .fill(sideColor)
                            .frame(width: 3)
                    }

                    VStack(alignment: .leading, spacing: 3) {
                        if meta.extended == true && !text.isEmpty {
                            HStack(spacing: 3) {
                                Image(systemName: "arrow.turn.down.right")
                                    .font(.system(size: 8.5, weight: .bold))
                                Text("EXT")
                                    .font(.system(size: 8.5, weight: .bold))
                            }
                            .foregroundStyle(Color(nsColor: AppTheme.extendedBadgeNSColor))
                            .padding(.horizontal, 5)
                            .padding(.vertical, 1)
                            .background(
                                Color(nsColor: AppTheme.extendedBadgeNSColor).opacity(0.14),
                                in: Capsule()
                            )
                        }

                        if !text.isEmpty {
                            Text(text)
                                .font(.system(size: 12.5, weight: isBold ? .semibold : .regular))
                                .foregroundStyle(isKicked ? sideColor.opacity(0.55) : sideColor)
                                .strikethrough(isKicked, color: sideColor.opacity(0.7))
                                .multilineTextAlignment(.leading)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                    }
                    .padding(.horizontal, 9)
                    .padding(.vertical, 7)
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                }
            }
            .frame(minWidth: minWidth, maxWidth: .infinity, minHeight: 28, maxHeight: .infinity, alignment: .topLeading)
            .overlay(alignment: .bottom) {
                if meta.card == true {
                    Rectangle()
                        .fill(sideColor)
                        .frame(height: 2)
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(cell == nil)
        .onHover { hovering in
            guard !cellKey.isEmpty else { return }
            hoveredCellKey = hovering ? cellKey : (hoveredCellKey == cellKey ? nil : hoveredCellKey)
        }
        .help(cell != nil ? "Click to jump to this cell in the flow" : "")
    }
}
#endif
