import { z } from "zod";
import type { PrismaClient } from "@/generated/prisma/client";
import { requireEditorWrite } from "@/lib/editor/guard";
import { readJsonBody } from "@/lib/experiment/body";
import { deleteSchema } from "@/lib/experiment/contracts";
import {
  conflictResponse,
  databaseErrorResponse,
  fieldErrors,
  invalidResponse,
  missingResponse,
  potParseOptions,
  safeErrorCode,
} from "@/lib/experiment/pots";
import type { CreateResult } from "@/lib/experiment/write";
import { jsonError, jsonResponse } from "@/lib/http";
import { MAX_RECORD_BODY_BYTES, type RecordChangeResult } from "./waterings";

// Server only: the request handling shared by waterings and pump calibrations.
// The session is always checked before the body is read.

type Parsed<T> = { ok: true; data: T } | { ok: false; response: Response };

async function readInput<S extends z.ZodType>(
  request: Request,
  schema: S,
): Promise<Parsed<z.output<S>>> {
  const body = await readJsonBody(request, MAX_RECORD_BODY_BYTES);
  if (!body.ok) return { ok: false, response: jsonError(body.code, body.message, body.status) };
  const parsed = schema.safeParse(body.value, potParseOptions);
  return parsed.success
    ? { ok: true, data: parsed.data }
    : { ok: false, response: invalidResponse(fieldErrors(parsed.error.issues)) };
}

export async function handleCreate<S extends z.ZodType>(
  request: Request,
  scope: string,
  schema: S,
  create: (prisma: PrismaClient, input: z.output<S>) => Promise<CreateResult>,
): Promise<Response> {
  const guard = await requireEditorWrite(request);
  if (!guard.ok) return guard.response;

  const input = await readInput(request, schema);
  if (!input.ok) return input.response;

  try {
    const { prisma } = await import("@/lib/db");
    const result = await create(prisma, input.data);
    if (result.status === "conflict") {
      return jsonError("conflict", "Bu işlem daha önce kaydedilmiş. Sayfayı yenileyip listeyi kontrol edin.", 409);
    }
    // A replay means an earlier attempt was stored but its response was lost.
    return jsonResponse(
      { ok: true, id: result.id },
      { status: result.status === "created" ? 201 : 200 },
    );
  } catch (error) {
    // Foreign key violation: the pot row does not exist.
    if (safeErrorCode(error) === "P2003") return missingResponse();
    return databaseErrorResponse(scope, error);
  }
}

export type RecordContext = { params: Promise<{ id: string }> };

async function handleChange<S extends z.ZodType>(
  request: Request,
  context: RecordContext,
  scope: string,
  schema: S,
  change: (prisma: PrismaClient, id: string, input: z.output<S>) => Promise<RecordChangeResult>,
): Promise<Response> {
  const guard = await requireEditorWrite(request);
  if (!guard.ok) return guard.response;

  const id = z.uuid().toLowerCase().safeParse((await context.params).id);
  if (!id.success) return missingResponse();

  const input = await readInput(request, schema);
  if (!input.ok) return input.response;

  try {
    const { prisma } = await import("@/lib/db");
    const { status } = await change(prisma, id.data, input.data);
    if (status === "missing") return missingResponse();
    return status === "conflict" ? conflictResponse() : jsonResponse({ ok: true });
  } catch (error) {
    if (safeErrorCode(error) === "P2003") return missingResponse();
    return databaseErrorResponse(scope, error);
  }
}

export const handleUpdate = handleChange;

export function handleDelete(
  request: Request,
  context: RecordContext,
  scope: string,
  remove: (prisma: PrismaClient, id: string, version: number) => Promise<RecordChangeResult>,
): Promise<Response> {
  return handleChange(request, context, scope, deleteSchema, (prisma, id, input) =>
    remove(prisma, id, input.expectedVersion),
  );
}
