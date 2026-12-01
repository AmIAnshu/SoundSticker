import test from "node:test";
import assert from "node:assert/strict";

import {
  parseInstagramUrl,
  shortcodeToMediaId,
  isAllowedInstagramMediaUrl,
  isAllowedInstagramPageUrl,
  extractInstagramMediaFromGraphql,
} from "../src/providers/instagram.js";

test("parseInstagramUrl parses reels, user reels, posts, tv, instagr.am, share links, and shared text", () => {
  const cases = [
    ["https://www.instagram.com/reel/Cop84x6u7CP/?igsh=MzRlODBiNWFlZA==", "Cop84x6u7CP", "reel"],
    ["https://instagram.com/reels/Chunk8-jurw/", "Chunk8-jurw", "reel"],
    ["https://www.instagram.com/enbiggen/reel/Cop84x6u7CP/", "Cop84x6u7CP", "reel"],
    ["https://www.instagram.com/p/CDUMkliABpa/", "CDUMkliABpa", "p"],
    ["https://m.instagram.com/tv/BkfuX9UB-eK/", "BkfuX9UB-eK", "tv"],
    ["https://instagr.am/reel/Cop84x6u7CP/", "Cop84x6u7CP", "reel"],
    ["Check out this reel! https://www.instagram.com/reel/Cop84x6u7CP/ lol", "Cop84x6u7CP", "reel"],
  ];
  for (const [input, expectedCode, expectedKind] of cases) {
    const p = parseInstagramUrl(input);
    assert.ok(p, `Expected parsed result for ${input}`);
    assert.equal(p.shortcode, expectedCode);
    assert.equal(p.kind, expectedKind);
  }

  const share = parseInstagramUrl("https://www.instagram.com/share/reel/BAKe12345_abc/");
  assert.ok(share);
  assert.equal(share.shortcode, null);
  assert.equal(share.kind, "share");
  assert.equal(share.shareUrl, "https://www.instagram.com/share/reel/BAKe12345_abc/");

  // Invalid / non-Instagram URLs rejected
  assert.equal(parseInstagramUrl("https://www.youtube.com/watch?v=dQw4w9WgXcQ"), null);
  assert.equal(parseInstagramUrl("https://evil.com/reel/Cop84x6u7CP/"), null);
  assert.equal(parseInstagramUrl("https://user:pass@www.instagram.com/reel/Cop84x6u7CP/"), null);
  assert.equal(parseInstagramUrl("https://www.instagram.com/reel/../../etc/passwd"), null);
  assert.equal(parseInstagramUrl("https://www.instagram.com/reel/Cop84x6u7CP/?" + "a".repeat(2500)), null);
});

test("shortcodeToMediaId converts Instagram shortcodes to exact numeric media IDs", () => {
  assert.equal(shortcodeToMediaId("Chunk8-jurw"), "2913440072144448240");
  assert.equal(shortcodeToMediaId("Cop84x6u7CP"), "3038227208318201999");
  assert.equal(shortcodeToMediaId("CDUMkliABpa"), "2365570995034528346");
  assert.throws(() => shortcodeToMediaId("bad;drop"));
});

test("BREACH [SSRF]: Instagram media & page allowlists block internal IPs, HTTP, userinfo, and alt ports", () => {
  assert.equal(isAllowedInstagramMediaUrl("https://instagram.fdel5-3.fna.fbcdn.net/o1/v/t16/f2/m86/video.mp4"), true);
  assert.equal(isAllowedInstagramMediaUrl("https://scontent-bom2-1.cdninstagram.com/v/t50.2886-16/reel.mp4"), true);
  assert.equal(isAllowedInstagramPageUrl("https://www.instagram.com/reel/Cop84x6u7CP/"), true);

  for (const bad of [
    "http://instagram.fdel5-3.fna.fbcdn.net/video.mp4",
    "https://127.0.0.1/video.mp4",
    "https://169.254.169.254/latest/meta-data/",
    "https://evil.com/fbcdn.net/video.mp4",
    "https://scontent.cdninstagram.com@evil.com/video.mp4",
    "https://scontent.cdninstagram.com:8443/video.mp4",
    "file:///etc/passwd",
  ]) {
    assert.equal(isAllowedInstagramMediaUrl(bad), false, `Must block media SSRF URL: ${bad}`);
  }
  assert.equal(isAllowedInstagramPageUrl("https://evil.com/reel/abc/"), false);
  assert.equal(isAllowedInstagramPageUrl("http://www.instagram.com/reel/abc/"), false);
});

test("extractInstagramMediaFromGraphql extracts direct video, carousel video, and blocks poisoned SSRF URLs", () => {
  const gqlOk = {
    data: {
      xig_polaris_media: {
        if_not_gated_logged_out: {
          user: { username: "enbiggen" },
          caption: { text: "Indiana Jones meme clip" },
          video_versions: [
            { type: 101, url: "https://instagram.fdel5-3.fna.fbcdn.net/v/reel.mp4" },
          ],
        },
      },
    },
  };
  const s = extractInstagramMediaFromGraphql(gqlOk, "Cop84x6u7CP");
  assert.ok(s);
  assert.equal(s.title, "Indiana Jones meme clip");
  assert.equal(s.author, "enbiggen");
  assert.equal(s.url, "https://instagram.fdel5-3.fna.fbcdn.net/v/reel.mp4");

  const gqlCarousel = {
    data: {
      xig_polaris_media: {
        if_not_gated_logged_out: {
          user: { username: "creator" },
          carousel_media: [
            { image_versions2: {} },
            { video_versions: [{ url: "https://scontent.cdninstagram.com/v/slide2.mp4" }] },
          ],
        },
      },
    },
  };
  const sc = extractInstagramMediaFromGraphql(gqlCarousel, "ABCDE12345");
  assert.ok(sc);
  assert.equal(sc.url, "https://scontent.cdninstagram.com/v/slide2.mp4");

  // Poisoned SSRF media URL must be ignored/rejected
  const gqlPoisoned = {
    data: {
      xig_polaris_media: {
        if_not_gated_logged_out: {
          video_versions: [{ url: "https://169.254.169.254/latest/meta-data/" }],
        },
      },
    },
  };
  assert.equal(extractInstagramMediaFromGraphql(gqlPoisoned, "Cop84x6u7CP"), null);
});
