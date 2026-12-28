import { NestExpressApplication } from "@nestjs/platform-express";
import type { Response } from "supertest";
import { PrismaService } from "src/prisma/prisma.service";
import { bootApp, Emitted } from "./helpers";

const SESSION_COOKIE = /^(__Secure-)?maou3idy\.session_token$/;

/** Minimal cookie jar (supertest agents will not send Secure cookies over http). */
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

  set(name: string, value: string) {
    this.cookies.set(name, value);
  }

  header() {
    return [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
  }
}

function setCookieNames(res: Response): string[] {
  const raw = res.headers["set-cookie"] as unknown as string[] | undefined;
  return (raw ?? [])
    .filter((line) => !/max-age=0/i.test(line))
    .map((line) => line.split("=")[0].trim());
}

function bodyOf(res: Response) {
  return res.body as { message: string; user: Record<string, unknown> };
}

type TokenEvent = { id: string; email: string; name: string; token: string };

describe("email verification, password reset, change password", () => {
  let app: NestExpressApplication;
  let http: Awaited<ReturnType<typeof bootApp>>["http"];
  let emitted: Emitted[];
  let prisma: PrismaService;

  beforeAll(async () => {
    ({ app, http, emitted } = await bootApp());
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await app?.close();
  });

  const PASSWORD = "Password123!";

  async function register(email: string) {
    const jar = new Jar();
    const res = await http.post("/auth/register").send({
      email,
      password: PASSWORD,
      name: "Flow User",
      phone: "0600000000",
    });
    jar.take(res);
    return { res, jar };
  }

  async function login(email: string, password = PASSWORD) {
    const jar = new Jar();
    const res = await http.post("/auth/login").send({ email, password });
    jar.take(res);
    return { res, jar };
  }

  function eventsFor(pattern: string, email: string) {
    return emitted.filter(
      (e) =>
        e.pattern === pattern && (e.data as { email: string }).email === email,
    );
  }

  async function forgot(email: string) {
    const before = eventsFor("user.forget_password", email).length;
    const res = await http.post("/auth/forgot-password").send({ email });
    const events = eventsFor("user.forget_password", email);
    return {
      res,
      count: events.length - before,
      event: events[events.length - 1]?.data as TokenEvent | undefined,
    };
  }

  it("register emits user.verify_email with a token, and verify_email with it sets verified and a fresh access_token", async () => {
    const { res, jar } = await register("ef-verify@x.io");
    expect(res.status).toBe(201);

    const events = eventsFor("user.verify_email", "ef-verify@x.io");
    expect(events).toHaveLength(1);
    const data = events[0].data as TokenEvent;
    expect(data.id).toEqual(expect.any(String));
    expect(data.name).toBe("Flow User");
    expect(data.token).toEqual(expect.any(String));
    // user.created carries no token.
    expect(
      eventsFor("user.created", "ef-verify@x.io")[0].data as object,
    ).not.toHaveProperty("token");

    const verify = await http
      .get(`/auth/verify_email/token=${data.token}`)
      .set("Cookie", jar.header());
    expect(verify.status).toBe(200);
    expect(bodyOf(verify).message).toBe("Email verified successfully");
    expect(bodyOf(verify).user).toMatchObject({
      id: data.id,
      email: "ef-verify@x.io",
      verified: true,
    });
    // The caller keeps their session cookie; only access_token is re-issued.
    expect(setCookieNames(verify)).toEqual(["access_token"]);
    expect(jar.header()).toMatch(/session_token=/);

    const row = await prisma.user.findUniqueOrThrow({ where: { id: data.id } });
    expect(row.verified).toBe(true);
    jar.take(verify);
    const me = await http.get("/auth/me").set("Cookie", jar.header());
    expect(me.status).toBe(200);
    expect((me.body as { verified: boolean }).verified).toBe(true);
  });

  it("the public Better Auth verify-email route does not sign anyone in", async () => {
    await register("ef-pubverify@x.io");
    const data = eventsFor("user.verify_email", "ef-pubverify@x.io")[0]
      .data as TokenEvent;

    const res = await http.get(`/auth/ba/verify-email?token=${data.token}`);

    expect(setCookieNames(res)).toEqual([]);
  });

  it("verify_email by the owner again, once verified, is 200 with no new cookies", async () => {
    const { jar } = await register("ef-again@x.io");
    const data = eventsFor("user.verify_email", "ef-again@x.io")[0]
      .data as TokenEvent;
    const first = await http
      .get(`/auth/verify_email/token=${data.token}`)
      .set("Cookie", jar.header());
    expect(first.status).toBe(200);
    jar.take(first);

    const second = await http
      .get(`/auth/verify_email/token=${data.token}`)
      .set("Cookie", jar.header());

    expect(second.status).toBe(200);
    expect(setCookieNames(second)).toEqual([]);
  });

  it("another logged-in user cannot use someone else's verify link", async () => {
    await register("ef-owner@x.io");
    const { jar: other } = await register("ef-intruder@x.io");
    const data = eventsFor("user.verify_email", "ef-owner@x.io")[0]
      .data as TokenEvent;

    const res = await http
      .get(`/auth/verify_email/token=${data.token}`)
      .set("Cookie", other.header());

    expect(res.status).toBe(403);
    expect(setCookieNames(res)).toEqual([]);
    const owner = await prisma.user.findUniqueOrThrow({
      where: { id: data.id },
    });
    expect(owner.verified).toBe(false);
    const me = await http.get("/auth/me").set("Cookie", other.header());
    expect((me.body as { email: string }).email).toBe("ef-intruder@x.io");
  });

  it("verify_email with a garbage token is 403", async () => {
    const { jar } = await register("ef-verify-bad@x.io");
    const res = await http
      .get("/auth/verify_email/token=not-a-token")
      .set("Cookie", jar.header());
    expect(res.status).toBe(403);
  });

  it("forgot-password emits user.forget_password; reset with its token changes the password", async () => {
    await register("ef-reset@x.io");
    const { res, event } = await forgot("ef-reset@x.io");
    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      statusCode: 200,
      message: "If an account exists, a reset link has been sent to your email",
    });
    expect(event).toMatchObject({ email: "ef-reset@x.io", name: "Flow User" });
    expect(event?.token).toEqual(expect.any(String));

    const reset = await http
      .patch(`/auth/reset-password/token=${event!.token}`)
      .send({ new_password: "Brand-New-Pass1" });
    expect(reset.status).toBe(200);
    expect(bodyOf(reset).message).toBe("Password reset successful");
    expect(bodyOf(reset).user).toMatchObject({
      email: "ef-reset@x.io",
      verified: true,
    });
    const names = setCookieNames(reset);
    expect(names).toContain("access_token");
    expect(names.some((n) => SESSION_COOKIE.test(n))).toBe(true);

    expect((await login("ef-reset@x.io", PASSWORD)).res.status).toBe(401);
    expect((await login("ef-reset@x.io", "Brand-New-Pass1")).res.status).toBe(
      201,
    );

    // One-time: the same token cannot be used again.
    const again = await http
      .patch(`/auth/reset-password/token=${event!.token}`)
      .send({ new_password: "Another-Pass12" });
    expect(again.status).toBe(403);
  });

  it("reset token is not a login token", async () => {
    await register("ef-notlogin@x.io");
    const { event } = await forgot("ef-notlogin@x.io");
    const me = await http
      .get("/auth/me")
      .set("Cookie", `access_token=${event!.token}`);
    expect(me.status).toBe(401);
  });

  it("access_token is not a reset token", async () => {
    const { jar } = await register("ef-notreset@x.io");
    const res = await http
      .patch(`/auth/reset-password/token=${jar.get("access_token")}`)
      .send({ new_password: "Brand-New-Pass1" });
    expect(res.status).toBe(403);
  });

  it("reset revokes other sessions", async () => {
    await register("ef-revoke@x.io");
    const other = await login("ef-revoke@x.io");
    expect(other.res.status).toBe(201);
    const before = await http
      .post("/auth/refresh")
      .set("Cookie", other.jar.header());
    expect(before.status).toBe(200);

    const { event } = await forgot("ef-revoke@x.io");
    const reset = await http
      .patch(`/auth/reset-password/token=${event!.token}`)
      .send({ new_password: "Brand-New-Pass1" });
    expect(reset.status).toBe(200);

    const after = await http
      .post("/auth/refresh")
      .set("Cookie", other.jar.header());
    expect(after.status).toBe(401);

    // The session the reset itself created works.
    const mine = new Jar();
    mine.take(reset);
    const refreshed = await http
      .post("/auth/refresh")
      .set("Cookie", mine.header());
    expect(refreshed.status).toBe(200);
  });

  it("forgot-password for unknown email answers the same 200 message and emits nothing", async () => {
    const { res, count } = await forgot("ef-nobody@x.io");
    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      statusCode: 200,
      message: "If an account exists, a reset link has been sent to your email",
    });
    expect(count).toBe(0);
  });

  it("reset with a too-short password is 400", async () => {
    await register("ef-short@x.io");
    const { event } = await forgot("ef-short@x.io");
    const res = await http
      .patch(`/auth/reset-password/token=${event!.token}`)
      .send({ new_password: "short" });
    expect(res.status).toBe(400);
  });

  it("change-password: wrong old password is 401 Wrong password", async () => {
    const { jar } = await register("ef-chg-wrong@x.io");
    const res = await http
      .patch("/auth/change-password")
      .set("Cookie", jar.header())
      .send({ old_password: "Nope-Nope-123", new_password: "Brand-New-Pass1" });
    expect(res.status).toBe(401);
    expect(bodyOf(res).message).toBe("Wrong password");
  });

  it("change-password changes the password, keeps this session and revokes the others", async () => {
    await register("ef-chg@x.io");
    const mine = (await login("ef-chg@x.io")).jar;
    const other = (await login("ef-chg@x.io")).jar;

    const res = await http
      .patch("/auth/change-password")
      .set("Cookie", mine.header())
      .send({ old_password: PASSWORD, new_password: "Brand-New-Pass1" });
    expect(res.status).toBe(200);
    expect(bodyOf(res).message).toBe("Password changed successfully");
    mine.take(res);

    expect((await login("ef-chg@x.io", PASSWORD)).res.status).toBe(401);
    expect((await login("ef-chg@x.io", "Brand-New-Pass1")).res.status).toBe(
      201,
    );

    const stillMine = await http
      .post("/auth/refresh")
      .set("Cookie", mine.header());
    expect(stillMine.status).toBe(200);
    const revoked = await http
      .post("/auth/refresh")
      .set("Cookie", other.header());
    expect(revoked.status).toBe(401);
  });
});
