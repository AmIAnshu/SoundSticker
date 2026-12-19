package com.soundsticker.app.providers

import com.soundsticker.app.security.SecurityValidators
import okhttp3.Call
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.net.URI
import java.net.URLEncoder
import java.util.concurrent.TimeUnit

data class MemeTemplate(
    val id: String,
    val name: String,
    val imageUrl: String,
    val keywords: List<String>,
    val source: String,
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("id", id)
        put("name", name)
        put("imageUrl", imageUrl)
        put("keywords", JSONArray(keywords))
        put("source", source)
    }
}

/**
 * Fetches public, no-key meme templates from api.memegen.link with api.imgflip.com fallback.
 * All image URLs are strictly validated with [SecurityValidators.isAllowedMemeImageUrl].
 */
class MemeTemplateProvider(
    private val http: OkHttpClient = defaultClient(),
) {
    companion object {
        private const val MEMEGEN_URL = "https://api.memegen.link/templates/"
        private const val IMGFLIP_URL = "https://api.imgflip.com/get_memes"
        private const val MAX_JSON_BYTES = 2L * 1024L * 1024L
        private const val MAX_RESULTS = 60

        fun defaultClient(): OkHttpClient = OkHttpClient.Builder()
            .connectTimeout(12, TimeUnit.SECONDS)
            .readTimeout(20, TimeUnit.SECONDS)
            .followRedirects(false)
            .followSslRedirects(false)
            .build()

        fun parseMemegenJson(rawJson: String): List<MemeTemplate> = try {
            val arr = JSONArray(rawJson)
            val out = mutableListOf<MemeTemplate>()
            for (i in 0 until minOf(arr.length(), MAX_RESULTS)) {
                val obj = arr.optJSONObject(i) ?: continue
                val id = obj.optString("id", "").trim()
                val name = obj.optString("name", "").trim()
                val blank = obj.optString("blank", "").trim()
                if (id.isEmpty() || name.isEmpty() || !SecurityValidators.isAllowedMemeImageUrl(blank)) continue
                val kwArr = obj.optJSONArray("keywords")
                val keywords = mutableListOf<String>()
                if (kwArr != null) {
                    for (k in 0 until minOf(kwArr.length(), 10)) {
                        kwArr.optString(k, "").trim().takeIf { it.isNotEmpty() }?.let { keywords.add(it) }
                    }
                }
                out.add(MemeTemplate(id, name, blank, keywords, "memegen"))
            }
            out
        } catch (_: Exception) {
            emptyList()
        }

        fun parseImgflipJson(rawJson: String, query: String = ""): List<MemeTemplate> {
            return try {
                val root = JSONObject(rawJson)
                if (!root.optBoolean("success", false)) return emptyList()
                val memes = root.optJSONObject("data")?.optJSONArray("memes") ?: return emptyList()
                val q = query.trim().lowercase()
                val out = mutableListOf<MemeTemplate>()
                for (i in 0 until memes.length()) {
                    val obj = memes.optJSONObject(i) ?: continue
                    val id = obj.optString("id", "").trim()
                    val name = obj.optString("name", "").trim()
                    val url = obj.optString("url", "").trim()
                    if (id.isEmpty() || name.isEmpty() || !SecurityValidators.isAllowedMemeImageUrl(url)) continue
                    if (q.isNotEmpty() && !name.lowercase().contains(q)) continue
                    out.add(MemeTemplate(id, name, url, emptyList(), "imgflip"))
                    if (out.size >= MAX_RESULTS) break
                }
                out
            } catch (_: Exception) {
                emptyList()
            }
        }
    }

    fun fetchTemplates(query: String = ""): List<MemeTemplate> {
        val q = query.trim().take(80)
        // Primary: api.memegen.link
        val primaryUrl = if (q.isNotEmpty()) {
            MEMEGEN_URL + "?filter=" + URLEncoder.encode(q, "UTF-8")
        } else {
            MEMEGEN_URL
        }
        try {
            val req = Request.Builder()
                .url(primaryUrl)
                .header("User-Agent", YouTubeProvider.CHROME_UA)
                .header("Accept", "application/json")
                .get()
                .build()
            http.newCall(req).execute().use { res ->
                if (res.isSuccessful) {
                    val body = res.peekBody(MAX_JSON_BYTES).string()
                    val parsed = parseMemegenJson(body)
                    if (parsed.isNotEmpty()) return parsed
                }
            }
        } catch (_: Exception) {
            // Fall through to imgflip fallback
        }

        // Fallback: api.imgflip.com
        val req = Request.Builder()
            .url(IMGFLIP_URL)
            .header("User-Agent", YouTubeProvider.CHROME_UA)
            .header("Accept", "application/json")
            .get()
            .build()
        http.newCall(req).execute().use { res ->
            if (!res.isSuccessful) throw IOException("Meme templates unavailable (HTTP ${res.code})")
            val body = res.peekBody(MAX_JSON_BYTES).string()
            return parseImgflipJson(body, q)
        }
    }

    /** Downloads an allowlisted meme image to [targetFile] with per-hop SSRF validation and 10 MB cap. */
    fun downloadImageToCache(
        url: String,
        targetFile: File,
        onCallCreated: (Call) -> Unit = {},
    ): Long {
        if (!SecurityValidators.isAllowedMemeImageUrl(url)) {
            throw SecurityException("Blocked untrusted meme image URL")
        }
        var currentUrl = url
        for (hop in 0..3) {
            if (!SecurityValidators.isAllowedMemeImageUrl(currentUrl)) {
                throw SecurityException("Blocked redirect to untrusted meme image host")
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
                    val loc = res.header("Location") ?: throw IOException("Image redirect missing Location header")
                    currentUrl = URI(currentUrl).resolve(loc).toString()
                    return@use
                }
                if (!res.isSuccessful) throw IOException("Failed to download meme image (HTTP ${res.code})")
                val body = res.body ?: throw IOException("Empty meme image response")
                val total = body.contentLength()
                if (total > SecurityValidators.MAX_MEME_IMAGE_BYTES) {
                    throw IOException("Meme image exceeds 10 MB safety limit")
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
                                if (loaded > SecurityValidators.MAX_MEME_IMAGE_BYTES) {
                                    throw IOException("Meme image exceeded 10 MB safety limit")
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
                    throw IOException("Downloaded meme image was empty")
                }
                return loaded
            }
        }
        throw IOException("Too many redirects downloading meme image")
    }
}
