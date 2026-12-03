import SwiftUI
import AVKit

public enum AppThemeMode: String {
    case dark
    case light
}

public struct AppPalette {
    public let bg: Color
    public let surface: Color
    public let surface2: Color
    public let fg: Color
    public let muted: Color
    public let accent: Color
    public let accentFg: Color
    public let border: Color
    public let danger: Color

    public static let dark = AppPalette(
        bg: Color(hex: 0x0B141A),
        surface: Color(hex: 0x111B21),
        surface2: Color(hex: 0x18232B),
        fg: Color(hex: 0xE9EDEF),
        muted: Color(hex: 0x8696A0),
        accent: Color(hex: 0x25D366),
        accentFg: Color(hex: 0x042012),
        border: Color.white.opacity(0.09),
        danger: Color(hex: 0xEF4444)
    )

    public static let light = AppPalette(
        bg: Color(hex: 0xF2F4F6),
        surface: Color(hex: 0xFFFFFF),
        surface2: Color(hex: 0xF0F2F5),
        fg: Color(hex: 0x111B21),
        muted: Color(hex: 0x54656F),
        accent: Color(hex: 0x00A884),
        accentFg: Color(hex: 0xFFFFFF),
        border: Color.black.opacity(0.09),
        danger: Color(hex: 0xDC2626)
    )

    public static func forMode(_ mode: AppThemeMode) -> AppPalette {
        mode == .light ? .light : .dark
    }
}

public extension Color {
    init(hex: UInt32) {
        let r = Double((hex >> 16) & 0xFF) / 255.0
        let g = Double((hex >> 8) & 0xFF) / 255.0
        let b = Double(hex & 0xFF) / 255.0
        self.init(.sRGB, red: r, green: g, blue: b, opacity: 1.0)
    }
}

/// Quiet centered dialog matching the /unslop v1.8.1 design language.
public struct FlashModalCard: View {
    let iconSystemName: String
    let title: String
    let subtitle: String?
    let bullets: [String]
    let primaryLabel: String
    let secondaryLabel: String?
    let palette: AppPalette
    let onPrimary: () -> Void
    let onSecondary: (() -> Void)?

    public var body: some View {
        ZStack {
            Color.black.opacity(0.56)
                .ignoresSafeArea()
                .onTapGesture {
                    (onSecondary ?? onPrimary)()
                }

            VStack(alignment: bullets.isEmpty ? .center : .leading, spacing: 12) {
                HStack {
                    if bullets.isEmpty { Spacer() }
                    ZStack {
                        Circle()
                            .fill(palette.accent.opacity(0.12))
                            .overlay(Circle().stroke(palette.accent.opacity(0.24), lineWidth: 1))
                            .frame(width: 40, height: 40)
                        Image(systemName: iconSystemName)
                            .font(.system(size: 16, weight: .medium))
                            .foregroundColor(palette.accent)
                    }
                    if bullets.isEmpty { Spacer() }
                }

                Text(title)
                    .font(.system(size: 16, weight: .medium))
                    .foregroundColor(palette.fg)
                    .frame(maxWidth: .infinity, alignment: bullets.isEmpty ? .center : .leading)

                if let subtitle, !subtitle.isEmpty {
                    Text(subtitle)
                        .font(.system(size: 13.5, weight: .regular))
                        .foregroundColor(palette.muted)
                        .multilineTextAlignment(bullets.isEmpty ? .center : .leading)
                        .frame(maxWidth: .infinity, alignment: bullets.isEmpty ? .center : .leading)
                }

                if !bullets.isEmpty {
                    VStack(alignment: .leading, spacing: 8) {
                        ForEach(bullets, id: \.self) { line in
                            HStack(alignment: .top, spacing: 8) {
                                Circle()
                                    .fill(palette.accent)
                                    .frame(width: 5, height: 5)
                                    .padding(.top, 6)
                                Text(line)
                                    .font(.system(size: 13))
                                    .foregroundColor(palette.fg)
                            }
                        }
                    }
                }

                HStack(spacing: 8) {
                    if let secondaryLabel, let onSecondary {
                        Button(action: onSecondary) {
                            Text(secondaryLabel)
                                .font(.system(size: 13.5, weight: .medium))
                                .foregroundColor(palette.fg)
                                .frame(maxWidth: .infinity, minHeight: 40)
                                .background(palette.surface2)
                                .overlay(RoundedRectangle(cornerRadius: 10).stroke(palette.border, lineWidth: 1))
                                .clipShape(RoundedRectangle(cornerRadius: 10))
                        }
                    }

                    Button(action: onPrimary) {
                        Text(primaryLabel)
                            .font(.system(size: 13.5, weight: .medium))
                            .foregroundColor(palette.accentFg)
                            .frame(maxWidth: .infinity, minHeight: 40)
                            .background(palette.accent)
                            .clipShape(RoundedRectangle(cornerRadius: 10))
                    }
                }
                .padding(.top, 4)
            }
            .padding(20)
            .frame(maxWidth: 312)
            .background(palette.surface)
            .overlay(RoundedRectangle(cornerRadius: 16).stroke(palette.border, lineWidth: 1))
            .clipShape(RoundedRectangle(cornerRadius: 16))
            .shadow(color: .black.opacity(0.28), radius: 18, y: 8)
            .padding(.horizontal, 24)
        }
        .transition(.opacity)
    }
}
