import { guardedChange, type RecordContext } from "@/lib/experiment/phase3-http";
import { entryUpdateSchema, journalDeleteSchema } from "@/lib/journal/contracts";
import { deleteEntry, updateEntry } from "@/lib/journal/journal";

const scope = "api/journal-entries/[id]";

export function PATCH(request: Request, context: RecordContext): Promise<Response> {
  return guardedChange(request, context, { scope, schema: entryUpdateSchema, run: updateEntry });
}

export function DELETE(request: Request, context: RecordContext): Promise<Response> {
  return guardedChange(request, context, {
    scope,
    schema: journalDeleteSchema,
    run: (prisma, id, input) => deleteEntry(prisma, id, input.expectedVersion),
  });
}
