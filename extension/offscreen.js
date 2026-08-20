import { publicError } from './lib/errors.js';
import { runPipeline } from './lib/pipeline.js';

const blobUrls = new Map();
let activeJobId = null;

function relay(jobId, stage) {
  try { chrome.runtime.sendMessage({ type: 'tvd-log', jobId, stage }); } catch { /* service worker may restart */ }
}

function retainBlob(jobId, blobUrl) {
  const timer = setTimeout(() => releaseBlob(jobId), 10 * 60_000);
  blobUrls.set(jobId, { blobUrl, timer });
}

function releaseBlob(jobId) {
  const entry = blobUrls.get(jobId);
  if (!entry) return false;
  blobUrls.delete(jobId);
  clearTimeout(entry.timer);
  URL.revokeObjectURL(entry.blobUrl);
  return true;
}

async function execute(message) {
  try {
    const result = await runPipeline({
      statusId: message.statusId,
      attachmentIndex: message.attachmentIndex,
      masterUrl: message.masterUrl,
      capMiB: message.capMiB,
    }, { onStage: ({ stage }) => relay(message.jobId, stage) });
    retainBlob(message.jobId, result.blobUrl);
    await chrome.runtime.sendMessage({
      type: 'tvd-result',
      jobId: message.jobId,
      ok: true,
      blobUrl: result.blobUrl,
      filename: result.filename,
      resolution: result.resolution,
      width: result.width,
      height: result.height,
      audio: result.audio,
      audioChannels: result.audioChannels,
      sizeMethod: result.sizeMethod,
      sourceBytes: result.sourceBytes,
      projectedBytes: result.projectedBytes,
      finalBytes: result.finalBytes,
      capBytes: result.capBytes,
      capMiB: result.capMiB,
      downgraded: result.downgraded,
      attempts: result.attempts,
    });
  } catch (error) {
    const safe = publicError(error, 'REMUX_FAILED', 'The media pipeline failed.');
    relay(message.jobId, 'failed');
    try { await chrome.runtime.sendMessage({ type: 'tvd-result', jobId: message.jobId, ok: false, ...safe }); } catch { /* no receiver */ }
  } finally {
    activeJobId = null;
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.target !== 'offscreen') return;
  if (message.type === 'tvd-ping') {
    sendResponse({ ready: true, busy: Boolean(activeJobId) });
    return;
  }
  if (message.type === 'tvd-release-blob') {
    sendResponse({ released: releaseBlob(message.jobId) });
    return;
  }
  if (message.type !== 'tvd-run') return;
  if (activeJobId) {
    sendResponse({ accepted: false, code: 'BUSY', error: 'Another video download is already running.' });
    return;
  }
  activeJobId = message.jobId;
  sendResponse({ accepted: true });
  void execute(message);
});
