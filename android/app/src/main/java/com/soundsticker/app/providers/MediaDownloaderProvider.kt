package com.soundsticker.app.providers

import android.content.ContentValues
import android.content.Context
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import com.soundsticker.app.security.SecurityValidators
import okhttp3.Call
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.net.URI
import java.util.UUID
import java.util.concurrent.TimeUnit

data class DownloadOption(
    val id: String,
    val kind: String, // "video" | "audio"
    val label: String,
    val height: Int,
    val itag: Int,
    val mimeType: String,
    val ext: String, // "mp4" | "m4a"
    val estimatedBytes: Long,
    val url: String,
    val audioUrl: String? = null,
    val audioBytes: Long? = null,
    val requiresAudioExtract: Boolean = false,
    val remuxDashToM4a: Boolean = false,
    val userAgent: String = YouTubeProvider.ANDROID_UA,
) {
    /** Sanitized option metadata returned to WebView (never exposes raw signed CDN URLs). */
    fun toPublicJson(): JSONObject = JSONObject().apply {
        put("id", id)
        put("kind", kind)
        put("label", label)
        put("height", height)
        put("itag", itag)
        put("mimeType", mimeType)
        put("ext", ext)
        put("estimatedBytes", estimatedBytes)
    }
}

data class MediaProbeResult(
    val probeId: String,
    val platform: String, // "youtube" | "instagram"
    val id: String,
    val title: String,
    val author: String,
    val durationSec: Int?,
    val thumbnail: String,
    val videoOptions: List<DownloadOption>,
    val audioOptions: List<DownloadOption>,
    val instantDownload: Boolean = false,
) {
    fun toPublicJson(): JSONObject = JSONObject().apply {
        put("ok", true)
        put("probeId", probeId)
        put("platform", platform)
        put("id", id)
        put("title", title)
        put("author", author)
        put("durationSec", durationSec ?: JSONObject.NULL)
        put("thumbnail", thumbnail)
        put("instantDownload", instantDownload)
        put("videoOptions", JSONArray().apply { videoOptions.forEach { put(it.toPublicJson()) } })
        put("audioOptions", JSONArray().apply { audioOptions.forEach { put(it.toPublicJson()) } })
    }
}

data class SavedDownloadResult(
    val file: File,
    val displayName: String,
    val folder: String,
    val mimeType: String,
    val sizeBytes: Long,
    val kind: String,
)

/**
 * Standalone YouTube & Instagram Reels Media Downloader (up to 250 MB).
 * - YouTube Video: selectable H.264 MP4 quality tiers muxed with best default AAC audio.
 * - Instagram Reel: instant single-option download (no quality picker).
 * - Audio Only: .m4a (AAC) exclusively across both platforms.
 */
class MediaDownloaderProvider(
    private val http: OkHttpClient = defaultClient(),
    private val instagram: InstagramProvider = InstagramProvider(http),
) {
    companion object {
        private const val RANGE_CHUNK_BYTES = 4L * 1024L * 1024L
        private const val MAX_CACHED_PROBES = 8
        private const val MAX_JSON_BYTES = 4L * 1024L * 1024L
        private val JSON_MEDIA = "application/json; charset=utf-8".toMediaType()
        private val PREFERRED_AUDIO_ITAGS = listOf(140, 139)

        fun defaultClient(): OkHttpClient = OkHttpClient.Builder()
            .connectTimeout(15, TimeUnit.SECONDS)
            .readTimeout(45, TimeUnit.SECONDS)
            .followRedirects(false)
            .followSslRedirects(false)
            .build()

        private fun isDefaultAudioTrack(f: JSONObject): Boolean =
            f.optJSONObject("audioTrack")?.optBoolean("audioIsDefault", true) ?: true

        private fun pickBestAacAudio(adaptiveFormats: JSONArray): JSONObject? {
            val audios = mutableListOf<JSONObject>()
            for (i in 0 until adaptiveFormats.length()) {
                val f = adaptiveFormats.optJSONObject(i) ?: continue
                if (!SecurityValidators.isAllowedVideoStreamUrl(f.optString("url", ""))) continue
                val mime = f.optString("mimeType", "").lowercase()
                if (mime.startsWith("audio/mp4") && mime.contains("mp4a")) {
                    audios.add(f)
                }
            }
            if (audios.isEmpty()) return null
            val defaultAudios = audios.filter { isDefaultAudioTrack(it) }.ifEmpty { audios }
            return PREFERRED_AUDIO_ITAGS.firstNotNullOfOrNull { tag ->
                defaultAudios.firstOrNull { it.optInt("itag") == tag }
            } ?: defaultAudios.maxByOrNull { it.optLong("bitrate", 0L) }
        }

        /**
         * Builds selectable H.264 MP4 video options (deduplicated by height descending) and
         * a single best AAC `.m4a` audio option from a YouTube player API JSON payload.
         */
        fun buildYouTubeOptions(
            playerJson: JSONObject,
            userAgent: String = YouTubeProvider.ANDROID_UA,
        ): Pair<List<DownloadOption>, List<DownloadOption>> {
            val streaming = playerJson.optJSONObject("streamingData") ?: return emptyList<DownloadOption>() to emptyList()
            val adaptive = streaming.optJSONArray("adaptiveFormats")
            val muxed = streaming.optJSONArray("formats")

            val bestAudio = adaptive?.let { pickBestAacAudio(it) }
            val bestAudioUrl = bestAudio?.optString("url", "")?.takeIf { it.isNotBlank() }
            val bestAudioLen = bestAudio?.optString("contentLength", "")?.toLongOrNull() ?: 0L

            val videoOptions = mutableListOf<DownloadOption>()
            if (adaptive != null && bestAudio != null && bestAudioUrl != null) {
                val byHeight = linkedMapOf<Int, JSONObject>()
                for (i in 0 until adaptive.length()) {
                    val f = adaptive.optJSONObject(i) ?: continue
                    val url = f.optString("url", "")
                    if (!SecurityValidators.isAllowedVideoStreamUrl(url)) continue
                    val mime = f.optString("mimeType", "").lowercase()
                    if (!(mime.startsWith("video/mp4") && mime.contains("avc1"))) continue
                    val h = f.optInt("height", 0)
                    if (h !in 144..2160) continue
                    val vLen = f.optString("contentLength", "").toLongOrNull() ?: 0L
                    val totalEst = vLen + bestAudioLen
                    if (totalEst > SecurityValidators.MAX_DOWNLOAD_MEDIA_BYTES) continue
                    val existing = byHeight[h]
                    if (existing == null || f.optLong("bitrate", 0L) > existing.optLong("bitrate", 0L)) {
                        byHeight[h] = f
                    }
                }
                byHeight.entries
                    .sortedByDescending { it.key }
                    .take(6)
                    .forEach { (h, f) ->
                        val vLen = f.optString("contentLength", "").toLongOrNull() ?: 0L
                        videoOptions.add(
                            DownloadOption(
                                id = "yt_v_${h}_${f.optInt("itag", 0)}",
                                kind = "video",
                                label = "${h}p",
                                height = h,
                                itag = f.optInt("itag", 0),
                                mimeType = "video/mp4",
                                ext = "mp4",
                                estimatedBytes = vLen + bestAudioLen,
                                url = f.getString("url"),
                                audioUrl = bestAudioUrl,
                                audioBytes = bestAudioLen.takeIf { it > 0 },
                                requiresAudioExtract = false,
                                userAgent = userAgent,
                            )
                        )
                    }
            }

            // Fallback to muxed MP4 (itag 18) if adaptive streams were unavailable
            var muxedFallback: JSONObject? = null
            if (videoOptions.isEmpty() && muxed != null) {
                val safeMuxed = mutableListOf<JSONObject>()
                for (i in 0 until muxed.length()) {
                    val f = muxed.optJSONObject(i) ?: continue
                    val url = f.optString("url", "")
                    val len = f.optString("contentLength", "").toLongOrNull() ?: 0L
                    if (SecurityValidators.isAllowedVideoStreamUrl(url) && len <= SecurityValidators.MAX_DOWNLOAD_MEDIA_BYTES) {
                        safeMuxed.add(f)
                    }
                }
                muxedFallback = safeMuxed.firstOrNull { it.optInt("itag") == 18 }
                    ?: safeMuxed.firstOrNull { it.optString("mimeType", "").lowercase().contains("video/mp4") }
                if (muxedFallback != null) {
                    val h = muxedFallback.optInt("height", 360).coerceAtLeast(144)
                    val len = muxedFallback.optString("contentLength", "").toLongOrNull() ?: 0L
                    videoOptions.add(
                        DownloadOption(
                            id = "yt_mux_${muxedFallback.optInt("itag", 18)}",
                            kind = "video",
                            label = "${h}p",
                            height = h,
                            itag = muxedFallback.optInt("itag", 18),
                            mimeType = "video/mp4",
                            ext = "mp4",
                            estimatedBytes = len,
                            url = muxedFallback.getString("url"),
                            userAgent = userAgent,
                        )
                    )
                }
            }

            // Audio-only: ONLY .m4a (AAC)
            val audioOptions = mutableListOf<DownloadOption>()
            if (bestAudio != null && bestAudioUrl != null && bestAudioLen <= SecurityValidators.MAX_DOWNLOAD_MEDIA_BYTES) {
                audioOptions.add(
                    DownloadOption(
                        id = "yt_a_m4a_${bestAudio.optInt("itag", 140)}",
                        kind = "audio",
                        label = "Audio (.m4a)",
                        height = 0,
                        itag = bestAudio.optInt("itag", 140),
                        mimeType = "audio/mp4",
                        ext = "m4a",
                        estimatedBytes = bestAudioLen,
                        url = bestAudioUrl,
                        requiresAudioExtract = false,
                        // YouTube adaptive itag 140/139 is DASH-fragmented (ftypdash); remux losslessly to standard .m4a
                        remuxDashToM4a = true,
                        userAgent = userAgent,
                    )
                )
            } else if (muxedFallback != null) {
                val len = muxedFallback.optString("contentLength", "").toLongOrNull() ?: 0L
                audioOptions.add(
                    DownloadOption(
                        id = "yt_a_extract_${muxedFallback.optInt("itag", 18)}",
                        kind = "audio",
                        label = "Audio (.m4a)",
                        height = 0,
                        itag = muxedFallback.optInt("itag", 18),
                        mimeType = "audio/mp4",
                        ext = "m4a",
                        estimatedBytes = len,
                        url = muxedFallback.getString("url"),
                        requiresAudioExtract = true,
                        userAgent = userAgent,
                    )
                )
            }

            return videoOptions to audioOptions
        }

        fun buildInstagramOptions(stream: InstagramStreamInfo): Pair<List<DownloadOption>, List<DownloadOption>> {
            if (!SecurityValidators.isAllowedInstagramMediaUrl(stream.url)) {
                throw SecurityException("Blocked untrusted Instagram media URL")
            }
            val est = stream.contentLength ?: 0L
            if (est > SecurityValidators.MAX_DOWNLOAD_MEDIA_BYTES) {
                throw IOException("Instagram video exceeds 250 MB safety limit")
            }
            val videoOpt = DownloadOption(
                id = "ig_v_best",
                kind = "video",
                label = "Best MP4",
                height = 0,
                itag = 0,
                mimeType = "video/mp4",
                ext = "mp4",
                estimatedBytes = est,
                url = stream.url,
                requiresAudioExtract = false,
                userAgent = YouTubeProvider.CHROME_UA,
            )
            val audioOpt = DownloadOption(
                id = "ig_a_m4a",
                kind = "audio",
                label = "Audio (.m4a)",
                height = 0,
                itag = 0,
                mimeType = "audio/mp4",
                ext = "m4a",
                estimatedBytes = est,
                url = stream.url,
                requiresAudioExtract = true,
                userAgent = YouTubeProvider.CHROME_UA,
            )
            return listOf(videoOpt) to listOf(audioOpt)
        }
    }

    private val probeCache = object : LinkedHashMap<String, MediaProbeResult>(MAX_CACHED_PROBES, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, MediaProbeResult>?): Boolean =
            size > MAX_CACHED_PROBES
    }

    private fun storeProbe(res: MediaProbeResult): MediaProbeResult {
        synchronized(probeCache) { probeCache[res.probeId] = res }
        return res
    }

    fun getCachedOption(probeId: String, optionId: String): Pair<MediaProbeResult, DownloadOption>? {
        val probe = synchronized(probeCache) { probeCache[probeId] } ?: return null
        val opt = (probe.videoOptions + probe.audioOptions).firstOrNull { it.id == optionId } ?: return null
        return probe to opt
    }

    fun probeMedia(urlInput: String): MediaProbeResult {
        val parsedYt = YouTubeProvider.parseYouTubeUrl(urlInput)
        if (parsedYt != null) {
            return storeProbe(probeYouTube(parsedYt.videoId))
        }
        val parsedIg = InstagramProvider.parseInstagramUrl(urlInput)
        if (parsedIg != null) {
            return storeProbe(probeInstagram(parsedIg.canonicalUrl))
        }
        throw IllegalArgumentException("Paste a valid YouTube or Instagram Reel link")
    }

    private fun probeYouTube(videoId: String): MediaProbeResult {
        val clients = listOf(
            JSONObject().apply {
                put("clientName", "ANDROID")
                put("clientVersion", "20.10.38")
                put("androidSdkVersion", 35)
                put("osName", "Android")
                put("osVersion", "15")
                put("hl", "en")
                put("gl", "US")
            } to YouTubeProvider.ANDROID_UA,
            JSONObject().apply {
                put("clientName", "ANDROID_VR")
                put("clientVersion", "1.62.27")
                put("deviceMake", "Oculus")
                put("deviceModel", "Quest 3")
                put("androidSdkVersion", 32)
                put("osName", "Android")
                put("osVersion", "12L")
                put("hl", "en")
                put("gl", "US")
            } to YouTubeProvider.ANDROID_VR_UA,
        )

        var firstError: String? = null
        fun fail(msg: String) { if (firstError == null) firstError = msg }
        for ((client, ua) in clients) {
            try {
                val payload = JSONObject().apply {
                    put("videoId", videoId)
                    put("context", JSONObject().put("client", client))
                }
                val req = Request.Builder()
                    .url("https://www.youtube.com/youtubei/v1/player?prettyPrint=false")
                    .header("User-Agent", ua)
                    .post(payload.toString().toRequestBody(JSON_MEDIA))
                    .build()
                http.newCall(req).execute().use { res ->
                    if (!res.isSuccessful) {
                        fail("YouTube player API HTTP ${res.code}")
                        return@use
                    }
                    val json = JSONObject(res.peekBody(MAX_JSON_BYTES).string())
                    val status = json.optJSONObject("playabilityStatus")?.optString("status", "")
                    if (status != "OK") {
                        fail(
                            json.optJSONObject("playabilityStatus")?.optString("reason", "")
                                ?.takeIf { it.isNotBlank() } ?: "Video unavailable ($status)"
                        )
                        return@use
                    }
                    val (videos, audios) = buildYouTubeOptions(json, ua)
                    if (videos.isEmpty() && audios.isEmpty()) {
                        fail("No downloadable MP4 or M4A streams found for this video")
                        return@use
                    }
                    val details = json.optJSONObject("videoDetails")
                    val title = details?.optString("title", "")?.ifBlank { "YouTube ($videoId)" } ?: "YouTube ($videoId)"
                    return MediaProbeResult(
                        probeId = "pr_" + UUID.randomUUID().toString().replace("-", "").take(12),
                        platform = "youtube",
                        id = videoId,
                        title = title,
                        author = details?.optString("author", "") ?: "",
                        durationSec = details?.optString("lengthSeconds", "")?.toIntOrNull(),
                        thumbnail = "https://i.ytimg.com/vi/$videoId/mqdefault.jpg",
                        videoOptions = videos,
                        audioOptions = audios,
                        instantDownload = false,
                    )
                }
            } catch (e: Exception) {
                fail(e.message ?: "Could not load YouTube stream info")
            }
        }
        throw IOException(firstError ?: "Could not load YouTube stream info")
    }

    private fun probeInstagram(canonicalUrl: String): MediaProbeResult {
        val stream = instagram.resolveStream(canonicalUrl)
        val (videos, audios) = buildInstagramOptions(stream)
        return MediaProbeResult(
            probeId = "pr_" + UUID.randomUUID().toString().replace("-", "").take(12),
            platform = "instagram",
            id = stream.shortcode,
            title = stream.title.ifBlank { "Instagram Reel (${stream.shortcode})" },
            author = stream.author,
            durationSec = null,
            thumbnail = "",
            videoOptions = videos,
            audioOptions = audios,
            instantDownload = true,
        )
    }

    private fun isAllowedForPlatform(platform: String, url: String): Boolean =
        if (platform == "instagram") SecurityValidators.isAllowedInstagramMediaUrl(url)
        else SecurityValidators.isAllowedVideoStreamUrl(url)

    private fun sanitizeFileBase(raw: String, fallback: String): String =
        raw.replace(Regex("[^a-zA-Z0-9 _-]"), "").replace(Regex("\\s+"), " ").trim().take(52).ifBlank { fallback }

    private fun checkCancelled(isCancelled: () -> Boolean) {
        if (isCancelled()) throw IOException("Canceled")
    }

    internal fun downloadToFileForWork(
        platform: String,
        option: DownloadOption,
        title: String,
        workDir: File,
        onCallCreated: (Call) -> Unit = {},
        onProgress: (loaded: Long, total: Long, phase: String) -> Unit = { _, _, _ -> },
        isCancelled: () -> Boolean = { false },
    ): SavedDownloadResult {
        if (!isAllowedForPlatform(platform, option.url)) {
            throw SecurityException("Blocked untrusted media stream URL")
        }
        option.audioUrl?.let { aUrl ->
            if (!isAllowedForPlatform(platform, aUrl)) {
                throw SecurityException("Blocked untrusted audio stream URL")
            }
        }
        if (option.estimatedBytes > SecurityValidators.MAX_DOWNLOAD_MEDIA_BYTES) {
            throw IOException("Media exceeds 250 MB safety limit")
        }
        checkCancelled(isCancelled)

        workDir.mkdirs()
        val ext = if (option.kind == "audio") "m4a" else "mp4"
        val base = sanitizeFileBase(title, "SoundSticker")
        val suffix = (System.currentTimeMillis() / 1000 % 10000).toString()
        val finalName = "dl_${base.replace(' ', '_')}_${suffix}_${UUID.randomUUID().toString().take(4)}.$ext"
        val displayName = "${base}_$suffix.$ext"
        val outFile = File(workDir, finalName)
        if (!SecurityValidators.isContainedInDirectory(workDir, outFile)) {
            throw SecurityException("Invalid download path")
        }

        val videoPart = File(workDir, "$finalName.v.part")
        val audioPart = File(workDir, "$finalName.a.part")
        try {
            val useRanged = platform == "youtube"
            val referer = if (platform == "instagram") "https://www.instagram.com/" else null
            val estTotal = option.estimatedBytes.coerceAtLeast(0L)

            if (option.kind == "video" && option.audioUrl != null) {
                val vBytes = downloadFile(
                    url = option.url,
                    platform = platform,
                    userAgent = option.userAgent,
                    referer = referer,
                    ranged = useRanged,
                    target = videoPart,
                    alreadyLoaded = 0L,
                    onCallCreated = onCallCreated,
                    isCancelled = isCancelled,
                ) { loaded -> onProgress(loaded, estTotal, "Downloading video…") }

                checkCancelled(isCancelled)
                val aBytes = downloadFile(
                    url = option.audioUrl,
                    platform = platform,
                    userAgent = option.userAgent,
                    referer = referer,
                    ranged = useRanged,
                    target = audioPart,
                    alreadyLoaded = vBytes,
                    onCallCreated = onCallCreated,
                    isCancelled = isCancelled,
                ) { loaded -> onProgress(vBytes + loaded, maxOf(estTotal, vBytes + loaded), "Downloading audio…") }

                checkCancelled(isCancelled)
                onProgress(vBytes + aBytes, vBytes + aBytes, "Merging video & audio…")
                MediaMux.muxVideoAndAudio(videoPart, audioPart, outFile)
            } else if (option.kind == "audio" && option.requiresAudioExtract) {
                val bytes = downloadFile(
                    url = option.url,
                    platform = platform,
                    userAgent = option.userAgent,
                    referer = referer,
                    ranged = useRanged,
                    target = videoPart,
                    alreadyLoaded = 0L,
                    onCallCreated = onCallCreated,
                    isCancelled = isCancelled,
                ) { loaded -> onProgress(loaded, estTotal, "Downloading media…") }

                checkCancelled(isCancelled)
                onProgress(bytes, bytes, "Extracting .m4a audio…")
                MediaMux.extractAudioTrack(videoPart, outFile)
            } else if (option.kind == "audio" && option.remuxDashToM4a) {
                val bytes = downloadFile(
                    url = option.url,
                    platform = platform,
                    userAgent = option.userAgent,
                    referer = referer,
                    ranged = useRanged,
                    target = audioPart,
                    alreadyLoaded = 0L,
                    onCallCreated = onCallCreated,
                    isCancelled = isCancelled,
                ) { loaded -> onProgress(loaded, estTotal, "Downloading .m4a audio…") }

                checkCancelled(isCancelled)
                onProgress(bytes, bytes, "Finalizing .m4a audio…")
                try {
                    MediaMux.extractAudioTrack(audioPart, outFile)
                } catch (e: Exception) {
                    checkCancelled(isCancelled)
                    // audioPart is already pure AAC audio/mp4 (YouTube itag 140/139); fall back only if muxer fails.
                    outFile.delete()
                    if (!audioPart.renameTo(outFile)) {
                        audioPart.copyTo(outFile, overwrite = true)
                    }
                }
            } else {
                val bytes = downloadFile(
                    url = option.url,
                    platform = platform,
                    userAgent = option.userAgent,
                    referer = referer,
                    ranged = useRanged,
                    target = outFile,
                    alreadyLoaded = 0L,
                    onCallCreated = onCallCreated,
                    isCancelled = isCancelled,
                ) { loaded ->
                    onProgress(loaded, estTotal, if (option.kind == "audio") "Downloading .m4a audio…" else "Downloading video…")
                }
                checkCancelled(isCancelled)
                onProgress(bytes, maxOf(estTotal, bytes), "Saving to Gallery…")
            }

            checkCancelled(isCancelled)
            if (!outFile.exists() || outFile.length() == 0L) {
                throw IOException("Downloaded file was empty")
            }

            val isAudio = option.kind == "audio"
            val mimeType = if (isAudio) "audio/mp4" else "video/mp4"
            val folder = if (isAudio) "Music/SoundSticker" else "Movies/SoundSticker"
            return SavedDownloadResult(
                file = outFile,
                displayName = displayName,
                folder = folder,
                mimeType = mimeType,
                sizeBytes = outFile.length(),
                kind = option.kind,
            )
        } catch (e: Exception) {
            outFile.delete()
            throw e
        } finally {
            videoPart.delete()
            audioPart.delete()
        }
    }

    fun downloadToGallery(
        context: Context,
        platform: String,
        option: DownloadOption,
        title: String,
        workDir: File,
        onCallCreated: (Call) -> Unit = {},
        onProgress: (loaded: Long, total: Long, phase: String) -> Unit = { _, _, _ -> },
        isCancelled: () -> Boolean = { false },
    ): SavedDownloadResult {
        val result = downloadToFileForWork(
            platform = platform,
            option = option,
            title = title,
            workDir = workDir,
            onCallCreated = onCallCreated,
            onProgress = onProgress,
            isCancelled = isCancelled,
        )
        try {
            checkCancelled(isCancelled)
            onProgress(result.sizeBytes, result.sizeBytes, "Saving to Gallery…")
            saveToMediaStore(context, result.file, result.displayName, result.mimeType, result.kind == "audio")
            return result
        } catch (e: Exception) {
            result.file.delete()
            throw e
        }
    }

    private fun saveToMediaStore(
        context: Context,
        srcFile: File,
        displayName: String,
        mimeType: String,
        isAudio: Boolean,
    ) {
        val resolver = context.contentResolver
        val collection = if (isAudio) MediaStore.Audio.Media.EXTERNAL_CONTENT_URI else MediaStore.Video.Media.EXTERNAL_CONTENT_URI
        val relDir = (if (isAudio) Environment.DIRECTORY_MUSIC else Environment.DIRECTORY_MOVIES) + "/SoundSticker"
        val values = ContentValues().apply {
            if (isAudio) {
                put(MediaStore.Audio.Media.DISPLAY_NAME, displayName)
                put(MediaStore.Audio.Media.MIME_TYPE, mimeType)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    put(MediaStore.Audio.Media.RELATIVE_PATH, relDir)
                    put(MediaStore.Audio.Media.IS_PENDING, 1)
                }
            } else {
                put(MediaStore.Video.Media.DISPLAY_NAME, displayName)
                put(MediaStore.Video.Media.MIME_TYPE, mimeType)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    put(MediaStore.Video.Media.RELATIVE_PATH, relDir)
                    put(MediaStore.Video.Media.IS_PENDING, 1)
                }
            }
        }
        val uri = resolver.insert(collection, values)
            ?: throw IllegalStateException("Could not create Gallery entry")
        try {
            resolver.openOutputStream(uri)?.use { out ->
                srcFile.inputStream().use { input -> input.copyTo(out, 64 * 1024) }
            } ?: throw IllegalStateException("Could not write file to Gallery")

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val doneValues = ContentValues().apply {
                    put(if (isAudio) MediaStore.Audio.Media.IS_PENDING else MediaStore.Video.Media.IS_PENDING, 0)
                }
                resolver.update(uri, doneValues, null, null)
            }
        } catch (e: Exception) {
            try { resolver.delete(uri, null, null) } catch (_: Exception) {}
            throw e
        }
    }

    private fun downloadFile(
        url: String,
        platform: String,
        userAgent: String,
        referer: String?,
        ranged: Boolean,
        target: File,
        alreadyLoaded: Long,
        onCallCreated: (Call) -> Unit,
        isCancelled: () -> Boolean,
        onProgress: (Long) -> Unit,
    ): Long {
        if (!ranged) {
            checkCancelled(isCancelled)
            val res = openValidated(url, platform, userAgent, referer, null, onCallCreated)
            res.use {
                if (!res.isSuccessful) throw IOException("Download failed (HTTP ${res.code})")
                val body = res.body ?: throw IOException("Empty media stream")
                val len = body.contentLength()
                if (len > 0 && alreadyLoaded + len > SecurityValidators.MAX_DOWNLOAD_MEDIA_BYTES) {
                    throw IOException("Media exceeds 250 MB safety limit")
                }
                var loaded = 0L
                var lastReport = 0L
                body.byteStream().use { input ->
                    FileOutputStream(target).use { out ->
                        val buf = ByteArray(64 * 1024)
                        while (true) {
                            checkCancelled(isCancelled)
                            val n = input.read(buf)
                            if (n == -1) break
                            loaded += n
                            if (alreadyLoaded + loaded > SecurityValidators.MAX_DOWNLOAD_MEDIA_BYTES) {
                                throw IOException("Media exceeded 250 MB safety limit")
                            }
                            out.write(buf, 0, n)
                            val now = System.currentTimeMillis()
                            if (now - lastReport >= 120) {
                                lastReport = now
                                onProgress(loaded)
                            }
                        }
                    }
                }
                onProgress(loaded)
                if (loaded == 0L) throw IOException("Empty media stream")
                return loaded
            }
        }

        // YouTube adaptive/ranged download
        var loaded = 0L
        var lastReport = 0L
        FileOutputStream(target).use { out ->
            while (true) {
                checkCancelled(isCancelled)
                val res = openValidated(
                    url,
                    platform,
                    userAgent,
                    referer,
                    "bytes=$loaded-${loaded + RANGE_CHUNK_BYTES - 1}",
                    onCallCreated,
                )
                var fullBody = false
                var totalLen = -1L
                res.use {
                    if (res.code == 416 && loaded > 0) return loaded
                    if (!res.isSuccessful) throw IOException("Download failed (HTTP ${res.code})")
                    fullBody = res.code == 200
                    totalLen = res.header("Content-Range")?.substringAfter('/', "")?.toLongOrNull() ?: -1L
                    val body = res.body ?: throw IOException("Empty media stream")
                    var chunkRead = 0L
                    body.byteStream().use { input ->
                        val buf = ByteArray(64 * 1024)
                        while (true) {
                            checkCancelled(isCancelled)
                            val n = input.read(buf)
                            if (n == -1) break
                            loaded += n
                            chunkRead += n
                            if (alreadyLoaded + loaded > SecurityValidators.MAX_DOWNLOAD_MEDIA_BYTES) {
                                throw IOException("Media exceeded 250 MB safety limit")
                            }
                            out.write(buf, 0, n)
                            val now = System.currentTimeMillis()
                            if (now - lastReport >= 120) {
                                lastReport = now
                                onProgress(loaded)
                            }
                        }
                    }
                    if (chunkRead == 0L) fullBody = true
                }
                if (fullBody || (totalLen in 1..loaded)) break
            }
        }
        onProgress(loaded)
        if (loaded == 0L) throw IOException("Empty media stream")
        return loaded
    }

    private fun openValidated(
        startUrl: String,
        platform: String,
        userAgent: String,
        referer: String?,
        range: String?,
        onCallCreated: (Call) -> Unit,
    ): okhttp3.Response {
        var currentUrl = startUrl
        for (hop in 0..3) {
            if (!isAllowedForPlatform(platform, currentUrl)) {
                throw SecurityException("Blocked redirect to untrusted media host")
            }
            val builder = Request.Builder()
                .url(currentUrl)
                .header("User-Agent", userAgent)
            if (referer != null) builder.header("Referer", referer)
            if (range != null) builder.header("Range", range)
            val call = http.newCall(builder.get().build())
            onCallCreated(call)
            val res = call.execute()
            if (res.code in 301..308) {
                val loc = res.header("Location")
                res.close()
                if (loc == null) throw IOException("Redirect missing Location header")
                currentUrl = URI(currentUrl).resolve(loc).toString()
                continue
            }
            return res
        }
        throw IOException("Too many redirects while downloading media")
    }
}
