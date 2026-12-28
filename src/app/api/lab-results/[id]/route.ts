import { z } from "zod";
import {
  conflict,
  emptyResult,
  findLabResult,
  invalidFields,
  logLabError,
  notFound,
  readLabRequest,
  scheduleInterpretation,
  unavailable,
} from "@/app/lab-results/server";
import type { PrismaClient } from "@/generated/prisma/client";
import { requireEditorWrite } from "@/lib/editor/guard";
import { readJsonBody } from "@/lib/experiment/body";
import { deleteSchema, labUpdateSchema } from "@/lib/experiment/contracts";
import { issueFields } from "@/lib/experiment/lab";
import { deleteLabResult, updateLabResult, type ChangeResult } from "@/lib/experiment/write";
import { jsonError, jsonResponse } from "@/lib/http";
import { resolveViewMode } from "@/lib/view-mode";

/** Leaves room for the AI comment, which runs after the response. */
export const maxDuration = 60;

type Context = { params: Promise<{ id: string }> };

const MAX_DELETE_BYTES = 1_000;

async function readId(context: Context): Promise<string | null> {
  const id = z.uuid().toLowerCase().safeParse((await context.params).id);
  return id.success ? id.data : null;
}

async function changeResponse(prisma: PrismaClient, id: string, result: ChangeResult) {
  if (result.status === "ok") return jsonResponse({ ok: true });
  const row = await prisma.labResult.findUnique({ where: { id }, select: { id: true } });
  return row ? conflict() : notFound();
}

/** Same public data as the list; lets an open form load the current record. */
export async function GET(_request: Request, context: Context): Promise<Response> {
  const id = await readId(context);
  if (!id || (await resolveViewMode()) === "demo") return notFound();

  try {
    const { prisma } = await import("@/lib/db");
    const result = await findLabResult(prisma, id);
    return result ? jsonResponse({ result }) : notFound();
  } catch (error) {
    logLabError("read", error);
    return jsonError("unavailable", "Şu anda yüklenemiyor. Tekrar deneyin.", 503);
  }
}

export async function PATCH(request: Request, context: Context): Promise<Response> {
  const guard = await requireEditorWrite(request);
  if (!guard.ok) return guard.response;

  const id = await readId(context);
  if (!id) return notFound();

  const body = await readLabRequest(request, labUpdateSchema);
  if (!body.ok) return body.response;
  const { input, file } = body;

  try {
    const { prisma } = await import("@/lib/db");

    if (input.parameters.length === 0 && !file) {
      if (input.removeAsset) return emptyResult();
      // Every PDF change bumps the version, so the conditional update below
      // also protects this answer against a parallel edit.
      const current = await prisma.labResult.findUnique({
        where: { id },
        select: { version: true, asset: { select: { id: true } } },
      });
      if (!current) return notFound();
      if (current.version !== input.expectedVersion) return conflict();
      if (!current.asset) return emptyResult();
    }

    const result = await updateLabResult(prisma, id, input, file?.asset ?? null);
    if (result.status === "ok") scheduleInterpretation(prisma, id);
    return await changeResponse(prisma, id, result);
  } catch (error) {
    logLabError("update", error);
    return unavailable();
  }
}

export async function DELETE(request: Request, context: Context): Promise<Response> {
  const guard = await requireEditorWrite(request);
  if (!guard.ok) return guard.response;

  const id = await readId(context);
  if (!id) return notFound();

  const body = await readJsonBody(request, MAX_DELETE_BYTES);
  if (!body.ok) return jsonError(body.code, body.message, body.status);
  const input = deleteSchema.safeParse(body.value);
  if (!input.success) return invalidFields(issueFields(input.error.issues));

  try {
    const { prisma } = await import("@/lib/db");
    const result = await deleteLabResult(prisma, id, input.data.expectedVersion);
    return await changeResponse(prisma, id, result);
  } catch (error) {
    logLabError("delete", error);
    return unavailable();
  }
}
