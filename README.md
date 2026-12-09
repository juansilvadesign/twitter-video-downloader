# Twitter Video Downloader

A private Manifest V3 Chrome/Edge extension that downloads **one explicitly
selected Twitter/X video** as the best supported HLS rendition conservatively
known to fit a final-file cap. Processing stays in the browser: no server,
native host, analytics, history, bulk collection, or transcoding.

Status: version `0.1.0` has a historically verified Chrome MVP. Milestone C's
correct-selection and final-cap implementation now passes its complete offline
fixture suite, but the new release is **not yet declared shipped**: authorized
live Chrome/Edge/X playback and Discord evidence remains open in
[`evidence/milestone-c.md`](evidence/milestone-c.md).

Idea/spec history: [`knowledge/ideas/twitter-video-downloader.md`](../../ideas/twitter-video-downloader.md).

## What Milestone C guarantees in code

- The popup accepts only HTTPS `x.com`/`twitter.com` status URLs or raw HTTPS
  `video.twimg.com` `.m3u8` masters. Schemes, credentials, fragments, custom
  ports, unrelated hosts, and malformed links fail before network work.
- A post button binds one direct article timestamp permalink to one directly
  owned video and one real action bar. Nested quote/reply/sibling players cannot
  donate their id or media.
- Visible same-tweet multi-player ambiguity refuses at the button. If additional
  attachments are only exposed by tweet metadata, the resolver refuses before
  any HLS/media fetch. A pasted `/status/<id>/video/<n>` URL can select one
  attachment explicitly.
- The cap is **MiB** (1 MiB = 1,048,576 bytes), inclusive, 1–500 MiB, default
  10 MiB. Fractional input is converted down to a whole-byte boundary; summaries
  display two decimals, while the actual post-remux `Blob.size` comparison uses
  exact integer bytes.
- Missing/failed HEAD evidence never becomes zero. The whole candidate uses a
  labeled conservative bitrate estimate or refuses if it cannot establish one.
- Selection keeps each H.264 video paired with compatible separate AAC audio,
  reserves measured mp4box overhead, then checks the real MP4. If it is still
  oversized, the pipeline tries a bounded next-lower existing rendition and
  never transcodes or saves an over-cap file.
- Ranged media requires exact HTTP 206 and matching `Content-Range`; whole media,
  manifest, host, content type, byte length, fMP4 boxes, tracks, dimensions, and
  duration are validated before browser save.
- Chrome Downloads must report `complete`; interruption/rejection is an error.
  Blob URLs are revoked on terminal state with a bounded fallback.
- One job runs at a time. A concurrent click receives `BUSY`; richer queue,
  cancellation, recovery, and continuous progress remain Milestone D.

Supported media is finite VOD fMP4/CMAF with H.264 video and optional separate
AAC audio. Live/event playlists, encryption/DRM, discontinuities, changing init
maps, unsupported codecs, muxed A/V variants, and malformed or unbounded
playlists fail closed.

## Install and verify from a clean checkout

Requirements for the full offline release check: Node 22, npm, ffmpeg, and
ffprobe.

```bash
npm ci
npm run check
```

`npm test` runs 14 deterministic offline test files covering the canonical
parser, sizing/selection, HTTP/ranges, real synthetic remux, final-cap fallback,
tweet resolution, DOM ownership/rerenders, popup, background/offscreen message
contracts, Chrome Downloads lifecycle, manifest, privacy, and Node/browser
parity. `npm run test:decode` also checks pinned A/V and video-only output hashes
with ffprobe and full ffmpeg decodes.

Load the unpacked extension:

1. Open `chrome://extensions` or `edge://extensions`.
2. Enable Developer mode.
3. Choose **Load unpacked** and select this repository's `extension/` directory.
4. Reload an X/Twitter tab after each extension update.
5. Click the per-post arrow, or use the toolbar popup with a supported tweet/raw
   HLS URL and final cap.

Chrome/Edge 109 is the provisional API floor because `chrome.offscreen` begins
at Chrome 109. Current local executables are Chrome `151.0.7922.138` and Edge
`151.0.4129.93`, but C's clean-profile live matrix is still pending; see the
evidence record rather than treating installed versions as passed versions.

To update an unpacked checkout, pull the reviewed change, run `npm ci` and
`npm run check`, then click **Reload** on the extension card and reload X. To
roll back, check out the last known-good commit, repeat those steps, and do not
reuse evidence from a different commit/version.

## Firefox

A Firefox build is generated from the same `extension/` folder; only the manifest (event-page
background, `browser_specific_settings.gecko`, Chrome-only permissions removed) differs.

```bash
node scripts/build-firefox.mjs                                  # → dist/firefox/
npx web-ext lint  -s dist/firefox                               # AMO validator, locally
npx web-ext run   -s dist/firefox                               # try it in a throwaway profile
npx web-ext build -s dist/firefox -a dist --overwrite-dest      # zip to upload to AMO
```

Or load it by hand: `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on…** →
`dist/firefox/manifest.json`. Requires Firefox 140+. Publishing on
[addons.mozilla.org](https://addons.mozilla.org/developers/) is free (a Mozilla account + review).

Firefox differences: Firefox has no `chrome.offscreen`; the build swaps `extension/offscreen-host.js` for
`offscreen-host.firefox.js`, which hosts `offscreen.html` as a hidden iframe of the event page, so the
pipeline is unchanged.
For AMO review, `vendor/mp4box.all.js` is the unmodified mp4box.js 0.5.4 release.

## Architecture

```text
content.js ──(explicit status id)──┐
                                  ├──> background.js (validate, one-job gate,
popup.js ──(status/raw HLS + cap)──┘       offscreen route, Downloads lifecycle)
                                                │
                                                ▼
                                      offscreen.js + mp4box
                                                │
                   tweet resolver -> master/media parse -> candidate sizing
                     -> strict A/V fetch -> remux/inspect -> Blob cap check
                     -> optional lower-rendition retry -> local blob URL
```

`extension/lib/` is the canonical ESM core. The corresponding `spike/src/`
files are thin re-exports or Node-only adapters, and parity tests prevent drift.
See [`extension/README.md`](extension/README.md) for browser wiring and
[`spike/README.md`](spike/README.md) for offline versus opt-in live probes.

Why an offscreen document: mp4box needs a window context and the final local
download needs `URL.createObjectURL()`. The MV3 service worker stays a thin
router and owns `chrome.downloads`; the offscreen document owns ephemeral media
bytes and blob URLs.

## Privacy and authorized use

Use this only for a single video you are authorized to save and can already
access. The extension does not bypass login, paywalls, age gates, DRM, or
permissions. It does not monitor the timeline, sniff credentials, retain media
URLs/history, upload content, or perform batch/background downloads.

Runtime logs and committed evidence contain only stages, error codes, numeric
size/track data, and sanitized fixture ids. Do not put live tweet/HLS/segment
URLs, tweet text, account cookies, private filenames, screenshots containing
those values, or third-party media in issues, tests, CI, or evidence.

## Historical proof and current caveats

The original MVP downloaded one authorized live `amplify_video` tweet in Chrome
on 2026-06-24 (1080×1440, 7.59 MB as originally recorded) and the Node spike passed Apple
and real Twitter HLS with ffprobe/full decode. That proof predates Milestone C
and does not substitute for its new live matrix.

Twitter B-frame sources can retain the known benign non-monotonic-DTS warning
during container-copy diagnostics; PTS/playback remained valid and yt-dlp showed
the same warning. This classification never waives other decode, track, range,
or final-cap failures.

Output is still fragmented MP4. Flattening is deferred unless a supported
player fails or measured overhead repeatedly harms the cap promise. The public
syndication resolver is undocumented and remains the fragile source-resolution
dependency; a carefully bound fallback belongs to Milestone D.

## Project records

- [`CLAUDE.md`](CLAUDE.md) — operating contract
- [`CONTEXT.md`](CONTEXT.md) — product/architecture context
- [`ROADMAP.md`](ROADMAP.md) and [`TASKS.md`](TASKS.md) — release plan/checklist
- [`CHANGELOG.md`](CHANGELOG.md) — unreleased Milestone C behavior
- [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) — mp4box provenance/license
- [`evidence/milestone-c.md`](evidence/milestone-c.md) — sanitized acceptance record
