import { wateringUpdateSchema } from "@/lib/watering/contracts";
import { handleDelete, handleUpdate, type RecordContext } from "@/lib/watering/handlers";
import { deleteWatering, updateWatering } from "@/lib/watering/waterings";

const SCOPE = "api/waterings/[id]";

export function PATCH(request: Request, context: RecordContext): Promise<Response> {
  return handleUpdate(request, context, SCOPE, wateringUpdateSchema, updateWatering);
}

export function DELETE(request: Request, context: RecordContext): Promise<Response> {
  return handleDelete(request, context, SCOPE, deleteWatering);
}
