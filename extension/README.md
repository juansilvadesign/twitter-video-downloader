# Twitter Video Downloader — MV3 extension

The extension saves one explicitly selected Twitter/X HLS video as a validated
MP4 whose actual final byte length is at or below a configured binary-MiB cap.
It is client-side and does not transcode.

Milestone C is offline-green but not released: clean-profile Chrome/Edge and
authorized X/playback/Discord checks remain in
[`../evidence/milestone-c.md`](../evidence/milestone-c.md). The manifest stays at
`0.1.0` until those checks pass.

## Supported contract

- Inputs: an action on one structurally associated post; an HTTPS `x.com` or
  `twitter.com` URL ending in `/status/<id>` or `/status/<id>/video/<n>`; or an
  explicit HTTPS `video.twimg.com` path ending in `.m3u8` (queries allowed).
- Cap: 1–500 MiB, default 10 MiB, inclusive, converted with 1 MiB = 1,048,576
  bytes. Fractional input is floored to a whole-byte boundary and summaries use
  two decimals; the final `Blob.size`, not source segments, is authoritative.
- Media: finite VOD fMP4/CMAF, H.264 video, optional separate AAC audio, one
  stable initialization map, bounded manifests/segments/duration/bytes.
- Refusals: unsupported host/scheme/credentials/fragment; ambiguous attachment;
  missing video; live/event, encrypted/DRM, discontinuous, malformed, empty, or
  unsupported-codec HLS; incomplete unsafe size; no fit; bad range/body; remux,
  validation, browser-save, interruption, or timeout failure; concurrent job.
- Multiple attachments: visible multi-player ambiguity is explained locally;
  metadata-only ambiguity is refused after tweet resolution but before HLS/media
  fetching. The popup can select one with `/video/<n>` if X supplies that
  explicit URL. The resolver never silently uses `mediaDetails.find(...)`.
- Concurrency: one active job globally; subsequent actions receive `BUSY`.
  Cancellation/queue/recovery and continuous progress are deferred to D.

## Selection and cap policy

Candidates retain the video variant's referenced audio group. The group default
is preferred, followed by autoselect, channel count, and declaration order.
Candidate order is resolution area/height/width, frame rate, declared average or
peak bandwidth, audio channels, then stable URI tie-breaks. A lower compatible
audio group may preserve a higher video resolution under a tight cap.

Exact evidence is each valid byte range or successful same-host HEAD
`Content-Length`, counting repeated playlist entries according to actual fetch
semantics. If any exact part is missing, the whole video/audio candidate uses
declared combined bandwidth × validated duration with a 15% source margin; it is
labeled `conservative-estimate`. A candidate without either exact or conservative
evidence is not downloaded.

Before download, selection reserves 8% plus 64 KiB for the pinned mp4box 0.5.4
container/fragment overhead. After remux and track inspection, it creates a Blob
and compares its exact size to the cap. An oversize Blob gets no object URL; the
pipeline reuses compatible fetched audio, tries the next lower eligible
rendition, and rechecks, for at most eight attempts. No fit means no saved file.

## Architecture

```text
content.js -> background.js -> offscreen.js -> lib/pipeline.js
popup.js --------^                   |
                                      +-- tweet.js
                                      +-- parse-hls.js
                                      +-- select-variant.js
                                      +-- fetch-stream.js
                                      +-- mux-mp4box.js
```

- `content.js` dynamically loads the testable `lib/content-dom.js`. It requires
  one direct timestamp permalink, direct owned player, and structural action bar,
  then keeps one control repaired across React recycling. Click handling remains
  one capture-phase delegated document listener.
- `popup.js` is an ES module using the same URL/cap contract as background and
  core. It migrates the old `capMB` storage key to `capMiB` only after validation.
- `background.js` is a module service worker. It validates again, enforces one
  job, ensures/pings offscreen, correlates a decoupled result, validates the final
  cap/blob origin, starts Chrome Downloads with `uniquify`, waits for complete or
  interruption, and requests blob cleanup.
- `offscreen.js` is the full-DOM workhorse. It returns only explicit fields and
  owns blob URLs until the browser terminal state, with a 10-minute fallback.
- `lib/` is the canonical dependency-injected browser/Node core; the spike uses
  re-exports rather than a policy fork.

## Install and test

From the repository root:

```bash
npm ci
npm run check
```

Then open `chrome://extensions` or `edge://extensions`, enable Developer mode,
and load this `extension/` directory unpacked. Reload the extension card and X
tab after source changes.

The provisional floor is Chrome/Edge 109 because the required Offscreen API is
Chrome 109+. The service worker includes the pre-116 `clients.matchAll()`
offscreen detection path, the 116+ `runtime.getContexts()` path, and a feature
check for newer `offscreen.hasDocument()`.

## Permissions

- `downloads`: save and track the final local MP4.
- `storage`: store the validated MiB cap.
- `offscreen`: host mp4box, Blob, and object-URL work unavailable in the service
  worker.
- `x.com` / `twitter.com`: content action and public tweet resolution entry.
- `cdn.syndication.twimg.com`: resolve the user-selected tweet id.
- `video.twimg.com`: fetch the selected Twitter HLS manifests/media.

No remote code, server, native messaging, analytics, webRequest monitoring, or
credential access is used.

## Gotchas retained by tests

1. Never spread a job carrying `type` into `tvd-run`; forward explicit fields so
   `tvd-download` cannot overwrite the route type.
2. Creating an offscreen document does not prove its listener is ready. Ping it
   before the long job and use a decoupled, job-id-correlated result.
3. The classic browser mp4box build exposes `createFile` on `MP4Box`, while
   `DataStream`/`Log` are separate globals. The Node package nests them; the
   canonical remux accepts either through explicit dependencies.
4. X recycles React subtrees. Per-button listeners and first-`/status/` searches
   are unsafe; use delegated clicks plus direct permalink/media/action ownership.
5. A ranged request is valid only with exact 206/`Content-Range`/body length. A
   generic 200 can duplicate a full resource and corrupt concatenation.
6. Source bytes can fit while mp4box output does not. Only final Blob size can
   authorize `chrome.downloads.download()`.

## User-visible behavior and limitations

Success reports resolution, AAC/video-only state, exact versus conservative
source sizing, source bytes, final bytes versus cap, and automatic downgrade.
Filenames are Unicode-aware, URL/account-stripped, bounded, reserved-name safe,
and passed to Chrome with `conflictAction: "uniquify"`.

Closing the popup does not cancel the background job. C does not recover its
visual state when reopened; the download/result remains truthful in the service
worker and Chrome Downloads. D owns cancellation, reconnect/reopen state,
continuous progress, stage-aware replacement of C's fixed five-minute result
and browser-save deadlines, and a narrowly bound resolver fallback.

Sensitive-media interstitials receive no action until a direct player exists.
Output remains fragmented MP4. The known Twitter B-frame DTS warning is benign
only when the independent track/duration/full-decode checks pass.
