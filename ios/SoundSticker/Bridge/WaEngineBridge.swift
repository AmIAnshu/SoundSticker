import Foundation
import UIKit
@preconcurrency import WaCore

public enum WaLinkState: String {
    case unlinked
    case pairing
    case connecting
    case connected
}

@MainActor
public final class WaEngineBridge: NSObject, ObservableObject {
    @Published public private(set) var state: WaLinkState = .unlinked
    @Published public private(set) var phone: String = ""
    @Published public private(set) var pairingCode: String = ""
    @Published public private(set) var statusDetail: String = ""

    private var engine: WacoreEngine?
    private var bgTaskId: UIBackgroundTaskIdentifier = .invalid
    private let dbPath: String

    public override init() {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? FileManager.default.temporaryDirectory
        let waDir = base.appendingPathComponent("WhatsAppSession", isDirectory: true)
        try? FileManager.default.createDirectory(
            at: waDir,
            withIntermediateDirectories: true,
            attributes: [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication]
        )
        dbPath = waDir.appendingPathComponent("soundsticker_wa.db").path
        super.init()
        setupEngine()
    }

    private func setupEngine() {
        let cb = CallbackAdapter(bridge: self)
        var nsErr: NSError?
        guard let eng = WacoreNewEngine(dbPath, cb, &nsErr) else {
            self.statusDetail = "WA init failed: \(nsErr?.localizedDescription ?? "Unknown error")"
            return
        }
        self.engine = eng
        if eng.isLinked() {
            self.phone = eng.getPhone()
            self.state = .connecting
            DispatchQueue.global(qos: .userInitiated).async {
                try? eng.startIfLinked()
            }
        }
    }

    public func beginPairingKeepAlive() {
        endPairingKeepAlive()
        bgTaskId = UIApplication.shared.beginBackgroundTask(withName: "SoundStickerWaPair") { [weak self] in
            Task { @MainActor in self?.endPairingKeepAlive() }
        }
    }

    public func endPairingKeepAlive() {
        if bgTaskId != .invalid {
            UIApplication.shared.endBackgroundTask(bgTaskId)
            bgTaskId = .invalid
        }
    }

    public func requestPairCode(fullDigits: String) async throws -> String {
        guard let eng = engine else {
            throw NSError(domain: "WaEngine", code: -1, userInfo: [NSLocalizedDescriptionKey: "Engine not initialized"])
        }
        beginPairingKeepAlive()
        return try await withCheckedThrowingContinuation { cont in
            DispatchQueue.global(qos: .userInitiated).async {
                var nsErr: NSError?
                let code = eng.requestPairCode(fullDigits, error: &nsErr)
                if let nsErr {
                    cont.resume(throwing: nsErr)
                } else {
                    cont.resume(returning: code)
                }
            }
        }
    }

    public func sendAudioSticker(
        target: String = "self",
        webpData: Data,
        oggData: Data?,
        audioSeconds: Int,
        isAnimated: Bool
    ) async throws -> String {
        guard SecurityValidators.isValidWhatsAppTarget(target) else {
            throw NSError(domain: "WaEngine", code: 400, userInfo: [NSLocalizedDescriptionKey: "Invalid WhatsApp recipient"])
        }
        guard let eng = engine else {
            throw NSError(domain: "WaEngine", code: -1, userInfo: [NSLocalizedDescriptionKey: "WhatsApp not linked"])
        }
        return try await withCheckedThrowingContinuation { cont in
            DispatchQueue.global(qos: .userInitiated).async {
                var nsErr: NSError?
                let msgId = eng.sendAudioSticker(
                    target,
                    webpBytes: webpData,
                    oggBytes: oggData ?? Data(),
                    audioSeconds: audioSeconds,
                    isAnimated: isAnimated,
                    error: &nsErr
                )
                if let nsErr {
                    cont.resume(throwing: nsErr)
                } else {
                    cont.resume(returning: msgId)
                }
            }
        }
    }

    public func logout() {
        let eng = engine
        DispatchQueue.global(qos: .userInitiated).async {
            try? eng?.logoutAndWipe()
            DispatchQueue.main.async {
                self.pairingCode = ""
                self.phone = ""
                self.state = .unlinked
                self.setupEngine()
            }
        }
    }

    public func openWhatsApp() {
        guard let url = URL(string: "whatsapp://") else { return }
        if UIApplication.shared.canOpenURL(url) {
            UIApplication.shared.open(url)
        }
    }

    /// Silent iOS sticker pack pasteboard fallback when user wants official WA sticker tray import.
    public func exportSilentStickerPackToWhatsApp(webpData: Data, packName: String = "SoundSticker Pack") {
        let payload: [String: Any] = [
            "ios_app_store_link": "",
            "android_play_store_link": "",
            "sticker_packs": [
                [
                    "identifier": "com.soundsticker.ios.pack1",
                    "name": packName,
                    "publisher": "SoundSticker",
                    "tray_image": webpData.base64EncodedString(),
                    "stickers": [
                        ["image_data": webpData.base64EncodedString(), "emojis": ["🔊", "✨"]]
                    ]
                ]
            ]
        ]
        guard let jsonData = try? JSONSerialization.data(withJSONObject: payload),
              let url = URL(string: "whatsapp://stickerPack") else { return }
        UIPasteboard.general.setItems([["net.whatsapp.third-party.sticker-pack": jsonData]], options: [
            .localOnly: true,
            .expirationDate: Date(timeIntervalSinceNow: 60)
        ])
        if UIApplication.shared.canOpenURL(url) {
            UIApplication.shared.open(url)
        }
    }

    fileprivate func handleState(raw: String, detail: String) {
        self.state = WaLinkState(rawValue: raw) ?? .unlinked
        self.statusDetail = detail
        if self.state == .connected {
            self.phone = detail
            self.endPairingKeepAlive()
        }
    }

    fileprivate func handleCode(_ code: String) {
        self.pairingCode = code
    }

    fileprivate func handleError(_ message: String) {
        self.statusDetail = message
    }
}

private final class CallbackAdapter: NSObject, WacoreStatusCallbackProtocol {
    weak var bridge: WaEngineBridge?

    init(bridge: WaEngineBridge) {
        self.bridge = bridge
    }

    func onStateChanged(_ state: String?, detail: String?) {
        let s = state ?? "unlinked"
        let d = detail ?? ""
        Task { @MainActor [weak bridge] in
            bridge?.handleState(raw: s, detail: d)
        }
    }

    func onPairingCode(_ code: String?) {
        guard let code else { return }
        Task { @MainActor [weak bridge] in
            bridge?.handleCode(code)
        }
    }

    func onError(_ message: String?) {
        guard let message else { return }
        Task { @MainActor [weak bridge] in
            bridge?.handleError(message)
        }
    }
}
