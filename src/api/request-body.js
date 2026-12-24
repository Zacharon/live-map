// Reads a request body as text, up to a limit counted while it arrives. A length header can be missing or wrong.
export class BodyTooLargeError extends Error {}

export async function readBoundedText(request, limitBytes) {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let total = 0, text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    total += value.byteLength;
    if (total > limitBytes) {
      await reader.cancel().catch(() => {});
      throw new BodyTooLargeError("Request body is too large.");
    }
    text += decoder.decode(value, { stream: true });
  }
}
