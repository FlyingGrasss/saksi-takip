export type ImageSize = { width: number; height: number };

/**
 * Pixel size from the first bytes of a JPEG, PNG or WebP file, without
 * decoding it. Null when the size is not there or the format is another one.
 */
export function readImageSize(bytes: Uint8Array): ImageSize | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  try {
    const size = jpegSize(view) ?? pngSize(view) ?? webpSize(view);
    return size && size.width > 0 && size.height > 0 ? size : null;
  } catch (error) {
    // DataView throws this when the header is cut short.
    if (error instanceof RangeError) return null;
    throw error;
  }
}

function hasText(view: DataView, offset: number, text: string): boolean {
  return [...text].every((char, index) => view.getUint8(offset + index) === char.charCodeAt(0));
}

function jpegSize(view: DataView): ImageSize | null {
  if (view.getUint16(0) !== 0xffd8) return null;

  let offset = 2;
  while (view.getUint8(offset) === 0xff) {
    const marker = view.getUint8(offset + 1);
    if (marker === 0xff) {
      // Padding before a marker.
      offset += 1;
      continue;
    }
    // Image data or the end: no frame header came before it.
    if (marker === 0xda || marker === 0xd9) return null;

    // C4, C8 and CC share the range of the frame headers but are not frames.
    const isFrame =
      marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isFrame) return { height: view.getUint16(offset + 5), width: view.getUint16(offset + 7) };

    // Skips whole segments, so the thumbnail inside EXIF is never measured.
    const length = view.getUint16(offset + 2);
    if (length < 2) return null;
    offset += 2 + length;
  }
  return null;
}

function pngSize(view: DataView): ImageSize | null {
  if (view.getUint32(0) !== 0x89504e47 || view.getUint32(4) !== 0x0d0a1a0a) return null;
  if (!hasText(view, 12, "IHDR")) return null;
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

function webpSize(view: DataView): ImageSize | null {
  if (!hasText(view, 0, "RIFF") || !hasText(view, 8, "WEBP")) return null;

  if (hasText(view, 12, "VP8X")) {
    const uint24 = (offset: number) =>
      view.getUint16(offset, true) + view.getUint8(offset + 2) * 0x10000;
    return { width: uint24(24) + 1, height: uint24(27) + 1 };
  }
  if (hasText(view, 12, "VP8L")) {
    if (view.getUint8(20) !== 0x2f) return null;
    const bits = view.getUint32(21, true);
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  if (hasText(view, 12, "VP8 ")) {
    if (view.getUint16(23) !== 0x9d01 || view.getUint8(25) !== 0x2a) return null;
    // The top two bits of each side are a display scale.
    return {
      width: view.getUint16(26, true) & 0x3fff,
      height: view.getUint16(28, true) & 0x3fff,
    };
  }
  return null;
}
