import { cookies } from "next/headers";
import { getEditorConfig, requireEditorRequest } from "@/lib/editor/guard";
import { jsonResponse } from "@/lib/http";

// Uses the session guard without the live-mode check: logout works in demo too.
export async function POST(request: Request): Promise<Response> {
  const guard = await requireEditorRequest(request);
  if (!guard.ok) return guard.response;

  const cookie = getEditorConfig()?.cookie;
  if (cookie) {
    // Browsers only accept a __Host- cookie, even an expired one, with the same
    // Secure and Path attributes, so this overwrites it instead of deleting it.
    const store = await cookies();
    store.set(cookie.name, "", { ...cookie.options, maxAge: 0 });
  }
  return jsonResponse({ ok: true });
}
