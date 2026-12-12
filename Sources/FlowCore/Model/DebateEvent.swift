import Foundation

/// Competitive sides. Internally always `aff` / `neg`; user-facing text
/// translates through the active event's `SideLabel` (e.g. Gov / Opp in Parli).
public enum Side: String, Codable, CaseIterable, Hashable, Sendable {
    case aff
    case neg

    public var opposite: Side {
        self == .aff ? .neg : .aff
    }
}

/// Supported debate event formats.
public enum EventId: String, Codable, CaseIterable, Hashable, Sendable {
    case policy
    case pf
    case ld
    case parli
}

/// One speech column definition belonging to a side.
public struct SpeechDef: Equatable, Hashable, Sendable {
    public let id: String
    public let name: String
    public let short: String
    public let side: Side
    public let aliases: [String]

    public init(id: String, name: String, short: String, side: Side, aliases: [String] = []) {
        self.id = id
        self.name = name
        self.short = short
        self.side = side
        self.aliases = aliases
    }

    /// All searchable terms for this speech (name, short label, and hidden aliases).
    public var searchTerms: String {
        ([name, short] + aliases).joined(separator: " ")
    }
}

/// One cross-examination period spanning two columns.
public struct CrossExPeriod: Equatable, Hashable, Sendable {
    public enum Questioner: String, Equatable, Hashable, Sendable {
        case first
        case second
    }

    public let label: String
    public let questioner: Questioner

    public init(label: String, questioner: Questioner) {
        self.label = label
        self.questioner = questioner
    }
}

public struct CrossExDef: Equatable, Hashable, Sendable {
    public let title: String
    public let periods: [CrossExPeriod]
    /// When `true` (Public Forum crossfire), columns are labeled by side instead of Question/Response.
    public let shared: Bool

    public init(title: String, periods: [CrossExPeriod], shared: Bool = false) {
        self.title = title
        self.periods = periods
        self.shared = shared
    }
}

/// Display labels and speaker slots for a side within a debate event.
public struct SideLabel: Equatable, Hashable, Sendable {
    public let label: String
    public let firstSpeaker: String
    public let secondSpeaker: String

    public init(label: String, speakers: (String, String)) {
        self.label = label
        self.firstSpeaker = speakers.0
        self.secondSpeaker = speakers.1
    }
}

/// Full structural definition of a debate format.
public struct EventDef: Equatable, Hashable, Sendable {
    public let id: EventId
    public let name: String
    public let aff: [SpeechDef]
    public let neg: [SpeechDef]
    public let variableOrder: Bool
    public let crossEx: CrossExDef?
    public let affLabel: SideLabel
    public let negLabel: SideLabel

    public func label(for side: Side) -> SideLabel {
        side == .aff ? affLabel : negLabel
    }

    /// Strictly alternates the two sides starting with `firstSide`.
    public func speechOrder(firstSide: Side = .aff) -> [SpeechDef] {
        let effectiveFirst = variableOrder ? firstSide : .aff
        let first = effectiveFirst == .aff ? aff : neg
        let second = effectiveFirst == .aff ? neg : aff
        let count = max(first.count, second.count)
        var order: [SpeechDef] = []
        order.reserveCapacity(first.count + second.count)
        for i in 0..<count {
            if i < first.count { order.append(first[i]) }
            if i < second.count { order.append(second[i]) }
        }
        return order
    }
}

/// Derived column descriptor for rendering, navigation, and export.
/// Columns are never persisted; they are always computed from `(event, firstSide, sheet, alignSpeeches)`.
public struct DerivedColumn: Equatable, Hashable, Sendable {
    public enum Kind: Equatable, Hashable, Sendable {
        case speech(SpeechDef)
        case cx(periodIndex: Int, periodLabel: String, isRightColumn: Bool, side: Side)
        case spacer
        case overflow(index: Int)
    }

    /// Visual column index in the grid (including leading spacers when `alignSpeeches` is enabled).
    public let visualIndex: Int
    /// Underlying index into `sheet.data[row]` (`nil` for inert spacer columns).
    public let dataIndex: Int?
    public let header: String
    public let fullTitle: String
    public let side: Side?
    public let kind: Kind

    public var isSpacer: Bool {
        if case .spacer = kind { return true }
        return false
    }

    public var isEditable: Bool { !isSpacer }

    public var speech: SpeechDef? {
        if case .speech(let def) = kind { return def }
        return nil
    }
}

/// Static registry of all supported debate events matching `EBB_SPEC.md` §1.2.
public enum DebateEvents {
    private static let defaultAff = SideLabel(label: "Aff", speakers: ("1A", "2A"))
    private static let defaultNeg = SideLabel(label: "Neg", speakers: ("1N", "2N"))

    public static let policy = EventDef(
        id: .policy,
        name: "Policy",
        aff: [
            SpeechDef(id: "1ac", name: "1AC", short: "1AC", side: .aff),
            SpeechDef(id: "2ac", name: "2AC", short: "2AC", side: .aff),
            SpeechDef(id: "1ar", name: "1AR", short: "1AR", side: .aff),
            SpeechDef(id: "2ar", name: "2AR", short: "2AR", side: .aff),
        ],
        neg: [
            SpeechDef(id: "1nc", name: "1NC", short: "1NC", side: .neg),
            SpeechDef(id: "block", name: "Block", short: "Block", side: .neg, aliases: ["2NC", "1NR"]),
            SpeechDef(id: "2nr", name: "2NR", short: "2NR", side: .neg),
        ],
        variableOrder: false,
        crossEx: CrossExDef(
            title: "CX",
            periods: [
                CrossExPeriod(label: "1AC CX", questioner: .second),
                CrossExPeriod(label: "1NC CX", questioner: .first),
                CrossExPeriod(label: "2AC CX", questioner: .second),
                CrossExPeriod(label: "2NC CX", questioner: .first),
            ]
        ),
        affLabel: defaultAff,
        negLabel: defaultNeg
    )

    public static let pf = EventDef(
        id: .pf,
        name: "Public Forum",
        aff: [
            SpeechDef(id: "ac", name: "Aff Constructive", short: "AC", side: .aff),
            SpeechDef(id: "ar", name: "Aff Rebuttal", short: "AR", side: .aff),
            SpeechDef(id: "as", name: "Aff Summary", short: "AS", side: .aff),
            SpeechDef(id: "af", name: "Aff Final Focus", short: "AF", side: .aff),
        ],
        neg: [
            SpeechDef(id: "nc", name: "Neg Constructive", short: "NC", side: .neg),
            SpeechDef(id: "nr", name: "Neg Rebuttal", short: "NR", side: .neg),
            SpeechDef(id: "ns", name: "Neg Summary", short: "NS", side: .neg),
            SpeechDef(id: "nf", name: "Neg Final Focus", short: "NF", side: .neg),
        ],
        variableOrder: true,
        crossEx: CrossExDef(
            title: "Cross-Examination",
            periods: [
                CrossExPeriod(label: "First Cross", questioner: .first),
                CrossExPeriod(label: "Second Cross", questioner: .first),
                CrossExPeriod(label: "Grand Cross", questioner: .first),
            ],
            shared: true
        ),
        affLabel: defaultAff,
        negLabel: defaultNeg
    )

    public static let ld = EventDef(
        id: .ld,
        name: "Lincoln-Douglas",
        aff: [
            SpeechDef(id: "1ac", name: "1AC", short: "1AC", side: .aff),
            SpeechDef(id: "1ar", name: "1AR", short: "1AR", side: .aff),
            SpeechDef(id: "2ar", name: "2AR", short: "2AR", side: .aff),
        ],
        neg: [
            SpeechDef(id: "1nc", name: "1NC", short: "1NC", side: .neg),
            SpeechDef(id: "2nr", name: "2NR", short: "2NR", side: .neg),
        ],
        variableOrder: false,
        crossEx: CrossExDef(
            title: "CX",
            periods: [
                CrossExPeriod(label: "1AC CX", questioner: .second),
                CrossExPeriod(label: "1NC CX", questioner: .first),
            ]
        ),
        affLabel: defaultAff,
        negLabel: defaultNeg
    )

    public static let parli = EventDef(
        id: .parli,
        name: "Parliamentary",
        aff: [
            SpeechDef(id: "pm", name: "Prime Minister", short: "PM", side: .aff, aliases: ["PMC", "Prime Minister Constructive", "1AC"]),
            SpeechDef(id: "mgc", name: "Member of the Government Constructive", short: "MGC", side: .aff, aliases: ["2AC"]),
            SpeechDef(id: "pmr", name: "Prime Minister Rebuttal", short: "PMR", side: .aff, aliases: ["1AR"]),
        ],
        neg: [
            SpeechDef(id: "loc", name: "Leader of the Opposition Constructive", short: "LOC", side: .neg, aliases: ["1NC"]),
            SpeechDef(id: "block", name: "Opposition Block", short: "Block", side: .neg, aliases: ["MOC", "Member of the Opposition Constructive", "2NC", "LOR", "Leader of the Opposition Rebuttal", "1NR"]),
        ],
        variableOrder: false,
        crossEx: nil,
        affLabel: SideLabel(label: "Gov", speakers: ("PM", "MG")),
        negLabel: SideLabel(label: "Opp", speakers: ("LO", "MO"))
    )

    public static func event(for id: EventId?) -> EventDef {
        switch id ?? .policy {
        case .policy: return policy
        case .pf: return pf
        case .ld: return ld
        case .parli: return parli
        }
    }

    public static func event(forRawId raw: String?) -> EventDef {
        event(for: raw.flatMap(EventId.init(rawValue:)))
    }

    /// Derives the complete column list for a sheet, respecting `alignSpeeches` and preserving overflow columns.
    public static func deriveColumns(
        eventId: EventId?,
        firstSide: Side?,
        sheet: FlowSheet,
        alignSpeeches: Bool = false
    ) -> [DerivedColumn] {
        let def = event(for: eventId)
        let effectiveFirst = def.variableOrder ? (firstSide ?? .aff) : .aff
        let maxStoredCols = sheet.maxColumnCount

        if sheet.effectiveKind == .cx {
            guard let cx = def.crossEx else {
                return overflowColumns(startingVisual: 0, startingData: 0, totalDataCols: maxStoredCols)
            }
            var cols: [DerivedColumn] = []
            for (pIndex, period) in cx.periods.enumerated() {
                let leftSide: Side = period.questioner == .first ? effectiveFirst : effectiveFirst.opposite
                let rightSide: Side = leftSide.opposite
                let leftHeader = cx.shared ? def.label(for: leftSide).label : "Question"
                let rightHeader = cx.shared ? def.label(for: rightSide).label : "Response"

                let baseIdx = pIndex * 2
                cols.append(DerivedColumn(
                    visualIndex: baseIdx,
                    dataIndex: baseIdx,
                    header: leftHeader,
                    fullTitle: "\(period.label) — \(leftHeader)",
                    side: leftSide,
                    kind: .cx(periodIndex: pIndex, periodLabel: period.label, isRightColumn: false, side: leftSide)
                ))
                cols.append(DerivedColumn(
                    visualIndex: baseIdx + 1,
                    dataIndex: baseIdx + 1,
                    header: rightHeader,
                    fullTitle: "\(period.label) — \(rightHeader)",
                    side: rightSide,
                    kind: .cx(periodIndex: pIndex, periodLabel: period.label, isRightColumn: true, side: rightSide)
                ))
            }
            if maxStoredCols > cols.count {
                cols.append(contentsOf: overflowColumns(startingVisual: cols.count, startingData: cols.count, totalDataCols: maxStoredCols))
            }
            return cols
        }

        let order = def.speechOrder(firstSide: effectiveFirst)
        let startIndex: Int
        if let startId = sheet.startSpeechId, let idx = order.firstIndex(where: { $0.id == startId }) {
            startIndex = idx
        } else if let idx = order.firstIndex(where: { $0.side == sheet.group }) {
            startIndex = idx
        } else {
            startIndex = 0
        }

        let activeSpeeches = Array(order.dropFirst(startIndex))
        let leadingSpacers = alignSpeeches ? startIndex : 0

        var cols: [DerivedColumn] = []
        cols.reserveCapacity(leadingSpacers + max(activeSpeeches.count, maxStoredCols))

        for s in 0..<leadingSpacers {
            cols.append(DerivedColumn(
                visualIndex: s,
                dataIndex: nil,
                header: "",
                fullTitle: "",
                side: nil,
                kind: .spacer
            ))
        }

        for (offset, speech) in activeSpeeches.enumerated() {
            cols.append(DerivedColumn(
                visualIndex: leadingSpacers + offset,
                dataIndex: offset,
                header: speech.short,
                fullTitle: speech.name,
                side: speech.side,
                kind: .speech(speech)
            ))
        }

        if maxStoredCols > activeSpeeches.count {
            cols.append(contentsOf: overflowColumns(
                startingVisual: leadingSpacers + activeSpeeches.count,
                startingData: activeSpeeches.count,
                totalDataCols: maxStoredCols
            ))
        }

        return cols
    }

    private static func overflowColumns(startingVisual: Int, startingData: Int, totalDataCols: Int) -> [DerivedColumn] {
        guard totalDataCols > startingData else { return [] }
        return (startingData..<totalDataCols).enumerated().map { offset, dataIdx in
            DerivedColumn(
                visualIndex: startingVisual + offset,
                dataIndex: dataIdx,
                header: "Extra \(offset + 1)",
                fullTitle: "Overflow Column \(offset + 1)",
                side: nil,
                kind: .overflow(index: offset)
            )
        }
    }
}
