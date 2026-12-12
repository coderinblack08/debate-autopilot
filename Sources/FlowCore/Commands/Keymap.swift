import Foundation

// MARK: - KeyChord (§4)

/// Platform-aware keyboard shortcut chord.
///
/// Canonical format follows `ebb`'s `FLAT_KEYMAP`:
/// - Modifiers in fixed order: `Meta`, `Ctrl`, `Alt`, (`Shift` for non-letter keys)
/// - Single ASCII letters encode `Shift` via case (`"Meta+b"` vs `"Meta+H"`).
/// - macOS display uses standard symbols (`⌘B`, `⌘⇧H`, `⌥\`, `⌘↩`).
public struct KeyChord: Equatable, Hashable, Sendable, CustomStringConvertible {
    public var meta: Bool
    public var ctrl: Bool
    public var alt: Bool
    public var shift: Bool
    /// Normalized key name: lowercase for single ASCII letters (`"a"`..`"z"`),
    /// canonical name for special keys (`"Enter"`, `"ArrowUp"`, `"Backspace"`, `"\\"`, etc.).
    public var key: String

    public init(
        meta: Bool = false,
        ctrl: Bool = false,
        alt: Bool = false,
        shift: Bool = false,
        key: String
    ) {
        let normalized = Self.normalizeKey(key)
        self.meta = meta
        self.ctrl = ctrl
        self.alt = alt
        self.shift = shift || normalized.impliedShift
        self.key = normalized.key
    }

    /// Parses a canonical or user-written chord string (e.g. `"Meta+b"`, `"Meta+H"`, `"Meta+Shift+h"`, `"Alt+\\"`, `"Meta+Enter"`).
    public init?(_ raw: String) {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }

        // Split on `+`, carefully handling a literal `+` key at the end (e.g. `"Meta++"` or `"+"`).
        var tokens: [String] = []
        var buffer = ""
        var i = trimmed.startIndex
        while i < trimmed.endIndex {
            let ch = trimmed[i]
            if ch == "+" {
                let next = trimmed.index(after: i)
                if next == trimmed.endIndex {
                    // Trailing literal `+` key (e.g. `"Meta++"` or `"+"`).
                    buffer.append(ch)
                } else {
                    tokens.append(buffer)
                    buffer = ""
                }
            } else {
                buffer.append(ch)
            }
            i = trimmed.index(after: i)
        }
        tokens.append(buffer)

        guard let rawKey = tokens.last, !rawKey.isEmpty else { return nil }

        var meta = false
        var ctrl = false
        var alt = false
        var shift = false

        for mod in tokens.dropLast() {
            switch mod.lowercased() {
            case "meta", "cmd", "command", "mod":
                meta = true
            case "ctrl", "control":
                ctrl = true
            case "alt", "opt", "option":
                alt = true
            case "shift":
                shift = true
            default:
                return nil
            }
        }

        let normalized = Self.normalizeKey(rawKey)
        guard !normalized.key.isEmpty else { return nil }

        self.meta = meta
        self.ctrl = ctrl
        self.alt = alt
        self.shift = shift || normalized.impliedShift
        self.key = normalized.key
    }

    /// Canonical string representation matching `ebb`'s `FLAT_KEYMAP` (e.g. `"Meta+b"`, `"Meta+H"`, `"Alt+\\"`, `"Meta+Enter"`).
    public var canonical: String {
        var parts: [String] = []
        if meta { parts.append("Meta") }
        if ctrl { parts.append("Ctrl") }
        if alt { parts.append("Alt") }

        let isSingleLetter = Self.isSingleLowercaseASCIILetter(key)
        if shift && !isSingleLetter {
            parts.append("Shift")
        }
        parts.append(shift && isSingleLetter ? key.uppercased() : key)
        return parts.joined(separator: "+")
    }

    public var description: String { canonical }

    /// macOS display string using Apple key symbols (e.g. `⌘B`, `⌘⇧H`, `⌥\`, `⌘↩`).
    public var macDisplayString: String {
        var out = ""
        if ctrl { out += "⌃" }
        if meta { out += "⌘" }
        if alt { out += "⌥" }
        if shift { out += "⇧" }
        out += Self.macKeySymbol(for: key)
        return out
    }

    /// Platform-aware human display string.
    public func displayString(isMac: Bool = true) -> String {
        if isMac { return macDisplayString }
        var parts: [String] = []
        if ctrl || meta { parts.append("Ctrl") }
        if alt { parts.append("Alt") }
        if shift { parts.append("Shift") }
        parts.append(Self.isSingleLowercaseASCIILetter(key) ? key.uppercased() : key)
        return parts.joined(separator: "+")
    }

    private static func isSingleLowercaseASCIILetter(_ s: String) -> Bool {
        guard s.count == 1, let scalar = s.unicodeScalars.first else { return false }
        return scalar.value >= 97 && scalar.value <= 122
    }

    private static func isSingleUppercaseASCIILetter(_ s: String) -> Bool {
        guard s.count == 1, let scalar = s.unicodeScalars.first else { return false }
        return scalar.value >= 65 && scalar.value <= 90
    }

    private static func normalizeKey(_ raw: String) -> (key: String, impliedShift: Bool) {
        if isSingleUppercaseASCIILetter(raw) {
            return (raw.lowercased(), true)
        }
        if isSingleLowercaseASCIILetter(raw) {
            return (raw, false)
        }
        switch raw.lowercased() {
        case "enter", "return": return ("Enter", false)
        case "backspace": return ("Backspace", false)
        case "delete", "del": return ("Delete", false)
        case "escape", "esc": return ("Escape", false)
        case "tab": return ("Tab", false)
        case "space", " ": return ("Space", false)
        case "arrowup", "up": return ("ArrowUp", false)
        case "arrowdown", "down": return ("ArrowDown", false)
        case "arrowleft", "left": return ("ArrowLeft", false)
        case "arrowright", "right": return ("ArrowRight", false)
        default:
            if raw.count >= 2 && (raw.first == "f" || raw.first == "F"), Int(raw.dropFirst()) != nil {
                return (raw.uppercased(), false)
            }
            return (raw, false)
        }
    }

    private static func macKeySymbol(for key: String) -> String {
        if isSingleLowercaseASCIILetter(key) {
            return key.uppercased()
        }
        switch key {
        case "Enter": return "↩"
        case "Backspace": return "⌫"
        case "Delete": return "⌦"
        case "Escape": return "⎋"
        case "Tab": return "⇥"
        case "Space": return "Space"
        case "ArrowUp": return "↑"
        case "ArrowDown": return "↓"
        case "ArrowLeft": return "←"
        case "ArrowRight": return "→"
        default: return key
        }
    }
}

extension KeyChord: Codable {
    public init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        let raw = try container.decode(String.self)
        guard let parsed = KeyChord(raw) else {
            throw DecodingError.dataCorruptedError(in: container, debugDescription: "Invalid KeyChord: \(raw)")
        }
        self = parsed
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        try container.encode(canonical)
    }
}

// MARK: - Keymap (§4 & §10)

public enum Keymap {
    /// OS-reserved chords (`Mod+A/C/V/X/Q` and `Ctrl+A/C/V/X/Q`) that cannot be bound (§4).
    public static let reservedChords: Set<KeyChord> = Set([
        "Meta+a", "Meta+c", "Meta+v", "Meta+x", "Meta+q",
        "Ctrl+a", "Ctrl+c", "Ctrl+v", "Ctrl+x", "Ctrl+q",
    ].compactMap(KeyChord.init))

    /// Default flat keymap matching `ebb`'s `FLAT_KEYMAP`.
    /// Commands absent from this dictionary are palette-only by default and remain user-bindable.
    public static let defaultBindings: [CommandId: KeyChord] = {
        let pairs: [(CommandId, String)] = [
            // Window
            (.windowNew, "Meta+N"),
            (.windowClose, "Meta+W"),

            // Flow / File
            (.flowNew, "Meta+n"),
            (.flowOpen, "Meta+o"),
            (.flowSave, "Meta+s"),
            (.flowSaveAs, "Meta+S"),
            (.flowExport, "Meta+E"),
            (.flowClose, "Meta+w"),

            // Edit
            (.editUndo, "Meta+z"),
            (.editRedo, "Meta+Z"),

            // Format
            (.formatToggleBold, "Meta+b"),
            (.formatToggleHighlight, "Meta+H"),
            (.formatToggleCard, "Meta+u"),
            (.formatToggleGroup, "Meta+g"),
            (.formatToggleKicked, "Meta+X"),

            // Row
            (.rowInsertAbove, "Meta+Shift+ArrowUp"),
            (.rowInsertBelow, "Meta+Shift+ArrowDown"),
            (.rowDelete, "Meta+Backspace"),

            // Cell
            (.cellInsert, "Meta+Enter"),
            (.cellInsertBelow, "Meta+Shift+Enter"),
            (.cellMove, "Meta+m"),
            (.cellExtend, "Meta+e"),
            (.cellNumberArg, "Meta+."),
            (.cellJumpToSource, "Meta+j"),
            (.cellSendToDoc, "Meta+D"),

            // Sheet
            (.sheetPrev, "Alt+ArrowUp"),
            (.sheetNext, "Alt+ArrowDown"),
            (.sheetMoveUp, "Meta+Alt+ArrowUp"),
            (.sheetMoveDown, "Meta+Alt+ArrowDown"),
            (.sheetExtendUp, "Alt+Shift+ArrowUp"),
            (.sheetExtendDown, "Alt+Shift+ArrowDown"),
            (.sheetNewAff, "Meta+Alt+a"),
            (.sheetNewNeg, "Meta+Alt+n"),
            (.sheetRename, "Meta+r"),
            (.sheetQuickSwitch, "Meta+k"),
            (.sheetJump1, "Meta+1"),
            (.sheetJump2, "Meta+2"),
            (.sheetJump3, "Meta+3"),
            (.sheetJump4, "Meta+4"),
            (.sheetJump5, "Meta+5"),
            (.sheetJump6, "Meta+6"),
            (.sheetJump7, "Meta+7"),
            (.sheetJump8, "Meta+8"),
            (.sheetJump9, "Meta+9"),

            // Round
            (.roundSwapOrder, "Meta+Alt+s"),

            // Panels, Views & Workspace
            (.settingsOpen, "Meta+,"),
            (.infoOpen, "Meta+i"),
            (.rfdToggle, "Meta+d"),
            (.viewDecision, "Meta+Alt+d"),
            (.helpOpen, "Meta+/"),
            (.sidebarToggle, "Meta+\\"),
            (.viewZoomIn, "Meta+="),
            (.viewZoomOut, "Meta+-"),

            // Split View
            (.splitToggle, "Alt+\\"),
            (.splitFocusLeft, "Alt+ArrowLeft"),
            (.splitFocusRight, "Alt+ArrowRight"),

            // Command Palette
            (.paletteOpen, "Meta+P"),
        ]

        var map: [CommandId: KeyChord] = [:]
        map.reserveCapacity(pairs.count)
        for (cmd, raw) in pairs {
            if let chord = KeyChord(raw) {
                map[cmd] = chord
            }
        }
        return map
    }()

    public static func isReserved(_ chord: KeyChord) -> Bool {
        reservedChords.contains(chord)
    }

    public static func isReserved(_ raw: String) -> Bool {
        guard let chord = KeyChord(raw) else { return false }
        return isReserved(chord)
    }

    /// Computes effective bindings by applying user `overrides` onto `defaultBindings`.
    /// - Empty string `""` explicitly unbinds the command.
    /// - Reserved or unparseable chords are ignored so OS shortcuts can never be hijacked.
    public static func effectiveBindings(overrides: [CommandId: String] = [:]) -> [CommandId: KeyChord] {
        var result = defaultBindings
        for (cmd, raw) in overrides {
            let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            if trimmed.isEmpty {
                result.removeValue(forKey: cmd)
                continue
            }
            guard let chord = KeyChord(trimmed), !isReserved(chord) else {
                continue
            }
            result[cmd] = chord
        }
        return result
    }

    /// Updates a user override dictionary with a new binding (or `nil` to unbind).
    /// Returns `false` if `chord` is OS-reserved.
    @discardableResult
    public static func setOverride(
        command: CommandId,
        chord: KeyChord?,
        in overrides: inout [CommandId: String]
    ) -> Bool {
        if let chord {
            guard !isReserved(chord) else { return false }
            if defaultBindings[command] == chord {
                overrides.removeValue(forKey: command)
            } else {
                overrides[command] = chord.canonical
            }
            return true
        } else {
            if defaultBindings[command] == nil {
                overrides.removeValue(forKey: command)
            } else {
                overrides[command] = ""
            }
            return true
        }
    }

    /// Resets a single command back to its default binding.
    public static func resetOverride(command: CommandId, in overrides: inout [CommandId: String]) {
        overrides.removeValue(forKey: command)
    }

    /// Resolves a pressed `KeyChord` to its bound `CommandId`, respecting overrides priority if a chord is duplicated.
    public static func command(
        for chord: KeyChord,
        overrides: [CommandId: String] = [:]
    ) -> CommandId? {
        let bindings = effectiveBindings(overrides: overrides)
        // Prefer explicitly overridden commands first if a user rebound a default chord.
        for cmd in CommandId.allCases where overrides[cmd] != nil {
            if bindings[cmd] == chord { return cmd }
        }
        for cmd in CommandId.allCases where overrides[cmd] == nil {
            if bindings[cmd] == chord { return cmd }
        }
        return nil
    }

    /// Converts a flat binding dictionary into a nested `[namespace: [action: canonicalChord]]` tree
    /// suitable for `config.toml` mirroring (§10).
    public static func toNestedTree(
        bindings: [CommandId: KeyChord],
        includeUnbound: Bool = true
    ) -> [String: [String: String]] {
        var tree: [String: [String: String]] = [:]
        for cmd in CommandId.allCases {
            let (ns, action) = cmd.namespaceAndAction
            if let chord = bindings[cmd] {
                tree[ns, default: [:]][action] = chord.canonical
            } else if includeUnbound {
                tree[ns, default: [:]][action] = ""
            }
        }
        return tree
    }

    public static func toNestedTree(
        overrides: [CommandId: String] = [:],
        includeUnbound: Bool = true
    ) -> [String: [String: String]] {
        toNestedTree(bindings: effectiveBindings(overrides: overrides), includeUnbound: includeUnbound)
    }

    /// Parses a nested `config.toml` keymap tree back into a flat `overrides` dictionary relative to `defaultBindings`.
    /// Unknown command IDs and OS-reserved or malformed chords are safely ignored.
    public static func fromNestedTree(_ tree: [String: [String: String]]) -> [CommandId: String] {
        var overrides: [CommandId: String] = [:]
        for (ns, actions) in tree {
            for (action, rawValue) in actions {
                guard let cmd = CommandId(rawValue: "\(ns).\(action)") else { continue }
                let trimmed = rawValue.trimmingCharacters(in: .whitespacesAndNewlines)
                let defaultCanonical = defaultBindings[cmd]?.canonical ?? ""

                if trimmed.isEmpty {
                    if !defaultCanonical.isEmpty {
                        overrides[cmd] = ""
                    }
                    continue
                }

                guard let chord = KeyChord(trimmed), !isReserved(chord) else { continue }
                if chord.canonical != defaultCanonical {
                    overrides[cmd] = chord.canonical
                }
            }
        }
        return overrides
    }
}
