<p align="center">
  <img src="icons/icon-128.png" width="96" alt="SoundSticker" />
</p>

<h1 align="center">SoundSticker</h1>

<p align="center">
  Create and send WhatsApp stickers with sound right inside WhatsApp Web — from YouTube, meme sounds, or local files.
</p>

---

## Features

| Feature | What it does |
| --- | --- |
| **YouTube Search & Links** | Search YouTube videos & Shorts (with filters, autocomplete, and Load More) or paste any YouTube link to load it directly in the extension. |
| **Meme Soundboard** | Search & preview meme sounds (MyInstants) and pair them with any image, GIF, or muted video. |
| **Trim & Manual Crop** | Trim exact moments with quick presets (`3s`/`5s`/`8s`/`10s`) and frame clips with **Fit**, **Center Crop**, or **Manual Crop** (1:1 or freeform). |
| **Local Files** | Still upload your own downloaded videos, images + audio, or GIFs + audio. |
| **1-Click Auto-Create** | Automatically tunes quality & FPS under WhatsApp's 1 MB limit and sends straight to your open chat. |

---

## Installation (Desktop)

Works on **Chrome 111+**, **Brave**, **Edge**, **Opera**, **Vivaldi**, and **Arc** *(Firefox & Safari are unsupported due to missing WebP canvas / WebCodecs Opus encoding)*.

1. Click the green **Code** button above → **Download ZIP**, then extract the folder.
2. Open `chrome://extensions` (or `brave://extensions` / `edge://extensions`).
3. Turn on **Developer mode** (top right) and click **Load unpacked**.
4. Select the extracted **SoundSticker** folder.
5. Open [web.whatsapp.com](https://web.whatsapp.com/), click the **SoundSticker** icon in your toolbar, and start making stickers.

## Installation (Android Phone — Mises / Kiwi Browser)

1. Install **Mises Browser** (Play Store) on your Android phone.
2. Download `SoundSticker-v1.4.0.zip` from [Releases](https://github.com/AmIAnshu/SoundSticker/releases).
3. In Mises Browser, open the **Extensions** button → toggle **Developer mode** ON → tap **`+ (from .zip/.crx/.user.js)`** → pick `SoundSticker-v1.4.0.zip`.
4. Open [web.whatsapp.com](https://web.whatsapp.com/) with **Desktop site** enabled, link WhatsApp once, and tap the floating **`🔊 Sticker`** button!

---

## Quick Usage

1. Search a YouTube video (or paste a YouTube link) and click it to load directly into the trimmer.
2. Drag the green handles to trim your clip, and pick **Fit**, **Center Crop**, or **✂ Manual Crop**.
3. Click **⚡ Auto-Create Sticker** → **Send to WhatsApp**.

---

## Optional: Local `yt-dlp` Fallback

Direct YouTube loading works out of the box with no setup. If you ever hit an age-restricted or very long video and have Node.js + `yt-dlp` installed, you can optionally run:

```bash
npm run helper
```

## Tests

```bash
npm test
```
