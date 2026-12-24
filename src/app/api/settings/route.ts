import { guardedChange } from "@/lib/experiment/phase3-http";
import { settingsUpdateSchema } from "@/lib/settings/contracts";
import { updateExperimentSettings } from "@/lib/settings/store";

export function PATCH(request: Request): Promise<Response> {
  return guardedChange(request, null, {
    scope: "api/settings",
    schema: settingsUpdateSchema,
    run: (prisma, _id, input) => updateExperimentSettings(prisma, input),
  });
}
