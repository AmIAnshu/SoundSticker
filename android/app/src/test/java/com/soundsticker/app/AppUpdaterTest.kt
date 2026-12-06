package com.soundsticker.app

import com.soundsticker.app.providers.AppUpdater
import com.soundsticker.app.security.SecurityValidators
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AppUpdaterTest {

    @Test
    fun compareVersions_handlesSemverAndTagPrefixes() {
        assertTrue(AppUpdater.compareVersions("1.8.0", "1.7.0") > 0)
        assertTrue(AppUpdater.compareVersions("android-v1.10.0", "1.9.9") > 0)
        assertTrue(AppUpdater.compareVersions("v2.0.0", "1.8.9") > 0)
        assertEquals(0, AppUpdater.compareVersions("android-v1.8.0", "1.8.0"))
        assertTrue(AppUpdater.compareVersions("1.6.1", "1.7.0") < 0)
    }

    @Test
    fun parseLatestAndroidRelease_picksHighestValidAndroidReleaseAndIgnoresOthers() {
        val json = """
        [
          {
            "tag_name": "extension-v9.9.9",
            "draft": false,
            "prerelease": false,
            "html_url": "https://github.com/AmIAnshu/SoundSticker/releases/tag/extension-v9.9.9",
            "assets": [
              { "name": "SoundSticker-v9.9.9-extension.zip", "size": 100000, "browser_download_url": "https://github.com/AmIAnshu/SoundSticker/releases/download/extension-v9.9.9/SoundSticker-v9.9.9-extension.zip" }
            ]
          },
          {
            "tag_name": "android-v2.0.0",
            "draft": false,
            "prerelease": true,
            "html_url": "https://github.com/AmIAnshu/SoundSticker/releases/tag/android-v2.0.0",
            "assets": [
              { "name": "SoundSticker-v2.0.0-android.apk", "size": 5500000, "browser_download_url": "https://github.com/AmIAnshu/SoundSticker/releases/download/android-v2.0.0/SoundSticker-v2.0.0-android.apk" }
            ]
          },
          {
            "tag_name": "android-v1.8.0",
            "draft": false,
            "prerelease": false,
            "body": "UI redesign + auto updater",
            "html_url": "https://github.com/AmIAnshu/SoundSticker/releases/tag/android-v1.8.0",
            "assets": [
              { "name": "SoundSticker-v1.8.0-android.apk", "size": 5612345, "browser_download_url": "https://github.com/AmIAnshu/SoundSticker/releases/download/android-v1.8.0/SoundSticker-v1.8.0-android.apk" }
            ]
          },
          {
            "tag_name": "android-v1.7.0",
            "draft": false,
            "prerelease": false,
            "assets": [
              { "name": "SoundSticker-v1.7.0-android.apk", "size": 5597321, "browser_download_url": "https://github.com/AmIAnshu/SoundSticker/releases/download/android-v1.7.0/SoundSticker-v1.7.0-android.apk" }
            ]
          }
        ]
        """.trimIndent()

        val info = AppUpdater.parseLatestAndroidRelease(json, "1.7.0")
        assertTrue(info.hasUpdate)
        assertEquals("1.8.0", info.latestVersion)
        assertEquals("android-v1.8.0", info.tagName)
        assertEquals(5612345L, info.apkSizeBytes)
        assertEquals(
            "https://github.com/AmIAnshu/SoundSticker/releases/download/android-v1.8.0/SoundSticker-v1.8.0-android.apk",
            info.downloadUrl
        )

        val upToDate = AppUpdater.parseLatestAndroidRelease(json, "1.8.0")
        assertFalse(upToDate.hasUpdate)
    }

    @Test
    fun breach_updateUrlAndApkMagicBlockSpoofingAndSsrf() {
        assertTrue(SecurityValidators.isAllowedUpdateApkUrl("https://github.com/AmIAnshu/SoundSticker/releases/download/android-v1.8.0/SoundSticker-v1.8.0-android.apk"))
        assertTrue(SecurityValidators.isAllowedUpdateApkUrl("https://objects.githubusercontent.com/github-production-release-asset-2e65be/abc"))
        assertTrue(SecurityValidators.isAllowedUpdateApkUrl("https://release-assets.githubusercontent.com/github-production-release-asset/123"))

        val attacks = listOf(
            "http://github.com/AmIAnshu/SoundSticker/releases/download/android-v1.8.0/app.apk",
            "https://github.com/evil/SoundSticker/releases/download/android-v1.8.0/evil.apk",
            "https://github.com/AmIAnshu/SoundSticker/releases/download/../evil.apk",
            "https://github.com@evil.com/AmIAnshu/SoundSticker/releases/download/v1/app.apk",
            "https://169.254.169.254/latest/meta-data/",
            "https://github.com/AmIAnshu/SoundSticker/releases/download/v1/not-apk.zip",
            "https://evil.com:8443/objects.githubusercontent.com/a.apk",
        )
        for (u in attacks) {
            assertFalse("Must block untrusted update URL: $u", SecurityValidators.isAllowedUpdateApkUrl(u))
        }

        assertTrue(SecurityValidators.isValidApkMagic(byteArrayOf(0x50, 0x4B, 0x03, 0x04, 0x14, 0x00)))
        assertFalse(SecurityValidators.isValidApkMagic("<html>not apk</html>".toByteArray()))
        assertFalse(SecurityValidators.isValidApkMagic(byteArrayOf(0x50, 0x4B)))
    }

    @Test
    fun parseAtomFeed_picksNewestStableAndroidTagWhenApiIsRateLimited() {
        val atom = """
        <feed><entry><link rel="alternate" type="text/html" href="https://github.com/AmIAnshu/SoundSticker/releases/tag/android-v1.8.3"/></entry>
        <entry><link href="https://github.com/AmIAnshu/SoundSticker/releases/tag/ios-v0.1.0-prototype"/></entry>
        <entry><link href="https://github.com/AmIAnshu/SoundSticker/releases/tag/android-v1.10.0-beta.1"/></entry>
        <entry><link href="https://github.com/evil/SoundSticker/releases/tag/android-v9.9.9"/></entry>
        <entry><link href="https://github.com/AmIAnshu/SoundSticker/releases/tag/android-v1.8.2"/></entry></feed>
        """.trimIndent()
        val info = AppUpdater.parseAtomFeed(atom, "1.8.2")
        assertTrue(info.hasUpdate)
        assertEquals("1.8.3", info.latestVersion)
        assertEquals("https://github.com/AmIAnshu/SoundSticker/releases/download/android-v1.8.3/SoundSticker-v1.8.3.apk", info.downloadUrl)
        assertTrue(SecurityValidators.isAllowedUpdateApkUrl(info.downloadUrl))

        assertFalse(AppUpdater.parseAtomFeed(atom, "1.8.3").hasUpdate)
        assertFalse(AppUpdater.parseAtomFeed("<feed></feed>", "1.8.2").hasUpdate)
    }
}
