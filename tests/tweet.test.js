import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveTweetVideo, extractStatusId } from '../extension/lib/tweet.js';
import { fakeResponse } from './support/http.js';

const id = '1234567890123456789';
const resolverUrl = 'https://cdn.syndication.twimg.com/tweet-result';
const media = (url, number = 1) => ({
  type: 'video',
  expanded_url: `https://x.com/owner/status/${id}/video/${number}`,
  video_info: { variants: [{ content_type: 'application/x-mpegURL', url }] },
});

function resolver(data, { status = 200, url = resolverUrl } = {}) {
  return async () => fakeResponse({ status, url, json: data });
}

test('status extraction accepts only a bare id or strict supported tweet URL', () => {
  assert.equal(extractStatusId(id), id);
  assert.equal(extractStatusId(`https://x.com/a/status/${id}`), id);
  assert.equal(extractStatusId(`https://evil.example/status/${id}`), null);
  assert.equal(extractStatusId('not-an-id'), null);
});

test('one resolved attachment returns one validated Twitter HLS master', async () => {
  const result = await resolveTweetVideo(id, {
    fetchImpl: resolver({ text: 'Fixture title', mediaDetails: [media('https://video.twimg.com/path/master.m3u8?tag=1')] }),
  });
  assert.equal(result.masterUrl, 'https://video.twimg.com/path/master.m3u8?tag=1');
  assert.equal(result.title, 'Fixture title');
  assert.equal(result.attachmentCount, 1);
});

test('multiple attachments refuse ambiguity unless /video/<n> selected one', async () => {
  const data = {
    text: 'Two videos',
    mediaDetails: [
      media('https://video.twimg.com/path/first.m3u8'),
      media('https://video.twimg.com/path/second.m3u8', 2),
    ],
  };
  await assert.rejects(resolveTweetVideo(id, { fetchImpl: resolver(data) }), { code: 'AMBIGUOUS_MEDIA' });
  const selected = await resolveTweetVideo(id, { attachmentIndex: 1, fetchImpl: resolver(data) });
  assert.equal(selected.masterUrl, 'https://video.twimg.com/path/second.m3u8');
  assert.equal(selected.attachmentIndex, 1);
  await assert.rejects(resolveTweetVideo(id, { attachmentIndex: 2, fetchImpl: resolver(data) }), { code: 'NO_VIDEO' });
});

test('explicit attachment selection follows metadata identity rather than filtered array order', async () => {
  const first = media('https://video.twimg.com/path/first.m3u8');
  const second = media('https://video.twimg.com/path/second.m3u8', 2);
  const selected = await resolveTweetVideo(id, {
    attachmentIndex: 1,
    fetchImpl: resolver({ mediaDetails: [second, { type: 'photo' }, first] }),
  });
  assert.equal(selected.masterUrl, 'https://video.twimg.com/path/second.m3u8');
  await assert.rejects(resolveTweetVideo(id, {
    attachmentIndex: 1,
    fetchImpl: resolver({ mediaDetails: [{ ...second, expanded_url: 'https://evil.example/video/2' }, first] }),
  }), { code: 'NO_VIDEO' });
});

test('resolver redirects, invalid JSON, missing video, and off-host HLS fail closed', async () => {
  await assert.rejects(resolveTweetVideo(id, {
    fetchImpl: resolver({}, { status: 206 }),
  }), { code: 'RESOLVE_FAILED' });
  await assert.rejects(resolveTweetVideo(id, {
    fetchImpl: resolver({ mediaDetails: [media('https://video.twimg.com/path/master.m3u8')] }, { url: 'https://evil.example/result' }),
  }), { code: 'RESOLVE_FAILED' });
  await assert.rejects(resolveTweetVideo(id, {
    fetchImpl: async () => ({ ...fakeResponse({ url: resolverUrl }), json: async () => { throw new SyntaxError('bad'); } }),
  }), { code: 'RESOLVE_FAILED' });
  await assert.rejects(resolveTweetVideo(id, { fetchImpl: resolver({ mediaDetails: [] }) }), { code: 'NO_VIDEO' });
  await assert.rejects(resolveTweetVideo(id, {
    fetchImpl: resolver({ mediaDetails: [media('https://evil.example/master.m3u8')] }),
  }), { code: 'UNSUPPORTED_HOST' });
});
