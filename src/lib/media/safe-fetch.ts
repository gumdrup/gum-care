/**
 * Fetches an image from a URL a store gave us, without letting that URL reach our own network.
 *
 * - Only http(s), default-ish ports, no credentials in the URL.
 * - Every DNS answer is checked at CONNECT time (custom `lookup`), so a hostname that resolves to
 *   a private, loopback, link-local (cloud metadata), CGNAT or multicast address is refused, and
 *   DNS rebinding between "check" and "connect" can't slip through.
 * - Redirects are followed by hand (max 3), each hop checked the same way.
 * - Only `image/*` responses, streamed with a hard byte cap and a total timeout.
 */
import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import http from "node:http";
import https from "node:https";
import { isIP } from "node:net";

export class SafeFetchError extends Error {
  readonly code: "INVALID_URL" | "UNSAFE_URL" | "FETCH_FAILED" | "NOT_IMAGE" | "FILE_TOO_LARGE" | "TIMEOUT";
  constructor(code: SafeFetchError["code"], message: string) {
    super(message);
    this.name = "SafeFetchError";
    this.code = code;
  }
}

/** True for addresses we must never fetch from. Exported for tests. */
export function isBlockedAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return isBlockedIPv4(address);
  if (family === 6) return isBlockedIPv6(address);
  return true;
}

function isBlockedIPv4(ip: string): boolean {
  const [a, b, c] = ip.split(".").map(Number) as [number, number, number, number];
  return (
    a === 0 || // "this" network
    a === 10 || // private
    a === 127 || // loopback
    (a === 100 && b >= 64 && b <= 127) || // CGNAT
    (a === 169 && b === 254) || // link-local, cloud metadata
    (a === 172 && b >= 16 && b <= 31) || // private
    (a === 192 && b === 0 && c === 0) || // IETF protocol assignments
    (a === 192 && b === 0 && c === 2) || // TEST-NET-1
    (a === 192 && b === 168) || // private
    (a === 198 && (b === 18 || b === 19)) || // benchmarking
    (a === 198 && b === 51 && c === 100) || // TEST-NET-2
    (a === 203 && b === 0 && c === 113) || // TEST-NET-3
    a >= 224 // multicast + reserved + broadcast
  );
}

function expandIPv6(ip: string): number[] | null {
  let address = ip.toLowerCase().split("%")[0]!;
  // IPv4 tail (e.g. ::ffff:10.0.0.1) -> two hextets
  const v4 = address.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (v4) {
    const parts = v4[1]!.split(".").map(Number);
    const hex = `${((parts[0]! << 8) | parts[1]!).toString(16)}:${((parts[2]! << 8) | parts[3]!).toString(16)}`;
    address = address.slice(0, -v4[1]!.length) + hex;
  }
  const [head, tail] = address.split("::");
  const headParts = head ? head.split(":") : [];
  const tailParts = tail !== undefined && tail !== "" ? tail.split(":") : [];
  const missing = 8 - headParts.length - tailParts.length;
  if (address.includes("::") ? missing < 0 : headParts.length !== 8) return null;
  const all = [...headParts, ...Array(address.includes("::") ? missing : 0).fill("0"), ...tailParts];
  const nums = all.map((h) => parseInt(h, 16));
  return nums.length === 8 && nums.every((n) => Number.isInteger(n) && n >= 0 && n <= 0xffff) ? nums : null;
}

function isBlockedIPv6(ip: string): boolean {
  const h = expandIPv6(ip);
  if (!h) return true;
  const allZeroUpTo = (n: number) => h.slice(0, n).every((x) => x === 0);
  // ::, ::1
  if (allZeroUpTo(7) && (h[7] === 0 || h[7] === 1)) return true;
  // IPv4-mapped ::ffff:a.b.c.d and IPv4-compatible ::a.b.c.d -> check the IPv4 part
  if (allZeroUpTo(5) && (h[5] === 0xffff || h[5] === 0)) {
    const v4 = `${h[6]! >> 8}.${h[6]! & 0xff}.${h[7]! >> 8}.${h[7]! & 0xff}`;
    return isBlockedIPv4(v4);
  }
  // NAT64 64:ff9b::/96 -> embedded IPv4
  if (h[0] === 0x64 && h[1] === 0xff9b && allZeroUpTo(0) && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0) {
    return isBlockedIPv4(`${h[6]! >> 8}.${h[6]! & 0xff}.${h[7]! >> 8}.${h[7]! & 0xff}`);
  }
  const first = h[0]!;
  if ((first & 0xfe00) === 0xfc00) return true; // unique local fc00::/7
  if ((first & 0xffc0) === 0xfe80) return true; // link-local fe80::/10
  if ((first & 0xff00) === 0xff00) return true; // multicast
  if (first === 0x2001 && h[1] === 0x0db8) return true; // documentation
  return false;
}

type LookupCallback = (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void;

/** dns.lookup that refuses blocked addresses (used as the socket's `lookup`). Exported for tests. */
export function safeLookup(hostname: string, options: object, callback: LookupCallback): void {
  dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, []);
    const list = addresses as LookupAddress[];
    if (list.length === 0 || list.some((a) => isBlockedAddress(a.address))) {
      const blocked = new Error(`Blocked address for ${hostname}`) as NodeJS.ErrnoException;
      blocked.code = "EBLOCKED";
      return callback(blocked, []);
    }
    const wantsAll = (options as { all?: boolean }).all;
    if (wantsAll) return callback(null, list);
    callback(null, list[0]!.address, list[0]!.family);
  });
}

export interface SafeFetchOptions {
  maxBytes: number;
  timeoutMs?: number;
  maxRedirects?: number;
}

export function parseSafeUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new SafeFetchError("INVALID_URL", "Not a valid link.");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new SafeFetchError("INVALID_URL", "Image links must start with http:// or https://.");
  }
  if (url.username || url.password) throw new SafeFetchError("UNSAFE_URL", "Links with a username or password aren't allowed.");
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
    throw new SafeFetchError("UNSAFE_URL", "That link points to a private address.");
  }
  if (isIP(host) && isBlockedAddress(host)) throw new SafeFetchError("UNSAFE_URL", "That link points to a private address.");
  if (url.port && !["80", "443", "8080", "8443"].includes(url.port)) {
    throw new SafeFetchError("UNSAFE_URL", "That link uses an unusual port.");
  }
  return url;
}

function requestOnce(
  url: URL,
  options: Required<SafeFetchOptions>,
  deadline: number,
): Promise<{ redirect: string } | { buffer: Buffer; contentType: string }> {
  return new Promise((resolve, reject) => {
    const client = url.protocol === "https:" ? https : http;
    const remaining = deadline - Date.now();
    if (remaining <= 0) return reject(new SafeFetchError("TIMEOUT", "The image took too long to download."));
    const req = client.request(
      url,
      {
        method: "GET",
        lookup: safeLookup as unknown as typeof dnsLookup,
        headers: { accept: "image/webp,image/png,image/jpeg,image/*;q=0.8", "user-agent": "GumdrupImageFetcher/1.0" },
        timeout: remaining,
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400 && res.headers.location) {
          res.resume();
          return resolve({ redirect: new URL(res.headers.location, url).toString() });
        }
        if (status < 200 || status >= 300) {
          res.resume();
          return reject(new SafeFetchError("FETCH_FAILED", `The link answered with HTTP ${status}.`));
        }
        const contentType = String(res.headers["content-type"] ?? "").split(";")[0]!.trim().toLowerCase();
        if (!contentType.startsWith("image/")) {
          res.resume();
          return reject(new SafeFetchError("NOT_IMAGE", "That link isn't an image."));
        }
        const declared = Number(res.headers["content-length"]);
        if (Number.isFinite(declared) && declared > options.maxBytes) {
          res.destroy();
          return reject(new SafeFetchError("FILE_TOO_LARGE", "The image is too large."));
        }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > options.maxBytes) {
            res.destroy();
            reject(new SafeFetchError("FILE_TOO_LARGE", "The image is too large."));
            return;
          }
          chunks.push(chunk);
        });
        res.on("end", () => resolve({ buffer: Buffer.concat(chunks), contentType }));
        res.on("error", () => reject(new SafeFetchError("FETCH_FAILED", "The download was interrupted.")));
      },
    );
    req.on("timeout", () => req.destroy(new SafeFetchError("TIMEOUT", "The image took too long to download.")));
    req.on("error", (error: NodeJS.ErrnoException) => {
      if (error instanceof SafeFetchError) return reject(error);
      if (error.code === "EBLOCKED") return reject(new SafeFetchError("UNSAFE_URL", "That link points to a private address."));
      reject(new SafeFetchError("FETCH_FAILED", "We couldn't download that image."));
    });
    req.end();
  });
}

/** Downloads an image safely. Throws SafeFetchError with a store-friendly message. */
export async function safeFetchImage(
  rawUrl: string,
  options: SafeFetchOptions,
): Promise<{ buffer: Buffer; contentType: string; finalUrl: string }> {
  const opts: Required<SafeFetchOptions> = { timeoutMs: 15_000, maxRedirects: 3, ...options };
  const deadline = Date.now() + opts.timeoutMs;
  let url = parseSafeUrl(rawUrl);
  for (let hop = 0; hop <= opts.maxRedirects; hop += 1) {
    const result = await requestOnce(url, opts, deadline);
    if ("buffer" in result) return { ...result, finalUrl: url.toString() };
    url = parseSafeUrl(result.redirect);
  }
  throw new SafeFetchError("FETCH_FAILED", "The link redirected too many times.");
}
