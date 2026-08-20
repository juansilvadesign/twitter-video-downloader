import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseHTML } from 'linkedom';
import { bindPopup, loadStoredCap } from '../extension/popup.js';

function storageWith(values) {
  const state = { ...values };
  const calls = [];
  return {
    state,
    calls,
    async get() { return { ...state }; },
    async set(update) { calls.push(['set', update]); Object.assign(state, update); },
    async remove(key) { calls.push(['remove', key]); delete state[key]; },
  };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

test('stored legacy caps migrate and corrupt caps repair to the default', async () => {
  const legacy = storageWith({ capMB: '4.5' });
  assert.equal(await loadStoredCap(legacy), 4.5);
  assert.equal(legacy.state.capMiB, 4.5);
  assert.equal('capMB' in legacy.state, false);

  const corrupt = storageWith({ capMiB: 'Infinity' });
  assert.equal(await loadStoredCap(corrupt), 10);
  assert.equal(corrupt.state.capMiB, 10);
});

test('popup form rejects malformed input before messaging Chrome', async () => {
  const html = await readFile(new URL('../extension/popup.html', import.meta.url), 'utf8');
  const { document, Event } = parseHTML(html);
  const storage = storageWith({ capMiB: 10 });
  let messages = 0;
  bindPopup(document, { storage: { sync: storage }, runtime: { sendMessage: async () => { messages++; } } });
  await flush();
  document.getElementById('link').value = 'https://evil.example/file.m3u8';
  document.getElementById('download-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await flush();
  assert.equal(messages, 0);
  assert.equal(document.getElementById('status').getAttribute('role'), 'alert');
  assert.match(document.getElementById('status').textContent, /Only x\.com and twitter\.com/i);
});

test('popup announces final resolution, bytes, sizing method, and downgrade', async () => {
  const html = await readFile(new URL('../extension/popup.html', import.meta.url), 'utf8');
  const { document, Event } = parseHTML(html);
  const storage = storageWith({ capMiB: 10 });
  const sent = [];
  bindPopup(document, {
    storage: { sync: storage },
    runtime: { sendMessage: async (message) => {
      sent.push(message);
      return {
        ok: true, filename: 'fixture-90p.mp4', resolution: '160x90', finalBytes: 27_088,
        capBytes: 10 * 1024 * 1024, sourceBytes: 21_874,
        sizeMethod: 'exact', audio: true, audioChannels: 1, downgraded: true,
      };
    } },
  });
  await flush();
  document.getElementById('link').value = 'https://x.com/owner/status/123456';
  document.getElementById('cap').value = '10';
  document.getElementById('download-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await flush();
  await flush();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].statusId, '123456');
  assert.match(document.getElementById('status').textContent, /160x90/);
  assert.match(document.getElementById('status').textContent, /exact source sizing/);
  assert.match(document.getElementById('status').textContent, /AAC 1ch/);
  assert.match(document.getElementById('status').textContent, /final 0\.03 \/ 10\.00 MiB/);
  assert.match(document.getElementById('status').textContent, /automatically lowered/);
  assert.equal(document.getElementById('status').getAttribute('role'), 'status');
});
