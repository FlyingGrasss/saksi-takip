import { requireEditorWrite } from "@/lib/editor/guard";
import { readJsonBody } from "@/lib/experiment/body";
import { weightCreateSchema } from "@/lib/experiment/contracts";
import {
  databaseErrorResponse,
  fieldErrors,
  invalidResponse,
  missingResponse,
  parsePotId,
  potParseOptions,
  safeErrorCode,
} from "@/lib/experiment/pots";
import { MAX_WEIGHT_BODY_BYTES } from "@/lib/experiment/weights";
import { createWeightEntry } from "@/lib/experiment/write";
import { jsonError, jsonResponse } from "@/lib/http";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const guard = await requireEditorWrite(request);
  if (!guard.ok) return guard.response;

  const potId = parsePotId((await params).id);
  if (potId === null) return missingResponse();

  const body = await readJsonBody(request, MAX_WEIGHT_BODY_BYTES);
  if (!body.ok) return jsonError(body.code, body.message, body.status);

  const parsed = weightCreateSchema.safeParse(body.value, potParseOptions);
  if (!parsed.success) return invalidResponse(fieldErrors(parsed.error.issues));
  if (parsed.data.potId !== potId) return missingResponse();

  try {
    const { prisma } = await import("@/lib/db");
    const result = await createWeightEntry(prisma, parsed.data);
    if (result.status === "conflict") {
      return jsonError("conflict", "İlk gönderdiğiniz kayıt eklendi ve listede.", 409);
    }
    // A replay means an earlier attempt was stored but its response was lost.
    return jsonResponse({ ok: true, id: result.id }, {
      status: result.status === "created" ? 201 : 200,
    });
  } catch (error) {
    // Foreign key violation: the pot row does not exist.
    if (safeErrorCode(error) === "P2003") return missingResponse();
    return databaseErrorResponse("api/pots/weights", error);
  }
}
