package com.soundsticker.app

import com.soundsticker.app.providers.InstagramStreamInfo
import com.soundsticker.app.providers.MediaDownloaderProvider
import com.soundsticker.app.providers.MemeTemplateProvider
import com.soundsticker.app.providers.StickerPackBrowserProvider
import com.soundsticker.app.security.SecurityValidators
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AddonProvidersTest {

    // ---- MemeTemplateProvider ----

    @Test
    fun memeTemplate_parsesMemegenAndFiltersUntrustedUrls() {
        val raw = """
            [
              {
                "id": "cat-inside",
                "name": "Cat Looks Inside",
                "blank": "https://api.memegen.link/images/cat-inside.jpg",
                "keywords": ["Greentext", "Cat", "Look Inside"]
              },
              {
                "id": "evil-meme",
                "name": "Evil SSRF",
                "blank": "https://127.0.0.1/internal.jpg",
                "keywords": ["evil"]
              },
              {
                "id": "http-meme",
                "name": "Plain HTTP",
                "blank": "http://api.memegen.link/images/bad.jpg",
                "keywords": []
              }
            ]
        """.trimIndent()

        val templates = MemeTemplateProvider.parseMemegenJson(raw)
        assertEquals(1, templates.size)
        assertEquals("cat-inside", templates[0].id)
        assertEquals("Cat Looks Inside", templates[0].name)
        assertEquals("https://api.memegen.link/images/cat-inside.jpg", templates[0].imageUrl)
        assertEquals("memegen", templates[0].source)
        assertEquals(listOf("Greentext", "Cat", "Look Inside"), templates[0].keywords)
    }

    @Test
    fun memeTemplate_parsesImgflipAndFiltersByQuery() {
        val raw = """
            {
              "success": true,
              "data": {
                "memes": [
                  {"id": "1", "name": "Drake Hotline Bling", "url": "https://i.imgflip.com/30b1gx.jpg"},
                  {"id": "2", "name": "Woman Yelling At Cat", "url": "https://i.imgflip.com/345v97.jpg"},
                  {"id": "3", "name": "Cat Evil Host", "url": "https://evil.example/cat.jpg"}
                ]
              }
            }
        """.trimIndent()

        val all = MemeTemplateProvider.parseImgflipJson(raw, "")
        assertEquals(2, all.size)

        val cats = MemeTemplateProvider.parseImgflipJson(raw, "cat")
        assertEquals(1, cats.size)
        assertEquals("Woman Yelling At Cat", cats[0].name)
        assertEquals("imgflip", cats[0].source)
    }

    @Test
    fun memeTemplate_returnsEmptyOnMalformedOrFailedJson() {
        assertTrue(MemeTemplateProvider.parseMemegenJson("not-json").isEmpty())
        assertTrue(MemeTemplateProvider.parseImgflipJson("""{"success":false,"data":{"memes":[]}}""").isEmpty())
    }

    // ---- StickerPackBrowserProvider ----

    @Test
    fun stickerBrowser_validatesPackSlugsStrictly() {
        assertTrue(StickerPackBrowserProvider.isValidSlug("7214-best-pepe-pack"))
        assertTrue(StickerPackBrowserProvider.isValidSlug("pack_123"))
        assertFalse(StickerPackBrowserProvider.isValidSlug(""))
        assertFalse(StickerPackBrowserProvider.isValidSlug("../secret"))
        assertFalse(StickerPackBrowserProvider.isValidSlug("a/b"))
        assertFalse(StickerPackBrowserProvider.isValidSlug("a?x=1"))
        assertFalse(StickerPackBrowserProvider.isValidSlug("a".repeat(81)))
    }

    @Test
    fun stickerBrowser_parsesPacksListAndFiltersBadCdnUrls() {
        val raw = """
            {
              "tag": "latest",
              "page": 1,
              "nextPage": 2,
              "items": [
                {
                  "slug": "7450-silly",
                  "name": "Silly",
                  "count": 17,
                  "previews": [
                    "https://cdn.stickers.gg/stickers/25111-shhh.png",
                    "https://evil.com/steal.png"
                  ]
                },
                {
                  "slug": "../bad-slug",
                  "name": "Bad Pack",
                  "count": 5,
                  "previews": ["https://cdn.stickers.gg/stickers/1.png"]
                }
              ]
            }
        """.trimIndent()

        val page = StickerPackBrowserProvider.parsePacksPageJson(raw)
        assertEquals("latest", page.tag)
        assertEquals(1, page.page)
        assertEquals(2, page.nextPage)
        assertEquals(1, page.packs.size)
        assertEquals("7450-silly", page.packs[0].slug)
        assertEquals(1, page.packs[0].previews.size)
        assertEquals("https://cdn.stickers.gg/stickers/25111-shhh.png", page.packs[0].previews[0])
    }

    @Test
    fun stickerBrowser_parsesSearchAndDetectsGifType() {
        val raw = """
            {
              "q": "cat",
              "count": 3,
              "items": [
                {"slug": "1-a", "name": "Shocked Cat", "image": "https://cdn.stickers.gg/stickers/1-a.jpg", "type": "jpg"},
                {"slug": "2-b", "name": "Dancing Cat", "image": "https://cdn.stickers.gg/stickers/2-b.gif", "type": "gif"},
                {"slug": "3-c", "name": "SSRF Cat", "image": "https://169.254.169.254/cat.png", "type": "png"}
              ]
            }
        """.trimIndent()

        val items = StickerPackBrowserProvider.parseSearchJson(raw)
        assertEquals(2, items.size)
        assertEquals("jpg", items[0].type)
        assertFalse(items[0].isAnimated)
        assertEquals("gif", items[1].type)
        assertTrue(items[1].isAnimated)
    }

    @Test
    fun stickerBrowser_parsesPackDetailAndCapsAt30Stickers() {
        val stickerEntries = (1..35).joinToString(",") { i ->
            """{"file":"s$i.png","image":"https://cdn.stickers.gg/stickers/s$i.png"}"""
        }
        val raw = """
            {
              "kind": "pack",
              "slug": "big-pack",
              "name": "Big Pack",
              "description": "35 stickers",
              "count": 35,
              "stickers": [$stickerEntries, {"file":"evil.png","image":"https://evil.com/x.png"}]
            }
        """.trimIndent()

        val detail = StickerPackBrowserProvider.parsePackDetailJson(raw)
        assertEquals("big-pack", detail.slug)
        assertEquals(StickerPackBrowserProvider.MAX_PACK_IMPORT_STICKERS, detail.stickers.size)
        assertEquals(30, detail.stickers.size)
        assertTrue(detail.stickers.all { SecurityValidators.isAllowedStickerCdnUrl(it.imageUrl) })
    }

    @Test
    fun stickerBrowser_packDetailPrioritizesStaticStickersOverLeadingGifs() {
        val gifEntries = (1..30).joinToString(",") { i ->
            """{"file":"g$i.gif","image":"https://cdn.stickers.gg/stickers/g$i.gif"}"""
        }
        val pngEntries = (1..10).joinToString(",") { i ->
            """{"file":"s$i.png","image":"https://cdn.stickers.gg/stickers/s$i.png"}"""
        }
        val raw = """
            {
              "kind": "pack",
              "slug": "mixed-pack",
              "name": "Mixed Pack",
              "description": "30 GIFs + 10 PNGs",
              "count": 40,
              "stickers": [$gifEntries,$pngEntries]
            }
        """.trimIndent()

        val detail = StickerPackBrowserProvider.parsePackDetailJson(raw)
        assertEquals(30, detail.stickers.size)
        assertEquals(10, detail.stickers.count { !it.isAnimated })
        assertEquals(20, detail.stickers.count { it.isAnimated })
        assertEquals(30, detail.totalAnimatedCount)
    }

    @Test
    fun stickerBrowser_normalizeFitModeHandlesFillAndDefaultFit() {
        assertEquals("recortar", StickerPackBrowserProvider.normalizeFitMode("recortar"))
        assertEquals("recortar", StickerPackBrowserProvider.normalizeFitMode("RECORTAR"))
        assertEquals("ajustar", StickerPackBrowserProvider.normalizeFitMode("ajustar"))
        assertEquals("ajustar", StickerPackBrowserProvider.normalizeFitMode(""))
        assertEquals("ajustar", StickerPackBrowserProvider.normalizeFitMode("unknown"))
    }

    @Test
    fun stickerBrowser_normalizePackTagSanitizesAndRejectsUnsafeChars() {
        assertEquals("trending", StickerPackBrowserProvider.normalizePackTag(""))
        assertEquals("trending", StickerPackBrowserProvider.normalizePackTag("   "))
        assertEquals("latest", StickerPackBrowserProvider.normalizePackTag("LATEST"))
        assertEquals("cat", StickerPackBrowserProvider.normalizePackTag("Cat"))
        assertEquals("cute-cat", StickerPackBrowserProvider.normalizePackTag("  Cute   Cat!! "))
        assertEquals("pepe-memes", StickerPackBrowserProvider.normalizePackTag("pepe_memes"))
        assertEquals("evil-x-1", StickerPackBrowserProvider.normalizePackTag("../evil?x=1"))
        assertEquals(40, StickerPackBrowserProvider.normalizePackTag("a".repeat(60)).length)
    }

    @Test
    fun stickerBrowser_listPacksSupportsSearchTagAndMultiWordFallback() {
        val requestedUrls = mutableListOf<String>()
        val client = okhttp3.OkHttpClient.Builder()
            .addInterceptor { chain ->
                val url = chain.request().url.toString()
                requestedUrls.add(url)
                val body = when {
                    url.contains("tag=cute-cat") ->
                        """{"tag":"cute-cat","page":1,"nextPage":null,"items":[{"slug":"7214-best-pepe-pack","name":"Best Pepe Pack","count":11,"previews":[]}]}"""
                    url.contains("tag=cat") ->
                        """{"tag":"cat","page":1,"nextPage":2,"items":[{"slug":"5346-cat-black","name":"cat black","count":15,"previews":[]},{"slug":"9001-cute-kitty-cat","name":"Cute Kitty Cat","count":8,"previews":[]}]}"""
                    else ->
                        """{"tag":"trending","page":1,"nextPage":null,"items":[]}"""
                }
                okhttp3.Response.Builder()
                    .request(chain.request())
                    .protocol(okhttp3.Protocol.HTTP_1_1)
                    .code(200)
                    .message("OK")
                    .body(okhttp3.ResponseBody.create(null, body))
                    .build()
            }
            .build()

        val browser = StickerPackBrowserProvider(http = client)
        val res = browser.listPacks("cute cat", 1)
        assertEquals(2, requestedUrls.size)
        assertTrue(requestedUrls[0].contains("tag=cute-cat&page=1"))
        assertTrue(requestedUrls[1].contains("tag=cat&page=1"))
        assertEquals(2, res.packs.size)
        // Packs matching more query words should be ranked first
        assertEquals("9001-cute-kitty-cat", res.packs[0].slug)
        assertEquals(2, res.nextPage)
    }

    @Test
    fun downloader_cancelledTokenAbortsBeforeNetworkAndBetweenParts() {
        var networkCalls = 0
        val client = okhttp3.OkHttpClient.Builder()
            .addInterceptor { chain ->
                networkCalls++
                val bodyBytes = ByteArray(1024) { 1 }
                okhttp3.Response.Builder()
                    .request(chain.request())
                    .protocol(okhttp3.Protocol.HTTP_1_1)
                    .code(200)
                    .message("OK")
                    .header("Content-Length", bodyBytes.size.toString())
                    .body(okhttp3.ResponseBody.create(null, bodyBytes))
                    .build()
            }
            .build()
        val provider = MediaDownloaderProvider(http = client)
        val ig = InstagramStreamInfo(
            shortcode = "ABC123",
            title = "Reel",
            author = "user",
            url = "https://scontent.cdninstagram.com/v/t50/reel.mp4",
            mimeType = "video/mp4",
            contentLength = 1024L
        )
        val opt = MediaDownloaderProvider.buildInstagramOptions(ig).first[0]
        val tmpDir = java.nio.file.Files.createTempDirectory("ss-dl-cancel-test").toFile()
        try {
            var threwCanceled = false
            try {
                provider.downloadToFileForWork(
                    platform = "instagram",
                    option = opt,
                    title = "Reel",
                    workDir = tmpDir,
                    isCancelled = { true },
                )
            } catch (e: java.io.IOException) {
                threwCanceled = e.message?.contains("Canceled", true) == true
            }
            assertTrue("Cancelled download must throw Canceled IOException", threwCanceled)
            assertEquals("No HTTP requests should fire once cancelled", 0, networkCalls)
            assertTrue("No partial files should remain", tmpDir.listFiles().isNullOrEmpty())
        } finally {
            tmpDir.deleteRecursively()
        }
    }

    @Test
    fun downloader_youtubeAdaptiveAudioMarkedAsDashM4a() {
        val player = JSONObject(
            """
            {
              "streamingData": {
                "adaptiveFormats": [
                  {"itag": 140, "bitrate": 128000, "mimeType": "audio/mp4; codecs=\"mp4a.40.2\"", "contentLength": "3000000", "url": "https://rr1---sn.googlevideo.com/videoplayback?itag=140"}
                ]
              }
            }
            """.trimIndent()
        )
        val (_, audios) = MediaDownloaderProvider.buildYouTubeOptions(player)
        assertEquals(1, audios.size)
        assertEquals("m4a", audios[0].ext)
        assertTrue("YouTube adaptive audio should remux DASH ftypdash into standard .m4a", audios[0].remuxDashToM4a)
    }

    @Test
    fun downloader_cancelledMidChunkAbortsBetweenRangeRequestsAndDeletesParts() {
        val cancelled = java.util.concurrent.atomic.AtomicBoolean(false)
        var chunkCalls = 0
        val chunkBytes = ByteArray(1024) { 42 }
        val client = okhttp3.OkHttpClient.Builder()
            .addInterceptor { chain ->
                chunkCalls++
                // Cancel right after chunk 1 is returned (before chunk 2 fires)
                if (chunkCalls == 1) cancelled.set(true)
                okhttp3.Response.Builder()
                    .request(chain.request())
                    .protocol(okhttp3.Protocol.HTTP_1_1)
                    .code(206)
                    .message("Partial Content")
                    .header("Content-Range", "bytes 0-1023/4096")
                    .header("Content-Length", chunkBytes.size.toString())
                    .body(okhttp3.ResponseBody.create(null, chunkBytes))
                    .build()
            }
            .build()
        val provider = MediaDownloaderProvider(http = client)
        val player = JSONObject(
            """
            {
              "streamingData": {
                "adaptiveFormats": [
                  {"itag": 134, "height": 360, "mimeType": "video/mp4; codecs=\"avc1.4d401e\"", "contentLength": "4096", "url": "https://rr1---sn.googlevideo.com/videoplayback?itag=134"},
                  {"itag": 140, "bitrate": 128000, "mimeType": "audio/mp4; codecs=\"mp4a.40.2\"", "contentLength": "2048", "url": "https://rr1---sn.googlevideo.com/videoplayback?itag=140"}
                ]
              }
            }
            """.trimIndent()
        )
        val videoOpt = MediaDownloaderProvider.buildYouTubeOptions(player).first[0]
        val tmpDir = java.nio.file.Files.createTempDirectory("ss-dl-midcancel-test").toFile()
        try {
            var threwCanceled = false
            try {
                provider.downloadToFileForWork(
                    platform = "youtube",
                    option = videoOpt,
                    title = "Test",
                    workDir = tmpDir,
                    isCancelled = { cancelled.get() },
                )
            } catch (e: java.io.IOException) {
                threwCanceled = e.message?.contains("Canceled", true) == true
            }
            assertTrue("Mid-chunk cancellation must throw Canceled IOException", threwCanceled)
            assertEquals("Should abort before requesting chunk 2 or audio stream", 1, chunkCalls)
            assertTrue("All .part and output files must be deleted", tmpDir.listFiles().isNullOrEmpty())
        } finally {
            tmpDir.deleteRecursively()
        }
    }

    // ---- MediaDownloaderProvider ----

    @Test
    fun downloader_selectsYouTubeAdaptiveH264QualitiesAndOnlyM4aAudio() {
        val player = JSONObject(
            """
            {
              "streamingData": {
                "adaptiveFormats": [
                  {"itag": 137, "height": 1080, "mimeType": "video/mp4; codecs=\"avc1.640028\"", "contentLength": "50000000", "url": "https://rr1---sn.googlevideo.com/videoplayback?itag=137"},
                  {"itag": 248, "height": 1080, "mimeType": "video/webm; codecs=\"vp9\"", "contentLength": "30000000", "url": "https://rr1---sn.googlevideo.com/videoplayback?itag=248"},
                  {"itag": 136, "height": 720, "mimeType": "video/mp4; codecs=\"avc1.4d401f\"", "contentLength": "22000000", "url": "https://rr1---sn.googlevideo.com/videoplayback?itag=136"},
                  {"itag": 135, "height": 480, "mimeType": "video/mp4; codecs=\"avc1.4d401e\"", "contentLength": "12000000", "url": "https://rr1---sn.googlevideo.com/videoplayback?itag=135"},
                  {"itag": 134, "height": 360, "mimeType": "video/mp4; codecs=\"avc1.4d401e\"", "contentLength": "7000000", "url": "https://rr1---sn.googlevideo.com/videoplayback?itag=134"},
                  {"itag": 137, "height": 1080, "mimeType": "video/mp4; codecs=\"avc1.640028\"", "contentLength": "90000000", "url": "https://evil.com/steal.mp4"},
                  {"itag": 251, "bitrate": 160000, "mimeType": "audio/webm; codecs=\"opus\"", "contentLength": "4000000", "url": "https://rr1---sn.googlevideo.com/videoplayback?itag=251"},
                  {"itag": 140, "bitrate": 128000, "mimeType": "audio/mp4; codecs=\"mp4a.40.2\"", "contentLength": "3000000", "audioTrack": {"audioIsDefault": true}, "url": "https://rr1---sn.googlevideo.com/videoplayback?itag=140"},
                  {"itag": 140, "bitrate": 128000, "mimeType": "audio/mp4; codecs=\"mp4a.40.2\"", "contentLength": "3100000", "audioTrack": {"audioIsDefault": false}, "url": "https://rr1---sn.googlevideo.com/videoplayback?itag=140-dub"},
                  {"itag": 139, "bitrate": 48000, "mimeType": "audio/mp4; codecs=\"mp4a.40.5\"", "contentLength": "1200000", "url": "https://rr1---sn.googlevideo.com/videoplayback?itag=139"}
                ]
              }
            }
            """.trimIndent()
        )

        val (videos, audios) = MediaDownloaderProvider.buildYouTubeOptions(player)
        assertEquals(listOf(1080, 720, 480, 360), videos.map { it.height })
        assertTrue(videos.all { it.ext == "mp4" && it.audioUrl != null })
        assertTrue(videos[0].audioUrl!!.contains("itag=140") && !videos[0].audioUrl!!.contains("dub"))
        assertEquals(53_000_000L, videos[0].estimatedBytes)

        // Audio format must be ONLY .m4a (no WebM/Opus!)
        assertEquals(1, audios.size)
        assertEquals("m4a", audios[0].ext)
        assertEquals("audio/mp4", audios[0].mimeType)
        assertTrue(audios[0].url.contains("itag=140") && !audios[0].url.contains("dub"))
    }

    @Test
    fun downloader_fallsBackToMuxedItag18WhenAdaptiveMissing() {
        val player = JSONObject(
            """
            {
              "streamingData": {
                "formats": [
                  {"itag": 18, "height": 360, "mimeType": "video/mp4; codecs=\"avc1.42001E, mp4a.40.2\"", "contentLength": "5000000", "url": "https://rr1---sn.googlevideo.com/videoplayback?itag=18"}
                ]
              }
            }
            """.trimIndent()
        )

        val (videos, audios) = MediaDownloaderProvider.buildYouTubeOptions(player)
        assertEquals(1, videos.size)
        assertEquals(18, videos[0].itag)
        assertEquals("mp4", videos[0].ext)
        assertEquals(null, videos[0].audioUrl)
        // Can extract m4a audio from muxed MP4 if needed
        assertEquals(1, audios.size)
        assertEquals("m4a", audios[0].ext)
    }

    @Test
    fun downloader_blocksUntrustedYouTubeAndOversizedOptions() {
        val player = JSONObject(
            """
            {
              "streamingData": {
                "adaptiveFormats": [
                  {"itag": 137, "height": 1080, "mimeType": "video/mp4; codecs=\"avc1.640028\"", "contentLength": "300000000", "url": "https://rr1---sn.googlevideo.com/videoplayback?itag=137"},
                  {"itag": 136, "height": 720, "mimeType": "video/mp4; codecs=\"avc1.4d401f\"", "contentLength": "20000000", "url": "https://127.0.0.1/videoplayback?itag=136"},
                  {"itag": 140, "bitrate": 128000, "mimeType": "audio/mp4; codecs=\"mp4a.40.2\"", "contentLength": "3000000", "url": "https://rr1---sn.googlevideo.com/videoplayback?itag=140"}
                ]
              }
            }
            """.trimIndent()
        )

        val (videos, audios) = MediaDownloaderProvider.buildYouTubeOptions(player)
        assertTrue("Oversized >250MB and non-googlevideo URLs must be excluded", videos.isEmpty())
        assertEquals(1, audios.size)
        assertEquals("m4a", audios[0].ext)
    }

    @Test
    fun downloader_instagramBuildsSingleInstantVideoAndM4aAudioOptions() {
        val ig = InstagramStreamInfo(
            shortcode = "ABC123",
            title = "Funny Reel",
            author = "creator",
            url = "https://scontent.cdninstagram.com/v/t50/reel.mp4",
            mimeType = "video/mp4",
            contentLength = 4_200_000L
        )
        val (videos, audios) = MediaDownloaderProvider.buildInstagramOptions(ig)
        assertEquals(1, videos.size)
        assertEquals("mp4", videos[0].ext)
        assertEquals(1, audios.size)
        assertEquals("m4a", audios[0].ext)
        assertTrue(audios[0].requiresAudioExtract)

        val bad = ig.copy(url = "https://evil.com/reel.mp4")
        var threw = false
        try {
            MediaDownloaderProvider.buildInstagramOptions(bad)
        } catch (_: SecurityException) {
            threw = true
        }
        assertTrue("Untrusted Instagram CDN URL must throw SecurityException", threw)
    }

    @Test
    fun downloader_probeJsonOmitsRawStreamUrlsAndMarksInstagramInstant() {
        val igOption = MediaDownloaderProvider.buildInstagramOptions(
            InstagramStreamInfo("ABC123", "Reel", "user", "https://scontent.cdninstagram.com/reel.mp4")
        )
        val json = igOption.first[0].toPublicJson()
        assertFalse("Public JSON sent to WebView must not leak raw stream URL", json.has("url"))
        assertFalse(json.has("audioUrl"))
        assertNotNull(json.optString("id").takeIf { it.isNotBlank() })
        assertEquals("mp4", json.optString("ext"))
    }
}
