#if os(macOS)
import AppKit
import FlowCore
import Foundation

/// Coordinates native macOS printing of the active round via `PrintDocumentBuilder` (§7).
public enum PrintCoordinator {
    @MainActor
    public static func printCurrentRound(state: AppState) {
        guard let round = state.round else {
            state.showToast("Open a round before printing.")
            return
        }

        var peerNames: [String: String] = [:]
        for (peerId, contact) in state.config.contacts {
            peerNames[peerId] = contact.name
        }
        if let known = state.activeCollabSession?.knownPeers {
            for (peerId, record) in known where peerNames[peerId] == nil {
                peerNames[peerId] = record.displayName
            }
        }

        let filenameStem = state.currentFileURL?.deletingPathExtension().lastPathComponent
        let document = PrintDocumentBuilder.build(
            round: round,
            filenameStem: filenameStem,
            peerDisplayNames: peerNames
        )

        let printInfo = (NSPrintInfo.shared.copy() as? NSPrintInfo) ?? NSPrintInfo()
        printInfo.orientation = .landscape
        printInfo.leftMargin = 36
        printInfo.rightMargin = 36
        printInfo.topMargin = 36
        printInfo.bottomMargin = 36
        printInfo.horizontalPagination = .fit
        printInfo.verticalPagination = .automatic
        printInfo.isHorizontallyCentered = false
        printInfo.isVerticallyCentered = false

        let printableWidth = max(480, printInfo.paperSize.width - printInfo.leftMargin - printInfo.rightMargin)
        let printView = PrintDocumentNSView(
            document: document,
            config: state.config,
            printableWidth: printableWidth
        )

        let operation = NSPrintOperation(view: printView, printInfo: printInfo)
        operation.showsPrintPanel = true
        operation.showsProgressPanel = true
        operation.jobTitle = document.title

        if let window = NSApp?.keyWindow ?? NSApp?.mainWindow {
            operation.runModal(for: window, delegate: nil, didRun: nil, contextInfo: nil)
        } else {
            _ = operation.run()
        }
    }
}

// MARK: - Non-Virtualized Static Print View (§7)

/// Non-virtualized AppKit view that renders every trimmed sheet table (preserving overflow columns
/// and all cell decorations) followed by Vote, local RFD, and Peer Notes for `NSPrintOperation`.
final class PrintDocumentNSView: NSView {
    private let document: PrintDocument
    private let config: AppConfig
    private let contentWidth: CGFloat

    private let titleFont = NSFont.systemFont(ofSize: 18, weight: .bold)
    private let subtitleFont = NSFont.systemFont(ofSize: 10, weight: .regular)
    private let sectionFont = NSFont.systemFont(ofSize: 13, weight: .semibold)
    private let headerFont = NSFont.systemFont(ofSize: 9.5, weight: .semibold)
    private let subHeaderFont = NSFont.systemFont(ofSize: 8.5, weight: .semibold)
    private let cellFont = NSFont.systemFont(ofSize: 9.5, weight: .regular)
    private let cellBoldFont = NSFont.systemFont(ofSize: 9.5, weight: .bold)
    private let badgeFont = NSFont.systemFont(ofSize: 7.5, weight: .bold)
    private let bodyFont = NSFont.systemFont(ofSize: 10.5, weight: .regular)
    private let bodyBoldFont = NSFont.systemFont(ofSize: 10.5, weight: .semibold)

    private let cellPadX: CGFloat = 5
    private let cellPadY: CGFloat = 4
    private let minRowHeight: CGFloat = 20

    private var sheetLayouts: [SheetLayout] = []
    private var rfdLayout: RFDLayout?
    private var headerHeight: CGFloat = 0

    private struct SheetLayout {
        let sheet: PrintSheet
        let originY: CGFloat
        let titleHeight: CGFloat
        let periodHeaderHeight: CGFloat
        let columnHeaderHeight: CGFloat
        let columnWidth: CGFloat
        let rowHeights: [CGFloat]
        let totalHeight: CGFloat
    }

    private struct RFDLayout {
        let originY: CGFloat
        let totalHeight: CGFloat
    }

    init(document: PrintDocument, config: AppConfig, printableWidth: CGFloat) {
        self.document = document
        self.config = config
        self.contentWidth = max(480, printableWidth)
        super.init(frame: NSRect(x: 0, y: 0, width: self.contentWidth, height: 100))
        computeLayout()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override var isFlipped: Bool { true }

    // MARK: - Print-Safe Colors

    private func printSideColor(_ side: Side?) -> NSColor {
        guard let side else { return NSColor.black }
        let fallbackAff = NSColor(srgbRed: 0.11, green: 0.31, blue: 0.85, alpha: 1.0)
        let fallbackNeg = NSColor(srgbRed: 0.78, green: 0.12, blue: 0.12, alpha: 1.0)
        switch side {
        case .aff:
            return AppTheme.nsColor(fromHex: config.affColor, fallback: fallbackAff)
        case .neg:
            return AppTheme.nsColor(fromHex: config.negColor, fallback: fallbackNeg)
        }
    }

    private var printHighlightColor: NSColor {
        NSColor(srgbRed: 0.996, green: 0.941, blue: 0.541, alpha: 0.78)
    }

    private var printGridBorderColor: NSColor {
        NSColor(srgbRed: 0.78, green: 0.80, blue: 0.84, alpha: 1.0)
    }

    private var printHeaderFillColor: NSColor {
        NSColor(srgbRed: 0.95, green: 0.96, blue: 0.97, alpha: 1.0)
    }

    private var printExtendedColor: NSColor {
        NSColor(srgbRed: 0.08, green: 0.55, blue: 0.35, alpha: 1.0)
    }

    // MARK: - Layout Measurement

    private func computeLayout() {
        var cursorY: CGFloat = 0

        // Document title + metadata subtitle
        let titleHeight: CGFloat = 24
        let metaLine = scoutingSummaryLine()
        let metaHeight: CGFloat = metaLine.isEmpty ? 0 : measureText(metaLine, font: subtitleFont, width: contentWidth) + 6
        headerHeight = titleHeight + metaHeight + 16
        cursorY += headerHeight

        var layouts: [SheetLayout] = []
        for sheet in document.sheets {
            let titleH: CGFloat = 22
            let colCount = max(1, sheet.columns.count)
            let colWidth = contentWidth / CGFloat(colCount)
            let hasCXPeriods = sheet.isCrossEx && sheet.columns.contains { col in
                if case .cx = col.kind { return true }
                return false
            }
            let periodHeaderH: CGFloat = hasCXPeriods ? 18 : 0
            let colHeaderH: CGFloat = 20

            var rowHeights: [CGFloat] = []
            var tableBodyH: CGFloat = 0

            if sheet.rows.isEmpty {
                tableBodyH = 24
            } else {
                for row in sheet.rows {
                    var maxH = minRowHeight
                    for (idx, cell) in row.cells.enumerated() {
                        guard idx < sheet.columns.count else { continue }
                        let display = displayString(for: cell)
                        if !display.isEmpty {
                            let isBold = cell.meta.bold == true || config.boldCells
                            let font = isBold ? cellBoldFont : cellFont
                            let textH = measureText(display, font: font, width: max(20, colWidth - cellPadX * 2))
                            maxH = max(maxH, ceil(textH) + cellPadY * 2)
                        }
                    }
                    rowHeights.append(maxH)
                    tableBodyH += maxH
                }
            }

            let totalH = titleH + periodHeaderH + colHeaderH + tableBodyH + 18
            layouts.append(SheetLayout(
                sheet: sheet,
                originY: cursorY,
                titleHeight: titleH,
                periodHeaderHeight: periodHeaderH,
                columnHeaderHeight: colHeaderH,
                columnWidth: colWidth,
                rowHeights: rowHeights,
                totalHeight: totalH
            ))
            cursorY += totalH
        }
        sheetLayouts = layouts

        // RFD / Vote / Peer Notes section
        if document.voteLabel != nil || document.rfd != nil || !document.peerNotes.isEmpty {
            let startY = cursorY + 8
            var rfdH: CGFloat = 24 // Section title

            if let vote = document.voteLabel {
                rfdH += measureText("Vote: \(vote)", font: bodyBoldFont, width: contentWidth) + 8
            }
            if let rfd = document.rfd {
                rfdH += measureText(rfd, font: bodyFont, width: contentWidth) + 14
            }
            for note in document.peerNotes {
                rfdH += 18 // Peer heading
                rfdH += measureText(note.body, font: bodyFont, width: contentWidth - 12) + 14
            }

            rfdLayout = RFDLayout(originY: startY, totalHeight: rfdH + 12)
            cursorY = startY + rfdH + 12
        } else {
            rfdLayout = nil
        }

        frame = NSRect(x: 0, y: 0, width: contentWidth, height: max(120, cursorY + 20))
    }

    private func scoutingSummaryLine() -> String {
        let def = DebateEvents.event(for: document.event)
        var parts: [String] = [def.name]
        if let t = document.scouting.tournament?.trimmingCharacters(in: .whitespacesAndNewlines), !t.isEmpty {
            parts.append(t)
        }
        if let r = document.scouting.round?.trimmingCharacters(in: .whitespacesAndNewlines), !r.isEmpty {
            parts.append("Round \(r)")
        }
        if let f = document.scouting.flight?.trimmingCharacters(in: .whitespacesAndNewlines), !f.isEmpty {
            parts.append("Flight \(f)")
        }
        if let d = document.scouting.date?.trimmingCharacters(in: .whitespacesAndNewlines), !d.isEmpty {
            parts.append(d)
        }
        if let j = document.scouting.judge?.trimmingCharacters(in: .whitespacesAndNewlines), !j.isEmpty {
            parts.append("Judge: \(j)")
        }
        return parts.joined(separator: "  ·  ")
    }

    private func displayString(for cell: PrintCell) -> String {
        if cell.meta.extended == true && !cell.text.isEmpty {
            return "[EXT] \(cell.text)"
        }
        return cell.text
    }

    private func measureText(_ text: String, font: NSFont, width: CGFloat) -> CGFloat {
        let paragraph = NSMutableParagraphStyle()
        paragraph.lineBreakMode = .byWordWrapping
        let attrs: [NSAttributedString.Key: Any] = [
            .font: font,
            .paragraphStyle: paragraph,
        ]
        let rect = (text as NSString).boundingRect(
            with: NSSize(width: width, height: .greatestFiniteMagnitude),
            options: [.usesLineFragmentOrigin, .usesFontLeading],
            attributes: attrs
        )
        return ceil(rect.height)
    }

    // MARK: - Drawing

    override func draw(_ dirtyRect: NSRect) {
        let drawRect = dirtyRect.intersection(bounds)
        guard !drawRect.isEmpty else { return }
        NSColor.white.setFill()
        drawRect.fill()

        drawDocumentHeader(in: drawRect)

        for layout in sheetLayouts {
            let sectionRect = NSRect(x: 0, y: layout.originY, width: contentWidth, height: layout.totalHeight)
            if sectionRect.intersects(drawRect) {
                drawSheet(layout, dirtyRect: drawRect)
            }
        }

        if let rfdLayout {
            let sectionRect = NSRect(x: 0, y: rfdLayout.originY, width: contentWidth, height: rfdLayout.totalHeight)
            if sectionRect.intersects(drawRect) {
                drawRFDSection(at: rfdLayout.originY)
            }
        }
    }

    private func drawDocumentHeader(in dirtyRect: NSRect) {
        let headerRect = NSRect(x: 0, y: 0, width: contentWidth, height: headerHeight)
        guard headerRect.intersects(dirtyRect) else { return }

        let titleAttrs: [NSAttributedString.Key: Any] = [
            .font: titleFont,
            .foregroundColor: NSColor.black,
        ]
        (document.title as NSString).draw(
            in: NSRect(x: 0, y: 0, width: contentWidth, height: 24),
            withAttributes: titleAttrs
        )

        let metaLine = scoutingSummaryLine()
        if !metaLine.isEmpty {
            let metaAttrs: [NSAttributedString.Key: Any] = [
                .font: subtitleFont,
                .foregroundColor: NSColor.darkGray,
            ]
            (metaLine as NSString).draw(
                in: NSRect(x: 0, y: 24, width: contentWidth, height: headerHeight - 32),
                withAttributes: metaAttrs
            )
        }

        printGridBorderColor.setStroke()
        let line = NSBezierPath()
        line.lineWidth = 0.75
        line.move(to: NSPoint(x: 0, y: headerHeight - 8))
        line.line(to: NSPoint(x: contentWidth, y: headerHeight - 8))
        line.stroke()
    }

    private func drawSheet(_ layout: SheetLayout, dirtyRect: NSRect) {
        let sheet = layout.sheet
        let def = DebateEvents.event(for: document.event)
        var y = layout.originY

        // Sheet section title + side badge
        let badgeText = sheet.isCrossEx ? "CX" : def.label(for: sheet.group).label.uppercased()
        let badgeColor = sheet.isCrossEx ? NSColor.darkGray : printSideColor(sheet.group)
        let badgeRect = NSRect(x: 0, y: y + 3, width: 34, height: 14)
        badgeColor.withAlphaComponent(0.14).setFill()
        NSBezierPath(roundedRect: badgeRect, xRadius: 3, yRadius: 3).fill()

        let badgeParagraph = NSMutableParagraphStyle()
        badgeParagraph.alignment = .center
        (badgeText as NSString).draw(
            in: NSRect(x: badgeRect.minX, y: badgeRect.minY + 2, width: badgeRect.width, height: 12),
            withAttributes: [
                .font: badgeFont,
                .foregroundColor: badgeColor,
                .paragraphStyle: badgeParagraph,
            ]
        )

        (sheet.title as NSString).draw(
            in: NSRect(x: 42, y: y + 1, width: contentWidth - 42, height: layout.titleHeight),
            withAttributes: [
                .font: sectionFont,
                .foregroundColor: NSColor.black,
            ]
        )
        y += layout.titleHeight

        // Optional 2-tier CX period header
        if layout.periodHeaderHeight > 0 {
            var colIdx = 0
            while colIdx < sheet.columns.count {
                let col = sheet.columns[colIdx]
                if case .cx(let periodIndex, let periodLabel, _, _) = col.kind {
                    var span = 1
                    while colIdx + span < sheet.columns.count {
                        if case .cx(let nextPeriod, _, _, _) = sheet.columns[colIdx + span].kind,
                           nextPeriod == periodIndex {
                            span += 1
                        } else {
                            break
                        }
                    }
                    let rect = NSRect(
                        x: CGFloat(colIdx) * layout.columnWidth,
                        y: y,
                        width: CGFloat(span) * layout.columnWidth,
                        height: layout.periodHeaderHeight
                    )
                    printHeaderFillColor.setFill()
                    rect.fill()
                    printGridBorderColor.setStroke()
                    NSBezierPath(rect: rect).stroke()

                    let pStyle = NSMutableParagraphStyle()
                    pStyle.alignment = .center
                    (periodLabel as NSString).draw(
                        in: NSRect(x: rect.minX + 3, y: rect.minY + 3, width: rect.width - 6, height: rect.height - 4),
                        withAttributes: [
                            .font: subHeaderFont,
                            .foregroundColor: NSColor.darkGray,
                            .paragraphStyle: pStyle,
                        ]
                    )
                    colIdx += span
                } else {
                    let rect = NSRect(
                        x: CGFloat(colIdx) * layout.columnWidth,
                        y: y,
                        width: layout.columnWidth,
                        height: layout.periodHeaderHeight
                    )
                    printHeaderFillColor.setFill()
                    rect.fill()
                    printGridBorderColor.setStroke()
                    NSBezierPath(rect: rect).stroke()
                    colIdx += 1
                }
            }
            y += layout.periodHeaderHeight
        }

        // Column header row
        for (idx, col) in sheet.columns.enumerated() {
            let rect = NSRect(
                x: CGFloat(idx) * layout.columnWidth,
                y: y,
                width: layout.columnWidth,
                height: layout.columnHeaderHeight
            )
            printHeaderFillColor.setFill()
            rect.fill()
            printGridBorderColor.setStroke()
            NSBezierPath(rect: rect).stroke()

            let labelColor = printSideColor(col.side)
            (col.header as NSString).draw(
                in: NSRect(x: rect.minX + cellPadX, y: rect.minY + 3, width: rect.width - cellPadX * 2, height: rect.height - 4),
                withAttributes: [
                    .font: headerFont,
                    .foregroundColor: labelColor,
                ]
            )
        }
        y += layout.columnHeaderHeight

        // Body rows
        if sheet.rows.isEmpty {
            let emptyRect = NSRect(x: 0, y: y, width: contentWidth, height: 24)
            printGridBorderColor.setStroke()
            NSBezierPath(rect: emptyRect).stroke()
            ("No entries on this sheet." as NSString).draw(
                in: NSRect(x: cellPadX, y: y + 5, width: contentWidth - cellPadX * 2, height: 16),
                withAttributes: [
                    .font: subtitleFont,
                    .foregroundColor: NSColor.gray,
                ]
            )
            return
        }

        for (rowIdx, row) in sheet.rows.enumerated() {
            let rowH = rowIdx < layout.rowHeights.count ? layout.rowHeights[rowIdx] : minRowHeight
            let rowRect = NSRect(x: 0, y: y, width: contentWidth, height: rowH)
            if rowRect.intersects(dirtyRect) {
                for (colIdx, col) in sheet.columns.enumerated() {
                    let cellRect = NSRect(
                        x: CGFloat(colIdx) * layout.columnWidth,
                        y: y,
                        width: layout.columnWidth,
                        height: rowH
                    )
                    let cell = colIdx < row.cells.count ? row.cells[colIdx] : nil
                    drawCell(cell, column: col, in: cellRect)
                }
            }
            y += rowH
        }
    }

    private func drawCell(_ cell: PrintCell?, column: DerivedColumn, in rect: NSRect) {
        let meta = cell?.meta ?? CellMeta()

        // Highlight fill
        if meta.highlight == true {
            printHighlightColor.setFill()
            rect.fill()
        }

        // Standard grid cell border
        printGridBorderColor.setStroke()
        let border = NSBezierPath(rect: rect)
        border.lineWidth = 0.5
        border.stroke()

        // Group left accent rail
        if meta.group == true {
            let railColor = printSideColor(column.side)
            railColor.setFill()
            NSRect(x: rect.minX, y: rect.minY, width: 2.5, height: rect.height).fill()
        }

        // Card bottom border
        if meta.card == true {
            let cardColor = printSideColor(column.side)
            cardColor.setStroke()
            let bottomLine = NSBezierPath()
            bottomLine.lineWidth = 1.5
            bottomLine.move(to: NSPoint(x: rect.minX + 1, y: rect.maxY - 0.75))
            bottomLine.line(to: NSPoint(x: rect.maxX - 1, y: rect.maxY - 0.75))
            bottomLine.stroke()
        }

        // Kicked diagonal strike across cell
        if meta.kicked == true {
            NSColor.gray.withAlphaComponent(0.45).setStroke()
            let diag = NSBezierPath()
            diag.lineWidth = 0.75
            diag.move(to: NSPoint(x: rect.minX + 2, y: rect.maxY - 2))
            diag.line(to: NSPoint(x: rect.maxX - 2, y: rect.minY + 2))
            diag.stroke()
        }

        guard let cell, !cell.text.isEmpty else { return }

        let isBold = meta.bold == true || config.boldCells
        let font = isBold ? cellBoldFont : cellFont
        let textColor = meta.kicked == true
            ? printSideColor(column.side).withAlphaComponent(0.55)
            : printSideColor(column.side)

        let paragraph = NSMutableParagraphStyle()
        paragraph.lineBreakMode = .byWordWrapping

        var attrs: [NSAttributedString.Key: Any] = [
            .font: font,
            .foregroundColor: textColor,
            .paragraphStyle: paragraph,
        ]
        if meta.kicked == true {
            attrs[.strikethroughStyle] = NSUnderlineStyle.single.rawValue
        }

        let attributed = NSMutableAttributedString()
        if meta.extended == true {
            attributed.append(NSAttributedString(
                string: "[EXT] ",
                attributes: [
                    .font: badgeFont,
                    .foregroundColor: printExtendedColor,
                    .paragraphStyle: paragraph,
                ]
            ))
        }
        attributed.append(NSAttributedString(string: cell.text, attributes: attrs))

        let insetX = cellPadX + (meta.group == true ? 2.5 : 0)
        let textRect = NSRect(
            x: rect.minX + insetX,
            y: rect.minY + cellPadY,
            width: max(8, rect.width - insetX - cellPadX),
            height: max(8, rect.height - cellPadY * 2)
        )
        attributed.draw(in: textRect)
    }

    private func drawRFDSection(at startY: CGFloat) {
        var y = startY

        printGridBorderColor.setStroke()
        let sep = NSBezierPath()
        sep.lineWidth = 1.0
        sep.move(to: NSPoint(x: 0, y: y))
        sep.line(to: NSPoint(x: contentWidth, y: y))
        sep.stroke()
        y += 8

        ("Decision & Reason for Decision" as NSString).draw(
            in: NSRect(x: 0, y: y, width: contentWidth, height: 18),
            withAttributes: [
                .font: sectionFont,
                .foregroundColor: NSColor.black,
            ]
        )
        y += 22

        if let vote = document.voteLabel {
            let voteText = "Vote: \(vote)"
            let h = measureText(voteText, font: bodyBoldFont, width: contentWidth)
            (voteText as NSString).draw(
                in: NSRect(x: 0, y: y, width: contentWidth, height: h + 2),
                withAttributes: [
                    .font: bodyBoldFont,
                    .foregroundColor: NSColor.black,
                ]
            )
            y += h + 8
        }

        if let rfd = document.rfd {
            let paragraph = NSMutableParagraphStyle()
            paragraph.lineBreakMode = .byWordWrapping
            let h = measureText(rfd, font: bodyFont, width: contentWidth)
            (rfd as NSString).draw(
                in: NSRect(x: 0, y: y, width: contentWidth, height: h + 4),
                withAttributes: [
                    .font: bodyFont,
                    .foregroundColor: NSColor.black,
                    .paragraphStyle: paragraph,
                ]
            )
            y += h + 14
        }

        for note in document.peerNotes {
            let heading = "Peer Note — \(note.authorLabel)"
            (heading as NSString).draw(
                in: NSRect(x: 0, y: y, width: contentWidth, height: 16),
                withAttributes: [
                    .font: bodyBoldFont,
                    .foregroundColor: NSColor.darkGray,
                ]
            )
            y += 18

            let paragraph = NSMutableParagraphStyle()
            paragraph.lineBreakMode = .byWordWrapping
            let bodyH = measureText(note.body, font: bodyFont, width: contentWidth - 12)

            // Subtle left rule for peer notes
            printGridBorderColor.setFill()
            NSRect(x: 0, y: y, width: 2.5, height: bodyH).fill()

            (note.body as NSString).draw(
                in: NSRect(x: 10, y: y, width: contentWidth - 12, height: bodyH + 4),
                withAttributes: [
                    .font: bodyFont,
                    .foregroundColor: NSColor.black,
                    .paragraphStyle: paragraph,
                ]
            )
            y += bodyH + 14
        }
    }
}
#endif
