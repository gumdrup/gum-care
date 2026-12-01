import type { IncomingMessage, ServerResponse } from "node:http";
import { CONTRACT_HEADER, SIGNATURE_HEADER, TIMESTAMP_HEADER, verifyRequest } from "@/shared/signing";
import { CONTRACT_VERSION } from "@/shared/version";

const MAX_BODY_BYTES = 256 * 1024;

export function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(text) });
  res.end(text);
}

function readBody(req: IncomingMessage): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        resolve(null);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function header(req: IncomingMessage, name: string): string | undefined {
  const value = req.headers[name];
  return Array.isArray(value) ? value[0] : value;
}

/**
 * Reads and checks a signed request from Next. Responds with the error itself and returns null
 * when the request is too big, unsigned, stale, or from a different contract version (409, so
 * Next keeps the job in its outbox until both sides run the same version).
 */
export async function readSignedJson(req: IncomingMessage, res: ServerResponse, secret: string): Promise<unknown | null> {
  const body = await readBody(req);
  if (body === null) {
    sendJson(res, 413, { error: "Body too large." });
    return null;
  }
  const valid = verifyRequest({
    secret,
    body,
    timestamp: header(req, TIMESTAMP_HEADER),
    signature: header(req, SIGNATURE_HEADER),
  });
  if (!valid) {
    sendJson(res, 401, { error: "Bad signature." });
    return null;
  }
  const contract = header(req, CONTRACT_HEADER);
  if (contract !== CONTRACT_VERSION) {
    sendJson(res, 409, { error: "Contract version mismatch.", expected: CONTRACT_VERSION, got: contract ?? null });
    return null;
  }
  try {
    return JSON.parse(body) as unknown;
  } catch {
    sendJson(res, 400, { error: "Invalid JSON." });
    return null;
  }
}
