# Tasks

The living implementation checklist. Strategy, release boundaries, capacity, and
cut lines live in [`ROADMAP.md`](ROADMAP.md); durable item rationale remains in
[`BACKLOG.md`](BACKLOG.md).

_Last reviewed: 2026-08-20_

> Milestones **A–B** are shipped. **C is implemented and accepted offline, with
> authorized live-browser/release evidence still open.**
> D and E are deliberately coarse and must be re-planned after the preceding
> retrospective.

---

## Next — Milestone C: correct-selection and final-cap baseline ▶

**Capacity ceiling:** 10 maintainer-days.

**Exit outcome:** a deliberately selected tweet or supported raw HLS link produces
a validated playable MP4 for the intended media, and the final saved file—not
just its source renditions—is at or below the configured cap.

### 0. Lock the frame and baseline evidence

- [x] Audit clean commit `609e2aa` and extension/spike version `0.1.0` on
      2026-08-05.
- [x] Syntax-check all first-party extension and spike JavaScript under Node
      22.22.3; every file parses.
- [x] Record that the repository currently has no automated test files, root test
      command, deterministic media fixture harness, or CI workflow.
- [x] Record historical proof: one live `amplify_video` Chrome run on 2026-06-24
      saved a playable 1080×1440, 7.59 MB MP4; the Node spike previously passed
      Apple and real-Twitter HLS with ffprobe/full decode.
- [x] Record the implementation branch/start commit and preserve unrelated user
      work if the tree is not clean.
- [ ] Record the C compatibility matrix: exact Chrome/Edge versions and OS,
      unpacked profiles, Node, ffmpeg/ffprobe, mp4box version/hash, entry points,
      HLS shapes, cap boundaries, and playback/upload targets.
- [ ] Choose maintainer-owned or explicitly authorized live tweet fixtures for
      `amplify_video`, `ext_tw_video`, multiple video tweets on one page, a
      reply/thread, a quote-post case, and any same-tweet multi-attachment case.
- [x] Create a sanitized C evidence record containing fixture ids, commands,
      versions, expected outcome, final size/hash/track summary, and manual result.
      Do not store full tweet/HLS URLs, private titles, media bodies, or cookies.
- [x] Keep the 2026-09-09 deadline and 20-day capacity fixed; invoke C's protected
      cut line instead of extending the frame.

### 1. Define the selection, cap, and support contract

- [x] Define accepted input forms: supported `https://x.com/.../status/<id>` and
      `https://twitter.com/.../status/<id>` URLs plus explicit raw HTTPS Twitter
      HLS masters. Reject arbitrary text/hosts/schemes/userinfo/fragments before
      fetching.
- [x] Define what one action selects on a focused post, timeline item, reply,
      quote post, page with several video tweets, and tweet containing multiple
      video/GIF attachments.
- [x] If a same-tweet attachment cannot be identified from the clicked control,
      refuse with a precise limitation or add an explicit attachment choice.
      Never let `mediaDetails.find(...)` silently choose attachment one.
- [x] Define the quality order: resolution, video bitrate/frame rate, compatible
      audio group/default/language/channel/bitrate, and tie-breaking. State whether
      lower audio may preserve a higher video resolution under a tight cap.
- [x] Choose one cap unit and label it honestly (`MB` decimal or `MiB` binary).
      Define inclusive comparison, rounding/display, minimum, maximum, default,
      and behavior when no source rendition can fit without transcoding.
- [x] Define the cap at the **final MP4 byte length**. Source-byte totals are
      selection evidence, not completion evidence.
- [x] Define exact-size, conservative-estimate, and unknown-size states. Specify
      when fallback is allowed, its safety margin, and when the job must stop.
- [x] Define supported HLS/container boundaries: VOD, fMP4/CMAF, H.264 video,
      optional AAC audio, no encryption/DRM, no live/event playlist, no unsupported
      codec guess, and bounded manifest/segment counts.
- [x] Define stable outcomes for invalid input/cap, wrong/ambiguous media,
      syndication failure, unsupported playlist/codec/encryption, incomplete size,
      nothing fits, range mismatch, fetch timeout/retry exhaustion, remux failure,
      final oversize, browser-download failure, and cancellation.
- [x] Define a safe filename contract with a non-empty fallback, bounded length,
      invalid/reserved-character cleanup, and no URL/query/account text.
- [x] Define C's concurrency boundary. Prefer one active job and an explicit busy
      response until D supplies a real queue/lifecycle model.

### 2. Create one canonical tested pipeline

- [x] Choose one source-of-truth strategy for `parse-hls`, `select-variant`,
      `fetch-stream`, and remux contracts: shared ESM modules with thin Node/browser
      adapters, or deterministic generation plus a checked parity diff.
- [x] Eliminate undocumented drift between `spike/src/` and `extension/lib/`.
      Browser-only timeout/Uint8Array behavior belongs in adapters, not a forked
      selection policy.
- [x] Add a root package/test command using the smallest suitable offline runner;
      make `npm test` (or the documented equivalent) executable from a clean
      checkout.
- [x] Add sanitized text fixtures for master playlists with quoted codecs,
      relative/absolute URLs, duplicate variants across audio groups, multiple AAC
      groups, absent audio, unsupported codecs, and malformed/oversized input.
- [x] Add media-playlist fixtures for explicit/implicit byte ranges, discrete
      segments, repeated URLs, separate init files, missing init, zero/invalid
      durations, mixed range modes, encryption tags, live/no-endlist, and empty
      media.
- [x] Add deterministic HTTP doubles for GET/HEAD/Range success, missing or invalid
      `Content-Length`, 200/206/404/416/429/5xx, wrong `Content-Range`, timeout,
      retry, redirect, and content-type/body mismatch.
- [x] Add tiny maintainer-owned or generated H.264/AAC fMP4 fixtures with recorded
      generation command, license/provenance, byte hashes, expected tracks,
      duration, and known remux output. Keep real Twitter bytes out of git.
- [x] Make network, clocks, retries/backoff, blob creation, and browser APIs
      injectable so tests run without internet, real delays, Chrome, or downloads.
- [x] Add a parity test that feeds identical fixtures to the spike and extension
      adapters and compares normalized parse, sizing, selection, and output
      metadata.
- [x] Keep one explicit live spike command for release evidence, but never make
      external Apple/Twitter availability a CI requirement.

### 3. Make size selection and the final cap truthful

- [x] Validate cap input as finite, positive, within the chosen maximum, and in the
      documented unit at popup, background, and core boundaries. Do not trust HTML
      `min`/`max` or `chrome.storage.sync` values alone.
- [x] Validate every HEAD response status, final URL, numeric non-negative length,
      and expected host before counting it.
- [x] Never ignore `renditionSize().missing`. If any downloaded part lacks exact
      evidence, use the documented conservative fallback for the whole candidate
      or mark it unknown.
- [x] Make sizing match transfer semantics: repeated playlist entries count each
      fetch unless fetching deduplicates/cache-reuses them by contract.
- [x] For byte-range media, require valid finite lengths/offsets for every ranged
      part and correctly carry implicit offsets per resource. A mixed/partial range
      playlist cannot be undercounted.
- [x] Compute duration and bitrate estimates from validated finite values, include
      audio and container allowance, and expose the estimate margin/method in
      diagnostics without presenting it as exact.
- [x] Evaluate each candidate with its compatible audio policy rather than adding
      one globally selected audio size to every video variant by accident.
- [x] Sort and tie-break deterministically; test equal resolution/different bitrate,
      multiple audio groups, missing average bandwidth, and duplicate media URIs.
- [x] Account conservatively for known mp4box container/fragment overhead before
      downloading the candidate. Keep the reserved margin evidence-based and
      versioned.
- [x] After remux, compare the actual `Blob.size` with the cap before calling
      `chrome.downloads.download`.
- [x] If the blob exceeds the cap, reuse already-fetched compatible audio where
      safe, select the next lower existing rendition, remux, and re-check. Bound
      attempts and never transcode.
- [x] If no final output fits, return a truthful “no source rendition fits” result
      without saving an oversized file or suggesting the operation succeeded.
- [x] Report selected resolution/audio, exact-versus-estimated method, source byte
      evidence, final bytes, cap bytes, and any downgrade in privacy-safe debug
      metadata and the user-visible success summary.
- [x] Test exact boundary, one byte under/over, missing HEAD, failed HEAD with an
      error-body length, estimate margin, mux overhead downgrade, no fitting
      rendition, and invalid/non-finite caps.

### 4. Validate manifests, ranges, segments, and remux output

- [x] Require a valid HLS master/media shape and bounded text size, line count,
      variant count, segment count, duration, and total planned bytes before
      allocating large buffers.
- [x] Detect `EXT-X-KEY`/encrypted media, live/event playlists, unsupported
      containers/codecs, missing init maps, empty segments, and malformed numeric
      attributes with stable unsupported/invalid errors.
- [x] Resolve every playlist/segment URL relative to its parent, then validate
      HTTPS and the measured Twitter media-host boundary at each hop.
- [x] For a ranged request, require HTTP 206 plus a matching `Content-Range` start,
      end, and byte count. A generic 200 full-body response cannot be appended for
      each requested range.
- [x] For a whole-file part, require a successful media response, bounded bytes,
      and a content type/body compatible with fMP4 rather than HTML/JSON error text.
- [x] Keep retries bounded by attempt and elapsed time, honor retryable statuses
      deliberately, and do not retry deterministic range/format errors.
- [x] Validate that concatenated renditions begin with the expected initialization
      structure and contain media samples before invoking mp4box.
- [x] Make mp4box parsing settle on explicit ready/sample/error completion rather
      than relying on one `queueMicrotask` timing assumption without regression
      evidence.
- [x] Validate remux output for non-empty bytes, parsable MP4 structure, expected
      H.264 video/AAC audio presence where applicable, selected dimensions,
      plausible duration, and final size.
- [x] Run ffprobe plus a full ffmpeg decode on committed synthetic outputs in the
      release lane; preserve the known Twitter DTS warning classification without
      using it to waive unrelated errors.
- [x] Track the `chrome.downloads` item far enough to distinguish accepted/start,
      complete, interrupted, and filename-conflict outcomes before revoking the
      blob URL or reporting durable success.
- [x] Replace the fixed two-minute blob revocation with lifecycle-based cleanup plus
      a bounded fallback; revoke on success, interruption, and error.

### 5. Prove explicit tweet/media ownership

- [x] Extract content-script DOM discovery and status/media association into
      testable functions instead of coupling every decision to live `document`.
- [x] Build local DOM fixtures for focused posts, timeline cards, replies, threads,
      quote posts, several video tweets, promoted/non-video cards, sensitive-media
      interstitials, React subtree replacement, and nested action-like groups.
- [x] Identify the actual tweet action bar structurally; do not append to every
      `article [role="group"]` merely because it contains two buttons/links.
- [x] Resolve the owning post's permalink without accepting a nested quote/reply/
      unrelated first `/status/` anchor.
- [x] Inject at most one accessible button per supported post/action bar and remove
      or repair stale bindings when X recycles DOM for another status id.
- [x] Preserve delegated capture-phase handling and prove a React rerender cannot
      orphan the handler, duplicate the control, or retain the prior tweet id.
- [x] Define and test behavior when a tweet has multiple downloadable attachments.
      Bind the clicked control to one attachment or refuse ambiguity before HLS/
      media fetching; do not silently use the first `video_info` record.
- [x] Prevent a second click for the same tweet/cap while its job is active even if
      X replaces the original button. C may return “already running”; D owns richer
      queue/reconnect UX.
- [x] Keep video detection conservative and prove image-only, link-preview,
      promoted, and unrelated nested players do not receive a functional download
      action.
- [ ] Verify focus, keyboard activation, accessible name, loading/disabled state,
      and error announcement in light/dim/dark and zoomed layouts without cloning
      X event handlers or unsafe markup.
- [ ] Run the live matrix on a focused post, timeline/reply/thread, quote case,
      several video tweets on one page, and any supported same-tweet attachment
      case; record only sanitized ids/results.

### 6. Harden the popup and visible result contract

- [x] Parse tweet URLs and raw HLS URLs through the same strict core contract used
      by the button path. Do not classify a URL solely because it contains
      `.m3u8` before a query string.
- [x] Restrict raw HLS input to measured Twitter media hosts and HTTPS; reject
      arbitrary origins, credentials, local/file/data/blob schemes, and malformed
      status links before messaging the background.
- [x] Validate/persist the cap only after core validation. Repair or ignore stale,
      non-finite, negative, zero, or oversized `chrome.storage.sync` values.
- [x] Keep the popup open-state accessible: associated labels, Enter submission,
      logical focus, status live region, disabled/busy state, and visible exact
      error without leaking a full source URL.
- [ ] Report sizing, downloading video/audio, remuxing, browser-save, final
      resolution, and final size as stable user-facing stages; C may use coarse
      stage changes while D adds continuous progress.
- [x] Sanitize the title-derived filename to the defined length/character contract
      and test empty, Unicode, emoji-only, separators, reserved names, long text,
      repeated suffix, and collision behavior.
- [x] Prove popup close does not cancel a job accidentally or cause a duplicate
      save. If C cannot recover/reopen state yet, document that D owns it and keep
      the background outcome truthful.
- [x] Test tweet URL, raw HLS, representative caps, nothing-fits, malformed input,
      unsupported host, stored-cap corruption, browser-download error, and popup
      closure with Chrome API doubles.

### 7. Build the offline and live release matrix

- [x] Add unit tests for HLS attribute/range parsing, URL resolution/validation,
      audio pairing, cap units, exact/estimated sizing, sorting/ties, filename
      planning, and stable errors.
- [x] Add integration tests from fixture master through selected final remux bytes,
      including separate audio, video-only, byte-range, discrete segments, mux
      overhead downgrade, no fit, and every HTTP fault boundary.
- [x] Add mocked extension tests for offscreen create/ping, explicit message fields,
      result correlation, timeout/error cleanup, one-active-job rejection,
      `chrome.downloads` completion/interruption, popup, and content-script DOM.
- [x] Add manifest tests for valid JSON, required files/icons, declared permissions,
      allowed hosts, version, and the eventual minimum browser version.
- [ ] Keep all automated tests offline and deterministic; add syntax checks and the
      fixture suite to CI only after the local command is stable.
- [ ] From a clean unpacked install, verify action button and popup tweet/raw-HLS
      paths at low, exact-boundary, default, and larger caps.
- [ ] Verify at least one authorized `ext_tw_video` case and second/third video
      tweet on a multi-video page; confirm URL-shape agnosticism rather than adding
      a shard conditional.
- [ ] For every successful live fixture, record selected video/audio, method,
      source estimate/exact bytes, final bytes, cap, file hash, ffprobe tracks/
      duration, playback result, and browser version without source URLs.
- [ ] Upload an authorized output to the intended Discord target and confirm the
      service accepts it under the configured cap.
- [ ] Inspect console/output/evidence for full URLs, tweet text, cookies, media
      bytes, and authorization data; retain only sanitized release evidence.

### 8. Reconcile documentation and release C

- [ ] Update `BACKLOG.md` verification items only after their in-Chrome and Discord
      acceptance evidence is complete.
- [x] Update `CONTEXT.md` so “exact size” describes failed/missing HEAD and final
      mux-overhead behavior honestly.
- [x] Update `CLAUDE.md` with the canonical-core workflow, fixture/test commands,
      cap/selection contract, and any new proven gotchas.
- [x] Create `spike/README.md` or remove/correct every reference to that currently
      missing file; document which spike actions are offline versus live.
- [x] Update `extension/README.md` with supported inputs/HLS/codecs, cap unit and
      final-file guarantee, multi-attachment behavior, browser floor, permissions,
      known limitations, tests, and manual verification.
- [x] Update the root README with clean install/load/update/rollback, test, privacy,
      authorized-use, and compatibility instructions.
- [x] Record mp4box's vendored filename/version/hash/provenance and ensure the
      corresponding license notice is present; defer broader update work to E.
- [x] Add `CHANGELOG.md` and record cap semantics, error/selection behavior,
      compatibility, and any manifest permission/version changes.
- [ ] Bump the manifest/package version only after offline and live evidence pass.
- [ ] Record the release commit/version and evidence in [`ROADMAP.md`](ROADMAP.md),
      mark C shipped, and re-plan D inside the remaining capacity.

---

## Later — Milestone D: resilient long-running download UX ⬜

Do not expand these items until C proves correct source selection and final-cap
behavior.

- [ ] Define a typed job/event protocol with job id, selected source identity,
      stages, bytes/segments completed, total/confidence, terminal result, and
      privacy-safe error codes.
- [ ] Relay real resolve/measure/video-fetch/audio-fetch/remux/save progress to the
      initiating tweet button and popup without exposing full media URLs.
- [ ] Keep one bounded active job initially; define duplicate, busy, queue, cancel,
      retry, and cleanup semantics before permitting more concurrency.
- [ ] Replace the unconditional five-minute result/save timeouts with stage-aware deadlines,
      liveness, cancellation, and a terminal timeout that stops offscreen work.
- [ ] Preserve enough ephemeral job state to survive popup close, X DOM replacement,
      and ordinary MV3 worker suspension/reconnect without persisting media URLs or
      browsing history.
- [ ] Make offscreen result delivery idempotent and recoverable when the worker or
      message initiator disappears; never save twice after ambiguous delivery.
- [ ] Research and choose the narrowest user-initiated fallback when syndication
      fails: current selected player's resource entries, page-world bridge, or a
      narrowly filtered browser request API. Do not add broad background sniffing.
- [ ] Bind a discovered master to the selected tweet/player and current navigation;
      reject stale, sibling, quote, ad, or unrelated page media.
- [ ] Request any additional permission only at the user action that needs it,
      explain it, and remove it when no longer required where the API permits.
- [ ] Test resolver failure/success, fallback ambiguity, navigation, popup closure,
      service-worker restart, offscreen loss, cancel during each stage, retry, and
      duplicate-result delivery with fixtures/mocks and live Chrome evidence.
- [ ] Run the retrospective and re-plan E using real failure/progress data.

---

## Later — Milestone E: reproducible private release ⬜

- [ ] Determine the honest minimum Chrome version from the current APIs used and
      align `minimum_chrome_version`, README, and manual matrix; verify the matching
      Edge floor separately.
- [ ] Add deterministic extension ZIP/unpacked packaging that includes exactly the
      required source, vendor, icons, manifest, and notices.
- [ ] Verify install, upgrade with stored cap, disable/enable, browser restart,
      service-worker update, and rollback on clean Chrome/Edge profiles.
- [ ] Audit manifest/optional permissions against measured runtime behavior and
      remove anything not needed for the explicit user action.
- [ ] Verify mp4box source/version/checksum/license/browser globals against its
      reviewed upstream package and document a parity/update/rollback procedure.
- [ ] Add offline CI for the supported Node range, fixtures, syntax, manifest,
      packaging, secret/large-media checks, and reproducible artifact hash where
      practical.
- [ ] Add privacy-safe diagnostics and a compatibility report that never includes
      tweet text, full URLs, cookies, media bodies, or browsing history.
- [ ] Activate output flattening/batched fragments only after reproducing a failure
      in a supported player or measuring repeated cap harm; prove any change through
      the full fixture/decode/live matrix.
- [ ] Reconcile version/changelog, docs, release evidence, rollback, and the private
      distribution boundary.

---

## Completed — Milestone B: explicit in-browser MVP ✅

- [x] Add an action-bar download button bound to an enclosing tweet status id.
- [x] Keep button handling delegated across X React rerenders and prevent ordinary
      duplicate injection.
- [x] Add a popup for tweet/raw-HLS input and configurable size cap.
- [x] Route jobs through an MV3 service worker and ready-handshaked offscreen
      document.
- [x] Resolve a public tweet through syndication, fetch separate audio/video,
      remux with vendored mp4box, and save through `chrome.downloads`.
- [x] Use decoupled job-id results instead of a fragile long-lived async response
      from the offscreen document.
- [x] Verify one complete live Chrome download on 2026-06-24.
- [x] Add branded icons, the download glyph, and focused/compact action-button
      sizing.

---

## Completed — Milestone A: no-UI feasibility proof ✅

- [x] Parse Twitter-style HLS masters and byte-range/discrete media playlists with
      relative URL resolution.
- [x] Measure candidate rendition size before media download and select the highest
      fitting video candidate in the spike.
- [x] Pair separate AAC audio and H.264 video renditions.
- [x] Fetch/concatenate fMP4 init and media segments with bounded retries/timeouts.
- [x] Prove container-only ffmpeg copy and browser-viable mp4box remux without
      transcoding.
- [x] Validate tracks and a full decode on Apple fixtures and one live Twitter
      master; classify the reproduced B-frame DTS warning correctly.

---

## Parked — not committed in the current frame

- Transcode/re-encode, ffmpeg.wasm, or support below the smallest viable source
  rendition.
- Bulk/batch/profile/timeline/background/scheduled collection, playlists,
  concurrent queues, or automatic downloads.
- DRM/paywall/login bypass, cookie/profile extraction, proxies, or unauthorized
  media.
- General multi-site support, remote APIs/parsers, hosted/cloud processing,
  native messaging, accounts, analytics, telemetry, or retained history.
- Chrome/Edge store publication, monetization, support operations, or public SLA.
- Firefox before separate MV3/offscreen/download research and proof.
- Flattening solely for aesthetic container preference without a real compatibility
  or cap failure.
- Editing, clipping, compression controls, subtitles, audio-only, conversion,
  library/catalog, or media management.
