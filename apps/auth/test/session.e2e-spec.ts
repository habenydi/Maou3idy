import { NestExpressApplication } from "@nestjs/platform-express";
import { createLocalJWKSet, decodeJwt, jwtVerify, SignJWT } from "jose";
import type { JSONWebKeySet } from "jose";
import type { Response } from "supertest";
import { Auth, BETTER_AUTH } from "src/better-auth/auth";
import { PrismaService } from "src/prisma/prisma.service";
import { bootApp, Emitted } from "./helpers";

const ADMIN = {
  email: "seeded-admin@x.io",
  password: "Admin-Pass123!",
  name: "Seeded Admin",
};
const SESSION_COOKIE = /^(__Secure-)?maou3idy\.session_token$/;

/**
 * A minimal cookie jar. supertest's agent will not send `Secure` cookies over
 * plain http, and access_token is always Secure, so cookies are tracked here.
 */
class Jar {
  private cookies = new Map<string, string>();

  take(res: Response) {
    const raw = res.headers["set-cookie"] as unknown as string[] | undefined;
    for (const line of raw ?? []) {
      const [pair, ...attrs] = line.split(";");
      const eq = pair.indexOf("=");
      const name = pair.slice(0, eq).trim();
      const value = pair.slice(eq + 1).trim();
      const expired = attrs.some((a) => {
        const [k, v] = a.trim().split("=");
        if (k.toLowerCase() === "max-age") return Number(v) <= 0;
        if (k.toLowerCase() === "expires") return new Date(v) <= new Date();
        return false;
      });
      if (!value || expired) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
    return res;
  }

  get(name: string) {
    return this.cookies.get(name);
  }

  delete(name: string) {
    this.cookies.delete(name);
  }

  names() {
    return [...this.cookies.keys()];
  }

  header() {
    return [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
  }
}

/** Names of cookies this response expires (Max-Age=0 or a past Expires). */
function expiredCookieNames(res: Response): string[] {
  const raw = res.headers["set-cookie"] as unknown as string[] | undefined;
  return (raw ?? [])
    .filter((line) =>
      line
        .split(";")
        .slice(1)
        .some((a) => {
          const [k, v] = a.trim().split("=");
          if (k.toLowerCase() === "max-age") return Number(v) <= 0;
          if (k.toLowerCase() === "expires") return new Date(v) <= new Date();
          return false;
        }),
    )
    .map((line) => line.split("=")[0].trim());
}

function setCookieNames(res: Response): string[] {
  const raw = res.headers["set-cookie"] as unknown as string[] | undefined;
  return (raw ?? [])
    .filter((line) => !/max-age=0/i.test(line))
    .map((line) => line.split("=")[0].trim());
}

describe("access_token from the Better Auth session", () => {
  let app: NestExpressApplication;
  let http: Awaited<ReturnType<typeof bootApp>>["http"];
  let emitted: Emitted[];
  let prisma: PrismaService;

  beforeAll(async () => {
    process.env.ADMIN_EMAIL = ADMIN.email;
    process.env.ADMIN_PASSWORD = ADMIN.password;
    process.env.ADMIN_NAME = ADMIN.name;
    ({ app, http, emitted } = await bootApp());
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    delete process.env.ADMIN_EMAIL;
    delete process.env.ADMIN_PASSWORD;
    delete process.env.ADMIN_NAME;
    await app?.close();
  });

  async function register(email: string, jar = new Jar()) {
    const res = await http.post("/auth/register").send({
      email,
      password: "Password123!",
      name: "Reg User",
      phone: "0600000000",
    });
    jar.take(res);
    return { res, jar };
  }

  async function login(email: string, password = "Password123!") {
    const jar = new Jar();
    const res = await http.post("/auth/login").send({ email, password });
    jar.take(res);
    return { res, jar };
  }

  it("login sets both cookies and a verifiable access_token", async () => {
    await register("login@x.io");

    const { res, jar } = await login("login@x.io");

    // 201 is today's status for POST /auth/login (Nest default); unchanged.
    expect(res.status).toBe(201);
    const names = setCookieNames(res);
    expect(names).toContain("access_token");
    expect(names.some((n) => SESSION_COOKIE.test(n))).toBe(true);

    const user = await prisma.user.findUniqueOrThrow({
      where: { email: "login@x.io" },
    });
    expect(res.body).toEqual({
      user: {
        id: user.id,
        email: "login@x.io",
        name: "Reg User",
        phone: "0600000000",
        role: "USER",
        verified: false,
      },
    });

    const jwks = (await http.get("/auth/ba/jwks")).body as JSONWebKeySet;
    const token = jar.get("access_token")!;
    const { payload, protectedHeader } = await jwtVerify(
      token,
      createLocalJWKSet(jwks),
      { issuer: "maou3idy-auth", audience: "maou3idy" },
    );
    expect(protectedHeader.alg).toBe("EdDSA");
    expect(payload).toEqual({
      sub: user.id,
      role: "USER",
      name: "Reg User",
      email: "login@x.io",
      verified: false,
      iss: "maou3idy-auth",
      aud: "maou3idy",
      iat: expect.any(Number) as number,
      exp: expect.any(Number) as number,
    });
    expect(payload.exp! - payload.iat!).toBe(900);

    const me = await http.get("/auth/me").set("Cookie", jar.header());
    expect(me.status).toBe(200);
    expect((me.body as { sub: string }).sub).toBe(user.id);
  });

  it("register returns 201, sets both cookies and emits one user.created without token", async () => {
    const { res } = await register("reg@x.io");

    expect(res.status).toBe(201);
    const names = setCookieNames(res);
    expect(names).toContain("access_token");
    expect(names.some((n) => SESSION_COOKIE.test(n))).toBe(true);
    const body = res.body as { user: Record<string, unknown> };
    expect(Object.keys(body.user).sort()).toEqual(
      ["email", "id", "name", "phone", "role", "verified"].sort(),
    );

    const created = emitted.filter(
      (e) =>
        e.pattern === "user.created" &&
        (e.data as { email: string }).email === "reg@x.io",
    );
    expect(created).toHaveLength(1);
    const data = created[0].data as Record<string, unknown>;
    expect(data.token).toBeUndefined();
    expect(data).toEqual({
      id: body.user.id,
      email: "reg@x.io",
      name: "Reg User",
      role: "USER",
      verified: false,
    });
  });

  it("register with an existing email is 400 Email already exists", async () => {
    await register("dupe@x.io");

    const { res } = await register("dupe@x.io");

    expect(res.status).toBe(400);
    expect((res.body as { message: string }).message).toBe(
      "Email already exists",
    );
  });

  it("wrong password and unknown email give the same answer", async () => {
    await register("wrongpw@x.io");

    const wrong = await login("wrongpw@x.io", "Wrong-Pass999!");
    const unknown = await login("nobody-here@x.io");

    for (const { res } of [wrong, unknown]) {
      expect(res.status).toBe(401);
      expect((res.body as { message: string }).message).toBe(
        "Invalid email or password",
      );
    }
  });

  it("refresh with a session issues a new access_token", async () => {
    await register("refresh@x.io");
    const { jar } = await login("refresh@x.io");
    const old = jar.get("access_token");
    jar.delete("access_token");
    await new Promise((r) => setTimeout(r, 1100)); // new iat => new token

    const res = jar.take(
      await http.post("/auth/refresh").set("Cookie", jar.header()),
    );

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
    const fresh = jar.get("access_token");
    expect(fresh).toBeDefined();
    expect(fresh).not.toBe(old);
    const me = await http.get("/auth/me").set("Cookie", jar.header());
    expect(me.status).toBe(200);
  });

  it("refresh without a session is 401", async () => {
    const res = await http.post("/auth/refresh");

    expect(res.status).toBe(401);
  });

  it("logout ends the session", async () => {
    await register("logout@x.io");
    const { jar } = await login("logout@x.io");
    const before = jar.header();

    const out = jar.take(
      await http.post("/auth/logout").set("Cookie", jar.header()),
    );

    expect(out.status).toBe(201);
    expect(jar.names().some((n) => SESSION_COOKIE.test(n))).toBe(false);
    expect(jar.get("access_token")).toBeUndefined();
    // The revoked session cannot mint a new token, even with the old cookie.
    const refresh = await http.post("/auth/refresh").set("Cookie", before);
    expect(refresh.status).toBe(401);
    const me = await http.get("/auth/me");
    expect(me.status).toBe(401);
  });

  it("old HS256 token is rejected", async () => {
    await register("hs256@x.io");
    const user = await prisma.user.findUniqueOrThrow({
      where: { email: "hs256@x.io" },
    });
    // The pre-cutover token: same claims, HS256 with the old module's secret.
    const secret = new TextEncoder().encode(
      process.env.SECRET_KEY || "Yassir_SecretKey",
    );
    const token = await new SignJWT({
      sub: user.id,
      role: user.role,
      name: user.name,
      email: user.email,
      verified: user.verified,
    })
      .setProtectedHeader({ alg: "HS256", typ: "JWT" })
      .setIssuedAt()
      .setExpirationTime("1d")
      .sign(secret);

    const me = await http
      .get("/auth/me")
      .set("Cookie", `access_token=${token}`);

    expect(me.status).toBe(401);
  });

  it("banned user's valid token is rejected", async () => {
    await register("banned@x.io");
    const { jar } = await login("banned@x.io");
    expect(
      (await http.get("/auth/me").set("Cookie", jar.header())).status,
    ).toBe(200);

    await prisma.user.update({
      where: { email: "banned@x.io" },
      data: { role: "BANNED" },
    });

    const me = await http.get("/auth/me").set("Cookie", jar.header());
    expect(me.status).toBe(401);
  });

  it("verify/:token accepts an access_token and rejects garbage", async () => {
    await register("verify@x.io");
    const { jar } = await login("verify@x.io");

    const ok = await http.get(`/auth/verify/${jar.get("access_token")}`);
    const bad = await http.get("/auth/verify/not-a-token");

    expect(ok.body).toEqual({ valid: true });
    expect(bad.body).toEqual({ valid: false });
  });

  it("seeded admin can sign in", async () => {
    const { res, jar } = await login(ADMIN.email, ADMIN.password);

    expect(res.status).toBe(201);
    expect((res.body as { user: { role: string } }).user.role).toBe("ADMIN");
    expect(jar.get("access_token")).toBeDefined();
    expect(jar.names().some((n) => SESSION_COOKIE.test(n))).toBe(true);
    const token = decodeJwt(jar.get("access_token")!);
    expect(token.role).toBe("ADMIN");
    expect(token.verified).toBe(true);
    const created = emitted.filter(
      (e) =>
        e.pattern === "user.created" &&
        (e.data as { email: string }).email === ADMIN.email,
    );
    expect(created).toHaveLength(1);
    expect((created[0].data as { token?: string }).token).toBeUndefined();
  });

  it("register with a too-long password is 400, not 500", async () => {
    const res = await http.post("/auth/register").send({
      email: "longpw@x.io",
      password: "Aa1!" + "x".repeat(196),
      name: "Long Pw",
      phone: "0600000000",
    });

    expect(res.status).toBe(400);
  });

  it("logout always expires both session cookie variants and access_token", async () => {
    const withSession = await login(ADMIN.email, ADMIN.password);
    const out = await http
      .post("/auth/logout")
      .set("Cookie", withSession.jar.header());
    const anonymous = await http.post("/auth/logout");

    for (const res of [out, anonymous]) {
      expect(res.status).toBe(201);
      const expired = expiredCookieNames(res);
      expect(expired).toEqual(
        expect.arrayContaining([
          "access_token",
          "maou3idy.session_token",
          "__Secure-maou3idy.session_token",
        ]),
      );
    }
  });

  it("logout reports failure when revoking the session fails", async () => {
    const { jar } = await login(ADMIN.email, ADMIN.password);
    const auth = app.get<Auth>(BETTER_AUTH);
    const spy = jest
      .spyOn(auth.api, "signOut")
      .mockRejectedValueOnce(new Error("db down"));
    try {
      const res = await http.post("/auth/logout").set("Cookie", jar.header());

      expect(res.status).toBeGreaterThanOrEqual(500);
      expect(JSON.stringify(res.body)).not.toContain("Logged out successfully");
    } finally {
      spy.mockRestore();
    }
  });

  it("the JWT plugin's signing endpoints are not reachable over HTTP", async () => {
    const origin = process.env.FRONTEND_URL ?? "http://localhost:8000";
    const signJwt = await http
      .post("/auth/ba/sign-jwt")
      .set("Origin", origin)
      .send({ payload: { sub: "x", role: "ADMIN" } });
    const token = await http.get("/auth/ba/token").set("Origin", origin);

    expect(signJwt.status).toBe(404);
    expect(token.status).toBe(404);
  });
});
