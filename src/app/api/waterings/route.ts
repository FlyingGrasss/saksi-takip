import { wateringCreateSchema } from "@/lib/watering/contracts";
import { handleCreate } from "@/lib/watering/handlers";
import { createWatering } from "@/lib/watering/waterings";

/** Stores a watering that already happened. It never reaches the device. */
export function POST(request: Request): Promise<Response> {
  return handleCreate(request, "api/waterings", wateringCreateSchema, createWatering);
}
