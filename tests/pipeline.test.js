import test from 'node:test';
import assert from 'node:assert/strict';
import { MIB, assertTwitterMediaUrl } from '../extension/lib/contract.js';
import { runPipeline } from '../extension/lib/pipeline.js';
import { fakeResponse } from './support/http.js';

const masterUrl = 'https://video.twimg.com/fixtures/master.m3u8';
const masterText = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=100000,RESOLUTION=96x54,CODECS="avc1.64000b"\nlow.m3u8\n';

function row(name, width, height, { audio = null, sizeMethod = 'exact' } = {}) {
  return {
    resolution: `${width}x${height}`,
    height,
    variant: { uri: `https://video.twimg.com/${name}.m3u8`, width, height },
    audio,
    videoMedia: { marker: name },
    audioMedia: audio ? { marker: 'audio' } : null,
    videoSize: { exact: true, bytes: 100 },
    audioSize: audio ? { exact: true, bytes: 50 } : null,
    sourceBytes: 150,
    projectedBytes: 200,
    sizeMethod,
  };
}

function baseDependencies(selection, overrides = {}) {
  const stages = [];
  const fetchCounts = new Map();
  let createdUrls = 0;
  const dependencies = {
    fetchImpl: async (url) => fakeResponse({
      status: 200, url, body: masterText,
      headers: { 'content-type': 'application/vnd.apple.mpegurl' },
    }),
    validateMediaUrl: (url, options) => assertTwitterMediaUrl(url, options),
    select: async () => selection,
    fetchMedia: async (media) => {
      fetchCounts.set(media.marker, (fetchCounts.get(media.marker) || 0) + 1);
      return new Uint8Array([media.marker === 'high' ? 2 : media.marker === 'low' ? 1 : 3]);
    },
    inspect: async () => ({ tracks: [] }),
    createObjectURL: () => `blob:chrome-extension://fixture/${++createdUrls}`,
    onStage: (event) => stages.push(event.stage),
    ...overrides,
  };
  return { dependencies, stages, fetchCounts, get createdUrls() { return createdUrls; } };
}

test('post-remux Blob.size forces an automatic lower-rendition attempt', async () => {
  const audio = { uri: 'https://video.twimg.com/audio.m3u8', channels: 2 };
  const high = row('high', 160, 90, { audio });
  const low = row('low', 96, 54, { audio });
  const harness = baseDependencies({ chosen: high, eligible: [high, low], rows: [high, low] }, {
    mux: async (video) => new Uint8Array(video[0] === 2 ? MIB + 1 : MIB),
  });
  const result = await runPipeline({ masterUrl, capMiB: 1 }, harness.dependencies);
  assert.equal(result.resolution, '96x54');
  assert.equal(result.finalBytes, MIB, 'inclusive final boundary must fit');
  assert.equal(result.downgraded, true);
  assert.deepEqual(result.attempts, [
    { resolution: '160x90', finalBytes: MIB + 1 },
    { resolution: '96x54', finalBytes: MIB },
  ]);
  assert.equal(harness.fetchCounts.get('audio'), 1, 'compatible audio is reused safely');
  assert.equal(harness.fetchCounts.get('high'), 1);
  assert.equal(harness.fetchCounts.get('low'), 1);
  assert.equal(harness.createdUrls, 1, 'oversized blobs never receive a download URL');
  assert.ok(harness.stages.includes('downgrading'));
});

test('one byte over the final cap is never returned as success', async () => {
  const only = row('high', 160, 90);
  const harness = baseDependencies({ chosen: only, eligible: [only], rows: [only] }, {
    mux: async () => new Uint8Array(MIB + 1),
  });
  await assert.rejects(runPipeline({ masterUrl, capMiB: 1 }, harness.dependencies), { code: 'FINAL_OVERSIZE' });
  assert.equal(harness.createdUrls, 0);
});

test('an underestimated source cannot exceed the shared cap budget and falls lower', async () => {
  const high = row('high', 160, 90, { sizeMethod: 'conservative-estimate' });
  const low = row('low', 96, 54, { sizeMethod: 'conservative-estimate' });
  const harness = baseDependencies({ chosen: high, eligible: [high, low], rows: [high, low] }, {
    fetchMedia: async (media) => new Uint8Array(media.marker === 'high' ? MIB + 1 : 1),
    mux: async () => new Uint8Array(100),
  });
  const result = await runPipeline({ masterUrl, capMiB: 1 }, harness.dependencies);
  assert.equal(result.resolution, '96x54');
  assert.equal(result.downgraded, true);
  assert.ok(harness.stages.includes('downgrading'));
});

test('no-fit and unknown-size outcomes stay distinct and save nothing', async () => {
  const known = row('low', 96, 54);
  const knownHarness = baseDependencies({ chosen: null, eligible: [], rows: [{ ...known, sizeMethod: 'exact' }] });
  await assert.rejects(runPipeline({ masterUrl, capMiB: 1 }, knownHarness.dependencies), { code: 'NO_FIT' });
  assert.equal(knownHarness.createdUrls, 0);

  const unknownHarness = baseDependencies({ chosen: null, eligible: [], rows: [{ ...known, sizeMethod: 'unknown' }] });
  await assert.rejects(runPipeline({ masterUrl, capMiB: 1 }, unknownHarness.dependencies), { code: 'SIZE_UNKNOWN' });
  assert.equal(unknownHarness.createdUrls, 0);
});

test('invalid caps and off-scope URLs fail before any network request', async () => {
  let fetches = 0;
  const dependencies = { fetchImpl: async () => { fetches++; throw new Error('must not fetch'); } };
  await assert.rejects(runPipeline({ masterUrl, capMiB: Infinity }, dependencies), { code: 'INVALID_CAP' });
  await assert.rejects(runPipeline({ masterUrl: 'https://evil.example/master.m3u8', capMiB: 10 }, dependencies), { code: 'UNSUPPORTED_HOST' });
  await assert.rejects(runPipeline({ masterUrl, capMiB: 10 }, { ...dependencies, maxRemuxAttempts: 0 }), { code: 'INVALID_INPUT' });
  assert.equal(fetches, 0);
});

test('pipeline result exposes privacy-safe cap evidence and a bounded filename', async () => {
  const only = row('low', 96, 54, { sizeMethod: 'conservative-estimate' });
  const harness = baseDependencies({ chosen: only, eligible: [only], rows: [only] }, {
    mux: async () => new Uint8Array(1_000),
  });
  const result = await runPipeline({ masterUrl, capMiB: 2 }, harness.dependencies);
  assert.equal(result.filename, 'twitter-video-54p.mp4');
  assert.equal(result.sizeMethod, 'conservative-estimate');
  assert.equal(result.finalBytes, 1_000);
  assert.equal(result.capBytes, 2 * MIB);
  assert.equal('masterUrl' in result, false);
});
