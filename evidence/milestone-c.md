# Milestone C evidence

Last updated: **2026-08-20**.

Status: **implementation and offline acceptance are green; the release remains
open pending authorized live Chrome/Edge/X/Discord checks.** No live URL, tweet
text, cookie, account name, or third-party media is stored here.

## Fixed frame and start point

| Field | Evidence |
| --- | --- |
| Implementation branch | `main` |
| Start commit | `165244898a414267b82f4ffdbcc5e1e9da4693e0` |
| Start tree | Clean; no unrelated user work present |
| Implementation start | 2026-08-20 |
| Deadline / capacity | Unchanged: 2026-09-09 / 20 maintainer-days total / C ceiling 10 days |
| Release/version | Still `0.1.0`; do not bump or mark C shipped until live acceptance passes |

## Compatibility baseline

“Installed” is not the same as “manually passed.” The two browser executables
were version-inspected from Windows; neither has completed C's clean unpacked
profile matrix yet.

| Component | Exact baseline | Evidence state |
| --- | --- | --- |
| Host OS | Microsoft Windows `10.0.26200.9168`; WSL2 Linux `6.6.87.2-microsoft-standard-WSL2` | Recorded |
| Chrome | `151.0.7922.138` (Windows executable) | Installed; clean-profile unpacked run pending |
| Edge | `151.0.4129.93` (Windows executable) | Installed; clean-profile unpacked run pending |
| Declared Chrome floor | Chrome `109` | `chrome.offscreen` is documented as Chrome 109+; automated manifest check passes |
| Provisional Edge floor | Edge `109` / equivalent Chromium generation | API compatibility is documented; exact floor still needs a sideload run |
| Node / npm | Node `22.23.2`; npm `10.9.8` | `npm run check` passed |
| ffmpeg / ffprobe | `6.1.1-3ubuntu5` | Synthetic output full-decode and probe passed |
| mp4box | npm/browser `0.5.4` | Browser artifact SHA-256 `42de3103f2356438054c4760018ba433584f1fbf6cb8a7db39c6569cc8a3294a`; exact npm-dist parity passed |
| Entry points | Per-post action; popup tweet URL; popup raw `video.twimg.com` HLS master | Offline contracts pass; live popup/action runs pending |
| HLS shapes | Discrete `ext_tw_video`-shaped A/V and ranged `amplify_video`-shaped video-only | Synthetic end-to-end passes; authorized live cases pending |
| Cap boundaries | Inclusive final bytes; 1–500 MiB; default 10 MiB | Exact, one-byte under/over, estimate, no-fit, and mux-downgrade tests pass |
| Playback/upload targets | ffprobe + full ffmpeg decode; local Chrome playback; authorized Discord upload | Decode passed; Chrome playback and Discord pending |

Minimum-version rationale:

- Chrome documents the MV3 Offscreen API as available from Chrome 109 and the
  `BLOBS` reason as the mechanism for `URL.createObjectURL()` work:
  <https://developer.chrome.com/docs/extensions/reference/api/offscreen>
- Chrome documents `background.type: "module"` for extension service-worker
  imports: <https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/basics>
- Microsoft documents Chrome extension APIs/manifest keys as code-compatible
  where the API is supported, and lists `offscreen` for MV3:
  <https://learn.microsoft.com/en-us/microsoft-edge/extensions-chromium/developer-guide/port-chrome-extension>

## Offline fixture/result record

| Fixture id | Shape and purpose | Expected | Result |
| --- | --- | --- | --- |
| `SYN-C-DISCRETE-AV-001` | Generated H.264 160×90 + AAC, separate init/segments, relative URLs, `ext_tw_video`-shaped root | Exact source `21,874` bytes; validated two-track MP4 ≤ 1 MiB | Final `27,088` bytes; SHA-256 `cfa6b00327b517905cfbabd1d0b22d28937312a68aec2729000858bdbcb3ba71`; ffprobe H.264/AAC; full decode passed |
| `SYN-C-RANGE-V-001` | Generated H.264 160×90, explicit map/segment ranges, `amplify_video`-shaped root | Exact source `14,422` bytes; exact 206 ranges; validated video-only MP4 | Final `15,293` bytes; SHA-256 `5995b8ecc1150c4739abe1839b97b5d1aea4ffecb03d0ad9595c41a3cceeb8ce`; ffprobe H.264/video-only; full decode passed |
| `SYN-C-FINAL-CAP-001` | Injected deterministic remux sizes | First result one byte over 1 MiB; second exactly 1 MiB | Oversized blob received no object URL; compatible audio reused; lower rendition returned at exactly `1,048,576` bytes |
| `SYN-C-DOM-001` | Local focused/timeline/reply/thread/quote/multiple-player/promoted/sensitive/rerender DOM set | Only direct owner + direct video + real action bar binds | Passed; visible ambiguity refuses locally, metadata-only ambiguity before HLS/media fetch; stale id repaired; one delegated capture handler |

Synthetic media provenance and all source hashes are in
[`tests/fixtures/media/README.md`](../tests/fixtures/media/README.md). The fixture
set is 27,252 bytes and contains generated test patterns only.

## Reproducible commands

From the project root:

```bash
npm ci
npm test             # 14 test files / 77 declared cases, deterministic and offline
npm run test:syntax  # 41 first-party files; vendored and installed trees excluded
npm run test:decode  # pinned A/V + video-only hashes, ffprobe, full decodes
npm run check        # syntax + all offline tests + decode lane
```

Latest result on the baseline above: all 41 syntax checks, all 77 declared cases,
the pinned remux hashes, ffprobe track checks, and both full decodes passed.

The explicit live spike remains opt-in and is never a CI dependency:

```bash
cd spike
npm install
node spike.mjs "<authorized-twitter-master-url>" --cap=10 --seconds=0
```

The spike prints only the source hostname; full media URLs must not be pasted
into committed evidence or screenshots.

## Live acceptance matrix — pending authorized fixtures

Use maintainer-owned or explicitly authorized public media. Record only the
sanitized fixture id and numeric result. Do not commit the mapping from fixture
id to tweet/HLS URL.

| Fixture id | Case | Chrome 151 clean profile | Edge 151 clean profile | Playback | Discord | Status |
| --- | --- | --- | --- | --- | --- | --- |
| `LIVE-C-AMP-001` | One `amplify_video` post; action + popup tweet URL | — | — | — | — | Pending fixture |
| `LIVE-C-EXT-001` | One `ext_tw_video` post; raw HLS + action | — | — | — | — | Pending fixture |
| `LIVE-C-MULTIPAGE-001` | Second/third video tweet on one page | — | — | — | — | Pending fixture |
| `LIVE-C-REPLY-001` | Reply/thread ownership | — | — | — | — | Pending fixture |
| `LIVE-C-QUOTE-001` | Quote-post ownership | — | — | — | — | Pending fixture |
| `LIVE-C-MULTIATTACH-001` | Same-tweet multiple video/GIF attachments | — | — | — | — | Pending fixture |

For each success record: browser/version/profile, entry point, cap bytes,
resolution, audio presence/channels, exact-versus-estimated method, source bytes,
projected bytes, final bytes, output SHA-256, ffprobe tracks/duration, local
playback, and authorized Discord result. Record a failure code instead of source
URLs or private text.

## Release blockers

- Choose the authorized live fixture set.
- Run the clean unpacked Chrome and Edge matrix above, including popup closure.
- Verify local playback and one authorized Discord upload under the configured cap.
- Inspect browser consoles/download evidence for sensitive URL/text/cookie leakage.
- Only then update backlog verification, bump the extension/package version,
  record the release commit, mark C shipped, and re-plan D.
