#if os(macOS)
import SwiftUI

/// DRY Liquid Glass primitives implementing Apple's macOS 26 (Tahoe) Human Interface Guidelines
/// while preserving clean native material fallbacks on macOS 14–15.
///
/// Per Apple's *Adopting Liquid Glass* guidance:
/// - Apply Liquid Glass to navigation chrome, floating overlays, and interactive controls.
/// - Keep primary content canvases (such as the flow grid) flat and crisp for maximum legibility.
public struct LiquidGlassGroup<Content: View>: View {
    private let spacing: CGFloat
    private let content: Content

    public init(spacing: CGFloat = 10, @ViewBuilder content: () -> Content) {
        self.spacing = spacing
        self.content = content()
    }

    public var body: some View {
        #if compiler(>=6.2)
        if #available(macOS 26.0, *) {
            GlassEffectContainer(spacing: spacing) {
                content
            }
        } else {
            content
        }
        #else
        content
        #endif
    }
}

public extension View {
    /// Applies Apple's native Liquid Glass surface on macOS 26+ with a refined material fallback on macOS 14–15.
    @ViewBuilder
    func liquidGlassSurface<S: InsettableShape>(
        in shape: S,
        tint: Color? = nil,
        interactive: Bool = false
    ) -> some View {
        #if compiler(>=6.2)
        if #available(macOS 26.0, *) {
            let base: Glass = {
                var g = Glass.regular
                if let tint {
                    g = g.tint(tint)
                }
                if interactive {
                    g = g.interactive()
                }
                return g
            }()
            self.glassEffect(base, in: shape)
        } else {
            self
                .background(.ultraThinMaterial, in: shape)
                .overlay(
                    shape
                        .strokeBorder(Color(nsColor: .separatorColor).opacity(0.45), lineWidth: 0.75)
                        .allowsHitTesting(false)
                )
        }
        #else
        self
            .background(.ultraThinMaterial, in: shape)
            .overlay(
                shape
                    .strokeBorder(Color(nsColor: .separatorColor).opacity(0.45), lineWidth: 0.75)
                    .allowsHitTesting(false)
            )
        #endif
    }

    /// Applies macOS 26 Liquid Glass button styles (`.glass` / `.glassProminent`) with native fallbacks.
    @ViewBuilder
    func liquidGlassButtonStyle(prominent: Bool = false) -> some View {
        #if compiler(>=6.2)
        if #available(macOS 26.0, *) {
            if prominent {
                self.buttonStyle(.glassProminent)
            } else {
                self.buttonStyle(.glass)
            }
        } else {
            if prominent {
                self.buttonStyle(.borderedProminent)
            } else {
                self.buttonStyle(.bordered)
            }
        }
        #else
        if prominent {
            self.buttonStyle(.borderedProminent)
        } else {
            self.buttonStyle(.bordered)
        }
        #endif
    }
}
#endif
