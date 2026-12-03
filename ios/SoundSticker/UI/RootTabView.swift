import SwiftUI
import UniformTypeIdentifiers

public enum LoadedMediaKind {
    case video(URL)
    case image(URL)
}

public struct EditorSessionItem: Identifiable {
    public let id = UUID()
    public let title: String
    public let media: LoadedMediaKind
    public let historyKey: String?
    public let historySource: HistorySource
    public let videoId: String?
    public let sourceURL: String?
    public let thumbnailURL: String?
}

struct RootTabView: View {
    @EnvironmentObject private var waBridge: WaEngineBridge
    @EnvironmentObject private var storage: StickerStorage
    @EnvironmentObject private var history: RecentHistoryStore

    @AppStorage("ss_theme_mode") private var storedTheme: String = AppThemeMode.dark.rawValue
    @State private var selectedTab: Int = 0
    @State private var showWaSheet: Bool = false
    @State private var editorItem: EditorSessionItem?
    @State private var pendingUpdate: IOSUpdateInfo?
    @State private var whatsNewBullets: [String]?
    @State private var sentPopupMessage: String?

    private var themeMode: AppThemeMode {
        AppThemeMode(rawValue: storedTheme) ?? .dark
    }

    private var palette: AppPalette {
        AppPalette.forMode(themeMode)
    }

    var body: some View {
        ZStack {
            TabView(selection: $selectedTab) {
                HomeHubView(
                    palette: palette,
                    themeMode: themeMode,
                    onToggleTheme: {
                        storedTheme = (themeMode == .dark ? AppThemeMode.light : AppThemeMode.dark).rawValue
                    },
                    onOpenWaSheet: { showWaSheet = true },
                    onOpenEditor: { item in editorItem = item },
                    onUpdateFound: { info in pendingUpdate = info }
                )
                .tabItem {
                    Label("Create", systemImage: "plus.circle.fill")
                }
                .tag(0)
                .toolbarBackground(palette.surface, for: .tabBar)
                .toolbarBackground(.visible, for: .tabBar)

                MyStickersView(
                    palette: palette,
                    onOpenWaSheet: { showWaSheet = true },
                    onSentPopup: { msg in sentPopupMessage = msg }
                )
                .tabItem {
                    Label("My Stickers", systemImage: "square.grid.2x2.fill")
                }
                .tag(1)
                .toolbarBackground(palette.surface, for: .tabBar)
                .toolbarBackground(.visible, for: .tabBar)
            }
            .tint(palette.accent)
            .preferredColorScheme(themeMode == .dark ? .dark : .light)
            .fullScreenCover(item: $editorItem) { item in
                EditorView(
                    item: item,
                    palette: palette,
                    onOpenWaSheet: {
                        editorItem = nil
                        showWaSheet = true
                    },
                    onSentPopup: { msg in sentPopupMessage = msg },
                    onSavedHistory: {
                        history.record(
                            id: item.historyKey ?? "clip:\(item.title)",
                            source: item.historySource,
                            title: item.title,
                            videoId: item.videoId,
                            sourceURL: item.sourceURL,
                            thumbnailURL: item.thumbnailURL,
                            stickered: true
                        )
                    }
                )
                .environmentObject(waBridge)
                .environmentObject(storage)
            }
            .sheet(isPresented: $showWaSheet) {
                WaLinkSheet(palette: palette)
                    .environmentObject(waBridge)
            }

            if let sentMsg = sentPopupMessage {
                FlashModalCard(
                    iconSystemName: "checkmark",
                    title: "Sent",
                    subtitle: sentMsg,
                    bullets: [],
                    primaryLabel: "Done",
                    secondaryLabel: nil,
                    palette: palette,
                    onPrimary: { sentPopupMessage = nil },
                    onSecondary: nil
                )
            } else if let info = pendingUpdate {
                FlashModalCard(
                    iconSystemName: "arrow.down.circle",
                    title: "Update v\(info.latestVersion) available",
                    subtitle: "Sideload via AltStore / SideStore or download .ipa",
                    bullets: info.flashNotes,
                    primaryLabel: "Open Release",
                    secondaryLabel: "Later",
                    palette: palette,
                    onPrimary: {
                        if let u = URL(string: info.releaseURL) {
                            UIApplication.shared.open(u)
                        }
                        pendingUpdate = nil
                    },
                    onSecondary: { pendingUpdate = nil }
                )
            } else if let bullets = whatsNewBullets {
                FlashModalCard(
                    iconSystemName: "checkmark",
                    title: "What's new in v\(UpdateChecker.currentAppVersion())",
                    subtitle: nil,
                    bullets: bullets,
                    primaryLabel: "Got it",
                    secondaryLabel: nil,
                    palette: palette,
                    onPrimary: {
                        UpdateChecker.markWhatsNewSeen()
                        whatsNewBullets = nil
                    },
                    onSecondary: nil
                )
            }
        }
        .onAppear {
            if let bullets = UpdateChecker.pendingWhatsNewBullets() {
                whatsNewBullets = bullets
            }
            Task {
                if let info = try? await UpdateChecker.checkForUpdates(), info.hasUpdate {
                    pendingUpdate = info
                }
            }
        }
    }
}
