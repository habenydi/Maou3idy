import { NestExpressApplication } from "@nestjs/platform-express";
import { PrismaService } from "src/prisma/prisma.service";
import { bootApp, Emitted, Jar, seedLegacyUser, stubGoogle } from "./helpers";

const ORIGIN = process.env.FRONTEND_URL ?? "http://localhost:8000";

// Only Google's callback and the JWKS are reachable over HTTP under /auth/ba;
// every other Better Auth endpoint is used in-process by the Nest wrappers.
describe("raw Better Auth routes", () => {
  let app: NestExpressApplication;
  let http: Awaited<ReturnType<typeof bootApp>>["http"];
  let prisma: PrismaService;
  let emitted: Emitted[];

  beforeAll(async () => {
    ({ app, http, emitted } = await bootApp());
    prisma = app.get(PrismaService);
    // Real targets, so a 404 means "route closed", not "no such user".
    await seedLegacyUser({
      email: "raw-unverified@x.io",
      password: "password123",
      verified: false,
    });
    await seedLegacyUser({ email: "raw-signin@x.io", password: "password123" });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await app?.close();
  });

  it.each([
    ["send-verification-email", { email: "raw-unverified@x.io" }],
    ["update-user", { name: "x", image: "https://evil.test/x.png" }],
    ["sign-in/email", { email: "raw-signin@x.io", password: "password123" }],
    [
      "sign-up/email",
      { email: "raw-signup@x.io", password: "password123", name: "Raw" },
    ],
    [
      "change-password",
      { currentPassword: "password123", newPassword: "password456" },
    ],
    ["reset-password", { token: "x", newPassword: "password456" }],
  ])("POST /auth/ba/%s is 404", async (path, body) => {
    const res = await http
      .post(`/auth/ba/${path}`)
      .set("Content-Type", "application/json")
      .set("Origin", ORIGIN)
      .send(JSON.stringify(body));

    expect(res.status).toBe(404);
  });

  it.each(["list-sessions", "get-session", "ok"])(
    "GET /auth/ba/%s is 404",
    async (path) => {
      const res = await http.get(`/auth/ba/${path}`).set("Origin", ORIGIN);
      expect(res.status).toBe(404);
    },
  );

  it("sign-up through the raw route creates no user", async () => {
    await http
      .post("/auth/ba/sign-up/email")
      .set("Origin", ORIGIN)
      .send({ email: "raw-nouser@x.io", password: "password123", name: "N" });

    expect(await prisma.user.count({ where: { email: "raw-nouser@x.io" } })).toBe(
      0,
    );
  });

  it("GET /auth/ba/jwks is 200", async () => {
    const res = await http.get("/auth/ba/jwks");
    expect(res.status).toBe(200);
  });

  it("a BANNED user's Nest login is 401 and leaves no session row", async () => {
    const banned = await seedLegacyUser({
      email: "raw-banned-login@x.io",
      password: "Password123!",
      role: "BANNED",
    });

    const res = await http
      .post("/auth/login")
      .send({ email: banned.email, password: "Password123!" });

    expect(res.status).toBe(401);
    expect(await prisma.session.count({ where: { userId: banned.id } })).toBe(
      0,
    );
  });

  it("a BANNED user's Google callback creates no session row and goes to the login error page", async () => {
    const banned = await seedLegacyUser({
      email: "raw-banned-google@x.io",
      password: "Password123!",
      role: "BANNED",
    });
    stubGoogle({ sub: "raw-banned-sub", email: banned.email, name: "B" });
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
    expect(callback.headers.location).toMatch(
      new RegExp(`^${ORIGIN}/login\\?error=`),
    );
    expect(jar.get("maou3idy.session_token")).toBeUndefined();
    expect(await prisma.session.count({ where: { userId: banned.id } })).toBe(
      0,
    );
  });

  // The reset itself is not blocked (unchanged), but the sign-in that follows
  // it now gets no session: a 401 like before, not a 500, and no orphan row.
  it("a BANNED user's password reset answers 401 and leaves no session row", async () => {
    const banned = await seedLegacyUser({
      email: "raw-banned-reset@x.io",
      password: "Password123!",
      role: "BANNED",
    });
    await http.post("/auth/forgot-password").send({ email: banned.email });
    const event = emitted.filter(
      (e) =>
        e.pattern === "user.forget_password" &&
        (e.data as { email: string }).email === banned.email,
    )[0]?.data as { token: string } | undefined;
    expect(event?.token).toEqual(expect.any(String));

    const res = await http
      .patch(`/auth/reset-password/token=${event!.token}`)
      .send({ new_password: "Brand-New-Pass1" });

    expect(res.status).toBe(401);
    expect(await prisma.session.count({ where: { userId: banned.id } })).toBe(
      0,
    );
  });
});
