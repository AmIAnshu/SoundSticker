import SwiftUI

@main
struct SoundStickerApp: App {
    @StateObject private var waBridge = WaEngineBridge()
    @StateObject private var storage = StickerStorage()
    @StateObject private var history = RecentHistoryStore()

    var body: some Scene {
        WindowGroup {
            RootTabView()
                .environmentObject(waBridge)
                .environmentObject(storage)
                .environmentObject(history)
        }
    }
}
