package com.soundsticker.app.providers

import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.net.URI
import java.net.URLEncoder

data class MemeSoundItem(
    val id: String,
    val title: String,
    val audioUrl: String,
    val pageUrl: String
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("provider", "myinstants")
        put("id", id)
        put("title", title)
        put("audioUrl", audioUrl)
        put("pageUrl", pageUrl)
    }
}

class MyInstantsProvider(
    private val http: OkHttpClient = YouTubeProvider.defaultClient()
) {
    companion object {
        const val BASE_ORIGIN = "https://www.myinstants.com"
        private const val MAX_AUDIO_BYTES = 10L * 1024L * 1024L

        private val CARD_RE = Regex(
            """play\(\s*'(/media/sounds/[^']+\.mp3)'[\s\S]*?<a[^>]+href="(/en/instant/[^"]+)"[^>]*>([\s\S]*?)</a>""",
            RegexOption.IGNORE_CASE
        )

        fun decodeEntities(raw: String): String = raw
            .replace(Regex("<[^>]+>"), "")
            .replace("&amp;", "&")
            .replace("&quot;", "\"")
            .replace("&#39;", "'")
            .replace("&#x27;", "'")
            .replace("&lt;", "<")
            .replace("&gt;", ">")
            .replace(Regex("\\s+"), " ")
            .trim()

        fun isAllowedAudioUrl(url: String?): Boolean {
            if (url.isNullOrBlank()) return false
            return try {
                val uri = URI(url)
                uri.scheme == "https" &&
                    uri.host?.lowercase() == "www.myinstants.com" &&
                    (uri.path ?: "").startsWith("/media/sounds/") &&
                    !(uri.path ?: "").contains("..") &&
                    Regex("\\.(mp3|ogg|wav|m4a)$", RegexOption.IGNORE_CASE).containsMatchIn(uri.path ?: "")
            } catch (_: Exception) {
                false
            }
        }

        fun parseHtml(html: String, limit: Int = 24): List<MemeSoundItem> {
            val out = mutableListOf<MemeSoundItem>()
            val seen = HashSet<String>()
            for (m in CARD_RE.findAll(html)) {
                if (out.size >= limit) break
                val soundPath = m.groupValues[1]
                val pagePath = m.groupValues[2]
                val title = decodeEntities(m.groupValues[3]).ifBlank { "Meme Sound" }
                if (!soundPath.startsWith("/media/sounds/") || soundPath.contains("..")) continue
                val audioUrl = BASE_ORIGIN + soundPath
                if (!seen.add(audioUrl)) continue
                out.add(
                    MemeSoundItem(
                        id = soundPath.substringAfterLast('/').removeSuffix(".mp3"),
                        title = title,
                        audioUrl = audioUrl,
                        pageUrl = BASE_ORIGIN + pagePath
                    )
                )
            }
            return out
        }
    }

    fun search(query: String, limit: Int = 24): List<MemeSoundItem> {
        val q = query.trim()
        val url = if (q.isEmpty()) {
            "$BASE_ORIGIN/en/index/us/"
        } else {
            "$BASE_ORIGIN/en/search/?name=${URLEncoder.encode(q, "UTF-8")}"
        }
        val req = Request.Builder()
            .url(url)
            .header("User-Agent", YouTubeProvider.CHROME_UA)
            .header("Accept", "text/html")
            .get()
            .build()
        http.newCall(req).execute().use { res ->
            if (!res.isSuccessful) throw IOException("MyInstants search failed (HTTP ${res.code})")
            return parseHtml(res.body?.string() ?: "", limit)
        }
    }

    fun searchJson(query: String, limit: Int = 24): JSONObject {
        val items = search(query, limit)
        return JSONObject().apply {
            put("ok", true)
            put("items", JSONArray().apply { items.forEach { put(it.toJson()) } })
        }
    }

    fun downloadSoundToFile(audioUrl: String, targetFile: File): Long {
        if (!isAllowedAudioUrl(audioUrl)) {
            throw SecurityException("Blocked audio URL: not a valid MyInstants sound URL")
        }
        val req = Request.Builder()
            .url(audioUrl)
            .header("User-Agent", YouTubeProvider.CHROME_UA)
            .get()
            .build()
        http.newCall(req).execute().use { res ->
            if (!res.isSuccessful) throw IOException("Sound download failed (HTTP ${res.code})")
            val body = res.body ?: throw IOException("Empty audio response")
            targetFile.parentFile?.mkdirs()
            var total = 0L
            body.byteStream().use { input ->
                FileOutputStream(targetFile).use { out ->
                    val buf = ByteArray(32 * 1024)
                    while (true) {
                        val n = input.read(buf)
                        if (n == -1) break
                        total += n
                        if (total > MAX_AUDIO_BYTES) throw IOException("Audio exceeds 10 MB safety cap")
                        out.write(buf, 0, n)
                    }
                }
            }
            return total
        }
    }
}
