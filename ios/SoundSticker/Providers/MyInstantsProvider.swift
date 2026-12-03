import Foundation

public struct MemeSoundItem: Identifiable, Hashable {
    public let id: String
    public let title: String
    public let mp3URL: String
}

public enum MyInstantsProvider {
    private static let buttonRegex = try! NSRegularExpression(
        pattern: "play\\('([^']+)'\\)[^>]*title=\"Play ([^\"]+)\""
    )

    public static func search(query: String) async throws -> [MemeSoundItem] {
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines)
        let urlStr: String
        if q.isEmpty {
            urlStr = "https://www.myinstants.com/en/index/in/"
        } else {
            let enc = q.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? ""
            urlStr = "https://www.myinstants.com/en/search/?name=\(enc)"
        }
        guard let url = URL(string: urlStr), SecurityValidators.isAllowedMyInstantsURL(urlStr) else {
            return []
        }

        let delegate = AllowlistedSessionDelegate(validator: SecurityValidators.isAllowedMyInstantsURL)
        let session = URLSession(configuration: .ephemeral, delegate: delegate, delegateQueue: nil)
        defer { session.finishTasksAndInvalidate() }

        let (data, _) = try await session.data(from: url)
        let html = String(data: data, encoding: .utf8) ?? ""
        return parseHTML(html)
    }

    public static func parseHTML(_ html: String) -> [MemeSoundItem] {
        let bounded = String(html.prefix(300_000))
        let matches = buttonRegex.matches(in: bounded, range: NSRange(location: 0, length: bounded.utf16.count))
        var out = [MemeSoundItem]()
        var seen = Set<String>()
        for m in matches.prefix(30) {
            guard let pathR = Range(m.range(at: 1), in: bounded),
                  let titleR = Range(m.range(at: 2), in: bounded) else { continue }
            let path = String(bounded[pathR])
            let full = path.hasPrefix("/") ? "https://www.myinstants.com\(path)" : path
            guard SecurityValidators.isAllowedMyInstantsURL(full), !seen.contains(full) else { continue }
            seen.insert(full)
            let title = String(bounded[titleR]).replacingOccurrences(of: " sound", with: "")
            out.append(MemeSoundItem(id: full, title: title, mp3URL: full))
        }
        return out
    }

    public static func downloadSound(urlStr: String, destinationDir: URL) async throws -> URL {
        guard SecurityValidators.isAllowedMyInstantsURL(urlStr),
              let url = URL(string: urlStr) else {
            throw NSError(domain: "MyInstants", code: 403, userInfo: [NSLocalizedDescriptionKey: "Blocked sound URL"])
        }
        let delegate = AllowlistedSessionDelegate(validator: SecurityValidators.isAllowedMyInstantsURL)
        let session = URLSession(configuration: .ephemeral, delegate: delegate, delegateQueue: nil)
        defer { session.finishTasksAndInvalidate() }

        let (tmpURL, _) = try await session.download(from: url)
        let name = "meme_\(abs(urlStr.hashValue)).mp3"
        let outURL = destinationDir.appendingPathComponent(name)
        try? FileManager.default.removeItem(at: outURL)
        try FileManager.default.moveItem(at: tmpURL, to: outURL)
        return outURL
    }
}
