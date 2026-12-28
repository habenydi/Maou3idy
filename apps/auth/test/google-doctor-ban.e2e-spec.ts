import { NestExpressApplication } from "@nestjs/platform-express";
import { decodeJwt } from "jose";
import { CloudinaryService } from "src/cloudinary/cloudinary.service";
import { PrismaService } from "src/prisma/prisma.service";
import {
  bootApp,
  Emitted,
  GoogleProfile,
  Jar,
  seedLegacyUser,
  stubGoogle,
} from "./helpers";

const FRONTEND_URL = "http://localhost:8000";

describe("Google sign-in, doctor registration, ban/delete", () => {
  let app: NestExpressApplication;
  let http: Awaited<ReturnType<typeof bootApp>>["http"];
  let emitted: Emitted[];
  let prisma: PrismaService;

  beforeAll(async () => {
    ({ app, http, emitted } = await bootApp());
    prisma = app.get(PrismaService);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await app?.close();
  });

  const PASSWORD = "Password123!";

  function eventsFor(pattern: string, email: string) {
    return emitted.filter(
      (e) =>
        e.pattern === pattern && (e.data as { email: string }).email === email,
    );
  }

  async function login(email: string, password = PASSWORD) {
    const jar = new Jar();
    const res = await http.post("/auth/login").send({ email, password });
    expect(res.status).toBe(201);
    jar.take(res);
    return jar;
  }

  /** The browser's round trip: /auth/google, Google, BA callback, /auth/google/done. */
  async function googleSignIn(profile: GoogleProfile) {
    stubGoogle(profile);
    const jar = new Jar();

    const start = jar.take(await http.get("/auth/google"));
    expect(start.status).toBe(302);
    const googleUrl = new URL(start.headers.location);
    expect(googleUrl.origin).toBe("https://accounts.google.com");
    const state = googleUrl.searchParams.get("state");
    expect(state).toEqual(expect.any(String));

    const callback = jar.take(
      await http
        .get("/auth/ba/callback/google")
        .query({ code: "fake-google-code", state })
        .set("Cookie", jar.header()),
    );
    expect(callback.status).toBe(302);
    const doneUrl = new URL(callback.headers.location, "http://localhost:8081");
    // Better Auth refused the sign-in (e.g. a banned user) and went straight
    // to the error page.
    if (doneUrl.pathname !== "/auth/google/done") {
      return { jar, done: callback };
    }

    const done = jar.take(
      await http.get(doneUrl.pathname).set("Cookie", jar.header()),
    );
    return { jar, done };
  }

  it("existing user signing in with Google is linked, not duplicated", async () => {
    const email = "gdb-google-existing@x.io";
    const existing = await seedLegacyUser({ email, password: PASSWORD });
    const createdBefore = eventsFor("user.created", email).length;

    const { jar, done } = await googleSignIn({
      sub: "google-sub-existing",
      email,
      name: "Existing Google",
    });

    expect(done.status).toBe(302);
    expect(done.headers.location).toBe(`${FRONTEND_URL}/google-callback`);
    const token = jar.get("access_token");
    expect(token).toEqual(expect.any(String));
    expect(decodeJwt(token!).sub).toBe(existing.id);

    expect(await prisma.user.count({ where: { email } })).toBe(1);
    const accounts = await prisma.account.findMany({
      where: { userId: existing.id, providerId: "google" },
    });
    expect(accounts).toHaveLength(1);
    expect(accounts[0].accountId).toBe("google-sub-existing");
    expect(eventsFor("user.created", email).length).toBe(createdBefore);

    // A second sign-in reuses the linked account.
    await googleSignIn({
      sub: "google-sub-existing",
      email,
      name: "Existing Google",
    });
    expect(await prisma.user.count({ where: { email } })).toBe(1);
    expect(
      await prisma.account.count({
        where: { userId: existing.id, providerId: "google" },
      }),
    ).toBe(1);
  });

  it("new Google user is created verified and gets no verification mail", async () => {
    const email = "gdb-google-new@x.io";
    const { jar, done } = await googleSignIn({
      sub: "google-sub-new",
      email,
      name: "New Google",
    });

    expect(done.status).toBe(302);
    expect(done.headers.location).toBe(`${FRONTEND_URL}/google-callback`);

    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    expect(user.verified).toBe(true);
    expect(user.name).toBe("New Google");
    expect(
      await prisma.account.count({
        where: { userId: user.id, providerId: "google" },
      }),
    ).toBe(1);

    expect(eventsFor("user.verify_email", email)).toHaveLength(0);
    const created = eventsFor("user.created", email);
    expect(created).toHaveLength(1);
    expect(created[0].data).toEqual({
      id: user.id,
      email,
      name: "New Google",
      role: "USER",
      verified: true,
    });

    const claims = decodeJwt(jar.get("access_token")!);
    expect(claims.sub).toBe(user.id);
    expect(claims.verified).toBe(true);

    // The session works like any other: refresh succeeds.
    const refreshed = await http
      .post("/auth/refresh")
      .set("Cookie", jar.header());
    expect(refreshed.status).toBe(200);
  });

  it("/auth/google/done without a session redirects to login instead of failing", async () => {
    const res = await http.get("/auth/google/done");
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe(`${FRONTEND_URL}/login?error=google`);
    const jar = new Jar();
    jar.take(res);
    expect(jar.get("access_token")).toBeUndefined();
  });

  it("a banned user signing in with Google gets no access_token and no live session", async () => {
    const email = "gdb-google-banned@x.io";
    const banned = await seedLegacyUser({
      email,
      password: PASSWORD,
      role: "BANNED",
    });

    const { jar, done } = await googleSignIn({
      sub: "google-sub-banned",
      email,
      name: "Banned Google",
    });

    // Better Auth refuses the session itself, so its callback goes straight
    // to the login error page and /auth/google/done is never reached.
    expect(done.status).toBe(302);
    expect(done.headers.location).toMatch(
      new RegExp(`^${FRONTEND_URL}/login\\?error=google(&|$)`),
    );
    expect(jar.get("access_token")).toBeUndefined();
    expect(jar.get("maou3idy.session_token")).toBeUndefined();
    expect(await prisma.session.count({ where: { userId: banned.id } })).toBe(
      0,
    );
  });

  describe("doctor-register", () => {
    function doctorForm(req: ReturnType<typeof http.post>, email: string) {
      return req
        .field("name", "Dr Test")
        .field("email", email)
        .field(
          "location",
          JSON.stringify({
            address: "1 Main St",
            city: "Rabat",
            state: "RS",
            zip_code: "10000",
            country: "MA",
          }),
        )
        .field("languages", "fr")
        .field("languages", "ar")
        .field("speciality", "Cardiology")
        .field("license_number", "LIC-1")
        .field("experience", "5")
        .field("bio", "Bio")
        .field("phone", "0600000000")
        .attach("medical_license", Buffer.from("%PDF-1.4 test"), "license.pdf");
    }

    beforeEach(() => {
      jest
        .spyOn(CloudinaryService.prototype, "uploadImage")
        .mockResolvedValue("https://cdn.test/license.pdf");
    });

    it("doctor-register without session is 401", async () => {
      const email = "gdb-doc-anon@x.io";
      const user = await seedLegacyUser({ email, password: PASSWORD });
      const res = await doctorForm(http.post("/auth/doctor-register"), email);
      expect(res.status).toBe(401);
      const after = await prisma.user.findUniqueOrThrow({
        where: { id: user.id },
      });
      expect(after.role).toBe("USER");
    });

    it("doctor-register files for the caller, not the body email", async () => {
      const a = await seedLegacyUser({
        email: "gdb-doc-a@x.io",
        password: PASSWORD,
      });
      const b = await seedLegacyUser({
        email: "gdb-doc-b@x.io",
        password: PASSWORD,
      });
      const jar = await login(a.email);

      const res = await doctorForm(
        http.post("/auth/doctor-register").set("Cookie", jar.header()),
        b.email,
      );
      expect(res.status).toBe(201);
      expect((res.body as { user: { id: string } }).user.id).toBe(a.id);

      const afterA = await prisma.user.findUniqueOrThrow({
        where: { id: a.id },
      });
      const afterB = await prisma.user.findUniqueOrThrow({
        where: { id: b.id },
      });
      expect(afterA.role).toBe("PENDING_DOCTOR");
      expect(afterB.role).toBe("USER");
      expect(await prisma.doctor.count({ where: { user_id: a.id } })).toBe(1);
      expect(await prisma.doctor.count({ where: { user_id: b.id } })).toBe(0);
    });

    it("doctor-register unverified caller is 400", async () => {
      const u = await seedLegacyUser({
        email: "gdb-doc-unverified@x.io",
        password: PASSWORD,
        verified: false,
      });
      const jar = await login(u.email);
      const res = await doctorForm(
        http.post("/auth/doctor-register").set("Cookie", jar.header()),
        u.email,
      );
      expect(res.status).toBe(400);
      expect((res.body as { message: string }).message).toBe(
        "The email is not verified",
      );
      const after = await prisma.user.findUniqueOrThrow({
        where: { id: u.id },
      });
      expect(after.role).toBe("USER");
    });
  });

  describe("admin ban/delete", () => {
    let admin: Jar;

    beforeAll(async () => {
      await seedLegacyUser({
        email: "gdb-admin@x.io",
        password: PASSWORD,
        role: "ADMIN",
      });
      admin = await login("gdb-admin@x.io");
    });

    it("ban revokes sessions", async () => {
      const u = await seedLegacyUser({
        email: "gdb-ban@x.io",
        password: PASSWORD,
      });
      const jar = await login(u.email);
      expect(
        (await http.post("/auth/refresh").set("Cookie", jar.header())).status,
      ).toBe(200);

      const ban = await http
        .patch(`/admin/users/${u.id}/ban`)
        .set("Cookie", admin.header());
      expect(ban.status).toBe(200);

      expect(await prisma.session.count({ where: { userId: u.id } })).toBe(0);
      const refresh = await http
        .post("/auth/refresh")
        .set("Cookie", jar.header());
      expect(refresh.status).toBe(401);
      const me = await http.get("/auth/me").set("Cookie", jar.header());
      expect(me.status).toBe(401);
    });

    it("delete revokes sessions", async () => {
      const u = await seedLegacyUser({
        email: "gdb-delete@x.io",
        password: PASSWORD,
      });
      const jar = await login(u.email);

      const del = await http
        .delete(`/admin/users/${u.id}`)
        .set("Cookie", admin.header());
      expect(del.status).toBe(200);
      expect((del.body as { status: string }).status).toBe("deleted");

      expect(await prisma.session.count({ where: { userId: u.id } })).toBe(0);
      const refresh = await http
        .post("/auth/refresh")
        .set("Cookie", jar.header());
      expect(refresh.status).toBe(401);
    });
  });
});
