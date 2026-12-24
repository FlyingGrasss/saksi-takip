import { guardedChange, type RecordContext } from "@/lib/experiment/phase3-http";
import { journalDeleteSchema, taskUpdateSchema } from "@/lib/journal/contracts";
import { deleteTask, updateTask } from "@/lib/journal/journal";

const scope = "api/journal-tasks/[id]";

/** Edits, ticks and unticks a task; no measurement is ever created here. */
export function PATCH(request: Request, context: RecordContext): Promise<Response> {
  return guardedChange(request, context, { scope, schema: taskUpdateSchema, run: updateTask });
}

export function DELETE(request: Request, context: RecordContext): Promise<Response> {
  return guardedChange(request, context, {
    scope,
    schema: journalDeleteSchema,
    run: (prisma, id, input) => deleteTask(prisma, id, input.expectedVersion),
  });
}
