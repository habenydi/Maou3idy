import { test } from "node:test";
import assert from "node:assert/strict";
import {
  msUntilExpiry,
  needsRefresh,
  hasSessionCookie,
  singleFlight,
  refreshViaBackend,
} from "../lib/authRefresh.ts";

const NOW = 1_700_000_000_000;

function jwtExpiringIn(ms: number): string {
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${b64({ alg: "EdDSA" })}.${b64({ exp: Math.floor((NOW + ms) / 1000) })}.sig`;
}

test("needsRefresh false without a session, even with no token", () => {
  assert.equal(needsRefresh(undefined, false, NOW), false);
  assert.equal(needsRefresh("garbage", false, NOW), false);
});

test("needsRefresh true when token has 4 min left, false at 6 min", () => {
  assert.equal(needsRefresh(jwtExpiringIn(4 * 60_000), true, NOW), true);
  assert.equal(needsRefresh(jwtExpiringIn(6 * 60_000), true, NOW), false);
});

test("needsRefresh true for a garbage or old-format token with a session", () => {
  assert.equal(needsRefresh(undefined, true, NOW), true);
  assert.equal(needsRefresh("garbage", true, NOW), true);
  assert.equal(needsRefresh("a.b.c", true, NOW), true);
  assert.equal(msUntilExpiry("garbage", NOW), -Infinity);
});

test("singleFlight runs fn once for 3 parallel callers and again after it settles", async () => {
  let calls = 0;
  const run = singleFlight(async () => {
    calls++;
    await new Promise((r) => setTimeout(r, 10));
    return calls;
  });
  const results = await Promise.all([run(), run(), run()]);
  assert.deepEqual(results, [1, 1, 1]);
  assert.equal(calls, 1);
  assert.equal(await run(), 2);
  assert.equal(calls, 2);
});

test("hasSessionCookie matches both cookie names and nothing else", () => {
  assert.equal(hasSessionCookie(["maou3idy.session_token"]), true);
  assert.equal(hasSessionCookie(["a", "__Secure-maou3idy.session_token"]), true);
  assert.equal(hasSessionCookie(["access_token", "session_token", "better-auth.session_token"]), false);
  assert.equal(hasSessionCookie([]), false);
});

test("refreshViaBackend returns null when fetch hangs past the timeout", async () => {
  const hang = ((_u: string, init?: RequestInit) =>
    new Promise((_res, rej) => {
      init?.signal?.addEventListener("abort", () => rej(new Error("aborted")));
    })) as unknown as typeof fetch;
  const t0 = Date.now();
  assert.equal(await refreshViaBackend(hang, "http://x/auth/refresh", "c=1", 50), null);
  assert.ok(Date.now() - t0 < 1000);
});

test("refreshViaBackend returns the Set-Cookie lines on 200", async () => {
  const ok = (async () =>
    new Response("{}", { status: 200, headers: { "set-cookie": "access_token=abc; Path=/" } })) as unknown as typeof fetch;
  assert.deepEqual(await refreshViaBackend(ok, "http://x", "c=1", 50), ["access_token=abc; Path=/"]);
});

test("refreshViaBackend returns null on 401", async () => {
  const no = (async () => new Response("", { status: 401 })) as unknown as typeof fetch;
  assert.equal(await refreshViaBackend(no, "http://x", "c=1", 50), null);
});

test("refreshViaBackend returns null when fetch throws", async () => {
  const boom = (async () => {
    throw new Error("down");
  }) as unknown as typeof fetch;
  assert.equal(await refreshViaBackend(boom, "http://x", "c=1", 50), null);
});
