// Firefox stand-in for offscreen-host.js: no chrome.offscreen, but the event page has a
// DOM. The iframe is a separate extension frame, so runtime messages still reach it.
let frame = null;

export async function hasOffscreenDocument() {
  return Boolean(frame);
}

export async function createOffscreenDocument({ url }) {
  if (frame) throw new Error('Only a single offscreen document may be created.');
  frame = document.createElement('iframe');
  frame.src = chrome.runtime.getURL(url);
  const loaded = new Promise((resolve) => frame.addEventListener('load', resolve, { once: true }));
  (document.body || document.documentElement).appendChild(frame);
  await loaded;
}
