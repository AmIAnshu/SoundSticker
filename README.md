<p align="center">
  <img src="icons/icon-128.png" width="96" alt="SoundSticker" />
</p>

<h1 align="center">SoundSticker</h1>

<p align="center">
  Create and send <strong>real tap-to-play 🔊 WhatsApp Audio Stickers</strong> (at smooth 30 fps) from YouTube, Instagram Reels, meme soundboards, or your own videos — available as a <strong>Native Android App</strong> and a <strong>Desktop / Mobile Browser Extension</strong>.
</p>

<p align="center">
  <a href="https://github.com/AmIAnshu/SoundSticker/releases/tag/android-v1.7.0"><strong>📱 Download Android App (Signed Release APK)</strong></a>
  &nbsp;·&nbsp;
  <a href="https://github.com/AmIAnshu/SoundSticker/releases/tag/extension-v1.7.0"><strong>💻 Download Browser Extension (ZIP)</strong></a>
  &nbsp;·&nbsp;
  <a href="https://github.com/AmIAnshu/SoundSticker/releases"><strong>All Releases</strong></a>
</p>

---

## Choose Your Platform

| Platform | Download | How It Sends Audio Stickers |
| --- | --- | --- |
| **Android App (Recommended for Mobile)** | [`SoundSticker-v1.7.0-android.apk`](https://github.com/AmIAnshu/SoundSticker/releases/tag/android-v1.7.0) *(Android Release)* | Pure-Kotlin WhatsApp Multi-Device engine (`:wa-core`, zero WebView). Link once with an 8-digit code on the **same phone** (country picker defaulting to `🇮🇳 +91`) and send real tap-to-play `🔊` Audio Stickers at **30 fps**. Signed RSA-4096 Release APK with AndroidKeyStore encryption. |
| **Desktop Browser Extension** | [`SoundSticker-v1.7.0-extension.zip`](https://github.com/AmIAnshu/SoundSticker/releases/tag/extension-v1.7.0) *(Extension Release)* | Runs inside [web.whatsapp.com](https://web.whatsapp.com/) on Chrome 111+, Brave, Edge, Opera, Vivaldi, and Arc. |
| **Android Browser Extension** | [`SoundSticker-v1.7.0-extension.zip`](https://github.com/AmIAnshu/SoundSticker/releases/tag/extension-v1.7.0) *(Extension Release)* | Optional alternative via **Mises Browser** or **Kiwi Browser** on Android. |

---

## Features

| Feature | What It Does |
| --- | --- |
| **Real 🔊 WhatsApp Audio Stickers** | Encodes animated WebP (`≤ 1 MB`) + Opus Ogg audio (`48 kHz`) and sends genuine WhatsApp tap-to-play Audio Stickers directly to your Self Chat ("You") or any WhatsApp contact. |
| **Smooth 30 FPS Rendering** | Hardware-accelerated sequential frame capture with 30 fps-first adaptive resolution & quality optimization (`384px → 128px`) under WhatsApp's 1 MB sticker cap. |
| **YouTube Search & Link Loader** | Search YouTube Videos, `< 4 min`, and Shorts (with autocomplete & Load More), paste any YouTube link, or use **Share → SoundSticker** from the YouTube app on Android. |
| **Instagram Reels & Video Posts** | Paste any public Instagram Reel, Video Post, IGTV, or `/share/reel/` link right into the same box (no login required), or tap **Share → SoundSticker** directly from the Instagram Android app to trim, crop, and make Audio Stickers or MP4 clips. |
| **From Device Picker** | Pick any downloaded video, screen recording, GIF, photo, or audio file straight from your phone or computer. |
| **Meme Soundboard** | Search and preview trending **MyInstants** meme sounds and pair them with any video, GIF, or photo. |
| **Touch Trimmer & Manual Crop** | Trim exact moments (`3s` / `5s` / `8s` / `10s` presets) and frame clips with **Fit**, **Center Crop**, or **✂ Manual Crop** (`1:1` or freeform). |
| **Bonus Export Options (Android)** | Losslessly trim & **🎬 Share Clip w/ Sound** (MP4), **💾 Save to Gallery** (`Movies/SoundSticker/`), **📤 Share `.webp`**, or save into **My Stickers** library. |
| **100% On-Device & Private** | No third-party backend servers. Video encoding, audio encoding, Signal E2E encryption, and WhatsApp media uploads happen directly on your device. |

---

## 📱 Android App — Installation & User Guide

Requires **Android 8.0+ (API 26+)**.

### 1. Install the APK

1. Open the [Android Release](https://github.com/AmIAnshu/SoundSticker/releases/tag/android-v1.7.0) on your phone and download **`SoundSticker-v1.7.0-android.apk`**.
2. Tap the downloaded APK to install *(allow **Install unknown apps** for your browser/files app if prompted)*.
3. *(Optional, via PC + USB)*:
   ```bash
   adb install -r SoundSticker-v1.7.0-android.apk
   ```

### 2. Link WhatsApp Once (Same Phone — No Second Device Needed)

Because WhatsApp's official Android Sticker Pack API (`ENABLE_STICKER_PACK`) only supports silent stickers, SoundSticker includes a built-in native WhatsApp Multi-Device client (`:wa-core`) so you can send real tap-to-play `🔊` Audio Stickers from one phone:

1. Open **SoundSticker** and tap **`🔊 Link WA`** in the top bar.
2. Pick your country code from the dropdown (defaults to `🇮🇳 +91 India`), enter your WhatsApp phone number, and tap **Get 8-Digit Code**.
3. Tap **Copy Code & Open WhatsApp** — a brief foreground notification keeps SoundSticker's socket alive while you switch apps.
4. In WhatsApp, go to **⋮ Menu → Linked devices → Link a device → Link with phone number instead** and paste the 8-digit code.
5. Switch back to **SoundSticker** — the header badge turns **`🔊 WA Ready`**. Your session stays saved across restarts!

### 3. Create & Send a 30 FPS Audio Sticker

1. **Pick a source**:
   - Search YouTube or paste any **YouTube or Instagram Reel/Post link** right into the **▶ YT / Reels** box (or tap **Share → SoundSticker** from the YouTube or Instagram app!), **or**
   - Tap **`📁 From Device`** to choose any video, screen recording, GIF, or photo from your phone, **or**
   - Tap **Meme Sounds** to attach a MyInstants sound clip to any video/photo.
2. **Trim & Frame**: Drag the start/end handles (up to 10s, `3s`/`5s`/`8s`/`10s` quick buttons) and pick **Fit**, **Center Crop**, or **✂ Manual Crop**.
3. **Create**: Tap **`⚡ Create Sticker`** — SoundSticker renders a smooth **30 fps** animated WebP + Opus Ogg audio track in seconds and shows a live preview with sound.
4. **Send with Sound**:
   - Tap **`🔊 Send Audio Sticker to You (Self Chat)`** — then open WhatsApp, tap the sticker to hear the sound, star it to Favorites, or forward it to any group/chat!
   - Or type a recipient's phone number (with country code) and tap **Send** to deliver directly to them.

> See [android/README.md](android/README.md) for architecture details (`:app` + `:wa-core`) and building the APK from source.

---

## 💻 Desktop Browser Extension — Installation & Guide

Works on **Chrome 111+**, **Brave**, **Edge**, **Opera**, **Vivaldi**, and **Arc** *(Firefox & Safari are unsupported due to missing WebP canvas / WebCodecs Opus encoding)*.

### Option A: From Releases ZIP (Recommended)

1. Download **`SoundSticker-v1.7.0-extension.zip`** from the [Extension Release](https://github.com/AmIAnshu/SoundSticker/releases/tag/extension-v1.7.0) and extract the folder.
2. Open `chrome://extensions` (or `brave://extensions` / `edge://extensions`).
3. Turn on **Developer mode** (top right) and click **Load unpacked**.
4. Select the extracted **SoundSticker** folder.
5. Open [web.whatsapp.com](https://web.whatsapp.com/), click the **SoundSticker** icon in your toolbar, and start making stickers.

### Option B: From Source

Clone the repository and click **Load unpacked** on the repository root folder (the root contains `manifest.json`).

### Quick Usage (Desktop)

1. Search a YouTube video, paste any **YouTube or Instagram Reel link**, or drop a local video to load it into the trimmer.
2. Drag the green handles to trim your clip, and pick **Fit**, **Center Crop**, or **✂ Manual Crop**.
3. Click **⚡ Auto-Create Sticker** → **Send to WhatsApp**.

### Optional: Local `yt-dlp` Fallback (Desktop)

Direct YouTube & Instagram Reel loading works out of the box with no setup. If you ever hit an age-restricted or very long YouTube video and have Node.js + `yt-dlp` installed, you can optionally run:

```bash
npm run helper
```

---

## 🌐 Android Browser Extension (Alternative — Mises / Kiwi Browser)

If you prefer using WhatsApp Web inside a mobile browser instead of the native Android APK:

1. Install **Mises Browser** (Play Store) on your Android phone.
2. Download **`SoundSticker-v1.7.0-extension.zip`** from the [Extension Release](https://github.com/AmIAnshu/SoundSticker/releases/tag/extension-v1.7.0).
3. In Mises Browser, open **Extensions** → toggle **Developer mode** ON → tap **`+ (from .zip/.crx/.user.js)`** → select `SoundSticker-v1.7.0-extension.zip`.
4. Open [web.whatsapp.com](https://web.whatsapp.com/) with **Desktop site** enabled, link WhatsApp once, and tap the floating **`🔊 Sticker`** button.

---

## 🔧 Repository Structure

```text
SoundSticker/
├── manifest.json          # Chrome/Chromium Manifest V3 browser extension
├── background.js          # Extension service worker (YouTube, Instagram Reels, MyInstants, DNR rules)
├── src/                   # Extension engine (convert.js, wa.js, ui.js, main.js, bridge.js, providers/)
├── icons/                 # Extension icons
├── helper/                # Optional local yt-dlp helper server (Desktop)
├── tests/                 # Extension, Instagram & live breach test suite (37 tests)
└── android/               # Native Android App (Kotlin + WebView Studio + :wa-core)
    ├── app/               # Android UI, YouTube/Instagram/MyInstants/Device providers, 30fps encoder, trimmer
    └── wa-core/           # Pure-Kotlin WhatsApp Multi-Device + Signal E2E + Audio Sticker protocol
```

---

## 🛠️ Building & Testing from Source

### Browser Extension Tests

```bash
npm test
```

### Android App Build & Tests

Requires **JDK 17** and **Android SDK (API 35)**:

```bash
cd android
./gradlew testDebugUnitTest assembleDebug
```

The debug APK is written to `android/app/build/outputs/apk/debug/app-debug.apk`.

---

## 🔒 Security & Privacy Hardening (v1.7.0)

- **Hardened Release APK**: R8-shrunk, non-debuggable (`debuggable=false`), signed with a dedicated **RSA-4096** certificate (APK Signature Scheme v2 + v3), zero dangerous runtime permissions (`INTERNET`, `ACCESS_NETWORK_STATE`, `FOREGROUND_SERVICE` only).
- **Hardware-Backed Key Encryption**: WhatsApp Signal/Noise private keys and session state in `soundsticker_wa.db` are encrypted at rest with **AndroidKeyStore AES-256-GCM** (`allowBackup=false`, cloud backup & device transfer excluded).
- **Origin-Locked WebView & Strict CSP**: Privileged WebView bridge (`AndroidStudio`) blocks all external navigation and non-allowlisted origins with HTTP `403`, enforces strict Content Security Policy, disables file/content/geo access, and enables Android Safe Browsing.
- **SSRF, ReDoS, Path Traversal & CORS Protections**: Strict HTTPS allowlists (`*.googlevideo.com`, `*.cdninstagram.com`, `*.fbcdn.net`, `www.myinstants.com`, `*.whatsapp.net`) with per-hop redirect validation, WebP/Ogg magic-byte validation, bounded regex/JSON depth guards, PII-redacted logs, `EXTRA_IS_SENSITIVE` clipboard handling, and origin-locked CORS + rate limits on the optional local helper server.
- **66 Automated Security & Functional Tests**: `npm test` (37 tests including Instagram SSRF & live HTTP breach tests) + `./gradlew testDebugUnitTest` (29 tests across `:app` and `:wa-core`).

---

## ❓ Troubleshooting

- **WhatsApp pairing code didn't finish linking on Android**: Keep SoundSticker running in the background while entering the 8-digit code in WhatsApp (do not swipe SoundSticker away from Recents), and make sure you enter your full international number with country code and no `+` or spaces.
- **Updating the Android APK without losing your linked WhatsApp session**: Install the new APK directly on top of the existing app (`adb install -r` or tap the APK) — **do not uninstall** the old version first.
- **Sticker plays silently on recipient's phone**: Make sure the recipient is on a recent version of WhatsApp (iOS/Android/Web) that supports tap-to-play Audio Stickers, and that you sent it via **`🔊 Send Audio Sticker`** (the Android silent tray pack API only carries silent `.webp` files).

---

## 📄 License & Credits

- **Browser Extension** (`manifest.json`, `background.js`, `src/`, `helper/`, `tests/`): licensed under the **MIT License** — see [LICENSE](LICENSE).
- **Android App** (`android/`, linking `:wa-core`): licensed under the **GNU General Public License v3.0 (GPLv3)** — see [android/LICENSE](android/LICENSE) and [android/wa-core/NOTICE](android/wa-core/NOTICE).
  - `:wa-core` builds on [Tether](https://github.com/vijay-kartik/Tether) (GPLv3) and [whatsmeow](https://github.com/tulir/whatsmeow) (MPL-2.0) for WhatsApp Multi-Device transport, Noise handshake, binary-XML framing, and ADV pairing, and links `signal-protocol-java` / `curve25519-java` (GPLv3).
