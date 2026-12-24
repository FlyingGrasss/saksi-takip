import { trialUpdateSchema } from "@/lib/calibration/contracts";
import { deleteTrial, updateTrial } from "@/lib/calibration/trials";
import { deleteSchema } from "@/lib/experiment/contracts";
import { guardedChange, type RecordContext } from "@/lib/experiment/phase3-http";

const scope = "api/calibration-trials/[id]";

export function PATCH(request: Request, context: RecordContext): Promise<Response> {
  return guardedChange(request, context, { scope, schema: trialUpdateSchema, run: updateTrial });
}

export function DELETE(request: Request, context: RecordContext): Promise<Response> {
  return guardedChange(request, context, {
    scope,
    schema: deleteSchema,
    run: (prisma, id, input) => deleteTrial(prisma, id, input.expectedVersion),
  });
}
