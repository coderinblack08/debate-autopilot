#if os(macOS)
import FlowCore
import SwiftUI

/// Native macOS Round Info & Scouting sheet (§6).
public struct RoundInfoSheet: View {
    private enum VoteChoice: String, CaseIterable, Hashable {
        case aff
        case undecided
        case neg
    }

    @ObservedObject private var state: AppState

    @State private var tournament: String
    @State private var roundNumber: String
    @State private var flight: String
    @State private var date: String
    @State private var judge: String

    @State private var affSchool: String
    @State private var affFirstFirst: String
    @State private var affFirstLast: String
    @State private var affSecondFirst: String
    @State private var affSecondLast: String

    @State private var negSchool: String
    @State private var negFirstFirst: String
    @State private var negFirstLast: String
    @State private var negSecondFirst: String
    @State private var negSecondLast: String

    @State private var voteChoice: VoteChoice

    public init(state: AppState) {
        self.state = state
        let s = state.round?.scouting ?? Scouting()
        _tournament = State(initialValue: s.tournament ?? "")
        _roundNumber = State(initialValue: s.round ?? "")
        _flight = State(initialValue: s.flight ?? "")
        _date = State(initialValue: s.date ?? "")
        _judge = State(initialValue: s.judge ?? "")

        _affSchool = State(initialValue: s.affSchool ?? "")
        _affFirstFirst = State(initialValue: s.aff.first.first)
        _affFirstLast = State(initialValue: s.aff.first.last)
        _affSecondFirst = State(initialValue: s.aff.second.first)
        _affSecondLast = State(initialValue: s.aff.second.last)

        _negSchool = State(initialValue: s.negSchool ?? "")
        _negFirstFirst = State(initialValue: s.neg.first.first)
        _negFirstLast = State(initialValue: s.neg.first.last)
        _negSecondFirst = State(initialValue: s.neg.second.first)
        _negSecondLast = State(initialValue: s.neg.second.last)

        switch s.decision?.vote {
        case .aff: _voteChoice = State(initialValue: .aff)
        case .neg: _voteChoice = State(initialValue: .neg)
        case nil: _voteChoice = State(initialValue: .undecided)
        }
    }

    private var eventDef: EventDef {
        state.round?.eventDef ?? DebateEvents.policy
    }

    private var draftScouting: Scouting {
        var existingDecision = state.round?.scouting.decision ?? Decision()
        switch voteChoice {
        case .aff: existingDecision.vote = .aff
        case .neg: existingDecision.vote = .neg
        case .undecided: existingDecision.vote = nil
        }

        return Scouting(
            affSchool: normalizedOptional(affSchool),
            negSchool: normalizedOptional(negSchool),
            aff: TeamDebaters(
                first: Debater(first: affFirstFirst, last: affFirstLast),
                second: Debater(first: affSecondFirst, last: affSecondLast)
            ),
            neg: TeamDebaters(
                first: Debater(first: negFirstFirst, last: negFirstLast),
                second: Debater(first: negSecondFirst, last: negSecondLast)
            ),
            tournament: normalizedOptional(tournament),
            round: normalizedOptional(roundNumber),
            flight: normalizedOptional(flight),
            date: normalizedOptional(date),
            judge: normalizedOptional(judge),
            decision: existingDecision.isEmpty ? nil : existingDecision
        )
    }

    private var liveMatchupPreview: String {
        let draft = draftScouting
        let affCode = draft.teamCode(for: .aff)
        let negCode = draft.teamCode(for: .neg)
        let affDisplay = affCode.isEmpty ? eventDef.affLabel.label : affCode
        let negDisplay = negCode.isEmpty ? eventDef.negLabel.label : negCode
        return "\(affDisplay) vs \(negDisplay)"
    }

    public var body: some View {
        VStack(spacing: 0) {
            headerBar
            Divider()

            Form {
                Section {
                    HStack {
                        VStack(alignment: .leading, spacing: 3) {
                            Text("Derived Round Title")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                            Text(liveMatchupPreview)
                                .font(.system(size: 16, weight: .semibold))
                        }
                        Spacer()
                        Text(eventDef.name)
                            .font(.system(size: 11.5, weight: .semibold))
                            .foregroundStyle(.secondary)
                            .padding(.horizontal, 9)
                            .padding(.vertical, 4)
                            .background(Color.primary.opacity(0.06), in: Capsule())
                    }
                }

                Section("Round Details") {
                    TextField("Tournament", text: $tournament, prompt: Text("e.g., TOC, Glenbrooks, Emory"))
                    HStack(spacing: 12) {
                        TextField("Round", text: $roundNumber, prompt: Text("e.g., Round 4, Octas"))
                        TextField("Flight", text: $flight, prompt: Text("e.g., A"))
                            .frame(maxWidth: 140)
                    }
                    HStack(spacing: 12) {
                        TextField("Date", text: $date, prompt: Text("YYYY-MM-DD"))
                        TextField("Judge", text: $judge, prompt: Text("Judge name"))
                    }
                }

                Section {
                    TextField("\(eventDef.affLabel.label) School", text: $affSchool, prompt: Text("School or team name"))
                    debaterRow(
                        slot: eventDef.affLabel.firstSpeaker,
                        first: $affFirstFirst,
                        last: $affFirstLast,
                        side: .aff
                    )
                    debaterRow(
                        slot: eventDef.affLabel.secondSpeaker,
                        first: $affSecondFirst,
                        last: $affSecondLast,
                        side: .aff
                    )
                } header: {
                    HStack(spacing: 6) {
                        Circle()
                            .fill(AppTheme.sideColor(.aff, config: state.config))
                            .frame(width: 8, height: 8)
                        Text("\(eventDef.affLabel.label) Team")
                        Spacer()
                        let code = draftScouting.teamCode(for: .aff)
                        if !code.isEmpty {
                            Text(code)
                                .font(.caption.monospaced())
                                .foregroundStyle(AppTheme.sideColor(.aff, config: state.config))
                        }
                    }
                }

                Section {
                    TextField("\(eventDef.negLabel.label) School", text: $negSchool, prompt: Text("School or team name"))
                    debaterRow(
                        slot: eventDef.negLabel.firstSpeaker,
                        first: $negFirstFirst,
                        last: $negFirstLast,
                        side: .neg
                    )
                    debaterRow(
                        slot: eventDef.negLabel.secondSpeaker,
                        first: $negSecondFirst,
                        last: $negSecondLast,
                        side: .neg
                    )
                } header: {
                    HStack(spacing: 6) {
                        Circle()
                            .fill(AppTheme.sideColor(.neg, config: state.config))
                            .frame(width: 8, height: 8)
                        Text("\(eventDef.negLabel.label) Team")
                        Spacer()
                        let code = draftScouting.teamCode(for: .neg)
                        if !code.isEmpty {
                            Text(code)
                                .font(.caption.monospaced())
                                .foregroundStyle(AppTheme.sideColor(.neg, config: state.config))
                        }
                    }
                }

                Section("Decision Vote") {
                    Picker("Ballot", selection: $voteChoice) {
                        Text(eventDef.affLabel.label).tag(VoteChoice.aff)
                        Text("Undecided").tag(VoteChoice.undecided)
                        Text(eventDef.negLabel.label).tag(VoteChoice.neg)
                    }
                    .pickerStyle(.segmented)
                }
            }
            .formStyle(.grouped)
            .disabled(state.isViewer)

            Divider()
            footerBar
        }
        .frame(width: 560, height: 610)
    }

    private var headerBar: some View {
        HStack {
            VStack(alignment: .leading, spacing: 2) {
                Text("Round Info & Scouting")
                    .font(.headline)
                if state.isViewer {
                    Text("Read-only viewer mode — round metadata cannot be edited.")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            }
            Spacer()
        }
        .padding(.horizontal, 18)
        .padding(.vertical, 12)
    }

    private var footerBar: some View {
        HStack {
            Button("Cancel") {
                state.activeModal = nil
            }
            .keyboardShortcut(.cancelAction)

            Spacer()

            Button("Done") {
                saveAndClose()
            }
            .keyboardShortcut(.defaultAction)
            .buttonStyle(.borderedProminent)
            .disabled(state.isViewer)
        }
        .padding(.horizontal, 18)
        .padding(.vertical, 12)
    }

    private func debaterRow(
        slot: String,
        first: Binding<String>,
        last: Binding<String>,
        side: Side
    ) -> some View {
        HStack(spacing: 10) {
            Text(slot)
                .font(.system(size: 11.5, weight: .semibold, design: .rounded))
                .foregroundStyle(AppTheme.sideColor(side, config: state.config))
                .frame(width: 34)
                .padding(.vertical, 3)
                .background(AppTheme.sideColor(side, config: state.config).opacity(0.12), in: RoundedRectangle(cornerRadius: 5))

            TextField("First Name", text: first, prompt: Text("First"))
            TextField("Last Name", text: last, prompt: Text("Last"))
        }
    }

    private func normalizedOptional(_ value: String) -> String? {
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : trimmed
    }

    private func saveAndClose() {
        guard !state.isViewer, var round = state.round else {
            state.activeModal = nil
            return
        }
        round.scouting = draftScouting
        round.updatedAt = FlowIds.nowMs()
        state.round = round
        state.gridRevision &+= 1
        if state.currentFileURL != nil {
            state.saveImmediately(forceOverwrite: false)
        }
        state.activeModal = nil
    }
}
#endif
