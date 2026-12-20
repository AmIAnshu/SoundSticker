package com.soundsticker.app.providers

import com.soundsticker.app.security.SecurityValidators
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.Base64
import java.util.UUID

data class SavedSticker(
    val id: String,
    val name: String,
    val createdAt: Long,
    val webpFile: String,
    val oggFile: String,
    val info: JSONObject,
    val packId: String = ""
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("id", id)
        put("name", name)
        put("createdAt", createdAt)
        put("webpFile", webpFile)
        put("oggFile", oggFile)
        put("info", info)
        put("packId", packId)
    }
}

/** A user-made group of saved stickers ("XXX"), used to filter My Stickers and bulk-send one pack. */
data class StickerPack(val id: String, val name: String, val createdAt: Long) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("id", id)
        put("name", name)
        put("createdAt", createdAt)
    }
}

/**
 * Local file-backed repository for created SoundStickers (.webp + .ogg + index.json + pack_meta.json).
 * Tracks `packVersion` (`image_data_version`) so WhatsApp automatically refreshes the pack when stickers change.
 */
class StickerStorage(private val rootDir: File) {
    private val stickersDir = File(rootDir, "stickers")
    private val indexFile = File(stickersDir, "index.json")
    private val metaFile = File(stickersDir, "pack_meta.json")
    private val packsFile = File(stickersDir, "packs.json")

    companion object {
        const val PACK_ID = "soundsticker_animated_pack_1"
        const val PACK_ID_STATIC = "soundsticker_static_pack_1"
        const val DEFAULT_PACK_NAME = "SoundSticker Pack"
        const val DEFAULT_STATIC_PACK_NAME = "SoundSticker Photos"
        const val DEFAULT_PUBLISHER = "SoundSticker"
        const val MAX_SAVED_STICKERS = 100
        const val MAX_PACKS = 20
        const val MIN_TRAY_STICKERS = 3
        const val MAX_TRAY_STICKERS = 30
        const val MAX_TRAY_WEBP_BYTES = 500_000L
        const val MAX_TRAY_STILL_WEBP_BYTES = 100_000L
        const val MAX_TRAY_SOUND_BYTES = 262_144L // Official WhatsApp Sticker Sounds 256 KB cap
        const val MAX_TRAY_SOUND_SECONDS = 10.5
        const val MAX_PACK_NAME_LENGTH = 40
        private val PACK_ID_REGEX = Regex("^pk_[a-f0-9]{12}$")
        private val STICKER_ID_REGEX = Regex("^stk_[a-f0-9]{12}$")

        fun isValidPackId(id: String?): Boolean = id != null && PACK_ID_REGEX.matches(id)
        fun isValidStickerId(id: String?): Boolean = id != null && STICKER_ID_REGEX.matches(id)

        fun sanitizePackName(raw: String?): String =
            (raw ?: "").filter { !it.isISOControl() }.replace(Regex("\\s+"), " ").trim().take(MAX_PACK_NAME_LENGTH).trim()
    }

    // --- User sticker packs (one pack per sticker, or none) ---

    @Synchronized
    fun listPacks(): List<StickerPack> {
        if (!packsFile.exists()) return emptyList()
        return try {
            val arr = JSONArray(packsFile.readText())
            val out = mutableListOf<StickerPack>()
            for (i in 0 until arr.length()) {
                val obj = arr.optJSONObject(i) ?: continue
                val id = obj.optString("id", "")
                val name = sanitizePackName(obj.optString("name", ""))
                if (!isValidPackId(id) || name.isEmpty() || out.any { it.id == id }) continue
                out.add(StickerPack(id, name, obj.optLong("createdAt", 0L)))
            }
            out
        } catch (_: Exception) {
            emptyList()
        }
    }

    @Synchronized
    fun createPack(rawName: String): StickerPack {
        val name = sanitizePackName(rawName)
        require(name.isNotEmpty()) { "Pack name can't be empty" }
        val packs = listPacks()
        packs.firstOrNull { it.name.equals(name, ignoreCase = true) }?.let { return it }
        require(packs.size < MAX_PACKS) { "You can have up to $MAX_PACKS packs" }
        val pack = StickerPack(
            id = "pk_" + UUID.randomUUID().toString().replace("-", "").take(12),
            name = name,
            createdAt = System.currentTimeMillis()
        )
        writePacks(packs + pack)
        return pack
    }

    @Synchronized
    fun renamePack(id: String, rawName: String): StickerPack {
        val name = sanitizePackName(rawName)
        require(name.isNotEmpty()) { "Pack name can't be empty" }
        val packs = listPacks()
        val target = packs.firstOrNull { it.id == id } ?: throw IllegalArgumentException("Pack not found")
        require(packs.none { it.id != id && it.name.equals(name, ignoreCase = true) }) { "A pack with that name already exists" }
        val renamed = target.copy(name = name)
        writePacks(packs.map { if (it.id == id) renamed else it })
        return renamed
    }

    /** Removes the pack only; its stickers stay in the library with no pack. */
    @Synchronized
    fun deletePack(id: String): Boolean {
        val packs = listPacks()
        if (packs.none { it.id == id }) return false
        writePacks(packs.filter { it.id != id })
        writeIndex(list()) // list() maps the now-unknown packId to ""
        return true
    }

    @Synchronized
    fun setStickerPack(stickerId: String, packId: String): Boolean {
        require(packId.isEmpty() || listPacks().any { it.id == packId }) { "Pack not found" }
        val items = list().toMutableList()
        val idx = items.indexOfFirst { it.id == stickerId }
        if (idx < 0) return false
        items[idx] = items[idx].copy(packId = packId)
        writeIndex(items)
        return true
    }

    private fun writePacks(packs: List<StickerPack>) {
        stickersDir.mkdirs()
        val arr = JSONArray()
        packs.forEach { arr.put(it.toJson()) }
        packsFile.writeText(arr.toString())
    }

    @Synchronized
    fun getPackMeta(): Triple<String, String, Int> {
        if (!metaFile.exists()) return Triple(DEFAULT_PACK_NAME, DEFAULT_PUBLISHER, 1)
        return try {
            val obj = JSONObject(metaFile.readText())
            Triple(
                obj.optString("name", DEFAULT_PACK_NAME).ifBlank { DEFAULT_PACK_NAME },
                obj.optString("publisher", DEFAULT_PUBLISHER).ifBlank { DEFAULT_PUBLISHER },
                maxOf(1, obj.optInt("version", 1))
            )
        } catch (_: Exception) {
            Triple(DEFAULT_PACK_NAME, DEFAULT_PUBLISHER, 1)
        }
    }

    @Synchronized
    fun updatePackMeta(packName: String?, publisher: String?, bumpVersion: Boolean = true): Int {
        val (curName, curPub, curVer) = getPackMeta()
        val newName = packName?.trim()?.take(128)?.ifBlank { curName } ?: curName
        val newPub = publisher?.trim()?.take(128)?.ifBlank { curPub } ?: curPub
        val newVer = if (bumpVersion) curVer + 1 else curVer
        stickersDir.mkdirs()
        metaFile.writeText(
            JSONObject().apply {
                put("name", newName)
                put("publisher", newPub)
                put("version", newVer)
            }.toString()
        )
        return newVer
    }

    /** How many old (pack-less) stickers the last save() removed to stay under the cap. */
    @Volatile
    var lastEvictedCount: Int = 0
        private set

    @Synchronized
    fun save(
        name: String,
        webpBytes: ByteArray,
        oggBytes: ByteArray,
        info: JSONObject,
        packName: String? = null,
        publisher: String? = null,
        packId: String? = null
    ): SavedSticker {
        stickersDir.mkdirs()
        lastEvictedCount = 0
        val existing = list().toMutableList()
        // Bounded storage: when full, the oldest sticker that is NOT in a pack makes room.
        // Stickers in packs are never removed automatically.
        if (existing.size >= MAX_SAVED_STICKERS && existing.none { it.packId.isBlank() }) {
            throw IllegalStateException("My Stickers is full ($MAX_SAVED_STICKERS). Delete a sticker to make room.")
        }
        val id = "stk_" + UUID.randomUUID().toString().replace("-", "").take(12)
        val webpName = "$id.webp"
        val oggName = "$id.ogg"

        File(stickersDir, webpName).writeBytes(webpBytes)
        if (oggBytes.isNotEmpty()) {
            File(stickersDir, oggName).writeBytes(oggBytes)
        }

        val item = SavedSticker(
            id = id,
            name = name.trim().ifBlank { "Sound Sticker" }.take(80),
            createdAt = System.currentTimeMillis(),
            webpFile = webpName,
            oggFile = if (oggBytes.isNotEmpty()) oggName else "",
            info = info,
            packId = packId?.takeIf { p -> listPacks().any { it.id == p } } ?: ""
        )
        existing.add(0, item)
        while (existing.size > MAX_SAVED_STICKERS) {
            val idx = existing.indexOfLast { it.packId.isBlank() && it.id != item.id }
            if (idx < 0) break
            val removed = existing.removeAt(idx)
            File(stickersDir, removed.webpFile).delete()
            if (removed.oggFile.isNotBlank()) File(stickersDir, removed.oggFile).delete()
            lastEvictedCount++
        }
        writeIndex(existing)
        updatePackMeta(packName, publisher, bumpVersion = true)
        return item
    }

    @Synchronized
    fun list(): List<SavedSticker> {
        if (!indexFile.exists()) return emptyList()
        val packIds = listPacks().map { it.id }.toSet()
        return try {
            val arr = JSONArray(indexFile.readText())
            val out = mutableListOf<SavedSticker>()
            for (i in 0 until arr.length()) {
                val obj = arr.optJSONObject(i) ?: continue
                val id = obj.optString("id", "")
                val webp = obj.optString("webpFile", "")
                val ogg = obj.optString("oggFile", "")
                if (id.isBlank() || webp.isBlank() || !File(stickersDir, webp).exists()) continue
                out.add(
                    SavedSticker(
                        id = id,
                        name = obj.optString("name", "Sound Sticker"),
                        createdAt = obj.optLong("createdAt", 0L),
                        webpFile = webp,
                        oggFile = if (ogg.isNotBlank() && File(stickersDir, ogg).exists()) ogg else "",
                        info = obj.optJSONObject("info") ?: JSONObject(),
                        packId = obj.optString("packId", "").takeIf { it in packIds } ?: ""
                    )
                )
            }
            out
        } catch (_: Exception) {
            emptyList()
        }
    }

    /** Stickers for one WhatsApp tray pack and whether that pack is animated. */
    data class TraySet(val stickers: List<SavedSticker>, val animated: Boolean)

    /**
     * Stickers WhatsApp accepts in a tray pack: 512x512 WebP, animated <= 500 KB or still <= 100 KB,
     * newest first, max 30. WhatsApp rejects a pack that mixes animated and still stickers, so a pack
     * uses one kind only: the library pack ([packId] null) is always animated (its starter padding is
     * animated); a user pack uses whichever kind it has more of.
     */
    @Synchronized
    fun traySet(packId: String? = null): TraySet {
        val eligible = list().filter { item ->
            (packId == null || item.packId == packId) && item.info.optInt("lado", 512) == 512
        }.mapNotNull { item ->
            val f = findWebpByFileName(item.webpFile) ?: return@mapNotNull null
            val anim = isAnimatedWebp(f)
            val max = if (anim) MAX_TRAY_WEBP_BYTES else MAX_TRAY_STILL_WEBP_BYTES
            if (f.length() in 1..max) item to anim else null
        }
        val animatedCount = eligible.count { it.second }
        val animated = packId == null || animatedCount >= eligible.size - animatedCount
        return TraySet(eligible.filter { it.second == animated }.map { it.first }.take(MAX_TRAY_STICKERS), animated)
    }

    fun trayStickers(packId: String? = null): List<SavedSticker> = traySet(packId).stickers

    /** Static 512x512 WebP stickers (<= 100 KB) eligible for the default static WhatsApp tray pack. */
    @Synchronized
    fun trayStaticStickers(): List<SavedSticker> = list().filter { item ->
        item.info.optInt("lado", 512) == 512
    }.mapNotNull { item ->
        val f = findWebpByFileName(item.webpFile) ?: return@mapNotNull null
        if (!isAnimatedWebp(f) && f.length() in 1..MAX_TRAY_STILL_WEBP_BYTES) item else null
    }.take(MAX_TRAY_STICKERS)

    /**
     * Returns the WhatsApp-compliant `.opus` filename for [item]'s sound, or `""` if silent or
     * ineligible (WhatsApp rejects the entire pack if any sound exceeds 256 KB, > 10s, or isn't valid Ogg/Opus).
     */
    @Synchronized
    fun traySoundFileName(item: SavedSticker): String {
        if (item.oggFile.isBlank()) return ""
        val dur = item.info.optDouble("duracionAudio", 0.0)
        if (dur > MAX_TRAY_SOUND_SECONDS) return ""
        val f = findSoundByFileName(item.oggFile) ?: return ""
        if (f.length() !in 1..MAX_TRAY_SOUND_BYTES) return ""
        if (!isValidOggHeader(f)) return ""
        val base = File(item.oggFile).name
            .removeSuffix(".ogg")
            .removeSuffix(".OGG")
            .removeSuffix(".opus")
            .removeSuffix(".OPUS")
        if (base.isBlank() || base.contains("..") || base.length > 120) return ""
        return "$base.opus"
    }

    private fun isValidOggHeader(f: File): Boolean = try {
        val head = ByteArray(4)
        f.inputStream().use { it.read(head) } == 4 &&
            head[0] == 'O'.code.toByte() && head[1] == 'g'.code.toByte() &&
            head[2] == 'g'.code.toByte() && head[3] == 'S'.code.toByte()
    } catch (_: Exception) {
        false
    }

    /** True when the WebP has a VP8X header with the animation flag set. */
    private fun isAnimatedWebp(f: File): Boolean = try {
        val head = ByteArray(21)
        val n = f.inputStream().use { it.read(head) }
        n == 21 && String(head, 12, 4, Charsets.US_ASCII) == "VP8X" && (head[20].toInt() and 0x02) != 0
    } catch (_: Exception) {
        false
    }

    /** Changes whenever the pack's name, sticker set, or attached sounds change, so WhatsApp refreshes its cache. */
    fun trayVersion(pack: StickerPack, stickers: List<SavedSticker>): String =
        (pack.name + "|" + stickers.joinToString(",") { "${it.id}:${traySoundFileName(it)}" })
            .hashCode().toUInt().toString()

    /** Cache-busting version for default animated/static packs including attached sounds. */
    fun trayVersionForDefault(packName: String, baseVersion: Int, stickers: List<SavedSticker>): String =
        ("$packName|$baseVersion|" + stickers.joinToString(",") { "${it.id}:${traySoundFileName(it)}" })
            .hashCode().toUInt().toString()

    @Synchronized
    fun findWebpByFileName(fileName: String): File? {
        val safeName = File(fileName).name
        if (!safeName.endsWith(".webp", true) || safeName.contains("..")) return null
        val f = File(stickersDir, safeName)
        if (!SecurityValidators.isContainedInDirectory(stickersDir, f)) return null
        return if (f.exists() && f.length() > 0) f else null
    }

    /**
     * Resolves a sticker's Ogg/Opus sound file safely inside [stickersDir].
     * Transparently maps WhatsApp-requested `stk_xxx.opus` aliases to on-disk `stk_xxx.ogg` files.
     */
    @Synchronized
    fun findSoundByFileName(fileName: String): File? {
        if (fileName.length > 128 || fileName.contains('/') || fileName.contains('\\') || fileName.contains("..")) return null
        val safeName = File(fileName).name
        val isOpus = safeName.endsWith(".opus", true)
        val isOgg = safeName.endsWith(".ogg", true)
        if (!isOpus && !isOgg) return null
        val direct = File(stickersDir, safeName)
        if (SecurityValidators.isContainedInDirectory(stickersDir, direct) && direct.exists() && direct.length() > 0) {
            return direct
        }
        if (isOpus) {
            val oggAlias = File(stickersDir, safeName.dropLast(5) + ".ogg")
            if (SecurityValidators.isContainedInDirectory(stickersDir, oggAlias) && oggAlias.exists() && oggAlias.length() > 0) {
                return oggAlias
            }
        }
        return null
    }

    @Synchronized
    fun readPayloadBase64(id: String): Triple<String, String, JSONObject>? {
        val item = list().firstOrNull { it.id == id } ?: return null
        val webpFile = File(stickersDir, item.webpFile)
        if (!webpFile.exists()) return null
        val enc = Base64.getEncoder()
        val oggB64 = if (item.oggFile.isNotBlank()) {
            val f = File(stickersDir, item.oggFile)
            if (f.exists()) enc.encodeToString(f.readBytes()) else ""
        } else ""
        return Triple(enc.encodeToString(webpFile.readBytes()), oggB64, item.info)
    }

    @Synchronized
    fun getStickerFiles(id: String): Pair<File, File?>? {
        val item = list().firstOrNull { it.id == id } ?: return null
        val webpFile = File(stickersDir, item.webpFile)
        if (!webpFile.exists()) return null
        val oggFile = if (item.oggFile.isNotBlank()) File(stickersDir, item.oggFile).takeIf { it.exists() } else null
        return webpFile to oggFile
    }

    @Synchronized
    fun delete(id: String): Boolean {
        val existing = list()
        val target = existing.firstOrNull { it.id == id } ?: return false
        File(stickersDir, target.webpFile).delete()
        if (target.oggFile.isNotBlank()) File(stickersDir, target.oggFile).delete()
        writeIndex(existing.filter { it.id != id })
        updatePackMeta(null, null, bumpVersion = true)
        return true
    }

    private fun writeIndex(items: List<SavedSticker>) {
        stickersDir.mkdirs()
        val arr = JSONArray()
        items.forEach { arr.put(it.toJson()) }
        indexFile.writeText(arr.toString())
    }
}
