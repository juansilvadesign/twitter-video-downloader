// This classic content-script bootstraps a tested ESM DOM-association module. One delegated,
// capture-phase click listener survives X's React subtree replacement.
(async () => {
  const { analyzeArticle, focusedStatusId, reconcileArticleControl } = await import(
    chrome.runtime.getURL('lib/content-dom.js')
  );

  const GLYPH_MAIN = 23;
  const GLYPH_COMPACT = 18;
  const activeStatuses = new Set();

  function icon(size) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 23 23');
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    svg.setAttribute('aria-hidden', 'true');
    for (const pathData of [
      'M11.2419 15.1531L5.83239 9.86407L7.17053 8.54645L10.2929 11.6085V2.70996H12.1909V11.6085L15.3227 8.54645L16.6609 9.86407L11.2419 15.1531Z',
      'M19.7926 14.2249L19.7736 17.4818C19.7736 18.7623 18.7107 19.7923 17.401 19.7923H5.08255C3.76339 19.7923 2.70996 18.753 2.70996 17.4725V14.2249H4.60803V17.4725C4.60803 17.7323 4.81682 17.9365 5.08255 17.9365H17.401C17.6668 17.9365 17.8756 17.7323 17.8756 17.4725L17.8945 14.2249H19.7926Z',
    ]) {
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('fill', 'currentColor');
      path.setAttribute('d', pathData);
      svg.appendChild(path);
    }
    return svg;
  }

  function toast(text, kind = '') {
    let element = document.getElementById('tvd-toast');
    if (!element) {
      element = document.createElement('div');
      element.id = 'tvd-toast';
      element.setAttribute('role', 'status');
      element.setAttribute('aria-live', 'polite');
      document.body.appendChild(element);
    }
    element.setAttribute('role', kind === 'err' ? 'alert' : 'status');
    element.textContent = text;
    element.className = `tvd-toast${kind ? ` tvd-toast-${kind}` : ''} tvd-show`;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => element.classList.remove('tvd-show'), 4_500);
  }

  function createControl() {
    const wrap = document.createElement('div');
    wrap.className = 'tvd-btn-wrap';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'tvd-btn';
    wrap.appendChild(button);
    return wrap;
  }

  function updateControl(button, analysis) {
    const main = analysis.statusId === focusedStatusId(location);
    const unsupported = analysis.reason === 'ambiguous-media';
    const busy = activeStatuses.has(analysis.statusId);
    const iconSize = main ? GLYPH_MAIN : GLYPH_COMPACT;
    if (button.dataset.tvdIconSize !== String(iconSize)) {
      button.replaceChildren(icon(iconSize));
      button.dataset.tvdIconSize = String(iconSize);
    }
    button.className = `tvd-btn${main ? ' tvd-btn-main' : ''}${unsupported ? ' tvd-unsupported' : ''}${busy ? ' tvd-loading' : ''}`;
    button.dataset.tvdStatus = analysis.statusId;
    if (analysis.attachmentIndex === null || analysis.attachmentIndex === undefined) {
      delete button.dataset.tvdAttachment;
    } else {
      button.dataset.tvdAttachment = String(analysis.attachmentIndex);
    }
    button.dataset.tvdUnsupported = unsupported ? 'ambiguous-media' : '';
    button.title = unsupported
      ? 'Download unavailable: this post has multiple video attachments'
      : 'Download video within the configured size cap';
    button.setAttribute('aria-label', button.title);
    button.setAttribute('aria-disabled', String(unsupported || busy));
    if (busy) button.setAttribute('aria-busy', 'true'); else button.removeAttribute('aria-busy');
  }

  function scan() {
    for (const article of document.querySelectorAll('article')) {
      const analysis = analyzeArticle(article, { baseUrl: location.href });
      reconcileArticleControl(article, analysis, { createControl, updateControl });
    }
  }

  function refreshStatus(statusId) {
    for (const article of document.querySelectorAll('article')) {
      const analysis = analyzeArticle(article, { baseUrl: location.href });
      if (analysis.statusId === statusId) reconcileArticleControl(article, analysis, { createControl, updateControl });
    }
  }

  async function runDownload(button) {
    if (button.dataset.tvdUnsupported === 'ambiguous-media') {
      toast('This post has multiple videos. Paste its /video/<n> link in the extension popup to choose one.', 'err');
      return;
    }
    const statusId = button.dataset.tvdStatus;
    if (!statusId || activeStatuses.has(statusId)) {
      toast('That video download is already running.');
      return;
    }
    activeStatuses.add(statusId);
    refreshStatus(statusId);
    toast('Sizing and downloading the selected video…');
    try {
      const attachmentIndex = button.dataset.tvdAttachment === undefined
        ? null
        : Number(button.dataset.tvdAttachment);
      const result = await chrome.runtime.sendMessage({ type: 'tvd-download', statusId, attachmentIndex });
      if (!result?.ok) throw new Error(result?.error || 'The browser did not return a download result.');
      const downgrade = result.downgraded ? ' · automatically lowered to fit' : '';
      const audio = result.audio ? ' · AAC' : ' · video only';
      toast(`Saved ${result.resolution}${audio} · ${(result.finalBytes / (1024 * 1024)).toFixed(2)} / ${(result.capBytes / (1024 * 1024)).toFixed(2)} MiB${downgrade}`, 'ok');
    } catch (error) {
      toast(`Download failed: ${error?.message || 'unknown error'}`, 'err');
    } finally {
      activeStatuses.delete(statusId);
      refreshStatus(statusId);
    }
  }

  document.addEventListener('click', (event) => {
    const button = event.target.closest?.('.tvd-btn');
    if (!button) return;
    event.preventDefault();
    event.stopPropagation();
    void runDownload(button);
  }, true);

  let scanTimer;
  const observer = new MutationObserver(() => {
    clearTimeout(scanTimer);
    scanTimer = setTimeout(scan, 250);
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });
  scan();
})().catch((error) => console.error('[TVD] content initialization failed:', error?.message || error));
