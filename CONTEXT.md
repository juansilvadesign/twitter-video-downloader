# CONTEXT.md — Twitter Video Downloader

Product and architecture brief. The operating rules are in [`CLAUDE.md`](CLAUDE.md); planned work is
in [`BACKLOG.md`](BACKLOG.md). Origin/spec history: `knowledge/ideas/twitter-video-downloader.md`.

## What it is and why

A personal MV3 extension to download Twitter/X videos **without the ssstwitter.com round-trip**, and
specifically to get a file that **fits a size cap** (Discord rejects video over 10 MB). The headline
feature is: set a max size, and the extension downloads the highest-resolution variant that stays
under it — killing the "download → too big → redo smaller" loop.

It is deliberately **not** an extension of the sibling `one-click-video-downloader`: that tool's
value is one-click auto-detect, which grabs the wrong video on Twitter pages where several videos
play at once. Here selection is always explicit (which tweet's button, or which pasted link).

## How Twitter serves video (the constraints that shaped everything)

- **HLS, not progressive MP4.** A master `.m3u8` → per-resolution media playlists → fragmented-MP4
  segments (`#EXT-X-MAP` init `.mp4` + `.m4s` segments). On the `amplify_video` shard segments are
  separate `.m4s` files; the player's `<video>.src` is a `blob:` MSE URL (not downloadable directly).
- **Video and audio are separate renditions** (`#EXT-X-MEDIA TYPE=AUDIO`, AAC at 32k/64k/128k). A
  video variant carries no audio — you must fetch a matching audio rendition and **mux** them.
- **Discrete bitrate ladder** (e.g. 2160×2880 → 320×426), so size-capped selection has real choices.
- **Source size evidence is available before media download, but is not the final cap:** exact only
  when every range/HEAD status, host, and length validates; otherwise the whole candidate uses a
  labeled conservative bandwidth-duration estimate. mp4box adds container/fragment bytes, so the
  authoritative cap check is the actual post-remux Blob and may force an automatic lower rendition.
- **Remux needs no transcode.** Segments are clean H.264 + AAC fMP4; concatenating each track and
  re-containerizing into one MP4 is enough — **mp4box.js (~1 MB), not ffmpeg.wasm (~25 MB)**.
- **Benign quirk:** Twitter's B-frames make ffmpeg emit a non-monotonic-DTS warning on `-c copy`;
  it's intrinsic (PTS stays monotonic), harmless, and present in yt-dlp's output too.

These were validated empirically — in the browser (CORS/DOM probes) and in Node against a live
tweet (`spike/`). See `spike/README.md` and the Findings in the idea capture.

## Architecture

```
content.js ──(directly owned status id)──┐
                                        ├─► background.js (strict validation, one-job gate,
popup.js ──(status/raw HLS + MiB cap)────┘       offscreen route, Downloads completion)
                                                      │
                                                      ▼  correlated result / lifecycle cleanup
                                 offscreen.html/js  (full DOM + host-permission fetch)
                                                      │
   lib/pipeline.js        canonical resolve → measure → fetch → remux → inspect → final-cap loop
   lib/content-dom.js     direct permalink/player/action ownership + stale-control repair
   lib/contract.js        supported URLs, 1–500 MiB cap, safe filenames
   lib/parse-hls.js       bounded VOD master/media parsing; range/encryption/codec boundaries
   lib/select-variant.js  compatible A/V candidates; exact/conservative evidence + mux reserve
   lib/fetch-stream.js    strict whole/range responses → validated fMP4 Uint8Array
   lib/mux-mp4box.js      explicit sample completion, remux, output tracks/dimensions/duration
                                                      │
                    fitting Blob → local URL → chrome.downloads complete → revoke URL
```

**Why the offscreen document:** mp4box touches `window` and needs `URL.createObjectURL`, neither of
which exists in an MV3 service worker; an offscreen document is a real hidden page that has them, and
its `fetch` carries exact host permissions for `cdn.syndication.twimg.com` and
`video.twimg.com` (no CORS block). The SW stays a thin router owning only
`chrome.downloads`.

### The two halves

- **`extension/`** — the shipped product (see `extension/README.md`, incl. the Gotchas section).
- **`spike/`** — the opt-in no-UI Node live validator. Its parser/selection/fetch files now re-export
  the canonical extension core, while Node-only adapters write outputs and run ffmpeg/ffprobe.
- **`tests/`** — deterministic offline text, HTTP, DOM, Chrome-API, and generated H.264/AAC fixture
  evidence. External Apple/Twitter availability is not required by the test command.

### Supporting

- `assets/logo/` — brand logo (`logo.png` black rounded-square app icon; `-nobg` and `.svg` variants).
  Extension `icons/` are downscaled from `logo.png`.
- `assets/icons/download.svg` — the action-bar download glyph (used in `content.js`, recolored to
  `currentColor` so the CSS hover applies).
- `webfont-converter`, `one-click-video-downloader` — sibling personal projects, unrelated runtime.

## Current state

**Historical MVP proof exists; Milestone C is offline-green and live-pending.** The 2026-06-24
Chrome run confirmed the original action → syndication → A/V remux → Downloads wiring on one
authorized `amplify_video` post. C now closes the known wrong-owner, incomplete-size, bad-range,
and final-overhead holes in code and synthetic fixtures. It is not released until the authorized
Chrome/Edge/X/playback/Discord matrix in `evidence/milestone-c.md` passes.

## Key decisions (history)

- Standalone, not an extension of one-click (multi-video pages break auto-detect).
- HLS + mp4box remux over progressive MP4 — the HLS ladder gives finer size control, and the
  syndication API's progressive MP4 variants are a limited fallback only.
- Offscreen document for the DOM/blob/fetch context; SW for routing + downloads.
- Syndication `tweet-result` (react-tweet token) as the no-auth m3u8 resolver — the one fragile
  external dependency; a page/network `.m3u8` sniff is the documented fallback.
- Binary MiB with an inclusive final Blob boundary; exact source bytes are evidence, not success.
- One canonical core under `extension/lib/`; the spike consumes re-exports instead of maintaining
  a browser/Node policy fork.
- Same-tweet ambiguity refuses by default; an explicit `/video/<n>` popup URL may choose one.
