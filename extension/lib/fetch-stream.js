import { MIB } from './contract.js';
import { TvdError } from './errors.js';
import { parseContentLength, timeoutSignal } from './http.js';
import { validateFragmentedMp4, validateInitPart, validateSegmentPart } from './mp4-structure.js';

const RETRYABLE_STATUS = new Set([408, 425, 429, 500, 502, 503, 504]);
const SUPPORTED_MEDIA_TYPE = /^(?:(?:video|audio|application)\/(?:mp4|octet-stream)|binary\/octet-stream)(?:\s*;|$)/i;

function sleepMs(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseContentRange(value) {
  const match = String(value || '').match(/^bytes (\d+)-(\d+)\/(\d+|\*)$/i);
  if (!match) return null;
  const start = Number(match[1]);
  const end = Number(match[2]);
  const total = match[3] === '*' ? null : Number(match[3]);
  if (![start, end].every(Number.isSafeInteger) || start < 0 || end < start) return null;
  if (total !== null && (!Number.isSafeInteger(total) || total <= end)) return null;
  return { start, end, total };
}

function retryableNetworkError(error) {
  return !(error instanceof TvdError) || error.retryable;
}

async function boundedResponseBytes(response, maxBytes, onBytes = () => {}) {
  const reader = response.body?.getReader?.();
  if (!reader) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > maxBytes) throw new TvdError('MEDIA_TOO_LARGE', 'A media response exceeds the memory limit.');
    onBytes(bytes.byteLength);
    return bytes;
  }

  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = value instanceof Uint8Array ? value : new Uint8Array(value);
      if (chunk.byteLength === 0) continue;
      const next = total + chunk.byteLength;
      if (!Number.isSafeInteger(next) || next > maxBytes) {
        try { await reader.cancel(); } catch { /* size failure remains authoritative */ }
        throw new TvdError('MEDIA_TOO_LARGE', 'A media response exceeds the memory limit.');
      }
      onBytes(chunk.byteLength);
      chunks.push(chunk);
      total = next;
    }
  } finally {
    reader.releaseLock?.();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/** Fetch one whole or ranged fMP4 part with exact response-semantics validation. */
export async function fetchPart(part, {
  fetchImpl = globalThis.fetch,
  validateUrl,
  retries = 2,
  timeoutMs = 30_000,
  maxElapsedMs = 120_000,
  maxPartBytes = 512 * MIB,
  signalFactory = timeoutSignal,
  sleep = sleepMs,
  now = () => Date.now(),
  byteBudget,
} = {}) {
  if (!Number.isSafeInteger(retries) || retries < 0 || retries > 8 ||
      !Number.isFinite(timeoutMs) || timeoutMs <= 0 ||
      !Number.isFinite(maxElapsedMs) || maxElapsedMs <= 0 ||
      !Number.isSafeInteger(maxPartBytes) || maxPartBytes <= 0 || maxPartBytes > 512 * MIB) {
    throw new TvdError('INVALID_INPUT', 'Media retry or timeout limits are invalid.');
  }
  const requested = validateUrl ? validateUrl(part.uri) : part.uri;
  const headers = {};
  let expectedStart;
  let expectedEnd;
  if (part.byterange) {
    expectedStart = part.byterange.offset;
    expectedEnd = expectedStart + part.byterange.length - 1;
    if (!Number.isSafeInteger(expectedStart) || expectedStart < 0 || !Number.isSafeInteger(expectedEnd) || expectedEnd < expectedStart) {
      throw new TvdError('INVALID_MANIFEST', 'A planned media byte range is invalid.');
    }
    headers.Range = `bytes=${expectedStart}-${expectedEnd}`;
  }

  const startedAt = now();
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const remainingMs = maxElapsedMs - (now() - startedAt);
    if (remainingMs <= 0) break;
    let reservedBytes = 0;
    try {
      const response = await fetchImpl(requested, {
        headers,
        signal: signalFactory(Math.max(1, Math.floor(Math.min(timeoutMs, remainingMs)))),
      });
      if (validateUrl) validateUrl(response.url || requested);
      if (part.byterange) {
        if (response.status !== 206) {
          if (RETRYABLE_STATUS.has(response.status)) {
            throw new TvdError('FETCH_FAILED', `A ranged media request failed with HTTP ${response.status}.`, { retryable: true });
          }
          if (response.status === 200 || response.status === 416) {
            throw new TvdError('RANGE_MISMATCH', 'The media server did not honor a byte-range request.');
          }
          throw new TvdError('FETCH_FAILED', `A ranged media request failed with HTTP ${response.status}.`);
        }
        const range = parseContentRange(response.headers?.get?.('content-range'));
        if (!range || range.start !== expectedStart || range.end !== expectedEnd) {
          throw new TvdError('RANGE_MISMATCH', 'The media server returned the wrong byte range.');
        }
      } else if (response.status !== 200) {
        throw new TvdError('FETCH_FAILED', `A media request failed with HTTP ${response.status}.`, {
          retryable: RETRYABLE_STATUS.has(response.status),
        });
      }

      const declared = parseContentLength(response.headers?.get?.('content-length'));
      const expectedLength = part.byterange?.length;
      if (declared !== null && declared > maxPartBytes) throw new TvdError('MEDIA_TOO_LARGE', 'A media part exceeds the memory limit.');
      if (expectedLength !== undefined && declared !== null && declared !== expectedLength) {
        throw new TvdError('RANGE_MISMATCH', 'The ranged response length does not match the requested byte count.');
      }
      const contentType = String(response.headers?.get?.('content-type') || '');
      if (contentType && !SUPPORTED_MEDIA_TYPE.test(contentType)) {
        throw new TvdError('INVALID_MEDIA', 'The media server returned an incompatible content type.');
      }
      const bytes = await boundedResponseBytes(response, maxPartBytes, (count) => {
        byteBudget?.reserve(count);
        reservedBytes += count;
      });
      if (bytes.byteLength === 0 || bytes.byteLength > maxPartBytes) {
        throw new TvdError('INVALID_MEDIA', 'A media response has an invalid byte length.');
      }
      if (declared !== null && bytes.byteLength !== declared) {
        throw new TvdError(part.byterange ? 'RANGE_MISMATCH' : 'INVALID_MEDIA', 'A media response body length does not match its header.');
      }
      if (expectedLength !== undefined && bytes.byteLength !== expectedLength) {
        throw new TvdError('RANGE_MISMATCH', 'The ranged response body has the wrong byte count.');
      }
      if (part.kind === 'init') validateInitPart(bytes);
      else validateSegmentPart(bytes);
      return bytes;
    } catch (error) {
      if (reservedBytes) byteBudget?.release(reservedBytes);
      lastError = error;
      const elapsed = now() - startedAt;
      if (attempt >= retries || elapsed >= maxElapsedMs || !retryableNetworkError(error)) break;
      await sleep(Math.min(2_000, 250 * (2 ** attempt), maxElapsedMs - elapsed));
    }
  }
  if (lastError instanceof TvdError) throw lastError;
  const timedOut = lastError?.name === 'TimeoutError' || lastError?.name === 'AbortError';
  throw new TvdError(timedOut ? 'FETCH_TIMEOUT' : 'FETCH_FAILED', timedOut
    ? 'A media request timed out after bounded retries.'
    : 'A media request failed after bounded retries.', { cause: lastError, retryable: true });
}

function concatChunks(chunks, maxTotalBytes) {
  const total = chunks.reduce((bytes, chunk) => bytes + chunk.byteLength, 0);
  if (!Number.isSafeInteger(total) || total <= 0 || total > maxTotalBytes) {
    throw new TvdError('MEDIA_TOO_LARGE', 'The assembled rendition exceeds the memory limit.');
  }
  const output = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return output;
}

/** Return [init] ++ [segments] after every response and the assembled fMP4 are validated. */
export async function fetchRendition(media, {
  concurrency = 6,
  onProgress = () => {},
  maxTotalBytes = 512 * MIB,
  expectedBytes,
  ...fetchOptions
} = {}) {
  if (!Number.isSafeInteger(concurrency) || concurrency < 1 || concurrency > 16) {
    throw new TvdError('INVALID_INPUT', 'Media fetch concurrency is outside the supported range.');
  }
  if (!Number.isSafeInteger(maxTotalBytes) || maxTotalBytes <= 0 || maxTotalBytes > 512 * MIB) {
    throw new TvdError('INVALID_INPUT', 'The rendition memory limit is outside the supported range.');
  }
  if (expectedBytes !== undefined && (!Number.isSafeInteger(expectedBytes) || expectedBytes <= 0 || expectedBytes > maxTotalBytes)) {
    throw new TvdError('MEDIA_TOO_LARGE', 'The planned rendition bytes exceed the memory limit.');
  }
  const parts = [{ ...media.map, kind: 'init' }, ...media.segments.map((segment) => ({ ...segment, kind: 'segment' }))];
  const plannedRangeBytes = parts.every((part) => part.byterange)
    ? parts.reduce((total, part) => total + part.byterange.length, 0)
    : null;
  if (plannedRangeBytes !== null && (!Number.isSafeInteger(plannedRangeBytes) || plannedRangeBytes > maxTotalBytes)) {
    throw new TvdError('MEDIA_TOO_LARGE', 'The planned byte ranges exceed the memory limit.');
  }
  const byteBudget = {
    used: 0,
    reserve(count) {
      const next = this.used + count;
      if (!Number.isSafeInteger(next) || next > maxTotalBytes) {
        throw new TvdError('MEDIA_TOO_LARGE', 'Concurrent media responses exceed the rendition memory limit.');
      }
      this.used = next;
    },
    release(count) { this.used = Math.max(0, this.used - count); },
  };
  const requestedPartLimit = fetchOptions.maxPartBytes ?? 512 * MIB;
  const partOptions = {
    ...fetchOptions,
    maxPartBytes: Math.min(requestedPartLimit, maxTotalBytes),
    byteBudget,
  };
  const chunks = new Array(parts.length);
  let completed = 0;
  for (let index = 0; index < parts.length; index += concurrency) {
    const batch = parts.slice(index, index + concurrency);
    await Promise.all(batch.map(async (part, offset) => {
      const bytes = await fetchPart(part, partOptions);
      chunks[index + offset] = bytes;
      onProgress(++completed, parts.length);
    }));
  }
  const output = concatChunks(chunks, maxTotalBytes);
  if (byteBudget.used !== output.byteLength) {
    throw new TvdError('SIZE_MISMATCH', 'The retained media bytes do not match the bounded fetch accounting.');
  }
  if (Number.isSafeInteger(expectedBytes) && output.byteLength !== expectedBytes) {
    throw new TvdError('SIZE_MISMATCH', 'Downloaded rendition bytes do not match the exact size evidence.');
  }
  validateFragmentedMp4(output);
  return output;
}
