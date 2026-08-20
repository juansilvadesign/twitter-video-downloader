const ACTION_TEST_IDS = new Set(['reply', 'retweet', 'unretweet', 'like', 'unlike', 'bookmark', 'removeBookmark', 'share']);
const PLAYER_SELECTOR = '[data-testid="videoPlayer"], [data-testid="videoComponent"], video';

export function statusIdFromHref(href, base = 'https://x.com/') {
  if (!href) return null;
  try {
    const url = new URL(href, base);
    if (!['x.com', 'www.x.com', 'twitter.com', 'www.twitter.com'].includes(url.hostname.toLowerCase())) return null;
    return url.pathname.match(/\/status\/(\d{5,20})(?:\/|$)/)?.[1] || null;
  } catch {
    return null;
  }
}

function isOwnedByArticle(node, article) {
  return node.closest('article') === article;
}

function ownerPermalink(article, baseUrl) {
  const timestampLinks = [...article.querySelectorAll('a[href*="/status/"]')]
    .filter((anchor) => isOwnedByArticle(anchor, article) && anchor.querySelector('time'));
  const ids = [...new Set(timestampLinks.map((anchor) => statusIdFromHref(anchor.getAttribute('href'), baseUrl)).filter(Boolean))];
  return ids.length === 1 ? ids[0] : null;
}

function isNestedStatusMedia(node, article, ownerId, baseUrl) {
  for (let current = node; current && current !== article; current = current.parentElement) {
    if (current.matches?.('a[href*="/status/"], [role="link"][href*="/status/"]')) {
      const nestedId = statusIdFromHref(current.getAttribute('href'), baseUrl);
      if (nestedId && nestedId !== ownerId) return true;
    }
    if (current.matches?.('[data-testid="card.wrapper"], [data-testid="tweetPhoto"] [role="link"]')) return true;
  }
  return false;
}

function ownedMedia(article, ownerId, baseUrl) {
  const roots = new Set();
  for (const node of article.querySelectorAll(PLAYER_SELECTOR)) {
    if (!isOwnedByArticle(node, article) || isNestedStatusMedia(node, article, ownerId, baseUrl)) continue;
    const container = node.closest('[data-testid="videoPlayer"], [data-testid="videoComponent"]');
    roots.add(container && isOwnedByArticle(container, article) ? container : node);
  }
  return [...roots];
}

function actionScore(group, article) {
  const ids = new Set();
  for (const control of group.querySelectorAll('button[data-testid], a[data-testid]')) {
    if (!isOwnedByArticle(control, article)) continue;
    const id = control.getAttribute('data-testid');
    if (ACTION_TEST_IDS.has(id)) ids.add(id);
  }
  return ids.size;
}

function ownedActionBars(article) {
  return [...article.querySelectorAll('[role="group"]')]
    .filter((group) => isOwnedByArticle(group, article) && actionScore(group, article) >= 2);
}

function attachmentIndexFromPage(baseUrl, statusId) {
  try {
    const url = new URL(baseUrl, 'https://x.com/');
    if (!['x.com', 'www.x.com', 'twitter.com', 'www.twitter.com'].includes(url.hostname.toLowerCase())) return null;
    const match = url.pathname.match(/\/status\/(\d{5,20})\/video\/(\d+)\/?$/);
    const number = Number(match?.[2]);
    return match?.[1] === statusId && Number.isSafeInteger(number) && number >= 1 && number <= 16
      ? number - 1
      : null;
  } catch {
    return null;
  }
}

/** Associate one article, one timestamp permalink, one player, and one real action bar. */
export function analyzeArticle(article, { baseUrl = 'https://x.com/' } = {}) {
  if (!article || article.matches?.('[data-testid="placementTracking"]') || article.querySelector('[data-testid="placementTracking"]')) {
    return { supported: false, reason: 'promoted' };
  }
  const statusId = ownerPermalink(article, baseUrl);
  if (!statusId) return { supported: false, reason: 'missing-or-ambiguous-permalink' };
  const attachmentIndex = attachmentIndexFromPage(baseUrl, statusId);
  const media = ownedMedia(article, statusId, baseUrl);
  if (media.length === 0) return { supported: false, reason: 'no-owned-video', statusId };
  const bars = ownedActionBars(article);
  if (bars.length !== 1) return { supported: false, reason: 'missing-or-ambiguous-action-bar', statusId };
  if (media.length > 1 && attachmentIndex === null) {
    return { supported: false, reason: 'ambiguous-media', statusId, actionBar: bars[0], mediaCount: media.length };
  }
  return {
    supported: true,
    statusId,
    attachmentIndex,
    actionBar: bars[0],
    media: media.length === 1 ? media[0] : null,
    mediaCount: media.length,
  };
}

export function focusedStatusId(locationLike) {
  return String(locationLike?.pathname || '').match(/\/status\/(\d{5,20})(?:\/|$)/)?.[1] || null;
}

/** Reuse, repair, or remove the one extension control as React recycles an article subtree. */
export function reconcileArticleControl(article, analysis, { createControl, updateControl } = {}) {
  const existing = [...article.querySelectorAll('.tvd-btn-wrap')].filter((wrap) => wrap.closest('article') === article);
  if (!analysis.actionBar || (!analysis.supported && analysis.reason !== 'ambiguous-media')) {
    for (const wrap of existing) wrap.remove();
    return null;
  }
  const inCurrentBar = existing.filter((wrap) => wrap.parentElement === analysis.actionBar);
  for (const wrap of existing) if (wrap.parentElement !== analysis.actionBar) wrap.remove();
  for (const duplicate of inCurrentBar.slice(1)) duplicate.remove();
  let wrap = inCurrentBar[0];
  if (!wrap) {
    wrap = createControl(analysis);
    analysis.actionBar.appendChild(wrap);
  }
  const button = wrap.querySelector('.tvd-btn');
  updateControl?.(button, analysis);
  return button;
}
