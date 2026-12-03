import Foundation

public struct ParsedInstagramURL: Equatable {
    public let shortcode: String
    public let canonicalURL: String
}

public enum InstagramProviderError: LocalizedError {
    case invalidURL
    case downloadFailed(String)

    public var errorDescription: String? {
        switch self {
        case .invalidURL: return "Invalid Instagram Reel or post link."
        case .downloadFailed(let msg): return msg
        }
    }
}

public enum InstagramProvider {
    private static let pathRegex = try! NSRegularExpression(
        pattern: "(?:^|/)(?:reel|reels|p|tv)/([A-Za-z0-9_-]{5,32})(?:/|$)"
    )

    public static func parseInstagramURL(_ raw: String?) -> ParsedInstagramURL? {
        guard let raw = raw?.trimmingCharacters(in: .whitespacesAndNewlines),
              !raw.isEmpty, raw.count <= 2048,
              let url = URL(string: raw),
              let host = url.host?.lowercased(),
              ["instagram.com", "www.instagram.com", "m.instagram.com", "instagr.am"].contains(host) else {
            return nil
        }

        let path = url.path
        let range = NSRange(location: 0, length: path.utf16.count)
        guard let match = pathRegex.firstMatch(in: path, range: range),
              let codeRange = Range(match.range(at: 1), in: path) else {
            return nil
        }
        let code = String(path[codeRange])
        return ParsedInstagramURL(
            shortcode: code,
            canonicalURL: "https://www.instagram.com/reel/\(code)/"
        )
    }

    public static func downloadReelMP4(rawURL: String, destinationDir: URL) async throws -> (fileURL: URL, title: String) {
        guard let parsed = parseInstagramURL(rawURL) else {
            throw InstagramProviderError.invalidURL
        }

        let delegate = AllowlistedSessionDelegate(validator: SecurityValidators.isAllowedInstagramURL)
        let session = URLSession(configuration: .ephemeral, delegate: delegate, delegateQueue: nil)
        defer { session.finishTasksAndInvalidate() }

        guard let embedURL = URL(string: "https://www.instagram.com/reel/\(parsed.shortcode)/embed/captioned/") else {
            throw InstagramProviderError.invalidURL
        }
        var req = URLRequest(url: embedURL)
        req.setValue("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1", forHTTPHeaderField: "User-Agent")

        let (data, _) = try await session.data(for: req)
        let html = String(data: data, encoding: .utf8) ?? ""
        guard let videoStr = extractVideoURL(from: html),
              SecurityValidators.isAllowedInstagramURL(videoStr),
              let videoURL = URL(string: videoStr) else {
            throw InstagramProviderError.downloadFailed("Instagram Reel video URL not found (may require public Reel).")
        }

        let (tmpURL, resp) = try await session.download(from: videoURL)
        if resp.expectedContentLength > Int64(SecurityValidators.maxMediaDownloadBytes) {
            try? FileManager.default.removeItem(at: tmpURL)
            throw InstagramProviderError.downloadFailed("Reel exceeds 80 MB safety limit.")
        }

        let outURL = destinationDir.appendingPathComponent("ig_\(parsed.shortcode).mp4")
        try? FileManager.default.removeItem(at: outURL)
        try FileManager.default.moveItem(at: tmpURL, to: outURL)
        return (outURL, "Instagram Reel \(parsed.shortcode)")
    }

    private static func extractVideoURL(from html: String) -> String? {
        let patterns = [
            "\"video_url\":\"([^\"]+)\"",
            "src=\"(https://[^\"]+\\.cdninstagram\\.com[^\"]+\\.mp4[^\"]*)\""
        ]
        for pat in patterns {
            if let rx = try? NSRegularExpression(pattern: pat),
               let m = rx.firstMatch(in: html, range: NSRange(location: 0, length: html.utf16.count)),
               let r = Range(m.range(at: 1), in: html) {
                let candidate = String(html[r])
                    .replacingOccurrences(of: "\\/", with: "/")
                    .replacingOccurrences(of: "\\u0026", with: "&")
                if SecurityValidators.isAllowedInstagramURL(candidate) {
                    return candidate
                }
            }
        }
        return nil
    }
}
