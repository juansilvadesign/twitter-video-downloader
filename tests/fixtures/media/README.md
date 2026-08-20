# Synthetic media fixture provenance

These tiny fixtures contain no Twitter/X or other third-party media. They were
generated locally from FFmpeg's algorithmic `testsrc2` video source and `sine`
audio source by [`scripts/generate-media-fixtures.sh`](../../../scripts/generate-media-fixtures.sh).
They are committed under this project's license solely for deterministic offline
parser, fetch, remux, ffprobe, and full-decode tests.

Generation baseline: FFmpeg `6.1.1-3ubuntu5`, H.264 via `libx264`, AAC via FFmpeg's
native encoder, one second per rendition.

Regenerate deliberately from the project root with `npm run fixtures:generate`.
The pinned hashes may change across FFmpeg/libx264 builds, so review the media and
update evidence rather than accepting a mechanical hash change.

| File | SHA-256 |
| --- | --- |
| `high/init.mp4` | `c2e014ba6ab9dfc23a320a8e8353ad696480d8da18384cdd53f5514db0246d4d` |
| `high/segment-0.m4s` | `b0019200629c82ab1bb91da26f8e4129780820b57eb3cad74fed64a88249e76d` |
| `low/init.mp4` | `deeafd49ee6ddb04df58d1e8c234d28dd1d52ae78b751ad2d9c1bdf803850029` |
| `low/segment-0.m4s` | `84a84837365da7fc402948da0e00331d5b9c853c6094903c8ee0eaea6d831422` |
| `audio/init.mp4` | `01eb00450b258125183d25ab8ebc422138677b8043c7d7125c67316fb990c8ef` |
| `audio/segment-0.m4s` | `a53ea75fa3510b99b3a38c171e273413d971355b3e216fbe0160f222e560e82b` |

The generated media playlists are text manifests and are covered by the normal
repository diff. Re-running the script on another FFmpeg/libx264 build may produce
different bytes; review and update this table deliberately if regeneration is
needed.
