import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isBlockedAddress, parseSafeUrl, safeFetchImage, SafeFetchError, safeLookup } from "./safe-fetch";

describe("isBlockedAddress", () => {
  it.each([
    "127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254",
    "100.64.0.1", "0.0.0.0", "224.0.0.1", "255.255.255.255", "198.18.0.1",
    "::1", "::", "fe80::1", "fc00::1", "fd12:3456::1", "ff02::1", "::ffff:127.0.0.1", "::ffff:10.0.0.1",
    "::ffff:a9fe:a9fe", "64:ff9b::a9fe:a9fe", "2001:db8::1", "not-an-ip",
  ])("blocks %s", (ip) => {
    expect(isBlockedAddress(ip)).toBe(true);
  });

  it.each(["8.8.8.8", "104.16.0.1", "172.32.0.1", "2606:4700::1111", "::ffff:8.8.8.8"])("allows %s", (ip) => {
    expect(isBlockedAddress(ip)).toBe(false);
  });
});

describe("parseSafeUrl", () => {
  it.each([
    "ftp://example.com/a.jpg", "file:///etc/passwd", "http://localhost/a.jpg", "http://127.0.0.1/a.jpg",
    "http://[::1]/a.jpg", "http://user:pw@example.com/a.jpg", "http://example.com:22/a.jpg",
    "http://metadata.google.internal/", "not a url",
  ])("refuses %s", (raw) => {
    expect(() => parseSafeUrl(raw)).toThrow(SafeFetchError);
  });

  it("accepts a normal https link", () => {
    expect(parseSafeUrl(" https://cdn.example.com/p/retinol.jpg ").hostname).toBe("cdn.example.com");
  });
});

describe("safeLookup (connect-time check)", () => {
  it("refuses a hostname that resolves to loopback", async () => {
    const err = await new Promise<NodeJS.ErrnoException | null>((resolve) => safeLookup("localhost", {}, (e) => resolve(e)));
    expect(err?.code).toBe("EBLOCKED");
  });
});

describe("safeFetchImage", () => {
  // A local server stands in for "an internal service": the guard must refuse it even though it's up.
  let server: http.Server;
  let port: number;
  beforeAll(async () => {
    server = http.createServer((_req, res) => {
      res.writeHead(200, { "content-type": "image/png" });
      res.end(Buffer.from([1, 2, 3]));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  it("refuses an internal address even when it answers", async () => {
    await expect(safeFetchImage(`http://127.0.0.1:${port}/x.png`, { maxBytes: 1000 })).rejects.toMatchObject({ code: "UNSAFE_URL" });
    await expect(safeFetchImage(`http://localhost/x.png`, { maxBytes: 1000 })).rejects.toMatchObject({ code: "UNSAFE_URL" });
  });
});
