import {
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
} from "@nestjs/common";
import { PrismaService } from "src/prisma/prisma.service";
import { BETTER_AUTH } from "src/better-auth/auth";
import type { Auth } from "src/better-auth/auth";

@Injectable()
export class SeedService implements OnApplicationBootstrap {
  private readonly logger = new Logger(SeedService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(BETTER_AUTH) private readonly auth: Auth,
  ) {}

  async onApplicationBootstrap() {
    await this.seedAdmin().catch((error) => {
      this.logger.error("Admin seed failed", error);
    });
  }

  private async seedAdmin() {
    const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
    const password = process.env.ADMIN_PASSWORD;
    const name = process.env.ADMIN_NAME;

    if (!email || !password || !name) {
      this.logger.warn(
        "ADMIN_EMAIL / ADMIN_PASSWORD / ADMIN_NAME not all set — skipping admin seed",
      );
      return;
    }

    const ctx = await this.auth.$context;
    const existing = await this.prisma.user.findUnique({ where: { email } });
    if (existing) {
      if (existing.role !== "ADMIN") {
        this.logger.warn(
          `A user already exists at ${email} but isn't ADMIN (role=${existing.role}) — leaving it alone. Change ADMIN_EMAIL or promote them manually if this was meant to be the admin account.`,
        );
      } else if (
        !(await this.prisma.account.findFirst({
          where: { userId: existing.id, providerId: "credential" },
        }))
      ) {
        // A previous seed created the user but died before linking: repair it,
        // otherwise the admin could never sign in.
        await ctx.internalAdapter.linkAccount({
          userId: existing.id,
          providerId: "credential",
          accountId: existing.id,
          password: await ctx.password.hash(password),
        });
        this.logger.warn(
          `Admin account ${email} had no credential account — linked one.`,
        );
      } else {
        this.logger.log(
          `Admin account ${email} already exists — nothing to seed.`,
        );
      }
      return;
    }

    // Created through Better Auth's internal adapter so the admin gets a
    // credential account (and can sign in), and the user.create.after hook
    // runs the usual side effects and emits user.created once. Hash first so
    // nothing that can fail sits between createUser and linkAccount; if the
    // link still fails, the next boot repairs it (branch above).
    const hashed = await ctx.password.hash(password);
    const user = await ctx.internalAdapter.createUser(
      { email, name, emailVerified: true, role: "ADMIN" },
      { method: "admin" },
    );
    await ctx.internalAdapter.linkAccount({
      userId: user.id,
      providerId: "credential",
      accountId: user.id,
      password: hashed,
    });
    await this.prisma.auditlog.create({
      data: {
        user_id: user.id,
        action: "Admin account seeded on startup",
      },
    });

    this.logger.log(`Seeded admin account: ${email}`);
  }
}
