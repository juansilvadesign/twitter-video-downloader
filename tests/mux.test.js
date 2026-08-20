import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { inspectMp4box, muxMp4box } from '../extension/lib/mux-mp4box.js';
import { fixtureBytes } from './support/fixtures.js';

const require = createRequire(import.meta.url);
const MP4Box = require('mp4box');
const options = { MP4Box, DataStream: MP4Box.DataStream, Log: MP4Box.Log };

async function rendition(name) {
  return Buffer.concat([
    await fixtureBytes(`media/${name}/init.mp4`),
    await fixtureBytes(`media/${name}/segment-0.m4s`),
  ]);
}

test('synthetic H.264 + AAC fixtures remux into a validated two-track MP4', async () => {
  const output = await muxMp4box(await rendition('high'), await rendition('audio'), options);
  const info = await inspectMp4box(output, { audio: true, width: 160, height: 90 }, options);
  assert.equal(info.video.codec.startsWith('avc1'), true);
  assert.equal(info.video.width, 160);
  assert.equal(info.video.height, 90);
  assert.equal(info.audio.codec.startsWith('mp4a'), true);
  assert.ok(info.video.samples > 0);
  assert.ok(info.audio.samples > 0);
  assert.ok(info.duration > 0.9 && info.duration < 1.2);
  assert.equal(info.bytes, output.byteLength);
});

test('video-only synthetic fixture stays video-only', async () => {
  const output = await muxMp4box(await rendition('low'), null, options);
  const info = await inspectMp4box(output, { audio: false, width: 96, height: 54 }, options);
  assert.equal(info.audio, null);
  assert.equal(info.video.width, 96);
});

test('ranged high-video remux retains its pinned video-only output evidence', async () => {
  const output = await muxMp4box(await rendition('high'), null, options);
  assert.equal(output.byteLength, 15_293);
  assert.equal(
    createHash('sha256').update(output).digest('hex'),
    '5995b8ecc1150c4739abe1839b97b5d1aea4ffecb03d0ad9595c41a3cceeb8ce',
  );
});

test('track expectations reject wrong dimensions or missing required audio', async () => {
  const output = await muxMp4box(await rendition('low'), null, options);
  await assert.rejects(inspectMp4box(output, { audio: true, width: 96, height: 54 }, options), { code: 'REMUX_FAILED' });
  await assert.rejects(inspectMp4box(output, { audio: false, width: 160, height: 90 }, options), { code: 'REMUX_FAILED' });
});
