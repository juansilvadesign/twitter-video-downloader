import test from 'node:test';
import assert from 'node:assert/strict';
import { assertTwitterMediaUrl } from '../extension/lib/contract.js';
import { fetchPart, fetchRendition } from '../extension/lib/fetch-stream.js';
import { parseMedia } from '../extension/lib/parse-hls.js';
import { fixtureBytes, fixtureText } from './support/fixtures.js';
import { fakeResponse, routeFetch } from './support/http.js';

const base = 'https://video.twimg.com/fixtures/high/media.m3u8';
const validate = (url) => assertTwitterMediaUrl(url);

function mediaResponse(url, body, { status = 200, headers = {} } = {}) {
  return fakeResponse({
    status,
    url,
    body,
    headers: { 'content-type': 'video/mp4', 'content-length': String(body.byteLength), ...headers },
  });
}

test('whole-file fMP4 init and segment responses assemble exactly', async () => {
  const media = parseMedia(await fixtureText('media/high/media.m3u8'), base, { validateUrl: validate });
  const init = await fixtureBytes('media/high/init.mp4');
  const segment = await fixtureBytes('media/high/segment-0.m4s');
  const fetchImpl = routeFetch(new Map([
    ['GET https://video.twimg.com/fixtures/high/init.mp4', mediaResponse('https://video.twimg.com/fixtures/high/init.mp4', init)],
    ['GET https://video.twimg.com/fixtures/high/segment-0.m4s', mediaResponse('https://video.twimg.com/fixtures/high/segment-0.m4s', segment)],
  ]));
  const progress = [];
  const output = await fetchRendition(media, {
    fetchImpl, validateUrl: validate, expectedBytes: init.length + segment.length,
    onProgress: (done, total) => progress.push([done, total]),
  });
  assert.equal(output.byteLength, init.length + segment.length);
  assert.deepEqual([...output.subarray(0, init.length)], [...init]);
  assert.equal(progress.length, 2);
});

test('byte ranges require exact 206 status, Content-Range, and body length', async () => {
  const media = parseMedia(await fixtureText('hls/media-byte-range.m3u8'), base, { validateUrl: validate });
  const init = await fixtureBytes('media/high/init.mp4');
  const segment = await fixtureBytes('media/high/segment-0.m4s');
  const combined = Buffer.concat([init, segment]);
  const fetchImpl = async (url, options) => {
    const match = options.headers.Range.match(/^bytes=(\d+)-(\d+)$/);
    const start = Number(match[1]);
    const end = Number(match[2]);
    const body = combined.subarray(start, end + 1);
    return mediaResponse(url, body, {
      status: 206,
      headers: { 'content-range': `bytes ${start}-${end}/${combined.length}` },
    });
  };
  const output = await fetchRendition(media, { fetchImpl, validateUrl: validate, expectedBytes: combined.length });
  assert.deepEqual([...output], [...combined]);
});

test('a generic 200 response can never satisfy a ranged request', async () => {
  const init = await fixtureBytes('media/high/init.mp4');
  let calls = 0;
  await assert.rejects(fetchPart({
    uri: 'https://video.twimg.com/combined.mp4', byterange: { offset: 0, length: init.length }, kind: 'init',
  }, {
    fetchImpl: async (url) => { calls++; return mediaResponse(url, init); },
    validateUrl: validate,
    retries: 3,
    sleep: async () => {},
  }), { code: 'RANGE_MISMATCH' });
  assert.equal(calls, 1, 'deterministic range mismatch must not retry');
});

test('wrong Content-Range and wrong ranged body lengths are rejected', async () => {
  const init = await fixtureBytes('media/high/init.mp4');
  const part = { uri: 'https://video.twimg.com/combined.mp4', byterange: { offset: 0, length: init.length }, kind: 'init' };
  await assert.rejects(fetchPart(part, {
    fetchImpl: async (url) => mediaResponse(url, init, { status: 206, headers: { 'content-range': `bytes 1-${init.length}/${init.length + 1}` } }),
    validateUrl: validate,
  }), { code: 'RANGE_MISMATCH' });
  await assert.rejects(fetchPart(part, {
    fetchImpl: async (url) => mediaResponse(url, init.subarray(0, -1), {
      status: 206,
      headers: { 'content-range': `bytes 0-${init.length - 1}/${init.length + 10}`, 'content-length': String(init.length - 1) },
    }),
    validateUrl: validate,
  }), { code: 'RANGE_MISMATCH' });
});

test('HTML/JSON error bodies and non-fMP4 bytes are rejected before concatenation', async () => {
  const part = { uri: 'https://video.twimg.com/init.mp4', kind: 'init' };
  await assert.rejects(fetchPart(part, {
    fetchImpl: async (url) => fakeResponse({ status: 200, url, body: '<html>no</html>', headers: { 'content-type': 'text/html' } }),
    validateUrl: validate,
  }), { code: 'INVALID_MEDIA' });
  await assert.rejects(fetchPart(part, {
    fetchImpl: async (url) => mediaResponse(url, new TextEncoder().encode('{"error":true}')),
    validateUrl: validate,
  }), { code: 'INVALID_MEDIA' });
  await assert.rejects(fetchPart(part, {
    fetchImpl: async (url) => fakeResponse({
      status: 200, url, body: new Uint8Array([0, 0, 0, 8, 102, 116, 121, 112]),
      headers: { 'content-type': 'video/mp4evil' },
    }),
    validateUrl: validate,
  }), { code: 'INVALID_MEDIA' });
});

test('streaming media bodies stop at the per-part memory boundary', async () => {
  const init = await fixtureBytes('media/high/init.mp4');
  await assert.rejects(fetchPart({ uri: 'https://video.twimg.com/init.mp4', kind: 'init' }, {
    fetchImpl: async () => new Response(init, {
      status: 200,
      headers: { 'content-type': 'video/mp4' },
    }),
    validateUrl: validate,
    maxPartBytes: init.byteLength - 1,
  }), { code: 'MEDIA_TOO_LARGE' });
});

test('only transient failures retry, with bounded attempts', async () => {
  const init = await fixtureBytes('media/high/init.mp4');
  const url = 'https://video.twimg.com/init.mp4';
  const transient = fakeResponse({ status: 503, url });
  const fetchImpl = routeFetch(new Map([['GET ' + url, [transient, mediaResponse(url, init)]]]));
  const bytes = await fetchPart({ uri: url, kind: 'init' }, {
    fetchImpl, validateUrl: validate, retries: 2, sleep: async () => {},
  });
  assert.equal(bytes.length, init.length);
  assert.equal(fetchImpl.calls.length, 2);

  let notFoundCalls = 0;
  await assert.rejects(fetchPart({ uri: url, kind: 'init' }, {
    fetchImpl: async () => { notFoundCalls++; return fakeResponse({ status: 404, url }); },
    validateUrl: validate, retries: 3, sleep: async () => {},
  }), { code: 'FETCH_FAILED' });
  assert.equal(notFoundCalls, 1);

  let clock = 0;
  let elapsedCalls = 0;
  const signalDurations = [];
  await assert.rejects(fetchPart({ uri: url, kind: 'init' }, {
    fetchImpl: async () => { elapsedCalls++; clock += 10; throw new TypeError('offline'); },
    validateUrl: validate,
    retries: 8,
    timeoutMs: 1_000,
    maxElapsedMs: 300,
    now: () => clock,
    sleep: async (ms) => { clock += ms; },
    signalFactory: (ms) => { signalDurations.push(ms); return undefined; },
  }), { code: 'FETCH_FAILED' });
  assert.equal(elapsedCalls, 2);
  assert.deepEqual(signalDurations, [300, 40]);
});

test('ranged 429/5xx responses retry but 416 remains deterministic', async () => {
  const init = await fixtureBytes('media/high/init.mp4');
  const url = 'https://video.twimg.com/combined.mp4';
  const part = { uri: url, byterange: { offset: 0, length: init.length }, kind: 'init' };
  let transientCalls = 0;
  const bytes = await fetchPart(part, {
    fetchImpl: async () => {
      transientCalls++;
      if (transientCalls === 1) return fakeResponse({ status: 503, url });
      return mediaResponse(url, init, {
        status: 206,
        headers: { 'content-range': `bytes 0-${init.length - 1}/${init.length + 1}` },
      });
    },
    validateUrl: validate,
    retries: 2,
    sleep: async () => {},
  });
  assert.equal(bytes.length, init.length);
  assert.equal(transientCalls, 2);

  let rangeCalls = 0;
  await assert.rejects(fetchPart(part, {
    fetchImpl: async () => { rangeCalls++; return fakeResponse({ status: 416, url }); },
    validateUrl: validate,
    retries: 3,
    sleep: async () => {},
  }), { code: 'RANGE_MISMATCH' });
  assert.equal(rangeCalls, 1);
});

test('known oversize renditions fail before allocating or fetching', async () => {
  const media = parseMedia(await fixtureText('media/high/media.m3u8'), base, { validateUrl: validate });
  let calls = 0;
  await assert.rejects(fetchRendition(media, {
    expectedBytes: 100,
    maxTotalBytes: 99,
    fetchImpl: async () => { calls++; throw new Error('must not fetch'); },
    validateUrl: validate,
  }), { code: 'MEDIA_TOO_LARGE' });
  assert.equal(calls, 0);
});
