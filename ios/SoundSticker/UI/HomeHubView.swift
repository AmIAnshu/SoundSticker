import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

private enum HomeSubView {
    case main
    case search
    case sounds
    case history
}

struct MovieFileTransferable: Transferable {
    let url: URL
    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(contentType: .movie) { movie in
            SentTransferredFile(movie.url)
        } importing: { received in
            let dst = FileManager.default.temporaryDirectory
                .appendingPathComponent("pick_\(UUID().uuidString.prefix(8)).mov")
            try? FileManager.default.removeItem(at: dst)
            try FileManager.default.copyItem(at: received.file, to: dst)
            return Self(url: dst)
        }
    }
}

struct HomeHubView: View {
    @EnvironmentObject private var waBridge: WaEngineBridge
    @EnvironmentObject private var history: RecentHistoryStore

    let palette: AppPalette
    let themeMode: AppThemeMode
    let onToggleTheme: () -> Void
    let onOpenWaSheet: () -> Void
    let onOpenEditor: (EditorSessionItem) -> Void
    let onUpdateFound: (IOSUpdateInfo) -> Void

    @State private var queryText: String = ""
    @State private var subView: HomeSubView = .main
    @State private var statusText: String = ""
    @State private var isLoading: Bool = false
    @State private var ytResults: [YouTubeSearchItem] = []
    @State private var memeQuery: String = ""
    @State private var memeResults: [MemeSoundItem] = []
    @State private var selectedPhotoItem: PhotosPickerItem?
    @State private var showFileImporter: Bool = false
    @State private var checkingUpdate: Bool = false

    private var cacheDir: URL {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("media_cache", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }

    var body: some View {
        VStack(spacing: 0) {
            appBar

            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    smartSearchBar

                    if !statusText.isEmpty {
                        HStack(spacing: 8) {
                            if isLoading { ProgressView().tint(palette.accent) }
                            Text(statusText)
                                .font(.system(size: 12.5))
                                .foregroundColor(palette.muted)
                        }
                    }

                    switch subView {
                    case .main:
                        defaultHomeSection
                    case .search:
                        ytResultsSection
                    case .sounds:
                        soundsSection
                    case .history:
                        historySection
                    }
                }
                .padding(16)
            }
        }
        .background(palette.bg.ignoresSafeArea())
        .onChange(of: selectedPhotoItem) { newItem in
            guard let newItem else { return }
            Task { await handlePickedPhotoItem(newItem) }
        }
        .fileImporter(
            isPresented: $showFileImporter,
            allowedContentTypes: [.movie, .image, .gif],
            allowsMultipleSelection: false
        ) { result in
            if case .success(let urls) = result, let src = urls.first {
                Task { await handleImportedFile(src) }
            }
        }
    }

    private var appBar: some View {
        HStack(spacing: 10) {
            Image("LogoMark")
                .resizable()
                .scaledToFill()
                .frame(width: 28, height: 28)
                .clipShape(RoundedRectangle(cornerRadius: 7))

            Text("SoundSticker")
                .font(.system(size: 17, weight: .bold))
                .foregroundColor(palette.fg)

            Spacer()

            Button(action: onToggleTheme) {
                Image(systemName: themeMode == .dark ? "sun.max" : "moon")
                    .font(.system(size: 15, weight: .medium))
                    .foregroundColor(palette.fg)
                    .frame(width: 34, height: 34)
                    .background(palette.surface2)
                    .clipShape(Circle())
            }

            Button(action: onOpenWaSheet) {
                HStack(spacing: 6) {
                    Circle()
                        .fill(waBridge.state == .connected ? palette.accent : palette.muted)
                        .frame(width: 7, height: 7)
                    Text(waBridge.state == .connected ? "Linked" : "Link WA")
                        .font(.system(size: 12.5, weight: .semibold))
                        .foregroundColor(palette.fg)
                }
                .padding(.horizontal, 10)
                .frame(height: 32)
                .background(palette.surface2)
                .overlay(Capsule().stroke(palette.border, lineWidth: 1))
                .clipShape(Capsule())
            }
        }
        .padding(.horizontal, 16)
        .frame(height: 52)
        .background(palette.surface)
        .overlay(Rectangle().frame(height: 1).foregroundColor(palette.border), alignment: .bottom)
    }

    private var smartSearchBar: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text("PASTE LINK OR SEARCH")
                    .font(.system(size: 11.5, weight: .semibold))
                    .foregroundColor(palette.muted)
                Spacer()
                Text("YouTube")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundColor(Color(hex: 0xFF7B72))
                    .padding(.horizontal, 8)
                    .padding(.vertical, 3)
                    .background(palette.surface2)
                    .clipShape(Capsule())
                Text("IG Reels")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundColor(Color(hex: 0xF472B6))
                    .padding(.horizontal, 8)
                    .padding(.vertical, 3)
                    .background(palette.surface2)
                    .clipShape(Capsule())
            }

            HStack(spacing: 6) {
                Image(systemName: "magnifyingglass")
                    .font(.system(size: 14))
                    .foregroundColor(palette.muted)
                TextField("Paste YT / Reel link or search…", text: $queryText)
                    .font(.system(size: 13.5))
                    .foregroundColor(palette.fg)
                    .submitLabel(.go)
                    .onSubmit { Task { await runSmartGo() } }

                Button {
                    let pasted = SecurityValidators.sanitizeClipboardText(UIPasteboard.general.string)
                    if pasted.isEmpty {
                        statusText = "Clipboard empty — copy a YT or Reel link first"
                    } else {
                        queryText = pasted
                        if YouTubeProvider.parseYouTubeURL(pasted) != nil || InstagramProvider.parseInstagramURL(pasted) != nil {
                            Task { await runSmartGo() }
                        }
                    }
                } label: {
                    Text("Paste")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundColor(palette.fg)
                        .padding(.horizontal, 9)
                        .frame(height: 30)
                        .background(palette.surface2)
                        .clipShape(RoundedRectangle(cornerRadius: 8))
                }

                Button {
                    Task { await runSmartGo() }
                } label: {
                    Text("Go")
                        .font(.system(size: 12.5, weight: .bold))
                        .foregroundColor(palette.accentFg)
                        .padding(.horizontal, 12)
                        .frame(height: 32)
                        .background(palette.accent)
                        .clipShape(RoundedRectangle(cornerRadius: 9))
                }
                .disabled(isLoading)
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 6)
            .background(palette.surface)
            .overlay(RoundedRectangle(cornerRadius: 14).stroke(palette.border, lineWidth: 1))
            .clipShape(RoundedRectangle(cornerRadius: 14))
        }
    }

    private var defaultHomeSection: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 10) {
                PhotosPicker(selection: $selectedPhotoItem, matching: .any(of: [.videos, .images])) {
                    HStack(spacing: 12) {
                        ZStack {
                            Circle()
                                .fill(palette.accent.opacity(0.14))
                                .frame(width: 42, height: 42)
                            Image(systemName: "photo.on.rectangle.angled")
                                .font(.system(size: 18))
                                .foregroundColor(palette.accent)
                        }
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Pick Video, Photo or GIF")
                                .font(.system(size: 14.5, weight: .semibold))
                                .foregroundColor(palette.fg)
                            Text("Photos Library")
                                .font(.system(size: 12))
                                .foregroundColor(palette.muted)
                        }
                        Spacer()
                    }
                }
                Button {
                    showFileImporter = true
                } label: {
                    Text("Files")
                        .font(.system(size: 12.5, weight: .medium))
                        .foregroundColor(palette.fg)
                        .padding(.horizontal, 12)
                        .frame(height: 36)
                        .background(palette.surface2)
                        .clipShape(RoundedRectangle(cornerRadius: 8))
                }
            }
            .padding(14)
            .background(palette.surface)
            .overlay(RoundedRectangle(cornerRadius: 16).stroke(palette.border, lineWidth: 1))
            .clipShape(RoundedRectangle(cornerRadius: 16))

            Text("QUICK REMIX")
                .font(.system(size: 11.5, weight: .semibold))
                .foregroundColor(palette.muted)

            HStack(spacing: 10) {
                Button {
                    subView = .sounds
                    if memeResults.isEmpty { Task { await searchMemes() } }
                } label: {
                    VStack(alignment: .leading, spacing: 8) {
                        Image(systemName: "music.note")
                            .font(.system(size: 16))
                            .foregroundColor(palette.accent)
                        Text("Meme Sounds")
                            .font(.system(size: 14, weight: .semibold))
                            .foregroundColor(palette.fg)
                        Text("MyInstants soundboard")
                            .font(.system(size: 12))
                            .foregroundColor(palette.muted)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(13)
                    .background(palette.surface)
                    .overlay(RoundedRectangle(cornerRadius: 14).stroke(palette.border, lineWidth: 1))
                    .clipShape(RoundedRectangle(cornerRadius: 14))
                }

                Button {
                    subView = .history
                } label: {
                    VStack(alignment: .leading, spacing: 8) {
                        Image(systemName: "clock.arrow.circlepath")
                            .font(.system(size: 16))
                            .foregroundColor(palette.accent)
                        Text("Recent History")
                            .font(.system(size: 14, weight: .semibold))
                            .foregroundColor(palette.fg)
                        Text("Played & clipped videos")
                            .font(.system(size: 12))
                            .foregroundColor(palette.muted)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(13)
                    .background(palette.surface)
                    .overlay(RoundedRectangle(cornerRadius: 14).stroke(palette.border, lineWidth: 1))
                    .clipShape(RoundedRectangle(cornerRadius: 14))
                }
            }

            Button(action: onOpenWaSheet) {
                HStack {
                    Text(waBridge.state == .connected ? "Linked (+\(waBridge.phone)) · Ready for Self Chat" : "Link WhatsApp once (🇮🇳 +91) to send Audio Stickers")
                        .font(.system(size: 12))
                        .foregroundColor(palette.fg)
                    Spacer()
                    Text(waBridge.state == .connected ? "Manage ›" : "Setup ›")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundColor(palette.accent)
                }
                .padding(12)
                .background(palette.accent.opacity(0.08))
                .overlay(RoundedRectangle(cornerRadius: 12).stroke(palette.accent.opacity(0.35), style: StrokeStyle(lineWidth: 1, dash: [4])))
                .clipShape(RoundedRectangle(cornerRadius: 12))
            }

            VStack(alignment: .leading, spacing: 6) {
                Text("HOW IT WORKS")
                    .font(.system(size: 11.5, weight: .semibold))
                    .foregroundColor(palette.muted)
                Text("1. Paste a YouTube or Instagram Reel link, or pick a clip.")
                Text("2. Trim up to 10s, frame with Fill 1:1 or Fit, add meme sound.")
                Text("3. Send Audio Sticker to Self Chat or share in WhatsApp.")
                HStack {
                    Text("Up to 80 MB · 10s max · Under 1 MB · iOS Prototype v\(UpdateChecker.currentAppVersion())")
                        .font(.system(size: 11.5))
                        .foregroundColor(palette.muted)
                    Spacer()
                    Button {
                        Task { await checkManualUpdate() }
                    } label: {
                        Text(checkingUpdate ? "Checking…" : "Check updates")
                            .font(.system(size: 12, weight: .medium))
                            .foregroundColor(palette.accent)
                    }
                    .disabled(checkingUpdate)
                }
                .padding(.top, 4)
            }
            .font(.system(size: 12.5))
            .foregroundColor(palette.muted)
            .padding(.top, 4)
        }
    }

    private var ytResultsSection: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text("Search Results")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundColor(palette.muted)
                Spacer()
                Button("Close") { subView = .main }
                    .font(.system(size: 12.5, weight: .medium))
                    .foregroundColor(palette.accent)
            }
            ForEach(ytResults) { item in
                Button {
                    Task { await loadYouTube(idOrURL: item.id, title: item.title, thumb: item.thumbnailURL) }
                } label: {
                    HStack(spacing: 10) {
                        AsyncImage(url: URL(string: item.thumbnailURL)) { img in
                            img.resizable().scaledToFill()
                        } placeholder: {
                            palette.surface2
                        }
                        .frame(width: 96, height: 56)
                        .clipShape(RoundedRectangle(cornerRadius: 8))

                        VStack(alignment: .leading, spacing: 3) {
                            Text(item.title)
                                .font(.system(size: 13.5, weight: .medium))
                                .foregroundColor(palette.fg)
                                .lineLimit(2)
                            Text([item.channel, item.durationText].filter { !$0.isEmpty }.joined(separator: " · "))
                                .font(.system(size: 11.5))
                                .foregroundColor(palette.muted)
                        }
                        Spacer()
                    }
                    .padding(8)
                    .background(palette.surface)
                    .overlay(RoundedRectangle(cornerRadius: 12).stroke(palette.border, lineWidth: 1))
                    .clipShape(RoundedRectangle(cornerRadius: 12))
                }
            }
        }
    }

    private var soundsSection: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text("Meme Soundboard")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundColor(palette.muted)
                Spacer()
                Button("Close") { subView = .main }
                    .font(.system(size: 12.5, weight: .medium))
                    .foregroundColor(palette.accent)
            }
            HStack(spacing: 8) {
                TextField("Search meme sounds…", text: $memeQuery)
                    .padding(.horizontal, 10)
                    .frame(height: 38)
                    .background(palette.surface)
                    .clipShape(RoundedRectangle(cornerRadius: 10))
                Button("Search") { Task { await searchMemes() } }
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundColor(palette.accentFg)
                    .padding(.horizontal, 12)
                    .frame(height: 38)
                    .background(palette.accent)
                    .clipShape(RoundedRectangle(cornerRadius: 10))
            }
            ForEach(memeResults) { m in
                HStack {
                    Text(m.title)
                        .font(.system(size: 13.5, weight: .medium))
                        .foregroundColor(palette.fg)
                    Spacer()
                    Text("Ready in editor")
                        .font(.system(size: 11.5))
                        .foregroundColor(palette.muted)
                }
                .padding(10)
                .background(palette.surface)
                .clipShape(RoundedRectangle(cornerRadius: 10))
            }
        }
    }

    private var historySection: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text("Recent History")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundColor(palette.muted)
                Spacer()
                if !history.entries.isEmpty {
                    Button("Clear") { history.clear() }
                        .font(.system(size: 12.5))
                        .foregroundColor(palette.muted)
                }
                Button("Close") { subView = .main }
                    .font(.system(size: 12.5, weight: .medium))
                    .foregroundColor(palette.accent)
            }
            if history.entries.isEmpty {
                Text("No history yet — play a video or create a sticker to see it here.")
                    .font(.system(size: 13))
                    .foregroundColor(palette.muted)
                    .padding(.vertical, 12)
            } else {
                ForEach(history.entries) { entry in
                    Button {
                        if entry.source == .youtube, let vid = entry.videoId ?? entry.sourceURL {
                            Task { await loadYouTube(idOrURL: vid, title: entry.title, thumb: entry.thumbnailURL) }
                        } else if entry.source == .reel, let u = entry.sourceURL {
                            Task { await loadInstagram(rawURL: u) }
                        } else {
                            statusText = "Local clip — pick the file from Photos or Files"
                        }
                    } label: {
                        HStack(spacing: 12) {
                            Image(systemName: entry.source == .clip ? "film" : "play.rectangle.fill")
                                .font(.system(size: 16))
                                .foregroundColor(palette.accent)
                                .frame(width: 36, height: 36)
                                .background(palette.surface2)
                                .clipShape(RoundedRectangle(cornerRadius: 8))
                            VStack(alignment: .leading, spacing: 2) {
                                Text(entry.title)
                                    .font(.system(size: 13.5, weight: .medium))
                                    .foregroundColor(palette.fg)
                                    .lineLimit(1)
                                Text(entry.stickered ? "\(entry.source.rawValue) · Sticker created" : entry.source.rawValue)
                                    .font(.system(size: 12))
                                    .foregroundColor(palette.muted)
                            }
                            Spacer()
                        }
                        .padding(10)
                        .background(palette.surface)
                        .overlay(RoundedRectangle(cornerRadius: 12).stroke(palette.border, lineWidth: 1))
                        .clipShape(RoundedRectangle(cornerRadius: 12))
                    }
                }
            }
        }
    }

    private func runSmartGo() async {
        let raw = queryText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !raw.isEmpty else {
            statusText = "Paste a link or enter a search term"
            return
        }
        if let ig = InstagramProvider.parseInstagramURL(raw) {
            await loadInstagram(rawURL: ig.canonicalURL)
            return
        }
        if let yt = YouTubeProvider.parseYouTubeURL(raw) {
            await loadYouTube(idOrURL: yt.videoId, title: "YouTube Clip", thumb: "https://i.ytimg.com/vi/\(yt.videoId)/mqdefault.jpg")
            return
        }
        isLoading = true
        statusText = "Searching YouTube…"
        do {
            ytResults = try await YouTubeProvider.search(query: raw)
            subView = .search
            statusText = ytResults.isEmpty ? "No results found" : ""
        } catch {
            statusText = "Search failed: \(error.localizedDescription)"
        }
        isLoading = false
    }

    private func loadYouTube(idOrURL: String, title: String, thumb: String?) async {
        guard let parsed = YouTubeProvider.parseYouTubeURL(idOrURL) else { return }
        isLoading = true
        statusText = "Downloading YouTube clip…"
        do {
            let res = try await YouTubeProvider.downloadMP4(videoId: parsed.videoId, destinationDir: cacheDir)
            history.record(
                id: "yt:\(parsed.videoId)",
                source: .youtube,
                title: res.title.isEmpty ? title : res.title,
                videoId: parsed.videoId,
                sourceURL: parsed.canonicalURL,
                thumbnailURL: thumb ?? "https://i.ytimg.com/vi/\(parsed.videoId)/mqdefault.jpg"
            )
            statusText = ""
            onOpenEditor(EditorSessionItem(
                title: res.title.isEmpty ? title : res.title,
                media: .video(res.fileURL),
                historyKey: "yt:\(parsed.videoId)",
                historySource: .youtube,
                videoId: parsed.videoId,
                sourceURL: parsed.canonicalURL,
                thumbnailURL: thumb
            ))
        } catch {
            statusText = error.localizedDescription
        }
        isLoading = false
    }

    private func loadInstagram(rawURL: String) async {
        isLoading = true
        statusText = "Fetching Instagram Reel…"
        do {
            let res = try await InstagramProvider.downloadReelMP4(rawURL: rawURL, destinationDir: cacheDir)
            history.record(
                id: "ig:\(rawURL)",
                source: .reel,
                title: res.title,
                sourceURL: rawURL
            )
            statusText = ""
            onOpenEditor(EditorSessionItem(
                title: res.title,
                media: .video(res.fileURL),
                historyKey: "ig:\(rawURL)",
                historySource: .reel,
                videoId: nil,
                sourceURL: rawURL,
                thumbnailURL: nil
            ))
        } catch {
            statusText = error.localizedDescription
        }
        isLoading = false
    }

    private func searchMemes() async {
        do {
            memeResults = try await MyInstantsProvider.search(query: memeQuery)
        } catch {
            statusText = "Soundboard error: \(error.localizedDescription)"
        }
    }

    private func handlePickedPhotoItem(_ item: PhotosPickerItem) async {
        isLoading = true
        statusText = "Loading media…"
        do {
            if item.supportedContentTypes.contains(where: { $0.conforms(to: .movie) }),
               let mov = try await item.loadTransferable(type: MovieFileTransferable.self) {
                let name = "Video Clip"
                history.record(id: "local:\(mov.url.lastPathComponent)", source: .clip, title: name)
                statusText = ""
                onOpenEditor(EditorSessionItem(
                    title: name,
                    media: .video(mov.url),
                    historyKey: "local:\(mov.url.lastPathComponent)",
                    historySource: .clip,
                    videoId: nil,
                    sourceURL: nil,
                    thumbnailURL: nil
                ))
            } else if let data = try await item.loadTransferable(type: Data.self) {
                let dst = cacheDir.appendingPathComponent("img_\(UUID().uuidString.prefix(8)).dat")
                try data.write(to: dst, options: .atomic)
                history.record(id: "local:\(dst.lastPathComponent)", source: .clip, title: "Photo Sticker")
                statusText = ""
                onOpenEditor(EditorSessionItem(
                    title: "Photo Sticker",
                    media: .image(dst),
                    historyKey: "local:\(dst.lastPathComponent)",
                    historySource: .clip,
                    videoId: nil,
                    sourceURL: nil,
                    thumbnailURL: nil
                ))
            }
        } catch {
            statusText = "Could not load selected media"
        }
        selectedPhotoItem = nil
        isLoading = false
    }

    private func handleImportedFile(_ src: URL) async {
        let accessed = src.startAccessingSecurityScopedResource()
        defer { if accessed { src.stopAccessingSecurityScopedResource() } }
        let ext = src.pathExtension.lowercased()
        let isVid = ["mp4", "mov", "m4v", "webm"].contains(ext)
        let dst = cacheDir.appendingPathComponent("imp_\(UUID().uuidString.prefix(8)).\(ext.isEmpty ? "dat" : ext)")
        do {
            try? FileManager.default.removeItem(at: dst)
            try FileManager.default.copyItem(at: src, to: dst)
            let title = src.deletingPathExtension().lastPathComponent
            history.record(id: "local:\(title)", source: .clip, title: title)
            onOpenEditor(EditorSessionItem(
                title: title,
                media: isVid ? .video(dst) : .image(dst),
                historyKey: "local:\(title)",
                historySource: .clip,
                videoId: nil,
                sourceURL: nil,
                thumbnailURL: nil
            ))
        } catch {
            statusText = "Import failed: \(error.localizedDescription)"
        }
    }

    private func checkManualUpdate() async {
        checkingUpdate = true
        defer { checkingUpdate = false }
        do {
            if let info = try await UpdateChecker.checkForUpdates(), info.hasUpdate {
                onUpdateFound(info)
            } else {
                statusText = "Up to date (v\(UpdateChecker.currentAppVersion()))"
            }
        } catch {
            statusText = "Update check failed"
        }
    }
}
