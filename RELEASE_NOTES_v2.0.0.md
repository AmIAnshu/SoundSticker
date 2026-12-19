# SoundSticker Android v2.0.0

**Release tag:** `android-v2.0.0`
**Asset filename:** `SoundSticker-v2.0.0.apk` *(required to match the in-app Atom update fallback)*
**Version:** `versionName = "2.0.0"`, `versionCode = 11`

> Install directly over any existing `v1.6.0+` signed release using `adb install -r SoundSticker-v2.0.0.apk` or the in-app updater — your linked WhatsApp session and saved stickers are preserved as long as it is signed with the same RSA-4096 release keystore.

## What's New in v2.0.0

### New Tabs (Navigation Reorganized)
- **Audio Stickers** (renamed from Create) — all existing tap-to-play audio sticker creation stays untouched.
- **Regular Stickers** — silent WhatsApp stickers with three subtabs:
  - **Local Import:** pick any photo, GIF, or short video, toggle **Fit (transparent pad)** or **Fill 1:1**, add custom captions on static photos, and save to any pack.
  - **Memes:** browse trending meme templates or search across meme templates and online stickers (`memegen.link`, `imgflip`, `stickers.gg`).
  - **Packs:** browse **Trending** / **Latest** or **search sticker packs** with multi-word fallback ranking, preview stickers inside a pack, and import up to 30 static stickers into a clean new pack ready for WhatsApp.
- **Download** — save media straight to your phone's Gallery (up to 250 MB):
  - **YouTube videos** with a quality selector (MP4).
  - **Instagram Reels** download immediately with no extra picker.
  - **Audio Only (`.m4a`)** across both platforms with DASH-to-`.m4a` remuxing for broad Android playback compatibility.

### Movable Multi-Text Caption Editor
- Works for both **Meme templates** and **locally imported static photos**.
- Add up to **8 independent text layers**, drag any layer anywhere on the `512×512` preview with touch gestures, and edit multi-line text.
- **7 built-in font styles:** `Meme`, `Sans`, `Narrow`, `Serif`, `Mono`, `Casual`, and `Script`.
- **5 text colors** (White, Yellow, Black, Red, Cyan), **size slider** (`24–72px`), **outline toggle**, **Fit / Fill 1:1** toggle, and clean preview-only selection box excluded from exported `≤ 100 KB` WebP stickers.

### Fixes & Polishing
- Fixed vertical scrolling across **Regular Stickers** (Memes default/search, Packs list, opened Pack detail) and **Download** tabs.
- Added **Clear** button and pagination continuity to the **Packs** search bar.
- Added strict HTTPS-only host allowlists (`api.memegen.link`, `i.imgflip.com`, `stickerapi.sbs`, `cdn.stickers.gg`), per-hop redirect SSRF validation, cancellation tokens, and zero-XSS DOM rendering across all new features.

## Verification
- `npm test`: **56/56 passing**
- Gradle `:app:testDebugUnitTest --rerun-tasks`: **53/53 passing**
- Side-by-side device testing verified on Android (`CPH2487`).
- Full R8-minified **release-signed APK** verification pending signing with the RSA-4096 release keystore before publishing.
