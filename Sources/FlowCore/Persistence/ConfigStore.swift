import Foundation

// MARK: - Config Enums & Supporting Types

public enum ThemeMode: String, Codable, CaseIterable, Hashable, Sendable {
    case light
    case dark
    case system
}

public enum SidebarPosition: String, Codable, CaseIterable, Hashable, Sendable {
    case left
    case top
    case bottom
}

public enum CardMirrorTextType: String, Codable, CaseIterable, Hashable, Sendable {
    case analytic
    case tag
    case block
    case hat
    case pocket
    case body
}

public struct SavedContact: Codable, Equatable, Hashable, Sendable {
    public var name: String
    public var relay: String?

    public init(name: String, relay: String? = nil) {
        self.name = name
        self.relay = relay
    }
}

// MARK: - Complete Application Configuration (§11)

/// Complete application configuration covering every setting in `EBB_SPEC.md` §11.
public struct AppConfig: Codable, Equatable, Sendable {
    public static let defaultAffColor: String = "#1D4ED8"
    public static let defaultNegColor: String = "#DC2626"

    // Display
    public var theme: ThemeMode
    public var flowFont: String
    public var defaultGridZoom: Double
    public var scrollZoom: Bool
    public var alignSpeeches: Bool
    public var boldCells: Bool
    public var affColor: String?
    public var negColor: String?
    public var tooltips: Bool
    public var speakingWpm: Int
    public var sidebarCollapsed: Bool
    public var sidebarWidth: Int
    public var sidebarPosition: SidebarPosition

    // Editor
    public var insertPaste: Bool
    public var appendEdit: Bool
    public var cxEnterAlternates: Bool
    public var rfdOpen: Bool
    public var rfdVim: Bool
    public var argMarker: String
    public var flowsDir: String?
    public var decisionSpeeches: Int

    // CardMirror
    public var cardmirrorEnabled: Bool
    public var cardmirrorSpaceArguments: Bool
    public var cardmirrorTextType: CardMirrorTextType
    public var cardmirrorPushEdits: Bool

    // Collaboration
    public var collabEnabled: Bool
    public var collabRelayEnabled: Bool
    public var collabListenEnabled: Bool
    public var collabShowViewers: Bool
    public var collabName: String
    public var contacts: [String: SavedContact]

    // Keyboard
    public var keymapOverrides: [String: String]

    // Updates
    public var autoCheckEnabled: Bool

    public init(
        theme: ThemeMode = .system,
        flowFont: String = "",
        defaultGridZoom: Double = 1.0,
        scrollZoom: Bool = true,
        alignSpeeches: Bool = false,
        boldCells: Bool = false,
        affColor: String? = nil,
        negColor: String? = nil,
        tooltips: Bool = true,
        speakingWpm: Int = 250,
        sidebarCollapsed: Bool = false,
        sidebarWidth: Int = 220,
        sidebarPosition: SidebarPosition = .left,
        insertPaste: Bool = false,
        appendEdit: Bool = false,
        cxEnterAlternates: Bool = true,
        rfdOpen: Bool = false,
        rfdVim: Bool = false,
        argMarker: String = "%Speech% #%Number% ",
        flowsDir: String? = nil,
        decisionSpeeches: Int = 2,
        cardmirrorEnabled: Bool = false,
        cardmirrorSpaceArguments: Bool = false,
        cardmirrorTextType: CardMirrorTextType = .analytic,
        cardmirrorPushEdits: Bool = false,
        collabEnabled: Bool = false,
        collabRelayEnabled: Bool = true,
        collabListenEnabled: Bool = false,
        collabShowViewers: Bool = true,
        collabName: String = "",
        contacts: [String: SavedContact] = [:],
        keymapOverrides: [String: String] = [:],
        autoCheckEnabled: Bool = false
    ) {
        self.theme = theme
        self.flowFont = flowFont
        self.defaultGridZoom = defaultGridZoom
        self.scrollZoom = scrollZoom
        self.alignSpeeches = alignSpeeches
        self.boldCells = boldCells
        self.affColor = affColor
        self.negColor = negColor
        self.tooltips = tooltips
        self.speakingWpm = speakingWpm
        self.sidebarCollapsed = sidebarCollapsed
        self.sidebarWidth = sidebarWidth
        self.sidebarPosition = sidebarPosition
        self.insertPaste = insertPaste
        self.appendEdit = appendEdit
        self.cxEnterAlternates = cxEnterAlternates
        self.rfdOpen = rfdOpen
        self.rfdVim = rfdVim
        self.argMarker = argMarker
        self.flowsDir = flowsDir
        self.decisionSpeeches = decisionSpeeches
        self.cardmirrorEnabled = cardmirrorEnabled
        self.cardmirrorSpaceArguments = cardmirrorSpaceArguments
        self.cardmirrorTextType = cardmirrorTextType
        self.cardmirrorPushEdits = cardmirrorPushEdits
        self.collabEnabled = collabEnabled
        self.collabRelayEnabled = collabRelayEnabled
        self.collabListenEnabled = collabListenEnabled
        self.collabShowViewers = collabShowViewers
        self.collabName = collabName
        self.contacts = contacts
        self.keymapOverrides = keymapOverrides
        self.autoCheckEnabled = autoCheckEnabled
    }

    public static let `default` = AppConfig()

    public var effectiveAffColor: String {
        guard let c = affColor?.trimmingCharacters(in: .whitespacesAndNewlines), !c.isEmpty else {
            return Self.defaultAffColor
        }
        return c
    }

    public var effectiveNegColor: String {
        guard let c = negColor?.trimmingCharacters(in: .whitespacesAndNewlines), !c.isEmpty else {
            return Self.defaultNegColor
        }
        return c
    }
}

// MARK: - TOML Codec with Comment Preservation

/// Reads and writes human-editable `config.toml` preserving user comments (`# ...`)
/// and section structure (`[keymap.*]`, `[contacts.*]`, `[update]`), gracefully falling
/// back to defaults on invalid or malformed values.
public enum ConfigTomlCodec {
    private enum TomlValue: Equatable {
        case string(String)
        case int(Int)
        case double(Double)
        case bool(Bool)
    }

    // MARK: Decode

    /// Parses a `config.toml` document into `AppConfig`. Invalid or out-of-range values
    /// silently fall back to `AppConfig.default`.
    public static func decode(_ toml: String) -> AppConfig {
        let defaults = AppConfig.default
        var config = defaults
        var currentSection: [String] = []
        var pendingContacts: [String: (name: String?, relay: String?)] = [:]

        let lines = splitLines(toml)
        for rawLine in lines {
            let trimmed = rawLine.trimmingCharacters(in: .whitespaces)
            if trimmed.isEmpty || trimmed.hasPrefix("#") {
                continue
            }

            if trimmed.hasPrefix("[") {
                if let sectionPath = parseSectionHeader(trimmed) {
                    currentSection = sectionPath
                    if sectionPath.count == 2 && sectionPath[0] == "contacts" {
                        let endpointId = sectionPath[1]
                        if pendingContacts[endpointId] == nil {
                            pendingContacts[endpointId] = (nil, nil)
                        }
                    }
                }
                continue
            }

            guard let (key, value) = parseKeyValue(rawLine) else { continue }
            applyEntry(
                section: currentSection,
                key: key,
                value: value,
                defaults: defaults,
                config: &config,
                pendingContacts: &pendingContacts
            )
        }

        for (endpointId, fields) in pendingContacts {
            if let name = fields.name {
                let relay = (fields.relay?.isEmpty == true) ? nil : fields.relay
                config.contacts[endpointId] = SavedContact(name: name, relay: relay)
            }
        }

        return config
    }

    // MARK: Encode

    /// Serializes `AppConfig` to `config.toml`. When `existingToml` is supplied, preserves
    /// standalone comments, inline comments, blank lines, and existing section ordering.
    public static func encode(_ config: AppConfig, preserving existingToml: String? = nil) -> String {
        let desiredSections = buildDesiredSections(from: config)
        guard let existingToml, !existingToml.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            return renderFresh(sections: desiredSections)
        }
        return renderPreserving(existingToml: existingToml, desiredSections: desiredSections)
    }

    // MARK: Desired State Representation

    private struct SectionSpec {
        let path: [String]
        let entries: [(key: String, renderedValue: String)]
    }

    private static func buildDesiredSections(from config: AppConfig) -> [SectionSpec] {
        var sections: [SectionSpec] = []

        // Root table: Display, Editor, CardMirror, Collaboration preferences
        var rootEntries: [(String, String)] = [
            ("theme", formatString(config.theme.rawValue)),
            ("flowFont", formatString(config.flowFont)),
            ("defaultGridZoom", formatDouble(config.defaultGridZoom)),
            ("scrollZoom", formatBool(config.scrollZoom)),
            ("alignSpeeches", formatBool(config.alignSpeeches)),
            ("boldCells", formatBool(config.boldCells)),
        ]
        if let affColor = config.affColor, !affColor.isEmpty {
            rootEntries.append(("affColor", formatString(affColor)))
        }
        if let negColor = config.negColor, !negColor.isEmpty {
            rootEntries.append(("negColor", formatString(negColor)))
        }
        rootEntries.append(contentsOf: [
            ("tooltips", formatBool(config.tooltips)),
            ("speakingWpm", "\(config.speakingWpm)"),
            ("sidebarCollapsed", formatBool(config.sidebarCollapsed)),
            ("sidebarWidth", "\(config.sidebarWidth)"),
            ("sidebarPosition", formatString(config.sidebarPosition.rawValue)),
            ("insertPaste", formatBool(config.insertPaste)),
            ("appendEdit", formatBool(config.appendEdit)),
            ("cxEnterAlternates", formatBool(config.cxEnterAlternates)),
            ("rfdOpen", formatBool(config.rfdOpen)),
            ("rfdVim", formatBool(config.rfdVim)),
            ("argMarker", formatString(config.argMarker)),
        ])
        if let flowsDir = config.flowsDir, !flowsDir.isEmpty {
            rootEntries.append(("flowsDir", formatString(flowsDir)))
        }
        rootEntries.append(contentsOf: [
            ("decisionSpeeches", "\(config.decisionSpeeches)"),
            ("cardmirrorEnabled", formatBool(config.cardmirrorEnabled)),
            ("cardmirrorSpaceArguments", formatBool(config.cardmirrorSpaceArguments)),
            ("cardmirrorTextType", formatString(config.cardmirrorTextType.rawValue)),
            ("cardmirrorPushEdits", formatBool(config.cardmirrorPushEdits)),
            ("collabEnabled", formatBool(config.collabEnabled)),
            ("collabRelayEnabled", formatBool(config.collabRelayEnabled)),
            ("collabListenEnabled", formatBool(config.collabListenEnabled)),
            ("collabShowViewers", formatBool(config.collabShowViewers)),
            ("collabName", formatString(config.collabName)),
        ])
        sections.append(SectionSpec(path: [], entries: rootEntries))

        // [update]
        sections.append(SectionSpec(path: ["update"], entries: [
            ("autoCheckEnabled", formatBool(config.autoCheckEnabled)),
        ]))

        // [keymap.*] grouped by command prefix
        var keymapGroups: [[String]: [(String, String)]] = [:]
        for commandId in config.keymapOverrides.keys.sorted() {
            guard let chord = config.keymapOverrides[commandId] else { continue }
            let parts = commandId.split(separator: ".", omittingEmptySubsequences: false).map(String.init)
            if parts.count >= 2 {
                let path = ["keymap"] + parts.dropLast()
                let leaf = parts.last!
                keymapGroups[path, default: []].append((leaf, formatString(chord)))
            } else {
                keymapGroups[["keymap"], default: []].append((commandId, formatString(chord)))
            }
        }
        let sortedKeymapPaths = keymapGroups.keys.sorted { $0.joined(separator: ".") < $1.joined(separator: ".") }
        for path in sortedKeymapPaths {
            if let entries = keymapGroups[path] {
                sections.append(SectionSpec(path: path, entries: entries))
            }
        }

        // [contacts.<endpointId>]
        for endpointId in config.contacts.keys.sorted() {
            guard let contact = config.contacts[endpointId] else { continue }
            var entries: [(String, String)] = [("name", formatString(contact.name))]
            if let relay = contact.relay, !relay.isEmpty {
                entries.append(("relay", formatString(relay)))
            }
            sections.append(SectionSpec(path: ["contacts", endpointId], entries: entries))
        }

        return sections
    }

    private static func renderFresh(sections: [SectionSpec]) -> String {
        var lines: [String] = ["# ebb configuration"]
        for (idx, section) in sections.enumerated() {
            if idx > 0 { lines.append("") }
            if !section.path.isEmpty {
                lines.append(formatSectionHeader(section.path))
            }
            for (key, value) in section.entries {
                lines.append("\(formatKey(key)) = \(value)")
            }
        }
        return lines.joined(separator: "\n") + "\n"
    }

    private static func renderPreserving(existingToml: String, desiredSections: [SectionSpec]) -> String {
        // Index desired values by section path -> ordered entries and lookup dictionary
        var desiredByPath: [[String]: [(String, String)]] = [:]
        var desiredLookup: [[String]: [String: String]] = [:]
        for spec in desiredSections {
            desiredByPath[spec.path] = spec.entries
            desiredLookup[spec.path] = Dictionary(uniqueKeysWithValues: spec.entries)
        }

        let managedFlatSections: Set<[String]> = [
            [], ["display"], ["editor"], ["cardmirror"], ["collab"], ["update"]
        ]
        let allRootDesired = desiredLookup[[]] ?? [:]

        // Parse existing document into section blocks so we can mutate in place while preserving comments
        struct Block {
            var path: [String]
            var headerLine: String?
            var bodyLines: [String]
        }

        var blocks: [Block] = [Block(path: [], headerLine: nil, bodyLines: [])]
        for rawLine in splitLines(existingToml) {
            let trimmed = rawLine.trimmingCharacters(in: .whitespaces)
            if trimmed.hasPrefix("["), let sectionPath = parseSectionHeader(trimmed) {
                blocks.append(Block(path: sectionPath, headerLine: rawLine, bodyLines: []))
            } else {
                blocks[blocks.count - 1].bodyLines.append(rawLine)
            }
        }

        var writtenKeysByPath: [[String]: Set<String>] = [:]
        var outputBlocks: [Block] = []

        for var block in blocks {
            let path = block.path
            let isKeymapSection = path.first == "keymap"
            let isContactSection = path.count == 2 && path[0] == "contacts"

            // If this is a managed dynamic section (keymap.* or contacts.*) that no longer exists in config, drop it
            if (isKeymapSection || isContactSection) && desiredLookup[path] == nil {
                continue
            }

            let targetDict: [String: String]?
            if path == [] || path == ["display"] || path == ["editor"] || path == ["cardmirror"] || path == ["collab"] {
                targetDict = allRootDesired
            } else {
                targetDict = desiredLookup[path]
            }

            var updatedBody: [String] = []
            for line in block.bodyLines {
                guard let parsed = parseRawKeyValueLine(line) else {
                    updatedBody.append(line)
                    continue
                }
                let canonicalKey = canonicalizeKey(parsed.key, in: path)
                let trackingPath: [String] = managedFlatSections.contains(path) && path != ["update"] ? [] : path

                if let dict = targetDict {
                    if let newValue = dict[canonicalKey] {
                        let newLine = "\(parsed.leadingWhitespace)\(parsed.rawKey)\(parsed.eqSegment)\(newValue)\(parsed.trailingComment)"
                        updatedBody.append(newLine)
                        writtenKeysByPath[trackingPath, default: []].insert(canonicalKey)
                    } else if isManagedOptionalKey(canonicalKey, in: path) || isKeymapSection || isContactSection {
                        // Key was explicitly removed (e.g., affColor set to nil, contact relay removed, keymap reset)
                        continue
                    } else {
                        // Preserve unknown user-defined keys
                        updatedBody.append(line)
                    }
                } else {
                    updatedBody.append(line)
                }
            }

            block.bodyLines = updatedBody
            outputBlocks.append(block)
        }

        // Insert missing keys into existing sections, or append new sections at the end
        for spec in desiredSections {
            let written = writtenKeysByPath[spec.path] ?? []
            let missing = spec.entries.filter { !written.contains($0.key) }
            guard !missing.isEmpty else { continue }

            if let existingIdx = outputBlocks.firstIndex(where: { $0.path == spec.path }) {
                let additions = missing.map { "\(formatKey($0.key)) = \($0.renderedValue)" }
                // Insert before trailing blank lines of that block so section spacing stays tidy
                var insertAt = outputBlocks[existingIdx].bodyLines.count
                while insertAt > 0 && outputBlocks[existingIdx].bodyLines[insertAt - 1].trimmingCharacters(in: .whitespaces).isEmpty {
                    insertAt -= 1
                }
                outputBlocks[existingIdx].bodyLines.insert(contentsOf: additions, at: insertAt)
            } else {
                let header = spec.path.isEmpty ? nil : formatSectionHeader(spec.path)
                let body = missing.map { "\(formatKey($0.key)) = \($0.renderedValue)" }
                if let last = outputBlocks.last,
                   let lastLine = last.bodyLines.last,
                   !lastLine.trimmingCharacters(in: .whitespaces).isEmpty
                {
                    outputBlocks[outputBlocks.count - 1].bodyLines.append("")
                }
                outputBlocks.append(Block(path: spec.path, headerLine: header, bodyLines: body))
            }
        }

        var resultLines: [String] = []
        for block in outputBlocks {
            if let header = block.headerLine {
                resultLines.append(header)
            }
            resultLines.append(contentsOf: block.bodyLines)
        }

        // Trim excessive trailing blank lines while keeping single trailing newline
        while resultLines.last?.trimmingCharacters(in: .whitespaces).isEmpty == true {
            resultLines.removeLast()
        }
        return resultLines.joined(separator: "\n") + "\n"
    }

    // MARK: Applying Parsed Values with Graceful Fallback

    private static func applyEntry(
        section: [String],
        key rawKey: String,
        value: TomlValue,
        defaults: AppConfig,
        config: inout AppConfig,
        pendingContacts: inout [String: (name: String?, relay: String?)]
    ) {
        if section.first == "keymap" {
            guard case .string(let chord) = value else { return }
            let subpath = section.dropFirst()
            let commandId = subpath.isEmpty ? rawKey : (subpath + [rawKey]).joined(separator: ".")
            if !commandId.isEmpty && !chord.isEmpty {
                config.keymapOverrides[commandId] = chord
            }
            return
        }

        if section.count == 2 && section[0] == "contacts" {
            let endpointId = section[1]
            var entry = pendingContacts[endpointId] ?? (nil, nil)
            if rawKey == "name", case .string(let s) = value {
                entry.name = s
            } else if rawKey == "relay", case .string(let s) = value {
                entry.relay = s
            }
            pendingContacts[endpointId] = entry
            return
        }

        let key = canonicalizeKey(rawKey, in: section)

        if section == ["update"] {
            if key == "autoCheckEnabled", case .bool(let b) = value {
                config.autoCheckEnabled = b
            }
            return
        }

        // Root or optional categorical sections ([display], [editor], [cardmirror], [collab])
        guard section.isEmpty || ["display", "editor", "cardmirror", "collab"].contains(section.first ?? "") else {
            return
        }

        switch key {
        case "theme":
            if case .string(let s) = value, let mode = ThemeMode(rawValue: s) {
                config.theme = mode
            } else {
                config.theme = defaults.theme
            }
        case "flowFont":
            if case .string(let s) = value { config.flowFont = s }
        case "defaultGridZoom":
            if let d = numericDouble(value), d.isFinite, d > 0.1, d <= 5.0 {
                config.defaultGridZoom = d
            } else {
                config.defaultGridZoom = defaults.defaultGridZoom
            }
        case "scrollZoom":
            if case .bool(let b) = value { config.scrollZoom = b }
        case "alignSpeeches":
            if case .bool(let b) = value { config.alignSpeeches = b }
        case "boldCells":
            if case .bool(let b) = value { config.boldCells = b }
        case "affColor":
            if case .string(let s) = value {
                config.affColor = s.isEmpty ? nil : s
            }
        case "negColor":
            if case .string(let s) = value {
                config.negColor = s.isEmpty ? nil : s
            }
        case "tooltips":
            if case .bool(let b) = value { config.tooltips = b }
        case "speakingWpm":
            if case .int(let n) = value, n > 0, n <= 2000 {
                config.speakingWpm = n
            } else {
                config.speakingWpm = defaults.speakingWpm
            }
        case "sidebarCollapsed":
            if case .bool(let b) = value { config.sidebarCollapsed = b }
        case "sidebarWidth":
            if case .int(let n) = value, n >= 80, n <= 1200 {
                config.sidebarWidth = n
            } else {
                config.sidebarWidth = defaults.sidebarWidth
            }
        case "sidebarPosition":
            if case .string(let s) = value, let pos = SidebarPosition(rawValue: s) {
                config.sidebarPosition = pos
            } else {
                config.sidebarPosition = defaults.sidebarPosition
            }
        case "insertPaste":
            if case .bool(let b) = value { config.insertPaste = b }
        case "appendEdit":
            if case .bool(let b) = value { config.appendEdit = b }
        case "cxEnterAlternates":
            if case .bool(let b) = value { config.cxEnterAlternates = b }
        case "rfdOpen":
            if case .bool(let b) = value { config.rfdOpen = b }
        case "rfdVim":
            if case .bool(let b) = value { config.rfdVim = b }
        case "argMarker":
            if case .string(let s) = value { config.argMarker = s }
        case "flowsDir":
            if case .string(let s) = value {
                config.flowsDir = s.isEmpty ? nil : s
            }
        case "decisionSpeeches":
            if case .int(let n) = value, n >= 1, n <= 20 {
                config.decisionSpeeches = n
            } else {
                config.decisionSpeeches = defaults.decisionSpeeches
            }
        case "cardmirrorEnabled":
            if case .bool(let b) = value { config.cardmirrorEnabled = b }
        case "cardmirrorSpaceArguments":
            if case .bool(let b) = value { config.cardmirrorSpaceArguments = b }
        case "cardmirrorTextType":
            if case .string(let s) = value, let kind = CardMirrorTextType(rawValue: s) {
                config.cardmirrorTextType = kind
            } else {
                config.cardmirrorTextType = defaults.cardmirrorTextType
            }
        case "cardmirrorPushEdits":
            if case .bool(let b) = value { config.cardmirrorPushEdits = b }
        case "collabEnabled":
            if case .bool(let b) = value { config.collabEnabled = b }
        case "collabRelayEnabled":
            if case .bool(let b) = value { config.collabRelayEnabled = b }
        case "collabListenEnabled":
            if case .bool(let b) = value { config.collabListenEnabled = b }
        case "collabShowViewers":
            if case .bool(let b) = value { config.collabShowViewers = b }
        case "collabName":
            if case .string(let s) = value { config.collabName = s }
        case "autoCheckEnabled":
            if case .bool(let b) = value { config.autoCheckEnabled = b }
        default:
            break
        }
    }

    private static func numericDouble(_ val: TomlValue) -> Double? {
        switch val {
        case .double(let d): return d
        case .int(let i): return Double(i)
        default: return nil
        }
    }

    private static let snakeToCamel: [String: String] = [
        "flow_font": "flowFont",
        "default_grid_zoom": "defaultGridZoom",
        "scroll_zoom": "scrollZoom",
        "align_speeches": "alignSpeeches",
        "bold_cells": "boldCells",
        "aff_color": "affColor",
        "neg_color": "negColor",
        "speaking_wpm": "speakingWpm",
        "sidebar_collapsed": "sidebarCollapsed",
        "sidebar_width": "sidebarWidth",
        "sidebar_position": "sidebarPosition",
        "insert_paste": "insertPaste",
        "append_edit": "appendEdit",
        "cx_enter_alternates": "cxEnterAlternates",
        "rfd_open": "rfdOpen",
        "rfd_vim": "rfdVim",
        "arg_marker": "argMarker",
        "flows_dir": "flowsDir",
        "decision_speeches": "decisionSpeeches",
        "cardmirror_enabled": "cardmirrorEnabled",
        "cardmirror_space_arguments": "cardmirrorSpaceArguments",
        "cardmirror_text_type": "cardmirrorTextType",
        "cardmirror_push_edits": "cardmirrorPushEdits",
        "collab_enabled": "collabEnabled",
        "collab_relay_enabled": "collabRelayEnabled",
        "collab_listen_enabled": "collabListenEnabled",
        "collab_show_viewers": "collabShowViewers",
        "collab_name": "collabName",
        "auto_check_enabled": "autoCheckEnabled",
    ]

    private static func canonicalizeKey(_ key: String, in section: [String]) -> String {
        if section.first == "keymap" || section.first == "contacts" {
            return key
        }
        return snakeToCamel[key] ?? key
    }

    private static func isManagedOptionalKey(_ key: String, in section: [String]) -> Bool {
        if section.isEmpty {
            return key == "affColor" || key == "negColor" || key == "flowsDir"
        }
        if section.first == "contacts" {
            return key == "relay"
        }
        return false
    }

    // MARK: Low-Level TOML Parsing & Formatting Helpers

    private static func splitLines(_ text: String) -> [String] {
        var normalized = text.replacingOccurrences(of: "\r\n", with: "\n")
        normalized = normalized.replacingOccurrences(of: "\r", with: "\n")
        var lines = normalized.split(separator: "\n", omittingEmptySubsequences: false).map(String.init)
        if lines.last == "" {
            lines.removeLast()
        }
        return lines
    }

    private static func parseSectionHeader(_ trimmedLine: String) -> [String]? {
        guard trimmedLine.hasPrefix("[") else { return nil }
        // Ignore array-of-tables [[...]]
        if trimmedLine.hasPrefix("[[") { return nil }
        // Find matching closing ']' outside quotes
        let chars = Array(trimmedLine)
        var i = 1
        var inDouble = false
        var inSingle = false
        var escaped = false
        var endIdx: Int?
        while i < chars.count {
            let ch = chars[i]
            if inDouble {
                if escaped { escaped = false }
                else if ch == "\\" { escaped = true }
                else if ch == "\"" { inDouble = false }
            } else if inSingle {
                if ch == "'" { inSingle = false }
            } else {
                if ch == "\"" { inDouble = true }
                else if ch == "'" { inSingle = true }
                else if ch == "]" {
                    endIdx = i
                    break
                }
            }
            i += 1
        }
        guard let closeIdx = endIdx else { return nil }
        let trailing = String(chars[(closeIdx + 1)...]).trimmingCharacters(in: .whitespaces)
        if !trailing.isEmpty && !trailing.hasPrefix("#") {
            return nil
        }
        let inner = String(chars[1..<closeIdx])
        return parseDottedKey(inner)
    }

    private static func parseDottedKey(_ input: String) -> [String]? {
        let chars = Array(input)
        var i = 0
        var parts: [String] = []

        while i < chars.count {
            while i < chars.count && (chars[i] == " " || chars[i] == "\t") { i += 1 }
            guard i < chars.count else { break }

            if chars[i] == "\"" {
                guard let (str, nextIdx) = parseBasicString(chars, startingAt: i) else { return nil }
                parts.append(str)
                i = nextIdx
            } else if chars[i] == "'" {
                guard let (str, nextIdx) = parseLiteralString(chars, startingAt: i) else { return nil }
                parts.append(str)
                i = nextIdx
            } else {
                let start = i
                while i < chars.count && chars[i] != "." && chars[i] != " " && chars[i] != "\t" {
                    i += 1
                }
                let segment = String(chars[start..<i])
                guard !segment.isEmpty else { return nil }
                parts.append(segment)
            }

            while i < chars.count && (chars[i] == " " || chars[i] == "\t") { i += 1 }
            if i < chars.count {
                guard chars[i] == "." else { return nil }
                i += 1
            }
        }

        return parts.isEmpty ? nil : parts
    }

    private struct RawKVLine {
        let leadingWhitespace: String
        let rawKey: String
        let key: String
        let eqSegment: String
        let rawValue: String
        let trailingComment: String
    }

    private static func parseRawKeyValueLine(_ line: String) -> RawKVLine? {
        let chars = Array(line)
        var i = 0
        while i < chars.count && (chars[i] == " " || chars[i] == "\t") { i += 1 }
        guard i < chars.count, chars[i] != "#", chars[i] != "[" else { return nil }
        let leadingWhitespace = String(chars[0..<i])

        // Parse key
        let keyStart = i
        let parsedKey: String
        if chars[i] == "\"" {
            guard let (s, next) = parseBasicString(chars, startingAt: i) else { return nil }
            parsedKey = s
            i = next
        } else if chars[i] == "'" {
            guard let (s, next) = parseLiteralString(chars, startingAt: i) else { return nil }
            parsedKey = s
            i = next
        } else {
            while i < chars.count && chars[i] != "=" && chars[i] != " " && chars[i] != "\t" {
                i += 1
            }
            parsedKey = String(chars[keyStart..<i])
            guard !parsedKey.isEmpty else { return nil }
        }
        let rawKey = String(chars[keyStart..<i])

        let eqStart = i
        while i < chars.count && (chars[i] == " " || chars[i] == "\t") { i += 1 }
        guard i < chars.count && chars[i] == "=" else { return nil }
        i += 1
        while i < chars.count && (chars[i] == " " || chars[i] == "\t") { i += 1 }
        let eqSegment = String(chars[eqStart..<i])

        // Split value and trailing inline comment outside quotes
        let valueStart = i
        var inDouble = false
        var inSingle = false
        var escaped = false
        var commentIdx: Int?
        while i < chars.count {
            let ch = chars[i]
            if inDouble {
                if escaped { escaped = false }
                else if ch == "\\" { escaped = true }
                else if ch == "\"" { inDouble = false }
            } else if inSingle {
                if ch == "'" { inSingle = false }
            } else {
                if ch == "\"" { inDouble = true }
                else if ch == "'" { inSingle = true }
                else if ch == "#" {
                    commentIdx = i
                    break
                }
            }
            i += 1
        }

        let valueEnd: Int
        let trailingComment: String
        if let cIdx = commentIdx {
            var trimEnd = cIdx
            while trimEnd > valueStart && (chars[trimEnd - 1] == " " || chars[trimEnd - 1] == "\t") {
                trimEnd -= 1
            }
            valueEnd = trimEnd
            trailingComment = String(chars[trimEnd..<chars.count])
        } else {
            var trimEnd = chars.count
            while trimEnd > valueStart && (chars[trimEnd - 1] == " " || chars[trimEnd - 1] == "\t") {
                trimEnd -= 1
            }
            valueEnd = trimEnd
            trailingComment = ""
        }

        let rawValue = String(chars[valueStart..<valueEnd])
        guard !rawValue.isEmpty else { return nil }
        return RawKVLine(
            leadingWhitespace: leadingWhitespace,
            rawKey: rawKey,
            key: parsedKey,
            eqSegment: eqSegment,
            rawValue: rawValue,
            trailingComment: trailingComment
        )
    }

    private static func parseKeyValue(_ line: String) -> (String, TomlValue)? {
        guard let parsed = parseRawKeyValueLine(line),
              let val = parseValue(parsed.rawValue)
        else { return nil }
        return (parsed.key, val)
    }

    private static func parseValue(_ raw: String) -> TomlValue? {
        let trimmed = raw.trimmingCharacters(in: .whitespaces)
        guard !trimmed.isEmpty else { return nil }
        let chars = Array(trimmed)

        if chars[0] == "\"" {
            guard let (s, endIdx) = parseBasicString(chars, startingAt: 0), endIdx == chars.count else {
                return nil
            }
            return .string(s)
        }
        if chars[0] == "'" {
            guard let (s, endIdx) = parseLiteralString(chars, startingAt: 0), endIdx == chars.count else {
                return nil
            }
            return .string(s)
        }
        if trimmed == "true" { return .bool(true) }
        if trimmed == "false" { return .bool(false) }

        let cleanedNum = trimmed.replacingOccurrences(of: "_", with: "")
        if !cleanedNum.contains(".") && !cleanedNum.contains("e") && !cleanedNum.contains("E"),
           let intVal = Int(cleanedNum)
        {
            return .int(intVal)
        }
        if let doubleVal = Double(cleanedNum), doubleVal.isFinite {
            return .double(doubleVal)
        }
        return nil
    }

    private static func parseBasicString(_ chars: [Character], startingAt start: Int) -> (String, Int)? {
        guard start < chars.count, chars[start] == "\"" else { return nil }
        var i = start + 1
        var out = ""
        while i < chars.count {
            let ch = chars[i]
            if ch == "\"" {
                return (out, i + 1)
            }
            if ch == "\\" {
                i += 1
                guard i < chars.count else { return nil }
                let esc = chars[i]
                switch esc {
                case "\"": out.append("\"")
                case "\\": out.append("\\")
                case "n": out.append("\n")
                case "r": out.append("\r")
                case "t": out.append("\t")
                case "b": out.append("\u{08}")
                case "f": out.append("\u{0C}")
                case "u":
                    guard i + 4 < chars.count else { return nil }
                    let hex = String(chars[(i + 1)...(i + 4)])
                    guard let code = UInt32(hex, radix: 16), let scalar = UnicodeScalar(code) else { return nil }
                    out.append(Character(scalar))
                    i += 4
                default:
                    return nil
                }
            } else {
                out.append(ch)
            }
            i += 1
        }
        return nil
    }

    private static func parseLiteralString(_ chars: [Character], startingAt start: Int) -> (String, Int)? {
        guard start < chars.count, chars[start] == "'" else { return nil }
        var i = start + 1
        var out = ""
        while i < chars.count {
            let ch = chars[i]
            if ch == "'" {
                return (out, i + 1)
            }
            out.append(ch)
            i += 1
        }
        return nil
    }

    private static func isBareKey(_ key: String) -> Bool {
        guard !key.isEmpty else { return false }
        return key.unicodeScalars.allSatisfy { scalar in
            let v = scalar.value
            return (v >= 0x41 && v <= 0x5A) // A-Z
                || (v >= 0x61 && v <= 0x7A) // a-z
                || (v >= 0x30 && v <= 0x39) // 0-9
                || v == 0x5F || v == 0x2D   // _ or -
        }
    }

    private static func formatKey(_ key: String) -> String {
        isBareKey(key) ? key : formatString(key)
    }

    private static func formatSectionHeader(_ path: [String]) -> String {
        "[\(path.map(formatKey).joined(separator: "."))]"
    }

    private static func formatString(_ value: String) -> String {
        var out = "\""
        for scalar in value.unicodeScalars {
            switch scalar {
            case "\"": out += "\\\""
            case "\\": out += "\\\\"
            case "\n": out += "\\n"
            case "\r": out += "\\r"
            case "\t": out += "\\t"
            case "\u{08}": out += "\\b"
            case "\u{0C}": out += "\\f"
            default:
                if scalar.value < 0x20 || scalar.value == 0x7F {
                    out += String(format: "\\u%04X", scalar.value)
                } else {
                    out.unicodeScalars.append(scalar)
                }
            }
        }
        out += "\""
        return out
    }

    private static func formatBool(_ value: Bool) -> String {
        value ? "true" : "false"
    }

    private static func formatDouble(_ value: Double) -> String {
        if value.rounded() == value {
            return String(format: "%.1f", value)
        }
        return String(value)
    }
}

// MARK: - Config File Store

/// File-backed store for `config.toml` that preserves user comments across updates.
public struct ConfigStore: Sendable {
    public let fileURL: URL

    public init(fileURL: URL) {
        self.fileURL = fileURL
    }

    /// Loads `AppConfig` from `config.toml`, returning `AppConfig.default` if missing.
    public func load() -> AppConfig {
        guard let text = try? String(contentsOf: fileURL, encoding: .utf8) else {
            return .default
        }
        return ConfigTomlCodec.decode(text)
    }

    /// Writes `AppConfig` atomically to `config.toml`, preserving existing comments and layout.
    public func save(_ config: AppConfig) throws {
        let existing = try? String(contentsOf: fileURL, encoding: .utf8)
        let rendered = ConfigTomlCodec.encode(config, preserving: existing)
        try AtomicFileIO.writeAtomically(Data(rendered.utf8), to: fileURL)
    }
}
