import { assertTwitterMediaUrl, parseTweetUrl, validateStatusId } from './contract.js';
import { TvdError } from './errors.js';
import { timeoutSignal } from './http.js';

function tweetToken(id) {
  return ((Number(id) / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, '');
}

export function extractStatusId(value) {
  if (typeof value === 'string' && /^\d{5,20}$/.test(value)) return value;
  try {
    return parseTweetUrl(String(value)).statusId;
  } catch {
    return null;
  }
}

function syndicationUrl(statusId) {
  return `https://cdn.syndication.twimg.com/tweet-result?id=${statusId}&lang=en&token=${tweetToken(statusId)}`;
}

function validateSyndicationResponseUrl(value) {
  let parsed;
  try { parsed = new URL(value); } catch { throw new TvdError('RESOLVE_FAILED', 'The tweet resolver redirected unexpectedly.'); }
  if (parsed.protocol !== 'https:' || parsed.hostname !== 'cdn.syndication.twimg.com') {
    throw new TvdError('RESOLVE_FAILED', 'The tweet resolver redirected outside its supported host.');
  }
}

/** Resolve exactly one explicitly identified tweet attachment to one Twitter HLS master. */
export async function resolveTweetVideo(statusId, {
  attachmentIndex = null,
  fetchImpl = globalThis.fetch,
  signalFactory = timeoutSignal,
  validateMasterUrl = (url) => assertTwitterMediaUrl(url, { master: true }),
} = {}) {
  const id = validateStatusId(statusId);
  let response;
  try {
    response = await fetchImpl(syndicationUrl(id), {
      headers: { accept: 'application/json' },
      signal: signalFactory(20_000),
    });
  } catch (error) {
    const timedOut = error?.name === 'TimeoutError' || error?.name === 'AbortError';
    throw new TvdError(timedOut ? 'FETCH_TIMEOUT' : 'RESOLVE_FAILED', timedOut
      ? 'The tweet resolver timed out.'
      : 'The tweet could not be resolved.', { cause: error, retryable: timedOut });
  }
  if (response.status !== 200) {
    throw new TvdError('RESOLVE_FAILED', `The tweet resolver returned HTTP ${response.status}. The post may be private, gated, or deleted.`);
  }
  validateSyndicationResponseUrl(response.url || syndicationUrl(id));
  let data;
  try { data = await response.json(); } catch (error) {
    throw new TvdError('RESOLVE_FAILED', 'The tweet resolver returned invalid data.', { cause: error });
  }

  let media = Array.isArray(data.mediaDetails) ? data.mediaDetails.filter((item) => item?.video_info) : [];
  let legacyFallback = false;
  if (media.length === 0 && data.video?.variants) {
    media = [{ video_info: { variants: data.video.variants } }];
    legacyFallback = true;
  }
  if (media.length === 0) throw new TvdError('NO_VIDEO', 'This tweet has no downloadable video.');
  if (attachmentIndex === null && media.length > 1) {
    throw new TvdError('AMBIGUOUS_MEDIA', 'This tweet has multiple video attachments. Paste a /video/<n> URL to choose one.');
  }
  let selected;
  let selectedIndex;
  if (attachmentIndex === null) {
    selected = media[0];
    selectedIndex = 0;
  } else if (legacyFallback && attachmentIndex === 0) {
    selected = media[0];
    selectedIndex = 0;
  } else {
    const matches = media.map((item, index) => {
      try {
        const parsed = parseTweetUrl(item.expanded_url);
        return parsed.statusId === id && parsed.attachmentIndex === attachmentIndex ? { item, index } : null;
      } catch {
        return null;
      }
    }).filter(Boolean);
    if (matches.length !== 1) {
      throw new TvdError(matches.length > 1 ? 'AMBIGUOUS_MEDIA' : 'NO_VIDEO', matches.length > 1
        ? 'The selected attachment is ambiguous in the tweet metadata.'
        : 'The selected video attachment does not exist or cannot be identified safely.');
    }
    selected = matches[0].item;
    selectedIndex = matches[0].index;
  }
  const variants = Array.isArray(selected.video_info?.variants) ? selected.video_info.variants : [];
  const hlsUrls = [...new Set(variants
    .filter((variant) => /mpegurl/i.test(variant.content_type || '') || /\.m3u8(?:\?|$)/i.test(variant.url || ''))
    .map((variant) => variant.url)
    .filter(Boolean))];
  if (hlsUrls.length === 0) throw new TvdError('UNSUPPORTED_HLS', 'The selected video has no HLS master playlist.');
  if (hlsUrls.length > 1) throw new TvdError('AMBIGUOUS_MEDIA', 'The selected attachment exposes more than one HLS master.');
  const masterUrl = validateMasterUrl(hlsUrls[0]);
  return {
    masterUrl,
    title: String(data.text || ''),
    attachmentCount: media.length,
    attachmentIndex: attachmentIndex ?? selectedIndex,
  };
}
