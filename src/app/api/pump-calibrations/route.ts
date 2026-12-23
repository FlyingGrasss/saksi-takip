import { createCalibration } from "@/lib/watering/calibrations";
import { calibrationCreateSchema } from "@/lib/watering/contracts";
import { handleCreate } from "@/lib/watering/handlers";

/** Stores a finished flow trial. It never reaches the device. */
export function POST(request: Request): Promise<Response> {
  return handleCreate(request, "api/pump-calibrations", calibrationCreateSchema, createCalibration);
}
