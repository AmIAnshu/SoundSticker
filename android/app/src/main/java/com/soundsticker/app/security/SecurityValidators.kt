package com.soundsticker.app.security

import java.io.File
import java.net.URI

/**
 * Centralized defensive security validators for SoundSticker Android:
 * - WebView navigation & subresource origin lockdown (prevents JavascriptInterface hijacking)
 * - Outbound URL allowlists (prevents SSRF via YouTube/MyInstants redirects or forged payloads)
 * - Strict file upload/extension/magic-byte validation & canonical path containment
 * - WhatsApp target JID/phone & payload size validation
 */
object SecurityValidators {

    const val ASSET_HOST = "appassets.androidplatform.net"
    const val MAX_LOCAL_MEDIA_BYTES = 100L * 1024L * 1024L // 100 MB cap for picked/shared files
    const val MAX_DOWNLOAD_MEDIA_BYTES = 250L * 1024L * 1024L // 250 MB safety cap for Downloader tab only
    const val MAX_MEME_IMAGE_BYTES = 10L * 1024L * 1024L   // 10 MB cap for downloaded meme templates
    const val MAX_STICKER_DOWNLOAD_BYTES = 5L * 1024L * 1024L // 5 MB cap for downloaded online stickers
    const val MAX_STICKER_BYTES = 1_048_576               // 1 MB hard WhatsApp sticker cap
    const val MAX_AUDIO_BYTES = 1_048_576                 // 1 MB hard WhatsApp audio sticker cap
    const val MAX_SHARE_WEBP_BYTES = 2 * 1024 * 1024      // 2 MB cap for share intent
    const val MAX_BASE64_STICKER_CHARS = 2_800_000        // ~2 MB decoded upper bound
    const val MAX_CLIPBOARD_CHARS = 2048                  // Cap clipboard reads to URL/search bounds

    private val ALLOWED_WEBVIEW_THUMB_HOSTS = setOf(
        "i.ytimg.com",
        "yt3.ggpht.com",
        "lh3.googleusercontent.com",
        "api.memegen.link",
        "i.imgflip.com",
        "cdn.stickers.gg",
    )

    private val ALLOWED_MEME_IMAGE_HOSTS = setOf(
        "api.memegen.link",
        "i.imgflip.com",
    )

    private const val STICKER_API_HOST = "stickerapi.sbs"
    private const val STICKER_CDN_HOST = "cdn.stickers.gg"

    private val ALLOWED_MEDIA_EXTENSIONS = setOf(
        "mp4", "webm", "mov", "mkv", "3gp", "m4v",
        "gif", "webp", "png", "jpg", "jpeg",
        "mp3", "m4a", "ogg", "wav", "aac", "opus",
    )

    private val PHONE_TARGET_RE = Regex("^[1-9][0-9]{6,14}$")
    private val JID_TARGET_RE = Regex("^[1-9][0-9]{6,14}@s\\.whatsapp\\.net$")
    private val WA_MEDIA_HOST_RE = Regex("^[a-z0-9-]+(\\.[a-z0-9-]+)*\\.(whatsapp\\.net|whatsapp\\.com|fbcdn\\.net)$")
    private val GOOGLEVIDEO_HOST_RE = Regex("^[a-z0-9-]+(\\.[a-z0-9-]+)*\\.googlevideo\\.com$")
    private val IG_MEDIA_HOST_RE = Regex("^[a-z0-9-]+(\\.[a-z0-9-]+)*\\.(cdninstagram\\.com|fbcdn\\.net)$")
    private val IG_PAGE_HOSTS = setOf("instagram.com", "www.instagram.com", "m.instagram.com", "instagr.am", "www.instagr.am")
    private val UPDATE_CDN_HOSTS = setOf("objects.githubusercontent.com", "release-assets.githubusercontent.com")
    private const val UPDATE_RELEASE_DOWNLOAD_PREFIX = "/AmIAnshu/SoundSticker/releases/download/"
    const val MAX_UPDATE_APK_BYTES = 30L * 1024L * 1024L

    /** Only our local appassets Studio entry page may ever be navigated to inside the privileged WebView. */
    fun isAllowedWebViewNavigation(url: String?): Boolean {
        if (url.isNullOrBlank()) return false
        return try {
            val uri = URI(url)
            uri.scheme.equals("https", ignoreCase = true) &&
                uri.host.equals(ASSET_HOST, ignoreCase = true) &&
                uri.userInfo == null &&
                (uri.path ?: "").startsWith("/assets/studio/")
        } catch (_: Exception) {
            false
        }
    }

    /** Subresources inside Studio WebView may only load from appassets or read-only YouTube thumbnail CDNs. */
    fun isAllowedWebViewSubresource(url: String?): Boolean {
        if (url.isNullOrBlank()) return false
        if (url.startsWith("blob:", ignoreCase = true) || url.startsWith("data:", ignoreCase = true)) {
            return true
        }
        return try {
            val uri = URI(url)
            val scheme = uri.scheme?.lowercase() ?: return false
            val host = uri.host?.lowercase() ?: return false
            if (scheme != "https" || uri.userInfo != null) return false
            host == ASSET_HOST || host in ALLOWED_WEBVIEW_THUMB_HOSTS
        } catch (_: Exception) {
            false
        }
    }

    /** Strictly validates YouTube direct video stream URLs against SSRF (must be HTTPS googlevideo.com subdomains). */
    fun isAllowedVideoStreamUrl(url: String?): Boolean {
        if (url.isNullOrBlank() || url.length > 4096) return false
        return try {
            val uri = URI(url)
            val scheme = uri.scheme?.lowercase() ?: return false
            val host = uri.host?.lowercase() ?: return false
            if (scheme != "https" || uri.userInfo != null) return false
            if (uri.port != -1 && uri.port != 443) return false
            GOOGLEVIDEO_HOST_RE.matches(host)
        } catch (_: Exception) {
            false
        }
    }

    /** Validates WhatsApp MMS upload hostnames returned in media_conn IQ. */
    fun isAllowedWhatsAppMediaHost(host: String?): Boolean {
        if (host.isNullOrBlank() || host.length > 253) return false
        return WA_MEDIA_HOST_RE.matches(host.trim().lowercase())
    }

    /** Strictly validates Instagram page/share URLs (blocks SSRF on share-link redirects). */
    fun isAllowedInstagramPageUrl(url: String?): Boolean {
        if (url.isNullOrBlank() || url.length > 2048) return false
        return try {
            val uri = URI(url)
            val scheme = uri.scheme?.lowercase() ?: return false
            val host = uri.host?.lowercase() ?: return false
            scheme == "https" && uri.userInfo == null && (uri.port == -1 || uri.port == 443) && host in IG_PAGE_HOSTS
        } catch (_: Exception) {
            false
        }
    }

    /** Strictly validates Instagram CDN MP4 stream URLs against SSRF (must be HTTPS cdninstagram.com or fbcdn.net). */
    fun isAllowedInstagramMediaUrl(url: String?): Boolean {
        if (url.isNullOrBlank() || url.length > 4096) return false
        return try {
            val uri = URI(url)
            val scheme = uri.scheme?.lowercase() ?: return false
            val host = uri.host?.lowercase() ?: return false
            if (scheme != "https" || uri.userInfo != null) return false
            if (uri.port != -1 && uri.port != 443) return false
            IG_MEDIA_HOST_RE.matches(host)
        } catch (_: Exception) {
            false
        }
    }

    private fun isAllowedExactHttpsHost(url: String?, allowedHosts: Set<String>, maxLen: Int = 2048): Boolean {
        if (url.isNullOrBlank() || url.length > maxLen) return false
        return try {
            val uri = URI(url)
            val scheme = uri.scheme?.lowercase() ?: return false
            val host = uri.host?.lowercase() ?: return false
            scheme == "https" && uri.userInfo == null && (uri.port == -1 || uri.port == 443) && host in allowedHosts
        } catch (_: Exception) {
            false
        }
    }

    /** Strictly validates meme template image URLs (HTTPS-only memegen.link or imgflip CDN). */
    fun isAllowedMemeImageUrl(url: String?): Boolean =
        isAllowedExactHttpsHost(url, ALLOWED_MEME_IMAGE_HOSTS)

    /** Strictly validates Sticker API endpoints (HTTPS-only stickerapi.sbs). */
    fun isAllowedStickerApiUrl(url: String?): Boolean =
        isAllowedExactHttpsHost(url, setOf(STICKER_API_HOST))

    /** Strictly validates Sticker image CDN URLs (HTTPS-only cdn.stickers.gg). */
    fun isAllowedStickerCdnUrl(url: String?): Boolean =
        isAllowedExactHttpsHost(url, setOf(STICKER_CDN_HOST))

    /** Sanitizes a filename extension against a strict media allowlist (blocks html/svg/js/apk/traversal). */
    fun sanitizeMediaExtension(displayName: String?, mimeType: String?): String {
        val cleanName = (displayName ?: "").substringAfterLast('/').substringAfterLast('\\')
        val rawExt = if (cleanName.contains('.')) {
            cleanName.substringAfterLast('.', "").lowercase().replace(Regex("[^a-z0-9]"), "")
        } else ""
        if (rawExt in ALLOWED_MEDIA_EXTENSIONS) return rawExt

        val mime = (mimeType ?: "").lowercase()
        return when {
            mime.contains("mp4") -> "mp4"
            mime.contains("webm") -> "webm"
            mime.contains("quicktime") -> "mov"
            mime.contains("matroska") -> "mkv"
            mime.contains("3gpp") -> "3gp"
            mime.contains("gif") -> "gif"
            mime.contains("webp") -> "webp"
            mime.contains("png") -> "png"
            mime.contains("jpeg") || mime.contains("jpg") -> "jpg"
            mime.contains("mpeg") -> "mp3"
            mime.contains("ogg") -> "ogg"
            mime.contains("wav") -> "wav"
            mime.contains("aac") || mime.contains("m4a") -> "m4a"
            else -> "mp4"
        }
    }

    /** Verifies RIFF....WEBP magic header and safe byte range. */
    fun isValidWebpBytes(bytes: ByteArray, maxBytes: Int = MAX_STICKER_BYTES): Boolean {
        if (bytes.size < 12 || bytes.size > maxBytes) return false
        return bytes[0] == 'R'.code.toByte() &&
            bytes[1] == 'I'.code.toByte() &&
            bytes[2] == 'F'.code.toByte() &&
            bytes[3] == 'F'.code.toByte() &&
            bytes[8] == 'W'.code.toByte() &&
            bytes[9] == 'E'.code.toByte() &&
            bytes[10] == 'B'.code.toByte() &&
            bytes[11] == 'P'.code.toByte()
    }

    /** Strictly validates GitHub Release APK download & CDN redirect URLs against SSRF or third-party spoofing. */
    fun isAllowedUpdateApkUrl(url: String?): Boolean {
        if (url.isNullOrBlank() || url.length > 2048) return false
        return try {
            val uri = URI(url)
            val scheme = uri.scheme?.lowercase() ?: return false
            val host = uri.host?.lowercase() ?: return false
            if (scheme != "https" || uri.userInfo != null) return false
            if (uri.port != -1 && uri.port != 443) return false
            val path = uri.path ?: ""
            when {
                host == "github.com" ->
                    path.startsWith(UPDATE_RELEASE_DOWNLOAD_PREFIX) &&
                        !path.contains("..") &&
                        path.lowercase().endsWith(".apk")
                host in UPDATE_CDN_HOSTS -> true
                else -> false
            }
        } catch (_: Exception) {
            false
        }
    }

    /** Verifies APK ZIP container local-file magic bytes (`PK\x03\x04`). */
    fun isValidApkMagic(bytes: ByteArray): Boolean =
        bytes.size >= 4 &&
            bytes[0] == 0x50.toByte() &&
            bytes[1] == 0x4B.toByte() &&
            bytes[2] == 0x03.toByte() &&
            bytes[3] == 0x04.toByte()

    /** Verifies OggS magic header and safe byte range. */
    fun isValidOggBytes(bytes: ByteArray, maxBytes: Int = MAX_AUDIO_BYTES): Boolean {
        if (bytes.size < 27 || bytes.size > maxBytes) return false
        return bytes[0] == 'O'.code.toByte() &&
            bytes[1] == 'g'.code.toByte() &&
            bytes[2] == 'g'.code.toByte() &&
            bytes[3] == 'S'.code.toByte()
    }

    /** Validates WhatsApp destination ("self", international digits 7-15, or valid @s.whatsapp.net JID). */
    fun isValidWhatsAppTarget(target: String?): Boolean {
        val t = target?.trim().orEmpty()
        if (t.isEmpty() || t.equals("self", ignoreCase = true)) return true
        if (JID_TARGET_RE.matches(t)) return true
        val digits = t.replace(Regex("[\\s+\\-()]"), "")
        return PHONE_TARGET_RE.matches(digits)
    }

    /** Canonical path traversal containment check. */
    fun isContainedInDirectory(baseDir: File, candidate: File): Boolean {
        return try {
            val basePath = baseDir.canonicalFile.toPath()
            val childPath = candidate.canonicalFile.toPath()
            childPath.startsWith(basePath) && childPath != basePath
        } catch (_: Exception) {
            false
        }
    }

    /** Strips control characters, trims whitespace, and caps clipboard text length. */
    fun sanitizeClipboardText(raw: CharSequence?): String {
        if (raw == null) return ""
        val sb = StringBuilder()
        val scanLimit = minOf(raw.length, MAX_CLIPBOARD_CHARS * 2)
        for (i in 0 until scanLimit) {
            val ch = raw[i]
            val code = ch.code
            if (code < 0x20 || code == 0x7F) {
                if ((ch == '\n' || ch == '\r' || ch == '\t') && sb.isNotEmpty()) sb.append(' ')
                continue
            }
            if (sb.isEmpty() && ch.isWhitespace()) continue
            sb.append(ch)
            if (sb.length >= MAX_CLIPBOARD_CHARS) break
        }
        return sb.toString().trimEnd().take(MAX_CLIPBOARD_CHARS)
    }
}
