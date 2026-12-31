/** The JSON answer of the data routes. A route adds its own cache and CORS headers. */
export function envelope(data, { status = 200, headers = {}, sourceStatus = {}, warnings = [], errors = [], requestId } = {}) {
  const generatedAt = Date.now();
  requestId ||= `req-${generatedAt}-${Math.random().toString(36).slice(2, 8)}`;
  return new Response(JSON.stringify({ data, generatedAt, sourceStatus, warnings, errors, requestId }), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...headers },
  });
}
