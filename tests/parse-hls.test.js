import test from 'node:test';
import assert from 'node:assert/strict';
import { parseAttrs, parseByteRange, parseMaster, parseMedia } from '../extension/lib/parse-hls.js';
import { fixtureText } from './support/fixtures.js';

const base = 'https://video.twimg.com/fixtures/master.m3u8';
const validate = (value) => {
  const url = new URL(value);
  assert.equal(url.protocol, 'https:');
  assert.equal(url.hostname, 'video.twimg.com');
  return url.href;
};

test('attribute parser preserves quoted codec commas', () => {
  assert.deepEqual(parseAttrs('BANDWIDTH=123,CODECS="avc1.64000b,mp4a.40.2",AUDIO="aac"'), {
    BANDWIDTH: '123', CODECS: 'avc1.64000b,mp4a.40.2', AUDIO: 'aac',
  });
  assert.throws(() => parseAttrs('A=1,A=2'), { code: 'INVALID_MANIFEST' });
  assert.throws(() => parseAttrs('CODECS="unterminated'), { code: 'INVALID_MANIFEST' });
});

test('byte ranges reject zero, fractions, negatives, and unsafe offsets', () => {
  assert.deepEqual(parseByteRange('100@0'), { length: 100, offset: 0 });
  assert.deepEqual(parseByteRange('25'), { length: 25, offset: undefined });
  for (const value of ['0@0', '-1@0', '1.5@0', '1@-1', '9007199254740992@0']) {
    assert.throws(() => parseByteRange(value), { code: 'INVALID_MANIFEST' });
  }
});

test('master parsing resolves relative/absolute URIs and preserves audio-pair duplicates', async () => {
  const parsed = parseMaster(await fixtureText('hls/master-discrete.m3u8'), base, { validateUrl: validate });
  assert.equal(parsed.videoVariants.length, 3);
  assert.equal(parsed.videoVariants[0].codecs, 'avc1.64000b,mp4a.40.2');
  assert.equal(parsed.videoVariants[0].uri, 'https://video.twimg.com/fixtures/high/media.m3u8');
  assert.equal(parsed.videoVariants[1].uri, parsed.videoVariants[0].uri);
  assert.equal(parsed.audioGroups['aac-main'][0].channels, 2);
  assert.equal(parsed.audioGroups['aac-small'][0].uri, 'https://video.twimg.com/fixtures/audio-small/media.m3u8');
});

test('media parsing carries implicit range offsets per resource', async () => {
  const media = parseMedia(await fixtureText('hls/media-implicit-ranges.m3u8'), base, { validateUrl: validate });
  assert.deepEqual(media.map.byterange, { length: 100, offset: 0 });
  assert.deepEqual(media.segments.map((segment) => segment.byterange), [
    { length: 200, offset: 100 },
    { length: 300, offset: 300 },
  ]);
  assert.equal(media.totalDuration, 2);
  assert.equal(media.segmentMode, 'range');
});

test('discrete media preserves repeated entries because each entry is fetched', async () => {
  const media = parseMedia(await fixtureText('hls/media-repeated-discrete.m3u8'), base, { validateUrl: validate });
  assert.equal(media.segments.length, 2);
  assert.equal(media.segments[0].uri, media.segments[1].uri);
  assert.equal(media.segmentMode, 'whole');
});

test('unsupported and malformed media fail with stable boundaries', async () => {
  const cases = [
    ['hls/media-mixed-ranges.m3u8', 'UNSUPPORTED_HLS'],
    ['hls/media-encrypted.m3u8', 'UNSUPPORTED_HLS'],
    ['hls/media-live.m3u8', 'UNSUPPORTED_HLS'],
    ['hls/media-missing-init.m3u8', 'UNSUPPORTED_HLS'],
    ['hls/media-empty.m3u8', 'INVALID_MANIFEST'],
  ];
  for (const [path, code] of cases) {
    const text = await fixtureText(path);
    assert.throws(() => parseMedia(text, base, { validateUrl: validate }), { code });
  }
  assert.throws(() => parseMedia('#EXTM3U\n#EXT-X-MAP:URI="i.mp4"\n#EXTINF:0,\ns.m4s\n#EXT-X-ENDLIST', base), {
    code: 'INVALID_MANIFEST',
  });
  assert.throws(() => parseMedia('#EXTM3U\n#EXT-X-MAP:URI="i.mp4"\n#EXTINF:1,\n#EXT-X-BYTERANGE:10\na.mp4\n#EXT-X-ENDLIST', base), {
    code: 'INVALID_MANIFEST',
  });
  assert.throws(() => parseMedia('#EXTM3U\n#EXT-X-MAP:URI="a.mp4",BYTERANGE="10@0"\n#EXTINF:1,\n#EXT-X-BYTERANGE:10\na.mp4\n#EXT-X-ENDLIST', base), {
    code: 'INVALID_MANIFEST',
  });
  assert.throws(() => parseMedia('#EXTM3U\n#EXT-X-MAP:URI="i.mp4"\n#EXTINF:1,\n#EXT-X-BYTERANGE:10@0\na.mp4\n#EXTINF:1,\n#EXT-X-BYTERANGE:10@0\nb.mp4\n#EXTINF:1,\n#EXT-X-BYTERANGE:10\na.mp4\n#EXT-X-ENDLIST', base), {
    code: 'INVALID_MANIFEST',
  });
});

test('manifest count limits are enforced before unbounded planning', () => {
  const master = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1,RESOLUTION=2x2,CODECS="avc1.1"\na.m3u8\n';
  assert.throws(() => parseMaster(master, base, { limits: { maxLines: 2, maxVariants: 1, maxAudioRenditions: 1 } }), {
    code: 'INVALID_MANIFEST',
  });
  assert.throws(() => parseMaster(
    '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1,RESOLUTION=99999x2,CODECS="avc1.1"\na.m3u8\n',
    base,
  ), { code: 'INVALID_MANIFEST' });
});
