import Foundation

public struct SavedSticker: Identifiable, Codable, Hashable {
    public let id: String
    public let name: String
    public let createdAt: Date
    public let webpFile: String
    public let oggFile: String?
    public let durationSeconds: Int
    public let isAnimated: Bool

    public var hasAudio: Bool { !(oggFile?.isEmpty ?? true) }
}

public final class StickerStorage: ObservableObject {
    @Published public private(set) var items: [SavedSticker] = []
    public let directoryURL: URL
    private let indexURL: URL
    private let maxSaved = 100

    public init() {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? FileManager.default.temporaryDirectory
        directoryURL = base.appendingPathComponent("Stickers", isDirectory: true)
        indexURL = directoryURL.appendingPathComponent("index.json")
        try? FileManager.default.createDirectory(
            at: directoryURL,
            withIntermediateDirectories: true,
            attributes: [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication]
        )
        reload()
    }

    public func reload() {
        guard let data = try? Data(contentsOf: indexURL),
              let decoded = try? JSONDecoder().decode([SavedSticker].self, from: data) else {
            items = []
            return
        }
        items = decoded.filter { FileManager.default.fileExists(atPath: directoryURL.appendingPathComponent($0.webpFile).path) }
    }

    @discardableResult
    public func save(name: String, rendered: RenderedSticker) throws -> SavedSticker {
        let id = "stk_" + UUID().uuidString.replacingOccurrences(of: "-", with: "").prefix(12)
        let webpName = "\(id).webp"
        let webpURL = directoryURL.appendingPathComponent(webpName)
        try rendered.webpData.write(to: webpURL, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])

        var oggName: String?
        if let ogg = rendered.oggData, !ogg.isEmpty {
            let nameOgg = "\(id).ogg"
            let oggURL = directoryURL.appendingPathComponent(nameOgg)
            try ogg.write(to: oggURL, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
            oggName = nameOgg
        }

        let item = SavedSticker(
            id: id,
            name: String(name.trimmingCharacters(in: .whitespacesAndNewlines).prefix(80)).ifEmpty("Sound Sticker"),
            createdAt: Date(),
            webpFile: webpName,
            oggFile: oggName,
            durationSeconds: rendered.durationSeconds,
            isAnimated: rendered.isAnimated
        )
        var next = [item] + items
        while next.count > maxSaved {
            let dropped = next.removeLast()
            try? FileManager.default.removeItem(at: directoryURL.appendingPathComponent(dropped.webpFile))
            if let o = dropped.oggFile {
                try? FileManager.default.removeItem(at: directoryURL.appendingPathComponent(o))
            }
        }
        try persist(next)
        items = next
        return item
    }

    public func delete(_ item: SavedSticker) {
        try? FileManager.default.removeItem(at: directoryURL.appendingPathComponent(item.webpFile))
        if let o = item.oggFile {
            try? FileManager.default.removeItem(at: directoryURL.appendingPathComponent(o))
        }
        let next = items.filter { $0.id != item.id }
        try? persist(next)
        items = next
    }

    public func webpURL(for item: SavedSticker) -> URL {
        directoryURL.appendingPathComponent(item.webpFile)
    }

    public func oggURL(for item: SavedSticker) -> URL? {
        guard let o = item.oggFile, !o.isEmpty else { return nil }
        let u = directoryURL.appendingPathComponent(o)
        return FileManager.default.fileExists(atPath: u.path) ? u : nil
    }

    private func persist(_ list: [SavedSticker]) throws {
        let data = try JSONEncoder().encode(list)
        try data.write(to: indexURL, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }
}

public enum HistorySource: String, Codable {
    case youtube = "YouTube"
    case reel = "Reel"
    case clip = "Clip"
}

public struct RecentHistoryEntry: Identifiable, Codable, Hashable {
    public let id: String
    public let source: HistorySource
    public let title: String
    public let videoId: String?
    public let sourceURL: String?
    public let thumbnailURL: String?
    public let stickered: Bool
    public let timestamp: Date
}

public final class RecentHistoryStore: ObservableObject {
    @Published public private(set) var entries: [RecentHistoryEntry] = []
    private let key = "ss_recent_history_v1"
    private let maxItems = 20
    private let defaults: UserDefaults

    public init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
        reload()
    }

    public func reload() {
        guard let data = defaults.data(forKey: key),
              let decoded = try? JSONDecoder().decode([RecentHistoryEntry].self, from: data) else {
            entries = []
            return
        }
        entries = decoded
    }

    public func record(
        id: String,
        source: HistorySource,
        title: String,
        videoId: String? = nil,
        sourceURL: String? = nil,
        thumbnailURL: String? = nil,
        stickered: Bool = false
    ) {
        var next = entries.filter { $0.id != id }
        next.insert(
            RecentHistoryEntry(
                id: id,
                source: source,
                title: String(title.prefix(120)).ifEmpty("Sticker Clip"),
                videoId: videoId,
                sourceURL: sourceURL,
                thumbnailURL: thumbnailURL,
                stickered: stickered,
                timestamp: Date()
            ),
            at: 0
        )
        if next.count > maxItems {
            next = Array(next.prefix(maxItems))
        }
        entries = next
        if let data = try? JSONEncoder().encode(next) {
            defaults.set(data, forKey: key)
        }
    }

    public func clear() {
        entries = []
        defaults.removeObject(forKey: key)
    }
}

private extension String {
    func ifEmpty(_ fallback: String) -> String {
        trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? fallback : self
    }
}
