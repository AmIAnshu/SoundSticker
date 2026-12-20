package com.soundsticker.app

import android.content.ContentProvider
import android.content.ContentValues
import android.content.UriMatcher
import android.content.res.AssetFileDescriptor
import android.database.Cursor
import android.database.MatrixCursor
import android.net.Uri
import android.os.ParcelFileDescriptor
import com.soundsticker.app.providers.StickerStorage
import java.io.File
import java.io.FileNotFoundException

/**
 * Official WhatsApp Third-Party Animated Sticker Pack ContentProvider (Zero login required).
 * Exposes saved 512x512 animated WebP stickers (<= 500 KB) to WhatsApp & WhatsApp Business
 * via `com.whatsapp.intent.action.ENABLE_STICKER_PACK`.
 */
class StickerContentProvider : ContentProvider() {

    companion object {
        const val STICKER_PACK_IDENTIFIER_IN_QUERY = "sticker_pack_identifier"
        const val STICKER_PACK_NAME_IN_QUERY = "sticker_pack_name"
        const val STICKER_PACK_PUBLISHER_IN_QUERY = "sticker_pack_publisher"
        const val STICKER_PACK_ICON_IN_QUERY = "sticker_pack_icon"
        const val ANDROID_APP_DOWNLOAD_LINK_IN_QUERY = "android_play_store_link"
        const val IOS_APP_DOWNLOAD_LINK_IN_QUERY = "ios_app_download_link"
        const val PUBLISHER_EMAIL = "sticker_pack_publisher_email"
        const val PUBLISHER_WEBSITE = "sticker_pack_publisher_website"
        const val PRIVACY_POLICY_WEBSITE = "sticker_pack_privacy_policy_website"
        const val LICENSE_AGREEMENT_WEBSITE = "sticker_pack_license_agreement_website"
        const val IMAGE_DATA_VERSION = "image_data_version"
        const val AVOID_CACHE = "whatsapp_will_not_cache_stickers"
        const val ANIMATED_STICKER_PACK = "animated_sticker_pack"

        const val STICKER_FILE_NAME_IN_QUERY = "sticker_file_name"
        const val STICKER_FILE_EMOJI_IN_QUERY = "sticker_emoji"
        const val STICKER_FILE_ACCESSIBILITY_TEXT_IN_QUERY = "sticker_accessibility_text"
        /** Official WhatsApp Sticker Sounds column (WhatsApp Android 2.26.48.10+; ignored by older versions). */
        const val STICKER_SOUND_FILE_NAME_IN_QUERY = "sticker_sound_file_name"

        const val METADATA = "metadata"
        const val STICKERS = "stickers"
        const val STICKERS_ASSET = "stickers_asset"
        const val TRAY_ICON_FILE = "tray.png"

        private const val METADATA_CODE = 1
        private const val METADATA_CODE_FOR_SINGLE_PACK = 2
        private const val STICKERS_CODE = 3
        private const val STICKERS_ASSET_CODE = 4

        fun authorityFor(packageName: String): String = "$packageName.stickercontentprovider"
    }

    private val matcher = UriMatcher(UriMatcher.NO_MATCH)
    private lateinit var authority: String

    override fun onCreate(): Boolean {
        val ctx = context ?: return false
        authority = authorityFor(ctx.packageName)
        matcher.addURI(authority, METADATA, METADATA_CODE)
        matcher.addURI(authority, "$METADATA/*", METADATA_CODE_FOR_SINGLE_PACK)
        matcher.addURI(authority, "$STICKERS/*", STICKERS_CODE)
        matcher.addURI(authority, "$STICKERS_ASSET/*/*", STICKERS_ASSET_CODE)
        return true
    }

    override fun query(
        uri: Uri,
        projection: Array<out String>?,
        selection: String?,
        selectionArgs: Array<out String>?,
        sortOrder: String?
    ): Cursor {
        val ctx = context ?: throw IllegalStateException("Context missing")
        val storage = StickerStorage(ctx.filesDir)
        return when (matcher.match(uri)) {
            METADATA_CODE, METADATA_CODE_FOR_SINGLE_PACK -> buildPackMetadataCursor(uri, storage)
            STICKERS_CODE -> buildStickersCursor(uri, storage)
            else -> throw IllegalArgumentException("Unknown URI: $uri")
        }
    }

    private fun buildPackMetadataCursor(uri: Uri, storage: StickerStorage): Cursor {
        val cursor = MatrixCursor(
            arrayOf(
                STICKER_PACK_IDENTIFIER_IN_QUERY,
                STICKER_PACK_NAME_IN_QUERY,
                STICKER_PACK_PUBLISHER_IN_QUERY,
                STICKER_PACK_ICON_IN_QUERY,
                ANDROID_APP_DOWNLOAD_LINK_IN_QUERY,
                IOS_APP_DOWNLOAD_LINK_IN_QUERY,
                PUBLISHER_EMAIL,
                PUBLISHER_WEBSITE,
                PRIVACY_POLICY_WEBSITE,
                LICENSE_AGREEMENT_WEBSITE,
                IMAGE_DATA_VERSION,
                AVOID_CACHE,
                ANIMATED_STICKER_PACK
            )
        )

        val requestedId = if (matcher.match(uri) == METADATA_CODE_FOR_SINGLE_PACK) uri.lastPathSegment else null
        val (packName, publisher, version) = storage.getPackMeta()
        if (requestedId == null || requestedId == StickerStorage.PACK_ID) {
            val animStickers = storage.trayStickers()
            if (animStickers.size >= StickerStorage.MIN_TRAY_STICKERS) {
                cursor.newRow().apply {
                    add(StickerStorage.PACK_ID)
                    add(packName)
                    add(publisher)
                    add(TRAY_ICON_FILE)
                    add("")
                    add("")
                    add("")
                    add("")
                    add("")
                    add("")
                    add(storage.trayVersionForDefault(packName, version, animStickers))
                    add(0) // allow cache
                    add(1) // animated_sticker_pack = true
                }
            }
        }
        if (requestedId == null || requestedId == StickerStorage.PACK_ID_STATIC) {
            val staticStickers = storage.trayStaticStickers()
            if (staticStickers.size >= StickerStorage.MIN_TRAY_STICKERS) {
                val staticName = if (packName == StickerStorage.DEFAULT_PACK_NAME) {
                    StickerStorage.DEFAULT_STATIC_PACK_NAME
                } else {
                    "$packName (Photos)".take(128)
                }
                cursor.newRow().apply {
                    add(StickerStorage.PACK_ID_STATIC)
                    add(staticName)
                    add(publisher)
                    add(TRAY_ICON_FILE)
                    add("")
                    add("")
                    add("")
                    add("")
                    add("")
                    add("")
                    add(storage.trayVersionForDefault(staticName, version, staticStickers))
                    add(0)
                    add(0) // animated_sticker_pack = false (static photos/memes)
                }
            }
        }
        // Each user pack with enough stickers is its own tray pack (identifier = its pk_ id).
        for (pack in storage.listPacks()) {
            if (requestedId != null && requestedId != pack.id) continue
            val tray = storage.traySet(pack.id)
            val stickers = tray.stickers
            if (stickers.size < StickerStorage.MIN_TRAY_STICKERS) continue
            cursor.newRow().apply {
                add(pack.id)
                add(pack.name)
                add(publisher)
                add(TRAY_ICON_FILE)
                add("")
                add("")
                add("")
                add("")
                add("")
                add("")
                add(storage.trayVersion(pack, stickers))
                add(0)
                add(if (tray.animated) 1 else 0)
            }
        }
        context?.contentResolver?.let { cursor.setNotificationUri(it, uri) }
        return cursor
    }

    private fun buildStickersCursor(uri: Uri, storage: StickerStorage): Cursor {
        val cursor = MatrixCursor(
            arrayOf(
                STICKER_FILE_NAME_IN_QUERY,
                STICKER_FILE_EMOJI_IN_QUERY,
                STICKER_FILE_ACCESSIBILITY_TEXT_IN_QUERY,
                STICKER_SOUND_FILE_NAME_IN_QUERY
            )
        )
        val requestedId = uri.lastPathSegment
        if (requestedId != null && StickerStorage.isValidPackId(requestedId)) {
            val stickers = storage.trayStickers(requestedId)
            if (stickers.size >= StickerStorage.MIN_TRAY_STICKERS) {
                for (item in stickers) {
                    cursor.addRow(arrayOf(item.webpFile, "😂,🔥", item.name, storage.traySoundFileName(item)))
                }
            }
        } else if (requestedId == StickerStorage.PACK_ID) {
            // WhatsApp allows 3..30 valid 512x512 animated WebPs <= 500 KB (never pad with logo stickers!)
            val validUserStickers = storage.trayStickers()
            if (validUserStickers.size >= StickerStorage.MIN_TRAY_STICKERS) {
                for (item in validUserStickers) {
                    cursor.addRow(arrayOf(item.webpFile, "😂,🔥", item.name, storage.traySoundFileName(item)))
                }
            }
        } else if (requestedId == StickerStorage.PACK_ID_STATIC) {
            val validStaticStickers = storage.trayStaticStickers()
            if (validStaticStickers.size >= StickerStorage.MIN_TRAY_STICKERS) {
                for (item in validStaticStickers) {
                    cursor.addRow(arrayOf(item.webpFile, "😂,✨", item.name, storage.traySoundFileName(item)))
                }
            }
        }
        context?.contentResolver?.let { cursor.setNotificationUri(it, uri) }
        return cursor
    }

    override fun openAssetFile(uri: Uri, mode: String): AssetFileDescriptor? {
        if (matcher.match(uri) != STICKERS_ASSET_CODE) {
            throw FileNotFoundException("Unsupported asset URI: $uri")
        }
        val ctx = context ?: throw FileNotFoundException("Context missing")
        val segments = uri.pathSegments
        if (segments.size != 3) throw FileNotFoundException("Invalid URI segments: $uri")
        val packId = segments[1]
        val fileName = segments[2]
        val isDefaultAnim = packId == StickerStorage.PACK_ID
        val isDefaultStatic = packId == StickerStorage.PACK_ID_STATIC
        val isUserPack = StickerStorage.isValidPackId(packId)
        if (!isDefaultAnim && !isDefaultStatic && !isUserPack) {
            throw FileNotFoundException("Unknown pack: $packId")
        }

        // Tray icon (96x96 PNG) — materialize once to internal storage so ParcelFileDescriptor always succeeds
        if (fileName == TRAY_ICON_FILE) {
            val outDir = File(ctx.filesDir, "stickers/_pack_assets").apply { mkdirs() }
            val outFile = File(outDir, fileName)
            if (!outFile.exists() || outFile.length() == 0L) {
                ctx.assets.open("pack/$fileName").use { input ->
                    outFile.outputStream().use { output -> input.copyTo(output) }
                }
            }
            val pfd = ParcelFileDescriptor.open(outFile, ParcelFileDescriptor.MODE_READ_ONLY)
            return AssetFileDescriptor(pfd, 0, AssetFileDescriptor.UNKNOWN_LENGTH)
        }

        val storage = StickerStorage(ctx.filesDir)

        // Official WhatsApp Sticker Sound (.opus Ogg/Opus <= 256 KB)
        if (fileName.endsWith(".opus", true) || fileName.endsWith(".ogg", true)) {
            val soundFile = storage.findSoundByFileName(fileName)
                ?: throw FileNotFoundException("Sticker sound not found: $fileName")
            if (soundFile.length() > StickerStorage.MAX_TRAY_SOUND_BYTES) {
                throw FileNotFoundException("Sticker sound exceeds 256 KB limit: $fileName")
            }
            if (isUserPack) {
                val belongs = storage.list().any { it.packId == packId && storage.traySoundFileName(it).equals(fileName, true) }
                if (!belongs) throw FileNotFoundException("Sticker sound not in pack: $fileName")
            }
            val pfd = ParcelFileDescriptor.open(soundFile, ParcelFileDescriptor.MODE_READ_ONLY)
            return AssetFileDescriptor(pfd, 0, AssetFileDescriptor.UNKNOWN_LENGTH)
        }

        // User-created 512x512 WebP from internal stickers storage
        val file = storage.findWebpByFileName(fileName)
            ?: throw FileNotFoundException("Sticker not found: $fileName")
        if (isUserPack && storage.list().none { it.packId == packId && it.webpFile == fileName }) {
            throw FileNotFoundException("Sticker not in pack: $fileName")
        }
        val pfd = ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)
        return AssetFileDescriptor(pfd, 0, AssetFileDescriptor.UNKNOWN_LENGTH)
    }

    override fun getType(uri: Uri): String = when (matcher.match(uri)) {
        METADATA_CODE -> "vnd.android.cursor.dir/vnd.$authority.$METADATA"
        METADATA_CODE_FOR_SINGLE_PACK -> "vnd.android.cursor.item/vnd.$authority.$METADATA"
        STICKERS_CODE -> "vnd.android.cursor.dir/vnd.$authority.$STICKERS"
        STICKERS_ASSET_CODE -> {
            val seg = uri.lastPathSegment.orEmpty().lowercase()
            when {
                seg == TRAY_ICON_FILE -> "image/png"
                seg.endsWith(".opus") || seg.endsWith(".ogg") -> "audio/ogg"
                seg.endsWith(".m4a") -> "audio/mp4"
                else -> "image/webp"
            }
        }
        else -> throw IllegalArgumentException("Unknown URI: $uri")
    }

    override fun insert(uri: Uri, values: ContentValues?): Uri? = throw UnsupportedOperationException("Read-only")
    override fun delete(uri: Uri, selection: String?, selectionArgs: Array<out String>?): Int = throw UnsupportedOperationException("Read-only")
    override fun update(uri: Uri, values: ContentValues?, selection: String?, selectionArgs: Array<out String>?): Int = throw UnsupportedOperationException("Read-only")
}
