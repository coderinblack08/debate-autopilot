import Foundation

/// Canonical `.ebb` file format version (`EBB_SPEC.md` §10).
public let flowFileVersion: Int = 3
/// Maximum total cells permitted across all sheets in a single round (`EBB_SPEC.md` §10).
public let maxRoundCells: Int = 2_000_000
/// Maximum serialized `.ebb` payload size in bytes (64 MiB, `EBB_SPEC.md` §10).
public let maxFlowBytes: Int = 64 * 1024 * 1024

/// Strict validation and serialization errors for `.ebb` files and legacy backups.
public enum EbbFileError: Error, LocalizedError, Equatable, Sendable {
    case payloadTooLarge(bytes: Int, limit: Int)
    case tooManyCells(count: Int, limit: Int)
    case invalidJSON(String)
    case invalidRootObject
    case missingVersion
    case retiredVersion(Int)
    case unsupportedNewerVersion(Int)
    case missingRound
    case forbiddenKey(String)
    case invalidMetaKey(String)
    case invalidVote(String)
    case invalidSchema(String)
    case emptyLegacyBackup

    public var errorDescription: String? {
        switch self {
        case .payloadTooLarge(let bytes, let limit):
            return "Flow file is too large (\(bytes) bytes; maximum is \(limit) bytes)."
        case .tooManyCells(let count, let limit):
            return "Round contains too many cells (\(count); maximum is \(limit))."
        case .invalidJSON(let detail):
            return "Malformed JSON: \(detail)"
        case .invalidRootObject:
            return "Flow file root must be a JSON object."
        case .missingVersion:
            return "Flow file is missing a valid integer 'version' field."
        case .retiredVersion(let version):
            return "Flow file version \(version) is retired; only version \(flowFileVersion) is supported. Use legacy backup import instead."
        case .unsupportedNewerVersion(let version):
            return "Flow file version \(version) is newer than supported version \(flowFileVersion)."
        case .missingRound:
            return "Flow file is missing a valid 'round' object."
        case .forbiddenKey(let key):
            return "Flow file contains forbidden key '\(key)'."
        case .invalidMetaKey(let key):
            return "Sheet metadata contains invalid cell coordinate key '\(key)'."
        case .invalidVote(let value):
            return "Decision vote '\(value)' is invalid; expected 'aff' or 'neg'."
        case .invalidSchema(let detail):
            return "Invalid flow schema: \(detail)"
        case .emptyLegacyBackup:
            return "Legacy backup did not contain any importable rounds."
        }
    }
}

/// Wire envelope for `.ebb` v3 documents: `{ "version": 3, "round": ... }`.
public struct EbbFileEnvelope: Codable, Equatable, Sendable {
    public var version: Int
    public var round: FlowRound

    public init(version: Int = EbbFileCodec.flowFileVersion, round: FlowRound) {
        self.version = version
        self.round = round
    }
}

/// Strict `.ebb` v3 encoder/decoder and legacy backup importer.
public enum EbbFileCodec {
    public static let flowFileVersion: Int = FlowCore.flowFileVersion
    public static let maxRoundCells: Int = FlowCore.maxRoundCells
    public static let maxFlowBytes: Int = FlowCore.maxFlowBytes

    private static let forbiddenKeys: Set<String> = ["__proto__", "constructor", "prototype"]
    private static let validSides: Set<String> = ["aff", "neg"]
    private static let validEvents: Set<String> = Set(EventId.allCases.map(\.rawValue))
    private static let validSheetKinds: Set<String> = ["flow", "cx"]

    // MARK: - Public API

    /// Validates and encodes a `FlowRound` as pretty-printed `.ebb` v3 JSON terminated with `\n`.
    public static func encode(_ round: FlowRound) throws -> Data {
        let normalized = round.normalized()
        try validateRoundModel(normalized)

        let envelope = EbbFileEnvelope(version: flowFileVersion, round: normalized)
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
        var data: Data
        do {
            data = try encoder.encode(envelope)
        } catch {
            throw EbbFileError.invalidSchema("Failed to encode round: \(error.localizedDescription)")
        }
        data.append(0x0A) // Trailing newline

        if data.count > maxFlowBytes {
            throw EbbFileError.payloadTooLarge(bytes: data.count, limit: maxFlowBytes)
        }
        return data
    }

    /// Strictly validates and decodes a `.ebb` v3 payload into a normalized `FlowRound`.
    public static func decode(_ data: Data) throws -> FlowRound {
        if data.count > maxFlowBytes {
            throw EbbFileError.payloadTooLarge(bytes: data.count, limit: maxFlowBytes)
        }

        let raw = try parseJSON(data)
        try rejectForbiddenKeys(in: raw)

        guard case .object(let root) = raw else {
            throw EbbFileError.invalidRootObject
        }

        guard let version = root["version"]?.exactInt else {
            throw EbbFileError.missingVersion
        }
        if version < flowFileVersion {
            throw EbbFileError.retiredVersion(version)
        }
        if version > flowFileVersion {
            throw EbbFileError.unsupportedNewerVersion(version)
        }

        guard case .object(let roundDict) = root["round"] else {
            throw EbbFileError.missingRound
        }

        try validateRoundJSON(roundDict)

        let envelope: EbbFileEnvelope
        do {
            envelope = try JSONDecoder().decode(EbbFileEnvelope.self, from: data)
        } catch {
            throw EbbFileError.invalidSchema(error.localizedDescription)
        }

        let normalized = envelope.round.normalized()
        try validateRoundModel(normalized)
        return normalized
    }

    /// Imports single-round or multi-round legacy backup JSON (arrays, `{ rounds: [...] }`,
    /// `{ version, round }`, or bare round objects), assigning fresh `FlowIds.uid(prefix: "round")` IDs.
    public static func importLegacyBackup(_ data: Data) throws -> [FlowRound] {
        if data.count > maxFlowBytes {
            throw EbbFileError.payloadTooLarge(bytes: data.count, limit: maxFlowBytes)
        }

        let raw = try parseJSON(data)
        try rejectForbiddenKeys(in: raw)

        let rawRounds: [[String: JSONValue]]
        switch raw {
        case .array(let array):
            rawRounds = try array.map { item in
                guard case .object(let dict) = item else {
                    throw EbbFileError.invalidSchema("Legacy backup array element must be an object.")
                }
                if case .object(let nested) = dict["round"] {
                    return nested
                }
                return dict
            }
        case .object(let dict):
            if case .array(let roundsArray) = dict["rounds"] {
                rawRounds = try roundsArray.map { item in
                    guard case .object(let entry) = item else {
                        throw EbbFileError.invalidSchema("Legacy backup 'rounds' element must be an object.")
                    }
                    if case .object(let nested) = entry["round"] {
                        return nested
                    }
                    return entry
                }
            } else if case .object(let nested) = dict["round"] {
                rawRounds = [nested]
            } else if dict["sheets"] != nil {
                rawRounds = [dict]
            } else {
                throw EbbFileError.invalidSchema("Unrecognized legacy backup structure.")
            }
        default:
            throw EbbFileError.invalidRootObject
        }

        guard !rawRounds.isEmpty else {
            throw EbbFileError.emptyLegacyBackup
        }

        var imported: [FlowRound] = []
        imported.reserveCapacity(rawRounds.count)

        let encoder = JSONEncoder()
        let decoder = JSONDecoder()
        for rawRound in rawRounds {
            let sanitized = try sanitizeLegacyRoundJSON(rawRound)
            try validateRoundJSON(sanitized)

            let roundData = try encoder.encode(JSONValue.object(sanitized))
            var decoded: FlowRound
            do {
                decoded = try decoder.decode(FlowRound.self, from: roundData)
            } catch {
                throw EbbFileError.invalidSchema("Failed to decode legacy round: \(error.localizedDescription)")
            }

            decoded.id = FlowIds.uid(prefix: "round")
            let normalized = decoded.normalized()
            try validateRoundModel(normalized)
            imported.append(normalized)
        }

        return imported
    }

    // MARK: - Model Validation

    private static func validateRoundModel(_ round: FlowRound) throws {
        guard !round.id.isEmpty else {
            throw EbbFileError.invalidSchema("Round 'id' must not be empty.")
        }

        if let peerNotes = round.scouting.decision?.peerNotes {
            for key in peerNotes.keys where forbiddenKeys.contains(key) {
                throw EbbFileError.forbiddenKey(key)
            }
        }

        var totalCells = 0
        for sheet in round.sheets {
            guard !sheet.id.isEmpty else {
                throw EbbFileError.invalidSchema("Sheet 'id' must not be empty.")
            }
            guard sheet.order.isFinite else {
                throw EbbFileError.invalidSchema("Sheet 'order' must be a finite number.")
            }

            var maxRow = sheet.data.count
            var maxCol = sheet.data.reduce(0) { max($0, $1.count) }
            var dataCells = 0
            for row in sheet.data {
                let (next, overflow) = dataCells.addingReportingOverflow(row.count)
                if overflow || next > maxRoundCells {
                    throw EbbFileError.tooManyCells(count: maxRoundCells + 1, limit: maxRoundCells)
                }
                dataCells = next
            }

            for key in sheet.meta.keys {
                if forbiddenKeys.contains(key) {
                    throw EbbFileError.forbiddenKey(key)
                }
                guard let coord = CellCoord.parseMetaKey(key) else {
                    throw EbbFileError.invalidMetaKey(key)
                }
                if coord.row + 1 > maxRow { maxRow = coord.row + 1 }
                if coord.col + 1 > maxCol { maxCol = coord.col + 1 }
            }

            let effectiveCols = maxRow > 0 ? max(maxCol, 1) : 0
            let (gridArea, areaOverflow) = maxRow.multipliedReportingOverflow(by: effectiveCols)
            if areaOverflow || gridArea > maxRoundCells {
                throw EbbFileError.tooManyCells(count: maxRoundCells + 1, limit: maxRoundCells)
            }

            let sheetCells = max(dataCells, max(gridArea, sheet.meta.count))
            let (newTotal, totalOverflow) = totalCells.addingReportingOverflow(sheetCells)
            if totalOverflow || newTotal > maxRoundCells {
                throw EbbFileError.tooManyCells(count: totalOverflow ? maxRoundCells + 1 : newTotal, limit: maxRoundCells)
            }
            totalCells = newTotal
        }
    }

    // MARK: - Strict JSON AST Validation

    private static func parseJSON(_ data: Data) throws -> JSONValue {
        do {
            return try JSONDecoder().decode(JSONValue.self, from: data)
        } catch {
            throw EbbFileError.invalidJSON(error.localizedDescription)
        }
    }

    private static func rejectForbiddenKeys(in value: JSONValue) throws {
        switch value {
        case .object(let dict):
            for (key, nested) in dict {
                if forbiddenKeys.contains(key) {
                    throw EbbFileError.forbiddenKey(key)
                }
                try rejectForbiddenKeys(in: nested)
            }
        case .array(let array):
            for item in array {
                try rejectForbiddenKeys(in: item)
            }
        default:
            break
        }
    }

    private static func validateRoundJSON(_ dict: [String: JSONValue]) throws {
        guard case .string(let id) = dict["id"], !id.isEmpty else {
            throw EbbFileError.invalidSchema("Round 'id' must be a non-empty string.")
        }
        guard dict["createdAt"]?.exactInt64 != nil else {
            throw EbbFileError.invalidSchema("Round 'createdAt' must be an integer timestamp.")
        }
        guard dict["updatedAt"]?.exactInt64 != nil else {
            throw EbbFileError.invalidSchema("Round 'updatedAt' must be an integer timestamp.")
        }

        if let eventVal = dict["event"], eventVal != .null {
            guard case .string(let eventStr) = eventVal, validEvents.contains(eventStr) else {
                throw EbbFileError.invalidSchema("Round 'event' must be one of \(validEvents.sorted().joined(separator: ", ")).")
            }
        }

        if let firstSideVal = dict["firstSide"], firstSideVal != .null {
            guard case .string(let sideStr) = firstSideVal, validSides.contains(sideStr) else {
                throw EbbFileError.invalidSchema("Round 'firstSide' must be 'aff' or 'neg'.")
            }
        }

        guard case .object(let scoutingDict) = dict["scouting"] else {
            throw EbbFileError.invalidSchema("Round 'scouting' must be an object.")
        }
        try validateScoutingJSON(scoutingDict)

        guard case .array(let sheetsArray) = dict["sheets"] else {
            throw EbbFileError.invalidSchema("Round 'sheets' must be an array.")
        }

        var totalCells = 0
        for item in sheetsArray {
            guard case .object(let sheetDict) = item else {
                throw EbbFileError.invalidSchema("Each element in 'sheets' must be an object.")
            }
            let sheetCells = try validateSheetJSON(sheetDict)
            let (nextTotal, overflow) = totalCells.addingReportingOverflow(sheetCells)
            if overflow || nextTotal > maxRoundCells {
                throw EbbFileError.tooManyCells(count: overflow ? maxRoundCells + 1 : nextTotal, limit: maxRoundCells)
            }
            totalCells = nextTotal
        }
    }

    private static func validateScoutingJSON(_ dict: [String: JSONValue]) throws {
        for optStringKey in ["affSchool", "negSchool", "tournament", "round", "flight", "date", "judge"] {
            if let value = dict[optStringKey], value != .null {
                guard case .string = value else {
                    throw EbbFileError.invalidSchema("Scouting '\(optStringKey)' must be a string or null.")
                }
            }
        }

        for teamKey in ["aff", "neg"] {
            guard case .object(let teamDict) = dict[teamKey] else {
                throw EbbFileError.invalidSchema("Scouting '\(teamKey)' must be an object.")
            }
            for slotKey in ["first", "second"] {
                guard case .object(let debaterDict) = teamDict[slotKey],
                      case .string = debaterDict["first"],
                      case .string = debaterDict["last"]
                else {
                    throw EbbFileError.invalidSchema("Scouting '\(teamKey).\(slotKey)' must have string 'first' and 'last'.")
                }
            }
        }

        if let decisionVal = dict["decision"], decisionVal != .null {
            guard case .object(let decisionDict) = decisionVal else {
                throw EbbFileError.invalidSchema("Scouting 'decision' must be an object or null.")
            }
            if let voteVal = decisionDict["vote"], voteVal != .null {
                guard case .string(let voteStr) = voteVal else {
                    throw EbbFileError.invalidVote(voteVal.description)
                }
                guard validSides.contains(voteStr) else {
                    throw EbbFileError.invalidVote(voteStr)
                }
            }
            if let rfdVal = decisionDict["rfd"], rfdVal != .null {
                guard case .string = rfdVal else {
                    throw EbbFileError.invalidSchema("Decision 'rfd' must be a string or null.")
                }
            }
            if let peerVal = decisionDict["peerNotes"], peerVal != .null {
                guard case .object(let peerDict) = peerVal else {
                    throw EbbFileError.invalidSchema("Decision 'peerNotes' must be an object or null.")
                }
                for (peerId, note) in peerDict {
                    if forbiddenKeys.contains(peerId) {
                        throw EbbFileError.forbiddenKey(peerId)
                    }
                    guard case .string = note else {
                        throw EbbFileError.invalidSchema("Decision 'peerNotes[\(peerId)]' must be a string.")
                    }
                }
            }
        }
    }

    private static func validateSheetJSON(_ dict: [String: JSONValue]) throws -> Int {
        guard case .string(let id) = dict["id"], !id.isEmpty else {
            throw EbbFileError.invalidSchema("Sheet 'id' must be a non-empty string.")
        }
        guard case .string = dict["title"] else {
            throw EbbFileError.invalidSchema("Sheet 'title' must be a string.")
        }
        guard case .string(let groupStr) = dict["group"], validSides.contains(groupStr) else {
            throw EbbFileError.invalidSchema("Sheet 'group' must be 'aff' or 'neg'.")
        }
        guard let order = dict["order"]?.finiteDouble, order.isFinite else {
            throw EbbFileError.invalidSchema("Sheet 'order' must be a finite number.")
        }
        if let kindVal = dict["kind"], kindVal != .null {
            guard case .string(let kindStr) = kindVal, validSheetKinds.contains(kindStr) else {
                throw EbbFileError.invalidSchema("Sheet 'kind' must be 'flow' or 'cx'.")
            }
        }
        if let startVal = dict["startSpeechId"], startVal != .null {
            guard case .string = startVal else {
                throw EbbFileError.invalidSchema("Sheet 'startSpeechId' must be a string or null.")
            }
        }

        guard case .array(let dataRows) = dict["data"] else {
            throw EbbFileError.invalidSchema("Sheet 'data' must be a 2D array.")
        }

        var maxRow = dataRows.count
        var maxCol = 0
        var dataCells = 0
        for rowVal in dataRows {
            guard case .array(let row) = rowVal else {
                throw EbbFileError.invalidSchema("Each row in sheet 'data' must be an array.")
            }
            if row.count > maxCol { maxCol = row.count }
            let (nextCells, overflow) = dataCells.addingReportingOverflow(row.count)
            if overflow || nextCells > maxRoundCells {
                throw EbbFileError.tooManyCells(count: maxRoundCells + 1, limit: maxRoundCells)
            }
            dataCells = nextCells

            for cell in row {
                switch cell {
                case .string, .null:
                    break
                default:
                    throw EbbFileError.invalidSchema("Cell values in sheet 'data' must be strings or null.")
                }
            }
        }

        guard case .object(let metaDict) = dict["meta"] else {
            throw EbbFileError.invalidSchema("Sheet 'meta' must be an object.")
        }

        for (key, value) in metaDict {
            if forbiddenKeys.contains(key) {
                throw EbbFileError.forbiddenKey(key)
            }
            guard let coord = CellCoord.parseMetaKey(key) else {
                throw EbbFileError.invalidMetaKey(key)
            }
            if coord.row + 1 > maxRow { maxRow = coord.row + 1 }
            if coord.col + 1 > maxCol { maxCol = coord.col + 1 }

            guard case .object(let cellMetaDict) = value else {
                throw EbbFileError.invalidSchema("Sheet 'meta[\(key)]' must be an object.")
            }
            try validateCellMetaJSON(cellMetaDict, key: key)
        }

        let effectiveCols = maxRow > 0 ? max(maxCol, 1) : 0
        let (area, areaOverflow) = maxRow.multipliedReportingOverflow(by: effectiveCols)
        if areaOverflow || area > maxRoundCells {
            throw EbbFileError.tooManyCells(count: maxRoundCells + 1, limit: maxRoundCells)
        }
        return max(dataCells, max(area, metaDict.count))
    }

    private static func validateCellMetaJSON(_ dict: [String: JSONValue], key: String) throws {
        for boolField in ["bold", "highlight", "card", "group", "kicked", "extended"] {
            if let val = dict[boolField], val != .null {
                guard case .bool = val else {
                    throw EbbFileError.invalidSchema("Meta '\(key).\(boolField)' must be a boolean.")
                }
            }
        }
        if let sourceVal = dict["source"], sourceVal != .null {
            guard case .object(let src) = sourceVal,
                  case .string = src["app"],
                  case .string = src["token"]
            else {
                throw EbbFileError.invalidSchema("Meta '\(key).source' must have string 'app' and 'token'.")
            }
            if let k = src["key"], k != .null {
                guard case .string = k else {
                    throw EbbFileError.invalidSchema("Meta '\(key).source.key' must be a string or null.")
                }
            }
            if let t = src["title"], t != .null {
                guard case .string = t else {
                    throw EbbFileError.invalidSchema("Meta '\(key).source.title' must be a string or null.")
                }
            }
        }
        if let answersVal = dict["answers"], answersVal != .null {
            guard case .object(let ans) = answersVal,
                  case .string = ans["sheetId"],
                  let r = ans["row"]?.exactInt, r >= 0,
                  let c = ans["col"]?.exactInt, c >= 0
            else {
                throw EbbFileError.invalidSchema("Meta '\(key).answers' must have string 'sheetId' and non-negative integer 'row'/'col'.")
            }
        }
    }

    // MARK: - Legacy Normalization

    private static func sanitizeLegacyRoundJSON(_ raw: [String: JSONValue]) throws -> [String: JSONValue] {
        var out = raw
        let now = FlowIds.nowMs()

        if case .string(let id) = out["id"], !id.isEmpty {
            // Valid placeholder; caller replaces with fresh round ID after decode
        } else {
            out["id"] = .string(FlowIds.uid(prefix: "round"))
        }
        if out["createdAt"]?.exactInt64 == nil {
            out["createdAt"] = .int(now)
        }
        if out["updatedAt"]?.exactInt64 == nil {
            out["updatedAt"] = .int(now)
        }

        var scouting: [String: JSONValue]
        if case .object(let existing) = out["scouting"] {
            scouting = existing
        } else {
            scouting = [:]
        }

        for teamKey in ["aff", "neg"] {
            var team: [String: JSONValue]
            if case .object(let existingTeam) = scouting[teamKey] {
                team = existingTeam
            } else {
                team = [:]
            }
            for slotKey in ["first", "second"] {
                var debater: [String: JSONValue]
                if case .object(let existingDebater) = team[slotKey] {
                    debater = existingDebater
                } else {
                    debater = [:]
                }
                if case .string = debater["first"] {} else { debater["first"] = .string("") }
                if case .string = debater["last"] {} else { debater["last"] = .string("") }
                team[slotKey] = .object(debater)
            }
            scouting[teamKey] = .object(team)
        }
        out["scouting"] = .object(scouting)

        guard case .array(let rawSheets) = out["sheets"] else {
            throw EbbFileError.invalidSchema("Legacy round must contain a 'sheets' array.")
        }

        var sanitizedSheets: [JSONValue] = []
        for (idx, item) in rawSheets.enumerated() {
            guard case .object(var s) = item else {
                throw EbbFileError.invalidSchema("Legacy sheet entry must be an object.")
            }
            if case .string(let sid) = s["id"], !sid.isEmpty {} else {
                s["id"] = .string(FlowIds.uid(prefix: "sheet"))
            }
            if case .string = s["title"] {} else { s["title"] = .string("\(idx + 1).") }
            if case .string = s["group"] {} else { s["group"] = .string("aff") }
            if s["order"]?.finiteDouble == nil { s["order"] = .double(Double(idx)) }
            if s["data"] == nil { s["data"] = .array([]) }
            if s["meta"] == nil { s["meta"] = .object([:]) }
            sanitizedSheets.append(.object(s))
        }
        out["sheets"] = .array(sanitizedSheets)
        return out
    }

    // MARK: - Strict Cross-Platform JSON AST

    private struct DynamicCodingKey: CodingKey {
        var stringValue: String
        var intValue: Int?

        init?(stringValue: String) {
            self.stringValue = stringValue
            self.intValue = nil
        }

        init?(intValue: Int) {
            self.stringValue = String(intValue)
            self.intValue = intValue
        }
    }

    private enum JSONValue: Codable, Equatable {
        case object([String: JSONValue])
        case array([JSONValue])
        case string(String)
        case int(Int64)
        case double(Double)
        case bool(Bool)
        case null

        init(from decoder: Decoder) throws {
            if let container = try? decoder.container(keyedBy: DynamicCodingKey.self) {
                var dict: [String: JSONValue] = [:]
                dict.reserveCapacity(container.allKeys.count)
                for key in container.allKeys {
                    dict[key.stringValue] = try container.decode(JSONValue.self, forKey: key)
                }
                self = .object(dict)
            } else if var unkeyed = try? decoder.unkeyedContainer() {
                var arr: [JSONValue] = []
                while !unkeyed.isAtEnd {
                    arr.append(try unkeyed.decode(JSONValue.self))
                }
                self = .array(arr)
            } else {
                let single = try decoder.singleValueContainer()
                if single.decodeNil() {
                    self = .null
                } else if let b = try? single.decode(Bool.self) {
                    self = .bool(b)
                } else if let i = try? single.decode(Int64.self) {
                    self = .int(i)
                } else if let d = try? single.decode(Double.self) {
                    self = .double(d)
                } else if let s = try? single.decode(String.self) {
                    self = .string(s)
                } else {
                    throw DecodingError.dataCorruptedError(in: single, debugDescription: "Unsupported JSON value")
                }
            }
        }

        func encode(to encoder: Encoder) throws {
            switch self {
            case .object(let dict):
                var container = encoder.container(keyedBy: DynamicCodingKey.self)
                for (k, v) in dict {
                    try container.encode(v, forKey: DynamicCodingKey(stringValue: k)!)
                }
            case .array(let arr):
                var container = encoder.unkeyedContainer()
                for item in arr {
                    try container.encode(item)
                }
            case .string(let s):
                var single = encoder.singleValueContainer()
                try single.encode(s)
            case .int(let i):
                var single = encoder.singleValueContainer()
                try single.encode(i)
            case .double(let d):
                var single = encoder.singleValueContainer()
                try single.encode(d)
            case .bool(let b):
                var single = encoder.singleValueContainer()
                try single.encode(b)
            case .null:
                var single = encoder.singleValueContainer()
                try single.encodeNil()
            }
        }

        var exactInt: Int? {
            switch self {
            case .int(let i): return Int(exactly: i)
            case .double(let d) where d.isFinite && d.rounded() == d: return Int(exactly: d)
            default: return nil
            }
        }

        var exactInt64: Int64? {
            switch self {
            case .int(let i): return i
            case .double(let d) where d.isFinite && d.rounded() == d: return Int64(exactly: d)
            default: return nil
            }
        }

        var finiteDouble: Double? {
            switch self {
            case .int(let i): return Double(i)
            case .double(let d) where d.isFinite: return d
            default: return nil
            }
        }

        var description: String {
            switch self {
            case .string(let s): return s
            case .int(let i): return String(i)
            case .double(let d): return String(d)
            case .bool(let b): return String(b)
            case .null: return "null"
            case .object: return "{...}"
            case .array: return "[...]"
            }
        }
    }
}
