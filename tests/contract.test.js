import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MIB,
  parseDownloadSource,
  parseRawMasterUrl,
  parseTweetUrl,
  safeFilename,
  validateCapMiB,
} from '../extension/lib/contract.js';
import { popupRequest } from '../extension/popup.js';

test('cap contract uses inclusive binary MiB boundaries', () => {
  assert.deepEqual(validateCapMiB('10'), { capMiB: 10, capBytes: 10 * MIB });
  assert.equal(validateCapMiB('1.25').capBytes, 1.25 * MIB);
  assert.equal(validateCapMiB('1.0000001').capBytes, MIB);
  assert.equal(validateCapMiB(500).capBytes, 500 * MIB);
  for (const invalid of [undefined, null, '', ' ', 0, -1, 501, NaN, Infinity, 'Infinity', 'ten', true]) {
    assert.throws(() => validateCapMiB(invalid), { code: 'INVALID_CAP' });
  }
});

test('tweet URLs and explicit attachment selectors are strict', () => {
  assert.deepEqual(parseTweetUrl('https://x.com/example/status/1234567890?s=20'), {
    kind: 'tweet', statusId: '1234567890', attachmentIndex: null,
    normalizedUrl: 'https://x.com/example/status/1234567890?s=20',
  });
  assert.equal(parseTweetUrl('https://twitter.com/example/status/1234567890/video/2').attachmentIndex, 1);
  for (const value of [
    'http://x.com/a/status/123456',
    'https://evil.example/a/status/123456',
    'https://user@x.com/a/status/123456',
    'https://x.com/a/status/123456#fragment',
    'https://x.com/a/status/123456#',
    'https://x.com/a/status/not-a-number',
    'https://x.com/a/status/123456/photo/1',
  ]) assert.throws(() => parseTweetUrl(value));
});

test('raw HLS accepts only HTTPS video.twimg.com playlist paths', () => {
  assert.equal(
    parseRawMasterUrl('https://video.twimg.com/ext_tw_video/id/pu/pl/master.m3u8?tag=12').masterUrl,
    'https://video.twimg.com/ext_tw_video/id/pu/pl/master.m3u8?tag=12',
  );
  for (const value of [
    'https://pbs.twimg.com/path/master.m3u8',
    'https://video.twimg.com/path/not-a-playlist.mp4',
    'https://video.twimg.com/path/master.m3u8#x',
    'file:///tmp/master.m3u8',
    'data:application/x-mpegURL;base64,AA==',
  ]) assert.throws(() => parseRawMasterUrl(value));
});

test('exactly one source is normalized before network work', () => {
  assert.deepEqual(parseDownloadSource({ statusId: '123456' }), {
    kind: 'tweet', statusId: '123456', attachmentIndex: null,
  });
  assert.throws(() => parseDownloadSource({}), { code: 'INVALID_INPUT' });
  assert.throws(() => parseDownloadSource({ statusId: '123456', attachmentIndex: '' }), { code: 'INVALID_INPUT' });
  assert.throws(() => parseDownloadSource({ statusId: '123456', tweetUrl: 'https://x.com/a/status/123456' }), { code: 'INVALID_INPUT' });
});

test('filename contract removes URLs, account handles, reserved names, and repeated suffixes', () => {
  assert.equal(safeFilename('A title https://example.test/q @account', { height: 720 }), 'A-title-720p.mp4');
  assert.equal(safeFilename('CON'), 'twitter-video.mp4');
  assert.equal(safeFilename(''), 'twitter-video.mp4');
  assert.equal(safeFilename('Olá 世界'), 'Olá-世界.mp4');
  assert.equal(safeFilename('clip.mp4', { height: 90 }), 'clip-90p.mp4');
  assert.equal(safeFilename('clip.mp4.mp4'), 'clip.mp4');
  assert.equal(safeFilename('😀😀'), 'twitter-video.mp4');
  assert.ok(Array.from(safeFilename('x'.repeat(300), { height: 1080 })).length <= 120);
  assert.equal(safeFilename('../../private\\name:*?'), 'private-name.mp4');
});

test('popup classification cannot be fooled by an arbitrary .m3u8 substring', () => {
  assert.deepEqual(popupRequest('https://x.com/a/status/123456', 10), {
    type: 'tvd-download', statusId: '123456', attachmentIndex: null, capMiB: 10,
  });
  assert.equal(popupRequest('https://video.twimg.com/path/master.m3u8?x=1', '4.5').masterUrl,
    'https://video.twimg.com/path/master.m3u8?x=1');
  assert.throws(() => popupRequest('https://evil.example/file.m3u8', 10));
});
