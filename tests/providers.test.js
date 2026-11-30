import test from "node:test";
import assert from "node:assert/strict";
import {
  parseTimeParam,
  parseYouTubeUrl,
  parseDurationText,
  extractYtInitialData,
  parseYouTubeSearchPage,
  parseYouTubeSearchResponse,
  blendVideosAndShorts,
  suggestYouTube,
  resolveYouTubeVideo,
  selectBestMuxedFormat,
  resolveYouTubeStream,
} from "../src/providers/youtube.js";
import {
  parseMyInstantsHtml,
  isAllowedMyInstantsAudioUrl,
} from "../src/providers/myinstants.js";
import {
  normalizeHelperUrl,
  checkHelperHealth,
  fetchClipFromHelper,
} from "../src/providers/helper.js";

test("parseTimeParam handles numeric and h/m/s formats", () => {
  assert.equal(parseTimeParam("45"), 45);
  assert.equal(parseTimeParam("1m20s"), 80);
  assert.equal(parseTimeParam("1h2m3s"), 3723);
  assert.equal(parseTimeParam(""), 0);
  assert.equal(parseTimeParam("invalid"), 0);
});

test("parseYouTubeUrl parses watch, short, shorts, embed, and timestamps", () => {
  assert.deepEqual(parseYouTubeUrl("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42"), {
    videoId: "dQw4w9WgXcQ",
    startSec: 42,
    canonicalUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
  });

  assert.deepEqual(parseYouTubeUrl("https://youtu.be/dQw4w9WgXcQ?t=1m10s"), {
    videoId: "dQw4w9WgXcQ",
    startSec: 70,
    canonicalUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
  });

  assert.deepEqual(parseYouTubeUrl("youtube.com/shorts/abcDEF12345"), {
    videoId: "abcDEF12345",
    startSec: 0,
    canonicalUrl: "https://www.youtube.com/watch?v=abcDEF12345",
  });

  assert.equal(parseYouTubeUrl("https://evil.com/watch?v=dQw4w9WgXcQ"), null);
  assert.equal(parseYouTubeUrl("cat meme funny"), null);
});

test("parseDurationText parses mm:ss and hh:mm:ss", () => {
  assert.equal(parseDurationText("0:14"), 14);
  assert.equal(parseDurationText("2:05"), 125);
  assert.equal(parseDurationText("1:01:01"), 3661);
  assert.equal(parseDurationText("LIVE"), null);
});

test("extractYtInitialData safely parses embedded JSON with nested braces and strings", () => {
  const html = `<html><script>var ytInitialData = {"a":{"b":"hello } world \\"quoted\\""},"c":[1,2]};</script></html>`;
  const data = extractYtInitialData(html);
  assert.deepEqual(data, { a: { b: 'hello } world "quoted"' }, c: [1, 2] });
  assert.equal(extractYtInitialData("<html>no data</html>"), null);
});

test("parseYouTubeSearchResponse extracts standard videos AND Shorts and skips live streams", () => {
  const sample = {
    contents: {
      twoColumnSearchResultsRenderer: {
        primaryContents: {
          sectionListRenderer: {
            contents: [
              {
                itemSectionRenderer: {
                  contents: [
                    {
                      videoRenderer: {
                        videoId: "catMeme1234",
                        title: { runs: [{ text: "Huh Cat Meme" }] },
                        ownerText: { runs: [{ text: "MemeHub" }] },
                        lengthText: { simpleText: "0:09" },
                        thumbnail: { thumbnails: [{ url: "https://i.ytimg.com/vi/catMeme1234/mqdefault.jpg" }] },
                      },
                    },
                    {
                      shortsLockupViewModel: {
                        entityId: "shorts-shelf-item-shortVid123",
                        accessibilityText: "Funny Cat Short, 50K views - play Short",
                        onTap: {
                          innertubeCommand: {
                            reelWatchEndpoint: {
                              videoId: "shortVid123",
                              thumbnail: { thumbnails: [{ url: "https://i.ytimg.com/vi/shortVid123/frame0.jpg" }] },
                            },
                          },
                        },
                      },
                    },
                    {
                      videoRenderer: {
                        videoId: "liveStr1234",
                        title: { runs: [{ text: "24/7 Live Stream" }] },
                      },
                    },
                  ],
                },
              },
            ],
          },
        },
      },
    },
  };

  const items = parseYouTubeSearchResponse(sample, 10);
  assert.equal(items.length, 2);
  assert.equal(items[0].videoId, "catMeme1234");
  assert.equal(items[0].durationSec, 9);
  assert.equal(items[1].videoId, "shortVid123");
  assert.equal(items[1].isShort, true);
  assert.equal(items[1].durationText, "Short");
});

test("parseYouTubeSearchPage extracts continuationToken and views/published metadata", () => {
  const sample = {
    contents: [
      {
        videoRenderer: {
          videoId: "abc12345678",
          title: { runs: [{ text: "Cat Meme Full" }] },
          ownerText: { runs: [{ text: "ChannelA" }] },
          lengthText: { simpleText: "1:15" },
          shortViewCountText: { simpleText: "1.2M views" },
          publishedTimeText: { simpleText: "2 months ago" },
        },
      },
      {
        continuationItemRenderer: {
          continuationEndpoint: {
            continuationCommand: { token: "CONT_TOKEN_XYZ" },
          },
        },
      },
    ],
  };
  const page = parseYouTubeSearchPage(sample);
  assert.equal(page.videos.length, 1);
  assert.equal(page.videos[0].viewsText, "1.2M views");
  assert.equal(page.videos[0].publishedText, "2 months ago");
  assert.equal(page.continuationToken, "CONT_TOKEN_XYZ");
});

test("blendVideosAndShorts interleaves videos and caps shorts so videos are never drowned out", () => {
  const videos = Array.from({ length: 8 }, (_, i) => ({ videoId: `vid0000000${i}`, isShort: false }));
  const shorts = Array.from({ length: 20 }, (_, i) => ({ videoId: `sht0000000${i}`, isShort: true }));
  const blended = blendVideosAndShorts(videos, shorts, 2);
  assert.equal(blended.length, 10);
  assert.equal(blended.filter((x) => !x.isShort).length, 8);
  assert.equal(blended.filter((x) => x.isShort).length, 2);
  assert.equal(blended[0].isShort, false);
  assert.equal(blended[3].isShort, true);
});

test("suggestYouTube parses Google/YouTube firefox suggest response", async () => {
  const mockFetch = async () => ({
    ok: true,
    json: async () => ["cat m", ["cat meme", "cat meowing", "cat meow sound"]],
  });
  const list = await suggestYouTube("cat m", { fetchImpl: mockFetch, limit: 2 });
  assert.deepEqual(list, ["cat meme", "cat meowing"]);
});

test("selectBestMuxedFormat prefers itag 18 direct MP4 URL", () => {
  const playerJson = {
    streamingData: {
      formats: [
        { itag: 22, mimeType: "video/mp4", url: "https://rr1.googlevideo.com/videoplayback?itag=22" },
        { itag: 18, mimeType: 'video/mp4; codecs="avc1.42001E, mp4a.40.2"', url: "https://rr1.googlevideo.com/videoplayback?itag=18" },
      ],
    },
  };
  const fmt = selectBestMuxedFormat(playerJson);
  assert.equal(fmt.itag, 18);
});

test("resolveYouTubeStream returns normalized stream metadata", async () => {
  const mockFetch = async () => ({
    ok: true,
    json: async () => ({
      playabilityStatus: { status: "OK" },
      videoDetails: { title: "Keyboard Cat", author: "CatChannel", lengthSeconds: "55" },
      streamingData: {
        formats: [
          {
            itag: 18,
            mimeType: 'video/mp4; codecs="avc1.42001E, mp4a.40.2"',
            url: "https://rr1.googlevideo.com/videoplayback?itag=18",
            contentLength: "1805587",
            width: 480,
            height: 360,
          },
        ],
      },
    }),
  });
  const stream = await resolveYouTubeStream("J---aiyznGQ", { fetchImpl: mockFetch });
  assert.equal(stream.title, "Keyboard Cat");
  assert.equal(stream.durationSec, 55);
  assert.equal(stream.itag, 18);
  assert.equal(stream.mimeType, "video/mp4");
  assert.equal(stream.contentLength, 1805587);
});

test("resolveYouTubeVideo resolves metadata with mocked oEmbed", async () => {
  const mockFetch = async () => ({
    ok: true,
    json: async () => ({
      title: "Maxwell the Cat",
      author_name: "CatChannel",
      thumbnail_url: "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
    }),
  });
  const item = await resolveYouTubeVideo("https://youtu.be/dQw4w9WgXcQ?t=5", { fetchImpl: mockFetch });
  assert.equal(item.videoId, "dQw4w9WgXcQ");
  assert.equal(item.startSec, 5);
  assert.equal(item.title, "Maxwell the Cat");
});

test("parseMyInstantsHtml parses sound buttons and blocks unsafe paths", () => {
  const html = `
    <div class="instant">
      <button onclick="play('/media/sounds/vine-boom.mp3', 'loader', '1')"></button>
      <a href="/en/instant/vine-boom-123/" class="instant-link">Vine Boom &amp; Echo</a>
    </div>
    <div class="instant">
      <button onclick="play('/media/sounds/../secret.mp3', 'loader', '2')"></button>
      <a href="/en/instant/bad/" class="instant-link">Traversal</a>
    </div>
  `;
  const items = parseMyInstantsHtml(html, 10);
  assert.equal(items.length, 1);
  assert.equal(items[0].title, "Vine Boom & Echo");
  assert.equal(items[0].audioUrl, "https://www.myinstants.com/media/sounds/vine-boom.mp3");
});

test("isAllowedMyInstantsAudioUrl enforces origin and path safety", () => {
  assert.equal(isAllowedMyInstantsAudioUrl("https://www.myinstants.com/media/sounds/bruh.mp3"), true);
  assert.equal(isAllowedMyInstantsAudioUrl("https://evil.com/media/sounds/bruh.mp3"), false);
  assert.equal(isAllowedMyInstantsAudioUrl("https://www.myinstants.com/media/sounds/../../etc/passwd.mp3"), false);
});

test("normalizeHelperUrl permits localhost/127.0.0.1 and https only", () => {
  assert.equal(normalizeHelperUrl("http://localhost:3847/"), "http://localhost:3847");
  assert.equal(normalizeHelperUrl("http://127.0.0.1:9000"), "http://127.0.0.1:9000");
  assert.equal(normalizeHelperUrl("https://helper.example.com/"), "https://helper.example.com");
  assert.throws(() => normalizeHelperUrl("http://example.com"));
});

test("checkHelperHealth and fetchClipFromHelper handle responses cleanly", async () => {
  const health = await checkHelperHealth("http://localhost:3847", {
    fetchImpl: async () => ({ ok: true, json: async () => ({ ok: true, version: "1.0.0", ytdlp: true }) }),
  });
  assert.equal(health.ok, true);
  assert.equal(health.ytdlp, true);

  const sampleBytes = new Uint8Array([0, 1, 2, 3, 4]);
  const clip = await fetchClipFromHelper(
    "http://localhost:3847",
    { url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ", start: 0, end: 5 },
    {
      fetchImpl: async () => ({
        ok: true,
        headers: new Headers({
          "content-type": "video/mp4",
          "content-disposition": 'attachment; filename="yt-dQw4w9WgXcQ.mp4"',
        }),
        arrayBuffer: async () => sampleBytes.buffer,
      }),
    }
  );
  assert.equal(clip.mimeType, "video/mp4");
  assert.equal(clip.filename, "yt-dQw4w9WgXcQ.mp4");
  assert.equal(clip.bytes.length, 5);
});
