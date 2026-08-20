# Roadmap

The release plan for turning the working `0.1.0` personal extension into a
trustworthy, compatibility-tested Twitter/X video downloader whose defining
promise is true at the downloaded-file boundary.

**North-star outcome:** one explicit action on a chosen tweet—or one deliberately
pasted Twitter HLS link—saves the intended playable MP4 at the highest useful
quality that fits the user's configured size cap, without a server, transcode,
bulk collection, or second download attempt.

[`BACKLOG.md`](BACKLOG.md) remains the durable list of known/optional work and
[`CONTEXT.md`](CONTEXT.md) the architecture record. This file owns release order,
capacity, and cut lines. The execution-ready checklist lives in
[`TASKS.md`](TASKS.md).

_Last reviewed: 2026-08-20_

---

## Fixed frame

No deadline or engineering budget was supplied. To keep the roadmap responsive,
the inferred planning baseline is fixed as follows:

| Constraint | Commitment |
| --- | --- |
| Planning start | **2026-08-05** |
| Deadline | **2026-09-09** — five calendar weeks |
| Capacity | **20 maintainer-days** |
| Team assumption | One maintainer; manual browser checks use maintainer-owned or explicitly authorized media |
| Committed scope | 18 days across C–E |
| Protected reserve | 2 days for X DOM/network or Chromium lifecycle surprises |
| Fixed variables | Deadline, capacity, user initiation, local-only processing, no transcode, and output-cap correctness |
| Flexible variable | Scope below each milestone's protected cut line |

If implementation begins late or platform verification consumes more capacity,
cut later scope. Do not move the deadline or dilute the explicit-selection,
authorized-use, local-only, or size-cap guarantees.

## Product guardrails

- Process only media the user is authorized to save and can already access.
- Every download is one explicit per-tweet or paste-link action. No background,
  timeline, bulk, playlist, profile, or unattended harvesting.
- Keep processing client-side. Add no server, native host, cloud conversion,
  remote parser, analytics, telemetry, account, or retained download history.
- Stay Twitter/X-specific. The general multi-site case belongs to the sibling
  `one-click-video-downloader`.
- Selection must remain explicit on pages containing several tweets, players,
  replies, or quote posts. Ambiguous media ownership must refuse or ask—not pick
  the first plausible video.
- v1 chooses existing HLS renditions and remuxes H.264/AAC fMP4. It does not
  transcode, bypass DRM/paywalls/login, or pull in ffmpeg.wasm.
- Keep the HLS pipeline URL-shape-agnostic. Resolve relative URLs and support
  observed `amplify_video` and `ext_tw_video` shapes without shard-specific code.
- The configured cap applies to the final saved MP4, using a documented byte
  unit. Missing sizes, failed HEADs, and mux overhead cannot silently count as
  zero.
- Keep media URLs and bytes ephemeral. Do not log full tweet/HLS/segment URLs,
  persist media bodies, or place real third-party media in tests/CI.
- Keep browser permissions no broader than the explicit Twitter/X benefit and
  declare an honest browser floor for the APIs actually used.

## Audited baseline (historical pre-C state)

Audited on **2026-08-05** at clean commit `609e2aa`.

| Area | Current evidence | Remaining risk |
| --- | --- | --- |
| Product | MV3 extension `0.1.0`; action-bar and paste-link entry points | Only one full live path was recorded, on 2026-06-24 |
| Proven pipeline | Apple fMP4 and one real `amplify_video` master were parsed, sized, fetched, remuxed, ffprobed, and fully decoded | Evidence depends on live external sources and has no committed deterministic fixture suite |
| Browser result | One Chrome download produced a playable 1080×1440, 7.59 MB MP4 byte-identical to the spike output | `ext_tw_video`, popup URL/raw-HLS paths, several caps, and Discord upload remain unchecked in `BACKLOG.md` |
| Explicit selection | Delegated per-tweet buttons survive React rerenders and derive a status id from the enclosing article | Action-bar detection is heuristic; nested/quoted/multiple-media ownership has no regression proof |
| Sizing | Byte-range lengths or discrete-segment HEAD lengths are summed before fetching; bitrate estimate is calculated | Failed/missing HEAD lengths are ignored, response status is unchecked, and the estimate is not used as fallback |
| Cap boundary | Variant input bytes are compared with a MiB-based cap | Final mp4box output is documented at about 5% overhead, so a selected input can yield a saved file over the advertised cap |
| Renditions | Separate H.264 video and AAC audio are fetched and muxed | One audio rendition is chosen before video selection; the quality/size optimization contract is implicit |
| Range fetching | Whole-file and byte-range playlists share one fetch path | A requested range accepts HTTP 200 as well as 206, which can concatenate full resources repeatedly and corrupt output |
| Runtime lifecycle | Service worker pings an offscreen document and correlates decoupled results by job id | Pending state is memory-only, timeout is fixed at 90 seconds, there is no cancellation/queue, and duplicate work can outlive its UI |
| Source resolution | Public syndication resolves a tweet id to an HLS master without cookies | It is undocumented and the planned page/network fallback is absent |
| Progress | Offscreen logs stages to the service-worker console | Button/popup expose only generic working/done/error states |
| Core parity | Browser modules were adapted from the validated Node spike | The two copies already differ; there is no automated parity or single-source contract |
| Automated evidence | All first-party JavaScript passes syntax checks under Node 22.22.3 | No test files, root test command, fixture harness, or CI exists |
| Browser contract | Manifest requests downloads, storage, offscreen, X/Twitter, and `*.twimg.com` access | No explicit minimum browser version or tested Chrome/Edge matrix is recorded |
| Dependency/docs | mp4box 0.5.4 is locked for the spike and vendored for the extension | Vendor provenance/checksum/update path is not recorded; docs reference a missing `spike/README.md` |

The strategic priority is correctness at the two product promises: **the chosen
tweet** and **the final file under the chosen cap**. Progress polish is not useful
if either one is only usually true.

## Release sequence

`✅ shipped` · `▶ next` · `⬜ later`

| Milestone | Benefit delivered | Capacity | State | Evidence / exit |
| --- | --- | ---: | --- | --- |
| **A — No-UI feasibility proof** | Separate Twitter-style HLS video/audio can be selected by cap and remuxed locally without transcoding | shipped | ✅ | Apple and real-Twitter spike evidence with ffprobe/full decode |
| **B — Explicit in-browser MVP** | A chosen tweet can download through a per-tweet button or popup into Chrome Downloads | shipped | ✅ | Live Chrome action-bar run recorded at commit history through `609e2aa` |
| **C — Correct-selection and final-cap baseline** | The intended tweet/link produces a validated playable MP4 that actually fits the configured cap across supported HLS shapes | 10 days | ▶ offline green; live pending | Offline fixture suite passes; recorded Chrome/X/Discord compatibility matrix remains |
| **D — Resilient long-running download UX** | A user sees real progress, can recover/cancel safely, and still downloads when the fragile syndication resolver is unavailable | 5 days | ⬜ | Typed job lifecycle, bounded concurrency, explicit fallback, and browser evidence pass |
| **E — Reproducible private release** | The extension can be installed, verified, updated, and rolled back without rediscovering browser/dependency assumptions | 3 days | ⬜ | Clean install/package, supported-browser matrix, dependency provenance, and release checklist pass |
| **Reserve** | Absorb one compatibility surprise without growing the frame | 2 days | protected | Released only at a retrospective with the reason recorded |

The critical path is **C → D → E**. Only C is implementation-ready. D and E stay
coarse until C's compatibility retrospective.

## C — Correct-selection and final-cap baseline ▶

**Capacity ceiling:** 10 maintainer-days.

**Value shipped:** from either supported entry point, the extension identifies the
media the user actually chose, rejects ambiguity, selects a deterministic video
and audio pair, and saves a structurally valid MP4 whose final byte length does
not exceed the configured cap.

**Riskiest assumption retired:** exact/estimated HLS evidence plus bounded
post-remux validation can uphold the final-file cap across both observed Twitter
shards without transcoding or a second user-driven attempt.

### 2026-08-20 implementation checkpoint

Implementation began from clean `main` commit
`165244898a414267b82f4ffdbcc5e1e9da4693e0`; no unrelated work required
preservation. The protected offline scope is implemented: canonical core/parity,
strict input and media boundaries, compatible A/V selection, honest exact or
conservative sizing, mux reserve, actual Blob cap and automatic downgrade,
output inspection, explicit DOM ownership, popup/background/offscreen contracts,
Downloads completion, generated media, and deterministic regression/decode
commands.

`npm run check` passes locally on Node 22.23.2 and ffmpeg/ffprobe 6.1.1. The
sanitized numeric record is [`evidence/milestone-c.md`](evidence/milestone-c.md).
The riskiest assumption is supported offline across synthetic discrete
`ext_tw_video`-shaped and ranged `amplify_video`-shaped paths, but remains
unretired in live browser terms. C therefore remains open: authorized fixture
selection, clean Chrome/Edge action/popup runs, playback, and Discord acceptance
are protected release work, not documentation polish that can be cut.

### Protected scope

1. Define the product contract before changing selection: accepted tweet/raw-HLS
   inputs, cap unit and bounds, final-output guarantee, video/audio quality order,
   ambiguous multi-attachment behavior, supported codec/encryption boundaries,
   and stable failure outcomes.
2. Create one canonical, dependency-injected pipeline core or a generated/parity-
   checked equivalent so Node fixtures and the browser cannot silently diverge.
3. Add deterministic local master/media fixtures for byte-range and discrete
   segments, relative URLs, multiple audio groups, duplicate URLs, missing/invalid
   lengths, failed requests, and cap boundaries. Keep CI offline and media owned or
   synthetic.
4. Make size evidence honest: validate HEAD/range responses and lengths, account
   for repeated downloads, use an explicit conservative estimate fallback or fail
   closed, and expose the method/confidence used.
5. Select video and compatible audio under a documented optimization policy,
   reserve/measure mux overhead, validate the final blob, and automatically choose
   the next lower existing rendition if needed. Never transcode.
6. Harden fetch/remux validation: ranged requests prove the returned range,
   manifests/segments are bounded and supported, and the MP4 contains expected
   playable video/audio tracks with plausible duration before download success.
7. Prove explicit ownership in DOM fixtures and live Chrome across focused posts,
   timeline/replies, quote posts, several video tweets, React rerenders, and any
   multi-attachment ambiguity.
8. Validate the popup's tweet and raw-Twitter-HLS paths, numeric cap handling,
   filename behavior, and safe user-visible errors.
9. Run the backlog's live matrix: a non-`amplify_video`/`ext_tw_video` case,
   multiple size caps, local playback, and an authorized Discord upload. Record
   versions and numeric evidence without publishing source URLs/media.
10. Reconcile README/context/backlog/extension docs with the verified contract and
    create the missing deterministic test/release commands.

### Protected cut line

If C reaches ten days, cut UI animation, detailed progress, resolver fallback,
output flattening, broad browser coverage, and generalized fixture tooling first.
Do **not** cut final-blob cap enforcement, incomplete-size handling, range
validation, explicit tweet/media ownership, core parity, offline regression tests,
or the Chrome playback/Discord acceptance check.

### C acceptance evidence

- One documented root command runs deterministic parser, sizing, selection,
  fetch/range, remux, message-contract, DOM-association, and manifest tests offline.
- Byte-range and discrete-segment fixtures prove exact size behavior; missing or
  invalid lengths never become zero, and an estimate is labeled/conservative or
  the operation refuses.
- Boundary fixtures prove the final saved MP4 is at or below the configured cap,
  including a case where mux overhead forces the next lower rendition.
- Output fixtures contain the expected H.264 video and AAC audio where offered,
  have plausible duration, survive a full decode, and correspond to the selected
  resolution/audio policy.
- A ranged GET that returns the wrong status/range/length cannot be concatenated as
  valid media.
- DOM fixtures and live pages cannot bind a button to a reply, quote, sibling
  tweet, or ambiguous attachment the user did not select; React rerenders do not
  duplicate the button or job.
- Popup tweet URL and raw `video.twimg.com` HLS paths work at representative cap
  boundaries; malformed/off-scope URLs and non-finite/out-of-range caps fail before
  network or download work.
- One authorized `ext_tw_video`-shape download and the supported multi-video-page
  cases finish in the declared Chrome version, play locally, and upload under the
  configured Discord cap.
- No full tweet/HLS/segment URL, private title, media body, account cookie, or
  third-party copyrighted fixture appears in source, logs, screenshots, CI, or
  release evidence.
- `README.md`, `CLAUDE.md`, `CONTEXT.md`, `BACKLOG.md`, extension docs, manifest,
  `TASKS.md`, and this roadmap agree with the tested behavior and limitations.

## D — Resilient long-running download UX ⬜

**Value shipped:** a user can see which stage is running, observe meaningful
byte/segment progress, cancel or retry without duplicate work, close/reopen the
popup or survive an X rerender, and still resolve a chosen public/authorized video
when the syndication endpoint is unavailable.

Candidate scope is a typed job/event protocol; one bounded active job and explicit
queue/rejection policy; progress from resolve → size → video/audio fetch → remux →
browser download; cancellation and cleanup; service-worker/offscreen reconnect;
ephemeral job state without media URLs/history; and a user-initiated current-tab
HLS discovery fallback with the narrowest justified permission. The fallback must
bind the observed playlist to the selected tweet/player and may not become a
timeline sniffer or credential extractor.

**Assumption retired:** lifecycle and resolver resilience can improve repeated
personal use without broad monitoring permissions or persistent browsing data.

## E — Reproducible private release ⬜

**Value shipped:** the personal extension can be installed from a clean checkout,
verified on the supported Chrome/Edge floor, upgraded deliberately, and rolled
back when X, Chromium, or mp4box changes.

Candidate scope is an honest minimum browser version; Chrome/Edge manual matrix;
deterministic unpacked/ZIP packaging; manifest and permission checks; mp4box source,
license, checksum, browser/Node parity and reviewed update procedure; offline CI;
sanitized diagnostics; version/changelog/rollback notes; and removal of stale or
missing documentation references. Store publication remains out of scope.

Output flattening is not automatically part of E. Activate it only if a supported
player rejects the current fragmented MP4 or measured overhead repeatedly harms
the cap promise and a smaller remux change cannot solve it.

**Assumption retired:** a small compatibility/release discipline is enough for a
private personal tool; it does not need a hosted backend or store operations.

## Definition of done for every release

A milestone is shipped only when:

- Its end-to-end benefit works from a clean supported environment; internal
  refactoring or a fixture harness alone is not a release.
- Automated tests are deterministic and offline. Live Twitter/X checks use only
  maintainer-owned or explicitly authorized media and store sanitized evidence.
- The user explicitly chooses one tweet/link, and the job cannot silently switch
  to a quote, reply, sibling post, different attachment, or stale player.
- A success reports the final saved MP4 under the configured cap—not merely a
  selected rendition whose source bytes appeared to fit.
- Output validation covers track presence/codecs, duration plausibility, final
  byte length, playback, and the release's declared compatibility matrix.
- No transcode, backend, native host, analytics, credential extraction, persistent
  URL/media history, DRM/paywall bypass, or bulk/background collection is added.
- Permissions remain minimal and current behavior is measured on declared browser
  versions; runtime claims are not completed from code inspection alone.
- README, operating contract, context, backlog, extension docs, `TASKS.md`, this
  roadmap, manifest/version, and release evidence agree.
- The release commit/version and evidence are recorded in the milestone table.
  Completion requires proof, not intent.

## Retrospective and re-plan cadence

Run a checkpoint after each release, or after **five maintainer-days** without a
release, whichever comes first.

At each checkpoint:

1. Review wrong-media selections, final-cap misses, missing/estimated size data,
   range/fetch/remux failures, playback/upload failures, duplicate/stranded jobs,
   resolver/DOM drift, permission changes, sensitive logging, and capacity spent.
2. Decide whether the release's risky assumption was supported, contradicted, or
   remains untested.
3. Re-cut remaining scope inside the fixed 2026-09-09 deadline and 20-day capacity.
   Detail only the next milestone.
4. Update the milestone table, remaining capacity, evidence, review date, and cut
   line in both roadmap files.

Any wrong-media “success,” final file over the configured cap, corrupt/playback-
failed completion, unintended background collection, or sensitive URL/media leak
interrupts feature work. Correct that path before adding polish or fallback.

## Explicitly parked

- Transcoding/re-encoding, ffmpeg.wasm, or claiming a cap below the lowest viable
  source rendition.
- Bulk, batch, playlist, profile, timeline, background, scheduled, or automatic
  harvesting; several simultaneous downloads; remote queues.
- DRM/paywall/login bypass, authenticated-cookie extraction, browser-profile
  access, proxies, or downloading media the user is not authorized to save.
- General multi-site support, a hosted downloader/API, native messaging, cloud
  processing/storage, accounts, analytics, telemetry, or retained history.
- Chrome Web Store/Edge Add-ons publication, monetization, paid tiers, support SLA,
  or public distribution operations.
- Firefox until its MV3/offscreen/download behavior is separately researched and
  manually proven.
- Output flattening without a reproduced supported-player failure or measured cap
  problem after C.
- Video editing, clipping, compression controls, subtitles, audio-only output,
  format conversion, metadata library, or media management.
