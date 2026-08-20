# No-UI pipeline spike

The spike is the opt-in Node release probe for the same canonical HLS core used
by the extension. Its parser, sizing, selection, and fetch entry points are thin
re-exports of `extension/lib/`; the Node-only adapters write files and invoke
ffmpeg/ffprobe. A parity test prevents these entry points from drifting.

## Offline regression

Run the committed generated fixtures from the repository root:

```bash
npm ci
npm run check
```

This command is deterministic and does not contact Apple, Twitter/X, or any
other network source. It validates discrete and byte-range HLS, exact and
estimated sizing, final-cap fallback, H.264/AAC mp4box remux, output tracks,
the pinned output hash, ffprobe, and a full ffmpeg decode.

## Explicit live probe

Only use media you own or are authorized to save:

```bash
cd spike
npm install
node spike.mjs --seconds=20 --cap=8
node spike.mjs "<authorized-twitter-master-url>" --cap=10 --seconds=0
```

Without a URL, the CLI uses Apple's public advanced fMP4 example. External
availability is never part of `npm test` or CI. The live command prints the
source hostname, not the full media URL. Do not paste live URLs, tweet text,
cookies, output media, or authorization data into source control or release
evidence.

`--cap` is binary MiB (1 MiB = 1,048,576 bytes). `--seconds=0` keeps the whole
VOD; a positive value keeps complete leading segments for a faster diagnostic.

## Tool boundary

- `mp4box.js` is the shipped no-transcode browser path.
- `ffmpeg -c copy` is a Node-only reference remux.
- `ffprobe` and a full ffmpeg decode validate release fixtures; the extension
  does not invoke either executable.
- The current live CLI validates the selected candidate and reports if either
  reference output exceeds the cap. The extension additionally performs the
  automatic next-lower-rendition loop at the actual Blob boundary.

