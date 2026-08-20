import {
  DEFAULT_CAP_MIB,
  MAX_CAP_MIB,
  MIN_CAP_MIB,
  parseRawMasterUrl,
  parseTweetUrl,
  validateCapMiB,
} from './lib/contract.js';

export function popupRequest(rawInput, rawCap) {
  const input = String(rawInput || '').trim();
  if (!input) throw new Error('Paste a tweet or Twitter HLS link first.');
  let parsedUrl;
  try { parsedUrl = new URL(input); } catch { throw new Error('Enter a valid HTTPS tweet or Twitter HLS URL.'); }
  const source = parsedUrl.hostname.toLowerCase() === 'video.twimg.com'
    ? parseRawMasterUrl(input)
    : parseTweetUrl(input);
  const { capMiB } = validateCapMiB(rawCap);
  return source.kind === 'master'
    ? { type: 'tvd-download', masterUrl: source.masterUrl, capMiB }
    : { type: 'tvd-download', statusId: source.statusId, attachmentIndex: source.attachmentIndex, capMiB };
}

export async function loadStoredCap(storage) {
  const stored = await storage.get(['capMiB', 'capMB']);
  const candidate = stored.capMiB ?? stored.capMB ?? DEFAULT_CAP_MIB;
  try {
    const valid = validateCapMiB(candidate).capMiB;
    if (stored.capMiB === undefined || stored.capMB !== undefined) {
      await storage.set({ capMiB: valid });
      if (stored.capMB !== undefined) await storage.remove('capMB');
    }
    return valid;
  } catch {
    await storage.set({ capMiB: DEFAULT_CAP_MIB });
    if (stored.capMB !== undefined) await storage.remove('capMB');
    return DEFAULT_CAP_MIB;
  }
}

export function bindPopup(documentRef, chromeRef) {
  const byId = (id) => documentRef.getElementById(id);
  const form = byId('download-form');
  const cap = byId('cap');
  const link = byId('link');
  const button = byId('go');
  const status = byId('status');

  function setStatus(text, kind = '') {
    status.textContent = text;
    status.className = `status${kind ? ` ${kind}` : ''}`;
    status.setAttribute('role', kind === 'err' ? 'alert' : 'status');
  }

  async function persistCap() {
    try {
      const valid = validateCapMiB(cap.value).capMiB;
      cap.value = String(valid);
      await chromeRef.storage.sync.set({ capMiB: valid });
      return valid;
    } catch (error) {
      setStatus(error.message, 'err');
      throw error;
    }
  }

  cap.min = String(MIN_CAP_MIB);
  cap.max = String(MAX_CAP_MIB);
  cap.addEventListener('change', () => { void persistCap().catch(() => {}); });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    let message;
    try {
      message = popupRequest(link.value, cap.value);
      await chromeRef.storage.sync.set({ capMiB: message.capMiB });
    } catch (error) {
      setStatus(error.message, 'err');
      return;
    }
    setStatus('Sizing the available renditions…', 'busy');
    button.disabled = true;
    form.setAttribute('aria-busy', 'true');
    try {
      const result = await chromeRef.runtime.sendMessage(message);
      if (!result?.ok) throw new Error(result?.error || 'The download failed.');
      const method = result.sizeMethod === 'exact' ? 'exact source sizing' : 'conservative source estimate';
      const downgrade = result.downgraded ? ' · automatically lowered after final-size check' : '';
      const audio = result.audio ? `AAC${result.audioChannels ? ` ${result.audioChannels}ch` : ''}` : 'video only';
      const source = (result.sourceBytes / (1024 * 1024)).toFixed(2);
      const final = (result.finalBytes / (1024 * 1024)).toFixed(2);
      const cap = (result.capBytes / (1024 * 1024)).toFixed(2);
      setStatus(`Saved ${result.filename} — ${result.resolution}, ${audio}; source ${source} MiB (${method}), final ${final} / ${cap} MiB${downgrade}.`, 'ok');
    } catch (error) {
      setStatus(error.message || 'The download failed.', 'err');
    } finally {
      button.disabled = false;
      form.removeAttribute('aria-busy');
    }
  });

  void loadStoredCap(chromeRef.storage.sync).then((value) => { cap.value = String(value); });
}

if (typeof document !== 'undefined' && typeof chrome !== 'undefined') bindPopup(document, chrome);
