// Browser only: makes a chosen photo small enough to upload. The server still
// checks, re-encodes and strips every file it receives.

import { readImageSize } from "./image-size";

// Decoding needs about 4 bytes per pixel, so a huge photo can crash a phone's tab.
const MAX_SOURCE_BYTES = 30_000_000;
const MAX_SOURCE_PIXELS = 60_000_000;
// EXIF, colour profile and maker data come before the size, up to 64 KB each.
const HEADER_BYTES = 1_000_000;
const MAX_UPLOAD_BYTES = 4_000_000;
const SHRINK_ABOVE_BYTES = 3_500_000;
const MAX_SIDE_PX = 2_000;
const JPEG_QUALITIES = [0.85, 0.7] as const;
const ACCEPTED_TYPES = ["image/jpeg", "image/png", "image/webp"];

export const PHOTO_ACCEPT = ACCEPTED_TYPES.join(",");

export type PhotoResult = { ok: true; file: File } | { ok: false; message: string };

/** Output size, or null when the file can be sent as it is. */
export function shrinkTarget(
  file: { size: number; type: string },
  image: { width: number; height: number },
): { width: number; height: number } | null {
  const longest = Math.max(image.width, image.height);
  // Some browsers decode HEIC, which the server does not accept as uploaded.
  const accepted = ACCEPTED_TYPES.includes(file.type);
  if (accepted && file.size <= SHRINK_ABOVE_BYTES && longest <= MAX_SIDE_PX) return null;

  const scale = Math.min(1, MAX_SIDE_PX / longest);
  return {
    width: Math.max(1, Math.round(image.width * scale)),
    height: Math.max(1, Math.round(image.height * scale)),
  };
}

function toJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
}

async function drawJpeg(
  bitmap: ImageBitmap,
  { width, height }: { width: number; height: number },
): Promise<Blob | null> {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  try {
    const context = canvas.getContext("2d");
    if (!context) return null;
    // JPEG has no transparency; without this, clear pixels turn black.
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, width, height);
    context.imageSmoothingQuality = "high";
    context.drawImage(bitmap, 0, 0, width, height);

    for (const quality of JPEG_QUALITIES) {
      const blob = await toJpeg(canvas, quality);
      if (!blob || blob.size <= SHRINK_ABOVE_BYTES) return blob;
    }
    return null;
  } finally {
    // Phones keep canvas memory until the element is resized or collected.
    canvas.width = 0;
    canvas.height = 0;
  }
}

export async function preparePhoto(file: File): Promise<PhotoResult> {
  if (file.size > MAX_SOURCE_BYTES) {
    return { ok: false, message: "Fotoğraf çok büyük. En fazla 30 MB boyutunda bir fotoğraf seçin." };
  }

  let bitmap: ImageBitmap;
  try {
    const header = await file.slice(0, HEADER_BYTES).arrayBuffer();
    const size = readImageSize(new Uint8Array(header));
    if (size && size.width * size.height > MAX_SOURCE_PIXELS) {
      return {
        ok: false,
        message: "Fotoğrafın çözünürlüğü çok yüksek. En fazla 60 megapiksel bir fotoğraf seçin.",
      };
    }
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    return {
      ok: false,
      message: "Bu fotoğraf açılamadı. JPEG, PNG veya WebP biçiminde bir fotoğraf seçin.",
    };
  }

  try {
    const target = shrinkTarget(file, bitmap);
    if (!target) return { ok: true, file };

    const blob = await drawJpeg(bitmap, target);
    if (blob) return { ok: true, file: new File([blob], "saksi.jpg", { type: "image/jpeg" }) };
  } catch {
    // Handled below, like an encoder that returned nothing.
  } finally {
    bitmap.close();
  }

  // The original may still be acceptable to the server.
  if (ACCEPTED_TYPES.includes(file.type) && file.size <= MAX_UPLOAD_BYTES) {
    return { ok: true, file };
  }
  return {
    ok: false,
    message: "Fotoğraf küçültülemedi. En fazla 4 MB boyutunda JPEG, PNG veya WebP seçin.",
  };
}
