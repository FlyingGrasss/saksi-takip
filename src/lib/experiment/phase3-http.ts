import { z } from "zod";
import type { PrismaClient } from "@/generated/prisma/client";
import { requireEditorWrite } from "@/lib/editor/guard";
import { jsonError, jsonResponse } from "@/lib/http";
import { readJsonBody, readMultipartBody, type BodyResult } from "./body";
import {
  conflictResponse,
  databaseErrorResponse,
  fieldErrors,
  invalidResponse,
  missingResponse,
  potParseOptions,
  safeErrorCode,
} from "./pots";
import type { CreateResult } from "./write";

// Server only: request handling for the trial, electrode, journal, settings and
// photo routes. The editor check always comes before the body is read.

const MAX_JSON_BYTES = 16 * 1024;

/** A refusal with its own Turkish text, for example a taken electrode position. */
export type Rejection = {
  status: "rejected";
  code: string;
  message: string;
  httpStatus: 409 | 413 | 415 | 422;
  fieldErrors?: Record<string, string>;
};

/** What a create may return; "stale" is a moved version of a parent record. */
export type CreateOutcome = CreateResult | { status: "missing" | "stale" } | Rejection;
/** What an update or delete may return. */
export type ChangeOutcome = { status: "ok" | "conflict" | "stale" | "missing" } | Rejection;

export type RecordContext = { params: Promise<{ id: string }> };

function outcomeResponse(outcome: CreateOutcome | ChangeOutcome, creating: boolean): Response {
  switch (outcome.status) {
    case "ok":
      return jsonResponse({ ok: true });
    case "created":
    case "replayed":
      return jsonResponse(
        { ok: true, id: outcome.id },
        { status: outcome.status === "created" ? 201 : 200 },
      );
    case "missing":
      return missingResponse();
    case "rejected":
      return jsonError(
        outcome.code,
        outcome.message,
        outcome.httpStatus,
        outcome.fieldErrors && { fieldErrors: outcome.fieldErrors },
      );
    case "conflict":
      if (creating) {
        return jsonError(
          "conflict",
          "Bu işlem daha önce kaydedilmiş. Sayfayı yenileyip listeyi kontrol edin.",
          409,
        );
      }
      return conflictResponse();
    case "stale":
      return conflictResponse();
  }
}

async function handle<B, S extends z.ZodType>(
  request: Request,
  options: {
    scope: string;
    schema: S;
    creating: boolean;
    params?: RecordContext["params"];
    read: () => Promise<BodyResult<B>>;
    metadata: (body: B) => unknown;
    run: (
      prisma: PrismaClient,
      input: z.output<S>,
      body: B,
      id: string,
    ) => Promise<CreateOutcome | ChangeOutcome>;
  },
): Promise<Response> {
  const guard = await requireEditorWrite(request);
  if (!guard.ok) return guard.response;

  let id = "";
  if (options.params) {
    const parsedId = z.uuid().toLowerCase().safeParse((await options.params).id);
    if (!parsedId.success) return missingResponse();
    id = parsedId.data;
  }

  const body = await options.read();
  if (!body.ok) return jsonError(body.code, body.message, body.status);
  const parsed = options.schema.safeParse(options.metadata(body.value), potParseOptions);
  if (!parsed.success) return invalidResponse(fieldErrors(parsed.error.issues));

  try {
    const { prisma } = await import("@/lib/db");
    return outcomeResponse(
      await options.run(prisma, parsed.data, body.value, id),
      options.creating,
    );
  } catch (error) {
    // Foreign key violation: the parent record does not exist.
    if (safeErrorCode(error) === "P2003") return missingResponse();
    return databaseErrorResponse(options.scope, error);
  }
}

type WriteOptions<S extends z.ZodType> = {
  /** Log label, for example "api/electrodes". */
  scope: string;
  /** Use z.strictObject, so unknown keys are rejected. */
  schema: S;
  maxBytes?: number;
};

/** POST with a JSON body: editor check, strict body, then `run`. */
export function guardedCreate<S extends z.ZodType>(
  request: Request,
  options: WriteOptions<S> & {
    run: (prisma: PrismaClient, input: z.output<S>) => Promise<CreateOutcome>;
  },
): Promise<Response> {
  return handle(request, {
    ...options,
    creating: true,
    read: () => readJsonBody(request, options.maxBytes ?? MAX_JSON_BYTES),
    metadata: (body) => body,
    run: (prisma, input) => options.run(prisma, input),
  });
}

/**
 * PATCH or DELETE with a JSON body. `context` carries the record's UUID from the
 * URL; pass null for a route without one, such as settings, and ignore `id`.
 */
export function guardedChange<S extends z.ZodType>(
  request: Request,
  context: RecordContext | null,
  options: WriteOptions<S> & {
    run: (prisma: PrismaClient, id: string, input: z.output<S>) => Promise<ChangeOutcome>;
  },
): Promise<Response> {
  return handle(request, {
    ...options,
    creating: false,
    params: context?.params,
    read: () => readJsonBody(request, options.maxBytes ?? MAX_JSON_BYTES),
    metadata: (body) => body,
    run: (prisma, input, _body, id) => options.run(prisma, id, input),
  });
}

/** POST with multipart "metadata" JSON and one optional "file" of untrusted bytes. */
export function guardedUpload<S extends z.ZodType>(
  request: Request,
  options: Omit<WriteOptions<S>, "maxBytes"> & {
    run: (
      prisma: PrismaClient,
      input: z.output<S>,
      file: Uint8Array<ArrayBuffer> | null,
    ) => Promise<CreateOutcome>;
  },
): Promise<Response> {
  return handle(request, {
    ...options,
    creating: true,
    read: () => readMultipartBody(request),
    metadata: (body) => body.metadata,
    run: (prisma, input, body) => options.run(prisma, input, body.file),
  });
}
