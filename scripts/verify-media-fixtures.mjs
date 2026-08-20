import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { inspectMp4box, muxMp4box } from '../extension/lib/mux-mp4box.js';

const execute = promisify(execFile);
const require = createRequire(import.meta.url);
const MP4Box = require('mp4box');
const options = { MP4Box, DataStream: MP4Box.DataStream, Log: MP4Box.Log };
const fixture = (path) => readFile(new URL(`../tests/fixtures/media/${path}`, import.meta.url));

async function probeAndDecode(output, outputPath, { width, height, audio }) {
  await writeFile(outputPath, output);
  const probe = await execute('ffprobe', [
    '-v', 'error', '-show_entries', 'stream=codec_name,codec_type,width,height,channels',
    '-show_entries', 'format=duration,size', '-of', 'json', outputPath,
  ]);
  const parsed = JSON.parse(probe.stdout);
  const videoTrack = parsed.streams.find((stream) => stream.codec_type === 'video');
  const audioTrack = parsed.streams.find((stream) => stream.codec_type === 'audio');
  if (videoTrack?.codec_name !== 'h264' || videoTrack.width !== width || videoTrack.height !== height) {
    throw new Error(`ffprobe did not find the expected H.264 ${width}x${height} video track.`);
  }
  if (audio && (audioTrack?.codec_name !== 'aac' || audioTrack.channels < 1)) {
    throw new Error('ffprobe did not find the expected AAC audio track.');
  }
  if (!audio && audioTrack) throw new Error('ffprobe found unexpected audio in the video-only output.');
  const decode = await execute('ffmpeg', ['-v', 'error', '-i', outputPath, '-f', 'null', '-']);
  if (decode.stderr.trim()) throw new Error(`Full decode emitted an unexpected error: ${decode.stderr.trim()}`);
  return { parsed, videoTrack, audioTrack };
}

const temporary = await mkdtemp(join(tmpdir(), 'tvd-fixture-'));
try {
  const video = Buffer.concat([await fixture('high/init.mp4'), await fixture('high/segment-0.m4s')]);
  const audio = Buffer.concat([await fixture('audio/init.mp4'), await fixture('audio/segment-0.m4s')]);
  const output = await muxMp4box(video, audio, options);
  const outputHash = createHash('sha256').update(output).digest('hex');
  if (output.byteLength !== 27_088 || outputHash !== 'cfa6b00327b517905cfbabd1d0b22d28937312a68aec2729000858bdbcb3ba71') {
    throw new Error('The pinned mp4box remux bytes changed; review dependency/core changes before updating evidence.');
  }
  await inspectMp4box(output, { audio: true, width: 160, height: 90 }, options);
  const av = await probeAndDecode(output, join(temporary, 'synthetic-av-remux.mp4'), {
    width: 160, height: 90, audio: true,
  });

  const videoOnly = await muxMp4box(video, null, options);
  const videoOnlyHash = createHash('sha256').update(videoOnly).digest('hex');
  if (videoOnly.byteLength !== 15_293 || videoOnlyHash !== '5995b8ecc1150c4739abe1839b97b5d1aea4ffecb03d0ad9595c41a3cceeb8ce') {
    throw new Error('The pinned video-only mp4box bytes changed; review dependency/core changes before updating evidence.');
  }
  await inspectMp4box(videoOnly, { audio: false, width: 160, height: 90 }, options);
  await probeAndDecode(videoOnly, join(temporary, 'synthetic-video-only-remux.mp4'), {
    width: 160, height: 90, audio: false,
  });

  console.log(`Synthetic remuxes verified: H.264 ${av.videoTrack.width}x${av.videoTrack.height} + AAC (${av.parsed.format.size} bytes, ${outputHash}); video-only ${videoOnly.byteLength} bytes (${videoOnlyHash}); both full decodes passed.`);
} finally {
  await rm(temporary, { recursive: true, force: true });
}
