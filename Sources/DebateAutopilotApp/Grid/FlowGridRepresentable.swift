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

    public func sizeThatFits(_ proposal: ProposedViewSize, nsView: FlowGridContainerView, context: Context) -> CGSize? {
        CGSize(
            width: proposal.width ?? 720,
            height: proposal.height ?? 480
        )
    }

    public func updateNSView(_ nsView: FlowGridContainerView, context: Context) {
        let currentSheetId = state.sheet(for: pane)?.id
        let sheetChanged = (currentSheetId != context.coordinator.lastSheetId)
        context.coordinator.lastSheetId = currentSheetId

        nsView.syncFromState(forceLayout: sheetChanged)

        // Promote this pane's grid canvas to first responder on initial focus, pane switch, or sheet change
        // without stealing focus from active modals or inline sheet renaming.
        let isThisPaneFocused = (!state.isSplitView) || (state.focusedPane == pane)
        let focusChangedToThisPane = (context.coordinator.lastFocusedPane != state.focusedPane) && isThisPaneFocused
        context.coordinator.lastFocusedPane = state.focusedPane

        if (focusChangedToThisPane || (sheetChanged && isThisPaneFocused))
            && state.activeModal == nil
            && state.renamingSheetId == nil {
            nsView.focusGrid()
            DispatchQueue.main.async { [weak nsView, weak state] in
                guard let nsView, let state,
                      state.activeModal == nil,
                      state.renamingSheetId == nil,
                      !(nsView.window?.firstResponder is NSTextView)
                else { return }
                let stillFocused = (!state.isSplitView) || (state.focusedPane == nsView.pane)
                if stillFocused {
                    nsView.focusGrid()
                }
            }
        }
    }

    public final class Coordinator {
        var lastFocusedPane: GridPane?
        var lastSheetId: String?

        public init() {}
    }
}
#endif
