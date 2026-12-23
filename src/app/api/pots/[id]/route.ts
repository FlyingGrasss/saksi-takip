import { requireEditorWrite } from "@/lib/editor/guard";
import { preparePotImage, type PreparedAsset } from "@/lib/experiment/assets";
import { readMultipartBody } from "@/lib/experiment/body";
import { potUpdateSchema } from "@/lib/experiment/contracts";
import {
  conflictResponse,
  databaseErrorResponse,
  fieldErrors,
  invalidResponse,
  missingResponse,
  parsePotId,
  potParseOptions,
} from "@/lib/experiment/pots";
import { updatePot } from "@/lib/experiment/write";
import { jsonError, jsonResponse } from "@/lib/http";

/** Body and photo checks share one wording for size and type problems. */
function uploadError(failure: { status: number; code: string; message: string }): Response {
  if (failure.status === 413) {
    return jsonError("file_too_large", "Dosya en fazla 4 MB olabilir.", 413);
  }
  if (failure.status === 415) {
    return jsonError("unsupported_file", "Bu dosya türü desteklenmiyor.", 415);
  }
  return jsonError(failure.code, failure.message, failure.status);
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const guard = await requireEditorWrite(request);
  if (!guard.ok) return guard.response;

  const id = parsePotId((await params).id);
  if (id === null) return missingResponse();

  const body = await readMultipartBody(request);
  if (!body.ok) return uploadError(body);

  const parsed = potUpdateSchema.safeParse(body.value.metadata, potParseOptions);
  if (!parsed.success) return invalidResponse(fieldErrors(parsed.error.issues));

  let photo: PreparedAsset | null = null;
  if (body.value.file) {
    const prepared = await preparePotImage(body.value.file);
    if (!prepared.ok) {
      return prepared.status === 422
        ? invalidResponse({ file: prepared.message })
        : uploadError(prepared);
    }
    photo = prepared.asset;
  }

  try {
    const { prisma } = await import("@/lib/db");
    const result = await updatePot(prisma, id, parsed.data, photo);
    if (result.status === "ok") return jsonResponse({ ok: true });
    if (result.status === "number_taken") {
      const message = "Bu saksı numarası kullanılıyor.";
      return jsonError("number_taken", message, 409, { fieldErrors: { number: message } });
    }
    const pot = await prisma.pot.findUnique({ where: { id }, select: { id: true } });
    return pot ? conflictResponse() : missingResponse();
  } catch (error) {
    return databaseErrorResponse("api/pots", error);
  }
}
