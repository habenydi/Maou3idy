import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { hasSessionCookie, needsRefresh, refreshViaBackend } from "@/lib/authRefresh";

// Refreshes the access_token on page requests when it is about to expire.
// Visitors without a session cookie are passed straight through.
export async function proxy(request: NextRequest) {
  const token = request.cookies.get("access_token")?.value;
  const hasSession = hasSessionCookie(request.cookies.getAll().map((c) => c.name));
  if (!needsRefresh(token, hasSession, Date.now())) return NextResponse.next();

  const lines = await refreshViaBackend(
    fetch,
    `${process.env.INTERNAL_API_URL}/auth/refresh`,
    request.headers.get("cookie") ?? "",
  );
  if (!lines) {
    console.warn("proxy: access_token refresh failed or timed out");
    return NextResponse.next();
  }

  const fresh = lines
    .map((line) => ({ line, match: /^access_token=([^;]*)/.exec(line) }))
    .find((c) => c.match);
  if (!fresh?.match) return NextResponse.next();

  // Let server components in this same request see the new token.
  request.cookies.set("access_token", fresh.match[1]);
  const response = NextResponse.next({ request: { headers: request.headers } });
  // Pass the backend's own Set-Cookie (attributes included) to the browser.
  response.headers.append("set-cookie", fresh.line);
  return response;
}

export const config = {
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico|.*\\..*).*)"],
};
