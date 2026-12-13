import { methodNotAllowed } from "@/lib/http";
import { handleIngest } from "@/lib/ingest";

// `cacheComponents` is disabled in next.config.ts. This POST handler runs
// dynamically at request time on the default Node.js runtime; request-time
// route handlers and POST requests are never cached.
export async function POST(request: Request): Promise<Response> {
  return handleIngest(request);
}

export function GET(): Response {
  return methodNotAllowed("POST");
}

export function HEAD(): Response {
  return methodNotAllowed("POST");
}

export function PUT(): Response {
  return methodNotAllowed("POST");
}

export function PATCH(): Response {
  return methodNotAllowed("POST");
}

export function DELETE(): Response {
  return methodNotAllowed("POST");
}

export function OPTIONS(): Response {
  return methodNotAllowed("POST");
}
