package com.soundsticker.app.providers

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.RectF
import android.os.Build
import com.soundsticker.app.security.SecurityValidators
import okhttp3.Call
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.net.URI
import java.net.URLEncoder
import java.util.concurrent.TimeUnit

data class OnlineStickerPackSummary(
    val slug: String,
    val name: String,
    val count: Int,
    val previews: List<String>,
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("slug", slug)
        put("name", name)
        put("count", count)
        put("previews", JSONArray(previews))
    }
}

data class OnlineStickerPackPage(
    val tag: String,
    val page: Int,
    val nextPage: Int?,
    val packs: List<OnlineStickerPackSummary>,
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("ok", true)
        put("tag", tag)
        put("page", page)
        put("nextPage", nextPage ?: JSONObject.NULL)
        put("packs", JSONArray().apply { packs.forEach { put(it.toJson()) } })
    }
}

data class OnlineStickerItem(
    val slug: String,
    val name: String,
    val imageUrl: String,
    val type: String,
    val isAnimated: Boolean,
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("slug", slug)
        put("name", name)
        put("imageUrl", imageUrl)
        put("type", type)
        put("isAnimated", isAnimated)
    }
}

data class OnlineStickerPackDetail(
    val slug: String,
    val name: String,
    val description: String,
    val count: Int,
    val stickers: List<OnlineStickerItem>,
    val totalAnimatedCount: Int = stickers.count { it.isAnimated },
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("ok", true)
        put("slug", slug)
        put("name", name)
        put("description", description)
        put("count", count)
        put("totalAnimatedCount", totalAnimatedCount)
        put("stickers", JSONArray().apply { stickers.forEach { put(it.toJson()) } })
    }
}

/**
 * Browses public sticker packs and stickers from stickerapi.sbs (CDN: cdn.stickers.gg).
 * Converts static downloaded images to WhatsApp-compliant 512x512 WebP <= 100 KB natively.
 */
class StickerPackBrowserProvider(
    private val http: OkHttpClient = defaultClient(),
) {
    companion object {
        const val MAX_PACK_IMPORT_STICKERS = StickerStorage.MAX_TRAY_STICKERS // 30
        private const val API_BASE = "https://stickerapi.sbs/api"
        private const val MAX_JSON_BYTES = 2L * 1024L * 1024L
        private const val STICKER_SIDE = 512
        private const val MAX_STILL_BYTES = 100_000
        private val SLUG_RE = Regex("^[a-zA-Z0-9_-]{1,80}$")
        private val QUALITY_STEPS = intArrayOf(90, 82, 74, 65, 56, 48, 40, 34, 30, 24)

        fun defaultClient(): OkHttpClient = OkHttpClient.Builder()
            .connectTimeout(12, TimeUnit.SECONDS)
            .readTimeout(25, TimeUnit.SECONDS)
            .followRedirects(false)
            .followSslRedirects(false)
            .build()

        fun isValidSlug(slug: String?): Boolean = !slug.isNullOrBlank() && SLUG_RE.matches(slug)

        /** Normalizes framing mode: "recortar" (fill/center-crop 1:1) or default "ajustar" (transparent pad fit). */
        fun normalizeFitMode(fitMode: String?): String =
            if (fitMode.equals("recortar", ignoreCase = true)) "recortar" else "ajustar"

        /** Sanitizes a browse/search tag into a safe lowercase slug (fallback: "trending"). */
        fun normalizePackTag(raw: String?): String {
            val cleaned = (raw ?: "")
                .lowercase()
                .replace(Regex("[^a-z0-9]+"), "-")
                .trim('-')
                .take(40)
                .trimEnd('-')
            return cleaned.ifEmpty { "trending" }
        }

        private fun inferType(explicitType: String, urlOrFile: String): String {
            val t = explicitType.trim().lowercase().trimStart('.')
            if (t.isNotEmpty() && t.length <= 6) return t
            val clean = urlOrFile.substringBefore('?').substringAfterLast('.', "").lowercase()
            return if (clean in setOf("png", "jpg", "jpeg", "webp", "gif")) clean else "png"
        }

        fun parsePacksPageJson(
            rawJson: String,
            fallbackTag: String = "trending",
            fallbackPage: Int = 1,
        ): OnlineStickerPackPage = try {
            val root = JSONObject(rawJson)
            val tag = root.optString("tag", fallbackTag).ifBlank { fallbackTag }
            val page = root.optInt("page", fallbackPage).coerceAtLeast(1)
            val nextPage = if (root.isNull("nextPage")) null else root.optInt("nextPage", -1).takeIf { it > 0 }
            val items = root.optJSONArray("items") ?: root.optJSONArray("packs") ?: JSONArray()
            val out = mutableListOf<OnlineStickerPackSummary>()
            for (i in 0 until items.length()) {
                val obj = items.optJSONObject(i) ?: continue
                val slug = obj.optString("slug", "").trim()
                val name = obj.optString("name", "").trim()
                if (!isValidSlug(slug) || name.isEmpty()) continue
                val previewsArr = obj.optJSONArray("previews")
                val previews = mutableListOf<String>()
                if (previewsArr != null) {
                    for (p in 0 until minOf(previewsArr.length(), 6)) {
                        val u = previewsArr.optString(p, "").trim()
                        if (SecurityValidators.isAllowedStickerCdnUrl(u)) previews.add(u)
                    }
                }
                val count = obj.optInt("count", previews.size).coerceAtLeast(0)
                out.add(OnlineStickerPackSummary(slug, name, count, previews))
            }
            OnlineStickerPackPage(tag, page, nextPage, out)
        } catch (_: Exception) {
            OnlineStickerPackPage(fallbackTag, fallbackPage, null, emptyList())
        }

        fun parseSearchJson(rawJson: String): List<OnlineStickerItem> = try {
            val root = JSONObject(rawJson)
            val items = root.optJSONArray("items") ?: JSONArray()
            val out = mutableListOf<OnlineStickerItem>()
            for (i in 0 until minOf(items.length(), 60)) {
                val obj = items.optJSONObject(i) ?: continue
                val image = obj.optString("image", "").trim()
                if (!SecurityValidators.isAllowedStickerCdnUrl(image)) continue
                val slug = obj.optString("slug", "").trim().ifBlank { image.substringAfterLast('/').substringBefore('?') }
                val name = obj.optString("name", "").trim().ifBlank { slug }
                val type = inferType(obj.optString("type", ""), image)
                out.add(
                    OnlineStickerItem(
                        slug = slug,
                        name = name,
                        imageUrl = image,
                        type = type,
                        isAnimated = type == "gif",
                    )
                )
            }
            out
        } catch (_: Exception) {
            emptyList()
        }

        fun parsePackDetailJson(rawJson: String): OnlineStickerPackDetail {
            val root = JSONObject(rawJson)
            val slug = root.optString("slug", "").trim()
            if (!isValidSlug(slug)) throw IOException("Invalid sticker pack response")
            val name = root.optString("name", "").trim().ifBlank { slug }
            val description = root.optString("description", "").trim()
            val stickersArr = root.optJSONArray("stickers") ?: JSONArray()
            val allValid = mutableListOf<OnlineStickerItem>()
            val scanLimit = minOf(stickersArr.length(), 150)
            for (i in 0 until scanLimit) {
                val obj = stickersArr.optJSONObject(i) ?: continue
                val image = obj.optString("image", "").trim()
                if (!SecurityValidators.isAllowedStickerCdnUrl(image)) continue
                val file = obj.optString("file", "").trim().ifBlank { image.substringAfterLast('/').substringBefore('?') }
                val cleanName = file.substringBeforeLast('.').replace('-', ' ').trim().ifBlank { "$name ${allValid.size + 1}" }
                val type = inferType(obj.optString("type", ""), file)
                allValid.add(
                    OnlineStickerItem(
                        slug = file,
                        name = cleanName.take(64),
                        imageUrl = image,
                        type = type,
                        isAnimated = type == "gif",
                    )
                )
            }
            val totalAnimatedCount = allValid.count { it.isAnimated }
            // Prioritize up to MAX_PACK_IMPORT_STICKERS static items so packs with leading GIFs
            // don't silently drop static stickers before WhatsApp tray import.
            val staticItems = allValid.filter { !it.isAnimated }.take(MAX_PACK_IMPORT_STICKERS)
            val out = if (allValid.size <= MAX_PACK_IMPORT_STICKERS) {
                allValid
            } else {
                val remaining = MAX_PACK_IMPORT_STICKERS - staticItems.size
                if (remaining > 0) {
                    staticItems + allValid.filter { it.isAnimated }.take(remaining)
                } else {
                    staticItems
                }
            }
            val totalCount = root.optInt("count", out.size).coerceAtLeast(out.size)
            return OnlineStickerPackDetail(slug, name, description, totalCount, out, totalAnimatedCount)
        }

        private fun decodeBitmapRespectingExif(inputFile: File): Bitmap {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                try {
                    val source = android.graphics.ImageDecoder.createSource(inputFile)
                    return android.graphics.ImageDecoder.decodeBitmap(source) { decoder, info, _ ->
                        decoder.allocator = android.graphics.ImageDecoder.ALLOCATOR_SOFTWARE
                        val maxDim = maxOf(info.size.width, info.size.height)
                        if (maxDim > STICKER_SIDE * 2) {
                            val scale = (STICKER_SIDE * 2).toFloat() / maxDim.toFloat()
                            decoder.setTargetSize(
                                maxOf(1, (info.size.width * scale).toInt()),
                                maxOf(1, (info.size.height * scale).toInt()),
                            )
                        }
                    }
                } catch (_: Exception) {
                    // Fall through to BitmapFactory
                }
            }
            val boundsOpts = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeFile(inputFile.absolutePath, boundsOpts)
            if (boundsOpts.outWidth <= 0 || boundsOpts.outHeight <= 0) {
                throw IOException("Could not decode image dimensions")
            }
            var sampleSize = 1
            val maxDim = maxOf(boundsOpts.outWidth, boundsOpts.outHeight)
            while (maxDim / sampleSize > STICKER_SIDE * 2) {
                sampleSize *= 2
            }
            val decodeOpts = BitmapFactory.Options().apply {
                inSampleSize = sampleSize
                inPreferredConfig = Bitmap.Config.ARGB_8888
            }
            return BitmapFactory.decodeFile(inputFile.absolutePath, decodeOpts)
                ?: throw IOException("Could not decode image")
        }

        /**
         * Decodes a static image file, frames it onto a transparent 512x512 canvas
         * ("ajustar" = fit/pad, "recortar" = fill/center-crop 1:1), and encodes it as a
         * still WebP strictly <= 100,000 bytes for WhatsApp tray packs.
         */
        fun convertStaticImageToStickerWebp(inputFile: File, fitMode: String = "ajustar"): ByteArray {
            if (!inputFile.exists() || inputFile.length() == 0L) {
                throw IOException("Image file is missing or empty")
            }
            val src = decodeBitmapRespectingExif(inputFile)
            val cropFill = normalizeFitMode(fitMode) == "recortar"

            val canvasBitmap = Bitmap.createBitmap(STICKER_SIDE, STICKER_SIDE, Bitmap.Config.ARGB_8888)
            try {
                val canvas = Canvas(canvasBitmap)
                val scale = if (cropFill) {
                    maxOf(
                        STICKER_SIDE.toFloat() / src.width.toFloat(),
                        STICKER_SIDE.toFloat() / src.height.toFloat(),
                    )
                } else {
                    minOf(
                        STICKER_SIDE.toFloat() / src.width.toFloat(),
                        STICKER_SIDE.toFloat() / src.height.toFloat(),
                    )
                }
                val drawW = src.width * scale
                val drawH = src.height * scale
                val left = (STICKER_SIDE - drawW) / 2f
                val top = (STICKER_SIDE - drawH) / 2f
                val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
                canvas.drawBitmap(src, null, RectF(left, top, left + drawW, top + drawH), paint)

                val format = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    Bitmap.CompressFormat.WEBP_LOSSY
                } else {
                    @Suppress("DEPRECATION")
                    Bitmap.CompressFormat.WEBP
                }

                var lastBytes = ByteArray(0)
                for (q in QUALITY_STEPS) {
                    val baos = ByteArrayOutputStream()
                    if (!canvasBitmap.compress(format, q, baos)) {
                        throw IOException("WebP encoder failed")
                    }
                    lastBytes = baos.toByteArray()
                    if (lastBytes.size in 1..MAX_STILL_BYTES && SecurityValidators.isValidWebpBytes(lastBytes, MAX_STILL_BYTES)) {
                        return lastBytes
                    }
                }
                throw IOException("Image could not be compressed under 100 KB for WhatsApp (${lastBytes.size / 1000} KB)")
            } finally {
                src.recycle()
                canvasBitmap.recycle()
            }
        }
    }

    private fun fetchApiJson(url: String): String {
        if (!SecurityValidators.isAllowedStickerApiUrl(url)) {
            throw SecurityException("Blocked untrusted sticker API URL")
        }
        val req = Request.Builder()
            .url(url)
            .header("User-Agent", YouTubeProvider.CHROME_UA)
            .header("Accept", "application/json")
            .get()
            .build()
        http.newCall(req).execute().use { res ->
            if (!res.isSuccessful) throw IOException("Sticker service returned HTTP ${res.code}")
            return res.peekBody(MAX_JSON_BYTES).string()
        }
    }

    fun listPacks(tag: String = "trending", page: Int = 1): OnlineStickerPackPage {
        val safeTag = normalizePackTag(tag)
        val safePage = page.coerceIn(1, 100)
        val url = "$API_BASE/packs?tag=$safeTag&page=$safePage"
        val firstPage = parsePacksPageJson(fetchApiJson(url), safeTag, safePage)

        // Multi-word tags (e.g. "cute-cat") often hit stickers.gg's unrelated fallback (nextPage == null).
        // Retry with the primary keyword and rank packs matching more query words first.
        if (safePage == 1 && safeTag.contains('-') && firstPage.nextPage == null) {
            val words = safeTag.split('-').filter { it.length >= 2 }
            val hasWordMatch = firstPage.packs.any { p ->
                val hay = "${p.name} ${p.slug}".lowercase()
                words.any { w -> hay.contains(w) }
            }
            if (words.size >= 2 && !hasWordMatch) {
                val retryTag = words.lastOrNull { it.length >= 3 } ?: words.last()
                val retryUrl = "$API_BASE/packs?tag=$retryTag&page=$safePage"
                val retryPage = parsePacksPageJson(fetchApiJson(retryUrl), retryTag, safePage)
                val ranked = retryPage.packs.sortedByDescending { p ->
                    val hay = "${p.name} ${p.slug}".lowercase()
                    words.count { w -> hay.contains(w) }
                }
                return retryPage.copy(tag = retryTag, packs = ranked)
            }
        }
        return firstPage
    }

    fun searchStickers(query: String): List<OnlineStickerItem> {
        val q = query.trim().take(80)
        if (q.isEmpty()) return emptyList()
        val enc = URLEncoder.encode(q, "UTF-8")
        return parseSearchJson(fetchApiJson("$API_BASE/search?q=$enc"))
    }

    fun getPackDetails(slug: String): OnlineStickerPackDetail {
        if (!isValidSlug(slug)) throw IllegalArgumentException("Invalid sticker pack slug")
        return parsePackDetailJson(fetchApiJson("$API_BASE/pack/$slug"))
    }

    /** Downloads a single sticker image strictly from cdn.stickers.gg with per-hop SSRF checks and 5 MB cap. */
    fun downloadStickerToCache(
        url: String,
        targetFile: File,
        onCallCreated: (Call) -> Unit = {},
    ): Long {
        if (!SecurityValidators.isAllowedStickerCdnUrl(url)) {
            throw SecurityException("Blocked untrusted sticker CDN URL")
        }
        var currentUrl = url
        for (hop in 0..3) {
            if (!SecurityValidators.isAllowedStickerCdnUrl(currentUrl)) {
                throw SecurityException("Blocked redirect outside sticker CDN")
            }
            val req = Request.Builder()
                .url(currentUrl)
                .header("User-Agent", YouTubeProvider.CHROME_UA)
                .get()
                .build()
            val call = http.newCall(req)
            onCallCreated(call)
            call.execute().use { res ->
                if (res.code in 301..308) {
                    val loc = res.header("Location") ?: throw IOException("Sticker redirect missing Location")
                    currentUrl = URI(currentUrl).resolve(loc).toString()
                    return@use
                }
                if (!res.isSuccessful) throw IOException("Failed to download sticker (HTTP ${res.code})")
                val body = res.body ?: throw IOException("Empty sticker image")
                val total = body.contentLength()
                if (total > SecurityValidators.MAX_STICKER_DOWNLOAD_BYTES) {
                    throw IOException("Sticker exceeds 5 MB safety limit")
                }
                targetFile.parentFile?.mkdirs()
                var loaded = 0L
                try {
                    body.byteStream().use { input ->
                        FileOutputStream(targetFile).use { out ->
                            val buf = ByteArray(32 * 1024)
                            while (true) {
                                val n = input.read(buf)
                                if (n == -1) break
                                loaded += n
                                if (loaded > SecurityValidators.MAX_STICKER_DOWNLOAD_BYTES) {
                                    throw IOException("Sticker exceeded 5 MB safety limit")
                                }
                                out.write(buf, 0, n)
                            }
                        }
                    }
                } catch (e: Exception) {
                    targetFile.delete()
                    throw e
                }
                if (loaded == 0L) {
                    targetFile.delete()
                    throw IOException("Downloaded sticker was empty")
                }
                return loaded
            }
        }
        throw IOException("Too many redirects downloading sticker")
    }
}
