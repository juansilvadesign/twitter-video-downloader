import { TvdError } from './errors.js';
import { validateFragmentedMp4 } from './mp4-structure.js';

function dependencies(options = {}) {
  const MP4Box = options.MP4Box || globalThis.MP4Box;
  const DataStream = options.DataStream || globalThis.DataStream || MP4Box?.DataStream;
  const Log = options.Log || globalThis.Log || MP4Box?.Log;
  if (!MP4Box?.createFile) throw new TvdError('REMUX_FAILED', 'mp4box is not available in the remux context.');
  if (!DataStream) throw new TvdError('REMUX_FAILED', 'mp4box DataStream is not available.');
  Log?.setLogLevel?.(Log.error);
  return { MP4Box, DataStream };
}

function arrayBufferOf(bytes) {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}

function withParseTimeout(reject, timeoutMs, setTimer) {
  return setTimer(() => reject(new TvdError('REMUX_FAILED', 'mp4box parsing did not reach sample completion.')), timeoutMs);
}

/** Parse one single-track rendition and settle from explicit ready + expected-sample callbacks. */
function loadTrack(bytes, kind, options = {}) {
  const { MP4Box } = dependencies(options);
  const timeoutMs = options.parseTimeoutMs || 8_000;
  const setTimer = options.setTimer || setTimeout;
  const clearTimer = options.clearTimer || clearTimeout;
  return new Promise((resolve, reject) => {
    const file = MP4Box.createFile();
    const result = { entry: null, timescale: 0, width: 0, height: 0, samples: [], codec: '', duration: 0 };
    let expectedSamples = null;
    let settled = false;
    let timer;
    timer = withParseTimeout(fail, timeoutMs, setTimer);

    function finish(value) {
      if (settled) return;
      settled = true;
      clearTimer(timer);
      resolve(value);
    }
    function fail(error) {
      if (settled) return;
      settled = true;
      clearTimer(timer);
      reject(error instanceof TvdError ? error : new TvdError('REMUX_FAILED', `mp4box could not parse the ${kind} rendition.`, { cause: error }));
    }
    function maybeFinish() {
      if (result.entry && expectedSamples > 0 && result.samples.length >= expectedSamples) finish(result);
    }

    file.onError = (error) => fail(new TvdError('REMUX_FAILED', `mp4box rejected the ${kind} rendition.`, { cause: error }));
    file.onReady = (info) => {
      try {
        if (info.tracks.length !== 1) throw new TvdError('UNSUPPORTED_HLS', `The ${kind} rendition must contain exactly one track.`);
        const trackInfo = info.tracks[0];
        const codec = String(trackInfo.codec || '').toLowerCase();
        if (kind === 'video' && !(codec.startsWith('avc1') || codec.startsWith('avc3'))) {
          throw new TvdError('UNSUPPORTED_HLS', 'The selected video track is not H.264.');
        }
        if (kind === 'audio' && !codec.startsWith('mp4a')) {
          throw new TvdError('UNSUPPORTED_HLS', 'The selected audio track is not AAC.');
        }
        const track = file.getTrackById(trackInfo.id);
        result.timescale = track.mdia.mdhd.timescale;
        result.entry = track.mdia.minf.stbl.stsd.entries[0];
        result.width = result.entry.width || trackInfo.video?.width || 0;
        result.height = result.entry.height || trackInfo.video?.height || 0;
        result.codec = codec;
        result.duration = trackInfo.duration / trackInfo.timescale;
        expectedSamples = trackInfo.nb_samples;
        if (!Number.isSafeInteger(expectedSamples) || expectedSamples <= 0) {
          throw new TvdError('INVALID_MEDIA', `The ${kind} rendition contains no declared samples.`);
        }
        file.setExtractionOptions(trackInfo.id, null, { nbSamples: expectedSamples });
        file.start();
      } catch (error) {
        fail(error);
      }
    };
    file.onSamples = (_trackId, _user, samples) => {
      try {
        for (const sample of samples) {
          result.samples.push({
            data: sample.data,
            duration: sample.duration,
            dts: sample.dts,
            cts: sample.cts,
            is_sync: sample.is_sync,
          });
        }
        maybeFinish();
      } catch (error) {
        fail(error);
      }
    };

    try {
      const buffer = arrayBufferOf(bytes);
      buffer.fileStart = 0;
      file.appendBuffer(buffer);
      file.flush();
      maybeFinish();
    } catch (error) {
      fail(error);
    }
  });
}

function avcConfigBytes(entry, DataStream) {
  if (!entry.avcC) throw new TvdError('REMUX_FAILED', 'The H.264 sample entry has no decoder configuration.');
  const stream = new DataStream(undefined, 0, DataStream.BIG_ENDIAN);
  entry.avcC.write(stream);
  return stream.buffer.slice(8);
}

/** Remux separate H.264 and optional AAC fMP4 renditions without transcoding. */
export async function muxMp4box(videoBytes, audioBytes, options = {}) {
  const { MP4Box, DataStream } = dependencies(options);
  const video = await loadTrack(videoBytes, 'video', options);
  const audio = audioBytes ? await loadTrack(audioBytes, 'audio', options) : null;
  const output = MP4Box.createFile();
  const videoTrackId = output.addTrack({
    type: 'avc1',
    hdlr: 'vide',
    timescale: video.timescale,
    width: video.width,
    height: video.height,
    avcDecoderConfigRecord: avcConfigBytes(video.entry, DataStream),
  });
  let audioTrackId = null;
  if (audio) {
    if (!audio.entry.esds) throw new TvdError('REMUX_FAILED', 'The AAC sample entry has no decoder configuration.');
    audioTrackId = output.addTrack({
      type: 'mp4a',
      hdlr: 'soun',
      timescale: audio.timescale,
      channel_count: audio.entry.channel_count,
      samplesize: audio.entry.samplesize || 16,
      samplerate: audio.entry.samplerate,
      description: audio.entry.esds,
    });
  }

  const samples = [];
  for (const sample of video.samples) samples.push({ time: sample.dts / video.timescale, id: videoTrackId, sample });
  if (audio) for (const sample of audio.samples) samples.push({ time: sample.dts / audio.timescale, id: audioTrackId, sample });
  samples.sort((left, right) => left.time - right.time || left.id - right.id);
  for (const { id, sample } of samples) {
    output.addSample(id, sample.data, {
      duration: sample.duration,
      cts: sample.cts,
      dts: sample.dts,
      is_sync: sample.is_sync,
    });
  }
  const bytes = new Uint8Array(output.getBuffer());
  if (bytes.byteLength === 0) throw new TvdError('REMUX_FAILED', 'mp4box produced an empty output.');
  validateFragmentedMp4(bytes);
  return bytes;
}

function normalizedTrack(track) {
  const type = track.type || (track.video ? 'video' : track.audio ? 'audio' : 'unknown');
  return {
    type,
    codec: String(track.codec || '').toLowerCase(),
    width: track.video?.width || 0,
    height: track.video?.height || 0,
    channels: track.audio?.channel_count || 0,
    duration: track.timescale ? (track.duration || track.samples_duration || 0) / track.timescale : 0,
    samples: track.nb_samples || 0,
  };
}

/** Validate the output structure/tracks before a Blob can reach chrome.downloads. */
export async function inspectMp4box(bytes, expectations = {}, options = {}) {
  validateFragmentedMp4(bytes);
  const { MP4Box } = dependencies(options);
  const timeoutMs = options.parseTimeoutMs || 8_000;
  const setTimer = options.setTimer || setTimeout;
  const clearTimer = options.clearTimer || clearTimeout;
  const tracks = await new Promise((resolve, reject) => {
    const file = MP4Box.createFile();
    let settled = false;
    let timer;
    timer = setTimer(() => fail(new TvdError('REMUX_FAILED', 'mp4box output inspection timed out.')), timeoutMs);
    function finish(value) { if (!settled) { settled = true; clearTimer(timer); resolve(value); } }
    function fail(error) { if (!settled) { settled = true; clearTimer(timer); reject(error); } }
    file.onError = (error) => fail(new TvdError('REMUX_FAILED', 'mp4box rejected its remuxed output.', { cause: error }));
    file.onReady = (info) => finish(info.tracks.map(normalizedTrack));
    try {
      const buffer = arrayBufferOf(bytes);
      buffer.fileStart = 0;
      file.appendBuffer(buffer);
      file.flush();
    } catch (error) {
      fail(new TvdError('REMUX_FAILED', 'mp4box could not inspect its remuxed output.', { cause: error }));
    }
  });

  const video = tracks.find((track) => track.type === 'video');
  const audio = tracks.find((track) => track.type === 'audio');
  if (!video || !(video.codec.startsWith('avc1') || video.codec.startsWith('avc3')) || video.samples <= 0) {
    throw new TvdError('REMUX_FAILED', 'The final MP4 is missing a valid H.264 video track.');
  }
  if (expectations.audio && (!audio || !audio.codec.startsWith('mp4a') || audio.samples <= 0)) {
    throw new TvdError('REMUX_FAILED', 'The final MP4 is missing its expected AAC audio track.');
  }
  if (!expectations.audio && audio) throw new TvdError('REMUX_FAILED', 'The final MP4 contains an unexpected audio track.');
  if (expectations.width && (video.width !== expectations.width || video.height !== expectations.height)) {
    throw new TvdError('REMUX_FAILED', 'The final MP4 dimensions do not match the selected rendition.');
  }
  if (!Number.isFinite(video.duration) || video.duration <= 0) {
    throw new TvdError('REMUX_FAILED', 'The final MP4 has an invalid duration.');
  }
  if (expectations.duration) {
    const tolerance = Math.max(2, expectations.duration * 0.2);
    if (Math.abs(video.duration - expectations.duration) > tolerance) {
      throw new TvdError('REMUX_FAILED', 'The final MP4 duration is inconsistent with the selected rendition.');
    }
  }
  if (audio) {
    const tolerance = Math.max(2, video.duration * 0.2);
    if (!Number.isFinite(audio.duration) || audio.duration <= 0 || Math.abs(audio.duration - video.duration) > tolerance) {
      throw new TvdError('REMUX_FAILED', 'The final MP4 audio duration is inconsistent with its video.');
    }
  }
  return { tracks, video, audio: audio || null, duration: video.duration, bytes: bytes.byteLength };
}
