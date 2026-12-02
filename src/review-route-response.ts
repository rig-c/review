export const headers = {
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'no-store',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self'; frame-src 'self'; connect-src 'self'; font-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
  'Referrer-Policy': 'no-referrer',
};

/** Request shapes the page or an edit card got wrong: 400. Everything else a refusal names is an outcome (200). */
export const MALFORMED = new Set([
  'REBUILD_REQUEST_INVALID',
  'DENSITY_STRIP_REQUEST_INVALID',
  'DENSITY_STRIP_FIELD',
  'MESH_PATCH_SCOPE',
  'EDIT_PATCH_INVALID',
  'EDIT_PATCH_OP_UNKNOWN',
  'EDIT_PATCH_POINTER_INVALID',
  'EDIT_PATCH_CMD_UNKNOWN',
  'EDIT_PATCH_ARG_UNKNOWN',
  'BONES_OP_OUT_OF_SCOPE',
  'RETARGET_REQUEST_INVALID',
]);

export function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers });
}

export async function bodyJson(req: Request, limit = 1024 * 1024, what = 'Session payload exceeds 1 MiB'): Promise<unknown> {
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers.get('content-type') ?? '')) throw new Error('Expected application/json');
  if (Number(req.headers.get('content-length') ?? 0) > limit) throw new Error(what);
  if (!req.body) throw new Error('JSON body required');

  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    bytes += value.length;
    if (bytes > limit) {
      await reader.cancel();
      throw new Error(what);
    }
    chunks.push(value);
  }

  const full = new Uint8Array(bytes);
  let offset = 0;
  for (const chunk of chunks) {
    full.set(chunk, offset);
    offset += chunk.length;
  }
  return JSON.parse(new TextDecoder().decode(full));
}
