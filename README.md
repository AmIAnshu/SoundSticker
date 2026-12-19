<p align="center">
  <img src="assets/banner.svg" width="860" alt="SoundSticker — Tap-to-Play WhatsApp Audio Stickers" />
</p>

<p align="center">
  <a href="https://github.com/AmIAnshu/SoundSticker/releases/tag/android-v2.0.0"><img src="https://img.shields.io/badge/📱_Android_App-v2.0.0-25D366?style=for-the-badge" alt="Download Android App" /></a>
  &nbsp;
  <a href="https://github.com/AmIAnshu/SoundSticker/releases/tag/extension-v1.7.0"><img src="https://img.shields.io/badge/💻_Browser_Extension-v1.7.0-1F6FEB?style=for-the-badge" alt="Download Browser Extension" /></a>
  &nbsp;
  <a href="https://github.com/AmIAnshu/SoundSticker/releases"><img src="https://img.shields.io/badge/All_Releases-📦-30363D?style=for-the-badge" alt="All Releases" /></a>
</p>

<p align="center">
  <strong>Turn any YouTube video, Instagram Reel, local clip, or meme sound into a smooth 30 fps tap-to-play 🔊 WhatsApp Audio Sticker.</strong><br/>
  100% on-device · No login for YouTube or Reels · Available for <strong>Android</strong> &amp; <strong>Desktop</strong>.
</p>

---

## ⚡ How It Works

<p align="center">
  <img src="assets/workflow.svg" width="860" alt="01 Pick or Paste → 02 Trim & Crop → 03 Send with Sound" />
</p>

**What You Can Do**
- **🔊 Audio Stickers** — Turn YouTube videos/Shorts, Instagram Reels, local clips, or **MyInstants** meme sounds into smooth 30 fps tap-to-play WhatsApp Audio Stickers.
- **🖼️ Regular Stickers** — Create silent WhatsApp stickers from **Local Import** (photo, GIF, or short video with Fit / Fill 1:1), browse & search trending **Meme Templates** (`memegen.link` / `imgflip`) and **Online Sticker Packs** (`stickers.gg`), and customize any meme or local photo with a **movable multi-text caption editor** (up to 8 draggable layers, 7 font styles, 5 colors, outline, and size controls).
- **⬇️ Download** — Save **YouTube videos** with a quality selector (MP4, up to 250 MB), **Instagram Reels** instantly, or **Audio Only (`.m4a`)** straight to your Gallery.
- **📦 My Stickers & Packs** — Organize audio and regular stickers into packs, add packs to WhatsApp's sticker tray (3–30 stickers), share, or bulk-send to Self Chat.

---

## 📱 Android App — Quick Start

Requires **Android 8.0+**. No second phone or WhatsApp Web needed.

1. **Install** — Download [`SoundSticker-v2.0.0.apk`](https://github.com/AmIAnshu/SoundSticker/releases/tag/android-v2.0.0) and tap to install *(allow **Install unknown apps** if asked — future updates install automatically inside the app!)*.
2. **Link WhatsApp once (only for Audio Stickers)** — Open SoundSticker → tap **`Link WA`** → pick your country code *(defaults to `🇮🇳 +91`)* → enter your number → **Get 8-Digit Code**.
3. **Approve in WhatsApp** — Tap **Copy Code & Open WhatsApp** → open **⋮ → Linked devices → Link a device → Link with phone number instead** → paste the code.
4. **Create, Caption & Download** — Use **Audio Stickers** for tap-to-play sound stickers, **Regular Stickers** for local imports, memes, movable multi-text captions, and online sticker packs, or **Download** to save YouTube / Reels media to your Gallery.

> **Tip:** Send stickers to **You (Self Chat)** first — tap them in WhatsApp to hear the sound, star them to Favorites, or forward them to any chat!

---

## 💻 Browser Extension — Quick Start

Works on **Chrome 111+**, **Brave**, **Edge**, **Opera**, **Vivaldi**, and **Arc**.

1. Download and unzip [`SoundSticker-v1.7.0-extension.zip`](https://github.com/AmIAnshu/SoundSticker/releases/tag/extension-v1.7.0).
2. Open `chrome://extensions`, turn on **Developer mode** (top right), and click **Load unpacked** → select the unzipped folder.
3. Open [web.whatsapp.com](https://web.whatsapp.com/), click the **SoundSticker** icon in your toolbar, and start creating stickers.

---

## 📚 More Guides & Technical Details

<details>
<summary><strong>🌐 Use the Browser Extension on Android (Mises / Kiwi Browser)</strong></summary>

1. Install **Mises Browser** from the Play Store.
2. Download [`SoundSticker-v1.7.0-extension.zip`](https://github.com/AmIAnshu/SoundSticker/releases/tag/extension-v1.7.0).
3. Open **Extensions** → toggle **Developer mode** ON → tap **`+ (from .zip/.crx/.user.js)`** → pick the ZIP file.
4. Open [web.whatsapp.com](https://web.whatsapp.com/) with **Desktop site** enabled and tap the floating **`🔊 Sticker`** button.

</details>

<details>
<summary><strong>❓ Troubleshooting &amp; Updating</strong></summary>

- **Updating without losing your linked WhatsApp session:** From **v1.8.0+**, SoundSticker checks for new `android-v*` releases automatically and installs updates right inside the app (verifying our RSA-4096 release certificate before opening the installer). You can also install over your existing app via `adb install -r SoundSticker-v2.0.0.apk` — never uninstall first! *(Only needed to uninstall once if upgrading from legacy debug `v1.5.0`.)*
- **Pairing code didn't finish linking:** Keep SoundSticker running in the background while entering the 8-digit code in WhatsApp (don't swipe it from Recents).
- **Sticker plays silently on a friend's phone:** Make sure you sent it via **`🔊 Send Audio Sticker`** (not a standard silent sticker pack) and that the recipient has an up-to-date WhatsApp version.
- **Optional local `yt-dlp` fallback (Desktop):** Direct YouTube & Reels loading works out of the box. For age-restricted or very long desktop YouTube videos, you can optionally run `npm run helper`.

</details>

<details>
<summary><strong>🔒 Security &amp; Privacy</strong></summary>

- **100% On-Device:** Video/audio encoding, Signal E2E encryption, and WhatsApp media uploads happen directly on your device — zero third-party backend servers.
- **Signed & Hardened Android Release:** R8-shrunk, non-debuggable (`debuggable=false`), signed with a dedicated **RSA-4096** release key (APK Signature v2 + v3), zero dangerous runtime permissions.
- **Hardware-Backed Encryption:** WhatsApp Signal/Noise keys in `soundsticker_wa.db` are encrypted at rest with **AndroidKeyStore AES-256-GCM** (`allowBackup=false`).
- **Strict Network & WebView Isolation:** Origin-locked WebView + strict CSP, HTTPS-only CDN allowlists (`*.googlevideo.com`, `*.cdninstagram.com`, `*.fbcdn.net`, `www.myinstants.com`, `api.memegen.link`, `i.imgflip.com`, `stickerapi.sbs`, `cdn.stickers.gg`, `*.whatsapp.net`), per-hop redirect SSRF validation, `80 MB` audio-sticker / `250 MB` downloader caps, and PII-redacted logs.
- **109 Automated Tests:** `56` JS/UI/Instagram/live-breach tests (`npm test`) + `53` Android `:app` security & unit tests (`testDebugUnitTest`).

</details>

<details>
<summary><strong>🛠️ Developers — Project Structure, Build &amp; Tests</strong></summary>

```text
SoundSticker/
├── assets/          # Animated ASCII README banners (banner.svg, workflow.svg)
├── manifest.json    # Chromium Manifest V3 extension
├── background.js    # Service worker (YouTube, Instagram Reels, MyInstants, DNR rules)
├── src/             # Extension studio, 30fps WebP/Opus encoder & providers
├── helper/          # Optional local yt-dlp helper (Desktop)
├── tests/           # 56 extension, addon UI & breach tests (npm test)
└── android/         # Native Android App (Kotlin + WebView Studio + :wa-core)
    ├── app/         # Studio UI, Regular Stickers, Caption Editor, Downloader, providers, MP4 trimmer
    └── wa-core/     # Pure-Kotlin WhatsApp Multi-Device + Signal E2E Audio Sticker engine
```

```bash
# Run browser extension + breach tests
npm test

# Build & test Android app (requires JDK 17 + Android SDK API 35)
cd android && ./gradlew testDebugUnitTest assembleDebug
```

See [android/README.md](android/README.md) for detailed Android architecture notes.

</details>

<details>
<summary><strong>📄 License &amp; Credits</strong></summary>

- **Browser Extension** (`manifest.json`, `background.js`, `src/`, `helper/`, `tests/`): **MIT License** — see [LICENSE](LICENSE).
- **Android App** (`android/`, linking `:wa-core`): **GNU General Public License v3.0 (GPLv3)** — see [android/LICENSE](android/LICENSE) and [android/wa-core/NOTICE](android/wa-core/NOTICE).
  - `:wa-core` builds on [Tether](https://github.com/vijay-kartik/Tether) (GPLv3) and [whatsmeow](https://github.com/tulir/whatsmeow) (MPL-2.0), and links `signal-protocol-java` / `curve25519-java` (GPLv3).

</details>
