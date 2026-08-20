import { TvdError } from './errors.js';

function asBytes(value) {
  return value instanceof Uint8Array ? value : new Uint8Array(value);
}

/** Parse only top-level ISO-BMFF box headers, with strict bounded sizes. */
export function topLevelBoxes(value) {
  const bytes = asBytes(value);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const boxes = [];
  let offset = 0;
  while (offset < bytes.byteLength) {
    if (bytes.byteLength - offset < 8) throw new TvdError('INVALID_MEDIA', 'An MP4 box header is truncated.');
    let size = view.getUint32(offset);
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    let headerSize = 8;
    if (size === 1) {
      if (bytes.byteLength - offset < 16) throw new TvdError('INVALID_MEDIA', 'An extended MP4 box header is truncated.');
      const large = view.getBigUint64(offset + 8);
      if (large > BigInt(Number.MAX_SAFE_INTEGER)) throw new TvdError('INVALID_MEDIA', 'An MP4 box is too large.');
      size = Number(large);
      headerSize = 16;
    } else if (size === 0) {
      size = bytes.byteLength - offset;
    }
    if (size < headerSize || offset + size > bytes.byteLength) {
      throw new TvdError('INVALID_MEDIA', 'An MP4 box length is invalid.');
    }
    boxes.push({ type, size, offset });
    offset += size;
  }
  return boxes;
}

export function validateInitPart(bytes) {
  const types = new Set(topLevelBoxes(bytes).map((box) => box.type));
  if (!(types.has('ftyp') || types.has('styp')) || !types.has('moov')) {
    throw new TvdError('INVALID_MEDIA', 'The initialization response is not compatible fMP4.');
  }
}

export function validateSegmentPart(bytes) {
  const types = new Set(topLevelBoxes(bytes).map((box) => box.type));
  if (!types.has('moof') || !types.has('mdat')) {
    throw new TvdError('INVALID_MEDIA', 'A media response does not contain an fMP4 fragment.');
  }
}

export function validateFragmentedMp4(bytes) {
  const types = new Set(topLevelBoxes(bytes).map((box) => box.type));
  if (!(types.has('ftyp') || types.has('styp')) || !types.has('moov') || !types.has('moof') || !types.has('mdat')) {
    throw new TvdError('INVALID_MEDIA', 'The assembled rendition is not a complete fragmented MP4.');
  }
  return true;
}

