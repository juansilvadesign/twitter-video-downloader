import test from 'node:test';
import assert from 'node:assert/strict';
import { assertTwitterMediaUrl } from '../extension/lib/contract.js';
import { fetchManifestText } from '../extension/lib/http.js';
import { fakeResponse } from './support/http.js';

const url = 'https://video.twimg.com/path/master.m3u8';
const validate = (value) => assertTwitterMediaUrl(value);

test('manifest fetch validates status, final host, content type, signature, and byte bounds', async () => {
  assert.equal(await fetchManifestText(url, {
    fetchImpl: async () => fakeResponse({ status: 200, url, body: '#EXTM3U\n', headers: { 'content-type': 'application/vnd.apple.mpegurl' } }),
    validateUrl: validate,
  }), '#EXTM3U\n');

  await assert.rejects(fetchManifestText(url, {
    fetchImpl: async () => fakeResponse({ status: 404, url, body: '#EXTM3U\n' }), validateUrl: validate,
  }), { code: 'FETCH_FAILED' });
  await assert.rejects(fetchManifestText(url, {
    fetchImpl: async () => fakeResponse({ status: 206, url, body: '#EXTM3U\n' }), validateUrl: validate,
  }), { code: 'FETCH_FAILED' });
  await assert.rejects(fetchManifestText(url, {
    fetchImpl: async () => fakeResponse({ status: 200, url: 'https://evil.example/master.m3u8', body: '#EXTM3U\n' }), validateUrl: validate,
  }), { code: 'UNSUPPORTED_HOST' });
  await assert.rejects(fetchManifestText(url, {
    fetchImpl: async () => fakeResponse({ status: 200, url, body: '<html></html>', headers: { 'content-type': 'text/html' } }), validateUrl: validate,
  }), { code: 'INVALID_MANIFEST' });
  await assert.rejects(fetchManifestText(url, {
    fetchImpl: async () => fakeResponse({ status: 200, url, body: '{"error":1}' }), validateUrl: validate,
  }), { code: 'INVALID_MANIFEST' });
  await assert.rejects(fetchManifestText(url, {
    fetchImpl: async () => fakeResponse({ status: 200, url, body: '#EXTM3U\n', headers: { 'content-length': '999' } }),
    validateUrl: validate, maxBytes: 10,
  }), { code: 'MANIFEST_TOO_LARGE' });

  const chunks = [new TextEncoder().encode('#EXTM3U\n'), new TextEncoder().encode('0123456789')];
  const streamed = {
    status: 200,
    url,
    headers: new Headers({ 'content-type': 'application/vnd.apple.mpegurl' }),
    body: { getReader: () => ({
      read: async () => chunks.length ? { done: false, value: chunks.shift() } : { done: true },
      cancel: async () => {},
      releaseLock: () => {},
    }) },
  };
  await assert.rejects(fetchManifestText(url, {
    fetchImpl: async () => streamed, validateUrl: validate, maxBytes: 12,
  }), { code: 'MANIFEST_TOO_LARGE' });
});

test('manifest timeout is stable and privacy-safe', async () => {
  const timeout = new Error('timed out while fetching a secret URL');
  timeout.name = 'TimeoutError';
  await assert.rejects(fetchManifestText(url, {
    fetchImpl: async () => { throw timeout; }, validateUrl: validate,
  }), (error) => error.code === 'FETCH_TIMEOUT' && !error.message.includes('secret'));
});
