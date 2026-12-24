import { z } from "zod";
import { preparePotImage } from "@/lib/experiment/assets";
import { guardedUpload } from "@/lib/experiment/phase3-http";
import { addPhoto, photoOwnerSchema } from "@/lib/experiment/photos";

const createSchema = z.strictObject({
  id: z.uuid().toLowerCase(),
  owner: photoOwnerSchema,
  expectedVersion: z.int().min(1).max(2_147_483_647),
});

/** Adds one photo to an electrode or a journal entry. */
export function POST(request: Request): Promise<Response> {
  return guardedUpload(request, {
    scope: "api/experiment-assets",
    schema: createSchema,
    run: async (prisma, input, file) => {
      const fileError = (message: string, code: string, httpStatus: 413 | 415 | 422) =>
        ({ status: "rejected", code, message, httpStatus, fieldErrors: { file: message } }) as const;

      if (!file) return fileError("Bir fotoğraf seçin.", "validation_failed", 422);
      const prepared = await preparePotImage(file);
      if (!prepared.ok) return fileError(prepared.message, prepared.code, prepared.status);

      const result = await addPhoto(prisma, { ...input, upload: file, asset: prepared.asset });
      if (result.status === "slots_full") {
        return {
          status: "rejected",
          code: "photo_slots_full",
          message: "Bir kayda en fazla 3 fotoğraf eklenebilir.",
          httpStatus: 409,
        };
      }
      if (result.status === "quota_full") {
        return {
          status: "rejected",
          code: "photo_quota_full",
          message: "Fotoğraf alanı doldu. Yer açmak için eski bir fotoğrafı kaldırın.",
          httpStatus: 409,
        };
      }
      return result.status === "created" || result.status === "replayed"
        ? result
        : { status: result.status };
    },
  });
}
