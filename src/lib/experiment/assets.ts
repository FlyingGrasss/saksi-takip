import sharp from "sharp";

const MAX_ASSET_BYTES = 4_000_000;
const MAX_INPUT_PIXELS = 50_000_000;
const MAX_EDGE_PX = 2_000;
const WEBP_QUALITIES = [82, 65, 45] as const;

/** Same members as the Prisma `AssetMime` enum. */
export type DetectedMime = "PDF" | "JPEG" | "PNG" | "WEBP";

export type PreparedAsset = { mime: DetectedMime; bytes: Uint8Array<ArrayBuffer> };

export type AssetResult =
  | { ok: true; asset: PreparedAsset }
  | { ok: false; status: 413 | 415 | 422; code: string; message: string };

const SHARP_FORMATS: Record<string, DetectedMime> = { jpeg: "JPEG", png: "PNG", webp: "WEBP" };

function hasBytes(bytes: Uint8Array, offset: number, expected: readonly number[]) {
  return expected.every((byte, index) => bytes[offset + index] === byte);
}

/** Looks only at the leading bytes; file names and declared types are ignored. */
export function detectMime(bytes: Uint8Array): DetectedMime | null {
  if (hasBytes(bytes, 0, [0x25, 0x50, 0x44, 0x46, 0x2d])) return "PDF";
  if (hasBytes(bytes, 0, [0xff, 0xd8, 0xff])) return "JPEG";
  if (hasBytes(bytes, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "PNG";
  if (
    hasBytes(bytes, 0, [0x52, 0x49, 0x46, 0x46]) &&
    hasBytes(bytes, 8, [0x57, 0x45, 0x42, 0x50])
  ) {
    return "WEBP";
  }
  return null;
}

const tooLarge = (): AssetResult => ({
  ok: false,
  status: 413,
  code: "file_too_large",
  message: "Dosya en fazla 4 MB olabilir.",
});

/** Lab reports: the PDF is stored as uploaded and only ever served as a download. */
export function prepareLabPdf(bytes: Uint8Array<ArrayBuffer>): AssetResult {
  if (bytes.byteLength > MAX_ASSET_BYTES) return tooLarge();
  if (detectMime(bytes) !== "PDF") {
    return {
      ok: false,
      status: 415,
      code: "unsupported_file",
      message: "Laboratuvar raporu PDF olmalı.",
    };
  }
  return { ok: true, asset: { mime: "PDF", bytes } };
}

/**
 * Pot photos: decoded, auto-oriented, scaled down and written again as WebP.
 * sharp drops EXIF (including GPS) unless asked to keep it.
 */
export async function preparePotImage(bytes: Uint8Array<ArrayBuffer>): Promise<AssetResult> {
  if (bytes.byteLength > MAX_ASSET_BYTES) return tooLarge();
  const detected = detectMime(bytes);
  if (detected === null || detected === "PDF") {
    return {
      ok: false,
      status: 415,
      code: "unsupported_file",
      message: "Fotoğraf JPEG, PNG veya WebP olmalı.",
    };
  }

  try {
    const source = sharp(bytes, { limitInputPixels: MAX_INPUT_PIXELS, failOn: "warning" });
    const { format } = await source.metadata();
    if (SHARP_FORMATS[format ?? ""] !== detected) throw new Error("format mismatch");

    const oriented = source.rotate().resize({
      width: MAX_EDGE_PX,
      height: MAX_EDGE_PX,
      fit: "inside",
      withoutEnlargement: true,
    });

    for (const quality of WEBP_QUALITIES) {
      const output = await oriented.clone().webp({ quality }).timeout({ seconds: 10 }).toBuffer();
      if (output.byteLength <= MAX_ASSET_BYTES) {
        return { ok: true, asset: { mime: "WEBP", bytes: new Uint8Array(output) } };
      }
    }
    return tooLarge();
  } catch {
    return {
      ok: false,
      status: 422,
      code: "invalid_image",
      message: "Fotoğraf okunamadı ya da çözünürlüğü çok yüksek.",
    };
  }
}
