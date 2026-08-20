import { TvdError } from './errors.js';

export const HLS_LIMITS = Object.freeze({
  maxLines: 20_000,
  maxVariants: 128,
  maxAudioRenditions: 64,
  maxSegments: 20_000,
  maxDurationSeconds: 12 * 60 * 60,
});

function invalid(message) {
  throw new TvdError('INVALID_MANIFEST', message);
}

function unsupported(message) {
  throw new TvdError('UNSUPPORTED_HLS', message);
}

function playlistLines(text, limits) {
  if (typeof text !== 'string' || !/^\s*#EXTM3U(?:\r?\n|$)/.test(text)) {
    invalid('The document is not an HLS playlist.');
  }
  const lines = text.split(/\r?\n/);
  if (lines.length > limits.maxLines) invalid('The HLS playlist has too many lines.');
  return lines;
}

/** Strict HLS attribute-list parser; quoted values may contain commas. */
export function parseAttrs(input) {
  const attrs = {};
  let index = 0;
  while (index < input.length) {
    while (input[index] === ' ' || input[index] === '\t' || input[index] === ',') index++;
    if (index >= input.length) break;
    const keyMatch = input.slice(index).match(/^([A-Z0-9-]+)=/);
    if (!keyMatch) invalid('An HLS attribute list is malformed.');
    const key = keyMatch[1];
    if (Object.hasOwn(attrs, key)) invalid(`The HLS attribute ${key} is duplicated.`);
    index += keyMatch[0].length;
    let value = '';
    if (input[index] === '"') {
      const end = input.indexOf('"', index + 1);
      if (end < 0) invalid(`The HLS attribute ${key} has an unterminated quoted value.`);
      value = input.slice(index + 1, end);
      index = end + 1;
      if (index < input.length && input[index] !== ',') invalid(`The HLS attribute ${key} is malformed.`);
    } else {
      const end = input.indexOf(',', index);
      value = input.slice(index, end < 0 ? input.length : end).trim();
      index = end < 0 ? input.length : end;
    }
    attrs[key] = value;
  }
  return attrs;
}

function finiteNumber(value, label, { integer = false, positive = true, allowZero = false, max = Number.MAX_SAFE_INTEGER } = {}) {
  if (value === undefined || value === '') return undefined;
  const parsed = Number(value);
  const lowerBoundOkay = positive ? (allowZero ? parsed >= 0 : parsed > 0) : true;
  if (!Number.isFinite(parsed) || parsed > max ||
      (integer && (!Number.isSafeInteger(parsed) || !Number.isInteger(parsed))) || !lowerBoundOkay) {
    invalid(`${label} must be a valid ${integer ? 'integer' : 'number'}.`);
  }
  return parsed;
}

/** Parse length[@offset], rejecting fractional, negative, zero, and unsafe values. */
export function parseByteRange(value) {
  if (typeof value !== 'string' || !/^\d+(?:@\d+)?$/.test(value.trim())) {
    invalid('An HLS byte range is malformed.');
  }
  const [lengthText, offsetText] = value.trim().split('@');
  const length = finiteNumber(lengthText, 'Byte-range length', { integer: true });
  const offset = offsetText === undefined
    ? undefined
    : finiteNumber(offsetText, 'Byte-range offset', { integer: true, allowZero: true });
  return { length, offset };
}

function resolveUri(uri, baseUrl, validateUrl) {
  if (!uri) invalid('An HLS URI is missing.');
  let resolved;
  try {
    resolved = new URL(uri, baseUrl).href;
  } catch {
    invalid('An HLS URI is invalid.');
  }
  return validateUrl ? validateUrl(resolved) : resolved;
}

function parseResolution(value) {
  if (value === undefined) return { resolution: undefined, width: undefined, height: undefined };
  const match = value.match(/^(\d+)x(\d+)$/i);
  if (!match) invalid('A video resolution is malformed.');
  const width = finiteNumber(match[1], 'Video width', { integer: true, max: 32_768 });
  const height = finiteNumber(match[2], 'Video height', { integer: true, max: 32_768 });
  return { resolution: `${width}x${height}`, width, height };
}

/** Parse an HLS master while preserving each video/audio-group pairing. */
export function parseMaster(text, baseUrl, { validateUrl, limits = HLS_LIMITS } = {}) {
  const lines = playlistLines(text, limits);
  const videoVariants = [];
  const audioGroups = {};
  let pending = null;
  let audioCount = 0;

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('#EXT-X-SESSION-KEY:')) unsupported('Encrypted HLS masters are not supported.');
    if (line.startsWith('#EXT-X-MEDIA:')) {
      const attrs = parseAttrs(line.slice('#EXT-X-MEDIA:'.length));
      if (attrs.TYPE !== 'AUDIO' || !attrs.URI) continue;
      if (!attrs['GROUP-ID']) invalid('An audio rendition is missing GROUP-ID.');
      if (++audioCount > limits.maxAudioRenditions) invalid('The HLS master has too many audio renditions.');
      const channelsText = attrs.CHANNELS?.split('/')[0];
      const channels = channelsText === undefined
        ? undefined
        : finiteNumber(channelsText, 'Audio channel count', { integer: true, max: 64 });
      const groupId = attrs['GROUP-ID'];
      (audioGroups[groupId] ||= []).push({
        groupId,
        name: attrs.NAME || '',
        channels,
        def: attrs.DEFAULT === 'YES',
        autoselect: attrs.AUTOSELECT === 'YES',
        language: attrs.LANGUAGE || '',
        uri: resolveUri(attrs.URI, baseUrl, validateUrl),
      });
      continue;
    }
    if (line.startsWith('#EXT-X-STREAM-INF:')) {
      if (pending) invalid('A video variant is missing its URI.');
      const attrs = parseAttrs(line.slice('#EXT-X-STREAM-INF:'.length));
      const dimensions = parseResolution(attrs.RESOLUTION);
      pending = {
        bandwidth: finiteNumber(attrs.BANDWIDTH, 'Variant bandwidth', { integer: true, max: 100_000_000_000 }),
        avgBandwidth: finiteNumber(attrs['AVERAGE-BANDWIDTH'], 'Average bandwidth', { integer: true, max: 100_000_000_000 }),
        ...dimensions,
        codecs: attrs.CODECS || '',
        frameRate: finiteNumber(attrs['FRAME-RATE'], 'Frame rate', { max: 1_000 }),
        audioGroup: attrs.AUDIO,
      };
      if (!pending.bandwidth && !pending.avgBandwidth) invalid('A video variant is missing bandwidth.');
      continue;
    }
    if (line.startsWith('#')) continue;
    if (pending) {
      pending.uri = resolveUri(line, baseUrl, validateUrl);
      videoVariants.push(pending);
      if (videoVariants.length > limits.maxVariants) invalid('The HLS master has too many variants.');
      pending = null;
    }
  }
  if (pending) invalid('A video variant is missing its URI.');
  if (videoVariants.length === 0) invalid('The HLS master has no video variants.');
  return { videoVariants, audioGroups };
}

/** Parse a finite VOD fMP4/CMAF media playlist. */
export function parseMedia(text, baseUrl, { validateUrl, limits = HLS_LIMITS } = {}) {
  const lines = playlistLines(text, limits);
  let map = null;
  const segments = [];
  let targetDuration;
  let pendingDuration;
  let pendingRange;
  let previousSegmentRange = null;
  let sawRangeSegment = false;
  let sawWholeSegment = false;
  let sawEndList = false;
  let playlistType = '';

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('#EXT-X-KEY:')) {
      const attrs = parseAttrs(line.slice('#EXT-X-KEY:'.length));
      if ((attrs.METHOD || '').toUpperCase() !== 'NONE') unsupported('Encrypted or DRM-protected HLS is not supported.');
      continue;
    }
    if (line === '#EXT-X-DISCONTINUITY') unsupported('Discontinuous HLS media is not supported.');
    if (line.startsWith('#EXT-X-PLAYLIST-TYPE:')) {
      playlistType = line.slice('#EXT-X-PLAYLIST-TYPE:'.length).trim().toUpperCase();
      if (playlistType === 'EVENT') unsupported('Live or event HLS playlists are not supported.');
      if (playlistType && playlistType !== 'VOD') invalid('The HLS playlist type is invalid.');
      continue;
    }
    if (line === '#EXT-X-ENDLIST') { sawEndList = true; continue; }
    if (line.startsWith('#EXT-X-MAP:')) {
      if (map) unsupported('Media playlists with changing initialization maps are not supported.');
      const attrs = parseAttrs(line.slice('#EXT-X-MAP:'.length));
      const byterange = attrs.BYTERANGE ? parseByteRange(attrs.BYTERANGE) : undefined;
      if (byterange && byterange.offset === undefined) invalid('The initialization byte range needs an explicit offset.');
      map = { uri: resolveUri(attrs.URI, baseUrl, validateUrl), byterange };
      continue;
    }
    if (line.startsWith('#EXT-X-TARGETDURATION:')) {
      targetDuration = finiteNumber(line.slice('#EXT-X-TARGETDURATION:'.length), 'Target duration', {
        integer: true,
        max: limits.maxDurationSeconds,
      });
      continue;
    }
    if (line.startsWith('#EXTINF:')) {
      if (pendingDuration !== undefined) invalid('A media segment duration is missing its URI.');
      pendingDuration = finiteNumber(line.slice('#EXTINF:'.length).split(',')[0], 'Segment duration', {
        max: limits.maxDurationSeconds,
      });
      continue;
    }
    if (line.startsWith('#EXT-X-BYTERANGE:')) {
      if (pendingRange) invalid('A media segment has more than one byte range.');
      pendingRange = parseByteRange(line.slice('#EXT-X-BYTERANGE:'.length));
      continue;
    }
    if (line.startsWith('#')) continue;

    if (pendingDuration === undefined) invalid('A media URI is missing EXTINF duration.');
    const uri = resolveUri(line, baseUrl, validateUrl);
    let byterange = pendingRange;
    if (byterange && byterange.offset === undefined) {
      if (!previousSegmentRange || previousSegmentRange.uri !== uri) {
        invalid('An implicit byte range has no immediately preceding range for the same resource.');
      }
      byterange = { length: byterange.length, offset: previousSegmentRange.end };
    }
    if (byterange) {
      sawRangeSegment = true;
      previousSegmentRange = { uri, end: byterange.offset + byterange.length };
    } else {
      sawWholeSegment = true;
      previousSegmentRange = null;
    }
    segments.push({ uri, duration: pendingDuration, byterange });
    if (segments.length > limits.maxSegments) invalid('The HLS media playlist has too many segments.');
    pendingDuration = undefined;
    pendingRange = undefined;
  }

  if (pendingDuration !== undefined || pendingRange) invalid('The HLS media playlist ends with an incomplete segment.');
  if (!sawEndList) unsupported('Live HLS playlists without ENDLIST are not supported.');
  if (!map) unsupported('Only fMP4/CMAF playlists with EXT-X-MAP are supported.');
  if (segments.length === 0) invalid('The HLS media playlist has no segments.');
  if (sawRangeSegment && sawWholeSegment) unsupported('Mixed ranged and whole-file media segments are not supported.');
  const totalDuration = segments.reduce((sum, segment) => sum + segment.duration, 0);
  if (!Number.isFinite(totalDuration) || totalDuration <= 0 || totalDuration > limits.maxDurationSeconds) {
    invalid('The HLS media duration is outside the supported range.');
  }
  return {
    map,
    segments,
    targetDuration: targetDuration || 0,
    totalDuration,
    hasByteRanges: sawRangeSegment || Boolean(map.byterange),
    segmentMode: sawRangeSegment ? 'range' : 'whole',
    playlistType: playlistType || 'VOD',
  };
}

/** Spike-only convenience: retain complete leading segments up to maxSeconds. */
export function trimMedia(media, maxSeconds) {
  if (!maxSeconds || maxSeconds <= 0) return media;
  if (!Number.isFinite(maxSeconds)) invalid('The trim duration is invalid.');
  const segments = [];
  let elapsed = 0;
  for (const segment of media.segments) {
    if (elapsed >= maxSeconds) break;
    segments.push(segment);
    elapsed += segment.duration;
  }
  const kept = segments.length ? segments : media.segments.slice(0, 1);
  return { ...media, segments: kept, totalDuration: kept.reduce((sum, segment) => sum + segment.duration, 0) };
}
