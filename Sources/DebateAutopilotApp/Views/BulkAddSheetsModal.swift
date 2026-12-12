#if os(macOS)
import FlowCore
import SwiftUI

/// Native macOS modal to bulk-create N (1–20) Aff/Neg flow sheets in a single atomic update (§3).
public struct BulkAddSheetsModal: View {
    @ObservedObject private var state: AppState
    private let side: Side

    @State private var count: Int = 3
    @State private var baseTitle: String = ""

    public init(state: AppState, side: Side) {
        self.state = state
        self.side = side
    }

    private var sideDisplayName: String {
        state.round?.eventDef.label(for: side).label ?? side.rawValue.uppercased()
    }

    private var sideAccent: Color {
        AppTheme.sideColor(side, config: state.config)
    }

    private var previewTitles: [String] {
        let existingSideCount = state.round?.flowSheets.filter { $0.group == side }.count ?? 0
        let trimmed = baseTitle.trimmingCharacters(in: .whitespacesAndNewlines)
        return (0..<min(count, 6)).map { idx in
            if !trimmed.isEmpty {
                return count == 1 ? trimmed : "\(trimmed) \(idx + 1)"
            }
            return "\(existingSideCount + idx + 1)."
        }
    }

    public var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                Circle()
                    .fill(sideAccent)
                    .frame(width: 10, height: 10)
                Text("Add Multiple \(sideDisplayName) Sheets")
                    .font(.headline)
                Spacer()
            }
            .padding(.horizontal, 18)
            .padding(.vertical, 14)

            Divider()

            Form {
                Section("Sheet Count") {
                    Stepper(value: $count, in: 1...20) {
                        HStack {
                            Text("Number of \(sideDisplayName) sheets")
                            Spacer()
                            Text("\(count)")
                                .font(.headline.monospacedDigit())
                                .foregroundStyle(sideAccent)
                        }
                    }
                }

                Section("Optional Base Title") {
                    TextField(
                        "Base Title",
                        text: $baseTitle,
                        prompt: Text(side == .aff ? "e.g., Advantage" : "e.g., Off-Case")
                    )
                    Text("Leave blank to auto-number sequentially (e.g., 1., 2., 3.).")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }

                Section("Preview") {
                    HStack(spacing: 6) {
                        ForEach(previewTitles, id: \.self) { title in
                            Text(title)
                                .font(.caption.weight(.medium))
                                .foregroundStyle(sideAccent)
                                .padding(.horizontal, 8)
                                .padding(.vertical, 3)
                                .background(sideAccent.opacity(0.12), in: Capsule())
                        }
                        if count > 6 {
                            Text("+\(count - 6) more")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                    }
                }
            }
            .formStyle(.grouped)

            Divider()

            HStack {
                Button("Cancel") {
                    state.activeModal = nil
                }
                .keyboardShortcut(.cancelAction)

                Spacer()

                Button("Create \(count) Sheet\(count == 1 ? "" : "s")") {
                    let trimmed = baseTitle.trimmingCharacters(in: .whitespacesAndNewlines)
                    state.addSheets(
                        side: side,
                        count: count,
                        baseTitle: trimmed.isEmpty ? nil : trimmed
                    )
                    state.activeModal = nil
                }
                .keyboardShortcut(.defaultAction)
                .buttonStyle(.borderedProminent)
                .disabled(state.isViewer || state.round == nil)
            }
            .padding(.horizontal, 18)
            .padding(.vertical, 12)
        }
        .frame(width: 440, height: 360)
    }
}
#endif
