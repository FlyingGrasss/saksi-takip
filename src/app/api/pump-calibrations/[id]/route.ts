import { deleteCalibration, updateCalibration } from "@/lib/watering/calibrations";
import { calibrationUpdateSchema } from "@/lib/watering/contracts";
import { handleDelete, handleUpdate, type RecordContext } from "@/lib/watering/handlers";

const SCOPE = "api/pump-calibrations/[id]";

export function PATCH(request: Request, context: RecordContext): Promise<Response> {
  return handleUpdate(request, context, SCOPE, calibrationUpdateSchema, updateCalibration);
}

export function DELETE(request: Request, context: RecordContext): Promise<Response> {
  return handleDelete(request, context, SCOPE, deleteCalibration);
}
