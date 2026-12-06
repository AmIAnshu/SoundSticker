package com.soundsticker.app.providers

import android.content.Context
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import com.soundsticker.app.security.SecurityValidators
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.security.MessageDigest
import java.util.concurrent.TimeUnit

data class UpdateInfo(
    val currentVersion: String,
    val hasUpdate: Boolean,
    val latestVersion: String,
    val tagName: String,
    val releaseNotes: String,
    val downloadUrl: String,
    val releaseUrl: String,
    val apkSizeBytes: Long,
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("ok", true)
        put("currentVersion", currentVersion)
        put("hasUpdate", hasUpdate)
        put("latestVersion", latestVersion)
        put("tagName", tagName)
        put("releaseNotes", releaseNotes)
        put("downloadUrl", downloadUrl)
        put("releaseUrl", releaseUrl)
        put("apkSizeBytes", apkSizeBytes)
    }
}

object AppUpdater {

    private const val RELEASES_API_URL = "https://api.github.com/repos/AmIAnshu/SoundSticker/releases?per_page=10"
    // Fallback when the API is rate limited (HTTP 403/429): the public Atom feed is served by
    // github.com, not api.github.com, so it does not count against the 60 requests/hour per IP
    // limit that phones behind a shared carrier IP hit quickly.
    private const val RELEASES_ATOM_URL = "https://github.com/AmIAnshu/SoundSticker/releases.atom"
    private const val RELEASE_DOWNLOAD_BASE = "https://github.com/AmIAnshu/SoundSticker/releases/download/"
    private const val RELEASE_TAG_BASE = "https://github.com/AmIAnshu/SoundSticker/releases/tag/"
    private val ATOM_TAG_RE = Regex("""/AmIAnshu/SoundSticker/releases/tag/(android-v\d+\.\d+\.\d+)(?=["<?#/]|$)""")
    private const val MAX_REDIRECT_HOPS = 5
    private val ANDROID_TAG_RE = Regex("^android-v(\\d+\\.\\d+\\.\\d+)$")

    private val apiClient = OkHttpClient.Builder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(15, TimeUnit.SECONDS)
        .build()

    private val downloadClient = OkHttpClient.Builder()
        .followRedirects(false)
        .followSslRedirects(false)
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(45, TimeUnit.SECONDS)
        .build()

    fun compareVersions(a: String, b: String): Int {
        val pa = parseSemver(a)
        val pb = parseSemver(b)
        for (i in 0 until 3) {
            if (pa[i] != pb[i]) return pa[i].compareTo(pb[i])
        }
        return 0
    }

    private fun parseSemver(raw: String): IntArray {
        val cleaned = raw.trim()
            .removePrefix("android-")
            .removePrefix("v")
            .substringBefore('-')
            .substringBefore('+')
        val parts = cleaned.split('.')
        return IntArray(3) { idx ->
            parts.getOrNull(idx)?.toIntOrNull() ?: 0
        }
    }

    fun parseLatestAndroidRelease(releasesJson: String, currentVersion: String): UpdateInfo {
        val arr = JSONArray(releasesJson)
        var best: UpdateInfo? = null

        for (i in 0 until arr.length()) {
            val rel = arr.optJSONObject(i) ?: continue
            if (rel.optBoolean("draft", false) || rel.optBoolean("prerelease", false)) continue
            val tag = rel.optString("tag_name", "").trim()
            val m = ANDROID_TAG_RE.matchEntire(tag) ?: continue
            val version = m.groupValues[1]

            val assets = rel.optJSONArray("assets") ?: continue
            var apkUrl = ""
            var apkSize = 0L
            for (j in 0 until assets.length()) {
                val asset = assets.optJSONObject(j) ?: continue
                val name = asset.optString("name", "")
                val dl = asset.optString("browser_download_url", "")
                if (name.lowercase().endsWith(".apk") && SecurityValidators.isAllowedUpdateApkUrl(dl)) {
                    apkUrl = dl
                    apkSize = asset.optLong("size", 0L)
                    break
                }
            }
            if (apkUrl.isEmpty()) continue

            if (best == null || compareVersions(version, best.latestVersion) > 0) {
                best = UpdateInfo(
                    currentVersion = currentVersion,
                    hasUpdate = compareVersions(version, currentVersion) > 0,
                    latestVersion = version,
                    tagName = tag,
                    releaseNotes = rel.optString("body", "").take(600),
                    downloadUrl = apkUrl,
                    releaseUrl = rel.optString("html_url", ""),
                    apkSizeBytes = apkSize,
                )
            }
        }

        return best ?: UpdateInfo(
            currentVersion = currentVersion,
            hasUpdate = false,
            latestVersion = currentVersion,
            tagName = "android-v$currentVersion",
            releaseNotes = "",
            downloadUrl = "",
            releaseUrl = "",
            apkSizeBytes = 0L,
        )
    }

    /**
     * Picks the newest stable android-vX.Y.Z tag from the releases Atom feed. The feed has no
     * asset list, so the APK URL follows the release naming (SoundSticker-vX.Y.Z.apk); the
     * download is still host-checked and signature-verified like any other update.
     */
    fun parseAtomFeed(atomXml: String, currentVersion: String): UpdateInfo {
        var bestTag = ""
        var bestVersion = ""
        for (m in ATOM_TAG_RE.findAll(atomXml)) {
            val tag = m.groupValues[1]
            val version = tag.removePrefix("android-v")
            if (bestVersion.isEmpty() || compareVersions(version, bestVersion) > 0) {
                bestTag = tag
                bestVersion = version
            }
        }
        if (bestTag.isEmpty()) {
            return UpdateInfo(currentVersion, false, currentVersion, "android-v$currentVersion", "", "", "", 0L)
        }
        val apkUrl = "$RELEASE_DOWNLOAD_BASE$bestTag/SoundSticker-v$bestVersion.apk"
        return UpdateInfo(
            currentVersion = currentVersion,
            hasUpdate = compareVersions(bestVersion, currentVersion) > 0,
            latestVersion = bestVersion,
            tagName = bestTag,
            releaseNotes = "",
            downloadUrl = if (SecurityValidators.isAllowedUpdateApkUrl(apkUrl)) apkUrl else "",
            releaseUrl = "$RELEASE_TAG_BASE$bestTag",
            apkSizeBytes = 0L,
        )
    }

    fun checkForUpdate(currentVersion: String): UpdateInfo {
        val req = Request.Builder()
            .url(RELEASES_API_URL)
            .header("Accept", "application/vnd.github+json")
            .header("User-Agent", "SoundSticker-Android/$currentVersion")
            .build()
        val apiFailure: String = try {
            apiClient.newCall(req).execute().use { resp ->
                if (resp.isSuccessful) {
                    val body = resp.body?.string().orEmpty()
                    return parseLatestAndroidRelease(body, currentVersion)
                }
                "HTTP ${resp.code}"
            }
        } catch (e: java.io.IOException) {
            e.message ?: "network error"
        }
        return try {
            checkViaAtomFeed(currentVersion)
        } catch (e: Exception) {
            throw IllegalStateException("Couldn't reach GitHub to check for updates ($apiFailure). Try again in a few minutes.")
        }
    }

    private fun checkViaAtomFeed(currentVersion: String): UpdateInfo {
        val req = Request.Builder()
            .url(RELEASES_ATOM_URL)
            .header("Accept", "application/atom+xml")
            .header("User-Agent", "SoundSticker-Android/$currentVersion")
            .build()
        apiClient.newCall(req).execute().use { resp ->
            if (!resp.isSuccessful) throw IllegalStateException("HTTP ${resp.code}")
            val body = resp.body?.string().orEmpty().take(512 * 1024)
            return parseAtomFeed(body, currentVersion)
        }
    }

    fun downloadAndVerifyApk(
        context: Context,
        downloadUrl: String,
        updatesDir: File,
        onProgress: (Int) -> Unit = {},
    ): File {
        if (!SecurityValidators.isAllowedUpdateApkUrl(downloadUrl)) {
            throw SecurityException("Blocked untrusted update URL")
        }
        updatesDir.mkdirs()
        val finalFile = File(updatesDir, "SoundSticker-update.apk")
        val partFile = File(updatesDir, "SoundSticker-update.apk.part")
        if (!SecurityValidators.isContainedInDirectory(updatesDir, finalFile) ||
            !SecurityValidators.isContainedInDirectory(updatesDir, partFile)
        ) {
            throw SecurityException("Invalid update file path")
        }
        partFile.delete()
        finalFile.delete()

        executeValidatedDownload(downloadUrl).use { resp ->
            if (!resp.isSuccessful) {
                throw IllegalStateException("Update download failed (HTTP ${resp.code})")
            }
            val body = resp.body ?: throw IllegalStateException("Empty update response")
            val contentLen = body.contentLength()
            if (contentLen > SecurityValidators.MAX_UPDATE_APK_BYTES) {
                throw SecurityException("Update APK exceeds 30 MB safety limit")
            }

            try {
                var totalRead = 0L
                var lastPct = -1
                val header = ByteArray(4)
                var headerBytes = 0

                body.byteStream().use { input ->
                    FileOutputStream(partFile).use { output ->
                        val buf = ByteArray(64 * 1024)
                        while (true) {
                            val n = input.read(buf)
                            if (n == -1) break
                            if (headerBytes < 4) {
                                val take = minOf(4 - headerBytes, n)
                                System.arraycopy(buf, 0, header, headerBytes, take)
                                headerBytes += take
                                if (headerBytes == 4 && !SecurityValidators.isValidApkMagic(header)) {
                                    throw SecurityException("Downloaded file is not a valid APK archive")
                                }
                            }
                            totalRead += n
                            if (totalRead > SecurityValidators.MAX_UPDATE_APK_BYTES) {
                                throw SecurityException("Update APK exceeded 30 MB safety limit")
                            }
                            output.write(buf, 0, n)
                            if (contentLen > 0) {
                                val pct = ((totalRead * 100) / contentLen).toInt().coerceIn(0, 100)
                                if (pct != lastPct && (pct % 5 == 0 || pct == 100)) {
                                    lastPct = pct
                                    onProgress(pct)
                                }
                            }
                        }
                    }
                }
                if (headerBytes < 4 || !SecurityValidators.isValidApkMagic(header)) {
                    throw SecurityException("Downloaded update is empty or corrupted")
                }

                if (!partFile.renameTo(finalFile)) {
                    partFile.copyTo(finalFile, overwrite = true)
                    partFile.delete()
                }
                verifyApkSignatureMatchesInstalled(context, finalFile)
                onProgress(100)
                return finalFile
            } catch (e: Exception) {
                partFile.delete()
                finalFile.delete()
                throw e
            }
        }
    }

    private fun executeValidatedDownload(initialUrl: String): Response {
        var currentUrl = initialUrl
        for (hop in 0..MAX_REDIRECT_HOPS) {
            if (!SecurityValidators.isAllowedUpdateApkUrl(currentUrl)) {
                throw SecurityException("Blocked redirect to untrusted host")
            }
            val req = Request.Builder()
                .url(currentUrl)
                .header("User-Agent", "SoundSticker-Android")
                .build()
            val resp = downloadClient.newCall(req).execute()
            if (resp.code in listOf(301, 302, 303, 307, 308)) {
                val location = resp.header("Location")
                val resolved = location?.let { resp.request.url.resolve(it)?.toString() }
                resp.close()
                if (resolved.isNullOrBlank()) {
                    throw IllegalStateException("Redirect missing Location header")
                }
                currentUrl = resolved
                continue
            }
            return resp
        }
        throw IllegalStateException("Too many redirects during update download")
    }

    private fun verifyApkSignatureMatchesInstalled(context: Context, apkFile: File) {
        val pm = context.packageManager
        val installedDigests = installedCertSha256s(pm, context.packageName)
        if (installedDigests.isEmpty()) {
            throw SecurityException("Could not verify installed app signing certificate")
        }
        val archiveDigests = archiveCertSha256s(pm, apkFile.absolutePath)
        if (archiveDigests.isEmpty() || archiveDigests.intersect(installedDigests).isEmpty()) {
            throw SecurityException("Update APK signing certificate does not match SoundSticker release key")
        }
    }

    @Suppress("DEPRECATION")
    private fun installedCertSha256s(pm: PackageManager, packageName: String): Set<String> {
        val info: PackageInfo = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            pm.getPackageInfo(packageName, PackageManager.GET_SIGNING_CERTIFICATES)
        } else {
            pm.getPackageInfo(packageName, PackageManager.GET_SIGNATURES)
        }
        return extractCertDigests(info)
    }

    @Suppress("DEPRECATION")
    private fun archiveCertSha256s(pm: PackageManager, apkPath: String): Set<String> {
        val info: PackageInfo = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            pm.getPackageArchiveInfo(apkPath, PackageManager.GET_SIGNING_CERTIFICATES)
        } else {
            pm.getPackageArchiveInfo(apkPath, PackageManager.GET_SIGNATURES)
        } ?: return emptySet()
        return extractCertDigests(info)
    }

    @Suppress("DEPRECATION")
    private fun extractCertDigests(info: PackageInfo): Set<String> {
        val sigs = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            val signingInfo = info.signingInfo
            if (signingInfo == null) emptyArray()
            else if (signingInfo.hasMultipleSigners()) signingInfo.apkContentsSigners
            else signingInfo.signingCertificateHistory
        } else {
            info.signatures ?: emptyArray()
        }
        val md = MessageDigest.getInstance("SHA-256")
        return sigs.map { sig ->
            md.digest(sig.toByteArray()).joinToString("") { "%02x".format(it) }
        }.toSet()
    }

    fun installApk(context: Context, apkFile: File): String {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !context.packageManager.canRequestPackageInstalls()) {
            val permIntent = Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:${context.packageName}")
            ).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(permIntent)
            return "permission_required"
        }

        val apkUri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", apkFile)
        val installIntent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(apkUri, "application/vnd.android.package-archive")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(installIntent)
        return "installer_launched"
    }
}
