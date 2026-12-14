import { NestExpressApplication } from "@nestjs/platform-express";
import { decodeJwt } from "jose";
import { PrismaService } from "src/prisma/prisma.service";
import { bootApp, Jar, seedLegacyUser, stubGoogle } from "./helpers";

// The production shape of the URLs: Better Auth is reached at the https origin
// (nginx passes /auth/ba/ through unchanged), the Nest API under /api.
// Better Auth is created per app boot, so this file sets its own env before
// bootApp(); Jest gives every test file its own process.env.
const ORIGIN = "https://maou3idy.e2e.test";
const BETTER_AUTH_URL = ORIGIN;
const PUBLIC_API_URL = `${ORIGIN}/api`;
const FRONTEND_URL = "http://localhost:8000";
const SESSION_COOKIE = "__Secure-maou3idy.session_token";

describe("production-like URLs (https origin-only BETTER_AUTH_URL)", () => {
  let app: NestExpressApplication;
  let http: Awaited<ReturnType<typeof bootApp>>["http"];
  let prisma: PrismaService;
  const saved = {
    BETTER_AUTH_URL: process.env.BETTER_AUTH_URL,
    PUBLIC_API_URL: process.env.PUBLIC_API_URL,
  };

  beforeAll(async () => {
    process.env.BETTER_AUTH_URL = BETTER_AUTH_URL;
    process.env.PUBLIC_API_URL = PUBLIC_API_URL;
    ({ app, http } = await bootApp());
    prisma = app.get(PrismaService);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await app?.close();
    process.env.BETTER_AUTH_URL = saved.BETTER_AUTH_URL;
    process.env.PUBLIC_API_URL = saved.PUBLIC_API_URL;
  });

  it("GET /auth/ba/jwks is 200", async () => {
    const res = await http.get("/auth/ba/jwks");

    expect(res.status).toBe(200);
    expect((res.body as { keys: unknown[] }).keys.length).toBeGreaterThan(0);
  });

  it("the redirect_uri sent to Google is BETTER_AUTH_URL/auth/ba/callback/google", async () => {
    const res = await http.get("/auth/google");

    expect(res.status).toBe(302);
    const googleUrl = new URL(res.headers.location);
    expect(googleUrl.searchParams.get("redirect_uri")).toBe(
      `${BETTER_AUTH_URL}/auth/ba/callback/google`,
    );
  });

  it("Google round trip: __Secure- session cookie, back to PUBLIC_API_URL/auth/google/done", async () => {
    const email = "prod-google@x.io";
    stubGoogle({ sub: "google-sub-prod", email, name: "Prod Google" });
    const jar = new Jar();

    const start = jar.take(await http.get("/auth/google"));
    const state = new URL(start.headers.location).searchParams.get("state");

    const callback = jar.take(
      await http
        .get("/auth/ba/callback/google")
        .query({ code: "fake-google-code", state })
        .set("Cookie", jar.header()),
    );
    expect(callback.status).toBe(302);
    expect(callback.headers.location).toBe(
      `${PUBLIC_API_URL}/auth/google/done`,
    );
    expect(jar.get(SESSION_COOKIE)).toEqual(expect.any(String));

    // nginx strips /api before the request reaches the service.
    const done = jar.take(
      await http.get("/auth/google/done").set("Cookie", jar.header()),
    );
    expect(done.status).toBe(302);
    expect(done.headers.location).toBe(`${FRONTEND_URL}/google-callback`);
    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    expect(decodeJwt(jar.get("access_token")!).sub).toBe(user.id);
  });

  it("login sets the __Secure- session cookie; refresh reads it and logout clears it", async () => {
    const email = "prod-login@x.io";
    const user = await seedLegacyUser({ email, password: "Password123!" });
    const jar = new Jar();

    const login = jar.take(
      await http.post("/auth/login").send({ email, password: "Password123!" }),
    );
    expect(login.status).toBe(201);
    expect(jar.get(SESSION_COOKIE)).toEqual(expect.any(String));
    expect(jar.get("maou3idy.session_token")).toBeUndefined();

    const refresh = await http
      .post("/auth/refresh")
      .set("Cookie", jar.header());
    expect(refresh.status).toBe(200);

    const logout = jar.take(
      await http.post("/auth/logout").set("Cookie", `${jar.header()}`),
    );
    expect(logout.status).toBeLessThan(300);
    expect(jar.get(SESSION_COOKIE)).toBeUndefined();
    expect(await prisma.session.count({ where: { userId: user.id } })).toBe(0);
  });
});
