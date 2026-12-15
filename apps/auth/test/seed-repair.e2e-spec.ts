import { bootApp } from "./helpers";
import { PrismaService } from "src/prisma/prisma.service";

const ADMIN = {
  email: "half-seeded-admin@x.io",
  password: "Admin-Pass123!",
  name: "Half Seeded",
};

describe("admin seed repair", () => {
  afterAll(() => {
    delete process.env.ADMIN_EMAIL;
    delete process.env.ADMIN_PASSWORD;
    delete process.env.ADMIN_NAME;
  });

  it("an existing ADMIN with no credential account is repaired on boot and can sign in", async () => {
    // A previous boot that died after creating the user but before linking.
    const first = await bootApp();
    const prisma = first.app.get(PrismaService);
    const user = await prisma.user.create({
      data: {
        email: ADMIN.email,
        name: ADMIN.name,
        password: "",
        role: "ADMIN",
        verified: true,
      },
    });
    await first.app.close();

    process.env.ADMIN_EMAIL = ADMIN.email;
    process.env.ADMIN_PASSWORD = ADMIN.password;
    process.env.ADMIN_NAME = ADMIN.name;
    const { app, http } = await bootApp();
    try {
      const accounts = await app.get(PrismaService).account.findMany({
        where: { userId: user.id, providerId: "credential" },
      });
      expect(accounts).toHaveLength(1);

      const res = await http
        .post("/auth/login")
        .send({ email: ADMIN.email, password: ADMIN.password });
      expect(res.status).toBe(201);
      expect((res.body as { user: { id: string } }).user.id).toBe(user.id);
    } finally {
      await app.close();
    }
  });
});
