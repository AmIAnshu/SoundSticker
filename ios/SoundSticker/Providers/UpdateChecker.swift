import Foundation

public struct IOSUpdateInfo: Identifiable, Equatable {
    public var id: String { tagName }
    public let currentVersion: String
    public let latestVersion: String
    public let tagName: String
    public let hasUpdate: Bool
    public let releaseURL: String
    public let ipaDownloadURL: String
    public let flashNotes: [String]
}

public enum UpdateChecker {
    private static let releasesAPI = "https://api.github.com/repos/AmIAnshu/SoundSticker/releases?per_page=15"
    private static let seenVersionKey = "ss_last_seen_ios_version"

    public static let whatsNewBullets: [String: [String]] = [
        "0.1.0": [
            "Native SwiftUI studio prototype for iPhone",
            "30 fps Animated WebP + Ogg Opus encoder",
            "YouTube, Instagram Reels, Photos & Meme Sounds",
            "Real WhatsApp Audio Sticker sending via 8-digit pairing",
            "Default Fill 1:1 crop & Recent History",
        ]
    ]

    public static func currentAppVersion() -> String {
        (Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String) ?? "0.1.0"
    }

    public static func pendingWhatsNewBullets(defaults: UserDefaults = .standard) -> [String]? {
        let cur = currentAppVersion()
        let last = defaults.string(forKey: seenVersionKey) ?? ""
        if last == cur { return nil }
        return whatsNewBullets[cur] ?? ["Fixes and performance improvements"]
    }

    public static func markWhatsNewSeen(defaults: UserDefaults = .standard) {
        defaults.set(currentAppVersion(), forKey: seenVersionKey)
    }

    public static func checkForUpdates() async throws -> IOSUpdateInfo? {
        guard let url = URL(string: releasesAPI), SecurityValidators.isAllowedGitHubReleaseURL(releasesAPI) else {
            return nil
        }
        var req = URLRequest(url: url)
        req.setValue("application/vnd.github+json", forHTTPHeaderField: "Accept")
        req.setValue("SoundSticker-iOS/\(currentAppVersion())", forHTTPHeaderField: "User-Agent")

        let delegate = AllowlistedSessionDelegate(validator: SecurityValidators.isAllowedGitHubReleaseURL)
        let session = URLSession(configuration: .ephemeral, delegate: delegate, delegateQueue: nil)
        defer { session.finishTasksAndInvalidate() }

        let (data, _) = try await session.data(for: req)
        return parseLatestIOSRelease(json: data, currentVersion: currentAppVersion())
    }

    public static func parseLatestIOSRelease(json: Data, currentVersion: String) -> IOSUpdateInfo? {
        guard let arr = try? JSONSerialization.jsonObject(with: json) as? [[String: Any]] else {
            return nil
        }
        var best: IOSUpdateInfo?
        for rel in arr {
            if (rel["draft"] as? Bool) == true { continue }
            let tag = ((rel["tag_name"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            guard tag.hasPrefix("ios-v") else { continue }
            let rawVer = String(tag.dropFirst(5)).split(separator: "-").first.map(String.init) ?? ""
            guard !rawVer.isEmpty else { continue }

            let assets = (rel["assets"] as? [[String: Any]]) ?? []
            let ipa = assets.first { a in
                let name = ((a["name"] as? String) ?? "").lowercased()
                let dl = (a["browser_download_url"] as? String) ?? ""
                return name.hasSuffix(".ipa") && SecurityValidators.isAllowedGitHubReleaseURL(dl)
            }
            guard let dlUrl = ipa?["browser_download_url"] as? String else { continue }

            let body = (rel["body"] as? String) ?? ""
            let bullets = parseFlashBullets(from: body, version: rawVer)
            let info = IOSUpdateInfo(
                currentVersion: currentVersion,
                latestVersion: rawVer,
                tagName: tag,
                hasUpdate: compareSemver(rawVer, currentVersion) > 0,
                releaseURL: (rel["html_url"] as? String) ?? "",
                ipaDownloadURL: dlUrl,
                flashNotes: bullets
            )
            if best == nil || compareSemver(info.latestVersion, best!.latestVersion) > 0 {
                best = info
            }
        }
        return best
    }

    public static func parseFlashBullets(from body: String, version: String) -> [String] {
        let lines = body.components(separatedBy: .newlines)
            .map { $0.trimmingCharacters(in: .whitespaces) }
            .filter { $0.hasPrefix("- ") || $0.hasPrefix("* ") }
            .map { String($0.dropFirst(2)).replacingOccurrences(of: "**", with: "").replacingOccurrences(of: "`", with: "") }
            .filter { !$0.isEmpty && !$0.lowercased().contains("sha-256") }
        if !lines.isEmpty {
            return Array(lines.prefix(7))
        }
        return whatsNewBullets[version] ?? ["Updates and fixes"]
    }

    public static func compareSemver(_ a: String, _ b: String) -> Int {
        let pa = a.split(separator: ".").map { Int($0) ?? 0 }
        let pb = b.split(separator: ".").map { Int($0) ?? 0 }
        for i in 0..<3 {
            let va = i < pa.count ? pa[i] : 0
            let vb = i < pb.count ? pb[i] : 0
            if va != vb { return va < vb ? -1 : 1 }
        }
        return 0
    }
}
