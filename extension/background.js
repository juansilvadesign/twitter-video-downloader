import {
  assertOffscreenResult,
  createExclusiveRunner,
  createPendingRegistry,
  normalizeDownloadJob,
  waitForDownloadCompletion,
} from './lib/background-core.js';
import { DEFAULT_CAP_MIB, validateCapMiB } from './lib/contract.js';
import { TvdError, publicError } from './lib/errors.js';

const OFFSCREEN_URL = 'offscreen.html';
const pending = createPendingRegistry();
const jobGate = createExclusiveRunner();
let creatingOffscreen = null;

async function hasOffscreen() {
  if (chrome.offscreen?.hasDocument) return chrome.offscreen.hasDocument();
  if (chrome.runtime.getContexts) {
    const contexts = await chrome.runtime.getContexts({
      contextTypes: ['OFFSCREEN_DOCUMENT'],
      documentUrls: [chrome.runtime.getURL(OFFSCREEN_URL)],
    });
    return contexts.length > 0;
  }
  const controlled = (await globalThis.clients?.matchAll?.()) || [];
  return controlled.some((client) => client.url === chrome.runtime.getURL(OFFSCREEN_URL));
}

async function ensureOffscreen() {
  if (await hasOffscreen()) return;
  if (!creatingOffscreen) {
    creatingOffscreen = chrome.offscreen.createDocument({
      url: OFFSCREEN_URL,
      reasons: ['BLOBS'],
      justification: 'Remux one user-selected HLS video and optional audio into a local MP4 blob.',
    }).catch((error) => {
      if (!/single offscreen|already/i.test(String(error?.message))) throw error;
    }).finally(() => { creatingOffscreen = null; });
  }
  await creatingOffscreen;
}

async function waitForOffscreenReady(timeoutMs = 5_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const response = await chrome.runtime.sendMessage({ target: 'offscreen', type: 'tvd-ping' });
      if (response?.ready) return;
    } catch { /* listener is not registered yet */ }
    await new Promise((resolve) => setTimeout(resolve, 120));
  }
  throw new TvdError('OFFSCREEN_TIMEOUT', 'The offscreen document did not become ready.');
}

async function storedCapMiB() {
  const stored = await chrome.storage.sync.get(['capMiB', 'capMB']);
  const candidate = stored.capMiB ?? stored.capMB ?? DEFAULT_CAP_MIB;
  try {
    const valid = validateCapMiB(candidate).capMiB;
    if (stored.capMiB === undefined || stored.capMB !== undefined) {
      await chrome.storage.sync.set({ capMiB: valid });
      if (stored.capMB !== undefined) await chrome.storage.sync.remove('capMB');
    }
    return valid;
  } catch {
    await chrome.storage.sync.set({ capMiB: DEFAULT_CAP_MIB });
    if (stored.capMB !== undefined) await chrome.storage.sync.remove('capMB');
    return DEFAULT_CAP_MIB;
  }
}

function newJobId() {
  return crypto.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

async function releaseBlob(jobId) {
  try { await chrome.runtime.sendMessage({ target: 'offscreen', type: 'tvd-release-blob', jobId }); } catch { /* bounded fallback in offscreen */ }
}

async function handleDownload(message) {
  const job = normalizeDownloadJob(message, await storedCapMiB());
  const jobId = newJobId();
  let resultHasBlob = false;
  try {
    await ensureOffscreen();
    await waitForOffscreenReady();
    const resultPromise = pending.wait(jobId, 5 * 60_000);
    let acknowledgement;
    try {
      acknowledgement = await chrome.runtime.sendMessage({
        target: 'offscreen',
        type: 'tvd-run',
        jobId,
        statusId: job.statusId,
        attachmentIndex: job.attachmentIndex,
        masterUrl: job.masterUrl,
        capMiB: job.capMiB,
      });
      if (!acknowledgement?.accepted) {
        throw new TvdError(acknowledgement?.code || 'BUSY', acknowledgement?.error || 'The offscreen pipeline did not accept the job.');
      }
    } catch (error) {
      pending.reject(jobId, error);
      await resultPromise.catch(() => {});
      throw error;
    }

    const rawResult = await resultPromise;
    resultHasBlob = Boolean(rawResult?.ok && rawResult?.blobUrl);
    const result = assertOffscreenResult(rawResult, job, chrome.runtime.getURL(''));
    let downloadId;
    try {
      downloadId = await chrome.downloads.download({
        url: result.blobUrl,
        filename: result.filename,
        saveAs: false,
        conflictAction: 'uniquify',
      });
      if (!Number.isInteger(downloadId)) throw new Error('No download id was returned.');
      await waitForDownloadCompletion(chrome.downloads, downloadId);
    } catch (error) {
      if (error instanceof TvdError) throw error;
      throw new TvdError('DOWNLOAD_FAILED', 'Chrome could not save the final MP4.', { cause: error });
    }
    return {
      ok: true,
      filename: result.filename,
      resolution: result.resolution,
      finalBytes: result.finalBytes,
      bytes: result.finalBytes,
      capBytes: result.capBytes,
      sizeMethod: result.sizeMethod,
      sourceBytes: result.sourceBytes,
      projectedBytes: result.projectedBytes,
      audio: result.audio,
      audioChannels: result.audioChannels,
      downgraded: result.downgraded,
    };
  } finally {
    if (resultHasBlob) await releaseBlob(jobId);
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === 'tvd-log') {
    console.log('[TVD][offscreen]', message.stage || 'pipeline');
    return;
  }
  if (message?.type === 'tvd-result') {
    if (!pending.resolve(message.jobId, message)) releaseBlob(message.jobId);
    return;
  }
  if (message?.type !== 'tvd-download') return;
  jobGate.run(() => handleDownload(message))
    .then(sendResponse)
    .catch((error) => {
      const safe = publicError(error, 'DOWNLOAD_FAILED', 'The download failed.');
      console.error('[TVD]', safe.code, safe.error);
      sendResponse({ ok: false, ...safe });
    });
  return true;
});
