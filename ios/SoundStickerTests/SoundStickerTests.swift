import XCTest
@testable import SoundSticker

final class SoundStickerTests: XCTestCase {
    func testYouTubeURLParser() {
        let p1 = YouTubeProvider.parseYouTubeURL("https://youtu.be/dQw4w9WgXcQ?t=1m30s")
        XCTAssertEqual(p1?.videoId, "dQw4w9WgXcQ")
        XCTAssertEqual(p1?.startSeconds ?? 0, 90, accuracy: 0.01)

        let p2 = YouTubeProvider.parseYouTubeURL("https://www.youtube.com/shorts/abcdefghijk")
        XCTAssertEqual(p2?.videoId, "abcdefghijk")

        XCTAssertNil(YouTubeProvider.parseYouTubeURL("https://evil.com/watch?v=dQw4w9WgXcQ"))
    }

    func testInstagramURLParser() {
        let p1 = InstagramProvider.parseInstagramURL("https://www.instagram.com/reel/CxYz123AbCd/?igsh=foo")
        XCTAssertEqual(p1?.shortcode, "CxYz123AbCd")
        XCTAssertEqual(p1?.canonicalURL, "https://www.instagram.com/reel/CxYz123AbCd/")

        XCTAssertNil(InstagramProvider.parseInstagramURL("https://evil.example/reel/CxYz123AbCd/"))
    }

    func testSecuritySSRFAllowlists() {
        XCTAssertTrue(SecurityValidators.isAllowedYouTubeStreamURL("https://rr2---sn-abc.googlevideo.com/videoplayback?itag=18"))
        XCTAssertFalse(SecurityValidators.isAllowedYouTubeStreamURL("http://rr2---sn-abc.googlevideo.com/videoplayback"))
        XCTAssertFalse(SecurityValidators.isAllowedYouTubeStreamURL("https://127.0.0.1/videoplayback"))
        XCTAssertFalse(SecurityValidators.isAllowedYouTubeStreamURL("https://user@googlevideo.com/videoplayback"))

        XCTAssertTrue(SecurityValidators.isAllowedInstagramURL("https://scontent.cdninstagram.com/v/t50.mp4"))
        XCTAssertFalse(SecurityValidators.isAllowedInstagramURL("https://169.254.169.254/latest/meta-data"))

        XCTAssertTrue(SecurityValidators.isAllowedMyInstantsURL("https://www.myinstants.com/media/sounds/vine-boom.mp3"))
        XCTAssertFalse(SecurityValidators.isAllowedMyInstantsURL("https://www.myinstants.com/../secret"))

        XCTAssertTrue(SecurityValidators.isAllowedGitHubReleaseURL("https://release-assets.githubusercontent.com/app.ipa"))
        XCTAssertFalse(SecurityValidators.isAllowedGitHubReleaseURL("https://10.0.0.1/app.ipa"))
    }

    func testClipboardAndMediaValidators() {
        let cleaned = SecurityValidators.sanitizeClipboardText("  https://youtu.be/dQw4w9WgXcQ\u{0000}\n ")
        XCTAssertEqual(cleaned, "https://youtu.be/dQw4w9WgXcQ")
        XCTAssertEqual(SecurityValidators.sanitizeClipboardText(String(repeating: "a", count: 3000)).count, 2048)

        var fakeWebp = Data("RIFF".utf8) + Data([0, 0, 0, 0]) + Data("WEBP".utf8) + Data([0, 0])
        XCTAssertTrue(SecurityValidators.isValidWebpBytes(fakeWebp))
        fakeWebp[8] = 0x50
        XCTAssertFalse(SecurityValidators.isValidWebpBytes(fakeWebp))

        XCTAssertTrue(SecurityValidators.isValidWhatsAppTarget("self"))
        XCTAssertTrue(SecurityValidators.isValidWhatsAppTarget("+919876543210"))
        XCTAssertFalse(SecurityValidators.isValidWhatsAppTarget("bad target with spaces"))
    }

    func testOggOpusMuxerProducesValidOggContainer() {
        let fakePacket = Data(repeating: 0xAB, count: 64)
        let ogg = OggOpusMuxer.mux(opusPackets: [fakePacket, fakePacket], serial: 42)
        XCTAssertTrue(SecurityValidators.isValidOggBytes(ogg))
        XCTAssertTrue(ogg.range(of: Data("OpusHead".utf8)) != nil)
        XCTAssertTrue(ogg.range(of: Data("OpusTags".utf8)) != nil)
    }

    func testDefaultCropIsFill() {
        XCTAssertEqual(CropMode.fill.rawValue, "recortar")
        XCTAssertEqual(CropMode.fill.label, "Fill 1:1")
    }

    func testRecentHistoryPersistence() {
        let suiteName = "test_history_\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suiteName)!
        let store = RecentHistoryStore(defaults: defaults)
        store.record(id: "yt:1", source: .youtube, title: "Test Video", videoId: "dQw4w9WgXcQ", stickered: true)
        XCTAssertEqual(store.entries.count, 1)
        XCTAssertTrue(store.entries.first?.stickered ?? false)
        store.clear()
        XCTAssertTrue(store.entries.isEmpty)
    }
}
