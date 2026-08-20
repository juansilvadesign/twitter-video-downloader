# BACKLOG.md — Twitter Video Downloader

Planned/optional work. Operating rules: [`CLAUDE.md`](CLAUDE.md). Architecture: [`CONTEXT.md`](CONTEXT.md).
Mark an item done only when its acceptance is actually satisfied (runtime items need in-Chrome proof).

## Done

- **Pipeline spike** — parse → size-cap pick → fetch separate A/V → mp4box remux → verify, validated
  in Node on the Apple fMP4 test stream and on a live Twitter master. (`spike/`)
- **MV3 extension, end-to-end** — action-bar button + popup + SW + offscreen, verified in Chrome on a
  live tweet (1080×1440, 7.59 MB). (`extension/`)
- **Branded icons** — generated at 16/24/32/48/128 from `assets/logo/logo.png`.
- **Action-bar download glyph** — swapped to `assets/icons/download.svg` (recolored to `currentColor`).
- **Context-aware button size** — larger glyph on the focused post (`GLYPH_MAIN` 23px / 38px button),
  compact on replies + timeline (`GLYPH_COMPACT` 18px / 34px). Matches X's native icon sizing. Verified in Chrome.

## Implemented offline — Milestone C (release evidence still open)

- **Correct explicit ownership** — direct timestamp permalink + direct player + structural action
  bar, quote/reply/sibling exclusion, stale binding repair, multi-attachment refusal or explicit
  popup `/video/<n>` selection. Covered by local DOM fixtures; live matrix pending.
- **Truthful final cap** — 1–500 binary MiB, exact or conservative source evidence, compatible A/V
  pairing, versioned mux reserve, actual Blob check, bounded next-lower retry, never save over cap.
- **Strict media boundary** — bounded VOD fMP4/H.264/optional AAC, same-host HTTPS resolution,
  exact 206 ranges, response/body/fMP4 checks, explicit sample completion and output inspection.
- **Browser lifecycle baseline** — one active job, decoupled correlation, Downloads
  complete/interrupted result, `uniquify` collision handling, lifecycle blob revoke.
- **Deterministic evidence** — root package/lock, generated media fixtures, 14 offline test files,
  pinned mp4box remux hash, ffprobe/full decode, canonical spike/browser parity, dependency notice.

These are not moved into the release “Done” state until the authorized checks in
[`evidence/milestone-c.md`](evidence/milestone-c.md) pass.

## Next — verification (cheap, in-Chrome)

- [ ] **`ext_tw_video` shard** — confirm a download on the 2nd/3rd video of a multi-video page (path
      `…/ext_tw_video/…/pu/…`, a different shard than `amplify_video`). Code is URL-agnostic; just confirm.
- [ ] **Popup paste-link path (live)** — tweet URL and a raw `.m3u8` link, plus representative low,
      exact-boundary, default, and larger binary-MiB caps. Offline Chrome-API fixtures pass.
- [ ] **Playback** — confirm a downloaded file plays and uploads to Discord (carries the benign
      B-frame DTS quirk; the spike's full-decode check passed on these exact bytes).

## Next — polish

- [ ] **Progress indicator** — the button has loading/done/error states and the popup a status line,
      but no real progress. Relay `tvd-log` step/percent to the button/popup (segment N/total, remuxing).
- [ ] **Syndication fallback** — `lib/tweet.js` is the one fragile external dependency. Add a
      page/network `.m3u8` sniff (read the master from the player/network) for when syndication changes
      or a tweet is gated. Keep it user-initiated.
- [ ] **Flatten the output MP4** — mp4box.js writes one moof per sample (fragmented, ≈ +5 % size).
      Playable everywhere as-is; flatten/batch fragments if a stricter player ever complains.

## Deferred (out of v1 scope — see CLAUDE.md constraints)

- **Transcode to hit a cap below the lowest variant.** The only case that would pull in ffmpeg.wasm.
  Keep v1 to variant-select + remux.
- **Firefox** — manifest targets MV3 (Chrome/Edge). Firefox MV3 differences untested.
- Anything resembling bulk/automated/timeline harvesting — explicitly out of scope (ethics + ToS).
