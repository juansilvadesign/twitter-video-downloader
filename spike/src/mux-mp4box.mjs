import { createRequire } from 'node:module';
import { writeFile } from 'node:fs/promises';
import { inspectMp4box as inspectCore, muxMp4box as muxCore } from '../../extension/lib/mux-mp4box.js';

const require = createRequire(import.meta.url);
const MP4Box = require('mp4box');
const options = { MP4Box, DataStream: MP4Box.DataStream, Log: MP4Box.Log };

export async function muxMp4box(videoBytes, audioBytes, outputPath) {
  const bytes = await muxCore(videoBytes, audioBytes, options);
  await writeFile(outputPath, bytes);
  return outputPath;
}

export function inspectMp4box(bytes, expectations) {
  return inspectCore(bytes, expectations, options);
}
