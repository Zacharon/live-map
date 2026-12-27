/**
 * The most that one source's answer may hold, counted after unpacking. The largest on 2026-12-27 was
 * 2.7 MB (US weather alerts), and a day of storms has several times as many.
 */
export const SOURCE_LIMIT_BYTES = 16 * 1024 * 1024;

/** Asking again would only download it all again. */
export class SourceTooLargeError extends Error {}

/**
 * The body as text, read only up to the limit. Bytes are counted as they arrive: the announced length can be
 * missing, wrong, or the length of the packed answer.
 * @param {Response} response
 * @param {string} sourceName
 */
export async function readSourceText(response, sourceName, limitBytes = SOURCE_LIMIT_BYTES) {
  const tooLarge = () => new SourceTooLargeError(`${sourceName} sent more than its byte limit`);
  if (Number(response.headers.get("content-length")) > limitBytes) {
    await response.body?.cancel();
    throw tooLarge();
  }
  if (!response.body) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const parts = [];
  let bytes = 0;
  let finished = false;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        finished = true;
        break;
      }
      bytes += value.byteLength;
      if (bytes > limitBytes) throw tooLarge();
      parts.push(decoder.decode(value, { stream: true }));
    }
    parts.push(decoder.decode());
    return parts.join("");
  } finally {
    if (!finished) await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
