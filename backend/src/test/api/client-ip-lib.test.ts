/**
 * Unit · trusted-proxy client IP resolution (lib/clientIp)
 */
import { test, describe, afterEach } from "node:test";
import assert from "node:assert/strict";
import { getClientIp, trustedProxyHops, trustedProxyHopCount, proxyHeaderShape } from "../../lib/clientIp.js";

const ORIG = process.env.LUMO_TRUSTED_PROXY_HOPS;
afterEach(() => {
  if (ORIG === undefined) delete process.env.LUMO_TRUSTED_PROXY_HOPS;
  else process.env.LUMO_TRUSTED_PROXY_HOPS = ORIG;
  delete process.env.LUMO_CLIENT_IP_HEADER;
});

function ctx(headers: Record<string, string>) {
  const lower: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) lower[k.toLowerCase()] = v;
  return { req: { header: (n: string) => lower[n.toLowerCase()] } };
}

describe("lib/clientIp", () => {
  test("default 1 hop → uses the right-most (proxy-appended) XFF entry", () => {
    // attacker prepends a spoofed IP; the real peer is appended last by our proxy
    const ip = getClientIp(ctx({ "x-forwarded-for": "1.2.3.4, 203.0.113.9" }));
    assert.equal(ip, "203.0.113.9");
  });

  test("spoofed single-entry XFF is taken at face value only when no extra hop", () => {
    // direct client with one proxy: the proxy appends, so a lone entry is the peer
    assert.equal(getClientIp(ctx({ "x-forwarded-for": "198.51.100.7" })), "198.51.100.7");
  });

  test("rotating the left side does not change the resolved IP", () => {
    const a = getClientIp(ctx({ "x-forwarded-for": "9.9.9.9, 203.0.113.9" }));
    const b = getClientIp(ctx({ "x-forwarded-for": "7.7.7.7, 203.0.113.9" }));
    assert.equal(a, b);
    assert.equal(a, "203.0.113.9");
  });

  test("honors LUMO_TRUSTED_PROXY_HOPS=2", () => {
    process.env.LUMO_TRUSTED_PROXY_HOPS = "2";
    assert.equal(trustedProxyHops(), 2);
    const ip = getClientIp(ctx({ "x-forwarded-for": "1.1.1.1, 203.0.113.9, 10.0.0.1" }));
    assert.equal(ip, "203.0.113.9");
  });

  test("falls back to x-real-ip then 'unknown'", () => {
    assert.equal(getClientIp(ctx({ "x-real-ip": "192.0.2.5" })), "192.0.2.5");
    assert.equal(getClientIp(ctx({})), "unknown");
  });

  test("invalid hop value falls back to 1", () => {
    process.env.LUMO_TRUSTED_PROXY_HOPS = "abc";
    assert.equal(trustedProxyHops(), 1);
  });

  test("LUMO_TRUSTED_PROXY_HOPS=private skips the platform's internal hops", () => {
    process.env.LUMO_TRUSTED_PROXY_HOPS = "private";
    assert.equal(trustedProxyHops(), "private");
    assert.equal(trustedProxyHopCount(), 1);
    // spoofed left entry, real client, then two internal load balancers
    const ip = getClientIp(ctx({ "x-forwarded-for": "6.6.6.6, 203.0.113.9, 10.24.1.2, 10.26.3.4" }));
    assert.equal(ip, "203.0.113.9");
    // a client can't win by appending: proxies add to the right of whatever it sent
    assert.equal(getClientIp(ctx({ "x-forwarded-for": "10.0.0.1, 198.51.100.7, 10.24.1.2" })), "198.51.100.7");
    // all internal (LAN deployment): the left-most
    assert.equal(getClientIp(ctx({ "x-forwarded-for": "192.168.1.5, 10.0.0.1" })), "192.168.1.5");
  });

  test("LUMO_CLIENT_IP_HEADER wins when present and a valid IP", () => {
    process.env.LUMO_CLIENT_IP_HEADER = "CF-Connecting-IP";
    const h = { "x-forwarded-for": "6.6.6.6, 10.24.1.2", "cf-connecting-ip": "203.0.113.50" };
    assert.equal(getClientIp(ctx(h)), "203.0.113.50");
    assert.equal(getClientIp(ctx({ ...h, "cf-connecting-ip": "not-an-ip" })), "10.24.1.2", "falls back to the chain");
    assert.equal(getClientIp(ctx({ "cf-connecting-ip": "2001:db8::7" })), "2001:db8::7");
  });

  test("the header shape names kinds and positions, never an address", () => {
    const shape = proxyHeaderShape(ctx({
      "x-forwarded-for": "203.0.113.9, 10.24.1.2",
      "cf-connecting-ip": "203.0.113.9",
      "rndr-id": "abc",
    }).req);
    assert.deepEqual(shape.xffKinds, ["public", "private"]);
    assert.equal(shape.xffCount, 2);
    assert.equal(shape.cfConnectingIpKind, "public");
    assert.equal(shape.cfConnectingIpXffIndex, 0);
    assert.equal(shape.resolvedKind, "private");
    assert.deepEqual(shape.headers, ["x-forwarded-for", "cf-connecting-ip", "rndr-id"]);
    assert.doesNotMatch(JSON.stringify(shape), /203\.0\.113|10\.24/);
  });
});
