#if os(macOS)
import AppKit
import FlowCore
import SwiftUI

/// Native Apple HIG color, typography, and appearance helpers for DebateAutopilot.
public enum AppTheme {
    public static func nsColor(fromHex hex: String?, fallback: NSColor) -> NSColor {
        guard let raw = hex?.trimmingCharacters(in: .whitespacesAndNewlines), !raw.isEmpty else {
            return fallback
        }
        let cleaned = raw.hasPrefix("#") ? String(raw.dropFirst()) : raw
        guard cleaned.count == 6, let value = UInt32(cleaned, radix: 16) else {
            return fallback
        }
        let r = CGFloat((value >> 16) & 0xFF) / 255.0
        let g = CGFloat((value >> 8) & 0xFF) / 255.0
        let b = CGFloat(value & 0xFF) / 255.0
        return NSColor(srgbRed: r, green: g, blue: b, alpha: 1.0)
    }

    public static func sideNSColor(_ side: Side, config: AppConfig) -> NSColor {
        switch side {
        case .aff:
            return nsColor(
                fromHex: config.affColor,
                fallback: NSColor(name: nil) { appearance in
                    appearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
                        ? NSColor(srgbRed: 0.42, green: 0.65, blue: 1.0, alpha: 1.0)
                        : NSColor(srgbRed: 0.11, green: 0.31, blue: 0.85, alpha: 1.0)
                }
            )
        case .neg:
            return nsColor(
                fromHex: config.negColor,
                fallback: NSColor(name: nil) { appearance in
                    appearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
                        ? NSColor(srgbRed: 0.98, green: 0.46, blue: 0.46, alpha: 1.0)
                        : NSColor(srgbRed: 0.86, green: 0.15, blue: 0.15, alpha: 1.0)
                }
            )
        }
    }

    public static func sideColor(_ side: Side, config: AppConfig) -> Color {
        Color(nsColor: sideNSColor(side, config: config))
    }

    public static let highlightFillNSColor = NSColor(name: nil) { appearance in
        appearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
            ? NSColor(srgbRed: 0.48, green: 0.40, blue: 0.10, alpha: 0.55)
            : NSColor(srgbRed: 0.996, green: 0.941, blue: 0.541, alpha: 0.72)
    }

    public static let provenanceRailNSColor = NSColor(name: nil) { appearance in
        appearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
            ? NSColor(srgbRed: 0.68, green: 0.52, blue: 1.0, alpha: 0.95)
            : NSColor(srgbRed: 0.48, green: 0.28, blue: 0.88, alpha: 0.9)
    }

    public static let extendedBadgeNSColor = NSColor(name: nil) { appearance in
        appearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
            ? NSColor(srgbRed: 0.26, green: 0.78, blue: 0.54, alpha: 1.0)
            : NSColor(srgbRed: 0.08, green: 0.55, blue: 0.35, alpha: 1.0)
    }

    public static func gridFont(name: String, size: CGFloat, bold: Bool) -> NSFont {
        let weight: NSFont.Weight = bold ? .semibold : .regular
        let normalized = name.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if normalized.isEmpty || normalized == "system" || normalized == "sf pro" {
            return NSFont.systemFont(ofSize: size, weight: weight)
        }
        if normalized == "sf mono" || normalized == "mono" || normalized == "monospace" {
            return NSFont.monospacedSystemFont(ofSize: size, weight: weight)
        }
        if let custom = NSFont(name: name, size: size) {
            if bold {
                let converted = NSFontManager.shared.convert(custom, toHaveTrait: .boldFontMask)
                return converted
            }
            return custom
        }
        return NSFont.systemFont(ofSize: size, weight: weight)
    }

    @MainActor
    public static func applyAppearance(_ mode: ThemeMode, to window: NSWindow? = nil) {
        let appearance: NSAppearance?
        switch mode {
        case .light: appearance = NSAppearance(named: .aqua)
        case .dark: appearance = NSAppearance(named: .darkAqua)
        case .system: appearance = nil
        }
        if let window {
            window.appearance = appearance
        } else {
            NSApp?.appearance = appearance
        }
    }

    public static func colorScheme(for mode: ThemeMode) -> ColorScheme? {
        switch mode {
        case .light: return .light
        case .dark: return .dark
        case .system: return nil
        }
    }

    public static let peerPalette: [NSColor] = [
        .systemTeal,
        .systemOrange,
        .systemPurple,
        .systemPink,
        .systemIndigo,
        .systemGreen,
    ]

    public static func peerColor(for endpointId: String) -> NSColor {
        let hash = endpointId.unicodeScalars.reduce(0) { ($0 &* 31) &+ Int($1.value) }
        return peerPalette[abs(hash) % peerPalette.count]
    }
}
#endif
