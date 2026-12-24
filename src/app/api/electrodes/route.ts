import { electrodeCreateSchema } from "@/lib/electrodes/contracts";
import { createElectrode } from "@/lib/electrodes/electrodes";
import { guardedCreate } from "@/lib/experiment/phase3-http";

/** Adds an electrode; with `replacesId` it also closes the one it replaces. */
export function POST(request: Request): Promise<Response> {
  return guardedCreate(request, {
    scope: "api/electrodes",
    schema: electrodeCreateSchema,
    run: createElectrode,
  });
}
