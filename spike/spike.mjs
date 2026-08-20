#!/usr/bin/env node
// No-UI spike for the Twitter Video Downloader idea.
//
// Pipeline: fetch master m3u8 -> parse -> size-capped variant pick -> fetch the SEPARATE
// audio + video fMP4 renditions -> remux into one playable MP4 -> verify (ffprobe + full decode).
//
// URL-agnostic. Defaults to Apple's "advanced fMP4" example, which has the SAME structure as
// Twitter/X (separate EXT-X-MEDIA audio group + H.264 video variants, CMAF fMP4). Point it at a
// real Twitter master playlist with no code change:
//
//   node spike.mjs                              # Apple test stream, 10 MiB cap, first 30 s
//   node spike.mjs --cap=8 --seconds=20
//   node spike.mjs "https://video.twimg.com/.../<master>.m3u8" --cap=10
//
// Two muxer backends run and are compared:
//   ffmpeg-copy : ground truth that NO transcode is needed (not the browser path)
//   mp4box.js   : the browser-viable JS stack we actually need to validate

import { mkdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseMaster } from './src/parse-hls.mjs';
import { selectVariant, MB } from './src/select-variant.mjs';
import { fetchRendition } from './src/fetch-stream.mjs';
import { muxFfmpeg } from './src/mux-ffmpeg.mjs';
import { muxMp4box } from './src/mux-mp4box.mjs';
import { probe, decodeCheck } from './src/probe.mjs';
import { validateCapMiB } from '../extension/lib/contract.js';
import { fetchManifestText } from '../extension/lib/http.js';

const APPLE = 'https://devstreaming-cdn.apple.com/videos/streaming/examples/img_bipbop_adv_example_fmp4/master.m3u8';
const fmtMiB = (bytes) => Number.isFinite(bytes) ? `${(bytes / MB).toFixed(2)} MiB` : 'unknown';

function validateHttps(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.hash) throw new Error('Spike inputs must be plain HTTPS URLs.');
  return url.href;
}

async function fetchText(url) {
  return fetchManifestText(url, { validateUrl: validateHttps });
}

const safeError = (error) => String(error?.stack || error?.message || error).replace(/https:\/\/\S+/g, '<redacted-url>');

async function main() {
  const args = process.argv.slice(2);
  const masterUrl = args.find((a) => a.startsWith('http')) || APPLE;
  const num = (flag, def) => {
    const a = args.find((x) => x.startsWith(`--${flag}=`));
    return a ? Number(a.split('=')[1]) : def;
  };
  const capMiB = validateCapMiB(num('cap', 10)).capMiB;
  const maxSeconds = num('seconds', 30); // 0 = whole video
  const capBytes = Math.floor(capMiB * MB);
  // Label outputs by source host so Apple-test vs Twitter runs don't clobber each other.
  const srcLabel = (() => {
    try { return new URL(masterUrl).hostname.split('.').slice(-2, -1)[0] || 'src'; } catch { return 'src'; }
  })();

  const here = fileURLToPath(new URL('.', import.meta.url));
  const outDir = join(here, 'out');
  await mkdir(outDir, { recursive: true });

  console.log('\n=== Twitter Video Downloader — no-UI spike ===');
  console.log(`source  : ${new URL(masterUrl).hostname} (full URL intentionally omitted)`);
  console.log(`cap     : ${capMiB} MiB${maxSeconds ? `   (first ${maxSeconds}s slice)` : ''}\n`);

  // 1. master playlist
  const { videoVariants, audioGroups } = parseMaster(await fetchText(masterUrl), masterUrl, { validateUrl: validateHttps });
  console.log(`Parsed master: ${videoVariants.length} video variants; ` +
    `audio groups: ${Object.keys(audioGroups).join(', ') || '(none — muxed)'}`);

  // 2. size-capped selection. Each video is measured with its compatible audio group.
  console.log('Measuring compatible video/audio pairs with final-container reserve:');
  const { chosen } = await selectVariant({
    videoVariants, audioGroups, capBytes, maxSeconds,
    getText: fetchText,
    validateUrl: validateHttps,
    log: (r) => console.log(
      `  ${(r.resolution || '?').padEnd(11)} ` +
      `source ${fmtMiB(r.sourceBytes).padStart(11)}  projected ${fmtMiB(r.projectedBytes).padStart(11)} ` +
      `[${r.sizeMethod}]  ${r.fits ? 'FITS' : 'over'}`),
  });

  if (!chosen) {
    console.log(`\nNo variant fits under ${capMiB} MiB after the conservative final-container reserve.`);
    console.log('Per the spec, a cap below the lowest variant is the later "transcode" version (out of v1 scope).');
    process.exit(2);
  }
  console.log(`\nChosen  : ${chosen.resolution} @ ${(chosen.bitrate / 1e6).toFixed(2)} Mbps ` +
    `-> ${fmtMiB(chosen.sourceBytes)} source, ${fmtMiB(chosen.projectedBytes)} projected\n`);

  // 3. download the chosen renditions
  const prog = (label) => (d, t) => process.stdout.write(`\r${label} ${d}/${t}`);
  process.stdout.write('Fetching video segments...');
  const videoBuf = await fetchRendition(chosen.videoMedia, {
    onProgress: prog('Fetching video segments...'),
    validateUrl: validateHttps,
    expectedBytes: chosen.videoSize.exact ? chosen.videoSize.bytes : undefined,
  });
  console.log(` -> ${fmtMiB(videoBuf.length)}`);
  let audioBuf = null;
  if (chosen.audioMedia) {
    process.stdout.write('Fetching audio segments...');
    audioBuf = await fetchRendition(chosen.audioMedia, {
      onProgress: prog('Fetching audio segments...'),
      validateUrl: validateHttps,
      expectedBytes: chosen.audioSize.exact ? chosen.audioSize.bytes : undefined,
    });
    console.log(` -> ${fmtMiB(audioBuf.length)}`);
  }

  // 4. remux with both backends, then verify each output
  const results = [];
  for (const [name, fn] of [['ffmpeg-copy', muxFfmpeg], ['mp4box.js', muxMp4box]]) {
    const out = join(outDir, `out.${srcLabel}.${name.replace(/[^a-z0-9]/gi, '_')}.mp4`);
    process.stdout.write(`\nRemux [${name}] ... `);
    try {
      await fn(videoBuf, audioBuf, out);
      const info = await probe(out);
      const dec = await decodeCheck(out);
      const v = info.streams.find((s) => s.type === 'video');
      const a = info.streams.find((s) => s.type === 'audio');
      const tracksOk = !!v && (!chosen.audioMedia || !!a);
      const sz = (await stat(out)).size;
      console.log('written');
      console.log(`   size   : ${fmtMiB(sz)}   duration ${info.durationSec?.toFixed(1)}s`);
      console.log(`   video  : ${v ? `${v.codec} ${v.width}x${v.height}` : 'MISSING'}`);
      console.log(`   audio  : ${a ? `${a.codec} ${a.channels}ch` : (chosen.audioMedia ? 'MISSING' : 'n/a')}`);
      const decNote = dec.ok
        ? (dec.warnings
          ? `decodable (${dec.warnings} benign non-monotonic-DTS warning(s) — Twitter B-frames, same as yt-dlp)`
          : 'clean (fully decodable)')
        : 'FATAL -> ' + dec.fatal.split('\n')[0];
      console.log(`   decode : ${decNote}`);
      const capOk = sz <= capBytes;
      console.log(`   cap    : ${capOk ? 'within' : 'OVER'} ${capMiB} MiB`);
      results.push({ name, ok: tracksOk && dec.ok && capOk, tracksOk, decodeOk: dec.ok, capOk, out });
    } catch (e) {
      console.log(`FAILED: ${e.message || e}`);
      if (process.env.SPIKE_DEBUG) console.log(safeError(e));
      results.push({ name, ok: false, error: e.message || String(e) });
    }
  }

  // 5. verdict
  console.log('\n=== Verdict ===');
  for (const r of results) {
    console.log(`  ${r.ok ? 'PASS' : 'FAIL'}  ${r.name}` +
      (r.error ? `  (${r.error})` : r.ok ? '' : `  (tracks:${r.tracksOk ? 'ok' : 'no'} decode:${r.decodeOk ? 'ok' : 'no'})`));
  }
  const ref = results.find((r) => r.name === 'ffmpeg-copy');
  const js = results.find((r) => r.name === 'mp4box.js');
  console.log(`\nPipeline (parse -> cap-pick -> fetch separate A/V -> remux): ${ref?.ok || js?.ok ? 'PROVEN' : 'FAILED'}`);
  console.log(`No-transcode container copy is sufficient: ${ref?.ok ? 'YES (ffmpeg -c copy, verified by full decode)' : 'unconfirmed'}`);
  console.log(`Browser-viable JS remux (mp4box.js) interleaves separate A/V: ${js?.ok ? 'YES' : 'NO — see above'}`);
  console.log('');
}

main().catch((e) => { console.error('\nSPIKE ERROR:', safeError(e)); process.exit(1); });
