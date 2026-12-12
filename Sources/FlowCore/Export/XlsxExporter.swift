import Foundation

/// Options controlling `.xlsx` workbook export styling and peer note attribution.
public struct XlsxExportOptions: Equatable, Sendable {
    public var affColor: String
    public var negColor: String
    public var peerDisplayNames: [String: String]

    public init(
        affColor: String = AppConfig.defaultAffColor,
        negColor: String = AppConfig.defaultNegColor,
        peerDisplayNames: [String: String] = [:]
    ) {
        self.affColor = affColor
        self.negColor = negColor
        self.peerDisplayNames = peerDisplayNames
    }

    public init(config: AppConfig) {
        self.affColor = config.effectiveAffColor
        self.negColor = config.effectiveNegColor
        self.peerDisplayNames = config.contacts.mapValues(\.name)
    }
}

/// Pure-Swift OOXML `.xlsx` exporter implementing `EBB_SPEC.md` §7 with zero external dependencies.
public enum XlsxExporter {
    private static let neutralTextARGB = "FF111827"
    private static let mutedTextARGB = "FF6B7280"
    private static let highlightFillARGB = "FFFEF08A"
    private static let headerFillARGB = "FFF3F4F6"
    private static let headerBorderARGB = "FFD1D5DB"

    // MARK: - Public API

    /// Exports a `FlowRound` to a standards-compliant `.xlsx` ZIP archive.
    public static func export(round: FlowRound, options: XlsxExportOptions = XlsxExportOptions()) -> Data {
        let normalized = round.normalized()
        let affARGB = normalizeHexToARGB(options.affColor, fallback: "FF1D4ED8")
        let negARGB = normalizeHexToARGB(options.negColor, fallback: "FFDC2626")

        var styles = StyleRegistry()
        var worksheets: [(name: String, xml: String)] = []
        var usedLowercasedNames: Set<String> = []

        // 1. Info worksheet (always first)
        let infoName = sanitizeSheetName("Info", usedLowercased: &usedLowercasedNames)
        let infoXML = buildInfoWorksheet(round: normalized, styles: &styles)
        worksheets.append((name: infoName, xml: infoXML))

        // 2. RFD worksheet (omitted when decision is nil or empty)
        if let decision = normalized.scouting.decision, !decision.isEmpty {
            let rfdName = sanitizeSheetName("RFD", usedLowercased: &usedLowercasedNames)
            let rfdXML = buildRfdWorksheet(
                round: normalized,
                decision: decision,
                peerDisplayNames: options.peerDisplayNames,
                styles: &styles
            )
            worksheets.append((name: rfdName, xml: rfdXML))
        }

        // 3. All sheets in `round.orderedSheets` order (CX first, then flow sheets)
        for sheet in normalized.orderedSheets {
            let sheetName = sanitizeSheetName(sheet.title, usedLowercased: &usedLowercasedNames)
            let sheetXML = buildFlowOrCxWorksheet(
                round: normalized,
                sheet: sheet,
                affARGB: affARGB,
                negARGB: negARGB,
                styles: &styles
            )
            worksheets.append((name: sheetName, xml: sheetXML))
        }

        // Assemble OOXML archive entries
        var zip = ZipWriter()
        zip.addEntry(path: "[Content_Types].xml", content: Data(buildContentTypesXML(sheetCount: worksheets.count).utf8))
        zip.addEntry(path: "_rels/.rels", content: Data(buildRootRelsXML().utf8))
        zip.addEntry(path: "xl/workbook.xml", content: Data(buildWorkbookXML(sheetNames: worksheets.map(\.name)).utf8))
        zip.addEntry(path: "xl/_rels/workbook.xml.rels", content: Data(buildWorkbookRelsXML(sheetCount: worksheets.count).utf8))
        zip.addEntry(path: "xl/styles.xml", content: Data(styles.renderXML().utf8))
        for (idx, ws) in worksheets.enumerated() {
            zip.addEntry(path: "xl/worksheets/sheet\(idx + 1).xml", content: Data(ws.xml.utf8))
        }
        return zip.finalize()
    }

    /// Sanitizes a worksheet name per Excel constraints: no `[]:*?/\`, max 31 characters,
    /// no leading/trailing apostrophes, and case-insensitively unique within the workbook.
    public static func sanitizeSheetName(_ raw: String, usedLowercased: inout Set<String>) -> String {
        let forbidden: Set<Character> = ["[", "]", ":", "*", "?", "/", "\\"]
        var cleaned = String(raw.map { ch -> Character in
            if forbidden.contains(ch) || ch == "\r" || ch == "\n" || ch == "\t" {
                return " "
            }
            return ch
        })
        cleaned = cleaned.trimmingCharacters(in: CharacterSet.whitespacesAndNewlines.union(CharacterSet(charactersIn: "'")))
        if cleaned.isEmpty {
            cleaned = "Sheet"
        }

        let maxLen = 31
        var base = String(cleaned.prefix(maxLen)).trimmingCharacters(in: CharacterSet.whitespacesAndNewlines.union(CharacterSet(charactersIn: "'")))
        if base.isEmpty { base = "Sheet" }

        var candidate = base
        var suffixNum = 2
        while usedLowercased.contains(candidate.lowercased()) {
            let suffix = " (\(suffixNum))"
            let allowedBaseLen = max(1, maxLen - suffix.count)
            let truncated = String(base.prefix(allowedBaseLen)).trimmingCharacters(in: .whitespaces)
            candidate = "\(truncated.isEmpty ? "Sheet" : truncated)\(suffix)"
            suffixNum += 1
        }

        usedLowercased.insert(candidate.lowercased())
        return candidate
    }

    /// Escapes XML special characters and strips XML 1.0 illegal control characters.
    public static func xmlEscape(_ string: String) -> String {
        var out = ""
        out.reserveCapacity(string.count)
        for scalar in string.unicodeScalars {
            let v = scalar.value
            // Skip illegal XML 1.0 control characters (keep TAB 0x09, LF 0x0A, CR 0x0D)
            if v < 0x20 && v != 0x09 && v != 0x0A && v != 0x0D {
                continue
            }
            switch scalar {
            case "&": out += "&amp;"
            case "<": out += "&lt;"
            case ">": out += "&gt;"
            case "\"": out += "&quot;"
            case "'": out += "&apos;"
            default: out.unicodeScalars.append(scalar)
            }
        }
        return out
    }

    /// Converts a zero-based column index to an Excel column label (`0 -> "A"`, `26 -> "AA"`).
    public static func columnLetter(for zeroBasedIndex: Int) -> String {
        var n = zeroBasedIndex
        var chars: [Character] = []
        repeat {
            let rem = n % 26
            chars.append(Character(UnicodeScalar(65 + rem)!))
            n = (n / 26) - 1
        } while n >= 0
        return String(chars.reversed())
    }

    /// Converts `#RRGGBB` or `RRGGBB` (or `#AARRGGBB`) into 8-hex-digit uppercase ARGB (`FFRRGGBB`).
    static func normalizeHexToARGB(_ raw: String, fallback: String) -> String {
        let hex = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            .trimmingCharacters(in: CharacterSet(charactersIn: "#"))
            .uppercased()
        let isHex = hex.unicodeScalars.allSatisfy { scalar in
            (scalar.value >= 0x30 && scalar.value <= 0x39) || (scalar.value >= 0x41 && scalar.value <= 0x46)
        }
        guard isHex else { return fallback }
        if hex.count == 6 { return "FF\(hex)" }
        if hex.count == 8 { return hex }
        return fallback
    }

    // MARK: - Worksheet Builders

    private static func buildInfoWorksheet(round: FlowRound, styles: inout StyleRegistry) -> String {
        let def = round.eventDef
        let scouting = round.scouting
        let affLabel = def.affLabel
        let negLabel = def.negLabel

        let labelStyle = styles.styleIndex(font: FontSpec(bold: true, colorARGB: neutralTextARGB), fillARGB: headerFillARGB)
        let valueStyle = styles.styleIndex(font: FontSpec(bold: false, colorARGB: neutralTextARGB))

        let roundFlight: String = {
            let r = scouting.round?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            let f = scouting.flight?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            if !r.isEmpty && !f.isEmpty { return "\(r) (Flight \(f))" }
            if !r.isEmpty { return r }
            if !f.isEmpty { return "Flight \(f)" }
            return ""
        }()

        let voteText: String = {
            guard let vote = scouting.decision?.vote else { return "Undecided" }
            return def.label(for: vote).label
        }()

        let rows: [(String, String)] = [
            ("Event", def.name),
            ("Tournament", scouting.tournament ?? ""),
            ("Round / Flight", roundFlight),
            ("Date", scouting.date ?? ""),
            ("Judge", scouting.judge ?? ""),
            ("\(affLabel.label) School", scouting.affSchool ?? ""),
            ("\(affLabel.label) \(affLabel.firstSpeaker)", fullName(scouting.aff.first)),
            ("\(affLabel.label) \(affLabel.secondSpeaker)", fullName(scouting.aff.second)),
            ("\(negLabel.label) School", scouting.negSchool ?? ""),
            ("\(negLabel.label) \(negLabel.firstSpeaker)", fullName(scouting.neg.first)),
            ("\(negLabel.label) \(negLabel.secondSpeaker)", fullName(scouting.neg.second)),
            ("Decision", voteText),
        ]

        var sheetData = ""
        for (idx, pair) in rows.enumerated() {
            let r = idx + 1
            sheetData += "<row r=\"\(r)\">"
            sheetData += inlineStringCell(ref: "A\(r)", text: pair.0, styleIndex: labelStyle)
            sheetData += inlineStringCell(ref: "B\(r)", text: pair.1, styleIndex: valueStyle)
            sheetData += "</row>"
        }

        return wrapWorksheetXML(
            tabColorARGB: nil,
            tabSelected: true,
            frozenHeaderRows: 0,
            columnWidths: [(1, 1, 22), (2, 2, 42)],
            sheetData: sheetData,
            mergeCells: []
        )
    }

    private static func buildRfdWorksheet(
        round: FlowRound,
        decision: Decision,
        peerDisplayNames: [String: String],
        styles: inout StyleRegistry
    ) -> String {
        let def = round.eventDef
        let headerStyle = styles.styleIndex(font: FontSpec(bold: true, colorARGB: neutralTextARGB), fillARGB: headerFillARGB)
        let bodyStyle = styles.styleIndex(font: FontSpec(bold: false, colorARGB: neutralTextARGB))

        var rows: [(String, String)] = []
        let voteText: String = {
            guard let vote = decision.vote else { return "Undecided" }
            return def.label(for: vote).label
        }()
        rows.append(("Vote", voteText))

        if let rfd = decision.rfd, !rfd.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            rows.append(("RFD", rfd))
        }

        if let peerNotes = decision.peerNotes {
            for peerId in peerNotes.keys.sorted() {
                guard let note = peerNotes[peerId], !note.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
                    continue
                }
                let displayName = peerDisplayNames[peerId]?.trimmingCharacters(in: .whitespacesAndNewlines)
                let author = (displayName?.isEmpty == false) ? displayName! : peerId
                rows.append(("Peer Notes (\(author))", note))
            }
        }

        var sheetData = ""
        for (idx, row) in rows.enumerated() {
            let r = idx + 1
            sheetData += "<row r=\"\(r)\">"
            sheetData += inlineStringCell(ref: "A\(r)", text: row.0, styleIndex: headerStyle)
            sheetData += inlineStringCell(ref: "B\(r)", text: row.1, styleIndex: bodyStyle)
            sheetData += "</row>"
        }

        return wrapWorksheetXML(
            tabColorARGB: nil,
            tabSelected: false,
            frozenHeaderRows: 0,
            columnWidths: [(1, 1, 26), (2, 2, 84)],
            sheetData: sheetData,
            mergeCells: []
        )
    }

    private static func buildFlowOrCxWorksheet(
        round: FlowRound,
        sheet: FlowSheet,
        affARGB: String,
        negARGB: String,
        styles: inout StyleRegistry
    ) -> String {
        let columns = DebateEvents.deriveColumns(
            eventId: round.event,
            firstSide: round.firstSide,
            sheet: sheet,
            alignSpeeches: false
        )
        let colCount = max(columns.count, 1)

        var sheetData = ""
        var mergeCells: [String] = []
        let dataStartRow: Int

        if sheet.isCrossEx {
            // 2-tier merged period headers on CX sheets
            dataStartRow = 3
            let periodHeaderStyle = styles.styleIndex(
                font: FontSpec(bold: true, colorARGB: neutralTextARGB),
                fillARGB: headerFillARGB,
                border: BorderSpec(bottomARGB: headerBorderARGB),
                horizontalCenter: true
            )

            // Row 1: Period labels merged across each 2-column period
            sheetData += "<row r=\"1\">"
            var colIdx = 0
            while colIdx < columns.count {
                let col = columns[colIdx]
                let ref = "\(columnLetter(for: colIdx))1"
                if case .cx(let periodIndex, let periodLabel, false, _) = col.kind,
                   colIdx + 1 < columns.count,
                   case .cx(let nextPeriod, _, true, _) = columns[colIdx + 1].kind,
                   nextPeriod == periodIndex
                {
                    let nextRef = "\(columnLetter(for: colIdx + 1))1"
                    sheetData += inlineStringCell(ref: ref, text: periodLabel, styleIndex: periodHeaderStyle)
                    sheetData += emptyStyledCell(ref: nextRef, styleIndex: periodHeaderStyle)
                    mergeCells.append("\(ref):\(nextRef)")
                    colIdx += 2
                } else {
                    sheetData += inlineStringCell(ref: ref, text: col.header, styleIndex: periodHeaderStyle)
                    colIdx += 1
                }
            }
            sheetData += "</row>"

            // Row 2: Question/Response or Aff/Neg subheaders
            sheetData += "<row r=\"2\">"
            for (idx, col) in columns.enumerated() {
                let textARGB = colorARGB(for: col.side, affARGB: affARGB, negARGB: negARGB)
                let subHeaderStyle = styles.styleIndex(
                    font: FontSpec(bold: true, colorARGB: textARGB),
                    fillARGB: headerFillARGB,
                    border: BorderSpec(bottomARGB: headerBorderARGB)
                )
                sheetData += inlineStringCell(ref: "\(columnLetter(for: idx))2", text: col.header, styleIndex: subHeaderStyle)
            }
            sheetData += "</row>"
        } else {
            // 1-tier speech header row on flow sheets
            dataStartRow = 2
            sheetData += "<row r=\"1\">"
            for (idx, col) in columns.enumerated() {
                let textARGB = colorARGB(for: col.side, affARGB: affARGB, negARGB: negARGB)
                let headerStyle = styles.styleIndex(
                    font: FontSpec(bold: true, colorARGB: textARGB),
                    fillARGB: headerFillARGB,
                    border: BorderSpec(bottomARGB: headerBorderARGB)
                )
                sheetData += inlineStringCell(ref: "\(columnLetter(for: idx))1", text: col.header, styleIndex: headerStyle)
            }
            sheetData += "</row>"
        }

        // Determine last non-empty row (text or metadata) so trailing empty rows are trimmed
        let lastNonEmptyRow = findLastNonEmptyRow(in: sheet, colCount: columns.count)
        if let lastRow = lastNonEmptyRow {
            for r in 0...lastRow {
                let excelRow = dataStartRow + r
                var rowCells = ""
                for (cIdx, col) in columns.enumerated() {
                    guard let dataCol = col.dataIndex else { continue }
                    let text = sheet.text(at: r, col: dataCol)
                    let meta = sheet.cellMeta(at: r, col: dataCol)
                    if text.isEmpty && meta.isEmpty {
                        continue
                    }

                    let sideARGB = colorARGB(for: col.side, affARGB: affARGB, negARGB: negARGB)
                    let textARGB = (meta.kicked == true) ? mutedTextARGB : sideARGB
                    let font = FontSpec(
                        bold: meta.bold == true,
                        strike: meta.kicked == true,
                        colorARGB: textARGB
                    )
                    let fillARGB: String? = (meta.highlight == true) ? highlightFillARGB : nil
                    let border = BorderSpec(
                        leftARGB: (meta.group == true) ? sideARGB : nil,
                        bottomARGB: (meta.card == true) ? sideARGB : nil,
                        diagonalARGB: (meta.kicked == true) ? mutedTextARGB : nil
                    )
                    let styleIdx = styles.styleIndex(font: font, fillARGB: fillARGB, border: border)
                    let ref = "\(columnLetter(for: cIdx))\(excelRow)"
                    if text.isEmpty {
                        rowCells += emptyStyledCell(ref: ref, styleIndex: styleIdx)
                    } else {
                        rowCells += inlineStringCell(ref: ref, text: text, styleIndex: styleIdx)
                    }
                }
                if !rowCells.isEmpty {
                    sheetData += "<row r=\"\(excelRow)\">\(rowCells)</row>"
                }
            }
        }

        // Side-colored tab color on flow sheets only (per EBB_SPEC §7)
        let tabColorARGB: String? = sheet.isCrossEx ? nil : colorARGB(for: sheet.group, affARGB: affARGB, negARGB: negARGB)
        let frozenRows = sheet.isCrossEx ? 2 : 1

        return wrapWorksheetXML(
            tabColorARGB: tabColorARGB,
            tabSelected: false,
            frozenHeaderRows: frozenRows,
            columnWidths: [(1, colCount, 28)],
            sheetData: sheetData,
            mergeCells: mergeCells
        )
    }

    private static func findLastNonEmptyRow(in sheet: FlowSheet, colCount: Int) -> Int? {
        let totalRows = sheet.rowCount
        guard totalRows > 0, colCount > 0 else { return nil }
        for r in stride(from: totalRows - 1, through: 0, by: -1) {
            for c in 0..<colCount {
                if !sheet.text(at: r, col: c).isEmpty || !sheet.cellMeta(at: r, col: c).isEmpty {
                    return r
                }
            }
        }
        return nil
    }

    private static func fullName(_ debater: Debater) -> String {
        [debater.first, debater.last]
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
            .joined(separator: " ")
    }

    private static func colorARGB(for side: Side?, affARGB: String, negARGB: String) -> String {
        switch side {
        case .aff: return affARGB
        case .neg: return negARGB
        case nil: return neutralTextARGB
        }
    }

    private static func inlineStringCell(ref: String, text: String, styleIndex: Int) -> String {
        "<c r=\"\(ref)\" s=\"\(styleIndex)\" t=\"inlineStr\"><is><t xml:space=\"preserve\">\(xmlEscape(text))</t></is></c>"
    }

    private static func emptyStyledCell(ref: String, styleIndex: Int) -> String {
        "<c r=\"\(ref)\" s=\"\(styleIndex)\"/>"
    }

    private static func wrapWorksheetXML(
        tabColorARGB: String?,
        tabSelected: Bool,
        frozenHeaderRows: Int,
        columnWidths: [(min: Int, max: Int, width: Double)],
        sheetData: String,
        mergeCells: [String]
    ) -> String {
        var xml = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>"
        xml += "<worksheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\">"

        if let tabColorARGB {
            xml += "<sheetPr><tabColor rgb=\"\(tabColorARGB)\"/></sheetPr>"
        }

        xml += "<sheetViews><sheetView"
        if tabSelected {
            xml += " tabSelected=\"1\""
        }
        xml += " workbookViewId=\"0\">"
        if frozenHeaderRows > 0 {
            let topLeftRow = frozenHeaderRows + 1
            xml += "<pane ySplit=\"\(frozenHeaderRows)\" topLeftCell=\"A\(topLeftRow)\" activePane=\"bottomLeft\" state=\"frozen\"/>"
        }
        xml += "</sheetView></sheetViews>"
        xml += "<sheetFormatPr defaultRowHeight=\"18\"/>"

        if !columnWidths.isEmpty {
            xml += "<cols>"
            for spec in columnWidths {
                xml += "<col min=\"\(spec.min)\" max=\"\(spec.max)\" width=\"\(spec.width)\" customWidth=\"1\"/>"
            }
            xml += "</cols>"
        }

        xml += "<sheetData>\(sheetData)</sheetData>"

        if !mergeCells.isEmpty {
            xml += "<mergeCells count=\"\(mergeCells.count)\">"
            for ref in mergeCells {
                xml += "<mergeCell ref=\"\(ref)\"/>"
            }
            xml += "</mergeCells>"
        }

        xml += "</worksheet>"
        return xml
    }

    // MARK: - OOXML Package Boilerplate

    private static func buildContentTypesXML(sheetCount: Int) -> String {
        var xml = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>"
        xml += "<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\">"
        xml += "<Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/>"
        xml += "<Default Extension=\"xml\" ContentType=\"application/xml\"/>"
        xml += "<Override PartName=\"/xl/workbook.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml\"/>"
        xml += "<Override PartName=\"/xl/styles.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml\"/>"
        for i in 1...sheetCount {
            xml += "<Override PartName=\"/xl/worksheets/sheet\(i).xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml\"/>"
        }
        xml += "</Types>"
        return xml
    }

    private static func buildRootRelsXML() -> String {
        "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>"
            + "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">"
            + "<Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"xl/workbook.xml\"/>"
            + "</Relationships>"
    }

    private static func buildWorkbookXML(sheetNames: [String]) -> String {
        var xml = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>"
        xml += "<workbook xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\">"
        xml += "<sheets>"
        for (idx, name) in sheetNames.enumerated() {
            let id = idx + 1
            xml += "<sheet name=\"\(xmlEscape(name))\" sheetId=\"\(id)\" r:id=\"rId\(id)\"/>"
        }
        xml += "</sheets>"
        xml += "</workbook>"
        return xml
    }

    private static func buildWorkbookRelsXML(sheetCount: Int) -> String {
        var xml = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>"
        xml += "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">"
        for i in 1...sheetCount {
            xml += "<Relationship Id=\"rId\(i)\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet\" Target=\"worksheets/sheet\(i).xml\"/>"
        }
        let stylesRelId = sheetCount + 1
        xml += "<Relationship Id=\"rId\(stylesRelId)\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles\" Target=\"styles.xml\"/>"
        xml += "</Relationships>"
        return xml
    }

    // MARK: - Style Registry

    private struct FontSpec: Hashable {
        var bold: Bool = false
        var strike: Bool = false
        var colorARGB: String = "FF111827"
    }

    private struct BorderSpec: Hashable {
        var leftARGB: String? = nil
        var bottomARGB: String? = nil
        var diagonalARGB: String? = nil
    }

    private struct XfKey: Hashable {
        var fontId: Int
        var fillId: Int
        var borderId: Int
        var horizontalCenter: Bool
    }

    private struct StyleRegistry {
        private var fonts: [FontSpec] = [FontSpec()]
        private var fontIndex: [FontSpec: Int] = [FontSpec(): 0]

        // OOXML requires fills[0] = none and fills[1] = gray125
        private var fills: [String?] = [nil, "__gray125__"]
        private var fillIndex: [String: Int] = [:]

        private var borders: [BorderSpec] = [BorderSpec()]
        private var borderIndex: [BorderSpec: Int] = [BorderSpec(): 0]

        private var xfs: [XfKey] = [XfKey(fontId: 0, fillId: 0, borderId: 0, horizontalCenter: false)]
        private var xfIndex: [XfKey: Int] = [XfKey(fontId: 0, fillId: 0, borderId: 0, horizontalCenter: false): 0]

        mutating func styleIndex(
            font: FontSpec = FontSpec(),
            fillARGB: String? = nil,
            border: BorderSpec = BorderSpec(),
            horizontalCenter: Bool = false
        ) -> Int {
            let fId: Int
            if let existing = fontIndex[font] {
                fId = existing
            } else {
                fId = fonts.count
                fonts.append(font)
                fontIndex[font] = fId
            }

            let flId: Int
            if let fillARGB {
                if let existing = fillIndex[fillARGB] {
                    flId = existing
                } else {
                    flId = fills.count
                    fills.append(fillARGB)
                    fillIndex[fillARGB] = flId
                }
            } else {
                flId = 0
            }

            let bId: Int
            if let existing = borderIndex[border] {
                bId = existing
            } else {
                bId = borders.count
                borders.append(border)
                borderIndex[border] = bId
            }

            let key = XfKey(fontId: fId, fillId: flId, borderId: bId, horizontalCenter: horizontalCenter)
            if let existing = xfIndex[key] {
                return existing
            }
            let idx = xfs.count
            xfs.append(key)
            xfIndex[key] = idx
            return idx
        }

        func renderXML() -> String {
            var xml = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>"
            xml += "<styleSheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\">"

            // Fonts
            xml += "<fonts count=\"\(fonts.count)\">"
            for f in fonts {
                xml += "<font>"
                if f.bold { xml += "<b/>" }
                if f.strike { xml += "<strike/>" }
                xml += "<sz val=\"11\"/>"
                xml += "<color rgb=\"\(f.colorARGB)\"/>"
                xml += "<name val=\"Calibri\"/>"
                xml += "</font>"
            }
            xml += "</fonts>"

            // Fills
            xml += "<fills count=\"\(fills.count)\">"
            for (idx, fill) in fills.enumerated() {
                if idx == 0 {
                    xml += "<fill><patternFill patternType=\"none\"/></fill>"
                } else if idx == 1 {
                    xml += "<fill><patternFill patternType=\"gray125\"/></fill>"
                } else if let rgb = fill {
                    xml += "<fill><patternFill patternType=\"solid\"><fgColor rgb=\"\(rgb)\"/><bgColor indexed=\"64\"/></patternFill></fill>"
                }
            }
            xml += "</fills>"

            // Borders
            xml += "<borders count=\"\(borders.count)\">"
            for b in borders {
                if b.diagonalARGB != nil {
                    xml += "<border diagonalUp=\"1\" diagonalDown=\"1\">"
                } else {
                    xml += "<border>"
                }
                if let left = b.leftARGB {
                    xml += "<left style=\"thick\"><color rgb=\"\(left)\"/></left>"
                } else {
                    xml += "<left/>"
                }
                xml += "<right/>"
                xml += "<top/>"
                if let bottom = b.bottomARGB {
                    xml += "<bottom style=\"medium\"><color rgb=\"\(bottom)\"/></bottom>"
                } else {
                    xml += "<bottom/>"
                }
                if let diag = b.diagonalARGB {
                    xml += "<diagonal style=\"thin\"><color rgb=\"\(diag)\"/></diagonal>"
                } else {
                    xml += "<diagonal/>"
                }
                xml += "</border>"
            }
            xml += "</borders>"

            xml += "<cellStyleXfs count=\"1\"><xf numFmtId=\"0\" fontId=\"0\" fillId=\"0\" borderId=\"0\"/></cellStyleXfs>"

            // Cell Xfs (all cells wrapped & top-aligned)
            xml += "<cellXfs count=\"\(xfs.count)\">"
            for xf in xfs {
                xml += "<xf numFmtId=\"0\" fontId=\"\(xf.fontId)\" fillId=\"\(xf.fillId)\" borderId=\"\(xf.borderId)\" xfId=\"0\" applyFont=\"1\" applyFill=\"1\" applyBorder=\"1\" applyAlignment=\"1\">"
                if xf.horizontalCenter {
                    xml += "<alignment horizontal=\"center\" vertical=\"top\" wrapText=\"1\"/>"
                } else {
                    xml += "<alignment vertical=\"top\" wrapText=\"1\"/>"
                }
                xml += "</xf>"
            }
            xml += "</cellXfs>"

            xml += "<cellStyles count=\"1\"><cellStyle name=\"Normal\" xfId=\"0\" builtinId=\"0\"/></cellStyles>"
            xml += "</styleSheet>"
            return xml
        }
    }
}

// MARK: - Minimal Standards-Compliant ZIP Writer (Store Method 0 + IEEE CRC-32)

/// Minimal PKWARE-compliant ZIP archive writer using Store (method 0) and IEEE 802.3 CRC-32.
struct ZipWriter {
    private struct CentralEntry {
        let pathData: Data
        let crc32: UInt32
        let size: UInt32
        let localHeaderOffset: UInt32
    }

    private var archive = Data()
    private var entries: [CentralEntry] = []

    // DOS date 2026-01-01, time 00:00:00 (valid non-zero DOS date)
    private static let dosTime: UInt16 = 0x0000
    private static let dosDate: UInt16 = 0x5C21
    private static let utf8Flag: UInt16 = 0x0800

    mutating func addEntry(path: String, content: Data) {
        let pathData = Data(path.utf8)
        let crc = Self.crc32(content)
        let size = UInt32(content.count)
        let localOffset = UInt32(archive.count)

        // Local File Header (0x04034b50)
        appendUInt32(0x04034b50, to: &archive)
        appendUInt16(20, to: &archive)              // version needed to extract (2.0)
        appendUInt16(Self.utf8Flag, to: &archive)   // general purpose bit flag (UTF-8)
        appendUInt16(0, to: &archive)               // compression method: Store (0)
        appendUInt16(Self.dosTime, to: &archive)    // last mod file time
        appendUInt16(Self.dosDate, to: &archive)    // last mod file date
        appendUInt32(crc, to: &archive)             // CRC-32
        appendUInt32(size, to: &archive)            // compressed size
        appendUInt32(size, to: &archive)            // uncompressed size
        appendUInt16(UInt16(pathData.count), to: &archive) // filename length
        appendUInt16(0, to: &archive)               // extra field length
        archive.append(pathData)
        archive.append(content)

        entries.append(CentralEntry(
            pathData: pathData,
            crc32: crc,
            size: size,
            localHeaderOffset: localOffset
        ))
    }

    mutating func finalize() -> Data {
        let centralDirOffset = UInt32(archive.count)
        var centralDir = Data()

        for entry in entries {
            // Central Directory File Header (0x02014b50)
            appendUInt32(0x02014b50, to: &centralDir)
            appendUInt16(20, to: &centralDir)            // version made by
            appendUInt16(20, to: &centralDir)            // version needed to extract
            appendUInt16(Self.utf8Flag, to: &centralDir) // general purpose bit flag (UTF-8)
            appendUInt16(0, to: &centralDir)             // compression method: Store (0)
            appendUInt16(Self.dosTime, to: &centralDir)  // last mod file time
            appendUInt16(Self.dosDate, to: &centralDir)  // last mod file date
            appendUInt32(entry.crc32, to: &centralDir)   // CRC-32
            appendUInt32(entry.size, to: &centralDir)    // compressed size
            appendUInt32(entry.size, to: &centralDir)    // uncompressed size
            appendUInt16(UInt16(entry.pathData.count), to: &centralDir) // filename length
            appendUInt16(0, to: &centralDir)             // extra field length
            appendUInt16(0, to: &centralDir)             // file comment length
            appendUInt16(0, to: &centralDir)             // disk number start
            appendUInt16(0, to: &centralDir)             // internal file attributes
            appendUInt32(0, to: &centralDir)             // external file attributes
            appendUInt32(entry.localHeaderOffset, to: &centralDir) // relative offset of local header
            centralDir.append(entry.pathData)
        }

        let centralDirSize = UInt32(centralDir.count)
        archive.append(centralDir)

        // End of Central Directory Record (0x06054b50)
        appendUInt32(0x06054b50, to: &archive)
        appendUInt16(0, to: &archive)                        // number of this disk
        appendUInt16(0, to: &archive)                        // disk where central directory starts
        appendUInt16(UInt16(entries.count), to: &archive)    // entries on this disk
        appendUInt16(UInt16(entries.count), to: &archive)    // total entries
        appendUInt32(centralDirSize, to: &archive)           // size of central directory
        appendUInt32(centralDirOffset, to: &archive)         // offset of start of central directory
        appendUInt16(0, to: &archive)                        // comment length

        return archive
    }

    // MARK: IEEE 802.3 CRC-32

    private static let crcTable: [UInt32] = {
        (0..<256).map { i -> UInt32 in
            var c = UInt32(i)
            for _ in 0..<8 {
                if (c & 1) != 0 {
                    c = 0xEDB88320 ^ (c >> 1)
                } else {
                    c >>= 1
                }
            }
            return c
        }
    }()

    static func crc32(_ data: Data) -> UInt32 {
        var crc: UInt32 = 0xFFFFFFFF
        for byte in data {
            let idx = Int((crc ^ UInt32(byte)) & 0xFF)
            crc = crcTable[idx] ^ (crc >> 8)
        }
        return crc ^ 0xFFFFFFFF
    }

    private func appendUInt16(_ value: UInt16, to data: inout Data) {
        var le = value.littleEndian
        withUnsafeBytes(of: &le) { data.append(contentsOf: $0) }
    }

    private func appendUInt32(_ value: UInt32, to data: inout Data) {
        var le = value.littleEndian
        withUnsafeBytes(of: &le) { data.append(contentsOf: $0) }
    }
}
