import { electrodeUpdateSchema } from "@/lib/electrodes/contracts";
import { deleteElectrode, updateElectrode } from "@/lib/electrodes/electrodes";
import { deleteSchema } from "@/lib/experiment/contracts";
import { guardedChange, type RecordContext } from "@/lib/experiment/phase3-http";

const SCOPE = "api/electrodes/[id]";

export function PATCH(request: Request, context: RecordContext): Promise<Response> {
  return guardedChange(request, context, {
    scope: SCOPE,
    schema: electrodeUpdateSchema,
    run: updateElectrode,
  });
}

export function DELETE(request: Request, context: RecordContext): Promise<Response> {
  return guardedChange(request, context, {
    scope: SCOPE,
    schema: deleteSchema,
    run: (prisma, id, { expectedVersion }) => deleteElectrode(prisma, id, expectedVersion),
  });
}
