import { TvdError } from './errors.js';

export const MIB = 1024 * 1024;
export const DEFAULT_CAP_MIB = 10;
export const MIN_CAP_MIB = 1;
export const MAX_CAP_MIB = 500;
export const MAX_URL_LENGTH = 4096;
export const MAX_FILENAME_CODE_POINTS = 120;

const TWEET_HOSTS = new Set(['x.com', 'www.x.com', 'twitter.com', 'www.twitter.com']);
const MEDIA_HOSTS = new Set(['video.twimg.com']);
const STATUS_ID = /^\d{5,20}$/;
const CAP_NUMBER = /^(?:\d+\.?\d*|\.\d+)$/;

function parseHttpsUrl(value, label) {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_URL_LENGTH) {
    throw new TvdError('INVALID_INPUT', `${label} must be a valid HTTPS URL.`);
  }
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new TvdError('INVALID_INPUT', `${label} must be a valid HTTPS URL.`);
  }
  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443') || value.includes('#')) {
    throw new TvdError('INVALID_INPUT', `${label} must use HTTPS without credentials, a custom port, or a fragment.`);
  }
  return url;
}

export function validateStatusId(value) {
  const id = String(value ?? '');
  if (!STATUS_ID.test(id)) throw new TvdError('INVALID_INPUT', 'The tweet status id is invalid.');
  return id;
}

/**
 * Supported tweet paths end at /status/<id>, with an optional explicit /video/<n>
 * selector. Queries are accepted because X share links commonly add tracking keys.
 */
export function parseTweetUrl(value) {
  const url = parseHttpsUrl(value, 'Tweet URL');
  if (!TWEET_HOSTS.has(url.hostname.toLowerCase())) {
    throw new TvdError('UNSUPPORTED_HOST', 'Only x.com and twitter.com tweet URLs are supported.');
  }
  const match = url.pathname.match(/\/status\/(\d{5,20})(?:\/video\/(\d+))?\/?$/);
  if (!match) {
    throw new TvdError('INVALID_INPUT', 'Use a tweet URL ending in /status/<id> or /status/<id>/video/<n>.');
  }
  const attachmentIndex = match[2] === undefined ? null : Number(match[2]) - 1;
  if (attachmentIndex !== null && (!Number.isSafeInteger(attachmentIndex) || attachmentIndex < 0 || attachmentIndex > 15)) {
    throw new TvdError('INVALID_INPUT', 'The video attachment number is invalid.');
  }
  return { kind: 'tweet', statusId: match[1], attachmentIndex, normalizedUrl: url.href };
}

export function assertTwitterMediaUrl(value, { master = false } = {}) {
  const url = parseHttpsUrl(String(value), master ? 'HLS master URL' : 'Media URL');
  if (!MEDIA_HOSTS.has(url.hostname.toLowerCase())) {
    throw new TvdError('UNSUPPORTED_HOST', 'Only Twitter video media hosts are supported.');
  }
  if (master && !/\.m3u8$/i.test(url.pathname)) {
    throw new TvdError('INVALID_INPUT', 'The raw media URL must point to an HLS .m3u8 playlist.');
  }
  return url.href;
}

export function parseRawMasterUrl(value) {
  return { kind: 'master', masterUrl: assertTwitterMediaUrl(value, { master: true }) };
}

/** Normalize exactly one supported source before any network or browser API work. */
export function parseDownloadSource({ statusId, tweetUrl, masterUrl, attachmentIndex } = {}) {
  const supplied = [statusId != null, Boolean(tweetUrl), Boolean(masterUrl)].filter(Boolean).length;
  if (supplied !== 1) throw new TvdError('INVALID_INPUT', 'Provide exactly one tweet or raw HLS source.');
  if (masterUrl) return parseRawMasterUrl(masterUrl);
  if (tweetUrl) return parseTweetUrl(tweetUrl);
  const index = attachmentIndex == null ? null : attachmentIndex;
  if (index !== null && (!Number.isSafeInteger(index) || index < 0 || index > 15)) {
    throw new TvdError('INVALID_INPUT', 'The video attachment number is invalid.');
  }
  return { kind: 'tweet', statusId: validateStatusId(statusId), attachmentIndex: index };
}

export function validateCapMiB(value) {
  if (typeof value === 'boolean' || value == null) {
    throw new TvdError('INVALID_CAP', `Size cap must be between ${MIN_CAP_MIB} and ${MAX_CAP_MIB} MiB.`);
  }
  const raw = typeof value === 'number' ? String(value) : String(value).trim();
  if (!CAP_NUMBER.test(raw)) {
    throw new TvdError('INVALID_CAP', `Size cap must be a finite number between ${MIN_CAP_MIB} and ${MAX_CAP_MIB} MiB.`);
  }
  const capMiB = Number(raw);
  if (!Number.isFinite(capMiB) || capMiB < MIN_CAP_MIB || capMiB > MAX_CAP_MIB) {
    throw new TvdError('INVALID_CAP', `Size cap must be between ${MIN_CAP_MIB} and ${MAX_CAP_MIB} MiB.`);
  }
  const capBytes = Math.floor(capMiB * MIB);
  if (!Number.isSafeInteger(capBytes) || capBytes <= 0) {
    throw new TvdError('INVALID_CAP', 'Size cap cannot be represented safely in bytes.');
  }
  return { capMiB, capBytes };
}

export function formatMiB(bytes, fractionDigits = 2) {
  if (!Number.isFinite(bytes) || bytes < 0) return 'unknown';
  return `${(bytes / MIB).toFixed(fractionDigits)} MiB`;
}

function trimCodePoints(value, max) {
  return Array.from(value).slice(0, max).join('');
}

const WINDOWS_RESERVED = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i;

/** Build a local-only filename without retaining links, account handles, or unsafe path text. */
export function safeFilename(title, { height, fallback = 'twitter-video' } = {}) {
  let base = String(title ?? '').normalize('NFKC');
  base = base
    .replace(/https?:\/\/\S+|www\.\S+/giu, ' ')
    .replace(/@[\p{L}\p{N}_]{1,30}/gu, ' ')
    .replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/gu, ' ')
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .replace(/(?:\.mp4)+$/i, '')
    .replace(/[\s._-]+/gu, '-')
    .replace(/^[.\s_-]+|[.\s_-]+$/g, '');
  if (!/[\p{L}\p{N}]/u.test(base) || WINDOWS_RESERVED.test(base)) base = fallback;
  const suffix = Number.isSafeInteger(height) && height > 0 ? `-${height}p` : '';
  base = trimCodePoints(base, Math.max(1, MAX_FILENAME_CODE_POINTS - Array.from(`${suffix}.mp4`).length));
  base = base.replace(/[.\s_-]+$/g, '') || fallback;
  return `${base}${suffix}.mp4`;
}
