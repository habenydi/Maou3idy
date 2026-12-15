// Keeps the 15-minute access_token fresh. Dependency-free on purpose: the
// tests run under plain node, and proxy.ts / the browser both import it.

export const REFRESH_THRESHOLD_MS = 5 * 60_000;
const SESSION_COOKIES = ["maou3idy.session_token", "__Secure-maou3idy.session_token"];

/** Milliseconds until the JWT `exp` (not verified). Missing or garbage: -Infinity. */
export function msUntilExpiry(token: string | undefined, now: number): number {
  if (!token) return -Infinity;
  try {
    const part = token.split(".")[1];
    if (!part) return -Infinity;
    const b64 = part.replace(/-/g, "+").replace(/_/g, "/");
    const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
    const json =
      typeof atob === "function"
        ? decodeURIComponent(
            Array.from(atob(padded), (c) => "%" + c.charCodeAt(0).toString(16).padStart(2, "0")).join(""),
          )
        : Buffer.from(padded, "base64").toString("utf8");
    const exp = JSON.parse(json)?.exp;
    return typeof exp === "number" ? exp * 1000 - now : -Infinity;
  } catch {
    return -Infinity;
  }
}

/** Only users holding a session cookie can refresh; visitors never trigger a call. */
export function needsRefresh(token: string | undefined, hasSession: boolean, now: number): boolean {
  return hasSession && msUntilExpiry(token, now) < REFRESH_THRESHOLD_MS;
}

export function hasSessionCookie(names: string[]): boolean {
  return names.some((n) => SESSION_COOKIES.includes(n));
}

/** Parallel callers share one in-flight call; a new call starts after it settles. */
export function singleFlight<T>(fn: () => Promise<T>): () => Promise<T> {
  let inflight: Promise<T> | null = null;
  return () => {
    if (!inflight) {
      inflight = fn().finally(() => {
        inflight = null;
      });
    }
    return inflight;
  };
}

let lastRefresh = 0;

export function lastRefreshAt(): number {
  return lastRefresh;
}

export const refreshSession: () => Promise<boolean> = singleFlight(async () => {
  try {
    const res = await fetch(`${process.env.NEXT_PUBLIC_URL}/auth/refresh`, {
      method: "POST",
      credentials: "include",
    });
    if (res.ok) lastRefresh = Date.now();
    return res.ok;
  } catch {
    return false;
  }
});

/**
 * Server-side refresh call used by proxy.ts. Returns the Set-Cookie lines on
 * 200; null on non-200, network error or timeout (a hung auth service must not
 * stall page navigation).
 */
export async function refreshViaBackend(
  fetchImpl: typeof fetch,
  url: string,
  cookieHeader: string,
  timeoutMs = 2000,
): Promise<string[] | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      method: "POST",
      headers: { cookie: cookieHeader },
      cache: "no-store",
      signal: ctrl.signal,
    });
    return res.ok ? res.headers.getSetCookie() : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
