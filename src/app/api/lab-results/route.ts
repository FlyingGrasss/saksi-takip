import {
  conflict,
  emptyResult,
  logLabError,
  readLabRequest,
  scheduleInterpretation,
  unavailable,
} from "@/app/lab-results/server";
import { requireEditorWrite } from "@/lib/editor/guard";
import { labCreateSchema } from "@/lib/experiment/contracts";
import { createLabResult } from "@/lib/experiment/write";
import { jsonResponse } from "@/lib/http";

/** Leaves room for the AI comment, which runs after the response. */
export const maxDuration = 60;

export async function POST(request: Request): Promise<Response> {
  const guard = await requireEditorWrite(request);
  if (!guard.ok) return guard.response;

  const body = await readLabRequest(request, labCreateSchema);
  if (!body.ok) return body.response;
  if (body.input.parameters.length === 0 && !body.file) return emptyResult();

  try {
    const { prisma } = await import("@/lib/db");
    const result = await createLabResult(prisma, body.input, body.file);
    if (result.status === "conflict") return conflict();
    scheduleInterpretation(prisma, result.id);
    return jsonResponse({ id: result.id }, { status: result.status === "created" ? 201 : 200 });
  } catch (error) {
    logLabError("create", error);
    return unavailable();
  }
}
