import AVKit
import SwiftUI

struct EditorView: View {
    @EnvironmentObject private var waBridge: WaEngineBridge
    @EnvironmentObject private var storage: StickerStorage
    @Environment(\.dismiss) private var dismiss

    let item: EditorSessionItem
    let palette: AppPalette
    let onOpenWaSheet: () -> Void
    let onSentPopup: (String) -> Void
    let onSavedHistory: () -> Void

    @State private var activeTool: Int = 0 // 0 Trim, 1 Crop, 2 Sound
    @State private var cropMode: CropMode = .fill // Default = Fill 1:1
    @State private var startSec: Double = 0
    @State private var endSec: Double = 5
    @State private var totalDur: Double = 5
    @State private var player: AVPlayer?
    @State private var memeQuery: String = ""
    @State private var memeResults: [MemeSoundItem] = []
    @State private var customSoundURL: URL?
    @State private var customSoundName: String = ""
    @State private var creating: Bool = false
    @State private var progress: Double = 0
    @State private var progressMsg: String = ""
    @State private var rendered: RenderedSticker?
    @State private var showResultSheet: Bool = false
    @State private var sendingWa: Bool = false

    private var isVideo: Bool {
        if case .video = item.media { return true }
        return false
    }

    var body: some View {
        VStack(spacing: 0) {
            // Top bar
            HStack {
                Button {
                    player?.pause()
                    dismiss()
                } label: {
                    Image(systemName: "chevron.left")
                        .font(.system(size: 16, weight: .semibold))
                        .foregroundColor(palette.fg)
                        .frame(width: 34, height: 34)
                        .background(palette.surface2)
                        .clipShape(Circle())
                }
                Text(item.title)
                    .font(.system(size: 14.5, weight: .semibold))
                    .foregroundColor(palette.fg)
                    .lineLimit(1)
                Spacer()
            }
            .padding(.horizontal, 14)
            .frame(height: 50)
            .background(palette.surface)

            // Pinned preview stage
            ZStack {
                Color.black
                switch item.media {
                case .video:
                    if let player {
                        VideoPlayer(player: player)
                    }
                case .image(let url):
                    if let uiImg = UIImage(contentsOfFile: url.path) {
                        Image(uiImage: uiImg)
                            .resizable()
                            .aspectRatio(contentMode: cropMode == .fill ? .fill : .fit)
                            .frame(width: 220, height: 220)
                            .clipped()
                    }
                }
            }
            .frame(height: 230)

            // Middle controls
            VStack(spacing: 12) {
                Picker("Tool", selection: $activeTool) {
                    Text("Trim").tag(0)
                    Text("Crop").tag(1)
                    Text("Sound").tag(2)
                }
                .pickerStyle(.segmented)

                if activeTool == 0 {
                    if isVideo {
                        VStack(alignment: .leading, spacing: 8) {
                            HStack {
                                Text("Start: \(String(format: "%.1fs", startSec))")
                                Spacer()
                                Text("Length: \(String(format: "%.1fs", max(0.5, endSec - startSec)))")
                                    .foregroundColor(palette.accent)
                            }
                            .font(.system(size: 12.5, weight: .medium).monospacedDigit())
                            .foregroundColor(palette.muted)

                            Slider(value: $startSec, in: 0...max(0.5, totalDur - 0.5))
                                .onChange(of: startSec) { newVal in
                                    if endSec - newVal < 0.5 { endSec = min(totalDur, newVal + 0.5) }
                                    if endSec - newVal > 10.0 { endSec = newVal + 10.0 }
                                    player?.seek(to: CMTime(seconds: newVal, preferredTimescale: 600))
                                }

                            HStack(spacing: 8) {
                                Text("Quick:")
                                    .font(.system(size: 12))
                                    .foregroundColor(palette.muted)
                                ForEach([3.0, 5.0, 8.0, 10.0], id: \.self) { sec in
                                    Button("\(Int(sec))s") {
                                        endSec = min(totalDur, startSec + sec)
                                    }
                                    .font(.system(size: 12, weight: .medium))
                                    .foregroundColor(palette.fg)
                                    .padding(.horizontal, 10)
                                    .padding(.vertical, 5)
                                    .background(palette.surface2)
                                    .clipShape(Capsule())
                                }
                            }
                        }
                    } else {
                        Text("Photos and GIFs use your selected crop and optional meme sound.")
                            .font(.system(size: 13))
                            .foregroundColor(palette.muted)
                    }
                } else if activeTool == 1 {
                    Picker("Framing", selection: $cropMode) {
                        ForEach(CropMode.allCases, id: \.self) { mode in
                            Text(mode.label).tag(mode)
                        }
                    }
                    .pickerStyle(.segmented)
                } else {
                    VStack(alignment: .leading, spacing: 8) {
                        if !customSoundName.isEmpty {
                            HStack {
                                Text("Attached: \(customSoundName)")
                                    .font(.system(size: 12.5, weight: .medium))
                                    .foregroundColor(palette.accent)
                                Spacer()
                                Button("Remove") {
                                    customSoundURL = nil
                                    customSoundName = ""
                                }
                                .font(.system(size: 12))
                                .foregroundColor(palette.muted)
                            }
                        }
                        HStack(spacing: 8) {
                            TextField("Search meme sounds…", text: $memeQuery)
                                .padding(.horizontal, 10)
                                .frame(height: 36)
                                .background(palette.surface2)
                                .clipShape(RoundedRectangle(cornerRadius: 8))
                            Button("Search") {
                                Task {
                                    memeResults = (try? await MyInstantsProvider.search(query: memeQuery)) ?? []
                                }
                            }
                            .font(.system(size: 12.5, weight: .semibold))
                            .foregroundColor(palette.accentFg)
                            .padding(.horizontal, 12)
                            .frame(height: 36)
                            .background(palette.accent)
                            .clipShape(RoundedRectangle(cornerRadius: 8))
                        }
                        ScrollView {
                            VStack(spacing: 6) {
                                ForEach(memeResults) { m in
                                    Button {
                                        Task {
                                            let dir = FileManager.default.temporaryDirectory
                                            if let dl = try? await MyInstantsProvider.downloadSound(urlStr: m.mp3URL, destinationDir: dir) {
                                                customSoundURL = dl
                                                customSoundName = m.title
                                            }
                                        }
                                    } label: {
                                        HStack {
                                            Text(m.title)
                                                .font(.system(size: 13))
                                                .foregroundColor(palette.fg)
                                            Spacer()
                                            Text("Attach")
                                                .font(.system(size: 12, weight: .semibold))
                                                .foregroundColor(palette.accent)
                                        }
                                        .padding(9)
                                        .background(palette.surface2)
                                        .clipShape(RoundedRectangle(cornerRadius: 8))
                                    }
                                }
                            }
                        }
                        .frame(maxHeight: 150)
                    }
                }
                Spacer(minLength: 0)
            }
            .padding(14)

            // Sticky footer CTA
            VStack(spacing: 8) {
                if creating || !progressMsg.isEmpty {
                    ProgressView(value: progress)
                        .tint(palette.accent)
                    Text(progressMsg)
                        .font(.system(size: 12))
                        .foregroundColor(palette.muted)
                }

                Button {
                    Task { await buildSticker() }
                } label: {
                    Text(creating ? "Creating…" : "Create Sticker")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundColor(palette.accentFg)
                        .frame(maxWidth: .infinity, minHeight: 46)
                        .background(palette.accent)
                        .clipShape(RoundedRectangle(cornerRadius: 12))
                }
                .disabled(creating)
            }
            .padding(14)
            .background(palette.surface)
        }
        .background(palette.bg.ignoresSafeArea())
        .task {
            if case .video(let u) = item.media {
                let p = AVPlayer(url: u)
                player = p
                if let dur = try? await AVURLAsset(url: u).load(.duration).seconds, dur.isFinite, dur > 0 {
                    totalDur = dur
                    endSec = min(dur, 5.0)
                }
            } else {
                activeTool = 1
            }
            memeResults = (try? await MyInstantsProvider.search(query: "")) ?? []
        }
        .sheet(isPresented: $showResultSheet) {
            resultSheet
        }
    }

    private var resultSheet: some View {
        NavigationView {
            VStack(spacing: 12) {
                if let rendered {
                    Text("Sticker Ready")
                        .font(.system(size: 17, weight: .semibold))
                        .foregroundColor(palette.fg)
                    Text("\(rendered.durationSeconds)s · \(rendered.webpData.count / 1024) KB\(rendered.oggData != nil ? " · Audio ON" : "")")
                        .font(.system(size: 13).monospacedDigit())
                        .foregroundColor(palette.muted)

                    Button {
                        Task { await sendToSelfChat(rendered) }
                    } label: {
                        Text(sendingWa ? "Sending…" : "Send Audio Sticker to You (Self Chat)")
                            .font(.system(size: 14.5, weight: .semibold))
                            .foregroundColor(palette.accentFg)
                            .frame(maxWidth: .infinity, minHeight: 46)
                            .background(palette.accent)
                            .clipShape(RoundedRectangle(cornerRadius: 12))
                    }
                    .disabled(sendingWa)

                    Button {
                        shareWebpFile(rendered.webpData)
                    } label: {
                        Text("Share & Forward Sticker")
                            .font(.system(size: 14, weight: .semibold))
                            .foregroundColor(palette.fg)
                            .frame(maxWidth: .infinity, minHeight: 44)
                            .background(palette.surface2)
                            .overlay(RoundedRectangle(cornerRadius: 12).stroke(palette.accent.opacity(0.45), lineWidth: 1))
                            .clipShape(RoundedRectangle(cornerRadius: 12))
                    }

                    Button {
                        waBridge.exportSilentStickerPackToWhatsApp(webpData: rendered.webpData)
                    } label: {
                        Text("Add silent pack to WhatsApp tray ›")
                            .font(.system(size: 12.5))
                            .foregroundColor(palette.muted)
                    }
                    .padding(.top, 4)
                }
                Spacer()
            }
            .padding(20)
            .background(palette.bg)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Done") { showResultSheet = false }
                }
            }
        }
    }

    private func buildSticker() async {
        creating = true
        progress = 0.1
        progressMsg = "Starting…"
        do {
            let result: RenderedSticker
            switch item.media {
            case .video(let u):
                result = try await MediaEncoder.encodeVideoSticker(
                    videoURL: u,
                    startSeconds: startSec,
                    endSeconds: endSec,
                    cropMode: cropMode,
                    overrideAudioURL: customSoundURL
                ) { frac, txt in
                    DispatchQueue.main.async {
                        progress = frac
                        progressMsg = txt
                    }
                }
            case .image(let u):
                result = try await MediaEncoder.encodeStillOrGifSticker(
                    imageURL: u,
                    cropMode: cropMode,
                    overrideAudioURL: customSoundURL
                ) { frac, txt in
                    DispatchQueue.main.async {
                        progress = frac
                        progressMsg = txt
                    }
                }
            }
            try storage.save(name: item.title, rendered: result)
            onSavedHistory()
            rendered = result
            progressMsg = ""
            showResultSheet = true
        } catch {
            progressMsg = "Error: \(error.localizedDescription)"
        }
        creating = false
    }

    private func sendToSelfChat(_ res: RenderedSticker) async {
        guard waBridge.state == .connected else {
            showResultSheet = false
            onOpenWaSheet()
            return
        }
        sendingWa = true
        defer { sendingWa = false }
        do {
            _ = try await waBridge.sendAudioSticker(
                target: "self",
                webpData: res.webpData,
                oggData: res.oggData,
                audioSeconds: res.durationSeconds,
                isAnimated: res.isAnimated
            )
            showResultSheet = false
            dismiss()
            onSentPopup("Sticker sent to (YOU)")
        } catch {
            progressMsg = "Send failed: \(error.localizedDescription)"
        }
    }

    private func shareWebpFile(_ data: Data) {
        let tmp = FileManager.default.temporaryDirectory.appendingPathComponent("soundsticker.webp")
        try? data.write(to: tmp, options: .atomic)
        let av = UIActivityViewController(activityItems: [tmp], applicationActivities: nil)
        if let scene = UIApplication.shared.connectedScenes.first as? UIWindowScene,
           let root = scene.windows.first?.rootViewController {
            root.presentedViewController?.present(av, animated: true) ?? root.present(av, animated: true)
        }
    }
}
