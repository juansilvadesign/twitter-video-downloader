# Changelog

## Unreleased — Milestone C

Release remains pending the authorized Chrome/Edge/X/Discord matrix. Version
`0.1.0` is intentionally unchanged until that evidence passes.

### Added

- One canonical dependency-injected HLS core shared by the extension and Node
  spike entry points.
- Strict supported-input, cap, filename, error, codec, VOD, encryption, range,
  response, and final-output contracts.
- Compatible video/audio candidate planning with deterministic quality order,
  honest exact/conservative size evidence, and a versioned mux reserve.
- Actual post-remux Blob cap enforcement with bounded automatic downgrade to an
  existing lower rendition; oversized output is never sent to Downloads.
- Explicit multi-attachment refusal from post buttons and `/video/<n>` selection
  through a pasted tweet URL.
- One-active-job enforcement, correlated offscreen results, browser-download
  completion/interruption tracking, and lifecycle-based blob cleanup.
- Generated H.264/AAC fixtures plus an offline Node test suite covering HLS,
  HTTP, remux, DOM ownership, popup/background messaging, manifest, privacy, and
  spike/browser parity.
- Pinned ffprobe/full-decode output evidence, third-party notices, and a
  sanitized Milestone C evidence template.

### Changed

- The cap is now labeled and computed in binary MiB and applies to the final MP4,
  not merely the fetched source rendition bytes.
- The service worker is an ES module and declares Chrome 109 as the provisional
  floor required by the Offscreen API.
- Twitter host access is narrowed to the exact syndication resolver and video
  media hosts used by the pipeline.
- Content-script injection requires a direct timestamp permalink, directly owned
  video, and structurally identified action bar; quote/reply/sibling media cannot
  donate ownership.
- mp4box's browser artifact is an exact copy of locked `mp4box@0.5.4`.

### Fixed

- The syntax gate ignored `node_modules`/`vendor` only at the project root, so it
  walked `extension/vendor` and would have walked `spike/node_modules` after the
  documented spike install. Third-party trees are now ignored at any depth and the
  reported first-party count is 41, not 42.

### Known release blockers

- Authorized live `amplify_video`, `ext_tw_video`, multi-post, reply/thread,
  quote, and multi-attachment fixtures have not yet been supplied/run.
- Clean unpacked Chrome/Edge playback and the authorized Discord upload remain
  pending. See [`evidence/milestone-c.md`](evidence/milestone-c.md).
