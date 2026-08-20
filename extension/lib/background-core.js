import { parseDownloadSource, safeFilename, validateCapMiB } from './contract.js';
import { TvdError } from './errors.js';

export function normalizeDownloadJob(message, fallbackCapMiB) {
  const source = parseDownloadSource(message);
  const cap = validateCapMiB(message.capMiB ?? message.capMB ?? fallbackCapMiB);
  return {
    ...(source.kind === 'master'
      ? { masterUrl: source.masterUrl }
      : { statusId: source.statusId, attachmentIndex: source.attachmentIndex }),
    capMiB: cap.capMiB,
    capBytes: cap.capBytes,
  };
}

export function assertOffscreenResult(result, job, extensionOrigin) {
  if (!result?.ok) throw new TvdError(result?.code || 'REMUX_FAILED', result?.error || 'The remux failed.');
  if (!Number.isSafeInteger(result.finalBytes) || result.finalBytes <= 0 || result.finalBytes > job.capBytes) {
    throw new TvdError('FINAL_OVERSIZE', 'The final MP4 did not satisfy the configured byte cap.');
  }
  if (result.capBytes !== job.capBytes) throw new TvdError('INVALID_CAP', 'The offscreen cap did not match the requested cap.');
  const expectedBlobPrefix = `blob:${extensionOrigin.replace(/\/$/, '')}/`;
  if (typeof result.blobUrl !== 'string' || !result.blobUrl.startsWith(expectedBlobPrefix)) {
    throw new TvdError('DOWNLOAD_FAILED', 'The offscreen document returned an invalid local download URL.');
  }
  return {
    ...result,
    filename: safeFilename(result.filename, { fallback: 'twitter-video' }),
  };
}

export function createPendingRegistry({ setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  const pending = new Map();
  return {
    wait(id, timeoutMs) {
      if (pending.has(id)) throw new TvdError('BUSY', 'A result with this job id is already pending.');
      return new Promise((resolve, reject) => {
        const timer = setTimer(() => {
          pending.delete(id);
          reject(new TvdError('OFFSCREEN_TIMEOUT', 'The offscreen download pipeline timed out.'));
        }, timeoutMs);
        pending.set(id, { resolve, reject, timer });
      });
    },
    resolve(id, value) {
      const entry = pending.get(id);
      if (!entry) return false;
      pending.delete(id);
      clearTimer(entry.timer);
      entry.resolve(value);
      return true;
    },
    reject(id, error) {
      const entry = pending.get(id);
      if (!entry) return false;
      pending.delete(id);
      clearTimer(entry.timer);
      entry.reject(error);
      return true;
    },
    has(id) { return pending.has(id); },
    get size() { return pending.size; },
  };
}

export function createExclusiveRunner() {
  let active = false;
  return {
    async run(operation) {
      if (active) throw new TvdError('BUSY', 'Another video download is already running.');
      active = true;
      try { return await operation(); } finally { active = false; }
    },
    get active() { return active; },
  };
}

export function waitForDownloadCompletion(downloads, downloadId, {
  timeoutMs = 5 * 60_000,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
} = {}) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimer(timer);
      downloads.onChanged.removeListener(listener);
      if (error) reject(error); else resolve(value);
    };
    const listener = (delta) => {
      if (delta.id !== downloadId || !delta.state?.current) return;
      if (delta.state.current === 'complete') finish(null, { state: 'complete', downloadId });
      if (delta.state.current === 'interrupted') {
        finish(new TvdError('DOWNLOAD_INTERRUPTED', 'The browser download was interrupted.'));
      }
    };
    const timer = setTimer(() => finish(new TvdError('DOWNLOAD_TIMEOUT', 'The browser download did not complete in time.')), timeoutMs);
    downloads.onChanged.addListener(listener);
    Promise.resolve(downloads.search?.({ id: downloadId })).then((items) => {
      const item = items?.[0];
      if (item?.state === 'complete') finish(null, { state: 'complete', downloadId });
      else if (item?.state === 'interrupted') finish(new TvdError('DOWNLOAD_INTERRUPTED', 'The browser download was interrupted.'));
    }).catch(() => { /* onChanged remains authoritative */ });
  });
}
