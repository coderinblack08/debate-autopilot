#if os(macOS)
import AppKit
import FlowCore
import SwiftUI

/// SwiftUI bridge hosting the native AppKit `FlowGridContainerView` for a single pane (`left` or `right`).
///
/// Relies on O(1) signature diffing inside `FlowGridContainerView.syncFromState()` plus direct Combine
/// observation of `AppState` so edits, zoom, config changes, peer cursors, and `pendingNumberArgEdit`
/// render at native 120fps without SwiftUI view-tree churn.
public struct FlowGridRepresentable: NSViewRepresentable {
    public typealias NSViewType = FlowGridContainerView

    public let state: AppState
    public let pane: GridPane

    public init(state: AppState, pane: GridPane) {
        self.state = state
        self.pane = pane
    }

    public func makeCoordinator() -> Coordinator {
        Coordinator()
    }

    public func makeNSView(context: Context) -> FlowGridContainerView {
        let container = FlowGridContainerView(state: state, pane: pane)
        context.coordinator.lastFocusedPane = state.focusedPane
        context.coordinator.lastSheetId = state.sheet(for: pane)?.id
        return container
    }

    public func updateNSView(_ nsView: FlowGridContainerView, context: Context) {
        let currentSheetId = state.sheet(for: pane)?.id
        let sheetChanged = (currentSheetId != context.coordinator.lastSheetId)
        context.coordinator.lastSheetId = currentSheetId

        nsView.syncFromState(forceLayout: sheetChanged)

        // When Split View focus explicitly switches onto this pane (e.g. Alt+Left/Right),
        // promote this pane's grid canvas to first responder without stealing focus from modals.
        let focusChangedToThisPane = (context.coordinator.lastFocusedPane != state.focusedPane)
            && (state.focusedPane == pane)
        context.coordinator.lastFocusedPane = state.focusedPane

        if focusChangedToThisPane && state.activeModal == nil && state.renamingSheetId == nil {
            nsView.focusGrid()
        }
    }

    public final class Coordinator {
        var lastFocusedPane: GridPane?
        var lastSheetId: String?

        public init() {}
    }
}
#endif
