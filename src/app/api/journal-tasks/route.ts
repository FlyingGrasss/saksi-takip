import { guardedCreate } from "@/lib/experiment/phase3-http";
import { taskCreateSchema } from "@/lib/journal/contracts";
import { createTask } from "@/lib/journal/journal";

export function POST(request: Request): Promise<Response> {
  return guardedCreate(request, {
    scope: "api/journal-tasks",
    schema: taskCreateSchema,
    run: createTask,
  });
}
