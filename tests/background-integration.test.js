import test from 'node:test';
import assert from 'node:assert/strict';
import { MIB } from '../extension/lib/contract.js';

let listener;
let downloadListeners = new Set();
const sent = [];
const downloaded = [];
const released = [];
const waitingRuns = [];

globalThis.chrome = {
  offscreen: {
    hasDocument: async () => true,
    createDocument: async () => {},
  },
  storage: {
    sync: {
      get: async () => ({ capMiB: 10 }),
      set: async () => {},
      remove: async () => {},
    },
  },
  runtime: {
    getURL: (path = '') => `chrome-extension://fixture/${path}`,
    getContexts: async () => [],
    onMessage: { addListener: (value) => { listener = value; } },
    sendMessage: async (message) => {
      sent.push(message);
      if (message.type === 'tvd-ping') return { ready: true };
      if (message.type === 'tvd-run') {
        waitingRuns.push(message);
        return { accepted: true };
      }
      if (message.type === 'tvd-release-blob') {
        released.push(message.jobId);
        return { released: true };
      }
      return undefined;
    },
  },
  downloads: {
    onChanged: {
      addListener: (value) => downloadListeners.add(value),
      removeListener: (value) => downloadListeners.delete(value),
    },
    search: async () => [{ id: 42, state: 'in_progress' }],
    download: async (options) => {
      downloaded.push(options);
      setImmediate(() => {
        for (const callback of [...downloadListeners]) callback({ id: 42, state: { current: 'complete' } });
      });
      return 42;
    },
  },
};

await import('../extension/background.js');

function request(message) {
  return new Promise((resolve) => {
    assert.equal(listener(message, {}, resolve), true);
  });
}

function completeRun(run, overrides = {}) {
  listener({
    type: 'tvd-result',
    jobId: run.jobId,
    ok: true,
    blobUrl: `blob:chrome-extension://fixture/${run.jobId}`,
    filename: 'fixture.mp4',
    resolution: '160x90',
    finalBytes: 1000,
    capBytes: 10 * MIB,
    sizeMethod: 'exact',
    sourceBytes: 900,
    projectedBytes: 1000,
    audio: true,
    audioChannels: 1,
    downgraded: false,
    ...overrides,
  }, {}, () => {});
}

test('service worker forwards only explicit fields, waits for complete, and releases the blob', async () => {
  const responsePromise = request({ type: 'tvd-download', statusId: '123456', capMiB: 10, unexpected: 'do-not-forward' });
  while (waitingRuns.length === 0) await new Promise((resolve) => setImmediate(resolve));
  const run = waitingRuns.shift();
  assert.equal(run.type, 'tvd-run');
  assert.equal(run.statusId, '123456');
  assert.equal(run.capMiB, 10);
  assert.equal('unexpected' in run, false);
  completeRun(run);
  const response = await responsePromise;
  assert.equal(response.ok, true);
  assert.equal(response.finalBytes, 1000);
  assert.deepEqual(downloaded.at(-1), {
    url: `blob:chrome-extension://fixture/${run.jobId}`,
    filename: 'fixture.mp4',
    saveAs: false,
    conflictAction: 'uniquify',
  });
  assert.ok(released.includes(run.jobId));
  assert.equal(downloadListeners.size, 0);
});

test('one active job rejects a second click before it reaches offscreen', async () => {
  const firstPromise = request({ type: 'tvd-download', statusId: '123456', capMiB: 10 });
  while (waitingRuns.length === 0) await new Promise((resolve) => setImmediate(resolve));
  const firstRun = waitingRuns.shift();
  const second = await request({ type: 'tvd-download', statusId: '654321', capMiB: 10 });
  assert.equal(second.ok, false);
  assert.equal(second.code, 'BUSY');
  assert.equal(waitingRuns.length, 0);
  completeRun(firstRun);
  assert.equal((await firstPromise).ok, true);
});

test('missing offscreen document is created and pinged before the explicit job message', async () => {
  let creates = 0;
  chrome.offscreen.hasDocument = async () => false;
  chrome.offscreen.createDocument = async () => { creates++; };
  const start = sent.length;
  const responsePromise = request({ type: 'tvd-download', statusId: '123456', capMiB: 10 });
  while (waitingRuns.length === 0) await new Promise((resolve) => setImmediate(resolve));
  const run = waitingRuns.shift();
  completeRun(run);
  assert.equal((await responsePromise).ok, true);
  assert.equal(creates, 1);
  const messages = sent.slice(start);
  assert.ok(messages.findIndex((message) => message.type === 'tvd-ping') < messages.findIndex((message) => message.type === 'tvd-run'));
  chrome.offscreen.hasDocument = async () => true;
});

test('browser-download rejection is terminal and still releases the local blob', async () => {
  const originalDownload = chrome.downloads.download;
  chrome.downloads.download = async () => { throw new Error('denied'); };
  const responsePromise = request({ type: 'tvd-download', statusId: '123456', capMiB: 10 });
  while (waitingRuns.length === 0) await new Promise((resolve) => setImmediate(resolve));
  const run = waitingRuns.shift();
  completeRun(run);
  const response = await responsePromise;
  assert.equal(response.ok, false);
  assert.equal(response.code, 'DOWNLOAD_FAILED');
  assert.ok(released.includes(run.jobId));
  chrome.downloads.download = originalDownload;
});

test('discarding the initiating response does not cancel or duplicate the background save', async () => {
  const downloadStart = downloaded.length;
  assert.equal(listener({ type: 'tvd-download', statusId: '123456', capMiB: 10 }, {}, () => {}), true);
  while (waitingRuns.length === 0) await new Promise((resolve) => setImmediate(resolve));
  const run = waitingRuns.shift();
  completeRun(run);
  while (downloaded.length === downloadStart) await new Promise((resolve) => setImmediate(resolve));
  while (!released.includes(run.jobId)) await new Promise((resolve) => setImmediate(resolve));
  assert.equal(downloaded.length, downloadStart + 1);
});
