import SwiftUI

struct WaLinkSheet: View {
    @EnvironmentObject private var waBridge: WaEngineBridge
    @Environment(\.dismiss) private var dismiss

    let palette: AppPalette

    @State private var countryCode: String = "91"
    @State private var phoneDigits: String = ""
    @State private var loadingCode = false
    @State private var errorMsg: String?

    private let countries: [(String, String)] = [
        ("91", "🇮🇳 +91"),
        ("1", "🇺🇸 +1"),
        ("44", "🇬🇧 +44"),
        ("971", "🇦🇪 +971"),
        ("966", "🇸🇦 +966"),
        ("92", "🇵🇰 +92"),
        ("880", "🇧🇩 +880"),
        ("62", "🇮🇩 +62"),
        ("55", "🇧🇷 +55"),
        ("49", "🇩🇪 +49"),
    ]

    var body: some View {
        NavigationView {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    if waBridge.state == .connected {
                        HStack(spacing: 12) {
                            Circle()
                                .fill(palette.accent)
                                .frame(width: 10, height: 10)
                            VStack(alignment: .leading, spacing: 2) {
                                Text("Connected (+\(waBridge.phone))")
                                    .font(.system(size: 15, weight: .semibold))
                                    .foregroundColor(palette.fg)
                                Text("Ready to send Audio Stickers to Self Chat")
                                    .font(.system(size: 13))
                                    .foregroundColor(palette.muted)
                            }
                            Spacer()
                        }
                        .padding(14)
                        .background(palette.accent.opacity(0.12))
                        .overlay(RoundedRectangle(cornerRadius: 12).stroke(palette.accent.opacity(0.3), lineWidth: 1))
                        .clipShape(RoundedRectangle(cornerRadius: 12))

                        Button(role: .destructive) {
                            waBridge.logout()
                        } label: {
                            Text("Unlink WhatsApp")
                                .font(.system(size: 14, weight: .medium))
                                .foregroundColor(palette.danger)
                                .frame(maxWidth: .infinity, minHeight: 44)
                                .background(palette.surface2)
                                .clipShape(RoundedRectangle(cornerRadius: 10))
                        }
                    } else {
                        Text("Enter your WhatsApp phone number to link this iPhone once via 8-digit pairing code.")
                            .font(.system(size: 13.5))
                            .foregroundColor(palette.muted)

                        HStack(spacing: 8) {
                            Picker("Country", selection: $countryCode) {
                                ForEach(countries, id: \.0) { code, label in
                                    Text(label).tag(code)
                                }
                            }
                            .pickerStyle(.menu)
                            .padding(.horizontal, 8)
                            .frame(height: 44)
                            .background(palette.surface2)
                            .clipShape(RoundedRectangle(cornerRadius: 10))

                            TextField("Phone number", text: $phoneDigits)
                                .keyboardType(.numberPad)
                                .padding(.horizontal, 12)
                                .frame(height: 44)
                                .background(palette.surface2)
                                .clipShape(RoundedRectangle(cornerRadius: 10))
                                .foregroundColor(palette.fg)
                        }

                        Button {
                            Task {
                                loadingCode = true
                                errorMsg = nil
                                let full = countryCode + phoneDigits.filter(\.isNumber)
                                do {
                                    _ = try await waBridge.requestPairCode(fullDigits: full)
                                } catch {
                                    errorMsg = error.localizedDescription
                                }
                                loadingCode = false
                            }
                        } label: {
                            HStack {
                                if loadingCode { ProgressView().tint(palette.accentFg) }
                                Text(loadingCode ? "Requesting code…" : "Get 8-Digit Code")
                                    .font(.system(size: 14.5, weight: .semibold))
                            }
                            .foregroundColor(palette.accentFg)
                            .frame(maxWidth: .infinity, minHeight: 44)
                            .background(palette.accent)
                            .clipShape(RoundedRectangle(cornerRadius: 10))
                        }
                        .disabled(loadingCode)

                        if !waBridge.pairingCode.isEmpty {
                            VStack(spacing: 10) {
                                Text("YOUR 8-DIGIT CODE")
                                    .font(.system(size: 11, weight: .semibold))
                                    .foregroundColor(palette.muted)
                                Text(waBridge.pairingCode)
                                    .font(.system(size: 26, weight: .bold, design: .monospaced))
                                    .foregroundColor(palette.accent)
                                Button {
                                    UIPasteboard.general.string = waBridge.pairingCode
                                    waBridge.beginPairingKeepAlive()
                                    waBridge.openWhatsApp()
                                } label: {
                                    Text("Copy Code & Open WhatsApp")
                                        .font(.system(size: 14, weight: .semibold))
                                        .foregroundColor(palette.accentFg)
                                        .frame(maxWidth: .infinity, minHeight: 40)
                                        .background(palette.accent)
                                        .clipShape(RoundedRectangle(cornerRadius: 10))
                                }
                                Text("Paste in WhatsApp → Settings → Linked Devices → Link a Device → Link with phone number instead within ~25s, then return here.")
                                    .font(.system(size: 12))
                                    .foregroundColor(palette.muted)
                                    .multilineTextAlignment(.center)
                            }
                            .padding(14)
                            .frame(maxWidth: .infinity)
                            .background(palette.surface2)
                            .clipShape(RoundedRectangle(cornerRadius: 12))
                        }

                        if let errorMsg {
                            Text(errorMsg)
                                .font(.system(size: 13))
                                .foregroundColor(palette.danger)
                        }
                    }
                }
                .padding(16)
            }
            .background(palette.bg)
            .navigationTitle("Link WhatsApp")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Close") { dismiss() }
                }
            }
        }
    }
}
