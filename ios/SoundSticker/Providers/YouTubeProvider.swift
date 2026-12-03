import Foundation

public struct ParsedYouTubeURL: Equatable {
    public let videoId: String
    public let startSeconds: Double
    public let canonicalURL: String
}

public struct YouTubeSearchItem: Identifiable, Hashable {
    public let id: String
    public let title: String
    public let channel: String
    public let durationText: String
    public let thumbnailURL: String
    public let isShort: Bool
}

public enum YouTubeProviderError: LocalizedError {
    case invalidURL
    case downloadBlocked(String)

    public var errorDescription: String? {
        switch self {
        case .invalidURL: return "Invalid YouTube link or video ID."
        case .downloadBlocked(let msg): return msg
        }
    }
}

public enum YouTubeProvider {
    private static let videoIDRegex = try! NSRegularExpression(pattern: "^[A-Za-z0-9_-]{11}$")

    public static func parseYouTubeURL(_ raw: String?) -> ParsedYouTubeURL? {
        guard let raw = raw?.trimmingCharacters(in: .whitespacesAndNewlines),
              !raw.isEmpty, raw.count <= 2048 else {
            return nil
        }

        if isValidVideoID(raw) {
            return ParsedYouTubeURL(videoId: raw, startSeconds: 0, canonicalURL: "https://www.youtube.com/watch?v=\(raw)")
        }

        guard let url = URL(string: raw),
              let host = url.host?.lowercased(),
              ["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be"].contains(host) else {
            return nil
        }

        var id: String?
        let pathParts = url.pathComponents.filter { $0 != "/" }
        if host == "youtu.be", let first = pathParts.first, isValidVideoID(first) {
            id = first
        } else if pathParts.count >= 2 && ["shorts", "embed", "live"].contains(pathParts[0]), isValidVideoID(pathParts[1]) {
            id = pathParts[1]
        } else if let comps = URLComponents(url: url, resolvingAgainstBaseURL: false),
                  let v = comps.queryItems?.first(where: { $0.name == "v" })?.value,
                  isValidVideoID(v) {
            id = v
        }

        guard let videoId = id else { return nil }
        let start = parseTimeQuery(url: url)
        return ParsedYouTubeURL(
            videoId: videoId,
            startSeconds: start,
            canonicalURL: "https://www.youtube.com/watch?v=\(videoId)"
        )
    }

    private static func isValidVideoID(_ s: String) -> Bool {
        let range = NSRange(location: 0, length: s.utf16.count)
        return videoIDRegex.firstMatch(in: s, range: range) != nil
    }

    private static func parseTimeQuery(url: URL) -> Double {
        guard let comps = URLComponents(url: url, resolvingAgainstBaseURL: false),
              let t = comps.queryItems?.first(where: { $0.name == "t" || $0.name == "start" })?.value else {
            return 0
        }
        if let sec = Double(t) { return max(0, sec) }
        var total = 0.0
        var num = ""
        for ch in t.lowercased() {
            if ch.isNumber {
                num.append(ch)
            } else if let val = Double(num) {
                switch ch {
                case "h": total += val * 3600
                case "m": total += val * 60
                case "s": total += val
                default: break
                }
                num = ""
            }
        }
        if let tail = Double(num) { total += tail }
        return total
    }

    public static func search(query: String) async throws -> [YouTubeSearchItem] {
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !q.isEmpty,
              let encoded = q.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed),
              let url = URL(string: "https://www.youtube.com/results?search_query=\(encoded)&hl=en") else {
            return []
        }
        var req = URLRequest(url: url)
        req.setValue("Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/126.0 Mobile Safari/537.36", forHTTPHeaderField: "User-Agent")
        let delegate = AllowlistedSessionDelegate(validator: SecurityValidators.isAllowedYouTubeStreamURL)
        let session = URLSession(configuration: .ephemeral, delegate: delegate, delegateQueue: nil)
        defer { session.finishTasksAndInvalidate() }

        let (data, _) = try await session.data(for: req)
        let html = String(data: data, encoding: .utf8) ?? ""
        return parseSearchHTML(html)
    }

    public static func parseSearchHTML(_ html: String) -> [YouTubeSearchItem] {
        guard let marker = html.range(of: "var ytInitialData = ") else { return [] }
        let slice = html[marker.upperBound...]
        guard let jsonData = extractJSONObject(from: slice),
              let obj = try? JSONSerialization.jsonObject(with: jsonData) else {
            return []
        }

        var found = [YouTubeSearchItem]()
        var seen = Set<String>()
        func walk(_ node: Any) {
            if found.count >= 24 { return }
            if let dict = node as? [String: Any] {
                if let vr = dict["videoRenderer"] as? [String: Any],
                   let vid = vr["videoId"] as? String,
                   isValidVideoID(vid),
                   !seen.contains(vid) {
                    let titleRuns = (vr["title"] as? [String: Any])?["runs"] as? [[String: Any]]
                    let title = (titleRuns?.first?["text"] as? String) ?? "YouTube Video"
                    let ownerRuns = (vr["ownerText"] as? [String: Any])?["runs"] as? [[String: Any]]
                    let channel = (ownerRuns?.first?["text"] as? String) ?? ""
                    let dur = ((vr["lengthText"] as? [String: Any])?["simpleText"] as? String) ?? ""
                    seen.insert(vid)
                    found.append(YouTubeSearchItem(
                        id: vid,
                        title: title,
                        channel: channel,
                        durationText: dur,
                        thumbnailURL: "https://i.ytimg.com/vi/\(vid)/mqdefault.jpg",
                        isShort: false
                    ))
                }
                for val in dict.values { walk(val) }
            } else if let arr = node as? [Any] {
                for item in arr { walk(item) }
            }
        }
        walk(obj)
        return found
    }

    private static func extractJSONObject(from str: Substring) -> Data? {
        var depth = 0
        var inString = false
        var escaped = false
        var started = false
        var endIndex = str.startIndex

        for idx in str.indices {
            let c = str[idx]
            if !started {
                if c == "{" {
                    started = true
                    depth = 1
                } else if !c.isWhitespace {
                    return nil
                }
                continue
            }
            if escaped { escaped = false; continue }
            if c == "\\" && inString { escaped = true; continue }
            if c == "\"" { inString.toggle(); continue }
            if !inString {
                if c == "{" { depth += 1 }
                else if c == "}" {
                    depth -= 1
                    if depth == 0 {
                        endIndex = str.index(after: idx)
                        break
                    }
                }
            }
        }
        guard started && depth == 0 else { return nil }
        return String(str[str.startIndex..<endIndex]).data(using: .utf8)
    }

    public static func downloadMP4(videoId: String, destinationDir: URL) async throws -> (fileURL: URL, title: String) {
        guard isValidVideoID(videoId),
              let playerURL = URL(string: "https://www.youtube.com/youtubei/v1/player?prettyPrint=false") else {
            throw YouTubeProviderError.invalidURL
        }

        let payload: [String: Any] = [
            "videoId": videoId,
            "context": [
                "client": [
                    "clientName": "ANDROID",
                    "clientVersion": "19.29.37",
                    "androidSdkVersion": 34,
                    "hl": "en",
                    "gl": "US"
                ]
            ]
        ]
        var req = URLRequest(url: playerURL)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue("com.google.android.youtube/19.29.37 (Linux; U; Android 14)", forHTTPHeaderField: "User-Agent")
        req.httpBody = try JSONSerialization.data(withJSONObject: payload)

        let delegate = AllowlistedSessionDelegate(validator: SecurityValidators.isAllowedYouTubeStreamURL)
        let session = URLSession(configuration: .ephemeral, delegate: delegate, delegateQueue: nil)
        defer { session.finishTasksAndInvalidate() }

        let (playerData, _) = try await session.data(for: req)
        guard let root = try JSONSerialization.jsonObject(with: playerData) as? [String: Any],
              let streaming = root["streamingData"] as? [String: Any],
              let formats = streaming["formats"] as? [[String: Any]] else {
            throw YouTubeProviderError.downloadBlocked("Could not resolve playable YouTube stream.")
        }

        let details = root["videoDetails"] as? [String: Any]
        let title = (details?["title"] as? String) ?? "YouTube Clip"

        let chosen = formats.first(where: { ($0["itag"] as? Int) == 18 && ($0["url"] as? String) != nil })
            ?? formats.first(where: { ($0["mimeType"] as? String)?.contains("video/mp4") == true && ($0["url"] as? String) != nil })

        guard let streamStr = chosen?["url"] as? String,
              SecurityValidators.isAllowedYouTubeStreamURL(streamStr),
              let streamURL = URL(string: streamStr) else {
            throw YouTubeProviderError.downloadBlocked("No safe MP4 stream available for this clip.")
        }

        var dlReq = URLRequest(url: streamURL)
        dlReq.setValue("https://www.youtube.com/", forHTTPHeaderField: "Referer")
        let (tmpURL, response) = try await session.download(for: dlReq)
        if let len = response.expectedContentLength as Int64?, len > Int64(SecurityValidators.maxMediaDownloadBytes) {
            try? FileManager.default.removeItem(at: tmpURL)
            throw YouTubeProviderError.downloadBlocked("Video exceeds 80 MB safety cap.")
        }

        let outURL = destinationDir.appendingPathComponent("yt_\(videoId).mp4")
        try? FileManager.default.removeItem(at: outURL)
        try FileManager.default.moveItem(at: tmpURL, to: outURL)
        return (outURL, title)
    }
}
