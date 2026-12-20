# SoundSticker (Android)

Native Android app to create and send **real tap-to-play 🔊 WhatsApp Audio Stickers** at smooth **30 fps** straight from YouTube, Instagram Reels, your phone's storage, or meme soundboards — powered by a pure-Kotlin WhatsApp Multi-Device engine (`:wa-core`, zero WebView login).

---

## Features

| Feature | What It Does |
| --- | --- |
| **Save to WhatsApp Tray (`.opus` Sticker Sounds)** | Exposes `512×512 ≤ 500 KB` Audio Stickers (`.opus` audio on WhatsApp Android `2.26.48.10+`) and Regular Stickers directly to WhatsApp's sticker tray via `StickerContentProvider` (3–30 real user stickers per pack, zero logo padding). |
| **Explore & Movable Caption Editor** | Browse & search trending meme templates (`memegen.link` / `imgflip`) and online sticker packs (`stickerapi.sbs` / `cdn.stickers.gg`), and add up to 8 draggable text layers (`Pointer Events`), 7 fonts, 5 colors, outline toggle, and size controls (`24–72px`) with clean `≤ 100 KB` WebP export. |
| **Download Tab** | Save YouTube videos with quality selector (MP4, up to 250 MB), Instagram Reels instantly, or Audio Only (`.m4a` remuxed from DASH when needed) directly to your phone's Gallery with progress tracking and cancellation. |
| **Pure-Kotlin WhatsApp Engine (`:wa-core`)** | Links once via an **8-digit phone pairing code** on the same phone (country picker defaulting to `🇮🇳 +91 India`, zero WebView) and stays paired across app restarts in AndroidKeyStore-encrypted SQLite (`soundsticker_wa.db`). |
| **Real Tap-to-Play 🔊 Audio Stickers** | Uploads encrypted `.webp` (`/mms/sticker/`) and `.ogg` Opus (`/mms/audio/`) directly to WhatsApp Media servers and sends the exact `134 (FutureProofMessage) → 1 (Message) → 26 (StickerMessage + 26: AudioMessage)` Signal-encrypted protobuf. |
| **Focused Studio UI + Dark/Light Theme** | Clean Home hub with 1-tap **Paste**, focused Trim / Crop / Sound editor, **Save to My Stickers (Send Later)** + bulk **Send all to you**, **Share & Forward in WhatsApp**, and centered sent confirmation. |
| **Automatic In-App Updater (`AppUpdater.kt`)** | Checks GitHub `android-v*` releases, downloads over strict SSRF-validated HTTPS (`30 MB` cap), verifies RSA-4096 signing certificate SHA-256 against the installed app, and launches the installer cleanly in-place. |
| **Smooth 30 FPS Encoding** | Uses WhatsApp's full **1 MB** Audio Sticker budget (`960 KB` max), hardware-accelerated sequential playback capture at `30 fps`, and 3-point adaptive quality selection (`384px → 128px`). |
| **YouTube Search & Share Intent** | Search Videos, `< 4 min`, and Shorts with autocomplete & Load More, paste any YouTube link, or tap **Share → SoundSticker** from the YouTube app. |
| **Instagram Reels & Video Posts** | Paste any public Instagram Reel, Video Post, IGTV, or `/share/reel/` link right into the main box (no login needed), or tap **Share → SoundSticker** from the Instagram app to load directly into the trimmer. |
| **📁 Gallery & File Picker** | One-tap picker for any downloaded video, screen recording, GIF, photo, or MP3/audio file straight from your phone (`80 MB` download / `100 MB` local cap). |
| **Meme Soundboard** | Preview trending MyInstants meme sounds and attach them to any video, GIF, or photo. |
| **Extra Export Tools** | Losslessly trim & **🎬 Share MP4**, **💾 Save to Gallery** (`Movies/SoundSticker/`), and **📤 Share `.webp`**. |

---

## Install APK on Android (8.0+)

1. Download `SoundSticker-v1.9.0.apk` from the [Android GitHub Release](https://github.com/AmIAnshu/SoundSticker/releases/tag/android-v1.9.0).
2. Tap the APK on your phone to install *(enable **Install unknown apps** if prompted — future updates notify and install automatically inside the app!)*.
3. Or install/update via USB (preserves your linked WhatsApp session & saved stickers on v1.6.0+):

```bash
adb install -r SoundSticker-v1.9.0.apk
```

> **Upgrading from v1.5.0 (debug-signed) to v1.6.0+ (release-signed)?** Uninstall the old v1.5.0 APK once before installing v1.7.0 because v1.6.0+ uses a proper RSA-4096 release signing certificate. All updates from `v1.6.0+` install directly in-place without uninstalling.

---

## First-Time Pairing (Same Phone)

1. Tap **`🔊 Link WA`** in the top bar of SoundSticker.
2. Select your country code (defaults to `🇮🇳 +91 India`), enter your WhatsApp phone number, and tap **Get 8-Digit Code**.
3. Tap **Copy Code & Open WhatsApp** *(SoundSticker starts a brief foreground service notification so Android keeps the pairing socket alive while you switch to WhatsApp)*.
4. In WhatsApp: **⋮ → Linked devices → Link a device → Link with phone number instead** → paste the code.
5. Return to SoundSticker — the badge turns **`🔊 WA Ready`**, and you can now send `🔊` Audio Stickers to **You (Self Chat)** or any WhatsApp phone number!

---

## Architecture

```text
android/
├── app/
│   ├── src/main/java/com/soundsticker/app/
│   │   ├── MainActivity.kt               # Hosts Studio UI, OpenDocument picker, YT & Instagram Share intents
│   │   ├── StudioBridge.kt               # JS ↔ Kotlin bridge for providers, trimmer, & :wa-core
│   │   ├── WaPairKeepAliveService.kt     # shortService keeps pairing socket awake during code entry
│   │   ├── StickerContentProvider.kt     # Official WhatsApp animated/static/audio (.opus) sticker tray provider
│   │   ├── media/MediaTrimmer.kt         # Fast lossless MediaExtractor + MediaMuxer MP4 trimmer
│   │   ├── security/SecurityValidators.kt# Strict URL/SSRF/magic-byte/path validators
│   │   └── providers/                    # YouTubeProvider, InstagramProvider, MyInstantsProvider, MemeTemplateProvider, StickerPackBrowserProvider, MediaDownloaderProvider, MediaMux, AppUpdater, StickerStorage
│   └── src/main/assets/studio/           # Mobile UI + 24-30fps WebP/Opus converters (convert.js, studio.js, caption-editor.js, normal-stickers.js, downloader.js, addons.css)
└── wa-core/                              # Pure-Kotlin WhatsApp Multi-Device Audio Sticker library
    └── src/main/java/space/pitchstone/tether/
        ├── auth/PairCodeCrypto.kt        # 8-digit phone-number link code crypto (PBKDF2/AES-CTR/GCM/X25519)
        ├── auth/ClientPayloadFactory.kt  # Auto-fetches live WhatsApp Web client_revision (prevents 405)
        ├── media/MediaUploader.kt        # media_conn IQ + HKDF + AES-CBC + HMAC-SHA256 MMS upload
        ├── client/AudioStickerProto.kt   # Exact 134 -> 1 -> 26 -> 26 Audio Sticker protobuf + v2 padding
        ├── client/WAClient.kt            # Noise handshake, binary XML, Signal E2E, sendAudioSticker()
        └── session/                      # NativeWaEngine facade + zero-Room SqliteWaStore
```

---

## Build & Test from Source

Requires **JDK 17** and **Android SDK (API 35)**.

```bash
# Run all JVM unit tests (:app + :wa-core)
./gradlew testDebugUnitTest

# Build debug APK (app/build/outputs/apk/debug/app-debug.apk)
./gradlew assembleDebug
```

---

## License & Attribution

This Android application links `:wa-core`, which is derived from [Tether](https://github.com/vijay-kartik/Tether) (GPLv3) and [whatsmeow](https://github.com/tulir/whatsmeow) (MPL-2.0), and links `signal-protocol-java` and `curve25519-java` (GPLv3). Accordingly, the `android/` application is distributed under the **GNU General Public License v3.0 (GPLv3)**. See [LICENSE](LICENSE) and [wa-core/NOTICE](wa-core/NOTICE).
