export class RequestBodyError extends Error {
  constructor(message, status) {
    super(message);
    this.name = "RequestBodyError";
    this.status = status;
  }
}
export async function readBoundedText(request, maxBytes) {
  const tooLarge = () => new RequestBodyError("Request too large", 413);
  const declared = request.headers.get("Content-Length");
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > maxBytes)) {
    if (request.body) void request.body.cancel().catch(() => {});
    if (!/^\d+$/.test(declared)) throw new RequestBodyError("Invalid content length", 400);
    throw tooLarge();
  }
  if (!request.body) return "";
  const reader = request.body.getReader();
  // Keep a BOM in the decoded value so a signature covers the same UTF-8 bytes.
  const utf8 = new TextDecoder("utf-8", {fatal: true, ignoreBOM: true});
  let total = 0;
  const parts = [];
  try {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) throw tooLarge();
      parts.push(utf8.decode(value, {stream: true}));
    }
    parts.push(utf8.decode());
    return parts.join("");
  } catch (error) {
    void reader.cancel().catch(() => {});
    if (error instanceof RequestBodyError) throw error;
    throw new RequestBodyError("Unreadable UTF-8 request body", 400);
  } finally {
    reader.releaseLock();
  }
}
