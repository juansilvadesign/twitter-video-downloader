import test from 'node:test';
import assert from 'node:assert/strict';
import { assertTwitterMediaUrl } from '../extension/lib/contract.js';
import { parseMaster, parseMedia } from '../extension/lib/parse-hls.js';
import {
  buildCandidates,
  projectedFinalSize,
  renditionSize,
  selectVariant,
} from '../extension/lib/select-variant.js';
import { fixtureText } from './support/fixtures.js';
import { fakeResponse, routeFetch } from './support/http.js';

const base = 'https://video.twimg.com/fixtures/master.m3u8';
const validate = (url) => assertTwitterMediaUrl(url);

function head(url, length, status = 200, headers = {}) {
  return fakeResponse({ status, url, headers: { 'content-length': String(length), ...headers } });
}

test('byte-range sizing is exact without network', async () => {
  const media = parseMedia(await fixtureText('hls/media-byte-range.m3u8'), base, { validateUrl: validate });
  const result = await renditionSize(media, { fetchImpl: async () => { throw new Error('network should not run'); }, validateUrl: validate });
  assert.deepEqual(result, {
    bytes: 14_422,
    knownBytes: 14_422,
    exact: true,
    method: 'byterange',
    missing: [],
    partCount: 2,
  });
});

test('discrete repeated URLs count each planned fetch while HEAD is cached', async () => {
  const media = parseMedia(await fixtureText('hls/media-repeated-discrete.m3u8'), base, { validateUrl: validate });
  const routes = new Map([
    ['HEAD https://video.twimg.com/fixtures/init.mp4', head('https://video.twimg.com/fixtures/init.mp4', 10)],
    ['HEAD https://video.twimg.com/fixtures/repeat.m4s', head('https://video.twimg.com/fixtures/repeat.m4s', 20)],
  ]);
  const fetchImpl = routeFetch(routes);
  const result = await renditionSize(media, { fetchImpl, validateUrl: validate });
  assert.equal(result.bytes, 50);
  assert.equal(result.method, 'head');
  assert.equal(fetchImpl.calls.length, 2);
});

test('missing, invalid, and failed HEAD evidence never becomes zero', async () => {
  const media = parseMedia(await fixtureText('hls/media-repeated-discrete.m3u8'), base, { validateUrl: validate });
  const routes = new Map([
    ['HEAD https://video.twimg.com/fixtures/init.mp4', fakeResponse({ url: 'https://video.twimg.com/fixtures/init.mp4' })],
    ['HEAD https://video.twimg.com/fixtures/repeat.m4s', head('https://video.twimg.com/fixtures/repeat.m4s', 999, 404)],
  ]);
  const result = await renditionSize(media, { fetchImpl: routeFetch(routes), validateUrl: validate });
  assert.equal(result.bytes, null);
  assert.equal(result.knownBytes, 0);
  assert.equal(result.exact, false);
  assert.deepEqual(result.missing.map((entry) => entry.reason).sort(), ['http-404', 'http-404', 'invalid-content-length']);

  const partialHead = await renditionSize(media, {
    fetchImpl: async (url) => head(url, 10, 206),
    validateUrl: validate,
  });
  assert.equal(partialHead.exact, false);
  assert.ok(partialHead.missing.every((entry) => entry.reason === 'http-206'));
  await assert.rejects(renditionSize(media, { concurrency: 0 }), { code: 'INVALID_INPUT' });
});

test('HEAD redirects must remain on the supported media host', async () => {
  const media = parseMedia(await fixtureText('hls/media-repeated-discrete.m3u8'), base, { validateUrl: validate });
  const fetchImpl = async (url) => head('https://evil.example/body', 10);
  await assert.rejects(renditionSize(media, { fetchImpl, validateUrl: validate }), { code: 'UNSUPPORTED_HOST' });
});

async function selectionFixture({ missingHeads = false, capBytes = 1_000_000 } = {}) {
  const master = parseMaster(await fixtureText('hls/master-discrete.m3u8'), base, { validateUrl: validate });
  const textByUrl = new Map([
    ['https://video.twimg.com/fixtures/high/media.m3u8', await fixtureText('media/high/media.m3u8')],
    ['https://video.twimg.com/fixtures/low/media.m3u8', await fixtureText('media/low/media.m3u8')],
    ['https://video.twimg.com/fixtures/audio/media.m3u8', await fixtureText('media/audio/media.m3u8')],
    ['https://video.twimg.com/fixtures/audio-small/media.m3u8', await fixtureText('media/audio/media.m3u8')],
  ]);
  const sizes = new Map([
    ['https://video.twimg.com/fixtures/high/init.mp4', 830],
    ['https://video.twimg.com/fixtures/high/segment-0.m4s', 13_592],
    ['https://video.twimg.com/fixtures/low/init.mp4', 830],
    ['https://video.twimg.com/fixtures/low/segment-0.m4s', 2_643],
    ['https://video.twimg.com/fixtures/audio/init.mp4', 765],
    ['https://video.twimg.com/fixtures/audio/segment-0.m4s', 6_687],
    ['https://video.twimg.com/fixtures/audio-small/init.mp4', 100],
    ['https://video.twimg.com/fixtures/audio-small/segment-0.m4s', 500],
  ]);
  const fetchImpl = async (url, options = {}) => {
    assert.equal(options.method, 'HEAD');
    return missingHeads
      ? fakeResponse({ url })
      : head(url, sizes.get(url));
  };
  return selectVariant({
    ...master,
    capBytes,
    getText: async (url) => textByUrl.get(url),
    fetchImpl,
    validateUrl: validate,
  });
}

test('candidate order preserves compatible audio pairing and deterministic quality ties', async () => {
  const master = parseMaster(await fixtureText('hls/master-discrete.m3u8'), base, { validateUrl: validate });
  const candidates = buildCandidates(master.videoVariants, master.audioGroups);
  assert.equal(candidates.length, 3);
  assert.equal(candidates[0].resolution, '160x90');
  assert.equal(candidates[0].audio.groupId, 'aac-main');
  assert.equal(candidates[1].resolution, '160x90');
  assert.equal(candidates[1].audio.groupId, 'aac-small');
  assert.equal(candidates[2].resolution, '96x54');

  const tied = buildCandidates([
    { uri: 'https://video.twimg.com/z.m3u8', width: 10, height: 10, resolution: '10x10', bandwidth: 100, codecs: 'avc1.1' },
    { uri: 'https://video.twimg.com/A.m3u8', width: 10, height: 10, resolution: '10x10', bandwidth: 100, codecs: 'avc1.1' },
  ]);
  assert.deepEqual(tied.map((candidate) => candidate.variant.uri), [
    'https://video.twimg.com/A.m3u8',
    'https://video.twimg.com/z.m3u8',
  ]);
});

test('selection applies mux reserve inclusively and falls to the next resolution', async () => {
  const wide = await selectionFixture();
  const highProjected = wide.rows[0].projectedBytes;
  assert.equal((await selectionFixture({ capBytes: highProjected })).chosen.resolution, '160x90');
  const lower = await selectionFixture({ capBytes: highProjected - 1 });
  assert.equal(lower.chosen.audio.groupId, 'aac-small');
  const lowOnly = await selectionFixture({ capBytes: 80_000 });
  assert.equal(lowOnly.chosen.resolution, '96x54');
  assert.equal(projectedFinalSize(lowOnly.chosen.sourceBytes), lowOnly.chosen.projectedBytes);
});

test('incomplete exact evidence becomes a labeled conservative whole-candidate estimate', async () => {
  const selection = await selectionFixture({ missingHeads: true, capBytes: 1_000_000 });
  assert.equal(selection.chosen.sizeMethod, 'conservative-estimate');
  assert.ok(selection.chosen.sourceBytes > 0);
  assert.equal(selection.chosen.estimateMarginRatio, 0.15);
  assert.ok(selection.chosen.videoSize.missing.length > 0);
});

test('unsupported codecs and muxed A/V variants are excluded rather than guessed', async () => {
  const unsupported = parseMaster(await fixtureText('hls/master-unsupported.m3u8'), base, { validateUrl: validate });
  assert.deepEqual(buildCandidates(unsupported.videoVariants, unsupported.audioGroups), []);
  const muxed = [{
    uri: 'https://video.twimg.com/muxed.m3u8', width: 100, height: 100,
    resolution: '100x100', bandwidth: 1000, codecs: 'avc1.4d401f,mp4a.40.2',
  }];
  assert.deepEqual(buildCandidates(muxed, {}), []);
});
