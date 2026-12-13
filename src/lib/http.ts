const NO_STORE = "no-store";

export function jsonError(
  code: string,
  message: string,
  status: number,
  extra?: Record<string, unknown>,
): Response {
  return Response.json(
    { code, message, ...extra },
    { status, headers: { "Cache-Control": NO_STORE } },
  );
}

export function jsonResponse(
  body: unknown,
  init?: { status?: number; headers?: HeadersInit },
): Response {
  const headers = new Headers(init?.headers);
  headers.set("Cache-Control", NO_STORE);

  return Response.json(body, {
    status: init?.status ?? 200,
    headers,
  });
}

export function methodNotAllowed(allow: string): Response {
  const response = jsonError("method_not_allowed", "Method not allowed.", 405);
  response.headers.set("Allow", allow);
  return response;
}
