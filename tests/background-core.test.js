import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assertOffscreenResult,
  createExclusiveRunner,
  createPendingRegistry,
  normalizeDownloadJob,
  waitForDownloadCompletion,
} from '../extension/lib/background-core.js';
import { MIB } from '../extension/lib/contract.js';

test('background normalizes explicit fields and validates the cap again', () => {
  assert.deepEqual(normalizeDownloadJob({ statusId: '123456', capMiB: 10 }, 5), {
    statusId: '123456', attachmentIndex: null, capMiB: 10, capBytes: 10 * MIB,
  });
  assert.deepEqual(normalizeDownloadJob({ masterUrl: 'https://video.twimg.com/x/master.m3u8' }, 5), {
    masterUrl: 'https://video.twimg.com/x/master.m3u8', capMiB: 5, capBytes: 5 * MIB,
  });
  assert.throws(() => normalizeDownloadJob({ statusId: '123456', capMiB: NaN }, 10), { code: 'INVALID_CAP' });
});

test('offscreen result must use a local blob and satisfy the exact requested byte cap', () => {
  const job = { capBytes: MIB };
  const valid = assertOffscreenResult({
    ok: true,
    blobUrl: 'blob:chrome-extension://abc/local-id',
    filename: 'clip.mp4',
    finalBytes: MIB,
    capBytes: MIB,
  }, job, 'chrome-extension://abc/');
  assert.equal(valid.filename, 'clip.mp4');
  assert.throws(() => assertOffscreenResult({ ...valid, finalBytes: MIB + 1 }, job, 'chrome-extension://abc/'), { code: 'FINAL_OVERSIZE' });
  assert.throws(() => assertOffscreenResult({ ...valid, capBytes: MIB - 1 }, job, 'chrome-extension://abc/'), { code: 'INVALID_CAP' });
  assert.throws(() => assertOffscreenResult({ ...valid, blobUrl: 'https://example.test/file.mp4' }, job, 'chrome-extension://abc/'), { code: 'DOWNLOAD_FAILED' });
});

test('pending result correlation clears timers on result and times out deterministically', async () => {
  const timers = new Map();
  let nextTimer = 0;
  const registry = createPendingRegistry({
    setTimer: (callback) => { const id = ++nextTimer; timers.set(id, callback); return id; },
    clearTimer: (id) => timers.delete(id),
  });
  const completed = registry.wait('one', 100);
  assert.equal(registry.resolve('one', { ok: true }), true);
  assert.deepEqual(await completed, { ok: true });
  assert.equal(registry.size, 0);
  assert.equal(timers.size, 0);

  const timedOut = registry.wait('two', 100);
  [...timers.values()][0]();
  await assert.rejects(timedOut, { code: 'OFFSCREEN_TIMEOUT' });
  assert.equal(registry.size, 0);
});

test('exclusive gate rejects overlap atomically and opens after terminal cleanup', async () => {
  const gate = createExclusiveRunner();
  let release;
  const first = gate.run(() => new Promise((resolve) => { release = resolve; }));
  assert.equal(gate.active, true);
  await assert.rejects(gate.run(async () => 'second'), { code: 'BUSY' });
  release('first');
  assert.equal(await first, 'first');
  assert.equal(gate.active, false);
  assert.equal(await gate.run(async () => 'third'), 'third');
});

function fakeDownloads(initial = []) {
  const listeners = new Set();
  return {
    onChanged: {
      addListener: (listener) => listeners.add(listener),
      removeListener: (listener) => listeners.delete(listener),
    },
    search: async () => initial,
    emit(delta) { for (const listener of [...listeners]) listener(delta); },
    get listenerCount() { return listeners.size; },
  };
}

test('browser download success waits for complete and interruption remains an error', async () => {
  const successful = fakeDownloads();
  const done = waitForDownloadCompletion(successful, 7);
  successful.emit({ id: 7, state: { current: 'in_progress' } });
  successful.emit({ id: 7, state: { current: 'complete' } });
  assert.deepEqual(await done, { state: 'complete', downloadId: 7 });
  assert.equal(successful.listenerCount, 0);

  const interrupted = fakeDownloads();
  const failed = waitForDownloadCompletion(interrupted, 8);
  interrupted.emit({ id: 8, state: { current: 'interrupted' }, error: { current: 'NETWORK_FAILED' } });
  await assert.rejects(failed, { code: 'DOWNLOAD_INTERRUPTED' });
  assert.equal(interrupted.listenerCount, 0);
});

