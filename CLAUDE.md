# CLAUDE.md — Twitter Video Downloader

Operating contract for Claude Code sessions in this project. Read [`CONTEXT.md`](CONTEXT.md) for the
product + architecture brief and [`BACKLOG.md`](BACKLOG.md) for planned work. The per-folder
`extension/README.md` and `spike/README.md` are the detailed source of truth for each half.

## Session start

Read in this order:

1. `CLAUDE.md` (this file) — the operating contract.
2. `CONTEXT.md` — product, architecture, and the key technical findings.
3. `extension/README.md` — the shipped extension's architecture + the **Gotchas** section.
4. Only the implementation relevant to the request.

The captured idea/spec history lives at `knowledge/ideas/twitter-video-downloader.md`. The
**working extension** and the **validated spike** are the source of truth — do not restart pipeline
discovery; it is already proven end-to-end on real Twitter (Node) and in Chrome.

## Product in one paragraph

A personal Manifest V3 Chrome/Edge extension that downloads a Twitter/X video at the **best
supported quality conservatively evidenced to fit a final-file cap** (default 10 MiB, for Discord). It injects a download button
into each video tweet's action bar and offers a paste-link popup. Twitter serves video as **HLS**
(separate H.264 video + AAC audio fMP4 renditions); the extension resolves the master playlist,
reads exact source evidence where every range/HEAD validates (otherwise a labeled conservative
estimate), pairs compatible audio, and **remuxes them into one MP4 with mp4box.js**. The actual
Blob is checked against the cap and can trigger a bounded lower-rendition retry (no transcode, no
ffmpeg.wasm). Pure client-side — no server, no native host.

Current release state: the historical `0.1.0` MVP was verified in Chrome; Milestone C's new
correct-selection/final-cap code is offline-green but must not be called shipped or version-bumped
until `evidence/milestone-c.md` completes its authorized live Chrome/Edge/X/Discord matrix.

## Hard constraints (never violate)

- **Authorized, user-initiated, single-video only.** The save is gated behind an explicit per-tweet
  click. No bulk/timeline/automated harvesting, no DRM/paywall/login bypass. This is both an ethics
  line and what keeps it within platform terms + the video owner's rights.
- **Client-side only.** No server, no native messaging host, no analytics, no remote processing.
- **No transcode in v1.** Select from the existing HLS variant ladder and **remux** (container only).
  Re-encoding to hit a cap below the lowest variant is a deferred v2 and the only thing that would
  pull in ffmpeg.wasm.
- **Keep the pipeline URL-agnostic.** Parse via relative URL resolution; never hard-code the
  `amplify_video` path shape (videos also come from the `ext_tw_video` shard).
- **One canonical core.** `extension/lib/` is the source of truth. `spike/src/` parser/selection/fetch
  entry points are re-exports or Node-only adapters; never reintroduce a policy fork.
- **Final cap means final Blob.** Source sums and estimates are selection evidence. Never call
  `chrome.downloads.download()` until actual Blob bytes are within the validated binary-MiB cap.

## Architecture boundaries

Two halves under this folder. See `CONTEXT.md` for the full map.

### `extension/` — the MV3 product (working)

- `content.js` + `lib/content-dom.js` — require a direct timestamp permalink, directly owned video,
  and structural action bar; reconcile one control across X React recycling; retain the delegated
  capture-phase click handler. Same-tweet ambiguity refuses before network work.
- `background.js` + `lib/background-core.js` — validate again, allow one active job, ensure/ping
  offscreen, correlate a decoupled result, validate final cap/blob origin, and wait for Chrome
  Downloads complete/interrupted before lifecycle cleanup.
- `offscreen.html` / `offscreen.js` — the workhorse (full DOM: `window`, `URL.createObjectURL`,
  host-permission fetch). Loads mp4box (classic script) then runs the `lib/` pipeline.
- `lib/pipeline.js` — canonical dependency-injected orchestration and bounded final-size downgrade.
- `lib/` — strict input/error/HTTP contracts, bounded HLS parse, compatible A/V selection, strict
  range/media fetch, mp4box remux/output inspection, and unambiguous syndication resolution.
- `popup.*` — strict paste-link + binary-MiB cap setting (`chrome.storage.sync`).
- `vendor/mp4box.all.js` — mp4box.js 0.5.4. `icons/` — generated from `assets/logo/logo.png`.

### `spike/` — the no-UI pipeline validator (Node)

Standalone script proving parse → size-cap pick → fetch separate A/V → remux → verify. URL-agnostic;
run against the Apple fMP4 test stream or a real Twitter master. Keep it working — it's how the
pipeline is regression-checked without a browser.

## Gotchas (already learned — do not relearn)

1. **Never spread a message that carries `type`.** `sendMessage({ type: 'tvd-run', ...job })` where
   `job.type === 'tvd-download'` silently clobbers the type and the offscreen ignores the job.
2. **Offscreen listener readiness race.** `createDocument()` resolves before the deferred ES-module
   offscreen script registers `onMessage`. Use the `tvd-ping` handshake before sending a job.
3. **mp4box globals differ by build.** As a classic browser script, only `createFile` is on the
   `MP4Box` object; `DataStream`, `Log`, `BoxParser` are **separate globals** (`globalThis.DataStream`).
   Only the Node `require('mp4box')` build bundles them under one object.
4. **Event delegation on X**, not per-button listeners (React re-renders orphan them).
5. **Twitter's benign non-monotonic-DTS warning** (B-frames) is intrinsic and harmless — yt-dlp's
   output has it too. Do not "fix" it with a transcode.
6. **A 200 is not a range.** Ranged media requires 206 plus exact `Content-Range`, declared/body
   length, and fMP4 structure. Never append a full 200 body for every requested range.
7. **Missing HEAD is not zero.** Any missing/failed/invalid exact part moves the whole candidate to
   the documented conservative estimate; if that is unavailable, refuse.
8. **Source fit is not final fit.** mp4box overhead is reserved before fetch, but only Blob size is
   authoritative. Oversize output gets no URL/download and triggers a bounded lower candidate.
9. **Blob lifecycle follows Downloads.** Revoke on complete/interrupted/error with a bounded
   fallback, not a fixed timer that can invalidate a slow active save.
10. **Node↔browser adapter:** `Buffer`→`Uint8Array`, file write→return bytes, and mp4box globals are
    injected. Network, clocks/backoff, Blob/object URL, and Chrome APIs remain testable offline.

## Validate / test

```bash
# Complete deterministic offline lane (syntax + 14 test files + ffprobe/full decode):
npm ci
npm run check

# Explicit live probe only; never a CI dependency or committed URL:
cd spike && npm install
node spike.mjs "<authorized-twitter-master-url>" --cap=10 --seconds=0

# Get a master URL from a tweet (testing only; the extension reads it from the page):
.venv/bin/yt-dlp -J --no-warnings "<tweet-url>" | .venv/bin/python -c "import sys,json;d=json.load(sys.stdin);print(sorted({f['manifest_url'] for f in d['formats'] if f.get('manifest_url')})[0])"

# Fast subsets:
npm test
npm run test:syntax
npm run test:decode
```

Browser-facing changes also require a manual unpacked-extension check (`chrome://extensions` →
reload → reload the x.com tab → click a button → watch the service-worker console for the
`[TVD][offscreen]` trace). This WSL environment may have no GUI Chrome — separate automated
evidence from pending in-Chrome verification.

## Definition of done

- `npm run check` passes from a clean install, including the pinned synthetic A/V and video-only
  output hashes, expected H.264/AAC tracks, and full decodes.
- Browser-facing C work is not complete until the sanitized Chrome/Edge/X/playback/Discord matrix
  passes with authorized media.
- No transcode added; pipeline stays URL-agnostic; client-side only; single-video user-initiated.
- `extension/README.md` Gotchas + this file updated if a new non-obvious failure mode is found.
- Final result is the deliberately selected media and its actual saved bytes are within the cap.
- `BACKLOG.md`, version, and release state change only when runtime acceptance is actually satisfied.

For diagnosis-only requests, explain the cause; do not implement unless asked.

## Common mistakes

- Spreading a `type`-bearing object into a `sendMessage` (clobbers the type — gotcha #1).
- Using `MP4Box.DataStream` in the browser (it's `globalThis.DataStream` — gotcha #3).
- Binding click listeners per injected button instead of delegating (gotcha #4).
- Hard-coding the `amplify_video` URL shape; assuming a single muxed track (audio is separate).
- Forking `lib/` logic instead of fixing the one shared copy.
- Treating source HEAD/range bytes as the final-file size; ignoring missing exact evidence.
- Deduplicating a video URI before preserving its compatible audio group.
- Accepting HTTP 200 for a byte range, an error body's `Content-Length`, or a redirect off host.
- Creating a blob URL or starting Chrome Downloads before the final Blob cap/track checks.
- Selecting `mediaDetails.find(...)` when one tweet has multiple video attachments.
- Trying to download Twitter's `<video>` `blob:` URL directly (it's MSE — resolve the m3u8 instead).
- "Fixing" the benign DTS warning with a transcode.
