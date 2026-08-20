import test from 'node:test';
import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import * as browserFetch from '../extension/lib/fetch-stream.js';
import * as browserParse from '../extension/lib/parse-hls.js';
import * as browserSelect from '../extension/lib/select-variant.js';
import * as spikeFetch from '../spike/src/fetch-stream.mjs';
import * as spikeParse from '../spike/src/parse-hls.mjs';
import * as spikeSelect from '../spike/src/select-variant.mjs';

test('manifest is self-contained, minimally permissioned, and declares the module/browser contract', async () => {
  const manifest = JSON.parse(await readFile(new URL('../extension/manifest.json', import.meta.url), 'utf8'));
  const rootPackage = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  const spikePackage = JSON.parse(await readFile(new URL('../spike/package.json', import.meta.url), 'utf8'));
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.version, rootPackage.version);
  assert.equal(manifest.version, spikePackage.version);
  assert.equal(manifest.minimum_chrome_version, '109');
  assert.deepEqual(manifest.permissions.sort(), ['downloads', 'offscreen', 'storage']);
  assert.deepEqual(manifest.host_permissions.sort(), [
    'https://cdn.syndication.twimg.com/*', 'https://twitter.com/*',
    'https://video.twimg.com/*', 'https://x.com/*',
  ]);
  assert.equal(manifest.background.type, 'module');
  assert.deepEqual(manifest.web_accessible_resources, [{
    resources: ['lib/content-dom.js'], matches: ['https://x.com/*', 'https://twitter.com/*'],
  }]);

  const paths = [
    manifest.background.service_worker,
    manifest.action.default_popup,
    ...Object.values(manifest.action.default_icon),
    ...Object.values(manifest.icons),
    ...manifest.content_scripts.flatMap((entry) => [...entry.js, ...entry.css]),
    ...manifest.web_accessible_resources.flatMap((entry) => entry.resources),
    'offscreen.html', 'offscreen.js', 'vendor/mp4box.all.js',
  ];
  await Promise.all(paths.map((path) => access(new URL(`../extension/${path}`, import.meta.url))));
});

test('spike parser, sizing, and fetch entry points are the canonical extension exports', () => {
  assert.equal(spikeParse.parseMaster, browserParse.parseMaster);
  assert.equal(spikeParse.parseMedia, browserParse.parseMedia);
  assert.equal(spikeSelect.renditionSize, browserSelect.renditionSize);
  assert.equal(spikeSelect.selectVariant, browserSelect.selectVariant);
  assert.equal(spikeFetch.fetchPart, browserFetch.fetchPart);
  assert.equal(spikeFetch.fetchRendition, browserFetch.fetchRendition);
});

test('long-job messages use explicit fields and retain decoupled result correlation', async () => {
  const background = await readFile(new URL('../extension/background.js', import.meta.url), 'utf8');
  const offscreen = await readFile(new URL('../extension/offscreen.js', import.meta.url), 'utf8');
  assert.match(background, /type: 'tvd-run',[\s\S]*jobId,[\s\S]*statusId: job\.statusId/);
  assert.doesNotMatch(background, /type: 'tvd-run'[^\n]*\.\.\./);
  assert.match(background, /pending\.resolve\(message\.jobId, message\)/);
  assert.match(offscreen, /type: 'tvd-result'/);
  assert.match(offscreen, /message\.type === 'tvd-release-blob'/);
});

test('runtime logging never serializes a job or emits a full media URL', async () => {
  const files = ['extension/background.js', 'extension/offscreen.js', 'extension/content.js'];
  for (const path of files) {
    const source = await readFile(new URL(`../${path}`, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /console\.(?:log|error|warn)\([^\n]*(?:masterUrl|tweetUrl|blobUrl)/);
    assert.doesNotMatch(source, /JSON\.stringify\((?:job|message)/);
  }
});

test('vendored mp4box is the locked 0.5.4 browser artifact with its license', async () => {
  const [vendor, installed, license, packageJson] = await Promise.all([
    readFile(new URL('../extension/vendor/mp4box.all.js', import.meta.url)),
    readFile(new URL('../node_modules/mp4box/dist/mp4box.all.js', import.meta.url)),
    readFile(new URL('../extension/vendor/mp4box.LICENSE.txt', import.meta.url), 'utf8'),
    readFile(new URL('../node_modules/mp4box/package.json', import.meta.url), 'utf8'),
  ]);
  assert.deepEqual(vendor, installed);
  assert.equal(createHash('sha256').update(vendor).digest('hex'), '42de3103f2356438054c4760018ba433584f1fbf6cb8a7db39c6569cc8a3294a');
  assert.equal(JSON.parse(packageJson).version, '0.5.4');
  assert.match(license, /BSD-3-Clause|Redistribution and use in source and binary forms/);
});
