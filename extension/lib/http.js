import { TvdError } from './errors.js';

export const DEFAULT_MANIFEST_LIMIT_BYTES = 2 * 1024 * 1024;

export function timeoutSignal(timeoutMs) {
  if (globalThis.AbortSignal?.timeout) return globalThis.AbortSignal.timeout(timeoutMs);
  const controller = new AbortController();
  setTimeout(() => controller.abort(new Error('timeout')), timeoutMs);
  return controller.signal;
}

export function parseContentLength(value) {
  if (typeof value !== 'string' || !/^\d+$/.test(value.trim())) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

function bodyByteLength(text) {
  return new TextEncoder().encode(text).byteLength;
}

async function boundedResponseText(response, maxBytes) {
  const reader = response.body?.getReader?.();
  if (!reader) {
    const text = await response.text();
    if (bodyByteLength(text) > maxBytes) {
      throw new TvdError('MANIFEST_TOO_LARGE', 'The HLS playlist exceeds the supported size limit.');
    }
    return text;
  }

  const decoder = new TextDecoder('utf-8', { fatal: true });
  let received = 0;
  let text = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = value instanceof Uint8Array ? value : new Uint8Array(value);
      received += chunk.byteLength;
      if (!Number.isSafeInteger(received) || received > maxBytes) {
        try { await reader.cancel(); } catch { /* size failure remains authoritative */ }
        throw new TvdError('MANIFEST_TOO_LARGE', 'The HLS playlist exceeds the supported size limit.');
      }
      text += decoder.decode(chunk, { stream: true });
    }
    text += decoder.decode();
    return text;
  } catch (error) {
    if (error instanceof TvdError) throw error;
    throw new TvdError('INVALID_MANIFEST', 'The HLS playlist is not valid UTF-8 text.', { cause: error });
  } finally {
    reader.releaseLock?.();
  }
}

/** Fetch a bounded HLS document while validating both the requested and redirected URL. */
export async function fetchManifestText(url, {
  fetchImpl = globalThis.fetch,
  validateUrl,
  timeoutMs = 20_000,
  maxBytes = DEFAULT_MANIFEST_LIMIT_BYTES,
  signalFactory = timeoutSignal,
} = {}) {
  const requested = validateUrl ? validateUrl(url) : String(url);
  let response;
  try {
    response = await fetchImpl(requested, { signal: signalFactory(timeoutMs) });
  } catch (error) {
    const timedOut = error?.name === 'TimeoutError' || error?.name === 'AbortError';
    throw new TvdError(timedOut ? 'FETCH_TIMEOUT' : 'FETCH_FAILED', timedOut
      ? 'The HLS playlist request timed out.'
      : 'The HLS playlist could not be fetched.', { cause: error, retryable: timedOut });
  }
  if (response?.status !== 200) {
    throw new TvdError('FETCH_FAILED', `The HLS playlist request failed with HTTP ${response?.status ?? 'unknown'}.`, {
      retryable: [408, 425, 429, 500, 502, 503, 504].includes(response?.status),
    });
  }
  if (validateUrl) validateUrl(response.url || requested);
  const declared = parseContentLength(response.headers?.get?.('content-length'));
  if (declared !== null && declared > maxBytes) {
    throw new TvdError('MANIFEST_TOO_LARGE', 'The HLS playlist exceeds the supported size limit.');
  }
  const contentType = String(response.headers?.get?.('content-type') || '').toLowerCase();
  if (/text\/html|application\/(?:json|xml)/.test(contentType)) {
    throw new TvdError('INVALID_MANIFEST', 'The media server returned a non-HLS document.');
  }
  const text = await boundedResponseText(response, maxBytes);
  if (!/^\s*#EXTM3U(?:\r?\n|$)/.test(text)) {
    throw new TvdError('INVALID_MANIFEST', 'The media server returned an invalid HLS playlist.');
  }
  return text;
}
