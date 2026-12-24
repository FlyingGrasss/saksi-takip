import { trialCreateSchema } from "@/lib/calibration/contracts";
import { createTrial } from "@/lib/calibration/trials";
import { guardedCreate } from "@/lib/experiment/phase3-http";

/** Stores a finished trial. It changes no reading and never reaches the device. */
export function POST(request: Request): Promise<Response> {
  return guardedCreate(request, {
    scope: "api/calibration-trials",
    schema: trialCreateSchema,
    run: createTrial,
  });
}
