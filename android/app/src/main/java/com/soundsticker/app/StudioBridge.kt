package com.soundsticker.app

import android.content.ClipData
import android.content.ClipDescription
import android.content.ClipboardManager
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.os.PersistableBundle
import android.provider.MediaStore
import android.view.HapticFeedbackConstants
import android.webkit.JavascriptInterface
import android.webkit.WebView
import com.soundsticker.app.BuildConfig
import com.soundsticker.app.providers.AppUpdater
import com.soundsticker.app.providers.InstagramProvider
import com.soundsticker.app.providers.MediaDownloaderProvider
import com.soundsticker.app.providers.MediaTrimmer
import com.soundsticker.app.providers.MemeTemplateProvider
import com.soundsticker.app.providers.MyInstantsProvider
import com.soundsticker.app.providers.StickerPackBrowserProvider
import com.soundsticker.app.providers.StickerStorage
import com.soundsticker.app.providers.YouTubeProvider
import com.soundsticker.app.security.SecurityValidators
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import okhttp3.Call
import org.json.JSONArray
import org.json.JSONObject
import space.pitchstone.tether.session.NativeWaEngine
import java.io.File
import java.util.Base64
import java.util.UUID
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong
import java.util.concurrent.atomic.AtomicReference

/**
 * Native Kotlin bridge exposed to the Mobile Studio WebView as `window.AndroidStudio`.
 * Combines pure-Kotlin WhatsApp Multi-Device Audio Sticker sending (zero WebView!) with
 * YouTube, MyInstants, Device files, StickerStorage, official WA Sticker Pack import,
 * Android Share Sheet, and Save to Gallery.
 */
class StudioBridge(
    private val context: Context,
    private val webView: WebView,
    private val scope: CoroutineScope,
    private val stickerStorage: StickerStorage,
    private val waEngine: NativeWaEngine,
    private val onPickMediaRequest: (reqId: String, mimeTypes: Array<String>) -> Unit,
    private val onShareFileRequest: (file: File, mimeType: String, title: String) -> Unit,
    private val onAddPackToWhatsApp: (reqId: String, packId: String, packName: String) -> Unit,
    private val onStudioReady: () -> Unit,
    private val onSelectNavTab: (tab: String) -> Unit = {},
    private val onSetBottomNavVisible: (visible: Boolean) -> Unit = {},
    private val onSetAppTheme: (theme: String) -> Unit = {}
) {
    companion object {
        const val ASSET_ORIGIN = "https://appassets.androidplatform.net"
    }

    private val mainHandler = Handler(Looper.getMainLooper())
    private val yt = YouTubeProvider()
    private val ig = InstagramProvider()
    private val myInstants = MyInstantsProvider()
    private val memeProvider = MemeTemplateProvider()
    private val stickerBrowser = StickerPackBrowserProvider()
    private val mediaDownloader = MediaDownloaderProvider()
    private val mediaCacheDir = File(context.cacheDir, "media").apply { mkdirs() }
    private val shareCacheDir = File(context.cacheDir, "shares").apply { mkdirs() }
    private val updatesCacheDir = File(context.cacheDir, "updates").apply { mkdirs() }
    private val activeDownloadCall = AtomicReference<Call?>(null)
    private val activeMediaDownloadCall = AtomicReference<Call?>(null)
    private val activeMediaDownloadToken = AtomicReference<AtomicBoolean?>(null)
    private val activeStickerImportCall = AtomicReference<Call?>(null)
    private val activeStickerImportToken = AtomicReference<AtomicBoolean?>(null)
    private val downloadedFiles = object : LinkedHashMap<String, Pair<File, String>>(12, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, Pair<File, String>>?): Boolean = size > 12
    }
    private val lastPairRequestMs = AtomicLong(0L)

    fun mediaCacheDirectory(): File = mediaCacheDir

    fun cleanupOldCache() {
        try {
            val cutoff = System.currentTimeMillis() - 6L * 60L * 60L * 1000L
            for (dir in listOf(mediaCacheDir, shareCacheDir, updatesCacheDir)) {
                dir.listFiles()?.forEach { f ->
                    if (f.lastModified() < cutoff) f.delete()
                }
            }
        } catch (_: Exception) { /* ignore */ }
    }

    fun respond(reqId: String, json: JSONObject) {
        val script = "window.__onNativeResponse && window.__onNativeResponse(${JSONObject.quote(reqId)}, ${json});"
        mainHandler.post { webView.evaluateJavascript(script, null) }
    }

    fun emitEvent(name: String, data: JSONObject) {
        val script = "window.__onNativeEvent && window.__onNativeEvent(${JSONObject.quote(name)}, ${data});"
        mainHandler.post { webView.evaluateJavascript(script, null) }
    }

    private fun runAsync(reqId: String, block: suspend () -> JSONObject) {
        scope.launch(Dispatchers.IO) {
            try {
                respond(reqId, block())
            } catch (e: Exception) {
                val cancelled = e.message?.contains("Canceled", true) == true || e.message?.contains("Socket closed", true) == true
                respond(
                    reqId,
                    JSONObject().apply {
                        put("ok", false)
                        put("cancelled", cancelled)
                        put("error", if (cancelled) "Cancelled" else (e.message ?: "Request failed"))
                    }
                )
            }
        }
    }

    private fun sanitizeFileBase(raw: String, fallback: String): String =
        raw.replace(Regex("[^a-zA-Z0-9 _-]"), "").replace(Regex("\\s+"), " ").trim().take(48).ifBlank { fallback }

    @JavascriptInterface
    fun notifyStudioReady() {
        mainHandler.post { onStudioReady() }
    }

    @JavascriptInterface
    fun selectNavTab(tab: String) {
        mainHandler.post { onSelectNavTab(tab) }
    }

    @JavascriptInterface
    fun setBottomNavVisible(visible: Boolean) {
        mainHandler.post { onSetBottomNavVisible(visible) }
    }

    @JavascriptInterface
    fun setAppTheme(theme: String) {
        mainHandler.post { onSetAppTheme(theme) }
    }

    /** True while the studio shows a sheet or dialog; Android Back closes it before leaving the screen. */
    @Volatile
    var overlayOpen: Boolean = false
        private set

    @JavascriptInterface
    fun setOverlayOpen(open: Boolean) {
        overlayOpen = open
    }

    @JavascriptInterface
    fun haptic(kind: String) {
        val constant = when (kind) {
            "tick" -> HapticFeedbackConstants.CLOCK_TICK
            "confirm" -> if (Build.VERSION.SDK_INT >= 30) HapticFeedbackConstants.CONFIRM else HapticFeedbackConstants.VIRTUAL_KEY
            "reject" -> if (Build.VERSION.SDK_INT >= 30) HapticFeedbackConstants.REJECT else HapticFeedbackConstants.LONG_PRESS
            else -> HapticFeedbackConstants.VIRTUAL_KEY
        }
        mainHandler.post { webView.performHapticFeedback(constant) }
    }

    @JavascriptInterface
    fun getAppVersion(): String = BuildConfig.VERSION_NAME

    // --- Automatic In-App Updater ---

    @JavascriptInterface
    fun checkAppUpdate(reqId: String) {
        runAsync(reqId) {
            AppUpdater.checkForUpdate(BuildConfig.VERSION_NAME).toJson()
        }
    }

    @JavascriptInterface
    fun downloadAndInstallUpdate(reqId: String, downloadUrl: String) {
        runAsync(reqId) {
            val apkFile = AppUpdater.downloadAndVerifyApk(
                context = context,
                downloadUrl = downloadUrl,
                updatesDir = updatesCacheDir,
                onProgress = { pct ->
                    emitEvent("updateProgress", JSONObject().put("pct", pct))
                }
            )
            val status = AppUpdater.installApk(context, apkFile)
            JSONObject().apply {
                put("ok", true)
                put("status", status)
            }
        }
    }

    // --- YouTube ---

    @JavascriptInterface
    fun searchYouTube(reqId: String, query: String, filter: String) {
        runAsync(reqId) { yt.search(query, filter).toJson() }
    }

    @JavascriptInterface
    fun loadMoreYouTube(reqId: String, continuationToken: String, filter: String) {
        runAsync(reqId) { yt.loadMore(continuationToken, filter).toJson() }
    }

    @JavascriptInterface
    fun suggestYouTube(reqId: String, query: String) {
        runAsync(reqId) {
            val list = yt.suggest(query, 7)
            JSONObject().apply {
                put("ok", true)
                put("suggestions", JSONArray(list))
            }
        }
    }

    @JavascriptInterface
    fun cancelDownload() {
        activeDownloadCall.getAndSet(null)?.cancel()
    }

    @JavascriptInterface
    fun downloadYouTube(reqId: String, videoIdOrUrl: String, fallbackTitle: String) {
        cancelDownload()
        runAsync(reqId) {
            val parsed = YouTubeProvider.parseYouTubeUrl(videoIdOrUrl)
            val videoId = parsed?.videoId ?: videoIdOrUrl.trim()
            val startSec = parsed?.startSec ?: 0

            emitEvent("downloadStatus", JSONObject().put("message", "Fetching YouTube stream…"))
            val stream = yt.resolveStream(videoId)
            val title = stream.title.ifBlank { fallbackTitle.ifBlank { "YouTube ($videoId)" } }
            val uniqueName = "yt_${videoId}_${UUID.randomUUID().toString().take(6)}.mp4"
            val outFile = File(mediaCacheDir, uniqueName)

            emitEvent("downloadStatus", JSONObject().put("message", "Downloading “$title”…").put("title", title))
            try {
                yt.downloadVideoToFile(
                    stream = stream,
                    targetFile = outFile,
                    onCallCreated = { call -> activeDownloadCall.set(call) },
                    onProgress = { loaded, total ->
                        emitEvent(
                            "downloadProgress",
                            JSONObject()
                                .put("loaded", loaded)
                                .put("total", total)
                                .put("title", title)
                        )
                    }
                )
            } catch (e: Exception) {
                outFile.delete()
                throw e
            } finally {
                activeDownloadCall.set(null)
            }

            JSONObject().apply {
                put("ok", true)
                put("localUrl", "$ASSET_ORIGIN/cache/$uniqueName")
                put("cacheFileName", uniqueName)
                put("filename", sanitizeFileBase(title, "yt-$videoId") + ".mp4")
                put("title", title)
                put("mimeType", stream.mimeType)
                put("startSec", startSec)
            }
        }
    }

    // --- Instagram Reels & Video Posts ---

    @JavascriptInterface
    fun downloadInstagram(reqId: String, urlInput: String) {
        cancelDownload()
        runAsync(reqId) {
            emitEvent("downloadStatus", JSONObject().put("message", "Fetching Instagram Reel…"))
            val stream = ig.resolveStream(urlInput)
            val title = stream.title.ifBlank { "Instagram Reel (${stream.shortcode})" }
            val safeCode = stream.shortcode.replace(Regex("[^A-Za-z0-9_-]"), "").take(16).ifBlank { "reel" }
            val uniqueName = "ig_${safeCode}_${UUID.randomUUID().toString().take(6)}.mp4"
            val outFile = File(mediaCacheDir, uniqueName)
            if (!SecurityValidators.isContainedInDirectory(mediaCacheDir, outFile)) {
                throw SecurityException("Invalid cache file path")
            }

            emitEvent("downloadStatus", JSONObject().put("message", "Downloading “$title”…").put("title", title))
            try {
                ig.downloadVideoToFile(
                    stream = stream,
                    targetFile = outFile,
                    onCallCreated = { call -> activeDownloadCall.set(call) },
                    onProgress = { loaded, total ->
                        emitEvent(
                            "downloadProgress",
                            JSONObject()
                                .put("loaded", loaded)
                                .put("total", total)
                                .put("title", title)
                        )
                    }
                )
            } catch (e: Exception) {
                outFile.delete()
                throw e
            } finally {
                activeDownloadCall.set(null)
            }

            JSONObject().apply {
                put("ok", true)
                put("localUrl", "$ASSET_ORIGIN/cache/$uniqueName")
                put("cacheFileName", uniqueName)
                put("filename", sanitizeFileBase(title, "ig-$safeCode") + ".mp4")
                put("title", title)
                put("mimeType", stream.mimeType)
                put("startSec", 0)
            }
        }
    }

    // --- MyInstants ---

    @JavascriptInterface
    fun searchMyInstants(reqId: String, query: String) {
        runAsync(reqId) { myInstants.searchJson(query, 24) }
    }

    @JavascriptInterface
    fun downloadMyInstants(reqId: String, audioUrl: String, title: String) {
        runAsync(reqId) {
            val uniqueName = "snd_${UUID.randomUUID().toString().take(8)}.mp3"
            val outFile = File(mediaCacheDir, uniqueName)
            myInstants.downloadSoundToFile(audioUrl, outFile)
            JSONObject().apply {
                put("ok", true)
                put("localUrl", "$ASSET_ORIGIN/cache/$uniqueName")
                put("cacheFileName", uniqueName)
                put("filename", sanitizeFileBase(title, "meme-sound") + ".mp3")
                put("title", title)
                put("mimeType", "audio/mpeg")
            }
        }
    }

    // --- Device Picker ---

    @JavascriptInterface
    fun pickLocalMedia(reqId: String, mimeCsv: String) {
        val mimes = mimeCsv.split(",").map { it.trim() }.filter { it.isNotEmpty() }.toTypedArray()
        mainHandler.post { onPickMediaRequest(reqId, if (mimes.isEmpty()) arrayOf("*/*") else mimes) }
    }

    // --- Official WhatsApp Sticker Pack Import (Zero Login!) ---

    @JavascriptInterface
    fun addPackToWhatsApp(reqId: String, customPackName: String, customPublisher: String) {
        scope.launch(Dispatchers.IO) {
            try {
                if (customPackName.isNotBlank() || customPublisher.isNotBlank()) {
                    stickerStorage.updatePackMeta(customPackName, customPublisher, bumpVersion = false)
                }
                val (packName, _, _) = stickerStorage.getPackMeta()
                val min = StickerStorage.MIN_TRAY_STICKERS
                val animCount = stickerStorage.trayStickers().size
                val staticCount = stickerStorage.trayStaticStickers().size
                when {
                    animCount >= min -> mainHandler.post {
                        onAddPackToWhatsApp(reqId, StickerStorage.PACK_ID, packName)
                    }
                    staticCount >= min -> {
                        val staticName = if (packName == StickerStorage.DEFAULT_PACK_NAME) {
                            StickerStorage.DEFAULT_STATIC_PACK_NAME
                        } else {
                            "$packName (Photos)".take(128)
                        }
                        mainHandler.post {
                            onAddPackToWhatsApp(reqId, StickerStorage.PACK_ID_STATIC, staticName)
                        }
                    }
                    else -> {
                        val have = maxOf(animCount, staticCount)
                        val need = min - have
                        val msg = if (have == 0) {
                            "Create at least $min stickers first (WhatsApp requires $min per pack)."
                        } else {
                            "WhatsApp requires at least $min stickers of the same kind per pack (you have $have/$min). Make $need more, or use Send to self right now."
                        }
                        respond(reqId, JSONObject().put("ok", false).put("error", msg))
                    }
                }
            } catch (e: Exception) {
                respond(reqId, JSONObject().put("ok", false).put("error", e.message ?: "Failed to prepare sticker pack"))
            }
        }
    }

    /**
     * Smart 1-tap "Save to WhatsApp" for both Audio/Animated stickers and Regular Static stickers.
     * Never pads packs with fake app-logo stickers; enforces WhatsApp's real 3-sticker minimum cleanly.
     */
    @JavascriptInterface
    fun saveToWhatsAppTray(reqId: String, packId: String, preferStatic: Boolean) {
        scope.launch(Dispatchers.IO) {
            try {
                val min = StickerStorage.MIN_TRAY_STICKERS
                if (StickerStorage.isValidPackId(packId)) {
                    val pack = stickerStorage.listPacks().firstOrNull { it.id == packId }
                    if (pack != null) {
                        val n = stickerStorage.trayStickers(pack.id).size
                        if (n >= min) {
                            mainHandler.post { onAddPackToWhatsApp(reqId, pack.id, pack.name) }
                            return@launch
                        }
                        val need = min - n
                        respond(
                            reqId,
                            JSONObject().put("ok", false).put(
                                "error",
                                "WhatsApp requires $min stickers of one kind per pack. \"${pack.name}\" has $n/$min — add $need more."
                            )
                        )
                        return@launch
                    }
                }
                val (packName, _, _) = stickerStorage.getPackMeta()
                val animCount = stickerStorage.trayStickers().size
                val staticCount = stickerStorage.trayStaticStickers().size
                val staticName = if (packName == StickerStorage.DEFAULT_PACK_NAME) {
                    StickerStorage.DEFAULT_STATIC_PACK_NAME
                } else {
                    "$packName (Photos)".take(128)
                }
                when {
                    preferStatic && staticCount >= min -> mainHandler.post {
                        onAddPackToWhatsApp(reqId, StickerStorage.PACK_ID_STATIC, staticName)
                    }
                    !preferStatic && animCount >= min -> mainHandler.post {
                        onAddPackToWhatsApp(reqId, StickerStorage.PACK_ID, packName)
                    }
                    animCount >= min -> mainHandler.post {
                        onAddPackToWhatsApp(reqId, StickerStorage.PACK_ID, packName)
                    }
                    staticCount >= min -> mainHandler.post {
                        onAddPackToWhatsApp(reqId, StickerStorage.PACK_ID_STATIC, staticName)
                    }
                    else -> {
                        val have = if (preferStatic) staticCount else animCount
                        val need = min - have
                        val kind = if (preferStatic) "photo/meme" else "animated/audio"
                        val msg = if (have == 0) {
                            "WhatsApp requires $min $kind stickers per pack. Create $min to add them to WhatsApp."
                        } else {
                            "WhatsApp requires $min $kind stickers per pack ($have/$min ready). Make $need more — or use Send to self right away."
                        }
                        respond(reqId, JSONObject().put("ok", false).put("error", msg))
                    }
                }
            } catch (e: Exception) {
                respond(reqId, JSONObject().put("ok", false).put("error", e.message ?: "Failed to open WhatsApp sticker importer"))
            }
        }
    }

    /** Adds one user pack (pk_ id) to WhatsApp as its own tray pack. WhatsApp needs 3-30 stickers. */
    @JavascriptInterface
    fun addStickerPackToWhatsApp(reqId: String, packId: String) {
        scope.launch(Dispatchers.IO) {
            try {
                if (!StickerStorage.isValidPackId(packId)) throw IllegalArgumentException("Invalid pack")
                val pack = stickerStorage.listPacks().firstOrNull { it.id == packId }
                    ?: throw IllegalArgumentException("Pack not found")
                val n = stickerStorage.trayStickers(packId).size
                val inPack = stickerStorage.list().count { it.packId == packId }
                val min = StickerStorage.MIN_TRAY_STICKERS
                if (n < min) {
                    val more = min - n
                    val msg = if (inPack > n) {
                        "WhatsApp needs at least $min stickers of one kind in a pack (all moving or all photos). " +
                            "\"${pack.name}\" has $n usable, add $more more."
                    } else {
                        "WhatsApp needs at least $min stickers in a pack. \"${pack.name}\" has $n, add $more more."
                    }
                    respond(reqId, JSONObject().put("ok", false).put("error", msg))
                    return@launch
                }
                mainHandler.post { onAddPackToWhatsApp(reqId, pack.id, pack.name) }
            } catch (e: Exception) {
                respond(reqId, JSONObject().put("ok", false).put("error", e.message ?: "Failed to prepare sticker pack"))
            }
        }
    }

    // --- Native Android Share Sheet & Save to Gallery (Zero Login!) ---

    @JavascriptInterface
    fun shareStickerWebp(reqId: String, webpBase64: String, name: String) {
        runAsync(reqId) {
            if (webpBase64.length > SecurityValidators.MAX_BASE64_STICKER_CHARS) {
                throw IllegalArgumentException("Sticker payload exceeds size limit")
            }
            val bytes = Base64.getDecoder().decode(webpBase64)
            if (!SecurityValidators.isValidWebpBytes(bytes, SecurityValidators.MAX_SHARE_WEBP_BYTES)) {
                throw IllegalArgumentException("Invalid WebP sticker payload")
            }
            val safeName = sanitizeFileBase(name, "soundsticker") + ".webp"
            shareCacheDir.mkdirs()
            val outFile = File(shareCacheDir, safeName)
            if (!SecurityValidators.isContainedInDirectory(shareCacheDir, outFile)) {
                throw SecurityException("Invalid output path")
            }
            outFile.writeBytes(bytes)
            mainHandler.post { onShareFileRequest(outFile, "image/webp", "Share Sticker") }
            JSONObject().put("ok", true)
        }
    }

    private fun prepareTrimmedClip(cacheFileName: String, startSec: Double, endSec: Double, title: String): File {
        val safeSourceName = File(cacheFileName).name
        val srcFile = File(mediaCacheDir, safeSourceName)
        if (!SecurityValidators.isContainedInDirectory(mediaCacheDir, srcFile) || !srcFile.exists()) {
            throw IllegalArgumentException("Source video is no longer cached. Reload the clip first.")
        }
        val safeName = sanitizeFileBase(title, "soundsticker-clip") + "_" + UUID.randomUUID().toString().take(4) + ".mp4"
        shareCacheDir.mkdirs()
        val outFile = File(shareCacheDir, safeName)
        if (!SecurityValidators.isContainedInDirectory(shareCacheDir, outFile)) {
            throw SecurityException("Invalid share cache path")
        }
        return try {
            MediaTrimmer.trimMp4(srcFile, outFile, startSec, endSec)
        } catch (_: Exception) {
            srcFile
        }
    }

    @JavascriptInterface
    fun shareTrimmedClip(reqId: String, cacheFileName: String, startSec: Double, endSec: Double, title: String) {
        runAsync(reqId) {
            val fileToShare = prepareTrimmedClip(cacheFileName, startSec, endSec, title)
            val mime = if (fileToShare.extension.equals("webm", true)) "video/webm" else "video/mp4"
            mainHandler.post { onShareFileRequest(fileToShare, mime, "Share Meme Clip with Sound") }
            JSONObject().put("ok", true)
        }
    }

    @JavascriptInterface
    fun saveClipToGallery(reqId: String, cacheFileName: String, startSec: Double, endSec: Double, title: String) {
        runAsync(reqId) {
            val fileToSave = prepareTrimmedClip(cacheFileName, startSec, endSec, title)
            val ext = if (fileToSave.extension.equals("webm", true)) "webm" else "mp4"
            val mime = if (ext == "webm") "video/webm" else "video/mp4"
            val displayName = sanitizeFileBase(title, "SoundSticker") + "_" + (System.currentTimeMillis() / 1000 % 10000) + "." + ext

            val resolver = context.contentResolver
            val values = ContentValues().apply {
                put(MediaStore.Video.Media.DISPLAY_NAME, displayName)
                put(MediaStore.Video.Media.MIME_TYPE, mime)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    put(MediaStore.Video.Media.RELATIVE_PATH, Environment.DIRECTORY_MOVIES + "/SoundSticker")
                    put(MediaStore.Video.Media.IS_PENDING, 1)
                }
            }
            val uri = resolver.insert(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, values)
                ?: throw IllegalStateException("Could not create Gallery entry")

            resolver.openOutputStream(uri)?.use { out ->
                fileToSave.inputStream().use { input -> input.copyTo(out, 64 * 1024) }
            } ?: throw IllegalStateException("Could not write video to Gallery")

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                values.clear()
                values.put(MediaStore.Video.Media.IS_PENDING, 0)
                resolver.update(uri, values, null, null)
            }

            JSONObject().apply {
                put("ok", true)
                put("savedName", displayName)
                put("folder", "Movies/SoundSticker")
            }
        }
    }

    @JavascriptInterface
    fun shareSavedSticker(reqId: String, stickerId: String, kind: String) {
        runAsync(reqId) {
            val files = stickerStorage.getStickerFiles(stickerId)
                ?: throw IllegalArgumentException("Saved sticker not found")
            val isAudio = kind == "audio"
            val target = if (isAudio) {
                files.second ?: throw IllegalArgumentException("No audio track saved for this sticker")
            } else files.first
            val mime = if (isAudio) "audio/ogg" else "image/webp"
            val title = if (isAudio) "Share Sticker Audio" else "Share Sticker"
            mainHandler.post { onShareFileRequest(target, mime, title) }
            JSONObject().put("ok", true)
        }
    }

    // --- Saved Sticker Library ---

    @JavascriptInterface
    fun saveSticker(reqId: String, name: String, webpBase64: String, oggBase64: String, infoJson: String, packName: String, publisher: String, packId: String) {
        runAsync(reqId) {
            if (webpBase64.length > SecurityValidators.MAX_BASE64_STICKER_CHARS ||
                oggBase64.length > SecurityValidators.MAX_BASE64_STICKER_CHARS
            ) {
                throw IllegalArgumentException("Sticker or audio payload exceeds 2 MB limit")
            }
            val dec = Base64.getDecoder()
            val webpBytes = dec.decode(webpBase64)
            if (!SecurityValidators.isValidWebpBytes(webpBytes, SecurityValidators.MAX_SHARE_WEBP_BYTES)) {
                throw IllegalArgumentException("Invalid WebP sticker image")
            }
            val oggBytes = if (oggBase64.isNotBlank()) {
                val b = dec.decode(oggBase64)
                if (!SecurityValidators.isValidOggBytes(b, SecurityValidators.MAX_AUDIO_BYTES)) {
                    throw IllegalArgumentException("Invalid Ogg/Opus audio payload")
                }
                b
            } else ByteArray(0)
            // Hold the storage lock so the eviction count belongs to this save.
            val (saved, evicted) = synchronized(stickerStorage) {
                stickerStorage.save(
                    name = name,
                    webpBytes = webpBytes,
                    oggBytes = oggBytes,
                    info = JSONObject(infoJson),
                    packName = packName.takeIf { it.isNotBlank() },
                    publisher = publisher.takeIf { it.isNotBlank() },
                    packId = packId.takeIf { StickerStorage.isValidPackId(it) }
                ) to stickerStorage.lastEvictedCount
            }
            JSONObject().apply {
                put("ok", true)
                put("sticker", enrichStickerJson(saved.toJson()))
                put("evicted", evicted)
            }
        }
    }

    @JavascriptInterface
    fun listStickers(reqId: String) {
        runAsync(reqId) {
            val arr = JSONArray()
            val stickers = stickerStorage.list()
            stickers.forEach { arr.put(enrichStickerJson(it.toJson())) }
            val packsArr = JSONArray()
            stickerStorage.listPacks().forEach { p ->
                packsArr.put(p.toJson().put("count", stickers.count { it.packId == p.id }))
            }
            val (packName, publisher, version) = stickerStorage.getPackMeta()
            JSONObject().apply {
                put("ok", true)
                put("stickers", arr)
                put("packs", packsArr)
                put("packName", packName)
                put("publisher", publisher)
                put("packVersion", version)
            }
        }
    }

    @JavascriptInterface
    fun createStickerPack(reqId: String, name: String) {
        runAsync(reqId) {
            JSONObject().put("ok", true).put("pack", stickerStorage.createPack(name).toJson())
        }
    }

    @JavascriptInterface
    fun renameStickerPack(reqId: String, packId: String, name: String) {
        runAsync(reqId) {
            require(StickerStorage.isValidPackId(packId)) { "Invalid pack" }
            JSONObject().put("ok", true).put("pack", stickerStorage.renamePack(packId, name).toJson())
        }
    }

    @JavascriptInterface
    fun deleteStickerPack(reqId: String, packId: String) {
        runAsync(reqId) {
            require(StickerStorage.isValidPackId(packId)) { "Invalid pack" }
            JSONObject().put("ok", stickerStorage.deletePack(packId))
        }
    }

    @JavascriptInterface
    fun setStickerPack(reqId: String, stickerId: String, packId: String) {
        runAsync(reqId) {
            require(StickerStorage.isValidStickerId(stickerId)) { "Invalid sticker" }
            require(packId.isEmpty() || StickerStorage.isValidPackId(packId)) { "Invalid pack" }
            JSONObject().put("ok", stickerStorage.setStickerPack(stickerId, packId))
        }
    }

    @JavascriptInterface
    fun deleteSticker(reqId: String, id: String) {
        runAsync(reqId) {
            val ok = stickerStorage.delete(id)
            JSONObject().put("ok", ok)
        }
    }

    // --- Native Pure-Kotlin WhatsApp Audio Sticker Socket (Zero WebView!) ---

    @JavascriptInterface
    fun getNativeWaStatus(reqId: String) {
        runAsync(reqId) {
            val status = waEngine.getStatusJson()
            if (status.optBoolean("connected", false)) {
                WaPairKeepAliveService.stop(context)
            }
            status
        }
    }

    @JavascriptInterface
    fun getNativeWaChats(reqId: String) {
        runAsync(reqId) { waEngine.getRecentChatsJson() }
    }

    @JavascriptInterface
    fun requestWaPairingCode(reqId: String, phoneNumber: String) {
        runAsync(reqId) {
            val now = System.currentTimeMillis()
            val prev = lastPairRequestMs.get()
            if (now - prev < 5_000L) {
                throw IllegalStateException("Please wait a few seconds before requesting another pairing code.")
            }
            lastPairRequestMs.set(now)
            WaPairKeepAliveService.start(context, "")
            val code = try {
                waEngine.requestPairingCode(phoneNumber)
            } catch (e: Exception) {
                WaPairKeepAliveService.stop(context)
                throw e
            }
            WaPairKeepAliveService.start(context, code)
            JSONObject().apply {
                put("ok", true)
                put("code", code)
            }
        }
    }

    @JavascriptInterface
    fun logoutNativeWa(reqId: String) {
        runAsync(reqId) {
            WaPairKeepAliveService.stop(context)
            waEngine.logout()
            JSONObject().put("ok", true)
        }
    }

    @JavascriptInterface
    fun copyToClipboard(text: String) {
        mainHandler.post {
            try {
                val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
                val clip = ClipData.newPlainText("WhatsApp Pairing Code", text.take(32))
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    clip.description.extras = PersistableBundle().apply {
                        putBoolean(ClipDescription.EXTRA_IS_SENSITIVE, true)
                    }
                }
                cm?.setPrimaryClip(clip)
            } catch (_: Exception) { /* ignore */ }
        }
    }

    @JavascriptInterface
    fun readClipboardText(reqId: String) {
        mainHandler.post {
            val text = try {
                val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
                val raw = cm?.primaryClip?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.coerceToText(context)
                SecurityValidators.sanitizeClipboardText(raw)
            } catch (_: Exception) {
                ""
            }
            respond(reqId, JSONObject().put("ok", true).put("text", text))
        }
    }

    @JavascriptInterface
    fun openWhatsAppApp() {
        mainHandler.post {
            try {
                val launch = context.packageManager.getLaunchIntentForPackage("com.whatsapp")
                    ?: context.packageManager.getLaunchIntentForPackage("com.whatsapp.w4b")
                if (launch != null) {
                    launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    context.startActivity(launch)
                }
            } catch (_: Exception) { /* ignore */ }
        }
    }

    @JavascriptInterface
    fun sendNativeAudioSticker(
        reqId: String,
        target: String,
        webpBase64: String,
        oggBase64: String,
        infoJson: String,
    ) {
        runAsync(reqId) {
            if (!SecurityValidators.isValidWhatsAppTarget(target)) {
                throw IllegalArgumentException("Invalid WhatsApp recipient. Use Self Chat or a phone number with country code.")
            }
            if (webpBase64.length > SecurityValidators.MAX_BASE64_STICKER_CHARS ||
                oggBase64.length > SecurityValidators.MAX_BASE64_STICKER_CHARS
            ) {
                throw IllegalArgumentException("Sticker or audio exceeds WhatsApp 1 MB limit")
            }
            val dec = Base64.getDecoder()
            val webpBytes = dec.decode(webpBase64)
            if (!SecurityValidators.isValidWebpBytes(webpBytes, SecurityValidators.MAX_STICKER_BYTES)) {
                throw IllegalArgumentException("Sticker must be a valid WebP under 1 MB")
            }
            val oggBytes = if (oggBase64.isNotBlank()) {
                val b = dec.decode(oggBase64)
                if (!SecurityValidators.isValidOggBytes(b, SecurityValidators.MAX_AUDIO_BYTES)) {
                    throw IllegalArgumentException("Audio must be a valid Ogg/Opus track under 1 MB")
                }
                b
            } else null
            val info = runCatching { JSONObject(infoJson) }.getOrDefault(JSONObject())
            val seconds = maxOf(1, minOf(15, info.optInt("segundosAudio", info.optInt("duracion", 3))))
            val side = info.optInt("lado", 512).takeIf { it in 64..512 } ?: 512
            val isAnim = info.optBoolean("isAnimated", true)
            val msgId = waEngine.sendAudioSticker(
                target = target.ifBlank { "self" },
                webpBytes = webpBytes,
                oggBytes = oggBytes,
                audioSeconds = seconds,
                width = side,
                height = side,
                isAnimated = isAnim,
            )
            JSONObject().apply {
                put("ok", true)
                put("messageId", msgId)
                put("sentTo", if (target.isBlank() || target.equals("self", true)) "You (Self Chat)" else target)
            }
        }
    }

    @JavascriptInterface
    fun sendSavedNativeAudioSticker(reqId: String, stickerId: String, target: String) {
        runAsync(reqId) {
            if (!SecurityValidators.isValidWhatsAppTarget(target)) {
                throw IllegalArgumentException("Invalid WhatsApp recipient. Use Self Chat or a phone number with country code.")
            }
            val files = stickerStorage.getStickerFiles(stickerId)
                ?: throw IllegalArgumentException("Saved sticker not found")
            val webpBytes = files.first.readBytes()
            if (!SecurityValidators.isValidWebpBytes(webpBytes, SecurityValidators.MAX_STICKER_BYTES)) {
                throw IllegalArgumentException("Saved sticker file is invalid or exceeds 1 MB")
            }
            val oggBytes = files.second?.readBytes()?.takeIf { SecurityValidators.isValidOggBytes(it, SecurityValidators.MAX_AUDIO_BYTES) }
            val item = stickerStorage.list().firstOrNull { it.id == stickerId }
            val info = item?.info ?: JSONObject()
            val seconds = maxOf(1, minOf(15, info.optInt("segundosAudio", info.optInt("duracion", 3))))
            val side = info.optInt("lado", 512).takeIf { it in 64..512 } ?: 512
            val msgId = waEngine.sendAudioSticker(
                target = target.ifBlank { "self" },
                webpBytes = webpBytes,
                oggBytes = oggBytes,
                audioSeconds = seconds,
                width = side,
                height = side,
                isAnimated = info.optBoolean("isAnimated", true),
            )
            JSONObject().apply {
                put("ok", true)
                put("messageId", msgId)
                put("sentTo", if (target.isBlank() || target.equals("self", true)) "You (Self Chat)" else target)
            }
        }
    }

    // --- Regular Stickers (Meme Templates, Online Sticker Packs, Local Static Import) ---

    @JavascriptInterface
    fun searchMemeTemplates(reqId: String, query: String) {
        runAsync(reqId) {
            val templates = memeProvider.fetchTemplates(query)
            JSONObject().apply {
                put("ok", true)
                put("items", JSONArray().apply { templates.forEach { put(it.toJson()) } })
            }
        }
    }

    @JavascriptInterface
    fun searchOnlineStickers(reqId: String, query: String) {
        runAsync(reqId) {
            val items = stickerBrowser.searchStickers(query)
            JSONObject().apply {
                put("ok", true)
                put("items", JSONArray().apply { items.forEach { put(it.toJson()) } })
            }
        }
    }

    @JavascriptInterface
    fun listOnlineStickerPacks(reqId: String, tag: String, page: Int) {
        runAsync(reqId) {
            stickerBrowser.listPacks(tag, page).toJson()
        }
    }

    @JavascriptInterface
    fun getOnlineStickerPack(reqId: String, slug: String) {
        runAsync(reqId) {
            stickerBrowser.getPackDetails(slug).toJson()
        }
    }

    @JavascriptInterface
    fun downloadImageToCache(reqId: String, url: String, title: String, sourceKind: String) {
        runAsync(reqId) {
            val isMeme = sourceKind.equals("meme", ignoreCase = true)
            val ext = url.substringBefore('#').substringBefore('?').substringAfterLast('.', "").lowercase()
                .takeIf { it in setOf("png", "jpg", "jpeg", "webp", "gif") } ?: "png"
            val uniqueName = "ext_${UUID.randomUUID().toString().take(8)}.$ext"
            val outFile = File(mediaCacheDir, uniqueName)
            if (!SecurityValidators.isContainedInDirectory(mediaCacheDir, outFile)) {
                throw SecurityException("Invalid cache path")
            }
            if (isMeme) {
                memeProvider.downloadImageToCache(url, outFile)
            } else {
                stickerBrowser.downloadStickerToCache(url, outFile)
            }
            val mime = when (ext) {
                "jpg", "jpeg" -> "image/jpeg"
                "webp" -> "image/webp"
                "gif" -> "image/gif"
                else -> "image/png"
            }
            JSONObject().apply {
                put("ok", true)
                put("localUrl", "$ASSET_ORIGIN/cache/$uniqueName")
                put("cacheFileName", uniqueName)
                put("filename", sanitizeFileBase(title, "sticker") + ".$ext")
                put("title", title)
                put("mimeType", mime)
            }
        }
    }

    @JavascriptInterface
    fun saveStaticStickerFromCache(reqId: String, cacheFileName: String, title: String, packId: String, fitMode: String) {
        runAsync(reqId) {
            val safeSourceName = File(cacheFileName).name
            val srcFile = File(mediaCacheDir, safeSourceName)
            if (!SecurityValidators.isContainedInDirectory(mediaCacheDir, srcFile) || !srcFile.exists()) {
                throw IllegalArgumentException("Image file is no longer cached. Pick or tap it again.")
            }
            val safeFit = StickerPackBrowserProvider.normalizeFitMode(fitMode)
            val webpBytes = StickerPackBrowserProvider.convertStaticImageToStickerWebp(srcFile, safeFit)
            val validPackId = packId.takeIf { StickerStorage.isValidPackId(it) }
            val info = JSONObject()
                .put("tipo", "image")
                .put("ajuste", safeFit)
                .put("lado", 512)
                .put("isAnimated", false)
                .put("webpBytes", webpBytes.size)
                .put("oggBytes", 0)
                .put("source", "regular")
            val (saved, evicted) = synchronized(stickerStorage) {
                stickerStorage.save(
                    name = title.ifBlank { "Sticker" },
                    webpBytes = webpBytes,
                    oggBytes = ByteArray(0),
                    info = info,
                    packId = validPackId,
                ) to stickerStorage.lastEvictedCount
            }
            JSONObject().apply {
                put("ok", true)
                put("sticker", enrichStickerJson(saved.toJson()))
                put("evicted", evicted)
            }
        }
    }

    @JavascriptInterface
    fun cancelStickerImport() {
        activeStickerImportToken.getAndSet(null)?.set(true)
        activeStickerImportCall.getAndSet(null)?.cancel()
    }

    @JavascriptInterface
    fun importOnlineStickerPack(reqId: String, slug: String, targetPackId: String, targetPackName: String) {
        cancelStickerImport()
        val cancelled = AtomicBoolean(false)
        activeStickerImportToken.set(cancelled)
        runAsync(reqId) {
            try {
                val detail = stickerBrowser.getPackDetails(slug)
                val staticItems = detail.stickers.filter { !it.isAnimated }.take(StickerPackBrowserProvider.MAX_PACK_IMPORT_STICKERS)
                val skippedAnimated = maxOf(detail.totalAnimatedCount, detail.stickers.count { it.isAnimated })
                if (staticItems.isEmpty()) {
                    throw IllegalStateException("This pack only contains animated GIFs. Tap individual GIFs from Search to convert them.")
                }

                val remainingSlots = synchronized(stickerStorage) {
                    maxOf(0, StickerStorage.MAX_SAVED_STICKERS - stickerStorage.list().size)
                }
                if (remainingSlots <= 0) {
                    throw IllegalStateException("My Stickers is full (${StickerStorage.MAX_SAVED_STICKERS}). Delete some stickers before importing a pack.")
                }

                val pack = synchronized(stickerStorage) {
                    if (StickerStorage.isValidPackId(targetPackId)) {
                        stickerStorage.listPacks().firstOrNull { it.id == targetPackId }
                            ?: stickerStorage.createPack(targetPackName.ifBlank { detail.name })
                    } else {
                        stickerStorage.createPack(targetPackName.ifBlank { detail.name })
                    }
                }

                val toImport = staticItems.take(remainingSlots)
                var imported = 0
                var failed = 0
                var lastError = ""
                for ((idx, item) in toImport.withIndex()) {
                    if (cancelled.get()) break
                    emitEvent(
                        "packImportProgress",
                        JSONObject()
                            .put("slug", slug)
                            .put("packId", pack.id)
                            .put("packName", pack.name)
                            .put("current", idx + 1)
                            .put("total", toImport.size)
                            .put("imported", imported)
                            .put("failed", failed)
                            .put("skippedAnimated", skippedAnimated)
                            .put("phase", "Downloading ${idx + 1}/${toImport.size}…")
                    )
                    val tmpFile = File(mediaCacheDir, "pkimp_${UUID.randomUUID().toString().take(8)}.${item.type.ifBlank { "png" }}")
                    try {
                        stickerBrowser.downloadStickerToCache(item.imageUrl, tmpFile) { call ->
                            if (cancelled.get()) call.cancel()
                            else activeStickerImportCall.set(call)
                        }
                        if (cancelled.get()) break
                        val webpBytes = StickerPackBrowserProvider.convertStaticImageToStickerWebp(tmpFile, "ajustar")
                        val info = JSONObject()
                            .put("tipo", "image")
                            .put("ajuste", "ajustar")
                            .put("lado", 512)
                            .put("isAnimated", false)
                            .put("webpBytes", webpBytes.size)
                            .put("oggBytes", 0)
                            .put("source", "sticker_pack")
                            .put("packSlug", slug)
                        synchronized(stickerStorage) {
                            stickerStorage.save(
                                name = item.name,
                                webpBytes = webpBytes,
                                oggBytes = ByteArray(0),
                                info = info,
                                packId = pack.id,
                            )
                        }
                        imported++
                    } catch (e: Exception) {
                        if (cancelled.get()) break
                        failed++
                        lastError = e.message ?: "Failed"
                    } finally {
                        activeStickerImportCall.set(null)
                        tmpFile.delete()
                    }
                }

                JSONObject().apply {
                    put("ok", imported > 0 || cancelled.get())
                    put("cancelled", cancelled.get())
                    put("pack", pack.toJson())
                    put("imported", imported)
                    put("failed", failed)
                    put("skippedAnimated", skippedAnimated)
                    put("totalAttempted", toImport.size)
                    put("truncatedByCap", staticItems.size > toImport.size)
                    if (imported == 0 && !cancelled.get()) {
                        put("error", lastError.ifBlank { "Could not import stickers from this pack" })
                    }
                }
            } finally {
                activeStickerImportToken.compareAndSet(cancelled, null)
                activeStickerImportCall.set(null)
            }
        }
    }

    // --- Media Downloader (YouTube & Instagram Reels -> Gallery) ---

    @JavascriptInterface
    fun probeDownloadUrl(reqId: String, urlInput: String) {
        runAsync(reqId) {
            mediaDownloader.probeMedia(urlInput).toPublicJson()
        }
    }

    @JavascriptInterface
    fun cancelMediaDownload() {
        activeMediaDownloadToken.getAndSet(null)?.set(true)
        activeMediaDownloadCall.getAndSet(null)?.cancel()
    }

    @JavascriptInterface
    fun startMediaDownload(reqId: String, probeId: String, optionId: String) {
        cancelMediaDownload()
        val cancelled = AtomicBoolean(false)
        activeMediaDownloadToken.set(cancelled)
        runAsync(reqId) {
            val pair = mediaDownloader.getCachedOption(probeId, optionId)
                ?: throw IllegalArgumentException("Link info expired. Paste the link again.")
            val (probe, option) = pair
            try {
                val saved = mediaDownloader.downloadToGallery(
                    context = context,
                    platform = probe.platform,
                    option = option,
                    title = probe.title,
                    workDir = shareCacheDir,
                    onCallCreated = { call ->
                        if (cancelled.get()) call.cancel()
                        else activeMediaDownloadCall.set(call)
                    },
                    onProgress = { loaded, total, phase ->
                        emitEvent(
                            "mediaDownloadProgress",
                            JSONObject()
                                .put("probeId", probeId)
                                .put("optionId", optionId)
                                .put("loaded", loaded)
                                .put("total", total)
                                .put("phase", phase)
                        )
                    },
                    isCancelled = { cancelled.get() },
                )
                val downloadId = "dl_" + UUID.randomUUID().toString().replace("-", "").take(10)
                synchronized(downloadedFiles) {
                    downloadedFiles[downloadId] = saved.file to saved.mimeType
                }
                JSONObject().apply {
                    put("ok", true)
                    put("downloadId", downloadId)
                    put("displayName", saved.displayName)
                    put("folder", saved.folder)
                    put("mimeType", saved.mimeType)
                    put("sizeBytes", saved.sizeBytes)
                    put("kind", saved.kind)
                    put("title", probe.title)
                    put("platform", probe.platform)
                }
            } finally {
                activeMediaDownloadToken.compareAndSet(cancelled, null)
                activeMediaDownloadCall.set(null)
            }
        }
    }

    @JavascriptInterface
    fun shareDownloadedFile(reqId: String, downloadId: String) {
        runAsync(reqId) {
            val entry = synchronized(downloadedFiles) { downloadedFiles[downloadId] }
                ?: throw IllegalArgumentException("File is no longer available to share. It is still saved in your Gallery.")
            val (file, mime) = entry
            if (!SecurityValidators.isContainedInDirectory(shareCacheDir, file) || !file.exists()) {
                throw IllegalArgumentException("Cached share copy expired. Open it from your Gallery.")
            }
            val title = if (mime.startsWith("audio/")) "Share Audio (.m4a)" else "Share Video"
            mainHandler.post { onShareFileRequest(file, mime, title) }
            JSONObject().put("ok", true)
        }
    }

    private fun enrichStickerJson(obj: JSONObject): JSONObject {
        obj.put("webpUrl", "$ASSET_ORIGIN/stickers/${obj.getString("webpFile")}")
        val oggFile = obj.optString("oggFile", "")
        obj.put("oggUrl", if (oggFile.isNotBlank()) "$ASSET_ORIGIN/stickers/$oggFile" else "")
        return obj
    }
}
