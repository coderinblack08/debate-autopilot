#if os(macOS)
import AppKit
import AVFoundation
import CoreGraphics
import CoreMedia
import CoreVideo
import FlowCore
import Foundation
import SwiftUI

/// Built-in macOS showcase media generator (`--showcase <outputDir>`) that drives the real
/// SwiftUI/AppKit window to capture 8 Retina PNG screenshots, an H.264 MP4 workflow recording,
/// and `manifest.json` on macOS CI runners.
@MainActor
public enum ShowcaseRunner {
    private static let logicalWidth: Int = 1440
    private static let logicalHeight: Int = 900
    private static let pngScale: Int = 2
    private static let videoFPS: Int = 15

    public struct ManifestScreenshot: Codable {
        public let filename: String
        public let title: String
        public let description: String
        public let width: Int
        public let height: Int
        public let bytes: Int
    }

    public struct ManifestVideo: Codable {
        public let filename: String
        public let width: Int
        public let height: Int
        public let fps: Int
        public let frameCount: Int
        public let durationSeconds: Double
        public let bytes: Int
    }

    public struct ShowcaseManifest: Codable {
        public let generatedAt: String
        public let appVersion: String
        public let screenshots: [ManifestScreenshot]
        public let video: ManifestVideo
    }

    public static func run(outputDirectory: URL) throws {
        let fm = FileManager.default
        try fm.createDirectory(at: outputDirectory, withIntermediateDirectories: true)

        // Initialize AppKit cleanly for both interactive and headless macOS CI runners.
        let app = NSApplication.shared
        app.setActivationPolicy(.accessory)
        app.finishLaunching()

        let tempSupport = fm.temporaryDirectory
            .appendingPathComponent("debate-autopilot-showcase-\(UUID().uuidString)", isDirectory: true)
        try? fm.createDirectory(at: tempSupport, withIntermediateDirectories: true)
        defer { try? fm.removeItem(at: tempSupport) }

        let state = AppState(appSupportDirectory: tempSupport, startServices: false)
        state.config.theme = .light
        state.config.cardmirrorEnabled = true
        state.config.cardmirrorPushEdits = true
        state.config.cardmirrorSpaceArguments = true
        state.config.collabEnabled = true
        state.config.speakingWpm = 260
        state.recentFlows = makeSampleRecents()

        let window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: logicalWidth, height: logicalHeight),
            styleMask: [.titled, .closable, .resizable],
            backing: .buffered,
            defer: false
        )
        window.isReleasedWhenClosed = false
        window.title = "DebateAutopilot"
        window.appearance = NSAppearance(named: .aqua)

        let hostView = NSHostingView(rootView: AnyView(showcaseRoot(state: state, mode: .liveApp, token: 0)))
        hostView.frame = NSRect(x: 0, y: 0, width: logicalWidth, height: logicalHeight)
        window.contentView = hostView
        window.orderBack(nil)

        var manifestScreenshots: [ManifestScreenshot] = []
        var captureToken = 0

        func capturePNG(
            filename: String,
            title: String,
            description: String,
            mode: ShowcaseCompositeMode = .liveApp
        ) throws {
            captureToken += 1
            let appearanceName: NSAppearance.Name = (state.config.theme == .dark) ? .darkAqua : .aqua
            window.appearance = NSAppearance(named: appearanceName)
            hostView.rootView = AnyView(showcaseRoot(state: state, mode: mode, token: captureToken))
            settleLayout(window: window, hostView: hostView, duration: 0.18)

            let outURL = outputDirectory.appendingPathComponent(filename)
            let isLiveOnly: Bool
            if case .liveApp = mode { isLiveOnly = true } else { isLiveOnly = false }
            let data = try renderPNG(
                view: hostView,
                pixelWidth: logicalWidth * pngScale,
                pixelHeight: logicalHeight * pngScale,
                compositeGrids: isLiveOnly
            )
            try data.write(to: outURL, options: .atomic)
            manifestScreenshots.append(ManifestScreenshot(
                filename: filename,
                title: title,
                description: description,
                width: logicalWidth * pngScale,
                height: logicalHeight * pngScale,
                bytes: data.count
            ))
        }

        // MARK: 1. Capture All 8 Retina PNG Screenshots

        // 01: Start screen (Light)
        state.round = nil
        state.activeModal = nil
        state.config.theme = .light
        try capturePNG(
            filename: "01_start_screen.png",
            title: "Start Screen (Light)",
            description: "Welcome screen with event quick-launch cards and recent debate rounds."
        )

        // 09: Blank New Policy Flow (Light) — verifies crisp cell borders, row numbers, and active cell hint
        state.loadRoundIntoSession(FlowRound.makeNew(event: .policy), fileURL: nil, mtimeMs: nil)
        state.isSidebarVisible = true
        state.isRFDOpen = false
        state.isSplitView = false
        state.isDecisionView = false
        try capturePNG(
            filename: "09_blank_flow_light.png",
            title: "Blank New Policy Flow (Light)",
            description: "Brand-new blank flow displaying numbered rows, crisp cell gridlines, active focus ring, and inline typing hint."
        )
        diagnoseLiveGrid(window: window, hostView: hostView, state: state, outputDirectory: outputDirectory)

        // Load rich competitive Policy round
        let demoRound = makeCompetitivePolicyRound()
        state.loadRoundIntoSession(demoRound, fileURL: nil, mtimeMs: nil)
        state.isSidebarVisible = true
        state.isRFDOpen = false
        state.isSplitView = false
        state.isDecisionView = false
        if let affCase = demoRound.flowSheets.first {
            state.selectSheet(affCase.id)
            state.leftSelection = CellRange(single: CellCoord(row: 2, col: 0))
        }

        // 02: Main Flow Grid (Light)
        state.config.theme = .light
        try capturePNG(
            filename: "02_flow_grid_light.png",
            title: "Policy Flow Grid (Light)",
            description: "Main flowing workspace showing Aff/Neg sidebar, semantic markings, CardMirror provenance rails, and WPM speech timer."
        )

        // 03: Main Flow Grid (Dark)
        state.config.theme = .dark
        try capturePNG(
            filename: "03_flow_grid_dark.png",
            title: "Policy Flow Grid (Dark)",
            description: "Native macOS Dark Mode flowing workspace."
        )

        // 04: Split View + RFD Inspector (Light)
        state.config.theme = .light
        let flowSheets = demoRound.flowSheets
        if flowSheets.count >= 3 {
            state.activeSheetId = flowSheets[0].id
            state.secondarySheetId = flowSheets[2].id // Elections DA
        }
        state.isSplitView = true
        state.focusedPane = .left
        state.isRFDOpen = true
        state.gridRevision &+= 1
        try capturePNG(
            filename: "04_split_view_and_rfd.png",
            title: "Split View & RFD Inspector",
            description: "Dual side-by-side sheets (1AC Grid Modernization + Elections DA) alongside Markdown RFD and collaborator peer notes."
        )

        // 05: Decision View
        state.isSplitView = false
        state.isDecisionView = true
        state.isRFDOpen = true
        state.gridRevision &+= 1
        try capturePNG(
            filename: "05_decision_view.png",
            title: "Decision View",
            description: "Compacted CX periods and trailing final speeches across every active sheet paired with the RFD editor."
        )

        // 06: Spotlight Command Palette
        state.isDecisionView = false
        state.isRFDOpen = false
        if let affCase = flowSheets.first {
            state.selectSheet(affCase.id)
        }
        state.activeModal = nil
        try capturePNG(
            filename: "06_command_palette.png",
            title: "Command Palette & Cell Search",
            description: "Spotlight-style command palette with macOS shortcut badges and dynamic speech-jump actions.",
            mode: .commandPalette(initialPrefix: ">")
        )

        // 07: Round Info / Scouting Sheet
        state.activeModal = nil
        try capturePNG(
            filename: "07_round_info.png",
            title: "Round Info & Scouting",
            description: "Native macOS grouped form with dynamic speaker slots, live team code derivation, and ballot vote selector.",
            mode: .roundInfoSheet
        )

        // 08: Native macOS Settings (CardMirror & Preferences)
        try capturePNG(
            filename: "08_settings.png",
            title: "Settings & CardMirror Bridge",
            description: "Native macOS Preferences window displaying CardMirror loopback bridge configuration and opt-in two-way sync.",
            mode: .settingsWindow
        )

        // MARK: 2. Record Live Automated Workflow MP4 (`demo_workflow.mp4`)

        let videoURL = outputDirectory.appendingPathComponent("demo_workflow.mp4")
        let videoMeta = try recordWorkflowVideo(
            to: videoURL,
            state: state,
            window: window,
            hostView: hostView
        )

        // MARK: 3. Write `manifest.json`

        let isoFormatter = ISO8601DateFormatter()
        let manifest = ShowcaseManifest(
            generatedAt: isoFormatter.string(from: Date()),
            appVersion: "1.0.0",
            screenshots: manifestScreenshots,
            video: videoMeta
        )
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
        let manifestData = try encoder.encode(manifest)
        try manifestData.write(
            to: outputDirectory.appendingPathComponent("manifest.json"),
            options: .atomic
        )

        window.orderOut(nil)
    }

    // MARK: - Composite Wrapper for Headless Captures

    private enum ShowcaseCompositeMode {
        case liveApp
        case commandPalette(initialPrefix: String)
        case roundInfoSheet
        case settingsWindow
    }

    private static func showcaseRoot(state: AppState, mode: ShowcaseCompositeMode, token: Int = 0) -> some View {
        let scheme = AppTheme.colorScheme(for: state.config.theme)
        return ZStack {
            RootContentView(state: state)
                .frame(width: CGFloat(logicalWidth), height: CGFloat(logicalHeight))

            switch mode {
            case .liveApp:
                EmptyView()

            case .commandPalette(let prefix):
                CommandPaletteView(state: state, initialPrefix: prefix)
                    .frame(width: CGFloat(logicalWidth), height: CGFloat(logicalHeight))

            case .roundInfoSheet:
                Color.black.opacity(0.28)
                RoundInfoSheet(state: state)
                    .background(Color(nsColor: .windowBackgroundColor))
                    .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: 12, style: .continuous)
                            .strokeBorder(Color.primary.opacity(0.14), lineWidth: 1)
                    )
                    .shadow(color: Color.black.opacity(0.32), radius: 28, x: 0, y: 12)

            case .settingsWindow:
                Color.black.opacity(0.26)
                VStack(spacing: 0) {
                    HStack(spacing: 7) {
                        Circle().fill(Color(red: 1.0, green: 0.37, blue: 0.34)).frame(width: 11, height: 11)
                        Circle().fill(Color(red: 1.0, green: 0.74, blue: 0.18)).frame(width: 11, height: 11)
                        Circle().fill(Color(red: 0.16, green: 0.79, blue: 0.25)).frame(width: 11, height: 11)
                        Spacer()
                        Text("DebateAutopilot Settings")
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(.secondary)
                        Spacer()
                        Color.clear.frame(width: 48, height: 11)
                    }
                    .padding(.horizontal, 14)
                    .padding(.vertical, 10)
                    .background(Color(nsColor: .windowBackgroundColor))

                    Divider()

                    SettingsView(state: state, initialTab: .cardMirror)
                }
                .background(Color(nsColor: .windowBackgroundColor))
                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: 12, style: .continuous)
                        .strokeBorder(Color.primary.opacity(0.16), lineWidth: 1)
                )
                .shadow(color: Color.black.opacity(0.34), radius: 30, x: 0, y: 14)
            }
        }
        .id(token)
        .frame(width: CGFloat(logicalWidth), height: CGFloat(logicalHeight))
        .preferredColorScheme(scheme)
        .transaction { $0.animation = nil }
    }

    // MARK: - Automated Live Walkthrough Video Recording

    private static func recordWorkflowVideo(
        to outputURL: URL,
        state: AppState,
        window: NSWindow,
        hostView: NSHostingView<AnyView>
    ) throws -> ManifestVideo {
        let fm = FileManager.default
        if fm.fileExists(atPath: outputURL.path) {
            try fm.removeItem(at: outputURL)
        }

        let writer = try AVAssetWriter(outputURL: outputURL, fileType: .mp4)
        let videoSettings: [String: Any] = [
            AVVideoCodecKey: AVVideoCodecType.h264,
            AVVideoWidthKey: logicalWidth,
            AVVideoHeightKey: logicalHeight,
            AVVideoCompressionPropertiesKey: [
                AVVideoAverageBitRateKey: 4_000_000,
                AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel,
                AVVideoMaxKeyFrameIntervalKey: videoFPS * 2,
            ],
        ]

        let writerInput = AVAssetWriterInput(mediaType: .video, outputSettings: videoSettings)
        writerInput.expectsMediaDataInRealTime = false

        let pixelBufferAttrs: [String: Any] = [
            kCVPixelBufferPixelFormatTypeKey as String: Int(kCVPixelFormatType_32BGRA),
            kCVPixelBufferWidthKey as String: logicalWidth,
            kCVPixelBufferHeightKey as String: logicalHeight,
            kCVPixelBufferCGImageCompatibilityKey as String: true,
            kCVPixelBufferCGBitmapContextCompatibilityKey as String: true,
        ]
        let adaptor = AVAssetWriterInputPixelBufferAdaptor(
            assetWriterInput: writerInput,
            sourcePixelBufferAttributes: pixelBufferAttrs
        )

        guard writer.canAdd(writerInput) else {
            throw NSError(domain: "ShowcaseRunner", code: 1, userInfo: [NSLocalizedDescriptionKey: "Cannot add AVAssetWriterInput"])
        }
        writer.add(writerInput)

        guard writer.startWriting() else {
            throw writer.error ?? NSError(domain: "ShowcaseRunner", code: 2, userInfo: [NSLocalizedDescriptionKey: "AVAssetWriter failed to start"])
        }
        writer.startSession(atSourceTime: .zero)

        var frameIndex: Int64 = 0
        var videoToken = 1000

        func emitFrames(count: Int, mode: ShowcaseCompositeMode = .liveApp) throws {
            videoToken += 1
            let appearanceName: NSAppearance.Name = (state.config.theme == .dark) ? .darkAqua : .aqua
            window.appearance = NSAppearance(named: appearanceName)
            hostView.rootView = AnyView(showcaseRoot(state: state, mode: mode, token: videoToken))
            settleLayout(window: window, hostView: hostView, duration: 0.08)

            let isLiveOnly: Bool
            if case .liveApp = mode { isLiveOnly = true } else { isLiveOnly = false }
            let cgImage = try renderCGImage(
                view: hostView,
                pixelWidth: logicalWidth,
                pixelHeight: logicalHeight,
                compositeGrids: isLiveOnly
            )
            for _ in 0..<count {
                try appendFrame(cgImage: cgImage, at: frameIndex, adaptor: adaptor, input: writerInput)
                frameIndex += 1
            }
        }

        // Step 1: Start Screen
        state.config.theme = .light
        state.activeModal = nil
        state.toastMessage = nil
        state.round = nil
        try emitFrames(count: 18)

        // Step 2: Open Policy Round
        let round = makeCompetitivePolicyRound()
        state.loadRoundIntoSession(round, fileURL: nil, mtimeMs: nil)
        state.isSidebarVisible = true
        state.isSplitView = false
        state.isRFDOpen = false
        state.isDecisionView = false
        let flowSheets = round.flowSheets
        if let affCase = flowSheets.first {
            state.selectSheet(affCase.id)
            state.leftSelection = CellRange(single: CellCoord(row: 1, col: 0))
        }
        try emitFrames(count: 18)

        // Step 3: Navigate & flow a new 2AC cell live
        state.leftSelection = CellRange(single: CellCoord(row: 6, col: 2))
        state.gridRevision &+= 1
        try emitFrames(count: 8)

        state.commitCellEdit(
            pane: .left,
            visualRow: 6,
            visualCol: 2,
            newText: "2AC #3 — Transmission siting reforms lock in 40% faster clean grid buildout\nDOE Grid Study 25"
        )
        try emitFrames(count: 10)

        // Step 4: Toggle Card, Highlight, Bold semantic formatting
        state.execute(command: .formatToggleCard)
        try emitFrames(count: 8)
        state.execute(command: .formatToggleHighlight)
        try emitFrames(count: 8)
        state.execute(command: .formatToggleBold)
        try emitFrames(count: 10)

        // Step 5: Extend 1AC argument into 2AC
        state.leftSelection = CellRange(single: CellCoord(row: 4, col: 0))
        state.gridRevision &+= 1
        try emitFrames(count: 8)
        state.execute(command: .cellExtend)
        try emitFrames(count: 14)

        // Step 6: Inbound CardMirror `/flow` burst on Elections DA
        if flowSheets.count >= 3 {
            state.selectSheet(flowSheets[2].id)
            state.leftSelection = CellRange(single: CellCoord(row: 5, col: 1))
            state.gridRevision &+= 1
            try emitFrames(count: 8)

            _ = state.handleInboundCardMirrorFlow(BridgeFlowRequest(
                items: [
                    BridgeFlowItem(kind: .block, text: "A2: Elections DA — Bipartisan Energy", source: "cm_live_01", key: "k_live_01"),
                    BridgeFlowItem(kind: .tag, text: "Clean grid investment polls +18 in swing districts — zero electoral backlash", source: "cm_live_02", key: "k_live_02"),
                    BridgeFlowItem(kind: .cite, text: "Pew Energy Tracker 2026", source: "cm_live_02", key: "k_live_02"),
                ],
                mode: .column,
                docTitle: "2AC Frontlines - TOC.docx",
                space: 0
            ))
            try emitFrames(count: 18)
        }

        // Step 7: Open Split View & RFD Inspector
        state.toastMessage = nil
        if flowSheets.count >= 3 {
            state.activeSheetId = flowSheets[0].id
            state.secondarySheetId = flowSheets[2].id
        }
        state.isSplitView = true
        state.isRFDOpen = true
        state.gridRevision &+= 1
        try emitFrames(count: 20)

        // Step 8: Switch to Decision View
        state.isSplitView = false
        state.isDecisionView = true
        state.gridRevision &+= 1
        try emitFrames(count: 22)

        // Step 9: Return to Grid & Open Spotlight Command Palette
        state.isDecisionView = false
        state.isRFDOpen = false
        if let affCase = flowSheets.first {
            state.selectSheet(affCase.id)
        }
        state.activeModal = nil
        try emitFrames(count: 16, mode: .commandPalette(initialPrefix: ">"))

        try emitFrames(count: 16, mode: .commandPalette(initialPrefix: "warming"))

        // Step 10: Dismiss Palette & Toggle Dark Mode
        state.activeModal = nil
        state.config.theme = .dark
        state.gridRevision &+= 1
        try emitFrames(count: 22)

        writerInput.markAsFinished()
        let sem = DispatchSemaphore(value: 0)
        writer.finishWriting {
            sem.signal()
        }
        while sem.wait(timeout: .now() + .milliseconds(10)) == .timedOut {
            RunLoop.main.run(until: Date().addingTimeInterval(0.01))
        }

        if writer.status == .failed {
            throw writer.error ?? NSError(domain: "ShowcaseRunner", code: 3, userInfo: [NSLocalizedDescriptionKey: "AVAssetWriter finished with failure"])
        }

        let fileSize = (try? fm.attributesOfItem(atPath: outputURL.path)[.size] as? Int) ?? 0
        return ManifestVideo(
            filename: outputURL.lastPathComponent,
            width: logicalWidth,
            height: logicalHeight,
            fps: videoFPS,
            frameCount: Int(frameIndex),
            durationSeconds: Double(frameIndex) / Double(videoFPS),
            bytes: fileSize
        )
    }

    // MARK: - Bitmap & PixelBuffer Helpers

    private static func settleLayout(window: NSWindow, hostView: NSView, duration: TimeInterval) {
        hostView.needsLayout = true
        hostView.layoutSubtreeIfNeeded()
        recursivelySyncGrids(in: hostView)
        window.displayIfNeeded()
        RunLoop.main.run(until: Date().addingTimeInterval(duration))
        hostView.layoutSubtreeIfNeeded()
        recursivelySyncGrids(in: hostView)
        window.displayIfNeeded()
    }

    private static func recursivelySyncGrids(in view: NSView) {
        if let grid = view as? FlowGridContainerView {
            grid.syncFromState(forceLayout: true)
            grid.scrollView.tile()
            grid.layoutSubtreeIfNeeded()
            grid.headerView.needsDisplay = true
            grid.canvasView.needsDisplay = true
        }
        for sub in view.subviews {
            recursivelySyncGrids(in: sub)
        }
    }

    private static func renderBitmapRep(
        view: NSView,
        pixelWidth: Int,
        pixelHeight: Int,
        compositeGrids: Bool = true
    ) throws -> NSBitmapImageRep {
        guard let rep = NSBitmapImageRep(
            bitmapDataPlanes: nil,
            pixelsWide: pixelWidth,
            pixelsHigh: pixelHeight,
            bitsPerSample: 8,
            samplesPerPixel: 4,
            hasAlpha: true,
            isPlanar: false,
            colorSpaceName: .deviceRGB,
            bytesPerRow: 0,
            bitsPerPixel: 0
        ) else {
            throw NSError(domain: "ShowcaseRunner", code: 10, userInfo: [NSLocalizedDescriptionKey: "Failed to allocate NSBitmapImageRep"])
        }
        rep.size = view.bounds.size
        view.cacheDisplay(in: view.bounds, to: rep)

        if compositeGrids {
            compositeVisibleFlowGrids(in: view, rootView: view, into: rep)
        }
        return rep
    }

    /// Headless `NSView.cacheDisplay` on macOS 15 skips layer-backed `NSScrollView` custom `documentView`s.
    /// Composite each visible `FlowGridCanvasView` directly via its real `draw(_:)` into the bitmap context.
    private static func compositeVisibleFlowGrids(in view: NSView, rootView: NSView, into rep: NSBitmapImageRep) {
        var grids: [FlowGridContainerView] = []
        collectFlowGrids(in: view, into: &grids)
        guard !grids.isEmpty, let ctx = NSGraphicsContext(bitmapImageRep: rep) else { return }

        let previousContext = NSGraphicsContext.current
        NSGraphicsContext.current = ctx
        defer {
            NSGraphicsContext.current = previousContext
        }

        rootView.effectiveAppearance.performAsCurrentDrawingAppearance {
            for grid in grids where !grid.isHiddenOrHasHiddenAncestor {
                let sv = grid.scrollView
                let svBounds = sv.bounds
                guard svBounds.width > 1, svBounds.height > 1 else { continue }

                let rectInRoot = sv.convert(svBounds, to: rootView)
                let destY: CGFloat = rootView.isFlipped
                    ? (rootView.bounds.height - rectInRoot.maxY)
                    : rectInRoot.minY
                let destRect = NSRect(x: rectInRoot.minX, y: destY, width: rectInRoot.width, height: rectInRoot.height)
                let visibleOrigin = sv.contentView.bounds.origin
                let drawRect = NSRect(origin: visibleOrigin, size: svBounds.size)

                ctx.saveGraphicsState()
                NSBezierPath(rect: destRect).addClip()
                let cg = ctx.cgContext
                cg.translateBy(x: destRect.minX, y: destRect.maxY)
                cg.scaleBy(x: 1, y: -1)
                cg.translateBy(x: -visibleOrigin.x, y: -visibleOrigin.y)
                let flippedCtx = NSGraphicsContext(cgContext: cg, flipped: true)
                NSGraphicsContext.current = flippedCtx
                grid.canvasView.draw(drawRect)
                NSGraphicsContext.current = ctx
                ctx.restoreGraphicsState()
            }
        }
    }

    private static func diagnoseLiveGrid(
        window: NSWindow,
        hostView: NSView,
        state: AppState,
        outputDirectory: URL
    ) {
        var grids: [FlowGridContainerView] = []
        collectFlowGrids(in: hostView, into: &grids)
        fputs("[DIAG] Found \(grids.count) FlowGridContainerView(s)\n", stderr)
        for (idx, grid) in grids.enumerated() {
            let sv = grid.scrollView
            let cv = sv.contentView
            let canvas = grid.canvasView
            let header = grid.headerView
            fputs("[DIAG][\(idx)] container.frame=\(grid.frame) bounds=\(grid.bounds) wantsLayer=\(grid.wantsLayer) layerFrame=\(String(describing: grid.layer?.frame))\n", stderr)
            fputs("[DIAG][\(idx)] header.frame=\(header.frame) bounds=\(header.bounds) isHidden=\(header.isHidden)\n", stderr)
            fputs("[DIAG][\(idx)] scrollView.frame=\(sv.frame) bounds=\(sv.bounds) contentSize=\(sv.contentSize) isHidden=\(sv.isHidden) wantsLayer=\(sv.wantsLayer) layerFrame=\(String(describing: sv.layer?.frame))\n", stderr)
            fputs("[DIAG][\(idx)] clipView.frame=\(cv.frame) bounds=\(cv.bounds) isFlipped=\(cv.isFlipped) isHidden=\(cv.isHidden) subviews=\(cv.subviews.map { String(describing: type(of: $0)) })\n", stderr)
            fputs("[DIAG][\(idx)] canvas.frame=\(canvas.frame) bounds=\(canvas.bounds) visibleRect=\(canvas.visibleRect) isFlipped=\(canvas.isFlipped) isHidden=\(canvas.isHidden) superview=\(String(describing: canvas.superview.map { type(of: $0) })) drawCount=\(canvas.drawCallCount) lastDirty=\(canvas.lastDirtyRect)\n", stderr)

            // Test hitTest at cell (0, 0) center in hostView coordinates
            let cellPtInGrid = NSPoint(x: grid.gridLayout.rowGutterWidth + 60, y: grid.gridLayout.headerHeight + 16)
            let cellPtInHost = grid.convert(cellPtInGrid, to: hostView)
            let hit = hostView.hitTest(cellPtInHost)
            fputs("[DIAG][\(idx)] hitTest at \(cellPtInHost) -> \(String(describing: hit.map { type(of: $0) })) (isCanvas=\(hit === canvas))\n", stderr)

            // Test raw cacheDisplay WITHOUT compositeVisibleFlowGrids
            let drawCountBefore = canvas.drawCallCount
            if let rawRep = try? renderBitmapRep(view: hostView, pixelWidth: logicalWidth, pixelHeight: logicalHeight, compositeGrids: false) {
                let drawCountAfter = canvas.drawCallCount
                let svInRoot = sv.convert(sv.bounds, to: hostView)
                let minX = max(0, Int(svInRoot.minX + 10))
                let maxX = min(logicalWidth - 1, Int(svInRoot.maxX - 10))
                let minY = max(0, Int(svInRoot.minY + 10))
                let maxY = min(logicalHeight - 1, Int(svInRoot.maxY - 10))
                var distinctColors = Set<UInt32>()
                if maxX > minX && maxY > minY {
                    for y in stride(from: minY, to: maxY, by: 4) {
                        for x in stride(from: minX, to: maxX, by: 8) {
                            if let color = rawRep.colorAt(x: x, y: y)?.usingColorSpace(.deviceRGB) {
                                let r = UInt32((color.redComponent * 255).rounded())
                                let g = UInt32((color.greenComponent * 255).rounded())
                                let b = UInt32((color.blueComponent * 255).rounded())
                                distinctColors.insert((r << 16) | (g << 8) | b)
                            }
                        }
                    }
                }
                fputs("[DIAG][\(idx)] rawCacheDisplay drawCountDelta=\(drawCountAfter - drawCountBefore) distinctRGBInScrollView=\(distinctColors.count) sampleColors=\(distinctColors.prefix(5).map { String(format: "#%06X", $0) })\n", stderr)
                if let png = rawRep.representation(using: .png, properties: [:]) {
                    try? png.write(to: outputDirectory.appendingPathComponent("debug_raw_blank.png"))
                }
            }

            // Print immediate subview chain of scrollView
            let svSubs = sv.subviews.map { "\($0.className) frame=\($0.frame) hidden=\($0.isHidden)" }
            fputs("[DIAG][\(idx)] scrollView.subviews=\(svSubs)\n", stderr)
            _ = window
            _ = state
        }
    }

    private static func collectFlowGrids(in view: NSView, into result: inout [FlowGridContainerView]) {
        if let grid = view as? FlowGridContainerView {
            result.append(grid)
            return
        }
        for sub in view.subviews {
            collectFlowGrids(in: sub, into: &result)
        }
    }

    private static func renderPNG(
        view: NSView,
        pixelWidth: Int,
        pixelHeight: Int,
        compositeGrids: Bool = true
    ) throws -> Data {
        let rep = try renderBitmapRep(
            view: view,
            pixelWidth: pixelWidth,
            pixelHeight: pixelHeight,
            compositeGrids: compositeGrids
        )
        guard let pngData = rep.representation(using: .png, properties: [:]) else {
            throw NSError(domain: "ShowcaseRunner", code: 11, userInfo: [NSLocalizedDescriptionKey: "Failed to encode PNG"])
        }
        return pngData
    }

    private static func renderCGImage(
        view: NSView,
        pixelWidth: Int,
        pixelHeight: Int,
        compositeGrids: Bool = true
    ) throws -> CGImage {
        let rep = try renderBitmapRep(
            view: view,
            pixelWidth: pixelWidth,
            pixelHeight: pixelHeight,
            compositeGrids: compositeGrids
        )
        guard let cg = rep.cgImage else {
            throw NSError(domain: "ShowcaseRunner", code: 12, userInfo: [NSLocalizedDescriptionKey: "Failed to extract CGImage"])
        }
        return cg
    }

    private static func appendFrame(
        cgImage: CGImage,
        at frameIndex: Int64,
        adaptor: AVAssetWriterInputPixelBufferAdaptor,
        input: AVAssetWriterInput
    ) throws {
        var waitCycles = 0
        while !input.isReadyForMoreMediaData && waitCycles < 400 {
            RunLoop.main.run(until: Date().addingTimeInterval(0.005))
            waitCycles += 1
        }

        var pixelBufferOut: CVPixelBuffer?
        if let pool = adaptor.pixelBufferPool {
            CVPixelBufferPoolCreatePixelBuffer(kCFAllocatorDefault, pool, &pixelBufferOut)
        } else {
            let attrs: [String: Any] = [
                kCVPixelBufferCGImageCompatibilityKey as String: true,
                kCVPixelBufferCGBitmapContextCompatibilityKey as String: true,
            ]
            CVPixelBufferCreate(
                kCFAllocatorDefault,
                logicalWidth,
                logicalHeight,
                kCVPixelFormatType_32BGRA,
                attrs as CFDictionary,
                &pixelBufferOut
            )
        }

        guard let pixelBuffer = pixelBufferOut else {
            throw NSError(domain: "ShowcaseRunner", code: 13, userInfo: [NSLocalizedDescriptionKey: "Failed to allocate CVPixelBuffer"])
        }

        CVPixelBufferLockBaseAddress(pixelBuffer, [])
        defer { CVPixelBufferUnlockBaseAddress(pixelBuffer, []) }

        let bitmapInfo = CGBitmapInfo.byteOrder32Little.rawValue | CGImageAlphaInfo.premultipliedFirst.rawValue
        guard let ctx = CGContext(
            data: CVPixelBufferGetBaseAddress(pixelBuffer),
            width: logicalWidth,
            height: logicalHeight,
            bitsPerComponent: 8,
            bytesPerRow: CVPixelBufferGetBytesPerRow(pixelBuffer),
            space: CGColorSpaceCreateDeviceRGB(),
            bitmapInfo: bitmapInfo
        ) else {
            throw NSError(domain: "ShowcaseRunner", code: 14, userInfo: [NSLocalizedDescriptionKey: "Failed to create CGContext for CVPixelBuffer"])
        }

        ctx.draw(cgImage, in: CGRect(x: 0, y: 0, width: logicalWidth, height: logicalHeight))

        let pts = CMTime(value: frameIndex, timescale: Int32(videoFPS))
        guard adaptor.append(pixelBuffer, withPresentationTime: pts) else {
            throw NSError(domain: "ShowcaseRunner", code: 15, userInfo: [NSLocalizedDescriptionKey: "Failed to append frame \(frameIndex)"])
        }
    }

    // MARK: - Realistic Competitive Policy Debate Fixtures

    private static func makeSampleRecents() -> [RecentFlowEntry] {
        let now = FlowIds.nowMs()
        return [
            RecentFlowEntry(
                path: "/Users/debater/Documents/DebateAutopilot Flows/TOC-Octas-GBN-vs-MBA.ebb",
                title: "Glenbrook North CP vs Montgomery Bell BR",
                event: .policy,
                updatedAt: now - 1_200_000
            ),
            RecentFlowEntry(
                path: "/Users/debater/Documents/DebateAutopilot Flows/Harvard-Semis-PF.ebb",
                title: "Nueva KL vs Horace Mann ST",
                event: .pf,
                updatedAt: now - 86_400_000
            ),
            RecentFlowEntry(
                path: "/Users/debater/Documents/DebateAutopilot Flows/Glenbrooks-Finals-LD.ebb",
                title: "Greenhill AJ vs Harvard-Westlake MR",
                event: .ld,
                updatedAt: now - 172_800_000
            ),
            RecentFlowEntry(
                path: "/Users/debater/Documents/DebateAutopilot Flows/NPDA-Quarters-Parli.ebb",
                title: "Berkeley VW vs Whitman CD",
                event: .parli,
                updatedAt: now - 259_200_000
            ),
        ]
    }

    private static func makeCompetitivePolicyRound() -> FlowRound {
        let now = FlowIds.nowMs()

        // 1. Cross-Examination Sheet
        var cx = FlowSheet(id: "sheet_cx", title: "CX", group: .aff, order: -1, kind: .cx)
        cx.setText("Does FERC mandate siting timelines for private regional utilities?", at: 0, col: 0)
        cx.setText("Yes — federal backstop authority preempts state-level delays after 180 days.", at: 0, col: 1)
        cx.setText("How quickly do queued solar + storage projects come online?", at: 1, col: 0)
        cx.setText("Princeton ZERO Lab models 62% interconnection clearance within 36 months.", at: 1, col: 1)
        cx.setText("What is the exact vote threshold on the Senate floor right now?", at: 0, col: 2)
        cx.setText("Whip count is 51-49 with two swing-state moderates undecided.", at: 0, col: 3)
        cx.setText("Does the States CP bind interstate HVDC corridors across state lines?", at: 1, col: 2)
        cx.setText("Interstate compacts coordinate routing without federal preemption.", at: 1, col: 3)
        cx.setText("Where is your solvency advocate for voluntary interstate compacts?", at: 0, col: 4)
        cx.setText("We rely on historic regional compact modeling from NREL 2024.", at: 0, col: 5)

        // 2. Aff Case Sheet: 1AC — Grid Modernization
        var affCase = FlowSheet(id: "sheet_aff_case", title: "1AC — Grid Modernization", group: .aff, order: 0, kind: .flow)

        // 1AC (col 0)
        affCase.setText("PLAN: The USFG should establish mandatory federal HVDC transmission corridors & FERC interconnection reform.", at: 0, col: 0)
        affCase.setMeta(CellMeta(bold: true, source: CellSource(app: "cardmirror", token: "cm_1ac_plan", key: "k_1ac_plan", title: "1AC Grid Mod - TOC.docx")), at: 0, col: 0)

        affCase.setText("ADV 1: CLIMATE TIPPING POINTS", at: 1, col: 0)
        affCase.setMeta(CellMeta(bold: true), at: 1, col: 0)

        affCase.setText("Grid bottlenecks strand 2,600 GW of clean energy — emissions lock in 2.5C warming\nJenkins & Sepulveda 25 (Princeton ZERO Lab)", at: 2, col: 0)
        affCase.setMeta(CellMeta(highlight: true, card: true, source: CellSource(app: "cardmirror", token: "cm_1ac_c1", key: "k_1ac_c1", title: "1AC Grid Mod - TOC.docx")), at: 2, col: 0)

        affCase.setText("Warming triggers irreversible AMOC collapse and global food-system shock\nLenton et al. 25 (Nature Climate)", at: 3, col: 0)
        affCase.setMeta(CellMeta(card: true, group: true, source: CellSource(app: "cardmirror", token: "cm_1ac_c2", key: "k_1ac_c2", title: "1AC Grid Mod - TOC.docx")), at: 3, col: 0)

        affCase.setText("Federal HVDC backstop unlocks 80% clean grid by 2035 — cuts power emissions 68%\nMIT Energy Initiative 25", at: 4, col: 0)
        affCase.setMeta(CellMeta(card: true, group: true, source: CellSource(app: "cardmirror", token: "cm_1ac_c3", key: "k_1ac_c3", title: "1AC Grid Mod - TOC.docx")), at: 4, col: 0)

        affCase.setText("ADV 2: GRID RESILIENCE & BLACKOUTS", at: 5, col: 0)
        affCase.setMeta(CellMeta(bold: true), at: 5, col: 0)

        // 1NC (col 1)
        affCase.setText("1NC Case — Warming adaptation solves; no short-term tipping threshold", at: 2, col: 1)
        affCase.setMeta(CellMeta(card: true), at: 2, col: 1)
        affCase.setText("Supply chain bottlenecks (transformers) prevent buildout regardless of FERC", at: 4, col: 1)
        affCase.setMeta(CellMeta(group: true), at: 4, col: 1)

        // 2AC (col 2)
        affCase.setText("2AC #1 — Conceded Jenkins 25 magnitude: 2,600 GW queued right now", at: 2, col: 2)
        affCase.setMeta(CellMeta(highlight: true, extended: true), at: 2, col: 2)
        affCase.setText("2AC #2 — Domestic transformer incentives scale within 18 months\nDOE Industrial Base Report 25", at: 4, col: 2)
        affCase.setMeta(CellMeta(card: true, group: true), at: 4, col: 2)

        // Block (col 3)
        affCase.setText("2NC — Transformer lag delays grid cutover past 2035 window; China emissions swamp US cuts", at: 2, col: 3)
        affCase.setMeta(CellMeta(card: true), at: 2, col: 3)

        // 1AR (col 4)
        affCase.setText("1AR — US grid modeling exports standards globally; climate risk is existential & irreversible", at: 2, col: 4)
        affCase.setMeta(CellMeta(highlight: true, extended: true), at: 2, col: 4)

        // 2NR (col 5)
        affCase.setText("2NR — Even 10% risk of Elections DA outweighs attenuated US-only warming delta", at: 2, col: 5)
        affCase.setMeta(CellMeta(bold: true), at: 2, col: 5)

        // 2AR (col 6)
        affCase.setText("2AR — Conceded 2,600 GW interconnection unlock + zero Elections link = clean Aff ballot", at: 2, col: 6)
        affCase.setMeta(CellMeta(bold: true, highlight: true, extended: true), at: 2, col: 6)

        // 3. Neg Off-Case: T — Substantial (Kicked in Block)
        var topicality = FlowSheet(id: "sheet_t_sub", title: "T — Substantial", group: .neg, order: 1, kind: .flow, startSpeechId: "1nc")
        topicality.setText("A. Interpretation: Substantial requires comprehensive statutory overhaul, not agency siting", at: 0, col: 0)
        topicality.setMeta(CellMeta(bold: true, card: true), at: 0, col: 0)
        topicality.setText("B. Violation: Plan delegates routing authority to FERC", at: 1, col: 0)
        topicality.setText("C. Standards: Limits + Ground (core spending/regulatory DA tradeoffs)", at: 2, col: 0)
        topicality.setMeta(CellMeta(group: true), at: 2, col: 0)

        topicality.setText("1. We Meet — Statutory corridor designation + mandatory timelines IS statutory", at: 0, col: 1)
        topicality.setMeta(CellMeta(highlight: true), at: 0, col: 1)
        topicality.setText("2. Counter-Interp: Substantial = significant measurable energy transition (>25% grid)", at: 1, col: 1)
        topicality.setMeta(CellMeta(card: true), at: 1, col: 1)

        topicality.setText("KICKED in 2NC — conceding We Meet, going for Elections DA + States CP", at: 0, col: 2)
        topicality.setMeta(CellMeta(kicked: true), at: 0, col: 2)
        topicality.setText("No RVIs on Topicality", at: 1, col: 2)
        topicality.setMeta(CellMeta(kicked: true), at: 1, col: 2)

        // 4. Neg Off-Case: Elections DA
        var elections = FlowSheet(id: "sheet_elections_da", title: "Elections DA", group: .neg, order: 2, kind: .flow, startSpeechId: "1nc")
        elections.setText("U: Incumbent coalition holds narrow 1.4-point polling lead in Rust Belt swing states\nCook Political 26", at: 0, col: 0)
        elections.setMeta(CellMeta(card: true, source: CellSource(app: "cardmirror", token: "cm_da_u", key: "k_da_u", title: "1NC Elections DA.docx")), at: 0, col: 0)
        elections.setText("L: Federal land-use preemption triggers rural landowner backlash in PA/MI/WI\nPolitico Energy 26", at: 1, col: 0)
        elections.setMeta(CellMeta(bold: true, card: true, source: CellSource(app: "cardmirror", token: "cm_da_l", key: "k_da_l", title: "1NC Elections DA.docx")), at: 1, col: 0)
        elections.setText("I: Electoral flip collapses multilateral trade pact -> global tariff spiral & escalation\nForeign Affairs 25", at: 2, col: 0)
        elections.setMeta(CellMeta(highlight: true, card: true), at: 2, col: 0)

        elections.setText("2AC #1 — Non-unique: incumbents already trailing on generic ballot by 2 points\nSilver Bulletin 26", at: 0, col: 1)
        elections.setMeta(CellMeta(card: true, group: true), at: 0, col: 1)
        elections.setText("2AC #2 — No Link: grid modernization lowers utility bills and is popular in PA/MI", at: 1, col: 1)
        elections.setMeta(CellMeta(highlight: true, group: true), at: 1, col: 1)
        elections.setText("2AC #3 — Thumpers: inflation & healthcare dominate voter salience over FERC", at: 2, col: 1)

        elections.setText("2NC — Extend Cook 26 uniqueness + Politico landowner backlash link; utility bill savings lag past November", at: 0, col: 2)
        elections.setMeta(CellMeta(card: true, extended: true), at: 0, col: 2)
        elections.setText("Impact outweighs on timeframe: November election precedes 2035 climate tipping point", at: 2, col: 2)
        elections.setMeta(CellMeta(bold: true), at: 2, col: 2)

        elections.setText("1AR — Silver Bulletin 26 updates Cook; zero empirical link from FERC rules to presidential vote", at: 0, col: 3)
        elections.setMeta(CellMeta(highlight: true, extended: true), at: 0, col: 3)

        elections.setText("2NR — Vote Neg on Elections DA + States CP net benefit", at: 0, col: 4)
        elections.setMeta(CellMeta(bold: true, extended: true), at: 0, col: 4)

        elections.setText("2AR — Zero risk of link + non-unique; States CP cannot solve interstate grid bottlenecks", at: 0, col: 5)
        elections.setMeta(CellMeta(bold: true, highlight: true), at: 0, col: 5)

        // 5. Neg Off-Case: States Counterplan
        var cp = FlowSheet(id: "sheet_states_cp", title: "States Counterplan", group: .neg, order: 3, kind: .flow, startSpeechId: "1nc")
        cp.setText("TEXT: The 50 states should form interstate transmission compacts to approve HVDC corridors.", at: 0, col: 0)
        cp.setMeta(CellMeta(bold: true), at: 0, col: 0)
        cp.setText("NET BENEFIT: Avoids federal preemption backlash on Elections DA", at: 1, col: 0)
        cp.setText("SOLVENCY: Multi-state regional compacts match FERC siting speed\nNREL Regional Report 24", at: 2, col: 0)
        cp.setMeta(CellMeta(card: true), at: 2, col: 0)

        cp.setText("PERM DO BOTH — Federal backstop only activates when state compacts stall", at: 0, col: 1)
        cp.setMeta(CellMeta(bold: true, highlight: true), at: 0, col: 1)
        cp.setText("SOLVENCY DEFICIT: Single holdout state vetoes entire multi-state HVDC line\nMIT Energy 25", at: 2, col: 1)
        cp.setMeta(CellMeta(card: true, group: true), at: 2, col: 1)

        cp.setText("2NC — Perm severs mandatory federal preemption; interstate compacts incentivize buy-in", at: 0, col: 2)
        cp.setText("1AR — Holdout deficit conceded in CX; even 1 holdout destroys 62% of queued solar", at: 2, col: 3)
        cp.setMeta(CellMeta(highlight: true, extended: true), at: 2, col: 3)

        let rfdMarkdown = """
        ## Ballot: Affirmative (Glenbrook North CP)

        The round comes down to the **States Counterplan solvency deficit** versus the residual link on the **Elections DA**.

        ### 1. Case & States CP Solvency
        > Grid bottlenecks strand 2,600 GW of clean energy — emissions lock in 2.5C warming

        - Negative conceded in 2AC CX that interstate compacts lack a binding mechanism against a single holdout state.
        - **MIT Energy 25** clearly outweighs the generic NREL 24 compact model on cross-border HVDC lines.

        ### 2. Elections DA
        > 2AC #2 — No Link: grid modernization lowers utility bills and is popular in PA/MI

        - Even granting Cook 26 uniqueness, the link relies on speculative rural backlash that is drowned out by healthcare and inflation thumpers.
        """

        let scouting = Scouting(
            affSchool: "Glenbrook North",
            negSchool: "Montgomery Bell",
            aff: TeamDebaters(
                first: Debater(first: "Maya", last: "Chen"),
                second: Debater(first: "Ethan", last: "Park")
            ),
            neg: TeamDebaters(
                first: Debater(first: "Liam", last: "Brooks"),
                second: Debater(first: "Noah", last: "Ramirez")
            ),
            tournament: "Tournament of Champions (TOC)",
            round: "Octafinals",
            flight: "A",
            date: "2026-04-20",
            judge: "Jordan Vance",
            decision: Decision(
                vote: .aff,
                rfd: rfdMarkdown,
                peerNotes: [
                    "Alex Kim (Panelist)": "Concur on Aff — 1AR handled the Elections DA link wall cleanly and highlighted the CX concession on holdout states."
                ]
            )
        )

        return FlowRound(
            id: "round_showcase_toc_octas",
            createdAt: now - 3_600_000,
            updatedAt: now,
            event: .policy,
            firstSide: .aff,
            scouting: scouting,
            sheets: [cx, affCase, topicality, elections, cp]
        )
    }
}
#endif
