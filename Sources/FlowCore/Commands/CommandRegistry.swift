import Foundation

// MARK: - Command Identifiers

/// Exhaustive catalog of all application commands (§4).
public enum CommandId: String, Codable, CaseIterable, Hashable, Sendable {
    // Window
    case windowNew = "window.new"
    case windowClose = "window.close"

    // Flow / File
    case flowNew = "flow.new"
    case flowOpen = "flow.open"
    case flowSave = "flow.save"
    case flowSaveAs = "flow.saveAs"
    case flowReveal = "flow.reveal"
    case flowExport = "flow.export"
    case flowClose = "flow.close"

    // Edit
    case editUndo = "edit.undo"
    case editRedo = "edit.redo"

    // Format
    case formatToggleBold = "format.toggleBold"
    case formatToggleHighlight = "format.toggleHighlight"
    case formatToggleCard = "format.toggleCard"
    case formatToggleGroup = "format.toggleGroup"
    case formatToggleKicked = "format.toggleKicked"

    // Row
    case rowInsertAbove = "row.insertAbove"
    case rowInsertBelow = "row.insertBelow"
    case rowDelete = "row.delete"

    // Cell
    case cellInsert = "cell.insert"
    case cellInsertBelow = "cell.insertBelow"
    case cellMove = "cell.move"
    case cellExtend = "cell.extend"
    case cellNumberArg = "cell.numberArg"
    case cellJumpToSource = "cell.jumpToSource"
    case cellSendToDoc = "cell.sendToDoc"

    // Sheet
    case sheetNext = "sheet.next"
    case sheetPrev = "sheet.prev"
    case sheetMoveUp = "sheet.moveUp"
    case sheetMoveDown = "sheet.moveDown"
    case sheetExtendUp = "sheet.extendUp"
    case sheetExtendDown = "sheet.extendDown"
    case sheetNewAff = "sheet.newAff"
    case sheetNewNeg = "sheet.newNeg"
    case sheetRename = "sheet.rename"
    case sheetQuickSwitch = "sheet.quickSwitch"
    case sheetJump1 = "sheet.jump1"
    case sheetJump2 = "sheet.jump2"
    case sheetJump3 = "sheet.jump3"
    case sheetJump4 = "sheet.jump4"
    case sheetJump5 = "sheet.jump5"
    case sheetJump6 = "sheet.jump6"
    case sheetJump7 = "sheet.jump7"
    case sheetJump8 = "sheet.jump8"
    case sheetJump9 = "sheet.jump9"

    // Round
    case roundSwapOrder = "round.swapOrder"

    // Panels, Views & Workspace
    case settingsOpen = "settings.open"
    case infoOpen = "info.open"
    case rfdToggle = "rfd.toggle"
    case viewDecision = "view.decision"
    case helpOpen = "help.open"
    case sidebarToggle = "sidebar.toggle"
    case viewZoomIn = "view.zoomIn"
    case viewZoomOut = "view.zoomOut"

    // Split View
    case splitToggle = "split.toggle"
    case splitFocusLeft = "split.focusLeft"
    case splitFocusRight = "split.focusRight"

    // Command Palette
    case paletteOpen = "palette.open"

    // Theme
    case themeLight = "theme.light"
    case themeDark = "theme.dark"
    case themeSystem = "theme.system"

    // Collaboration
    case collabShare = "collab.share"
    case collabShareView = "collab.shareView"
    case collabJoin = "collab.join"
    case collabInvite = "collab.invite"
    case collabInviteView = "collab.inviteView"
    case collabEnd = "collab.end"

    /// Splits `"<namespace>.<action>"` into its two components for nested `config.toml` serialization.
    public var namespaceAndAction: (namespace: String, action: String) {
        let parts = rawValue.split(separator: ".", maxSplits: 1, omittingEmptySubsequences: false)
        if parts.count == 2 {
            return (String(parts[0]), String(parts[1]))
        }
        return (rawValue, "")
    }
}

// MARK: - Feature Groups & Command Definitions

public enum CommandFeatureGroup: String, Codable, Hashable, Sendable {
    case core
    case cardmirror
    case collab
    case variableOrder
}

public struct CommandDef: Identifiable, Equatable, Hashable, Sendable {
    public let id: CommandId
    public let label: String
    public let keywords: [String]
    /// Blocked when the user is a read-only `viewer` in a shared session (§4).
    public let editsRound: Bool
    /// Suppressed when keyboard focus is inside a non-grid text input (§4).
    public let gridScoped: Bool
    public let featureGroup: CommandFeatureGroup

    public init(
        id: CommandId,
        label: String,
        keywords: [String] = [],
        editsRound: Bool,
        gridScoped: Bool,
        featureGroup: CommandFeatureGroup = .core
    ) {
        self.id = id
        self.label = label
        self.keywords = keywords
        self.editsRound = editsRound
        self.gridScoped = gridScoped
        self.featureGroup = featureGroup
    }

    /// Returns a user-facing label localized to the active debate event's side labels (e.g., Gov/Opp in Parli).
    public func displayLabel(for event: EventDef?) -> String {
        guard let event else { return label }
        switch id {
        case .sheetNewAff:
            return "New \(event.affLabel.label) sheet"
        case .sheetNewNeg:
            return "New \(event.negLabel.label) sheet"
        default:
            return label
        }
    }
}

/// Dynamic command-palette action to jump to a specific speech column in the current round's event (§2.1, §4).
public struct SpeechJumpItem: Identifiable, Equatable, Hashable, Sendable {
    public let speech: SpeechDef
    public let label: String
    public let keywords: [String]

    public var id: String { "speech.\(speech.id)" }

    public init(speech: SpeechDef, label: String, keywords: [String]) {
        self.speech = speech
        self.label = label
        self.keywords = keywords
    }
}

// MARK: - Command Registry

public enum CommandRegistry {
    public static let all: [CommandDef] = [
        // Window
        CommandDef(id: .windowNew, label: "New window", keywords: ["window", "open"], editsRound: false, gridScoped: false),
        CommandDef(id: .windowClose, label: "Close window", keywords: ["window", "quit", "exit"], editsRound: false, gridScoped: false),

        // Flow / File
        CommandDef(id: .flowNew, label: "New flow", keywords: ["create", "round", "file", "new"], editsRound: false, gridScoped: false),
        CommandDef(id: .flowOpen, label: "Open flow", keywords: ["load", "file", "round", "ebb"], editsRound: false, gridScoped: false),
        CommandDef(id: .flowSave, label: "Save flow", keywords: ["write", "disk", "file"], editsRound: false, gridScoped: false),
        CommandDef(id: .flowSaveAs, label: "Save flow as…", keywords: ["duplicate", "copy", "file", "export"], editsRound: false, gridScoped: false),
        CommandDef(id: .flowReveal, label: "Reveal flow in Finder", keywords: ["show", "folder", "explorer", "file manager", "path"], editsRound: false, gridScoped: false),
        CommandDef(id: .flowExport, label: "Export to Excel (.xlsx)", keywords: ["spreadsheet", "xlsx", "excel", "download"], editsRound: false, gridScoped: false),
        CommandDef(id: .flowClose, label: "Close flow", keywords: ["leave", "home", "start"], editsRound: false, gridScoped: false),

        // Edit
        CommandDef(id: .editUndo, label: "Undo", keywords: ["revert", "back"], editsRound: true, gridScoped: true),
        CommandDef(id: .editRedo, label: "Redo", keywords: ["repeat", "forward"], editsRound: true, gridScoped: true),

        // Format
        CommandDef(id: .formatToggleBold, label: "Toggle bold", keywords: ["strong", "header", "weight", "format"], editsRound: true, gridScoped: true),
        CommandDef(id: .formatToggleHighlight, label: "Toggle highlight", keywords: ["yellow", "mark", "color", "format"], editsRound: true, gridScoped: true),
        CommandDef(id: .formatToggleCard, label: "Toggle card", keywords: ["evidence", "cite", "underline", "source", "format"], editsRound: true, gridScoped: true),
        CommandDef(id: .formatToggleGroup, label: "Toggle group", keywords: ["bracket", "run", "bundle", "format"], editsRound: true, gridScoped: true),
        CommandDef(id: .formatToggleKicked, label: "Toggle kicked", keywords: ["strikethrough", "strike", "dead", "concede", "drop", "kick", "format"], editsRound: true, gridScoped: true),

        // Row
        CommandDef(id: .rowInsertAbove, label: "Insert row above", keywords: ["add", "line", "row", "before"], editsRound: true, gridScoped: true),
        CommandDef(id: .rowInsertBelow, label: "Insert row below", keywords: ["add", "line", "row", "after"], editsRound: true, gridScoped: true),
        CommandDef(id: .rowDelete, label: "Delete row", keywords: ["remove", "line", "row"], editsRound: true, gridScoped: true),

        // Cell
        CommandDef(id: .cellInsert, label: "Insert cell", keywords: ["shift", "down", "column", "blank", "cell"], editsRound: true, gridScoped: true),
        CommandDef(id: .cellInsertBelow, label: "Insert cell below", keywords: ["shift", "down", "column", "after", "cell"], editsRound: true, gridScoped: true),
        CommandDef(id: .cellMove, label: "Move cells", keywords: ["block", "drag", "reorder", "shift", "reposition"], editsRound: true, gridScoped: true),
        CommandDef(id: .cellExtend, label: "Extend to next speech", keywords: ["carry", "forward", "copy", "next", "speech", "extend"], editsRound: true, gridScoped: true),
        CommandDef(id: .cellNumberArg, label: "Insert argument number", keywords: ["number", "marker", "count", "increment", "arg", "label"], editsRound: true, gridScoped: true),
        CommandDef(id: .cellJumpToSource, label: "Jump to source in document", keywords: ["cardmirror", "verbatim", "word", "provenance", "origin", "link"], editsRound: false, gridScoped: true, featureGroup: .cardmirror),
        CommandDef(id: .cellSendToDoc, label: "Send cells to document", keywords: ["cardmirror", "verbatim", "word", "export", "speech doc"], editsRound: true, gridScoped: true, featureGroup: .cardmirror),

        // Sheet
        CommandDef(id: .sheetNext, label: "Next sheet", keywords: ["flow", "tab", "down"], editsRound: false, gridScoped: false),
        CommandDef(id: .sheetPrev, label: "Previous sheet", keywords: ["flow", "tab", "up"], editsRound: false, gridScoped: false),
        CommandDef(id: .sheetMoveUp, label: "Move sheet up", keywords: ["reorder", "flow", "tab", "block"], editsRound: true, gridScoped: false),
        CommandDef(id: .sheetMoveDown, label: "Move sheet down", keywords: ["reorder", "flow", "tab", "block"], editsRound: true, gridScoped: false),
        CommandDef(id: .sheetExtendUp, label: "Extend sheet selection up", keywords: ["multi-select", "range", "block", "sheet"], editsRound: false, gridScoped: false),
        CommandDef(id: .sheetExtendDown, label: "Extend sheet selection down", keywords: ["multi-select", "range", "block", "sheet"], editsRound: false, gridScoped: false),
        CommandDef(id: .sheetNewAff, label: "New Aff sheet", keywords: ["add", "create", "aff", "affirmative", "gov", "government", "pro", "contention", "case"], editsRound: true, gridScoped: false),
        CommandDef(id: .sheetNewNeg, label: "New Neg sheet", keywords: ["add", "create", "neg", "negative", "opp", "opposition", "con", "offcase", "da", "cp", "k", "t"], editsRound: true, gridScoped: false),
        CommandDef(id: .sheetRename, label: "Rename sheet", keywords: ["title", "edit", "label", "flow"], editsRound: true, gridScoped: false),
        CommandDef(id: .sheetQuickSwitch, label: "Search cells & switch sheet", keywords: ["find", "search", "jump", "quick", "switch", "filter"], editsRound: false, gridScoped: false),
        CommandDef(id: .sheetJump1, label: "Jump to sheet 1", keywords: ["flow", "tab", "1"], editsRound: false, gridScoped: false),
        CommandDef(id: .sheetJump2, label: "Jump to sheet 2", keywords: ["flow", "tab", "2"], editsRound: false, gridScoped: false),
        CommandDef(id: .sheetJump3, label: "Jump to sheet 3", keywords: ["flow", "tab", "3"], editsRound: false, gridScoped: false),
        CommandDef(id: .sheetJump4, label: "Jump to sheet 4", keywords: ["flow", "tab", "4"], editsRound: false, gridScoped: false),
        CommandDef(id: .sheetJump5, label: "Jump to sheet 5", keywords: ["flow", "tab", "5"], editsRound: false, gridScoped: false),
        CommandDef(id: .sheetJump6, label: "Jump to sheet 6", keywords: ["flow", "tab", "6"], editsRound: false, gridScoped: false),
        CommandDef(id: .sheetJump7, label: "Jump to sheet 7", keywords: ["flow", "tab", "7"], editsRound: false, gridScoped: false),
        CommandDef(id: .sheetJump8, label: "Jump to sheet 8", keywords: ["flow", "tab", "8"], editsRound: false, gridScoped: false),
        CommandDef(id: .sheetJump9, label: "Jump to sheet 9", keywords: ["flow", "tab", "9"], editsRound: false, gridScoped: false),

        // Round
        CommandDef(id: .roundSwapOrder, label: "Swap speaking order", keywords: ["flip", "coin", "first", "side", "order", "pf", "pro", "con"], editsRound: true, gridScoped: false, featureGroup: .variableOrder),

        // Panels, Views & Workspace
        CommandDef(id: .settingsOpen, label: "Open settings", keywords: ["preferences", "config", "options", "keybindings", "shortcuts"], editsRound: false, gridScoped: false),
        CommandDef(id: .infoOpen, label: "Round info & scouting", keywords: ["scouting", "teams", "debaters", "judge", "tournament", "vote", "metadata"], editsRound: false, gridScoped: false),
        CommandDef(id: .rfdToggle, label: "Toggle RFD editor", keywords: ["reason for decision", "ballot", "judge", "notes", "markdown", "rfd"], editsRound: false, gridScoped: false),
        CommandDef(id: .viewDecision, label: "Toggle Decision View", keywords: ["compare", "summary", "final speeches", "judge", "rfd", "decision"], editsRound: false, gridScoped: false),
        CommandDef(id: .helpOpen, label: "Open help & shortcuts", keywords: ["guide", "docs", "cheatsheet", "keyboard"], editsRound: false, gridScoped: false),
        CommandDef(id: .sidebarToggle, label: "Toggle sidebar", keywords: ["sheets", "list", "panel", "hide", "show"], editsRound: false, gridScoped: false),
        CommandDef(id: .viewZoomIn, label: "Zoom in", keywords: ["larger", "bigger", "scale", "font", "grid"], editsRound: false, gridScoped: false),
        CommandDef(id: .viewZoomOut, label: "Zoom out", keywords: ["smaller", "shrink", "scale", "font", "grid"], editsRound: false, gridScoped: false),

        // Split View
        CommandDef(id: .splitToggle, label: "Toggle split view", keywords: ["pane", "dual", "side by side", "two sheets"], editsRound: false, gridScoped: false),
        CommandDef(id: .splitFocusLeft, label: "Focus left pane", keywords: ["split", "pane", "left"], editsRound: false, gridScoped: false),
        CommandDef(id: .splitFocusRight, label: "Focus right pane", keywords: ["split", "pane", "right"], editsRound: false, gridScoped: false),

        // Command Palette
        CommandDef(id: .paletteOpen, label: "Open command palette", keywords: ["commands", "actions", "search", "run"], editsRound: false, gridScoped: false),

        // Theme
        CommandDef(id: .themeLight, label: "Use light theme", keywords: ["appearance", "color", "day", "bright"], editsRound: false, gridScoped: false),
        CommandDef(id: .themeDark, label: "Use dark theme", keywords: ["appearance", "color", "night"], editsRound: false, gridScoped: false),
        CommandDef(id: .themeSystem, label: "Use system theme", keywords: ["appearance", "auto", "os"], editsRound: false, gridScoped: false),

        // Collaboration
        CommandDef(id: .collabShare, label: "Share round (editor code)", keywords: ["collaborate", "p2p", "pair", "code", "host", "live"], editsRound: false, gridScoped: false, featureGroup: .collab),
        CommandDef(id: .collabShareView, label: "Share round (view-only code)", keywords: ["collaborate", "p2p", "pair", "viewer", "readonly", "spectate"], editsRound: false, gridScoped: false, featureGroup: .collab),
        CommandDef(id: .collabJoin, label: "Join shared round", keywords: ["collaborate", "p2p", "connect", "pair", "code", "ticket"], editsRound: false, gridScoped: false, featureGroup: .collab),
        CommandDef(id: .collabInvite, label: "Invite contact as editor", keywords: ["collaborate", "contact", "peer", "send"], editsRound: false, gridScoped: false, featureGroup: .collab),
        CommandDef(id: .collabInviteView, label: "Invite contact as viewer", keywords: ["collaborate", "contact", "peer", "readonly"], editsRound: false, gridScoped: false, featureGroup: .collab),
        CommandDef(id: .collabEnd, label: "End collaboration session", keywords: ["collaborate", "disconnect", "leave", "stop", "bye"], editsRound: false, gridScoped: false, featureGroup: .collab),
    ]

    public static let byId: [CommandId: CommandDef] = Dictionary(uniqueKeysWithValues: all.map { ($0.id, $0) })

    /// Exhaustive set of commands that mutate the round and are blocked for read-only viewers.
    public static let editsRoundCommands: Set<CommandId> = Set(all.filter(\.editsRound).map(\.id))

    /// Exhaustive set of commands suppressed when keyboard focus is inside a non-grid text input.
    public static let gridScopedCommands: Set<CommandId> = Set(all.filter(\.gridScoped).map(\.id))

    public static func definition(for id: CommandId) -> CommandDef {
        // Safe because `all` exhaustively covers every `CommandId.allCases`.
        byId[id]!
    }

    /// Returns whether a command can execute under the given session/feature/focus state.
    public static func isAllowed(
        _ id: CommandId,
        for round: FlowRound?,
        cardmirrorEnabled: Bool = false,
        collabEnabled: Bool = false,
        isViewer: Bool = false,
        inNonGridTextInput: Bool = false
    ) -> Bool {
        let def = definition(for: id)
        if inNonGridTextInput && def.gridScoped { return false }
        if isViewer && def.editsRound { return false }
        switch def.featureGroup {
        case .core:
            return true
        case .cardmirror:
            return cardmirrorEnabled
        case .collab:
            return collabEnabled
        case .variableOrder:
            return round?.eventDef.variableOrder == true
        }
    }

    /// Filters registered commands for the active round, enabled feature flags, and viewer role (§4).
    public static func availableCommands(
        for round: FlowRound?,
        cardmirrorEnabled: Bool = false,
        collabEnabled: Bool = false,
        isViewer: Bool = false
    ) -> [CommandDef] {
        all.filter { def in
            isAllowed(
                def.id,
                for: round,
                cardmirrorEnabled: cardmirrorEnabled,
                collabEnabled: collabEnabled,
                isViewer: isViewer,
                inNonGridTextInput: false
            )
        }
    }

    /// Dynamic speech jump entries for the current round's debate event and speaking order (§2.1, §4).
    public static func speechJumpItems(for round: FlowRound) -> [SpeechJumpItem] {
        let def = round.eventDef
        let speeches = def.speechOrder(firstSide: round.effectiveFirstSide)
        return speeches.map { speech in
            let sideLabel = def.label(for: speech.side).label
            var keywords = [speech.id, speech.short, speech.name, sideLabel, "jump", "speech", "go"]
            keywords.append(contentsOf: speech.aliases)
            return SpeechJumpItem(
                speech: speech,
                label: "Jump to \(speech.short)",
                keywords: keywords
            )
        }
    }
}
