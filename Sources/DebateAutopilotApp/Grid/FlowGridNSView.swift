#if os(macOS)
import AppKit
import Combine
import CoreGraphics
import FlowCore
import Foundation

// MARK: - Grid Layout Snapshot

/// Precomputed geometry for the active sheet, shared by both `FlowHeaderNSView` and `FlowGridCanvasView`.
/// Kept in lockstep so sticky headers, cells, peer cursors, and inline editors align to the sub-pixel.
@MainActor
internal struct FlowGridLayout {
    var columns: [DerivedColumn] = []
    var columnWidths: [CGFloat] = []
    var columnOrigins: [CGFloat] = []
    var rowGutterWidth: CGFloat = 34
    var totalWidth: CGFloat = 0

    var rowCount: Int = 36
    var rowHeights: [CGFloat] = []
    var rowOrigins: [CGFloat] = []
    var totalHeight: CGFloat = 0

    var isCrossEx: Bool = false
    var headerTopTierHeight: CGFloat = 0
    var headerBottomTierHeight: CGFloat = 32
    var headerHeight: CGFloat { headerTopTierHeight + headerBottomTierHeight }

    var zoom: CGFloat = 1.0
    var baseFontSize: CGFloat = 12.5
    var cellPaddingX: CGFloat = 9
    var cellPaddingY: CGFloat = 6
    var minRowHeight: CGFloat = 30

    var firstEditableCol: Int? {
        columns.first(where: \.isEditable)?.visualIndex
    }

    var lastEditableCol: Int? {
        columns.last(where: \.isEditable)?.visualIndex
    }

    func cellRect(row: Int, visualCol: Int) -> NSRect? {
        guard row >= 0, row < rowCount,
              visualCol >= 0, visualCol < columns.count
        else { return nil }
        return NSRect(
            x: columnOrigins[visualCol],
            y: rowOrigins[row],
            width: columnWidths[visualCol],
            height: rowHeights[row]
        )
    }

    func rangeRect(for range: CellRange) -> NSRect? {
        guard !columns.isEmpty, rowCount > 0 else { return nil }
        let r0 = max(0, min(rowCount - 1, range.minRow))
        let r1 = max(0, min(rowCount - 1, range.maxRow))
        let c0 = max(0, min(columns.count - 1, range.minCol))
        let c1 = max(0, min(columns.count - 1, range.maxCol))
        let x0 = columnOrigins[c0]
        let x1 = columnOrigins[c1] + columnWidths[c1]
        let y0 = rowOrigins[r0]
        let y1 = rowOrigins[r1] + rowHeights[r1]
        return NSRect(x: x0, y: y0, width: max(0, x1 - x0), height: max(0, y1 - y0))
    }

    /// Binary search for the first row intersecting `[minY, maxY]`.
    func visibleRowRange(in rect: NSRect) -> ClosedRange<Int>? {
        guard rowCount > 0 else { return nil }
        let first = rowIndex(atY: max(0, rect.minY)) ?? 0
        let last = rowIndex(atY: max(0, rect.maxY - 0.5)) ?? (rowCount - 1)
        let clampedFirst = max(0, min(rowCount - 1, first))
        let clampedLast = max(clampedFirst, min(rowCount - 1, last))
        return clampedFirst...clampedLast
    }

    func visibleColRange(in rect: NSRect) -> ClosedRange<Int>? {
        guard !columns.isEmpty else { return nil }
        let first = colIndex(atX: max(rowGutterWidth, rect.minX)) ?? 0
        let last = colIndex(atX: max(rowGutterWidth, rect.maxX - 0.5)) ?? (columns.count - 1)
        let clampedFirst = max(0, min(columns.count - 1, first))
        let clampedLast = max(clampedFirst, min(columns.count - 1, last))
        return clampedFirst...clampedLast
    }

    func rowIndex(atY y: CGFloat) -> Int? {
        guard rowCount > 0 else { return nil }
        if y <= 0 { return 0 }
        if y >= totalHeight { return rowCount - 1 }
        var lo = 0
        var hi = rowCount - 1
        while lo <= hi {
            let mid = (lo + hi) >> 1
            let top = rowOrigins[mid]
            let bottom = top + rowHeights[mid]
            if y < top {
                hi = mid - 1
            } else if y >= bottom {
                lo = mid + 1
            } else {
                return mid
            }
        }
        return max(0, min(rowCount - 1, lo))
    }

    func colIndex(atX x: CGFloat) -> Int? {
        guard !columns.isEmpty else { return nil }
        if x < rowGutterWidth { return nil }
        if x >= totalWidth { return columns.count - 1 }
        var lo = 0
        var hi = columns.count - 1
        while lo <= hi {
            let mid = (lo + hi) >> 1
            let left = columnOrigins[mid]
            let right = left + columnWidths[mid]
            if x < left {
                hi = mid - 1
            } else if x >= right {
                lo = mid + 1
            } else {
                return mid
            }
        }
        return max(0, min(columns.count - 1, lo))
    }

    func visualColumn(forDataCol dataCol: Int) -> Int? {
        columns.first(where: { $0.dataIndex == dataCol })?.visualIndex
    }

    func clampToEditableCol(_ visualCol: Int) -> Int? {
        guard !columns.isEmpty else { return nil }
        let clamped = max(0, min(columns.count - 1, visualCol))
        if columns[clamped].isEditable { return clamped }
        if let right = columns[clamped...].first(where: \.isEditable)?.visualIndex {
            return right
        }
        return columns[..<clamped].last(where: \.isEditable)?.visualIndex
    }

    /// Rebuilds column widths and auto-wrapped row heights for `sheet`.
    static func build(
        round flowRound: FlowRound?,
        sheet: FlowSheet?,
        config: AppConfig,
        zoomScale: Double,
        viewportWidth: CGFloat,
        minimumVisibleRows: Int
    ) -> FlowGridLayout {
        var layout = FlowGridLayout()
        let z = CGFloat(max(0.6, min(2.0, zoomScale)))
        layout.zoom = z
        layout.baseFontSize = (12.5 * z * 2).rounded() / 2
        layout.cellPaddingX = (9.0 * z).rounded()
        layout.cellPaddingY = (6.0 * z).rounded()
        layout.minRowHeight = max(26, (32.0 * z).rounded())
        layout.rowGutterWidth = max(28, (34.0 * z).rounded())

        guard let flowRound, let sheet else {
            layout.totalWidth = max(1, viewportWidth)
            layout.headerTopTierHeight = 0
            layout.headerBottomTierHeight = (32 * z).rounded()
            layout.rowCount = 36
            layout.rowHeights = Array(repeating: layout.minRowHeight, count: 36)
            layout.rowOrigins = (0..<36).map { CGFloat($0) * layout.minRowHeight }
            layout.totalHeight = CGFloat(36) * layout.minRowHeight
            return layout
        }

        let cols = DebateEvents.deriveColumns(
            eventId: flowRound.event,
            firstSide: flowRound.firstSide,
            sheet: sheet,
            alignSpeeches: config.alignSpeeches
        )
        layout.columns = cols
        layout.isCrossEx = sheet.isCrossEx
        if sheet.isCrossEx {
            layout.headerTopTierHeight = (23 * z).rounded()
            layout.headerBottomTierHeight = (27 * z).rounded()
        } else {
            layout.headerTopTierHeight = 0
            layout.headerBottomTierHeight = (32 * z).rounded()
        }

        let colCount = cols.count
        if colCount > 0 {
            let minColWidth = ((sheet.isCrossEx ? 148.0 : 156.0) * z).rounded()
            let availableForCols = max(0, viewportWidth - layout.rowGutterWidth)
            // Keep Aff and Neg flow sheets at identical column widths by sizing from the full event speech count.
            let referenceColCount: Int
            if sheet.isCrossEx {
                referenceColCount = colCount
            } else {
                let fullEventSpeeches = flowRound.eventDef.speechOrder(firstSide: flowRound.effectiveFirstSide).count
                referenceColCount = max(colCount, fullEventSpeeches)
            }
            let uniformWidth = max(minColWidth, floor(availableForCols / CGFloat(max(1, referenceColCount))))
            let widths = Array(repeating: uniformWidth, count: colCount)

            var origins: [CGFloat] = []
            origins.reserveCapacity(colCount)
            var cursorX: CGFloat = layout.rowGutterWidth
            for w in widths {
                origins.append(cursorX)
                cursorX += w
            }
            layout.columnWidths = widths
            layout.columnOrigins = origins
            layout.totalWidth = cursorX
        } else {
            layout.totalWidth = max(layout.rowGutterWidth + 1, viewportWidth)
        }

        let totalRows = max(36, max(sheet.rowCount + 14, minimumVisibleRows))
        layout.rowCount = totalRows
        var heights = Array(repeating: layout.minRowHeight, count: totalRows)

        // Precompute reusable font & paragraph attributes for fast multi-line text measurement.
        let paragraph = makeCellParagraphStyle(zoom: z)
        let regularFont = AppTheme.gridFont(name: config.flowFont, size: layout.baseFontSize, bold: false)
        let boldFont = AppTheme.gridFont(name: config.flowFont, size: layout.baseFontSize, bold: true)
        let regularAttrs: [NSAttributedString.Key: Any] = [
            .font: regularFont,
            .paragraphStyle: paragraph,
        ]
        let boldAttrs: [NSAttributedString.Key: Any] = [
            .font: boldFont,
            .paragraphStyle: paragraph,
        ]

        let dataRowLimit = min(totalRows, sheet.data.count)
        let editableEntries: [(visualCol: Int, dataCol: Int, colWidth: CGFloat)] = cols.compactMap { col in
            guard let dataCol = col.dataIndex else { return nil }
            return (col.visualIndex, dataCol, layout.columnWidths[col.visualIndex])
        }

        for r in 0..<dataRowLimit {
            let rowData = sheet.data[r]
            if rowData.isEmpty { continue }
            var maxH = layout.minRowHeight

            for entry in editableEntries {
                guard entry.dataCol < rowData.count,
                      let text = rowData[entry.dataCol],
                      !text.isEmpty
                else { continue }

                let meta = sheet.cellMeta(at: r, col: entry.dataCol)
                let isBold = (meta.bold == true) || config.boldCells
                let leftExtra: CGFloat = (meta.group == true || meta.source != nil) ? (4 * z).rounded() : 0
                let rightExtra: CGFloat = (meta.card == true || meta.extended == true) ? (18 * z).rounded() : 0
                let textWidth = max(24, entry.colWidth - layout.cellPaddingX * 2 - leftExtra - rightExtra)

                let attrs = isBold ? boldAttrs : regularAttrs
                let measured = (text as NSString).boundingRect(
                    with: NSSize(width: textWidth, height: .greatestFiniteMagnitude),
                    options: [.usesLineFragmentOrigin, .usesFontLeading],
                    attributes: attrs,
                    context: nil
                )
                let bottomExtra: CGFloat = meta.card == true ? (3 * z).rounded() : 0
                let cellH = ceil(measured.height) + layout.cellPaddingY * 2 + bottomExtra
                if cellH > maxH {
                    maxH = cellH
                }
            }
            heights[r] = maxH
        }

        var origins: [CGFloat] = []
        origins.reserveCapacity(totalRows)
        var cursorY: CGFloat = 0
        for h in heights {
            origins.append(cursorY)
            cursorY += h
        }
        layout.rowHeights = heights
        layout.rowOrigins = origins
        layout.totalHeight = cursorY
        return layout
    }

    static func makeCellParagraphStyle(zoom: CGFloat) -> NSParagraphStyle {
        let style = NSMutableParagraphStyle()
        style.lineBreakMode = .byWordWrapping
        style.lineSpacing = max(1.0, (1.5 * zoom).rounded())
        style.alignment = .left
        return style
    }
}

// MARK: - Render Signature (O(1) Change Detection)

private struct GridLayoutSignature: Equatable {
    let sheetId: String?
    let gridRevision: UInt64
    let zoomScale: Double
    let viewportWidthBucket: Int
    let alignSpeeches: Bool
    let boldCells: Bool
    let flowFont: String
    let minimumRows: Int
}

private struct GridDisplaySignature: Equatable {
    let layout: GridLayoutSignature
    let selection: CellRange
    let isFocused: Bool
    let isSplitView: Bool
    let blockMoveSheetId: String?
    let blockMoveRange: CellRange?
    let peerPresences: [PeerPresence]
    let affColor: String?
    let negColor: String?
}

// MARK: - FlowGridContainerView (Public Root NSView)

/// High-performance native AppKit container hosting a sticky `FlowHeaderNSView`,
/// an `NSScrollView` wrapping `FlowGridCanvasView`, and a floating Modal Block Move pill banner.
@MainActor
public final class FlowGridContainerView: NSView {
    public let state: AppState
    public let pane: GridPane

    internal let headerView: FlowHeaderNSView
    internal let scrollView: FlowGridScrollView
    internal let canvasView: FlowGridCanvasView
    private let blockMoveBanner: BlockMoveBannerView

    internal private(set) var gridLayout: FlowGridLayout = FlowGridLayout()
    private var headerHeightConstraint: NSLayoutConstraint?
    private var hasCompletedInitialWindowAttach = false
    private var minimumVirtualRows: Int = 36
    private var lastLayoutSignature: GridLayoutSignature?
    private var lastDisplaySignature: GridDisplaySignature?
    private var cancellables: Set<AnyCancellable> = []

    public init(state: AppState, pane: GridPane) {
        self.state = state
        self.pane = pane
        self.headerView = FlowHeaderNSView(state: state, pane: pane)
        self.scrollView = FlowGridScrollView()
        self.canvasView = FlowGridCanvasView(state: state, pane: pane)
        self.blockMoveBanner = BlockMoveBannerView()

        super.init(frame: .zero)

        clipsToBounds = true
        configureSubviews()
        wireCallbacksAndObservers()
        syncFromState(forceLayout: true)
    }

    @available(*, unavailable)
    public required init?(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    public override var isFlipped: Bool { true }

    private func configureSubviews() {
        headerView.translatesAutoresizingMaskIntoConstraints = false
        scrollView.translatesAutoresizingMaskIntoConstraints = false

        scrollView.hasVerticalScroller = true
        scrollView.hasHorizontalScroller = true
        scrollView.autohidesScrollers = true
        scrollView.automaticallyAdjustsContentInsets = false
        scrollView.contentInsets = NSEdgeInsetsZero
        scrollView.drawsBackground = true
        scrollView.backgroundColor = .textBackgroundColor
        scrollView.borderType = .noBorder
        scrollView.clipsToBounds = true
        scrollView.contentView.copiesOnScroll = false
        scrollView.documentView = canvasView
        scrollView.contentView.postsBoundsChangedNotifications = true

        blockMoveBanner.isHidden = true

        addSubview(headerView)
        addSubview(scrollView)
        addSubview(blockMoveBanner)

        let heightConstraint = headerView.heightAnchor.constraint(equalToConstant: gridLayout.headerHeight)
        self.headerHeightConstraint = heightConstraint
        NSLayoutConstraint.activate([
            headerView.topAnchor.constraint(equalTo: topAnchor),
            headerView.leadingAnchor.constraint(equalTo: leadingAnchor),
            headerView.trailingAnchor.constraint(equalTo: trailingAnchor),
            heightConstraint,

            scrollView.topAnchor.constraint(equalTo: headerView.bottomAnchor),
            scrollView.leadingAnchor.constraint(equalTo: leadingAnchor),
            scrollView.trailingAnchor.constraint(equalTo: trailingAnchor),
            scrollView.bottomAnchor.constraint(equalTo: bottomAnchor),
        ])
    }

    public override func viewDidMoveToWindow() {
        super.viewDidMoveToWindow()
        guard window != nil else { return }
        if !hasCompletedInitialWindowAttach {
            hasCompletedInitialWindowAttach = true
            if bounds.width > 0 {
                syncFromState(forceLayout: true)
            }
            scrollView.contentView.scroll(to: .zero)
            scrollView.reflectScrolledClipView(scrollView.contentView)
            let isFocused = (!state.isSplitView) || (state.focusedPane == pane)
            if isFocused && state.activeModal == nil && state.renamingSheetId == nil {
                focusGrid()
            }
            DispatchQueue.main.async { [weak self] in
                guard let self, self.window != nil else { return }
                self.syncFromState(forceLayout: false)
                let stillFocused = (!self.state.isSplitView) || (self.state.focusedPane == self.pane)
                if stillFocused && self.state.activeModal == nil && self.state.renamingSheetId == nil && !(self.window?.firstResponder is NSTextView) {
                    self.focusGrid()
                }
            }
        }
    }

    private func wireCallbacksAndObservers() {
        headerView.onSelectColumn = { [weak self] visualCol in
            self?.canvasView.selectColumnFromHeader(visualCol)
        }

        canvasView.onRequireMoreRows = { [weak self] minRowCount in
            guard let self else { return }
            if minRowCount > self.minimumVirtualRows {
                self.minimumVirtualRows = minRowCount
                self.syncFromState(forceLayout: true)
            }
        }

        canvasView.onZoomDelta = { [weak self] factor in
            self?.applyZoomFactor(factor)
        }

        scrollView.onCommandScrollZoom = { [weak self] delta in
            guard let self, self.state.config.scrollZoom else { return false }
            let factor = 1.0 + delta
            self.applyZoomFactor(factor)
            return true
        }

        // Sync sticky header horizontal offset smoothly with scroll clip view.
        NotificationCenter.default.publisher(
            for: NSView.boundsDidChangeNotification,
            object: scrollView.contentView
        )
        .sink { [weak self] _ in
            Task { @MainActor [weak self] in
                guard let self else { return }
                let offsetX = self.scrollView.contentView.bounds.origin.x
                self.headerView.setHorizontalOffset(offsetX)
            }
        }
        .store(in: &cancellables)

        // Observe AppState changes asynchronously (post-willSet) so every state change triggers
        // coalesced relayout/redraw even when SwiftUI's updateNSView does not fire.
        state.objectWillChange
            .sink { [weak self] _ in
                Task { @MainActor [weak self] in
                    self?.syncFromState(forceLayout: false)
                }
            }
            .store(in: &cancellables)
    }

    public override func layout() {
        super.layout()
        headerHeightConstraint?.constant = gridLayout.headerHeight
        scrollView.tile()
        positionBlockMoveBanner()
        syncFromState(forceLayout: false)
    }

    private func positionBlockMoveBanner() {
        let bannerSize = blockMoveBanner.fittingSize
        let bannerWidth = min(max(bannerSize.width, 280), max(280, bounds.width - 24))
        let bannerHeight = max(30, bannerSize.height)
        let x = floor((bounds.width - bannerWidth) * 0.5)
        let y = gridLayout.headerHeight + 10
        blockMoveBanner.frame = NSRect(x: x, y: y, width: bannerWidth, height: bannerHeight)
    }

    public func focusGrid() {
        window?.makeFirstResponder(canvasView)
    }

    private func applyZoomFactor(_ factor: Double) {
        let next = max(0.6, min(2.0, state.zoomScale * factor))
        let rounded = (next * 100.0).rounded() / 100.0
        if abs(rounded - state.zoomScale) >= 0.005 {
            state.zoomScale = rounded
            state.gridRevision &+= 1
        }
    }

    /// Synchronizes layout, sticky header, canvas, block-move banner, and pending `numberArg` edit.
    public func syncFromState(forceLayout: Bool = false) {
        let sheet = state.sheet(for: pane)
        let isFocused = (!state.isSplitView) || (state.focusedPane == pane)
        let selection = (pane == .right && state.isSplitView) ? state.rightSelection : state.leftSelection
        let blockMove = state.activeBlockMove
        let blockMoveOnPane = (blockMove != nil && blockMove?.sheetId == sheet?.id && isFocused)

        if let s = sheet {
            let needed = max(36, max(s.rowCount + 14, selection.maxRow + 8))
            if needed > minimumVirtualRows {
                minimumVirtualRows = needed
            } else if sheet?.id != lastLayoutSignature?.sheetId {
                minimumVirtualRows = max(36, s.rowCount + 14)
            }
        }

        let viewportW = max(200, scrollView.contentSize.width > 0 ? scrollView.contentSize.width : bounds.width)
        let layoutSig = GridLayoutSignature(
            sheetId: sheet?.id,
            gridRevision: state.gridRevision,
            zoomScale: state.zoomScale,
            viewportWidthBucket: Int(viewportW.rounded()),
            alignSpeeches: state.config.alignSpeeches,
            boldCells: state.config.boldCells,
            flowFont: state.config.flowFont,
            minimumRows: minimumVirtualRows
        )

        let relevantPeers = state.visiblePeerPresences.filter { $0.sheetId == sheet?.id }
        let displaySig = GridDisplaySignature(
            layout: layoutSig,
            selection: selection,
            isFocused: isFocused,
            isSplitView: state.isSplitView,
            blockMoveSheetId: blockMove?.sheetId,
            blockMoveRange: blockMove?.currentRange,
            peerPresences: relevantPeers,
            affColor: state.config.affColor,
            negColor: state.config.negColor
        )

        let needsRelayout = forceLayout || (layoutSig != lastLayoutSignature)
        let needsRedraw = needsRelayout || (displaySig != lastDisplaySignature)

        if needsRelayout {
            let sheetChanged = (layoutSig.sheetId != lastLayoutSignature?.sheetId)
            if sheetChanged {
                canvasView.commitActiveEditorIfNeeded()
            }

            let newLayout = FlowGridLayout.build(
                round: state.round,
                sheet: sheet,
                config: state.config,
                zoomScale: state.zoomScale,
                viewportWidth: viewportW,
                minimumVisibleRows: minimumVirtualRows
            )
            self.gridLayout = newLayout
            lastLayoutSignature = layoutSig
            headerHeightConstraint?.constant = newLayout.headerHeight

            headerView.updateLayout(newLayout)
            canvasView.updateLayout(newLayout)

            let docWidth = max(viewportW, newLayout.totalWidth)
            let docHeight = max(scrollView.contentSize.height, newLayout.totalHeight)
            let newDocSize = NSSize(width: docWidth, height: docHeight)
            if canvasView.frame.size != newDocSize {
                canvasView.frame = NSRect(origin: .zero, size: newDocSize)
            }
            if sheetChanged {
                scrollView.contentView.scroll(to: .zero)
            }
            scrollView.reflectScrolledClipView(scrollView.contentView)
            headerView.setHorizontalOffset(scrollView.contentView.bounds.origin.x)
        }

        if needsRedraw {
            lastDisplaySignature = displaySig
            blockMoveBanner.isHidden = !blockMoveOnPane
            if blockMoveOnPane {
                positionBlockMoveBanner()
            }
            headerView.needsDisplay = true
            canvasView.needsDisplay = true
        }

        // Handle pending `cell.numberArg` inline editor trigger cleanly.
        if let pending = state.pendingNumberArgEdit,
           let sheet,
           pending.sheetId == sheet.id,
           isFocused {
            state.pendingNumberArgEdit = nil
            canvasView.openEditorForNumberArg(coord: pending.coord, caretOffset: pending.caretOffset)
        }
    }
}

// MARK: - FlowGridScrollView (⌘+Scroll Zoom Support)

@MainActor
internal final class FlowGridScrollView: NSScrollView {
    /// Returns `true` when the scroll wheel event was consumed for zoom.
    var onCommandScrollZoom: ((Double) -> Bool)?

    override func scrollWheel(with event: NSEvent) {
        if event.modifierFlags.contains(.command) {
            let rawDelta = event.hasPreciseScrollingDeltas ? event.scrollingDeltaY * 0.004 : event.scrollingDeltaY * 0.03
            if abs(rawDelta) > 0.0001, onCommandScrollZoom?(Double(rawDelta)) == true {
                return
            }
        }
        super.scrollWheel(with: event)
    }
}

// MARK: - BlockMoveBannerView (Floating macOS 26 Liquid Glass Pill Overlay)

@MainActor
private final class BlockMoveBannerView: NSView {
    private let dotView = NSView()
    private let label = NSTextField(labelWithString: "Move Mode · ↑/↓ shift · ⌘↑/↓ jump · ↵ commit · Esc cancel")
    private let contentStack = NSView()
    private var legacyBackdrop: NSVisualEffectView?

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        wantsLayer = true

        dotView.wantsLayer = true
        dotView.layer?.backgroundColor = NSColor.controlAccentColor.cgColor
        dotView.layer?.cornerRadius = 4
        dotView.translatesAutoresizingMaskIntoConstraints = false

        label.font = NSFont.systemFont(ofSize: 11.5, weight: .semibold)
        label.textColor = .labelColor
        label.alignment = .center
        label.lineBreakMode = .byTruncatingTail
        label.translatesAutoresizingMaskIntoConstraints = false

        contentStack.translatesAutoresizingMaskIntoConstraints = false
        contentStack.addSubview(dotView)
        contentStack.addSubview(label)

        NSLayoutConstraint.activate([
            dotView.leadingAnchor.constraint(equalTo: contentStack.leadingAnchor, constant: 12),
            dotView.centerYAnchor.constraint(equalTo: contentStack.centerYAnchor),
            dotView.widthAnchor.constraint(equalToConstant: 8),
            dotView.heightAnchor.constraint(equalToConstant: 8),

            label.leadingAnchor.constraint(equalTo: dotView.trailingAnchor, constant: 8),
            label.trailingAnchor.constraint(equalTo: contentStack.trailingAnchor, constant: -14),
            label.topAnchor.constraint(equalTo: contentStack.topAnchor, constant: 6),
            label.bottomAnchor.constraint(equalTo: contentStack.bottomAnchor, constant: -6),
        ])

        #if compiler(>=6.2)
        if #available(macOS 26.0, *) {
            let glass = NSGlassEffectView()
            glass.cornerRadius = 15
            glass.contentView = contentStack
            glass.translatesAutoresizingMaskIntoConstraints = false
            addSubview(glass)
            NSLayoutConstraint.activate([
                glass.topAnchor.constraint(equalTo: topAnchor),
                glass.leadingAnchor.constraint(equalTo: leadingAnchor),
                glass.trailingAnchor.constraint(equalTo: trailingAnchor),
                glass.bottomAnchor.constraint(equalTo: bottomAnchor),
            ])
        } else {
            attachLegacyBackdrop()
        }
        #else
        attachLegacyBackdrop()
        #endif

        refreshAppearanceColors()
    }

    private func attachLegacyBackdrop() {
        let vev = NSVisualEffectView()
        vev.material = .hudWindow
        vev.blendingMode = .withinWindow
        vev.state = .active
        vev.wantsLayer = true
        vev.layer?.cornerRadius = 15
        vev.layer?.borderWidth = 1
        vev.layer?.borderColor = NSColor.controlAccentColor.withAlphaComponent(0.55).cgColor
        vev.translatesAutoresizingMaskIntoConstraints = false
        addSubview(vev)
        vev.addSubview(contentStack)
        NSLayoutConstraint.activate([
            vev.topAnchor.constraint(equalTo: topAnchor),
            vev.leadingAnchor.constraint(equalTo: leadingAnchor),
            vev.trailingAnchor.constraint(equalTo: trailingAnchor),
            vev.bottomAnchor.constraint(equalTo: bottomAnchor),
            contentStack.topAnchor.constraint(equalTo: vev.topAnchor),
            contentStack.leadingAnchor.constraint(equalTo: vev.leadingAnchor),
            contentStack.trailingAnchor.constraint(equalTo: vev.trailingAnchor),
            contentStack.bottomAnchor.constraint(equalTo: vev.bottomAnchor),
        ])
        legacyBackdrop = vev
    }

    override func viewDidChangeEffectiveAppearance() {
        super.viewDidChangeEffectiveAppearance()
        refreshAppearanceColors()
    }

    private func refreshAppearanceColors() {
        effectiveAppearance.performAsCurrentDrawingAppearance {
            legacyBackdrop?.layer?.borderColor = NSColor.controlAccentColor.withAlphaComponent(0.55).cgColor
            dotView.layer?.backgroundColor = NSColor.controlAccentColor.cgColor
        }
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }
}

// MARK: - FlowHeaderNSView (Sticky 1-Tier Flow / 2-Tier CX Header)

@MainActor
internal final class FlowHeaderNSView: NSView {
    private let state: AppState
    private let pane: GridPane
    private var layout: FlowGridLayout = FlowGridLayout()
    private var horizontalOffset: CGFloat = 0

    var onSelectColumn: ((Int) -> Void)?

    init(state: AppState, pane: GridPane) {
        self.state = state
        self.pane = pane
        super.init(frame: .zero)
        clipsToBounds = true
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    override var isFlipped: Bool { true }
    override var isOpaque: Bool { true }

    func updateLayout(_ newLayout: FlowGridLayout) {
        self.layout = newLayout
        needsDisplay = true
    }

    func setHorizontalOffset(_ offsetX: CGFloat) {
        if abs(horizontalOffset - offsetX) > 0.25 {
            horizontalOffset = offsetX
            needsDisplay = true
        }
    }

    override func mouseDown(with event: NSEvent) {
        let local = convert(event.locationInWindow, from: nil)
        let canvasX = local.x + horizontalOffset
        guard canvasX < layout.totalWidth,
              let colIdx = layout.colIndex(atX: canvasX),
              colIdx < layout.columns.count,
              layout.columns[colIdx].isEditable
        else { return }
        onSelectColumn?(colIdx)
    }

    override func draw(_ dirtyRect: NSRect) {
        let drawRect = dirtyRect.intersection(bounds)
        guard !drawRect.isEmpty else { return }

        // Subtle macOS native translucent header surface, strictly bounded to header bounds.
        NSColor.windowBackgroundColor.setFill()
        drawRect.fill()

        NSColor.controlBackgroundColor.withAlphaComponent(0.55).setFill()
        drawRect.fill()

        let scale = window?.backingScaleFactor ?? 2.0
        let hairline = 1.0 / scale
        let cols = layout.columns
        guard !cols.isEmpty else {
            drawBottomBorder(hairline: hairline)
            return
        }

        let isFocused = (!state.isSplitView) || (state.focusedPane == pane)
        let sel = (pane == .right && state.isSplitView) ? state.rightSelection : state.leftSelection
        let z = layout.zoom

        if layout.isCrossEx {
            drawCrossExHeader(
                dirtyRect: drawRect,
                cols: cols,
                selection: sel,
                isFocused: isFocused,
                zoom: z,
                hairline: hairline
            )
        } else {
            drawFlowHeader(
                dirtyRect: drawRect,
                cols: cols,
                selection: sel,
                isFocused: isFocused,
                zoom: z,
                hairline: hairline
            )
        }

        drawRowGutterCorner(zoom: z, hairline: hairline)
        drawBottomBorder(hairline: hairline)
    }

    private func drawRowGutterCorner(zoom z: CGFloat, hairline: CGFloat) {
        let gutterW = layout.rowGutterWidth
        guard gutterW > 0 else { return }
        let cornerRect = NSRect(x: 0, y: 0, width: gutterW, height: bounds.height)
        NSColor.windowBackgroundColor.setFill()
        cornerRect.fill()
        NSColor.controlBackgroundColor.withAlphaComponent(0.65).setFill()
        cornerRect.fill()

        let para = NSMutableParagraphStyle()
        para.alignment = .center
        let attrs: [NSAttributedString.Key: Any] = [
            .font: NSFont.monospacedDigitSystemFont(ofSize: max(9.5, round(10.5 * z)), weight: .semibold),
            .foregroundColor: NSColor.tertiaryLabelColor,
            .paragraphStyle: para,
        ]
        let label = "#"
        let size = (label as NSString).size(withAttributes: attrs)
        let textRect = NSRect(
            x: 0,
            y: floor((bounds.height - size.height) * 0.5),
            width: gutterW,
            height: size.height
        )
        (label as NSString).draw(in: textRect, withAttributes: attrs)

        NSColor.separatorColor.withAlphaComponent(0.45).setFill()
        NSRect(x: gutterW - hairline, y: 0, width: hairline, height: bounds.height).fill()
    }

    private func drawFlowHeader(
        dirtyRect: NSRect,
        cols: [DerivedColumn],
        selection: CellRange,
        isFocused: Bool,
        zoom z: CGFloat,
        hairline: CGFloat
    ) {
        let h = bounds.height
        let font = NSFont.systemFont(ofSize: max(10, round(12 * z * 2) / 2), weight: .semibold)
        let para = NSMutableParagraphStyle()
        para.alignment = .left
        para.lineBreakMode = .byTruncatingTail

        for c in 0..<cols.count {
            let x = layout.columnOrigins[c] - horizontalOffset
            let w = layout.columnWidths[c]
            let colRect = NSRect(x: x, y: 0, width: w, height: h)
            if !colRect.intersects(dirtyRect) { continue }

            let col = cols[c]
            if col.isSpacer {
                drawSpacerHatch(in: colRect, spacing: max(6, round(8 * z)))
            } else {
                let isSelectedCol = (c >= selection.minCol && c <= selection.maxCol)
                let sideColor = col.side.map { AppTheme.sideNSColor($0, config: state.config) }

                if isSelectedCol {
                    let tint = (isFocused ? (sideColor ?? .controlAccentColor) : .secondaryLabelColor)
                        .withAlphaComponent(isFocused ? 0.08 : 0.04)
                    tint.setFill()
                    colRect.fill()
                }

                // Crisp 2.5pt side-colored top accent bar.
                if let sideColor {
                    sideColor.setFill()
                    NSRect(x: x, y: 0, width: w, height: 2.5).fill()
                }

                let labelColor = sideColor ?? NSColor.labelColor
                let attrs: [NSAttributedString.Key: Any] = [
                    .font: font,
                    .foregroundColor: labelColor,
                    .paragraphStyle: para,
                ]
                let padX = layout.cellPaddingX
                let textSize = (col.header as NSString).size(withAttributes: attrs)
                let textY = floor((h - textSize.height) * 0.5) + 1
                let textRect = NSRect(
                    x: x + padX,
                    y: textY,
                    width: max(0, w - padX * 2),
                    height: textSize.height
                )
                (col.header as NSString).draw(in: textRect, withAttributes: attrs)
            }

            // Right vertical column divider.
            NSColor.separatorColor.withAlphaComponent(0.38).setFill()
            NSRect(x: x + w - hairline, y: 0, width: hairline, height: h).fill()
        }
    }

    private func drawCrossExHeader(
        dirtyRect: NSRect,
        cols: [DerivedColumn],
        selection: CellRange,
        isFocused: Bool,
        zoom z: CGFloat,
        hairline: CGFloat
    ) {
        let topH = layout.headerTopTierHeight
        let botH = layout.headerBottomTierHeight
        let totalH = bounds.height

        let periodFont = NSFont.systemFont(ofSize: max(9.5, round(11 * z * 2) / 2), weight: .semibold)
        let subFont = NSFont.systemFont(ofSize: max(9.5, round(11.5 * z * 2) / 2), weight: .semibold)

        let centeredPara = NSMutableParagraphStyle()
        centeredPara.alignment = .center
        centeredPara.lineBreakMode = .byTruncatingTail

        let leftPara = NSMutableParagraphStyle()
        leftPara.alignment = .left
        leftPara.lineBreakMode = .byTruncatingTail

        // Tier 1: Merged period headers spanning each pair of CX columns.
        var idx = 0
        while idx < cols.count {
            if case .cx(let periodIdx, let periodLabel, _, _) = cols[idx].kind {
                var endIdx = idx
                while endIdx + 1 < cols.count,
                      case .cx(let nextPeriod, _, _, _) = cols[endIdx + 1].kind,
                      nextPeriod == periodIdx {
                    endIdx += 1
                }
                let x0 = layout.columnOrigins[idx] - horizontalOffset
                let x1 = layout.columnOrigins[endIdx] + layout.columnWidths[endIdx] - horizontalOffset
                let mergedRect = NSRect(x: x0, y: 0, width: x1 - x0, height: topH)

                if mergedRect.intersects(dirtyRect) {
                    if periodIdx % 2 == 1 {
                        NSColor.quaternaryLabelColor.withAlphaComponent(0.08).setFill()
                        mergedRect.fill()
                    }
                    let attrs: [NSAttributedString.Key: Any] = [
                        .font: periodFont,
                        .foregroundColor: NSColor.secondaryLabelColor,
                        .paragraphStyle: centeredPara,
                    ]
                    let size = (periodLabel as NSString).size(withAttributes: attrs)
                    let textRect = NSRect(
                        x: x0 + 6,
                        y: floor((topH - size.height) * 0.5),
                        width: max(0, mergedRect.width - 12),
                        height: size.height
                    )
                    (periodLabel as NSString).draw(in: textRect, withAttributes: attrs)

                    // Strong period separator at right edge.
                    NSColor.separatorColor.withAlphaComponent(0.85).setFill()
                    NSRect(x: x1 - hairline, y: 0, width: hairline, height: totalH).fill()
                }
                idx = endIdx + 1
            } else {
                // Overflow column on CX sheet.
                let x = layout.columnOrigins[idx] - horizontalOffset
                let w = layout.columnWidths[idx]
                let topRect = NSRect(x: x, y: 0, width: w, height: topH)
                if topRect.intersects(dirtyRect) {
                    let attrs: [NSAttributedString.Key: Any] = [
                        .font: periodFont,
                        .foregroundColor: NSColor.tertiaryLabelColor,
                        .paragraphStyle: centeredPara,
                    ]
                    let label = "Overflow"
                    let size = (label as NSString).size(withAttributes: attrs)
                    (label as NSString).draw(
                        in: NSRect(x: x + 6, y: floor((topH - size.height) * 0.5), width: max(0, w - 12), height: size.height),
                        withAttributes: attrs
                    )
                    NSColor.separatorColor.withAlphaComponent(0.65).setFill()
                    NSRect(x: x + w - hairline, y: 0, width: hairline, height: totalH).fill()
                }
                idx += 1
            }
        }

        // Divider between tier 1 and tier 2.
        NSColor.separatorColor.withAlphaComponent(0.55).setFill()
        NSRect(x: dirtyRect.minX, y: topH - hairline, width: dirtyRect.width, height: hairline).fill()

        // Tier 2: Sub-column headers (`Question` / `Response`, or `Aff` / `Neg`).
        for c in 0..<cols.count {
            let x = layout.columnOrigins[c] - horizontalOffset
            let w = layout.columnWidths[c]
            let subRect = NSRect(x: x, y: topH, width: w, height: botH)
            if !subRect.intersects(dirtyRect) { continue }

            let col = cols[c]
            let isSelectedCol = (c >= selection.minCol && c <= selection.maxCol)
            let sideColor = col.side.map { AppTheme.sideNSColor($0, config: state.config) }

            if isSelectedCol {
                let tint = (isFocused ? (sideColor ?? .controlAccentColor) : .secondaryLabelColor)
                    .withAlphaComponent(isFocused ? 0.08 : 0.04)
                tint.setFill()
                subRect.fill()
            }

            if let sideColor {
                sideColor.setFill()
                NSRect(x: x, y: topH, width: w, height: 2.0).fill()
            }

            let attrs: [NSAttributedString.Key: Any] = [
                .font: subFont,
                .foregroundColor: sideColor ?? NSColor.labelColor,
                .paragraphStyle: leftPara,
            ]
            let padX = layout.cellPaddingX
            let size = (col.header as NSString).size(withAttributes: attrs)
            let textRect = NSRect(
                x: x + padX,
                y: topH + floor((botH - size.height) * 0.5) + 0.5,
                width: max(0, w - padX * 2),
                height: size.height
            )
            (col.header as NSString).draw(in: textRect, withAttributes: attrs)

            let isPeriodBoundary: Bool
            if case .cx(_, _, let isRight, _) = col.kind {
                isPeriodBoundary = isRight
            } else {
                isPeriodBoundary = true
            }
            NSColor.separatorColor.withAlphaComponent(isPeriodBoundary ? 0.85 : 0.45).setFill()
            NSRect(x: x + w - hairline, y: topH, width: hairline, height: botH).fill()
        }
    }

    private func drawBottomBorder(hairline: CGFloat) {
        NSColor.separatorColor.setFill()
        NSRect(x: 0, y: bounds.height - hairline, width: bounds.width, height: hairline).fill()
    }

    private func drawSpacerHatch(in rect: NSRect, spacing: CGFloat) {
        NSColor.quaternaryLabelColor.withAlphaComponent(0.10).setFill()
        rect.fill()

        NSGraphicsContext.saveGraphicsState()
        NSBezierPath(rect: rect).addClip()
        let path = NSBezierPath()
        path.lineWidth = 0.75
        let startX = rect.minX - rect.height
        let endX = rect.maxX + rect.height
        var x = startX
        while x < endX {
            path.move(to: NSPoint(x: x, y: rect.maxY))
            path.line(to: NSPoint(x: x + rect.height, y: rect.minY))
            x += spacing
        }
        NSColor.separatorColor.withAlphaComponent(0.32).setStroke()
        path.stroke()
        NSGraphicsContext.restoreGraphicsState()
    }
}

// MARK: - Inline Cell Editor (NSTextView Subclass)

@MainActor
internal final class FlowCellTextView: NSTextView {
    /// Return `true` to consume the key event instead of letting `NSTextView` handle it.
    var onInterceptKeyDown: ((NSEvent) -> Bool)?

    override func keyDown(with event: NSEvent) {
        if !hasMarkedText(), onInterceptKeyDown?(event) == true {
            return
        }
        super.keyDown(with: event)
    }
}

@MainActor
private final class CellInlineEditorContainerView: NSView {
    let textView: FlowCellTextView
    private var baseCellRect: NSRect = .zero

    override var isFlipped: Bool { true }

    init(frame: NSRect, font: NSFont, textColor: NSColor, paragraphStyle: NSParagraphStyle, padX: CGFloat, padY: CGFloat) {
        let storage = NSTextStorage()
        let layoutManager = NSLayoutManager()
        storage.addLayoutManager(layoutManager)
        let container = NSTextContainer(size: NSSize(width: max(20, frame.width - padX * 2), height: .greatestFiniteMagnitude))
        container.widthTracksTextView = true
        container.lineFragmentPadding = 0
        layoutManager.addTextContainer(container)

        let tv = FlowCellTextView(frame: NSRect(origin: .zero, size: frame.size), textContainer: container)
        tv.isEditable = true
        tv.isSelectable = true
        tv.isRichText = false
        tv.importsGraphics = false
        tv.allowsUndo = true
        tv.drawsBackground = false
        tv.isVerticallyResizable = true
        tv.isHorizontallyResizable = false
        tv.minSize = NSSize(width: 0, height: frame.height)
        tv.maxSize = NSSize(width: CGFloat.greatestFiniteMagnitude, height: CGFloat.greatestFiniteMagnitude)
        tv.autoresizingMask = [.width]
        tv.isAutomaticQuoteSubstitutionEnabled = false
        tv.isAutomaticDashSubstitutionEnabled = false
        tv.isAutomaticTextReplacementEnabled = false
        tv.isAutomaticSpellingCorrectionEnabled = false
        tv.textContainerInset = NSSize(width: padX, height: padY)
        tv.font = font
        tv.textColor = textColor
        tv.insertionPointColor = NSColor.controlAccentColor
        tv.defaultParagraphStyle = paragraphStyle
        tv.typingAttributes = [
            .font: font,
            .foregroundColor: textColor,
            .paragraphStyle: paragraphStyle,
        ]
        self.textView = tv
        self.baseCellRect = frame

        super.init(frame: frame)

        wantsLayer = true
        layer?.backgroundColor = NSColor.textBackgroundColor.cgColor
        layer?.cornerRadius = 0
        layer?.borderWidth = 1.5
        layer?.borderColor = NSColor.controlAccentColor.cgColor
        layer?.shadowColor = NSColor.black.cgColor
        layer?.shadowOpacity = 0.12
        layer?.shadowRadius = 4
        layer?.shadowOffset = NSSize(width: 0, height: -1)

        addSubview(tv)
        refreshAppearanceColors()
    }

    override func viewDidChangeEffectiveAppearance() {
        super.viewDidChangeEffectiveAppearance()
        refreshAppearanceColors()
    }

    private func refreshAppearanceColors() {
        effectiveAppearance.performAsCurrentDrawingAppearance {
            layer?.backgroundColor = NSColor.textBackgroundColor.cgColor
            layer?.borderColor = NSColor.controlAccentColor.cgColor
        }
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    func updateHeightToFitText() {
        guard let lm = textView.layoutManager, let tc = textView.textContainer else { return }
        lm.ensureLayout(for: tc)
        let usedH = lm.usedRect(for: tc).height
        let needed = ceil(usedH + textView.textContainerInset.height * 2 + 2)
        let targetH = max(baseCellRect.height, needed)
        if abs(frame.height - targetH) > 0.5 {
            frame.size.height = targetH
            textView.frame = bounds
        }
    }
}

// MARK: - FlowGridCanvasView (Direct Virtualized CoreGraphics Grid)

@MainActor
internal final class FlowGridCanvasView: NSView, NSTextViewDelegate {
    private let state: AppState
    private let pane: GridPane
    private var layout: FlowGridLayout = FlowGridLayout()

    // Inline editor state
    private var editorContainer: CellInlineEditorContainerView?
    private var editingCoord: CellCoord?
    private var isClosingEditor = false

    // Mouse drag selection state
    private var dragAnchor: CellCoord?
    private var hoverTrackingArea: NSTrackingArea?

    // Diagnostics for headless/live rendering verification
    internal private(set) var drawCallCount: Int = 0
    internal private(set) var lastDirtyRect: NSRect = .zero

    var onRequireMoreRows: ((Int) -> Void)?
    var onZoomDelta: ((Double) -> Void)?

    init(state: AppState, pane: GridPane) {
        self.state = state
        self.pane = pane
        super.init(frame: .zero)
        clipsToBounds = true
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    override var isFlipped: Bool { true }
    override var isOpaque: Bool { true }
    override var acceptsFirstResponder: Bool { true }
    override var canBecomeKeyView: Bool { true }

    private var currentSheet: FlowSheet? {
        state.sheet(for: pane)
    }

    private var isPaneFocused: Bool {
        (!state.isSplitView) || (state.focusedPane == pane)
    }

    private var paneSelection: CellRange {
        get { (pane == .right && state.isSplitView) ? state.rightSelection : state.leftSelection }
        set {
            if pane == .right && state.isSplitView {
                state.rightSelection = newValue
            } else {
                state.leftSelection = newValue
            }
            broadcastCursorPresence(isEditing: editingCoord != nil)
            needsDisplay = true
        }
    }

    private var effectiveSelection: CellRange {
        let raw = paneSelection
        guard !layout.columns.isEmpty else { return raw }
        let startCol = layout.clampToEditableCol(raw.start.col) ?? raw.start.col
        let endCol = layout.clampToEditableCol(raw.end.col) ?? raw.end.col
        return CellRange(
            start: CellCoord(row: max(0, raw.start.row), col: startCol),
            end: CellCoord(row: max(0, raw.end.row), col: endCol)
        )
    }

    func updateLayout(_ newLayout: FlowGridLayout) {
        self.layout = newLayout
        if let editCoord = editingCoord, let rect = layout.cellRect(row: editCoord.row, visualCol: editCoord.col) {
            editorContainer?.frame.origin = rect.origin
            editorContainer?.frame.size.width = rect.width
            editorContainer?.updateHeightToFitText()
        }
    }

    func selectColumnFromHeader(_ visualCol: Int) {
        focusThisPane()
        commitActiveEditorIfNeeded()
        guard visualCol >= 0, visualCol < layout.columns.count, layout.columns[visualCol].isEditable else { return }
        let coord = CellCoord(row: 0, col: visualCol)
        paneSelection = CellRange(single: coord)
        scrollCellToVisible(coord)
    }

    private func focusThisPane() {
        if state.isSplitView && state.focusedPane != pane {
            state.focusedPane = pane
        }
        window?.makeFirstResponder(self)
    }

    // MARK: - Tracking Area & Hover Tooltips

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        if let existing = hoverTrackingArea {
            removeTrackingArea(existing)
        }
        let area = NSTrackingArea(
            rect: .zero,
            options: [.mouseMoved, .mouseEnteredAndExited, .activeInKeyWindow, .inVisibleRect],
            owner: self,
            userInfo: nil
        )
        addTrackingArea(area)
        hoverTrackingArea = area
    }

    override func mouseExited(with event: NSEvent) {
        toolTip = nil
    }

    override func mouseMoved(with event: NSEvent) {
        guard state.config.tooltips, let sheet = currentSheet else {
            if toolTip != nil { toolTip = nil }
            return
        }
        let point = convert(event.locationInWindow, from: nil)
        guard let row = layout.rowIndex(atY: point.y),
              let col = layout.colIndex(atX: point.x),
              col < layout.columns.count,
              let dataCol = layout.columns[col].dataIndex
        else {
            if toolTip != nil { toolTip = nil }
            return
        }

        let meta = sheet.cellMeta(at: row, col: dataCol)
        var parts: [String] = []
        if let source = meta.source {
            let trimmedTitle = source.title?.trimmingCharacters(in: .whitespacesAndNewlines)
            let label = (trimmedTitle?.isEmpty == false) ? trimmedTitle! : "CardMirror"
            parts.append("Source: \(label)")
        }
        if let locker = state.visiblePeerPresences.first(where: {
            $0.sheetId == sheet.id && $0.coord == CellCoord(row: row, col: dataCol) && $0.isEditing
        }) {
            parts.append("\(locker.displayName) is editing")
        }
        let nextTip = parts.isEmpty ? nil : parts.joined(separator: " · ")
        if toolTip != nextTip {
            toolTip = nextTip
        }
    }

    // MARK: - High-Speed Direct Virtualized Drawing

    override func draw(_ dirtyRect: NSRect) {
        let dirtyRect = dirtyRect.intersection(bounds)
        guard !dirtyRect.isEmpty else { return }

        drawCallCount += 1
        lastDirtyRect = dirtyRect
        // Opaque canvas background for maximum compositor throughput & crisp LCD text.
        NSColor.textBackgroundColor.setFill()
        dirtyRect.fill()

        guard let sheet = currentSheet,
              let rowRange = layout.visibleRowRange(in: dirtyRect),
              let colRange = layout.visibleColRange(in: dirtyRect)
        else { return }

        let scale = window?.backingScaleFactor ?? 2.0
        let hairline = 1.0 / scale
        let z = layout.zoom
        let cols = layout.columns
        let gutterW = layout.rowGutterWidth
        let sel = effectiveSelection

        // Pass 1a: Inert spacer hatching and explicit user highlight fills (uniform cell canvas background).
        for c in colRange {
            let col = cols[c]
            let colX = layout.columnOrigins[c]
            let colW = layout.columnWidths[c]
            let colDirty = NSRect(x: colX, y: dirtyRect.minY, width: colW, height: dirtyRect.height)

            if col.isSpacer {
                drawViewportBoundedSpacerHatch(in: colDirty, spacing: max(6, round(8 * z)))
                continue
            }

            guard let dataCol = col.dataIndex else { continue }
            for r in rowRange {
                let meta = sheet.cellMeta(at: r, col: dataCol)
                if meta.highlight == true {
                    let cellRect = NSRect(x: colX, y: layout.rowOrigins[r], width: colW, height: layout.rowHeights[r])
                    let insetRect = cellRect.insetBy(dx: 2, dy: 1.5)
                    let path = NSBezierPath(roundedRect: insetRect, xRadius: 3 * z, yRadius: 3 * z)
                    AppTheme.highlightFillNSColor.setFill()
                    path.fill()
                }
            }
        }

        // Pass 1b: Clean row-number gutter (0..<gutterW) matching the uniform canvas surface.
        if dirtyRect.minX < gutterW {
            let gutterDirty = NSRect(x: 0, y: dirtyRect.minY, width: gutterW, height: dirtyRect.height)
            NSColor.textBackgroundColor.setFill()
            gutterDirty.fill()

            let gutterPara = NSMutableParagraphStyle()
            gutterPara.alignment = .center
            let numFont = NSFont.monospacedDigitSystemFont(ofSize: max(9.5, round(10.5 * z)), weight: .regular)
            let activeNumFont = NSFont.monospacedDigitSystemFont(ofSize: max(9.5, round(10.5 * z)), weight: .semibold)

            for r in rowRange {
                let rowY = layout.rowOrigins[r]
                let rowH = layout.rowHeights[r]
                let isSelectedRow = (r >= sel.minRow && r <= sel.maxRow)
                if isSelectedRow {
                    NSColor.controlAccentColor.withAlphaComponent(isPaneFocused ? 0.10 : 0.04).setFill()
                    NSRect(x: 0, y: rowY, width: gutterW - hairline, height: rowH).fill()
                }
                let attrs: [NSAttributedString.Key: Any] = [
                    .font: isSelectedRow ? activeNumFont : numFont,
                    .foregroundColor: isSelectedRow ? NSColor.controlAccentColor : NSColor.tertiaryLabelColor,
                    .paragraphStyle: gutterPara,
                ]
                let label = "\(r + 1)"
                let size = (label as NSString).size(withAttributes: attrs)
                let textY = rowY + floor((min(rowH, layout.minRowHeight) - size.height) * 0.5)
                (label as NSString).draw(
                    in: NSRect(x: 0, y: textY, width: gutterW - 1, height: size.height),
                    withAttributes: attrs
                )
            }

            NSColor.separatorColor.withAlphaComponent(0.45).setFill()
            NSRect(x: gutterW - hairline, y: dirtyRect.minY, width: hairline, height: dirtyRect.height).fill()
        }

        // Pass 2: Refined, low-contrast physical hairline grid borders (Apple Numbers / HIG aesthetic).
        let hLineColor = NSColor.separatorColor.withAlphaComponent(0.26)
        hLineColor.setFill()
        let lineMinX = max(0, dirtyRect.minX)
        let lineWidth = min(layout.totalWidth, dirtyRect.maxX) - lineMinX
        if lineWidth > 0 {
            for r in rowRange {
                let bottomY = layout.rowOrigins[r] + layout.rowHeights[r] - hairline
                NSRect(x: lineMinX, y: bottomY, width: lineWidth, height: hairline).fill()
            }
        }

        for c in colRange {
            let col = cols[c]
            let rightX = layout.columnOrigins[c] + layout.columnWidths[c] - hairline
            let isStrongBoundary: Bool
            if case .cx(_, _, let isRight, _) = col.kind {
                isStrongBoundary = isRight
            } else {
                isStrongBoundary = false
            }
            NSColor.separatorColor.withAlphaComponent(isStrongBoundary ? 0.52 : 0.34).setFill()
            NSRect(x: rightX, y: dirtyRect.minY, width: hairline, height: dirtyRect.height).fill()
        }

        // Pass 3: Cell semantic decorations (group, source, card, extended, kicked) & wrapped text.
        let paragraph = FlowGridLayout.makeCellParagraphStyle(zoom: z)
        let regularFont = AppTheme.gridFont(name: state.config.flowFont, size: layout.baseFontSize, bold: false)
        let boldFont = AppTheme.gridFont(name: state.config.flowFont, size: layout.baseFontSize, bold: true)

        for c in colRange {
            let col = cols[c]
            guard let dataCol = col.dataIndex else { continue }
            let colX = layout.columnOrigins[c]
            let colW = layout.columnWidths[c]
            let sideColor = col.side.map { AppTheme.sideNSColor($0, config: state.config) }
            let baseTextColor = sideColor ?? NSColor.labelColor
            let accentColor = sideColor ?? NSColor.controlAccentColor

            for r in rowRange {
                let cellRect = NSRect(x: colX, y: layout.rowOrigins[r], width: colW, height: layout.rowHeights[r])
                let meta = sheet.cellMeta(at: r, col: dataCol)
                let text = sheet.text(at: r, col: dataCol)
                let isBeingEdited = (editingCoord == CellCoord(row: r, col: c))

                // 3a. Group rail (3pt vertical left accent rail seamlessly connecting contiguous rows).
                if meta.group == true {
                    let prevGrouped = r > 0 && sheet.cellMeta(at: r - 1, col: dataCol).group == true
                    let nextGrouped = sheet.cellMeta(at: r + 1, col: dataCol).group == true
                    let topInset: CGFloat = prevGrouped ? 0 : round(3 * z)
                    let bottomInset: CGFloat = nextGrouped ? 0 : round(3 * z)
                    let railRect = NSRect(
                        x: cellRect.minX + 1.5,
                        y: cellRect.minY + topInset,
                        width: 3.0,
                        height: max(2, cellRect.height - topInset - bottomInset)
                    )
                    accentColor.withAlphaComponent(0.88).setFill()
                    if prevGrouped && nextGrouped {
                        railRect.fill()
                    } else {
                        NSBezierPath(roundedRect: railRect, xRadius: 1.5, yRadius: 1.5).fill()
                    }
                }

                // 3b. CardMirror provenance rail tick (2.5pt purple/indigo left rail).
                if meta.source != nil {
                    let railX = cellRect.minX + (meta.group == true ? 5.5 : 1.5)
                    let insetY = round(4 * z)
                    let tickRect = NSRect(
                        x: railX,
                        y: cellRect.minY + insetY,
                        width: 2.5,
                        height: max(4, cellRect.height - insetY * 2)
                    )
                    AppTheme.provenanceRailNSColor.setFill()
                    NSBezierPath(roundedRect: tickRect, xRadius: 1.25, yRadius: 1.25).fill()
                }

                // 3c. Card bottom accent border (2pt) + top-right pill indicator.
                var badgeRightEdge = cellRect.maxX - round(5 * z)
                if meta.card == true {
                    let insetX = round(4 * z)
                    let barRect = NSRect(
                        x: cellRect.minX + insetX,
                        y: cellRect.maxY - 2.5,
                        width: max(0, cellRect.width - insetX * 2),
                        height: 2.0
                    )
                    accentColor.setFill()
                    NSBezierPath(roundedRect: barRect, xRadius: 1.0, yRadius: 1.0).fill()

                    let pillW = round(14 * z)
                    let pillH = round(13 * z)
                    let pillRect = NSRect(
                        x: badgeRightEdge - pillW,
                        y: cellRect.minY + round(4 * z),
                        width: pillW,
                        height: pillH
                    )
                    drawCardBadge(in: pillRect, color: accentColor, zoom: z)
                    badgeRightEdge = pillRect.minX - round(3 * z)
                }

                // 3d. Extended green `↗` badge pill in top-right (metadata-only).
                if meta.extended == true {
                    let pillW = round(15 * z)
                    let pillH = round(13 * z)
                    let pillRect = NSRect(
                        x: badgeRightEdge - pillW,
                        y: cellRect.minY + round(4 * z),
                        width: pillW,
                        height: pillH
                    )
                    drawExtendedBadge(in: pillRect, zoom: z)
                }

                // 3e. Kicked diagonal slash across cell.
                if meta.kicked == true {
                    let slash = NSBezierPath()
                    slash.lineWidth = 1.0
                    slash.move(to: NSPoint(x: cellRect.minX + 3, y: cellRect.maxY - 3))
                    slash.line(to: NSPoint(x: cellRect.maxX - 3, y: cellRect.minY + 3))
                    NSColor.secondaryLabelColor.withAlphaComponent(0.28).setStroke()
                    slash.stroke()
                }

                // 3f. Wrapped cell text (skip when inline editor covers this cell).
                if !text.isEmpty && !isBeingEdited {
                    let isBold = (meta.bold == true) || state.config.boldCells
                    let isKicked = (meta.kicked == true)
                    let leftExtra: CGFloat = (meta.group == true || meta.source != nil) ? round(4 * z) : 0
                    let rightExtra: CGFloat = (meta.card == true || meta.extended == true) ? round(18 * z) : 0
                    let textRect = NSRect(
                        x: cellRect.minX + layout.cellPaddingX + leftExtra,
                        y: cellRect.minY + layout.cellPaddingY,
                        width: max(8, cellRect.width - layout.cellPaddingX * 2 - leftExtra - rightExtra),
                        height: max(8, cellRect.height - layout.cellPaddingY * 2)
                    )

                    var attrs: [NSAttributedString.Key: Any] = [
                        .font: isBold ? boldFont : regularFont,
                        .foregroundColor: isKicked ? baseTextColor.withAlphaComponent(0.45) : baseTextColor,
                        .paragraphStyle: paragraph,
                    ]
                    if isKicked {
                        attrs[.strikethroughStyle] = NSUnderlineStyle.single.rawValue
                        attrs[.strikethroughColor] = baseTextColor.withAlphaComponent(0.55)
                    }
                    (text as NSString).draw(
                        with: textRect,
                        options: [.usesLineFragmentOrigin, .usesFontLeading, .truncatesLastVisibleLine],
                        attributes: attrs,
                        context: nil
                    )
                }
            }
        }

        // Pass 4: Live collaboration peer cursors & soft-lock tints.
        drawPeerPresences(for: sheet, in: dirtyRect, zoom: z)

        // Pass 5: Active selection outline & multi-cell translucent fill.
        drawSelection(in: dirtyRect, zoom: z)

        // Pass 6: Modal Block Move highlight outline.
        if let move = state.activeBlockMove, move.sheetId == sheet.id, isPaneFocused {
            drawBlockMoveOverlay(move, in: dirtyRect)
        }
    }

    private func drawCardBadge(in rect: NSRect, color: NSColor, zoom z: CGFloat) {
        let bg = NSBezierPath(roundedRect: rect, xRadius: 3 * z, yRadius: 3 * z)
        color.withAlphaComponent(0.14).setFill()
        bg.fill()
        color.withAlphaComponent(0.45).setStroke()
        bg.lineWidth = 0.75
        bg.stroke()

        // Mini document lines inside badge.
        let linePath = NSBezierPath()
        linePath.lineWidth = max(0.85, 0.9 * z)
        let x0 = rect.minX + rect.width * 0.24
        let x1 = rect.maxX - rect.width * 0.24
        let y1 = rect.minY + rect.height * 0.36
        let y2 = rect.minY + rect.height * 0.64
        linePath.move(to: NSPoint(x: x0, y: y1))
        linePath.line(to: NSPoint(x: x1, y: y1))
        linePath.move(to: NSPoint(x: x0, y: y2))
        linePath.line(to: NSPoint(x: x0 + (x1 - x0) * 0.72, y: y2))
        color.withAlphaComponent(0.9).setStroke()
        linePath.stroke()
    }

    private func drawExtendedBadge(in rect: NSRect, zoom z: CGFloat) {
        let color = AppTheme.extendedBadgeNSColor
        let bg = NSBezierPath(roundedRect: rect, xRadius: 3 * z, yRadius: 3 * z)
        color.withAlphaComponent(0.16).setFill()
        bg.fill()
        color.withAlphaComponent(0.55).setStroke()
        bg.lineWidth = 0.75
        bg.stroke()

        let para = NSMutableParagraphStyle()
        para.alignment = .center
        let font = NSFont.systemFont(ofSize: max(8.5, round(9.5 * z)), weight: .bold)
        let attrs: [NSAttributedString.Key: Any] = [
            .font: font,
            .foregroundColor: color,
            .paragraphStyle: para,
        ]
        let glyph = "↗" as NSString
        let sz = glyph.size(withAttributes: attrs)
        glyph.draw(
            in: NSRect(
                x: rect.minX,
                y: rect.minY + floor((rect.height - sz.height) * 0.5),
                width: rect.width,
                height: sz.height
            ),
            withAttributes: attrs
        )
    }

    private func drawPeerPresences(for sheet: FlowSheet, in dirtyRect: NSRect, zoom z: CGFloat) {
        let peers = state.visiblePeerPresences.filter { $0.sheetId == sheet.id }
        guard !peers.isEmpty else { return }

        let tagFont = NSFont.systemFont(ofSize: max(9, round(10 * z)), weight: .semibold)
        for peer in peers {
            guard let dataCoord = peer.coord,
                  let visCol = layout.visualColumn(forDataCol: dataCoord.col),
                  let cellRect = layout.cellRect(row: dataCoord.row, visualCol: visCol)
            else { continue }

            let expanded = cellRect.insetBy(dx: -4, dy: -22)
            if !expanded.intersects(dirtyRect) { continue }

            let color = AppTheme.peerColor(for: peer.endpointId)
            if peer.isEditing {
                color.withAlphaComponent(0.14).setFill()
                cellRect.fill()
            }

            let borderPath = NSBezierPath(roundedRect: cellRect.insetBy(dx: 1, dy: 1), xRadius: 2.5, yRadius: 2.5)
            borderPath.lineWidth = 2.0
            if peer.role == .viewer {
                let dash: [CGFloat] = [4, 3]
                borderPath.setLineDash(dash, count: 2, phase: 0)
            }
            color.setStroke()
            borderPath.stroke()

            // Compact floating name tag pill.
            let label = peer.isEditing ? "\(peer.displayName) ✎" : peer.displayName
            let attrs: [NSAttributedString.Key: Any] = [
                .font: tagFont,
                .foregroundColor: NSColor.white,
            ]
            let textSize = (label as NSString).size(withAttributes: attrs)
            let pillW = min(max(36, ceil(textSize.width) + 10), max(60, cellRect.width))
            let pillH = ceil(textSize.height) + 4
            let pillY = cellRect.minY >= pillH + 2 ? (cellRect.minY - pillH - 1) : (cellRect.minY + 2)
            let pillRect = NSRect(x: cellRect.minX + 1, y: pillY, width: pillW, height: pillH)

            let pillPath = NSBezierPath(roundedRect: pillRect, xRadius: 4, yRadius: 4)
            color.setFill()
            pillPath.fill()

            let drawRect = NSRect(
                x: pillRect.minX + 5,
                y: pillRect.minY + 2,
                width: max(0, pillRect.width - 10),
                height: textSize.height
            )
            (label as NSString).draw(
                with: drawRect,
                options: [.truncatesLastVisibleLine, .usesLineFragmentOrigin],
                attributes: attrs,
                context: nil
            )
        }
    }

    private func drawSelection(in dirtyRect: NSRect, zoom z: CGFloat) {
        let sel = effectiveSelection
        // Avoid double-bordering when the inline editor already frames this exact cell.
        if let editing = editingCoord, sel.isSingleCell, sel.start == editing {
            return
        }
        guard let selRect = layout.rangeRect(for: sel),
              selRect.insetBy(dx: -4, dy: -4).intersects(dirtyRect)
        else { return }

        let scale = window?.backingScaleFactor ?? 2.0
        let hairline = 1.0 / scale
        let accent = isPaneFocused
            ? NSColor.controlAccentColor
            : NSColor.secondaryLabelColor.withAlphaComponent(0.50)

        if !sel.isSingleCell {
            accent.withAlphaComponent(isPaneFocused ? 0.11 : 0.05).setFill()
            selRect.fill()
        } else {
            accent.withAlphaComponent(isPaneFocused ? 0.045 : 0.02).setFill()
            selRect.fill()

            // When the sheet is completely blank and this cell is not being edited, show an inline hint.
            if editingCoord == nil,
               let sheet = currentSheet,
               sheet.data.allSatisfy({ row in row.allSatisfy({ ($0 ?? "").isEmpty }) }),
               sel.start.col < layout.columns.count,
               layout.columns[sel.start.col].isEditable {
                let para = NSMutableParagraphStyle()
                para.alignment = .left
                para.lineBreakMode = .byTruncatingTail
                let attrs: [NSAttributedString.Key: Any] = [
                    .font: NSFont.systemFont(ofSize: max(10, layout.baseFontSize - 0.5), weight: .regular),
                    .foregroundColor: NSColor.placeholderTextColor,
                    .paragraphStyle: para,
                ]
                let hint = "Type to flow…"
                let size = (hint as NSString).size(withAttributes: attrs)
                let hintRect = NSRect(
                    x: selRect.minX + layout.cellPaddingX,
                    y: selRect.minY + floor((selRect.height - size.height) * 0.5),
                    width: max(0, selRect.width - layout.cellPaddingX * 2),
                    height: size.height
                )
                (hint as NSString).draw(in: hintRect, withAttributes: attrs)
            }
        }

        // Single crisp flush border seated directly over the cell's grid hairlines (zero gap / zero double border).
        let lineW: CGFloat = isPaneFocused ? 1.5 : 1.0
        let leftEdge = max(0, selRect.minX - hairline)
        let topEdge = max(0, selRect.minY - hairline)
        let rightEdge = selRect.maxX
        let bottomEdge = selRect.maxY
        let strokeRect = NSRect(
            x: leftEdge + lineW * 0.5,
            y: topEdge + lineW * 0.5,
            width: max(0, (rightEdge - leftEdge) - lineW),
            height: max(0, (bottomEdge - topEdge) - lineW)
        )
        let borderPath = NSBezierPath(rect: strokeRect)
        borderPath.lineWidth = lineW
        accent.setStroke()
        borderPath.stroke()
        _ = z
    }

    private func drawBlockMoveOverlay(_ move: BlockMoveSession, in dirtyRect: NSRect) {
        let visStart = layout.visualColumn(forDataCol: move.currentRange.minCol) ?? move.currentRange.minCol
        let visEnd = layout.visualColumn(forDataCol: move.currentRange.maxCol) ?? move.currentRange.maxCol
        let visualRange = CellRange(
            start: CellCoord(row: move.currentRange.minRow, col: visStart),
            end: CellCoord(row: move.currentRange.maxRow, col: visEnd)
        )
        guard let rect = layout.rangeRect(for: visualRange),
              rect.insetBy(dx: -4, dy: -4).intersects(dirtyRect)
        else { return }

        NSColor.controlAccentColor.withAlphaComponent(0.16).setFill()
        NSBezierPath(roundedRect: rect.insetBy(dx: 1, dy: 1), xRadius: 3, yRadius: 3).fill()

        let dashed = NSBezierPath(roundedRect: rect.insetBy(dx: 1.25, dy: 1.25), xRadius: 3, yRadius: 3)
        dashed.lineWidth = 2.5
        let pattern: [CGFloat] = [6, 4]
        dashed.setLineDash(pattern, count: 2, phase: 0)
        NSColor.controlAccentColor.setStroke()
        dashed.stroke()
    }

    private func drawViewportBoundedSpacerHatch(in rect: NSRect, spacing: CGFloat) {
        NSColor.quaternaryLabelColor.withAlphaComponent(0.08).setFill()
        rect.fill()

        NSGraphicsContext.saveGraphicsState()
        NSBezierPath(rect: rect).addClip()
        let path = NSBezierPath()
        path.lineWidth = 0.75

        // Diagonal lines y - x = c, bounded strictly to `rect` so cost is O(viewportHeight).
        let minOffset = floor((rect.minY - rect.width) / spacing) * spacing
        let maxOffset = rect.maxY + rect.width
        var y = minOffset
        while y < maxOffset {
            path.move(to: NSPoint(x: rect.minX, y: y + rect.width))
            path.line(to: NSPoint(x: rect.maxX, y: y))
            y += spacing
        }
        NSColor.separatorColor.withAlphaComponent(0.26).setStroke()
        path.stroke()
        NSGraphicsContext.restoreGraphicsState()
    }

    // MARK: - Scroll Helper

    private func scrollCellToVisible(_ coord: CellCoord) {
        if coord.row >= layout.rowCount - 4 {
            onRequireMoreRows?(coord.row + 12)
        }
        guard let rect = layout.cellRect(row: coord.row, visualCol: coord.col) else { return }
        _ = scrollToVisible(rect.insetBy(dx: -12, dy: -12))
    }

    // MARK: - Inline Cell Editor Lifecycle

    func openEditorForNumberArg(coord: CellCoord, caretOffset: Int) {
        focusThisPane()
        commitActiveEditorIfNeeded()
        guard let sheet = currentSheet,
              coord.col >= 0, coord.col < layout.columns.count,
              let dataCol = layout.columns[coord.col].dataIndex
        else { return }

        paneSelection = CellRange(single: coord)
        scrollCellToVisible(coord)
        let text = sheet.text(at: coord.row, col: dataCol)
        openInlineEditor(at: coord, overrideText: text, caretCharacterOffset: caretOffset)
    }

    private func openInlineEditor(
        at coord: CellCoord,
        initialTypedText: String? = nil,
        overrideText: String? = nil,
        caretCharacterOffset: Int? = nil
    ) {
        guard !state.isViewer else {
            state.showToast("Read-only viewer cannot edit this shared round.")
            return
        }
        guard let sheet = currentSheet,
              coord.col >= 0, coord.col < layout.columns.count,
              let dataCol = layout.columns[coord.col].dataIndex
        else { return }

        if coord.row >= layout.rowCount - 2 {
            onRequireMoreRows?(coord.row + 12)
        }
        guard let cellRect = layout.cellRect(row: coord.row, visualCol: coord.col) else { return }

        // Soft-lock warning (§8.3)
        if let locker = state.collabManager.softLockOwner(sheetId: sheet.id, coord: CellCoord(row: coord.row, col: dataCol)) {
            state.showToast("\(locker.displayName) is currently editing this cell.")
        }

        commitActiveEditorIfNeeded()
        scrollCellToVisible(coord)

        let existingText = sheet.text(at: coord.row, col: dataCol)
        let meta = sheet.cellMeta(at: coord.row, col: dataCol)
        let col = layout.columns[coord.col]
        let sideColor = col.side.map { AppTheme.sideNSColor($0, config: state.config) } ?? NSColor.labelColor
        let isBold = (meta.bold == true) || state.config.boldCells
        let font = AppTheme.gridFont(name: state.config.flowFont, size: layout.baseFontSize, bold: isBold)
        let paragraph = FlowGridLayout.makeCellParagraphStyle(zoom: layout.zoom)

        let startingText: String
        if let overrideText {
            startingText = overrideText
        } else if let typed = initialTypedText {
            if state.config.appendEdit && !existingText.isEmpty {
                startingText = existingText + typed
            } else {
                startingText = typed
            }
        } else {
            startingText = existingText
        }

        let container = CellInlineEditorContainerView(
            frame: cellRect,
            font: font,
            textColor: sideColor,
            paragraphStyle: paragraph,
            padX: layout.cellPaddingX,
            padY: layout.cellPaddingY
        )
        container.textView.string = startingText
        container.textView.delegate = self
        container.textView.onInterceptKeyDown = { [weak self] event in
            self?.handleEditorKeyDown(event) ?? false
        }

        addSubview(container)
        editorContainer = container
        editingCoord = coord

        container.updateHeightToFitText()
        window?.makeFirstResponder(container.textView)

        // Position caret accurately (converting Swift Character offset -> UTF-16 NSRange).
        if let charOffset = caretCharacterOffset {
            let clamped = max(0, min(startingText.count, charOffset))
            let endIndex = startingText.index(startingText.startIndex, offsetBy: clamped)
            let utf16Len = NSRange(startingText.startIndex..<endIndex, in: startingText).length
            container.textView.setSelectedRange(NSRange(location: utf16Len, length: 0))
        } else {
            let endLoc = (startingText as NSString).length
            container.textView.setSelectedRange(NSRange(location: endLoc, length: 0))
        }

        broadcastCursorPresence(isEditing: true)
        needsDisplay = true
    }

    func commitActiveEditorIfNeeded() {
        guard !isClosingEditor,
              let container = editorContainer,
              let coord = editingCoord
        else { return }

        isClosingEditor = true
        let newText = container.textView.string
        container.textView.delegate = nil
        container.removeFromSuperview()
        editorContainer = nil
        editingCoord = nil
        isClosingEditor = false

        state.commitCellEdit(pane: pane, visualRow: coord.row, visualCol: coord.col, newText: newText)
        broadcastCursorPresence(isEditing: false)
        needsDisplay = true
    }

    private func cancelActiveEditor() {
        guard !isClosingEditor, let container = editorContainer else { return }
        isClosingEditor = true
        container.textView.delegate = nil
        container.removeFromSuperview()
        editorContainer = nil
        editingCoord = nil
        isClosingEditor = false

        window?.makeFirstResponder(self)
        broadcastCursorPresence(isEditing: false)
        needsDisplay = true
    }

    // MARK: - NSTextViewDelegate

    func textDidChange(_ notification: Notification) {
        editorContainer?.updateHeightToFitText()
    }

    func textDidEndEditing(_ notification: Notification) {
        if !isClosingEditor {
            commitActiveEditorIfNeeded()
        }
    }

    private func handleEditorKeyDown(_ event: NSEvent) -> Bool {
        guard let coord = editingCoord, let container = editorContainer else { return false }

        let flags = event.modifierFlags.intersection(.deviceIndependentFlagsMask)
        let hasCmd = flags.contains(.command)
        let hasCtrl = flags.contains(.control)
        let hasOpt = flags.contains(.option)
        let hasShift = flags.contains(.shift)
        let keyCode = event.keyCode

        // Escape cancels without saving.
        if keyCode == 53 && !hasCmd && !hasCtrl && !hasOpt {
            cancelActiveEditor()
            return true
        }

        // Option+Enter inserts a newline inside the cell.
        if (keyCode == 36 || keyCode == 76) && hasOpt && !hasCmd && !hasCtrl {
            container.textView.insertNewlineIgnoringFieldEditor(nil)
            container.updateHeightToFitText()
            return true
        }

        // Enter / Shift+Enter commits and advances (CX alternating when configured, otherwise vertical).
        if (keyCode == 36 || keyCode == 76) && !hasCmd && !hasCtrl && !hasOpt {
            commitActiveEditorIfNeeded()
            let nextCoord = nextCoordinateAfterEnter(from: coord, reverse: hasShift)
            paneSelection = CellRange(single: nextCoord)
            scrollCellToVisible(nextCoord)
            window?.makeFirstResponder(self)
            return true
        }

        // Tab / Shift+Tab commits and advances right/left staying inside the grid.
        if keyCode == 48 && !hasCmd && !hasCtrl && !hasOpt {
            commitActiveEditorIfNeeded()
            let dir: MoveDirection = hasShift ? .left : .right
            let nextCoord = GridEngine.move(from: coord, direction: dir, rowCount: layout.rowCount, columns: layout.columns)
            paneSelection = CellRange(single: nextCoord)
            scrollCellToVisible(nextCoord)
            window?.makeFirstResponder(self)
            return true
        }

        // Allow app keymap commands while editing (per §4: active cell editor permits GRID_SCOPED commands),
        // while preserving standard text-editing shortcuts (⌘A/C/V/X/Z/⇧Z).
        if (hasCmd || hasCtrl) && !isStandardTextEditShortcut(event) {
            if let chord = makeKeyChord(from: event), let cmd = resolveCommand(for: chord) {
                if cmd == .editUndo || cmd == .editRedo {
                    return false
                }
                if cmd == .cellNumberArg {
                    handleNumberArgWhileEditing(coord: coord, textView: container.textView)
                    return true
                }
                commitActiveEditorIfNeeded()
                window?.makeFirstResponder(self)
                state.execute(command: cmd)
                return true
            }
        }

        return false
    }

    private func handleNumberArgWhileEditing(coord: CellCoord, textView: FlowCellTextView) {
        let currentText = textView.string
        let selectedUTF16 = textView.selectedRange().location
        let existingCaretCharOffset: Int
        if let range = Range(NSRange(location: 0, length: min(selectedUTF16, (currentText as NSString).length)), in: currentText) {
            existingCaretCharOffset = currentText[range].count
        } else {
            existingCaretCharOffset = currentText.count
        }

        commitActiveEditorIfNeeded()
        guard let sheet = currentSheet,
              coord.col < layout.columns.count,
              let dataCol = layout.columns[coord.col].dataIndex
        else { return }
        let speechShort = layout.columns[coord.col].header.isEmpty ? "Arg" : layout.columns[coord.col].header

        var resultingCaret = 0
        state.withMutableActiveSheet(label: "Number argument", pane: pane) { mutableSheet, _, _ in
            let res = GridEngine.numberArgument(
                sheet: &mutableSheet,
                row: coord.row,
                col: dataCol,
                speechShort: speechShort,
                template: state.config.argMarker,
                existingCaretOffset: existingCaretCharOffset
            )
            resultingCaret = res.caretOffset
            return true
        }
        state.pendingNumberArgEdit = (sheet.id, coord, resultingCaret)
    }

    private func isStandardTextEditShortcut(_ event: NSEvent) -> Bool {
        let flags = event.modifierFlags.intersection(.deviceIndependentFlagsMask)
        guard flags.contains(.command), !flags.contains(.control), !flags.contains(.option) else { return false }
        let ch = event.charactersIgnoringModifiers?.lowercased() ?? ""
        if ["a", "c", "v", "x", "z"].contains(ch) {
            return true
        }
        // Standard Cmd+Left/Right/Up/Down/Backspace text navigation inside NSTextView.
        return [123, 124, 125, 126, 51, 117].contains(event.keyCode)
    }

    private func nextCoordinateAfterEnter(from coord: CellCoord, reverse: Bool) -> CellCoord {
        guard let sheet = currentSheet else {
            return CellCoord(row: reverse ? max(0, coord.row - 1) : coord.row + 1, col: coord.col)
        }
        if sheet.isCrossEx && state.config.cxEnterAlternates {
            let cxCount = layout.columns.reduce(0) { count, col in
                if case .cx = col.kind { return count + 1 }
                return count
            }
            let next = GridEngine.cxEnterStep(
                from: coord,
                reverse: reverse,
                cxColumnCount: cxCount,
                maxRow: nil
            )
            if next.row >= layout.rowCount - 4 {
                onRequireMoreRows?(next.row + 12)
            }
            return next
        } else {
            let nextRow = reverse ? max(0, coord.row - 1) : coord.row + 1
            if nextRow >= layout.rowCount - 4 {
                onRequireMoreRows?(nextRow + 12)
            }
            return CellCoord(row: nextRow, col: coord.col)
        }
    }

    // MARK: - Keyboard Handling (Navigation, Block Move, Clipboard, Keymap)

    override func keyDown(with event: NSEvent) {
        if state.isRecordingShortcut {
            super.keyDown(with: event)
            return
        }

        let flags = event.modifierFlags.intersection(.deviceIndependentFlagsMask)
        let hasCmd = flags.contains(.command)
        let hasCtrl = flags.contains(.control)
        let hasOpt = flags.contains(.option)
        let hasShift = flags.contains(.shift)
        let keyCode = event.keyCode

        // 1. Modal Block Move handling (§2.2)
        if let move = state.activeBlockMove, let sheet = currentSheet, move.sheetId == sheet.id {
            if keyCode == 126 { // Up
                state.stepBlockMove(delta: -1, smartJump: hasCmd)
                scrollCellToVisible(CellCoord(row: state.activeBlockMove?.currentRange.minRow ?? move.currentRange.minRow, col: effectiveSelection.minCol))
                return
            }
            if keyCode == 125 { // Down
                state.stepBlockMove(delta: 1, smartJump: hasCmd)
                scrollCellToVisible(CellCoord(row: state.activeBlockMove?.currentRange.maxRow ?? move.currentRange.maxRow, col: effectiveSelection.minCol))
                return
            }
            if keyCode == 36 || keyCode == 76 { // Return / Enter
                state.commitBlockMove()
                return
            }
            if keyCode == 53 { // Escape
                state.cancelBlockMove()
                return
            }
            if let chord = makeKeyChord(from: event), resolveCommand(for: chord) == .cellMove {
                state.commitBlockMove()
                return
            }
            return
        }

        // 2. OS-reserved clipboard & Select-All shortcuts
        if hasCmd && !hasCtrl && !hasOpt && !hasShift {
            let lower = event.charactersIgnoringModifiers?.lowercased() ?? ""
            switch lower {
            case "c":
                performCopy()
                return
            case "x":
                performCut()
                return
            case "v":
                performPaste()
                return
            case "a":
                performSelectAll()
                return
            default:
                break
            }
        }

        // 3. Configurable App Keybindings (`KeyChord` + `state.effectiveKeymap`)
        if hasCmd || hasCtrl || hasOpt || isFunctionKeyCode(keyCode) {
            if let chord = makeKeyChord(from: event), let cmd = resolveCommand(for: chord) {
                state.execute(command: cmd)
                return
            }
        }

        // 4. Directional Arrow Navigation (+ Shift range select, + ⌘ Excel smart jump)
        if let dir = arrowDirection(for: keyCode), !hasCtrl && !hasOpt {
            handleArrowKey(direction: dir, extendSelection: hasShift, smartJump: hasCmd)
            return
        }

        // 5. Tab / Shift+Tab stays inside the grid (§2.1)
        if keyCode == 48 && !hasCmd && !hasCtrl && !hasOpt {
            let sel = effectiveSelection
            let dir: MoveDirection = hasShift ? .left : .right
            let target = GridEngine.move(from: sel.start, direction: dir, rowCount: layout.rowCount, columns: layout.columns)
            paneSelection = CellRange(single: target)
            scrollCellToVisible(target)
            return
        }

        // 6. Enter / F2 opens inline editor
        if ((keyCode == 36 || keyCode == 76) || keyCode == 120) && !hasCmd && !hasCtrl && !hasOpt {
            openInlineEditor(at: effectiveSelection.topLeft)
            return
        }

        // 7. Delete / Backspace clears selected cells (§2.1, §2.2)
        if (keyCode == 51 || keyCode == 117) && !hasCmd && !hasCtrl && !hasOpt {
            clearSelectedCells()
            return
        }

        // 8. Escape collapses multi-cell selection to its anchor cell
        if keyCode == 53 && !hasCmd && !hasCtrl && !hasOpt {
            let sel = effectiveSelection
            if !sel.isSingleCell {
                paneSelection = CellRange(single: sel.start)
            }
            return
        }

        // 9. Printable character immediately opens inline editor (respecting `config.appendEdit`)
        if !hasCmd && !hasCtrl, let chars = event.characters, isPrintableInput(chars) {
            openInlineEditor(at: effectiveSelection.topLeft, initialTypedText: chars)
            return
        }

        super.keyDown(with: event)
    }

    private func handleArrowKey(direction: MoveDirection, extendSelection: Bool, smartJump: Bool) {
        guard let sheet = currentSheet else { return }
        let sel = effectiveSelection
        let origin = extendSelection ? sel.end : sel.start

        // Allow continuous downward flowing past the current virtual bottom.
        if direction == .down && origin.row >= layout.rowCount - 2 {
            onRequireMoreRows?(origin.row + 14)
        }

        let target: CellCoord
        if smartJump {
            target = GridEngine.smartJump(
                sheet: sheet,
                from: origin,
                direction: direction,
                rowCount: layout.rowCount,
                columns: layout.columns
            )
        } else {
            target = GridEngine.move(
                from: origin,
                direction: direction,
                rowCount: layout.rowCount,
                columns: layout.columns
            )
        }

        if extendSelection {
            paneSelection = CellRange(start: sel.start, end: target)
        } else {
            paneSelection = CellRange(single: target)
        }
        scrollCellToVisible(target)
    }

    private func clearSelectedCells() {
        guard !state.isViewer else {
            state.showToast("Read-only viewer cannot edit this shared round.")
            return
        }
        state.withMutableActiveSheet(label: "Clear cells", pane: pane) { sheet, cols, sel in
            guard let dataRange = state.dataRange(for: sel, cols: cols) else { return false }
            GridEngine.clearRange(sheet: &sheet, range: dataRange, isCut: false)
            return true
        }
    }

    // MARK: - First Responder Clipboard & Select All Actions

    @objc func copy(_ sender: Any?) {
        performCopy()
    }

    @objc func cut(_ sender: Any?) {
        performCut()
    }

    @objc func paste(_ sender: Any?) {
        performPaste()
    }

    @objc override func selectAll(_ sender: Any?) {
        performSelectAll()
    }

    func performCopy() {
        guard let sheet = currentSheet,
              let dataRange = state.dataRange(for: effectiveSelection, cols: layout.columns)
        else { return }
        let payload = GridEngine.copy(sheet: sheet, range: dataRange)
        state.clipboard.storeInternal(payload)
        let pb = NSPasteboard.general
        pb.clearContents()
        pb.setString(payload.plainText, forType: .string)
    }

    func performCut() {
        guard !state.isViewer else {
            state.showToast("Read-only viewer cannot edit this shared round.")
            return
        }
        var cutPayload: GridClipboardPayload?
        state.withMutableActiveSheet(label: "Cut cells", pane: pane) { sheet, cols, sel in
            guard let dataRange = state.dataRange(for: sel, cols: cols) else { return false }
            cutPayload = GridEngine.cut(sheet: &sheet, range: dataRange)
            return true
        }
        if let payload = cutPayload {
            state.clipboard.storeInternal(payload)
            let pb = NSPasteboard.general
            pb.clearContents()
            pb.setString(payload.plainText, forType: .string)
        }
    }

    func performPaste() {
        guard !state.isViewer else {
            state.showToast("Read-only viewer cannot edit this shared round.")
            return
        }
        let externalText = NSPasteboard.general.string(forType: .string)
        guard let payload = state.clipboard.resolvePayload(externalPlainText: externalText),
              !payload.isEmpty
        else { return }

        let insertPaste = state.config.insertPaste
        state.withMutableActiveSheet(label: "Paste cells", pane: pane) { sheet, cols, sel in
            let startVisCol = cols.indices.contains(sel.minCol) && cols[sel.minCol].isEditable
                ? sel.minCol
                : (cols.first(where: \.isEditable)?.visualIndex ?? -1)
            guard startVisCol >= 0, let originDataCol = cols[startVisCol].dataIndex else { return false }

            guard let pastedDataRange = GridEngine.paste(
                sheet: &sheet,
                at: CellCoord(row: sel.minRow, col: originDataCol),
                payload: payload,
                insertPaste: insertPaste
            ) else { return false }

            let endVisCol = cols.first(where: { $0.dataIndex == pastedDataRange.maxCol })?.visualIndex
                ?? (startVisCol + (pastedDataRange.maxCol - originDataCol))
            sel = CellRange(
                start: CellCoord(row: pastedDataRange.minRow, col: startVisCol),
                end: CellCoord(row: pastedDataRange.maxRow, col: endVisCol)
            )
            return true
        }
    }

    func performSelectAll() {
        guard let sheet = currentSheet,
              let firstCol = layout.firstEditableCol,
              let lastCol = layout.lastEditableCol
        else { return }
        let maxRow = max(0, sheet.rowCount - 1)
        paneSelection = CellRange(
            start: CellCoord(row: 0, col: firstCol),
            end: CellCoord(row: maxRow, col: lastCol)
        )
    }

    // MARK: - Mouse & Trackpad Gestures

    override func mouseDown(with event: NSEvent) {
        focusThisPane()
        commitActiveEditorIfNeeded()

        let point = convert(event.locationInWindow, from: nil)
        guard let row = layout.rowIndex(atY: point.y) else { return }

        // Clicking the row-number gutter selects the full row across editable columns.
        if point.x < layout.rowGutterWidth {
            if let firstCol = layout.firstEditableCol, let lastCol = layout.lastEditableCol {
                paneSelection = CellRange(
                    start: CellCoord(row: row, col: firstCol),
                    end: CellCoord(row: row, col: lastCol)
                )
                scrollCellToVisible(CellCoord(row: row, col: firstCol))
            }
            return
        }

        guard point.x < layout.totalWidth,
              let col = layout.colIndex(atX: point.x),
              col < layout.columns.count,
              layout.columns[col].isEditable
        else { return }

        let clicked = CellCoord(row: row, col: col)
        if event.clickCount >= 2 {
            paneSelection = CellRange(single: clicked)
            openInlineEditor(at: clicked)
            return
        }

        if event.modifierFlags.contains(.shift) {
            let current = effectiveSelection
            paneSelection = CellRange(start: current.start, end: clicked)
        } else {
            dragAnchor = clicked
            paneSelection = CellRange(single: clicked)
        }
        scrollCellToVisible(clicked)
    }

    override func mouseDragged(with event: NSEvent) {
        guard let anchor = dragAnchor else { return }
        _ = autoscroll(with: event)

        let point = convert(event.locationInWindow, from: nil)
        guard let row = layout.rowIndex(atY: point.y),
              let rawCol = layout.colIndex(atX: point.x),
              let col = layout.clampToEditableCol(rawCol)
        else { return }

        let target = CellCoord(row: row, col: col)
        let nextRange = CellRange(start: anchor, end: target)
        if nextRange != paneSelection {
            paneSelection = nextRange
        }
    }

    override func mouseUp(with event: NSEvent) {
        dragAnchor = nil
    }

    override func magnify(with event: NSEvent) {
        guard state.config.scrollZoom else {
            super.magnify(with: event)
            return
        }
        let factor = 1.0 + Double(event.magnification)
        if factor > 0.1 {
            onZoomDelta?(factor)
        }
    }

    // MARK: - Native Right-Click Context Menu

    override func menu(for event: NSEvent) -> NSMenu? {
        focusThisPane()
        commitActiveEditorIfNeeded()

        let point = convert(event.locationInWindow, from: nil)
        if let row = layout.rowIndex(atY: point.y),
           let col = layout.colIndex(atX: point.x),
           col < layout.columns.count,
           layout.columns[col].isEditable {
            let clicked = CellCoord(row: row, col: col)
            if !effectiveSelection.contains(clicked) {
                paneSelection = CellRange(single: clicked)
            }
        }

        let sheet = currentSheet
        let sel = effectiveSelection
        let activeMeta: CellMeta
        if let sheet,
           sel.minCol >= 0, sel.minCol < layout.columns.count,
           let dataCol = layout.columns[sel.minCol].dataIndex {
            activeMeta = sheet.cellMeta(at: sel.minRow, col: dataCol)
        } else {
            activeMeta = CellMeta()
        }

        let isViewer = state.isViewer
        let keymap = state.effectiveKeymap
        let menu = NSMenu(title: "Flow Grid")
        menu.autoenablesItems = false

        func addActionItem(title: String, action: Selector, keyEquivalent: String = "", modifiers: NSEvent.ModifierFlags = [], enabled: Bool = true) {
            let item = NSMenuItem(title: title, action: action, keyEquivalent: keyEquivalent)
            item.target = self
            item.keyEquivalentModifierMask = modifiers
            item.isEnabled = enabled
            menu.addItem(item)
        }

        func addCommandItem(title: String, command: CommandId, stateValue: NSControl.StateValue = .off, extraEnabled: Bool = true) {
            let item = NSMenuItem(title: title, action: #selector(handleContextCommand(_:)), keyEquivalent: "")
            item.target = self
            item.representedObject = command.rawValue
            item.state = stateValue
            let def = CommandRegistry.definition(for: command)
            item.isEnabled = extraEnabled && !(isViewer && def.editsRound)
            if let chord = keymap[command] {
                applyKeyChord(chord, to: item)
            }
            menu.addItem(item)
        }

        // Clipboard
        addActionItem(title: "Copy", action: #selector(copy(_:)), keyEquivalent: "c", modifiers: [.command], enabled: true)
        addActionItem(title: "Cut", action: #selector(cut(_:)), keyEquivalent: "x", modifiers: [.command], enabled: !isViewer)
        addActionItem(title: "Paste", action: #selector(paste(_:)), keyEquivalent: "v", modifiers: [.command], enabled: !isViewer)

        menu.addItem(.separator())

        // Cell & Row Structural Edits
        addCommandItem(title: "Insert Cell", command: .cellInsert)
        addCommandItem(title: "Insert Cell Below", command: .cellInsertBelow)
        addCommandItem(title: "Insert Row Above", command: .rowInsertAbove)
        addCommandItem(title: "Insert Row Below", command: .rowInsertBelow)
        addCommandItem(title: "Delete Row", command: .rowDelete)

        menu.addItem(.separator())

        // Semantic Debate Markings
        addCommandItem(title: "Toggle Bold", command: .formatToggleBold, stateValue: activeMeta.bold == true ? .on : .off)
        addCommandItem(title: "Highlight", command: .formatToggleHighlight, stateValue: activeMeta.highlight == true ? .on : .off)
        addCommandItem(title: "Card", command: .formatToggleCard, stateValue: activeMeta.card == true ? .on : .off)
        addCommandItem(title: "Group", command: .formatToggleGroup, stateValue: activeMeta.group == true ? .on : .off)
        addCommandItem(title: "Kicked", command: .formatToggleKicked, stateValue: activeMeta.kicked == true ? .on : .off)

        menu.addItem(.separator())

        // Debate Argument Workflows
        addCommandItem(title: "Extend to Next Speech", command: .cellExtend, extraEnabled: !(sheet?.isCrossEx ?? true))
        addCommandItem(title: "Number Argument", command: .cellNumberArg)

        // CardMirror Bridge Integration (§9)
        if state.config.cardmirrorEnabled {
            menu.addItem(.separator())
            addCommandItem(
                title: "Jump to Source in CardMirror",
                command: .cellJumpToSource,
                extraEnabled: activeMeta.source != nil
            )
            addCommandItem(title: "Send to CardMirror", command: .cellSendToDoc)
        }

        return menu
    }

    @objc private func handleContextCommand(_ sender: NSMenuItem) {
        guard let raw = sender.representedObject as? String,
              let command = CommandId(rawValue: raw)
        else { return }
        state.execute(command: command)
    }

    private func applyKeyChord(_ chord: KeyChord, to item: NSMenuItem) {
        var mask: NSEvent.ModifierFlags = []
        if chord.meta { mask.insert(.command) }
        if chord.ctrl { mask.insert(.control) }
        if chord.alt { mask.insert(.option) }
        if chord.shift { mask.insert(.shift) }
        item.keyEquivalentModifierMask = mask

        switch chord.key {
        case "Enter": item.keyEquivalent = "\r"
        case "Backspace": item.keyEquivalent = "\u{08}"
        case "Delete": item.keyEquivalent = "\u{7F}"
        case "Escape": item.keyEquivalent = "\u{1B}"
        case "Tab": item.keyEquivalent = "\t"
        case "Space": item.keyEquivalent = " "
        case "ArrowUp": item.keyEquivalent = "\u{F700}"
        case "ArrowDown": item.keyEquivalent = "\u{F701}"
        case "ArrowLeft": item.keyEquivalent = "\u{F702}"
        case "ArrowRight": item.keyEquivalent = "\u{F703}"
        default:
            if chord.key.count == 1 {
                item.keyEquivalent = chord.key
            }
        }
    }

    // MARK: - KeyChord Resolution & Presence Helpers

    private func resolveCommand(for chord: KeyChord) -> CommandId? {
        let bindings = state.effectiveKeymap
        for (cmd, bound) in bindings where state.config.keymapOverrides[cmd.rawValue] != nil {
            if bound == chord { return cmd }
        }
        for (cmd, bound) in bindings where state.config.keymapOverrides[cmd.rawValue] == nil {
            if bound == chord { return cmd }
        }
        return nil
    }

    private func makeKeyChord(from event: NSEvent) -> KeyChord? {
        let flags = event.modifierFlags.intersection(.deviceIndependentFlagsMask)
        let keyName: String
        switch event.keyCode {
        case 36, 76: keyName = "Enter"
        case 51: keyName = "Backspace"
        case 117: keyName = "Delete"
        case 53: keyName = "Escape"
        case 48: keyName = "Tab"
        case 49: keyName = "Space"
        case 126: keyName = "ArrowUp"
        case 125: keyName = "ArrowDown"
        case 123: keyName = "ArrowLeft"
        case 124: keyName = "ArrowRight"
        case 122: keyName = "F1"
        case 120: keyName = "F2"
        case 99: keyName = "F3"
        case 118: keyName = "F4"
        case 96: keyName = "F5"
        case 97: keyName = "F6"
        case 98: keyName = "F7"
        case 100: keyName = "F8"
        case 101: keyName = "F9"
        case 109: keyName = "F10"
        case 103: keyName = "F11"
        case 111: keyName = "F12"
        default:
            guard let chars = event.charactersIgnoringModifiers, !chars.isEmpty else { return nil }
            keyName = chars
        }

        return KeyChord(
            meta: flags.contains(.command),
            ctrl: flags.contains(.control),
            alt: flags.contains(.option),
            shift: flags.contains(.shift),
            key: keyName
        )
    }

    private func arrowDirection(for keyCode: UInt16) -> MoveDirection? {
        switch keyCode {
        case 126: return .up
        case 125: return .down
        case 123: return .left
        case 124: return .right
        default: return nil
        }
    }

    private func isFunctionKeyCode(_ keyCode: UInt16) -> Bool {
        switch keyCode {
        case 122, 120, 99, 118, 96, 97, 98, 100, 101, 109, 103, 111:
            return true
        default:
            return false
        }
    }

    private func isPrintableInput(_ text: String) -> Bool {
        guard !text.isEmpty else { return false }
        for scalar in text.unicodeScalars {
            if scalar.value < 0x20 || scalar.value == 0x7F { return false }
            if scalar.value >= 0xF700 && scalar.value <= 0xF8FF { return false }
        }
        return true
    }

    private func broadcastCursorPresence(isEditing: Bool) {
        guard state.activeCollabSession != nil, let sheet = currentSheet else { return }
        let sel = effectiveSelection
        let coord: CellCoord?
        if sel.minCol >= 0, sel.minCol < layout.columns.count,
           let dataCol = layout.columns[sel.minCol].dataIndex {
            coord = CellCoord(row: sel.minRow, col: dataCol)
        } else {
            coord = nil
        }
        try? state.collabManager.broadcastPresence(sheetId: sheet.id, coord: coord, isEditing: isEditing)
    }
}
#endif
