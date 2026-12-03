import Foundation

public enum SecurityValidators {
    public static let maxMediaDownloadBytes = 80 * 1024 * 1024 // 80 MB
    public static let maxWebpBytes = 1_000_000
    public static let maxOggBytes = 1_000_000
    public static let maxClipboardChars = 2048

    private static func isBlockedIPOrLiteral(_ host: String) -> Bool {
        let lower = host.lowercased()
        if lower == "localhost" || lower.hasSuffix(".local") || lower.hasSuffix(".internal") {
            return true
        }
        if lower.contains(":") { // IPv6 literal
            return true
        }
        let parts = lower.split(separator: ".")
        if parts.count == 4, parts.allSatisfy({ Int($0) != nil }) {
            let a = Int(parts[0])!, b = Int(parts[1])!
            if a == 10 || a == 127 || a == 0 { return true }
            if a == 169 && b == 254 { return true }
            if a == 172 && (16...31).contains(b) { return true }
            if a == 192 && b == 168 { return true }
            if a == 100 && (64...127).contains(b) { return true }
            return true // reject raw public IPv4 literals as well; require DNS hostname
        }
        return false
    }

    private static func validatedHttpsURL(_ raw: String?) -> URL? {
        guard let raw = raw?.trimmingCharacters(in: .whitespacesAndNewlines),
              !raw.isEmpty,
              raw.count <= 4096,
              let url = URL(string: raw),
              url.scheme?.lowercased() == "https",
              url.user == nil,
              url.password == nil,
              let host = url.host?.lowercased(),
              !host.isEmpty,
              !isBlockedIPOrLiteral(host) else {
            return nil
        }
        if let port = url.port, port != 443 {
            return nil
        }
        return url
    }

    private static func host(_ host: String, matchesAny suffixes: [String]) -> Bool {
        let h = host.lowercased()
        return suffixes.contains { suf in
            if suf.hasPrefix("*.") {
                let tail = String(suf.dropFirst(1)) // ".example.com"
                return h.hasSuffix(tail) && h.count > tail.count
            }
            return h == suf
        }
    }

    public static func isAllowedYouTubeStreamURL(_ raw: String?) -> Bool {
        guard let url = validatedHttpsURL(raw), let host = url.host else { return false }
        return host == "googlevideo.com" || SecurityValidators.host(host, matchesAny: ["*.googlevideo.com", "www.youtube.com", "youtube.com", "m.youtube.com", "youtu.be"])
    }

    public static func isAllowedInstagramURL(_ raw: String?) -> Bool {
        guard let url = validatedHttpsURL(raw), let host = url.host else { return false }
        return SecurityValidators.host(host, matchesAny: [
            "www.instagram.com", "instagram.com",
            "*.cdninstagram.com", "*.fbcdn.net"
        ])
    }

    public static func isAllowedMyInstantsURL(_ raw: String?) -> Bool {
        guard let url = validatedHttpsURL(raw), let host = url.host else { return false }
        let path = url.path.lowercased()
        if path.contains("..") || path.contains("%2e") { return false }
        return host == "www.myinstants.com"
    }

    public static func isAllowedGitHubReleaseURL(_ raw: String?) -> Bool {
        guard let url = validatedHttpsURL(raw), let host = url.host else { return false }
        return SecurityValidators.host(host, matchesAny: [
            "api.github.com",
            "github.com",
            "objects.githubusercontent.com",
            "release-assets.githubusercontent.com",
            "*.githubusercontent.com"
        ])
    }

    public static func sanitizeClipboardText(_ raw: String?) -> String {
        guard let raw else { return "" }
        let scalars = raw.unicodeScalars.filter { scalar in
            scalar.value >= 0x20 || scalar == "\n" || scalar == "\t"
        }
        let cleaned = String(String.UnicodeScalarView(scalars))
            .trimmingCharacters(in: .whitespacesAndNewlines)
        if cleaned.count <= maxClipboardChars { return cleaned }
        return String(cleaned.prefix(maxClipboardChars))
    }

    public static func isValidWebpBytes(_ data: Data, maxBytes: Int = maxWebpBytes) -> Bool {
        guard data.count >= 12, data.count <= maxBytes else { return false }
        let riff = Data([0x52, 0x49, 0x46, 0x46])
        let webp = Data([0x57, 0x45, 0x42, 0x50])
        return data.subdata(in: 0..<4) == riff && data.subdata(in: 8..<12) == webp
    }

    public static func isValidOggBytes(_ data: Data, maxBytes: Int = maxOggBytes) -> Bool {
        guard data.count >= 28, data.count <= maxBytes else { return false }
        let oggs = Data([0x4F, 0x67, 0x67, 0x53])
        return data.subdata(in: 0..<4) == oggs
    }

    public static func isValidWhatsAppTarget(_ raw: String?) -> Bool {
        guard let t = raw?.trimmingCharacters(in: .whitespacesAndNewlines), !t.isEmpty else {
            return false
        }
        if t.caseInsensitiveCompare("self") == .orderedSame { return true }
        let digits = t.filter(\.isNumber)
        if digits.count == t.replacingOccurrences(of: "+", with: "").count && (7...15).contains(digits.count) {
            return true
        }
        if t.contains("@s.whatsapp.net") || t.contains("@g.us") {
            return t.count <= 64 && !t.contains(" ")
        }
        return false
    }
}

public final class AllowlistedSessionDelegate: NSObject, URLSessionTaskDelegate {
    private let validator: (String?) -> Bool

    public init(validator: @escaping (String?) -> Bool) {
        self.validator = validator
    }

    public func urlSession(
        _ session: URLSession,
        task: URLSessionTask,
        willPerformHTTPRedirection response: HTTPURLResponse,
        newRequest request: URLRequest,
        completionHandler: @escaping (URLRequest?) -> Void
    ) {
        if validator(request.url?.absoluteString) {
            completionHandler(request)
        } else {
            completionHandler(nil)
        }
    }
}
