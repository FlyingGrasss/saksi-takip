export const MAX_MULTIPART_BYTES = 4_128_000;
export const MAX_FILE_BYTES = 4_000_000;
export const MAX_METADATA_BYTES = 120_000;

export type BodyFailure = {
  ok: false;
  status: 400 | 413 | 415;
  code: "invalid_payload" | "payload_too_large" | "unsupported_media_type";
  message: string;
};

export type BodyResult<T> = { ok: true; value: T } | BodyFailure;

export type MultipartBody = {
  metadata: unknown;
  /** Untrusted bytes: pass them through assets.ts before storing. */
  file: Uint8Array<ArrayBuffer> | null;
};

const invalid = (message: string): BodyFailure => ({
  ok: false,
  status: 400,
  code: "invalid_payload",
  message,
});

const tooLarge = (message = "Gönderilen veri çok büyük."): BodyFailure => ({
  ok: false,
  status: 413,
  code: "payload_too_large",
  message,
});

const unsupported = (): BodyFailure => ({
  ok: false,
  status: 415,
  code: "unsupported_media_type",
  message: "İstek türü desteklenmiyor.",
});

function mediaType(request: Request) {
  return request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
}

/** Counts bytes as they arrive, so a missing or false Content-Length cannot help. */
async function readBounded(
  request: Request,
  limit: number,
): Promise<BodyResult<Uint8Array<ArrayBuffer>>> {
  if (Number(request.headers.get("content-length")) > limit) return tooLarge();
  if (!request.body) return invalid("İstek gövdesi boş.");

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) {
        void reader.cancel().catch(() => undefined);
        return tooLarge();
      }
      chunks.push(value);
    }
  } catch {
    return invalid("İstek gövdesi okunamadı.");
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, value: bytes };
}

function parseJson(text: string): BodyResult<unknown> {
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return invalid("Gönderilen veri geçerli JSON değil.");
  }
}

export async function readJsonBody(
  request: Request,
  limitBytes: number,
): Promise<BodyResult<unknown>> {
  if (mediaType(request) !== "application/json") return unsupported();
  const body = await readBounded(request, limitBytes);
  if (!body.ok) return body;

  try {
    return parseJson(new TextDecoder("utf-8", { fatal: true }).decode(body.value));
  } catch {
    return invalid("Gönderilen veri geçerli UTF-8 değil.");
  }
}

/**
 * Accepts exactly one text part named "metadata" holding JSON and at most one
 * file part named "file". Any other or repeated part is rejected.
 */
export async function readMultipartBody(request: Request): Promise<BodyResult<MultipartBody>> {
  if (mediaType(request) !== "multipart/form-data") return unsupported();
  const body = await readBounded(request, MAX_MULTIPART_BYTES);
  if (!body.ok) return body;

  let form: FormData;
  try {
    form = await new Response(body.value, {
      headers: { "Content-Type": request.headers.get("content-type") ?? "" },
    }).formData();
  } catch {
    return invalid("Form verisi okunamadı.");
  }

  let metadataText: string | null = null;
  let upload: File | null = null;

  for (const [name, value] of form.entries()) {
    if (name === "metadata" && typeof value === "string" && metadataText === null) {
      metadataText = value;
    } else if (name === "file" && typeof value !== "string" && upload === null) {
      upload = value;
    } else {
      return invalid("Formda beklenmeyen bir alan var.");
    }
  }

  if (metadataText === null) return invalid("Form bilgileri eksik.");
  if (new TextEncoder().encode(metadataText).byteLength > MAX_METADATA_BYTES) return tooLarge();
  const metadata = parseJson(metadataText);
  if (!metadata.ok) return metadata;

  // Browsers submit an unnamed, empty file when no file was chosen.
  if (!upload || (upload.size === 0 && upload.name === "")) {
    return { ok: true, value: { metadata: metadata.value, file: null } };
  }
  if (upload.size === 0) return invalid("Seçilen dosya boş.");
  if (upload.size > MAX_FILE_BYTES) return tooLarge("Dosya en fazla 4 MB olabilir.");

  const file = new Uint8Array(await upload.arrayBuffer());
  return { ok: true, value: { metadata: metadata.value, file } };
}
