import AVFoundation
import SwiftUI

struct MyStickersView: View {
    @EnvironmentObject private var waBridge: WaEngineBridge
    @EnvironmentObject private var storage: StickerStorage

    let palette: AppPalette
    let onOpenWaSheet: () -> Void
    let onSentPopup: (String) -> Void

    @State private var audioPlayer: AVAudioPlayer?
    @State private var bulkSending: Bool = false
    @State private var statusMsg: String = ""

    private let columns = [
        GridItem(.flexible(), spacing: 10),
        GridItem(.flexible(), spacing: 10),
    ]

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text("My Stickers")
                        .font(.system(size: 18, weight: .bold))
                        .foregroundColor(palette.fg)
                    Text("\(storage.items.count) saved")
                        .font(.system(size: 12))
                        .foregroundColor(palette.muted)
                }
                Spacer()
                Button {
                    Task { await sendAllToYou() }
                } label: {
                    Text(bulkSending ? "Sending…" : "Send all to you")
                        .font(.system(size: 12.5, weight: .semibold))
                        .foregroundColor(palette.accentFg)
                        .padding(.horizontal, 13)
                        .frame(height: 36)
                        .background(palette.accent)
                        .clipShape(Capsule())
                }
                .disabled(storage.items.isEmpty || bulkSending)
            }
            .padding(16)
            .background(palette.surface)
            .overlay(Rectangle().frame(height: 1).foregroundColor(palette.border), alignment: .bottom)

            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    if !statusMsg.isEmpty {
                        Text(statusMsg)
                            .font(.system(size: 12.5))
                            .foregroundColor(palette.muted)
                    }

                    if storage.items.isEmpty {
                        Text("No stickers yet. Create one first, then tap Send all to you.")
                            .font(.system(size: 13.5))
                            .foregroundColor(palette.muted)
                            .padding(.top, 24)
                    } else {
                        LazyVGrid(columns: columns, spacing: 10) {
                            ForEach(storage.items) { item in
                                stickerCard(item)
                            }
                        }
                    }
                }
                .padding(16)
            }
        }
        .background(palette.bg.ignoresSafeArea())
    }

    private func stickerCard(_ item: SavedSticker) -> some View {
        VStack(spacing: 8) {
            Button {
                previewStickerAudio(item)
            } label: {
                ZStack(alignment: .bottomTrailing) {
                    if let uiImg = UIImage(contentsOfFile: storage.webpURL(for: item).path) {
                        Image(uiImage: uiImg)
                            .resizable()
                            .scaledToFit()
                            .frame(width: 100, height: 100)
                            .clipShape(RoundedRectangle(cornerRadius: 10))
                    } else {
                        RoundedRectangle(cornerRadius: 10)
                            .fill(palette.surface2)
                            .frame(width: 100, height: 100)
                    }
                    if item.hasAudio {
                        Image(systemName: "speaker.wave.2.fill")
                            .font(.system(size: 10))
                            .foregroundColor(palette.accentFg)
                            .frame(width: 22, height: 22)
                            .background(palette.accent)
                            .clipShape(Circle())
                    }
                }
            }

            Text(item.name)
                .font(.system(size: 12.5, weight: .semibold))
                .foregroundColor(palette.fg)
                .lineLimit(1)

            HStack(spacing: 6) {
                Button {
                    Task { await sendSingle(item) }
                } label: {
                    Text("Send")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundColor(palette.accentFg)
                        .frame(maxWidth: .infinity, minHeight: 32)
                        .background(palette.accent)
                        .clipShape(RoundedRectangle(cornerRadius: 8))
                }

                Button {
                    storage.delete(item)
                } label: {
                    Image(systemName: "trash")
                        .font(.system(size: 12))
                        .foregroundColor(palette.muted)
                        .frame(width: 32, height: 32)
                        .background(palette.surface2)
                        .clipShape(RoundedRectangle(cornerRadius: 8))
                }
            }
        }
        .padding(10)
        .background(palette.surface)
        .overlay(RoundedRectangle(cornerRadius: 14).stroke(palette.border, lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: 14))
    }

    private func previewStickerAudio(_ item: SavedSticker) {
        guard let oggURL = storage.oggURL(for: item) else { return }
        audioPlayer = try? AVAudioPlayer(contentsOf: oggURL)
        audioPlayer?.play()
    }

    private func sendSingle(_ item: SavedSticker) async {
        guard waBridge.state == .connected else { onOpenWaSheet(); return }
        guard let webp = try? Data(contentsOf: storage.webpURL(for: item)) else { return }
        let ogg = storage.oggURL(for: item).flatMap { try? Data(contentsOf: $0) }
        do {
            _ = try await waBridge.sendAudioSticker(
                target: "self",
                webpData: webp,
                oggData: ogg,
                audioSeconds: item.durationSeconds,
                isAnimated: item.isAnimated
            )
            onSentPopup("Sticker sent to (YOU)")
        } catch {
            statusMsg = "Send error: \(error.localizedDescription)"
        }
    }

    private func sendAllToYou() async {
        guard waBridge.state == .connected else { onOpenWaSheet(); return }
        bulkSending = true
        defer { bulkSending = false }
        var sent = 0
        for item in storage.items {
            guard let webp = try? Data(contentsOf: storage.webpURL(for: item)) else { continue }
            let ogg = storage.oggURL(for: item).flatMap { try? Data(contentsOf: $0) }
            do {
                _ = try await waBridge.sendAudioSticker(
                    target: "self",
                    webpData: webp,
                    oggData: ogg,
                    audioSeconds: item.durationSeconds,
                    isAnimated: item.isAnimated
                )
                sent += 1
            } catch {
                statusMsg = "Stopped after \(sent): \(error.localizedDescription)"
                break
            }
        }
        if sent > 0 {
            onSentPopup(sent > 1 ? "\(sent) stickers sent to (YOU)" : "Sticker sent to (YOU)")
        }
    }
}
