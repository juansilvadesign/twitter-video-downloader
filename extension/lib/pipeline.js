import {
  DEFAULT_CAP_MIB,
  assertTwitterMediaUrl,
  parseDownloadSource,
  safeFilename,
  validateCapMiB,
} from './contract.js';
import { TvdError } from './errors.js';
import { fetchRendition } from './fetch-stream.js';
import { fetchManifestText } from './http.js';
import { inspectMp4box, muxMp4box } from './mux-mp4box.js';
import { parseMaster } from './parse-hls.js';
import { selectVariant } from './select-variant.js';
import { resolveTweetVideo } from './tweet.js';

export const MAX_REMUX_ATTEMPTS = 8;

function stage(callback, name, details = {}) {
  callback({ stage: name, ...details });
}

/** Canonical browser/Node pipeline. All environment effects are dependency-injectable. */
export async function runPipeline(job, {
  fetchImpl = globalThis.fetch,
  resolveTweet = resolveTweetVideo,
  select = selectVariant,
  fetchMedia = fetchRendition,
  mux = muxMp4box,
  inspect = inspectMp4box,
  BlobClass = globalThis.Blob,
  createObjectURL = (blob) => URL.createObjectURL(blob),
  validateMediaUrl = assertTwitterMediaUrl,
  onStage = () => {},
  maxRemuxAttempts = MAX_REMUX_ATTEMPTS,
  signalFactory,
  sizePolicy,
  muxOptions,
} = {}) {
  const source = parseDownloadSource(job);
  const { capMiB, capBytes } = validateCapMiB(job.capMiB ?? job.capMB ?? DEFAULT_CAP_MIB);
  if (typeof BlobClass !== 'function') throw new TvdError('REMUX_FAILED', 'Blob creation is unavailable in this environment.');
  if (!Number.isSafeInteger(maxRemuxAttempts) || maxRemuxAttempts < 1 || maxRemuxAttempts > MAX_REMUX_ATTEMPTS) {
    throw new TvdError('INVALID_INPUT', 'The remux attempt limit is invalid.');
  }
  stage(onStage, 'resolving');

  let masterUrl;
  let title = 'twitter-video';
  if (source.kind === 'master') {
    masterUrl = source.masterUrl;
  } else {
    const resolved = await resolveTweet(source.statusId, {
      attachmentIndex: source.attachmentIndex,
      fetchImpl,
      signalFactory,
      validateMasterUrl: (url) => validateMediaUrl(url, { master: true }),
    });
    masterUrl = validateMediaUrl(resolved.masterUrl, { master: true });
    title = resolved.title;
  }

  const getText = (url) => fetchManifestText(url, {
    fetchImpl,
    validateUrl: (candidate) => validateMediaUrl(candidate),
    signalFactory,
  });
  stage(onStage, 'sizing');
  const masterText = await fetchManifestText(masterUrl, {
    fetchImpl,
    validateUrl: (candidate) => validateMediaUrl(candidate, { master: true }),
    signalFactory,
  });
  const parsed = parseMaster(masterText, masterUrl, { validateUrl: (url) => validateMediaUrl(url) });
  const selection = await select({
    ...parsed,
    capBytes,
    fetchImpl,
    getText,
    validateUrl: (url) => validateMediaUrl(url),
    signalFactory,
    sizePolicy,
  });
  if (selection.eligible.length === 0) {
    const unknown = selection.rows.some((row) => row.sizeMethod === 'unknown');
    throw new TvdError(unknown ? 'SIZE_UNKNOWN' : 'NO_FIT', unknown
      ? 'The source size could not be established safely, so nothing was downloaded.'
      : `No source rendition can produce a final MP4 within ${capMiB} MiB without transcoding.`);
  }

  const renditionCache = { video: null, audio: null };
  async function downloadRendition(uri, media, size, kind, maxTotalBytes) {
    let entry = renditionCache[kind];
    if (!entry || entry.uri !== uri) {
      const promise = (async () => {
        stage(onStage, kind === 'video' ? 'downloading-video' : 'downloading-audio');
        return fetchMedia(media, {
          fetchImpl,
          validateUrl: (url) => validateMediaUrl(url),
          signalFactory,
          expectedBytes: size?.exact ? size.bytes : undefined,
          maxTotalBytes: Math.min(512 * 1024 * 1024, maxTotalBytes),
        });
      })();
      entry = { uri, promise };
      renditionCache[kind] = entry;
      promise.catch(() => {
        if (renditionCache[kind]?.promise === promise) renditionCache[kind] = null;
      });
    }
    const bytes = await entry.promise;
    if (bytes.byteLength > maxTotalBytes) {
      throw new TvdError('MEDIA_TOO_LARGE', `The downloaded ${kind} rendition exceeds the remaining job memory limit.`);
    }
    return bytes;
  }

  const attempts = [];
  const candidates = selection.eligible.slice(0, maxRemuxAttempts);
  for (let index = 0; index < candidates.length; index++) {
    const candidate = candidates[index];
    let videoBytes;
    let audioBytes;
    try {
      videoBytes = await downloadRendition(
        candidate.variant.uri, candidate.videoMedia, candidate.videoSize, 'video', capBytes,
      );
      const remainingBytes = capBytes - videoBytes.byteLength;
      if (candidate.audioMedia && remainingBytes <= 0) {
        throw new TvdError('MEDIA_TOO_LARGE', 'The estimated source exceeded the final-cap memory boundary.');
      }
      audioBytes = candidate.audioMedia
        ? await downloadRendition(candidate.audio.uri, candidate.audioMedia, candidate.audioSize, 'audio', remainingBytes)
        : null;
      if (!candidate.audioMedia) renditionCache.audio = null;
    } catch (error) {
      if (candidate.sizeMethod !== 'exact' && error instanceof TvdError && error.code === 'MEDIA_TOO_LARGE') {
        stage(onStage, 'downgrading', { attempt: index + 1 });
        continue;
      }
      throw error;
    }
    stage(onStage, 'remuxing', { attempt: index + 1 });
    let mp4;
    let inspection;
    try {
      mp4 = await mux(videoBytes, audioBytes, muxOptions);
      inspection = await inspect(mp4, {
        audio: Boolean(audioBytes),
        width: candidate.variant.width,
        height: candidate.variant.height,
        duration: candidate.duration,
      }, muxOptions);
    } catch (error) {
      if (error instanceof TvdError) throw error;
      throw new TvdError('REMUX_FAILED', 'The selected rendition could not be remuxed into a valid MP4.', { cause: error });
    }
    const blob = new BlobClass([mp4], { type: 'video/mp4' });
    attempts.push({ resolution: candidate.resolution, finalBytes: blob.size });
    if (blob.size > capBytes) {
      stage(onStage, 'downgrading', { attempt: index + 1 });
      continue;
    }
    let blobUrl;
    try { blobUrl = createObjectURL(blob); } catch (error) {
      throw new TvdError('REMUX_FAILED', 'The final MP4 could not be prepared for browser download.', { cause: error });
    }
    stage(onStage, 'ready-to-save');
    return {
      ok: true,
      blobUrl,
      filename: safeFilename(title, { height: candidate.height }),
      resolution: candidate.resolution,
      width: candidate.variant.width,
      height: candidate.variant.height,
      audio: Boolean(candidate.audio),
      audioChannels: inspection?.audio?.channels || candidate.audio?.channels || null,
      sizeMethod: candidate.sizeMethod,
      sourceBytes: candidate.sourceBytes,
      projectedBytes: candidate.projectedBytes,
      finalBytes: blob.size,
      capBytes,
      capMiB,
      downgraded: index > 0,
      attempts,
    };
  }
  throw new TvdError('FINAL_OVERSIZE', candidates.length < selection.eligible.length
    ? 'The bounded candidate attempts exceeded the final cap; no file was saved.'
    : 'Every eligible candidate exceeded the final cap; no file was saved.');
}
