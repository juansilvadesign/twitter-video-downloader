/** Stable, privacy-safe failures shared by the popup, service worker, and pipeline. */
export class TvdError extends Error {
  constructor(code, message, { cause, details, retryable = false } = {}) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = 'TvdError';
    this.code = code;
    this.details = details;
    this.retryable = retryable;
  }
}

export function tvdError(code, message, options) {
  return new TvdError(code, message, options);
}

export function asTvdError(error, fallbackCode = 'UNEXPECTED', fallbackMessage = 'The download failed unexpectedly.') {
  if (error instanceof TvdError) return error;
  return new TvdError(fallbackCode, fallbackMessage, { cause: error });
}

/** Only these fields may cross an extension message boundary or reach user-visible UI. */
export function publicError(error, fallbackCode, fallbackMessage) {
  const safe = asTvdError(error, fallbackCode, fallbackMessage);
  return { code: safe.code, error: safe.message, retryable: safe.retryable };
}

