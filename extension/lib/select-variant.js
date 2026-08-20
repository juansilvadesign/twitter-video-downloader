import { MIB } from './contract.js';
import { TvdError } from './errors.js';
import { fetchManifestText, parseContentLength, timeoutSignal } from './http.js';
import { parseMedia, trimMedia } from './parse-hls.js';

export const MB = MIB; // Backward-compatible spike export; the product label is MiB.
export const SIZE_POLICY = Object.freeze({
  estimateMarginRatio: 0.15,
  muxOverheadRatio: 0.08,
  muxOverheadFixedBytes: 64 * 1024,
  maxPartBytes: 512 * MIB,
  maxPlannedParts: 25_000,
});

function mediaParts(media) {
  return [media.map, ...media.segments].filter(Boolean).map((part, index) => ({
    uri: part.uri,
    byterange: part.byterange,
    kind: index === 0 ? 'init' : 'segment',
  }));
}

/** Exact rendition bytes, or bytes:null plus explicit missing evidence. */
export async function renditionSize(media, {
  concurrency = 8,
  fetchImpl = globalThis.fetch,
  validateUrl,
  signalFactory = timeoutSignal,
  timeoutMs = 15_000,
  maxPartBytes = SIZE_POLICY.maxPartBytes,
} = {}) {
  if (!Number.isSafeInteger(concurrency) || concurrency < 1 || concurrency > 32) {
    throw new TvdError('INVALID_INPUT', 'Sizing concurrency is outside the supported range.');
  }
  const parts = mediaParts(media);
  const headCache = new Map();

  async function headSize(uri) {
    if (headCache.has(uri)) return headCache.get(uri);
    const promise = (async () => {
      const requested = validateUrl ? validateUrl(uri) : uri;
      let response;
      try {
        response = await fetchImpl(requested, { method: 'HEAD', signal: signalFactory(timeoutMs) });
      } catch (error) {
        return { length: null, reason: error?.name === 'TimeoutError' || error?.name === 'AbortError' ? 'timeout' : 'network' };
      }
      if (validateUrl) validateUrl(response.url || requested);
      if (response.status !== 200) return { length: null, reason: `http-${response.status}` };
      const length = parseContentLength(response.headers?.get?.('content-length'));
      if (length === null || length === 0) return { length: null, reason: 'invalid-content-length' };
      if (length > maxPartBytes) return { length: null, reason: 'part-too-large' };
      return { length, reason: null };
    })();
    headCache.set(uri, promise);
    return promise;
  }

  const measured = new Array(parts.length);
  for (let index = 0; index < parts.length; index += concurrency) {
    const batch = parts.slice(index, index + concurrency);
    await Promise.all(batch.map(async (part, offset) => {
      if (part.byterange) {
        const { length, offset: start } = part.byterange;
        if (!Number.isSafeInteger(length) || length <= 0 || !Number.isSafeInteger(start) || start < 0) {
          measured[index + offset] = { length: null, reason: 'invalid-byte-range', kind: part.kind };
        } else {
          measured[index + offset] = { length, reason: null, kind: part.kind, method: 'byterange' };
        }
      } else {
        measured[index + offset] = { ...(await headSize(part.uri)), kind: part.kind, method: 'head' };
      }
    }));
  }

  const missing = measured.filter((item) => item.length === null).map(({ kind, reason }) => ({ kind, reason }));
  const knownBytes = measured.reduce((sum, item) => sum + (item.length ?? 0), 0);
  const methods = new Set(measured.filter((item) => item.length !== null).map((item) => item.method));
  return {
    bytes: missing.length ? null : knownBytes,
    knownBytes,
    exact: missing.length === 0,
    method: missing.length ? 'unknown' : methods.size === 1 ? [...methods][0] : 'mixed-exact',
    missing,
    partCount: parts.length,
  };
}

/** Conservative bitrate-duration estimate used only when exact evidence is incomplete. */
export function estimateSize(bitsPerSecond, durationSeconds, marginRatio = SIZE_POLICY.estimateMarginRatio) {
  if (!Number.isFinite(bitsPerSecond) || bitsPerSecond <= 0 || !Number.isFinite(durationSeconds) || durationSeconds <= 0) {
    return undefined;
  }
  if (!Number.isFinite(marginRatio) || marginRatio < 0) throw new TvdError('INVALID_CAP', 'The size estimate margin is invalid.');
  return Math.ceil((bitsPerSecond / 8) * durationSeconds * (1 + marginRatio));
}

export function projectedFinalSize(sourceBytes, policy = SIZE_POLICY) {
  if (!Number.isSafeInteger(sourceBytes) || sourceBytes <= 0) return undefined;
  return Math.ceil(sourceBytes * (1 + policy.muxOverheadRatio) + policy.muxOverheadFixedBytes);
}

function codecsOf(value) {
  return String(value || '').split(',').map((codec) => codec.trim().toLowerCase()).filter(Boolean);
}

function preferredAudio(group = []) {
  return group.map((rendition, index) => ({ rendition, index })).sort((left, right) =>
    Number(right.rendition.def) - Number(left.rendition.def) ||
    Number(right.rendition.autoselect) - Number(left.rendition.autoselect) ||
    (right.rendition.channels || 0) - (left.rendition.channels || 0) ||
    left.index - right.index,
  )[0]?.rendition || null;
}

function compareText(left, right) {
  const a = String(left || '');
  const b = String(right || '');
  return a < b ? -1 : a > b ? 1 : 0;
}

function candidateCompare(left, right) {
  const leftArea = (left.variant.width || 0) * (left.variant.height || 0);
  const rightArea = (right.variant.width || 0) * (right.variant.height || 0);
  return rightArea - leftArea ||
    (right.variant.height || 0) - (left.variant.height || 0) ||
    (right.variant.width || 0) - (left.variant.width || 0) ||
    (right.variant.frameRate || 0) - (left.variant.frameRate || 0) ||
    (right.bitrate || 0) - (left.bitrate || 0) ||
    (right.audio?.channels || 0) - (left.audio?.channels || 0) ||
    compareText(left.variant.uri, right.variant.uri) ||
    compareText(left.audio?.uri, right.audio?.uri);
}

/** Build deterministic H.264 + optional separate-AAC candidates without losing audio pairing. */
export function buildCandidates(videoVariants, audioGroups = {}) {
  const candidates = [];
  for (const variant of videoVariants) {
    const codecs = codecsOf(variant.codecs);
    const hasH264 = codecs.some((codec) => codec.startsWith('avc1') || codec.startsWith('avc3'));
    const hasAac = codecs.some((codec) => codec.startsWith('mp4a'));
    if (!hasH264 || !variant.width || !variant.height) continue;
    let audio = null;
    if (variant.audioGroup) {
      if (!hasAac) continue;
      audio = preferredAudio(audioGroups[variant.audioGroup]);
      if (!audio) continue;
    } else if (hasAac) {
      // A muxed A/V variant would be truncated by the single-track remux path.
      continue;
    }
    candidates.push({
      variant,
      audio,
      bitrate: variant.avgBandwidth || variant.bandwidth,
      resolution: variant.resolution,
      height: variant.height,
    });
  }
  const sorted = candidates.sort(candidateCompare);
  const unique = new Map();
  for (const candidate of sorted) {
    const key = `${candidate.variant.uri}\n${candidate.audio?.uri || ''}`;
    if (!unique.has(key)) unique.set(key, candidate);
  }
  return [...unique.values()];
}

/**
 * Measure every supported video/audio pair. A row fits only after conservative mux
 * allowance; incomplete HEAD evidence becomes a labeled whole-candidate estimate.
 */
export async function selectVariant({
  videoVariants,
  audioGroups = {},
  capBytes,
  maxSeconds = 0,
  fetchImpl = globalThis.fetch,
  getText,
  validateUrl,
  signalFactory = timeoutSignal,
  sizePolicy = SIZE_POLICY,
  log = () => {},
} = {}) {
  if (!Number.isSafeInteger(capBytes) || capBytes <= 0) throw new TvdError('INVALID_CAP', 'The byte cap is invalid.');
  const candidates = buildCandidates(videoVariants, audioGroups);
  if (candidates.length === 0) {
    throw new TvdError('UNSUPPORTED_HLS', 'The master has no supported H.264 variant with compatible optional AAC audio.');
  }
  const loadText = getText || ((url) => fetchManifestText(url, { fetchImpl, validateUrl, signalFactory }));
  const mediaCache = new Map();
  const sizeCache = new Map();
  let plannedParts = 0;

  async function loadMedia(uri) {
    if (!mediaCache.has(uri)) {
      mediaCache.set(uri, (async () => {
        const media = trimMedia(parseMedia(await loadText(uri), uri, { validateUrl }), maxSeconds);
        plannedParts += 1 + media.segments.length;
        if (plannedParts > (sizePolicy.maxPlannedParts ?? SIZE_POLICY.maxPlannedParts)) {
          throw new TvdError('MANIFEST_TOO_LARGE', 'The combined rendition plan has too many media parts.');
        }
        return media;
      })());
    }
    return mediaCache.get(uri);
  }

  async function measure(uri, media) {
    if (!sizeCache.has(uri)) {
      sizeCache.set(uri, renditionSize(media, { fetchImpl, validateUrl, signalFactory, maxPartBytes: sizePolicy.maxPartBytes }));
    }
    return sizeCache.get(uri);
  }

  const rows = [];
  for (const candidate of candidates) {
    const videoMedia = await loadMedia(candidate.variant.uri);
    const audioMedia = candidate.audio ? await loadMedia(candidate.audio.uri) : null;
    const videoSize = await measure(candidate.variant.uri, videoMedia);
    const audioSize = audioMedia ? await measure(candidate.audio.uri, audioMedia) : null;
    const exact = videoSize.exact && (!audioSize || audioSize.exact);
    const exactBytes = exact ? videoSize.bytes + (audioSize?.bytes || 0) : null;
    const duration = Math.max(videoMedia.totalDuration, audioMedia?.totalDuration || 0);
    const estimatedBytes = exact ? null : estimateSize(candidate.bitrate, duration, sizePolicy.estimateMarginRatio);
    const sourceBytes = exactBytes ?? estimatedBytes ?? null;
    const projectedBytes = sourceBytes === null ? null : projectedFinalSize(sourceBytes, sizePolicy);
    const row = {
      ...candidate,
      videoMedia,
      audioMedia,
      videoSize,
      audioSize,
      duration,
      sourceBytes,
      projectedBytes,
      sizeMethod: exact ? 'exact' : estimatedBytes ? 'conservative-estimate' : 'unknown',
      estimateMarginRatio: exact ? 0 : sizePolicy.estimateMarginRatio,
      muxReserveRatio: sizePolicy.muxOverheadRatio,
      muxReserveFixedBytes: sizePolicy.muxOverheadFixedBytes,
      fits: projectedBytes !== null && projectedBytes <= capBytes,
    };
    rows.push(row);
    log(row);
  }
  const eligible = rows.filter((row) => row.fits);
  return { chosen: eligible[0] || null, eligible, rows };
}
