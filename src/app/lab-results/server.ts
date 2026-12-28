import "server-only";

import { after } from "next/server";
import type { z } from "zod";
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { prepareLabPdf, type PreparedAsset } from "@/lib/experiment/assets";
import { readMultipartBody } from "@/lib/experiment/body";
import { publicInterpretation, refreshInterpretation } from "@/lib/experiment/interpretation";
import {
  EMPTY_LAB_MESSAGE,
  LAB_PAGE_SIZE,
  issueFields,
  labListWhere,
  toLabPage,
  toLabResultDto,
  type LabCursor,
  type LabSample,
} from "@/lib/experiment/lab";
import { jsonError } from "@/lib/http";

// Asset bytes must never be selected here.
const LIST_SELECT = {
  id: true,
  potId: true,
  laboratoryName: true,
  analysisDate: true,
  version: true,
  createdAt: true,
  updatedAt: true,
  parameters: {
    select: {
      key: true,
      customLabel: true,
      numericValue: true,
      textValue: true,
      unit: true,
      method: true,
    },
  },
  asset: { select: { id: true, mime: true } },
} satisfies Prisma.LabResultSelect;

/** Only the error code or class: messages can contain hosts and row values. */
export function logLabError(scope: string, error: unknown) {
  const code = error instanceof Error && "code" in error ? error.code : undefined;
  console.error(`[lab-results] ${scope} failed`, {
    error: error instanceof Error ? error.name : typeof error,
    code: typeof code === "string" ? code : undefined,
  });
}

/** Writes the AI comment after the response, so a slow or failed call never affects the save. */
export function scheduleInterpretation(prisma: PrismaClient, id: string) {
  after(async () => {
    try {
      await refreshInterpretation(prisma, id);
    } catch (error) {
      logLabError("interpretation", error);
    }
  });
}

/** Throws on a database failure, so the error boundary shows instead of an empty list. */
export async function listLabResults(sample: LabSample | null, cursor: LabCursor | null) {
  try {
    const { prisma } = await import("@/lib/db");
    const rows = await prisma.labResult.findMany({
      where: labListWhere(sample, cursor),
      orderBy: [{ analysisDate: "desc" }, { id: "desc" }],
      take: LAB_PAGE_SIZE + 1,
      select: {
        ...LIST_SELECT,
        interpretation: { select: { inputHash: true, text: true, publishedAt: true } },
      },
    });
    const results = rows.map(toLabResultDto);
    const interpretations = new Map(
      results.map((result, index) => [
        result.id,
        publicInterpretation(result.parameters, rows[index].interpretation),
      ]),
    );
    return { ...toLabPage(results), interpretations };
  } catch (error) {
    logLabError("list", error);
    throw new Error("Lab results could not be loaded");
  }
}

/** For the pot labels only. */
export async function listPotNames() {
  try {
    const { prisma } = await import("@/lib/db");
    return await prisma.pot.findMany({ select: { id: true, number: true, name: true } });
  } catch (error) {
    logLabError("pot names", error);
    throw new Error("Pot names could not be loaded");
  }
}

export async function findLabResult(prisma: PrismaClient, id: string) {
  const row = await prisma.labResult.findUnique({ where: { id }, select: LIST_SELECT });
  return row ? toLabResultDto(row) : null;
}

export const conflict = () =>
  jsonError("conflict", "Kayıt değişti. Yenileyip tekrar deneyin.", 409);
export const notFound = () => jsonError("not_found", "Kayıt bulunamadı.", 404);
export const unavailable = () =>
  jsonError("unavailable", "Şu anda kaydedilemiyor. Tekrar deneyin.", 503);

export function invalidFields(fields: Record<string, string>) {
  return jsonError("invalid_fields", "Formdaki hataları düzeltin.", 422, { fields });
}

export const emptyResult = () => invalidFields({ form: EMPTY_LAB_MESSAGE });

type LabFile = { upload: Uint8Array; asset: PreparedAsset };
type LabRequest<T> =
  | { ok: true; input: T; file: LabFile | null }
  | { ok: false; response: Response };

function fileFailure(status: 413 | 415): Response {
  const message =
    status === 413 ? "Dosya en fazla 4 MB olabilir." : "Bu dosya türü desteklenmiyor.";
  const code = status === 413 ? "file_too_large" : "unsupported_file";
  return jsonError(code, message, status, { fields: { file: message } });
}

/** Reads and validates a multipart write. Call `requireEditorWrite` first. */
export async function readLabRequest<T>(
  request: Request,
  schema: z.ZodType<T>,
): Promise<LabRequest<T>> {
  const body = await readMultipartBody(request);
  if (!body.ok) {
    const response =
      body.status === 400 ? jsonError(body.code, body.message, 400) : fileFailure(body.status);
    return { ok: false, response };
  }

  const parsed = schema.safeParse(body.value.metadata);
  if (!parsed.success) {
    return { ok: false, response: invalidFields(issueFields(parsed.error.issues)) };
  }

  const upload = body.value.file;
  if (!upload) return { ok: true, input: parsed.data, file: null };

  const pdf = prepareLabPdf(upload);
  if (!pdf.ok) {
    const response =
      pdf.status === 422 ? invalidFields({ file: pdf.message }) : fileFailure(pdf.status);
    return { ok: false, response };
  }
  return { ok: true, input: parsed.data, file: { upload, asset: pdf.asset } };
}
