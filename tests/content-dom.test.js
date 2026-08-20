import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseHTML } from 'linkedom';
import {
  analyzeArticle,
  focusedStatusId,
  reconcileArticleControl,
  statusIdFromHref,
} from '../extension/lib/content-dom.js';

const actions = '<div role="group"><button data-testid="reply"></button><button data-testid="like"></button><button data-testid="share"></button></div>';
const permalink = (id) => `<a href="/owner/status/${id}"><time>now</time></a>`;

function documentFor(body) {
  return parseHTML(`<html><body>${body}</body></html>`).document;
}

test('focused and timeline posts bind their own timestamp permalink and video', () => {
  const document = documentFor(`
    <article id="first">${permalink('111111')}<div data-testid="videoPlayer"><video></video></div>${actions}</article>
    <article id="second">${permalink('222222')}<div data-testid="videoComponent"><video></video></div>${actions}</article>
  `);
  const first = analyzeArticle(document.getElementById('first'));
  const second = analyzeArticle(document.getElementById('second'));
  assert.equal(first.supported, true);
  assert.equal(first.statusId, '111111');
  assert.equal(second.supported, true);
  assert.equal(second.statusId, '222222');
  assert.equal(focusedStatusId({ pathname: '/owner/status/222222' }), '222222');
});

test('reply/thread nested articles cannot donate a permalink, player, or action bar to the parent', () => {
  const document = documentFor(`
    <article id="outer">
      ${permalink('111111')}
      <div data-testid="videoPlayer"><video></video></div>${actions}
      <article id="reply">${permalink('222222')}<div data-testid="videoPlayer"><video></video></div>${actions}</article>
    </article>
  `);
  assert.equal(analyzeArticle(document.getElementById('outer')).statusId, '111111');
  assert.equal(analyzeArticle(document.getElementById('outer')).mediaCount, 1);
  assert.equal(analyzeArticle(document.getElementById('reply')).statusId, '222222');
});

test('quoted video cannot make a video-less outer tweet downloadable', () => {
  const document = documentFor(`
    <article id="outer">${permalink('111111')}
      <a role="link" href="/quoted/status/222222"><div data-testid="videoPlayer"><video></video></div></a>
      ${actions}
    </article>
  `);
  assert.deepEqual(analyzeArticle(document.getElementById('outer')), {
    supported: false, reason: 'no-owned-video', statusId: '111111',
  });
});

test('an outer video stays selected when a separate nested quote also has video', () => {
  const document = documentFor(`
    <article id="outer">${permalink('111111')}
      <div data-testid="videoPlayer"><video></video></div>
      <a role="link" href="/quoted/status/222222"><div data-testid="videoPlayer"><video></video></div></a>
      ${actions}
    </article>
  `);
  const result = analyzeArticle(document.getElementById('outer'));
  assert.equal(result.supported, true);
  assert.equal(result.mediaCount, 1);
  assert.equal(result.statusId, '111111');
});

test('same-tweet multiple video attachments produce an explicit refusal before network work', () => {
  const document = documentFor(`
    <article id="post">${permalink('111111')}
      <div data-testid="videoPlayer"><video></video></div>
      <div data-testid="videoPlayer"><video></video></div>
      ${actions}
    </article>
  `);
  const result = analyzeArticle(document.getElementById('post'));
  assert.equal(result.supported, false);
  assert.equal(result.reason, 'ambiguous-media');
  assert.equal(result.mediaCount, 2);
  assert.ok(result.actionBar);
});

test('a focused /video/n page carries its explicit selector through visible multi-player DOM', () => {
  const document = documentFor(`
    <article id="post">${permalink('111111')}
      <div data-testid="videoPlayer"><video></video></div>
      <div data-testid="videoPlayer"><video></video></div>
      ${actions}
    </article>
  `);
  const result = analyzeArticle(document.getElementById('post'), {
    baseUrl: 'https://x.com/owner/status/111111/video/2',
  });
  assert.equal(result.supported, true);
  assert.equal(result.attachmentIndex, 1);
  assert.equal(result.mediaCount, 2);
});

test('images, sensitive interstitials, promoted posts, and arbitrary groups receive no action', () => {
  const document = documentFor(`
    <article id="image">${permalink('111111')}<img src="x">${actions}</article>
    <article id="sensitive">${permalink('222222')}<div data-testid="previewInterstitial"></div>${actions}</article>
    <article id="promoted">${permalink('333333')}<div data-testid="placementTracking"></div><video></video>${actions}</article>
    <article id="fake">${permalink('444444')}<video></video><div role="group"><button></button><button></button></div></article>
  `);
  assert.equal(analyzeArticle(document.getElementById('image')).reason, 'no-owned-video');
  assert.equal(analyzeArticle(document.getElementById('sensitive')).reason, 'no-owned-video');
  assert.equal(analyzeArticle(document.getElementById('promoted')).reason, 'promoted');
  assert.equal(analyzeArticle(document.getElementById('fake')).reason, 'missing-or-ambiguous-action-bar');
});

test('control reconciliation deduplicates and repairs a recycled status binding', () => {
  const document = documentFor(`<article id="post">${permalink('111111')}<video></video>${actions}</article>`);
  const article = document.getElementById('post');
  const createControl = () => {
    const wrap = document.createElement('div');
    wrap.className = 'tvd-btn-wrap';
    const button = document.createElement('button');
    button.className = 'tvd-btn';
    wrap.appendChild(button);
    return wrap;
  };
  const updateControl = (button, analysis) => { button.dataset.tvdStatus = analysis.statusId; };
  let analysis = analyzeArticle(article);
  reconcileArticleControl(article, analysis, { createControl, updateControl });
  reconcileArticleControl(article, analysis, { createControl, updateControl });
  assert.equal(article.querySelectorAll('.tvd-btn').length, 1);
  assert.equal(article.querySelector('.tvd-btn').dataset.tvdStatus, '111111');

  article.querySelector('a').setAttribute('href', '/owner/status/999999');
  analysis = analyzeArticle(article);
  reconcileArticleControl(article, analysis, { createControl, updateControl });
  assert.equal(article.querySelectorAll('.tvd-btn').length, 1);
  assert.equal(article.querySelector('.tvd-btn').dataset.tvdStatus, '999999');
});

test('content handler remains one delegated capture-phase listener', async () => {
  const source = await readFile(new URL('../extension/content.js', import.meta.url), 'utf8');
  assert.match(source, /document\.addEventListener\('click',[\s\S]*}, true\)/);
  assert.doesNotMatch(source, /button\.addEventListener\('click'/);
});

test('status href helper rejects unrelated hosts and malformed paths', () => {
  assert.equal(statusIdFromHref('/a/status/123456'), '123456');
  assert.equal(statusIdFromHref('https://evil.example/a/status/123456'), null);
  assert.equal(statusIdFromHref('/a/not-status/123456'), null);
});
