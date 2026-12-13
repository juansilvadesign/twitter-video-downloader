// Where the offscreen document lives. Chromium: chrome.offscreen. The Firefox build
// (scripts/build-firefox.mjs) replaces this file with offscreen-host.firefox.js, which
// hosts the same offscreen.html as a hidden iframe of the event page.
export async function hasOffscreenDocument(url) {
  if (chrome.offscreen?.hasDocument) return chrome.offscreen.hasDocument();
  if (chrome.runtime.getContexts) {
    const contexts = await chrome.runtime.getContexts({
      contextTypes: ['OFFSCREEN_DOCUMENT'],
      documentUrls: [chrome.runtime.getURL(url)],
    });
    return contexts.length > 0;
  }
  const controlled = (await globalThis.clients?.matchAll?.()) || [];
  return controlled.some((client) => client.url === chrome.runtime.getURL(url));
}

export function createOffscreenDocument(options) {
  return chrome.offscreen.createDocument(options);
}
