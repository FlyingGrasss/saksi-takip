import { guardedCreate } from "@/lib/experiment/phase3-http";
import { entryCreateSchema } from "@/lib/journal/contracts";
import { createEntry } from "@/lib/journal/journal";

export function POST(request: Request): Promise<Response> {
  return guardedCreate(request, {
    scope: "api/journal-entries",
    schema: entryCreateSchema,
    run: createEntry,
  });
}
