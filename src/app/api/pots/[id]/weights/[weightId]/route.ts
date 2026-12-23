import { z } from "zod";
import { requireEditorWrite } from "@/lib/editor/guard";
import { readJsonBody } from "@/lib/experiment/body";
import { deleteSchema, weightUpdateSchema } from "@/lib/experiment/contracts";
import {
  conflictResponse,
  databaseErrorResponse,
  fieldErrors,
  invalidResponse,
  missingResponse,
  parsePotId,
  potParseOptions,
} from "@/lib/experiment/pots";
import {
  MAX_WEIGHT_BODY_BYTES,
  deletePotWeight,
  updatePotWeight,
  type ScopedChangeResult,
} from "@/lib/experiment/weights";
import { jsonError, jsonResponse } from "@/lib/http";

type Context = { params: Promise<{ id: string; weightId: string }> };

async function readIds({ params }: Context) {
  const { id, weightId } = await params;
  const potId = parsePotId(id);
  const parsed = z.uuid().toLowerCase().safeParse(weightId);
  return potId !== null && parsed.success ? { potId, weightId: parsed.data } : null;
}

function changeResponse({ status }: ScopedChangeResult): Response {
  if (status === "missing") return missingResponse();
  return status === "conflict" ? conflictResponse() : jsonResponse({ ok: true });
}

export async function PATCH(request: Request, context: Context): Promise<Response> {
  const guard = await requireEditorWrite(request);
  if (!guard.ok) return guard.response;

  const ids = await readIds(context);
  if (!ids) return missingResponse();

  const body = await readJsonBody(request, MAX_WEIGHT_BODY_BYTES);
  if (!body.ok) return jsonError(body.code, body.message, body.status);
  const parsed = weightUpdateSchema.safeParse(body.value, potParseOptions);
  if (!parsed.success) return invalidResponse(fieldErrors(parsed.error.issues));

  try {
    const { prisma } = await import("@/lib/db");
    return changeResponse(await updatePotWeight(prisma, ids.potId, ids.weightId, parsed.data));
  } catch (error) {
    return databaseErrorResponse("api/pots/weights", error);
  }
}

export async function DELETE(request: Request, context: Context): Promise<Response> {
  const guard = await requireEditorWrite(request);
  if (!guard.ok) return guard.response;

  const ids = await readIds(context);
  if (!ids) return missingResponse();

  const body = await readJsonBody(request, MAX_WEIGHT_BODY_BYTES);
  if (!body.ok) return jsonError(body.code, body.message, body.status);
  const parsed = deleteSchema.safeParse(body.value, potParseOptions);
  if (!parsed.success) return invalidResponse(fieldErrors(parsed.error.issues));

  try {
    const { prisma } = await import("@/lib/db");
    return changeResponse(
      await deletePotWeight(prisma, ids.potId, ids.weightId, parsed.data.expectedVersion),
    );
  } catch (error) {
    return databaseErrorResponse("api/pots/weights", error);
  }
}
