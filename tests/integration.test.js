import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { runPipeline } from '../extension/lib/pipeline.js';
import { inspectMp4box, muxMp4box } from '../extension/lib/mux-mp4box.js';
import { fixtureBytes, fixtureText } from './support/fixtures.js';
import { fakeResponse } from './support/http.js';

const require = createRequire(import.meta.url);
const MP4Box = require('mp4box');
const muxOptions = { MP4Box, DataStream: MP4Box.DataStream, Log: MP4Box.Log };

function manifestResponse(url, body) {
  return fakeResponse({ status: 200, url, body, headers: { 'content-type': 'application/vnd.apple.mpegurl' } });
}

function mediaResponse(url, body, options = {}) {
  return fakeResponse({
    status: options.status || 200,
    url,
    body,
    headers: {
      'content-type': 'video/mp4',
      'content-length': String(body.byteLength),
      ...(options.headers || {}),
    },
  });
}

test('raw ext_tw_video-shaped discrete HLS runs through exact sizing, A/V remux, and final cap', async () => {
  const root = 'https://video.twimg.com/ext_tw_video/synthetic/pu/';
  const masterUrl = `${root}master.m3u8`;
  const master = `#EXTM3U
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aac",NAME="Default",DEFAULT=YES,AUTOSELECT=YES,CHANNELS="1",URI="audio/media.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=180000,AVERAGE-BANDWIDTH=160000,RESOLUTION=160x90,FRAME-RATE=12,CODECS="avc1.64000b,mp4a.40.2",AUDIO="aac"
high/media.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=80000,AVERAGE-BANDWIDTH=70000,RESOLUTION=96x54,FRAME-RATE=12,CODECS="avc1.64000b,mp4a.40.2",AUDIO="aac"
low/media.m3u8
`;
  const resources = new Map();
  for (const stream of ['high', 'low', 'audio']) {
    resources.set(`${root}${stream}/media.m3u8`, await fixtureText(`media/${stream}/media.m3u8`));
    resources.set(`${root}${stream}/init.mp4`, await fixtureBytes(`media/${stream}/init.mp4`));
    resources.set(`${root}${stream}/segment-0.m4s`, await fixtureBytes(`media/${stream}/segment-0.m4s`));
  }
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    const method = String(options.method || 'GET').toUpperCase();
    calls.push({ method, url });
    if (url === masterUrl) return manifestResponse(url, master);
    const resource = resources.get(url);
    if (typeof resource === 'string') return manifestResponse(url, resource);
    if (!resource) throw new Error(`unexpected fixture request ${method}`);
    if (method === 'HEAD') return fakeResponse({ status: 200, url, headers: { 'content-length': String(resource.byteLength) } });
    return mediaResponse(url, resource);
  };
  const result = await runPipeline({ masterUrl, capMiB: 1 }, {
    fetchImpl,
    mux: (video, audio) => muxMp4box(video, audio, muxOptions),
    inspect: (bytes, expected) => inspectMp4box(bytes, expected, muxOptions),
    createObjectURL: () => 'blob:chrome-extension://fixture/discrete',
  });
  assert.equal(result.resolution, '160x90');
  assert.equal(result.audio, true);
  assert.equal(result.sizeMethod, 'exact');
  assert.equal(result.sourceBytes, 830 + 13_592 + 765 + 6_687);
  assert.ok(result.finalBytes > 0 && result.finalBytes <= result.capBytes);
  assert.ok(calls.some((call) => call.method === 'HEAD'));
  assert.ok(calls.some((call) => call.method === 'GET' && call.url.endsWith('.m4s')));
  assert.ok(calls.every((call) => new URL(call.url).hostname === 'video.twimg.com'));
});

test('amplify_video-shaped byte-range HLS requires exact ranges and remuxes video-only', async () => {
  const root = 'https://video.twimg.com/amplify_video/synthetic/pl/';
  const masterUrl = `${root}master.m3u8`;
  const mediaUrl = `${root}video/media.m3u8`;
  const combinedUrl = `${root}video/combined.mp4`;
  const init = await fixtureBytes('media/high/init.mp4');
  const segment = await fixtureBytes('media/high/segment-0.m4s');
  const combined = Buffer.concat([init, segment]);
  const master = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=140000,RESOLUTION=160x90,FRAME-RATE=12,CODECS="avc1.64000b"\nvideo/media.m3u8\n';
  const media = `#EXTM3U
#EXT-X-PLAYLIST-TYPE:VOD
#EXT-X-MAP:URI="combined.mp4",BYTERANGE="${init.length}@0"
#EXTINF:1,
#EXT-X-BYTERANGE:${segment.length}@${init.length}
combined.mp4
#EXT-X-ENDLIST
`;
  let headCalls = 0;
  const fetchImpl = async (url, options = {}) => {
    const method = String(options.method || 'GET').toUpperCase();
    if (method === 'HEAD') { headCalls++; throw new Error('ranges must not need HEAD'); }
    if (url === masterUrl) return manifestResponse(url, master);
    if (url === mediaUrl) return manifestResponse(url, media);
    if (url === combinedUrl) {
      const match = options.headers.Range.match(/^bytes=(\d+)-(\d+)$/);
      const start = Number(match[1]);
      const end = Number(match[2]);
      const body = combined.subarray(start, end + 1);
      return mediaResponse(url, body, {
        status: 206,
        headers: { 'content-range': `bytes ${start}-${end}/${combined.length}` },
      });
    }
    throw new Error('unexpected fixture request');
  };
  const result = await runPipeline({ masterUrl, capMiB: 1 }, {
    fetchImpl,
    mux: (video, audio) => muxMp4box(video, audio, muxOptions),
    inspect: (bytes, expected) => inspectMp4box(bytes, expected, muxOptions),
    createObjectURL: () => 'blob:chrome-extension://fixture/ranged',
  });
  assert.equal(result.resolution, '160x90');
  assert.equal(result.audio, false);
  assert.equal(result.sourceBytes, combined.length);
  assert.equal(result.sizeMethod, 'exact');
  assert.equal(headCalls, 0);
});

