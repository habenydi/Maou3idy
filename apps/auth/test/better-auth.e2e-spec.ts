import { NestExpressApplication } from "@nestjs/platform-express";
import { Auth, BETTER_AUTH } from "src/better-auth/auth";
import { PrismaService } from "src/prisma/prisma.service";
import { bootApp, seedLegacyUser } from "./helpers";

describe("Better Auth core", () => {
  let app: NestExpressApplication;
  let http: Awaited<ReturnType<typeof bootApp>>["http"];
  let auth: Auth;
  let prisma: PrismaService;

  beforeAll(async () => {
    ({ app, http } = await bootApp());
    auth = app.get<Auth>(BETTER_AUTH);
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await app?.close();
  });

  it("legacy bcrypt user signs in through Better Auth", async () => {
    const seeded = await seedLegacyUser({
      email: "old@x.io",
      password: "password123",
    });

    const res = await auth.api.signInEmail({
      body: { email: "old@x.io", password: "password123" },
    });

    expect(res.user.id).toBe(seeded.id);
  });

  it("migration backfills one credential account per password user", async () => {
    const seeded = await seedLegacyUser({
      email: "backfill@x.io",
      password: "password123",
    });

    const accounts = await prisma.account.findMany({
      where: { providerId: "credential", userId: seeded.id },
    });

    expect(accounts).toHaveLength(1);
    expect(accounts[0].password).toBe(seeded.password);
  });

  it("jwks endpoint serves an Ed25519 key", async () => {
    const res = await http.get("/auth/ba/jwks");

    const body = res.body as { keys: { crv?: string }[] };
    expect(res.status).toBe(200);
    expect(body.keys[0].crv).toBe("Ed25519");
  });

  it("new sign-up stores a bcrypt hash", async () => {
    const res = await auth.api.signUpEmail({
      body: { email: "new@x.io", password: "password123", name: "New User" },
    });

    const account = await prisma.account.findFirst({
      where: { providerId: "credential", userId: res.user.id },
    });

    expect(account?.password).toMatch(/^\$2/);
  });
});
