import { readFileSync, readdirSync } from "fs";
import { AddressInfo, createServer } from "net";
import { join } from "path";
import { Test } from "@nestjs/testing";
import { NestExpressApplication } from "@nestjs/platform-express";
import * as bcrypt from "bcrypt";
import { UnsecuredJWT } from "jose";
import { of } from "rxjs";
import request from "supertest";
import type { Response as HttpResponse } from "supertest";
import { AppModule } from "src/app.module";
import { configureApp } from "src/main";
import { PrismaService } from "src/prisma/prisma.service";
import { RabbitMqService } from "src/rabbitmq/rabbitmq.service";

export type Emitted = { pattern: string; data: unknown };

let current: NestExpressApplication | undefined;

/** A free TCP port on localhost. */
async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

/**
 * Boots AppModule like main.ts does, with RabbitMQ emits recorded instead of sent.
 * The app listens on a real port and AUTH_JWKS_URL points at it, so the guard
 * fetches the JWKS over HTTP exactly as it does in production.
 */
export async function bootApp() {
  const emitted: Emitted[] = [];
  const port = await freePort();
  process.env.AUTH_JWKS_URL = `http://127.0.0.1:${port}/auth/ba/jwks`;
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(RabbitMqService)
    .useValue({
      onModuleInit: () => undefined,
      emit: (pattern: string, data: unknown) => {
        emitted.push({ pattern, data });
        return of(undefined);
      },
    })
    .compile();

  const app = moduleRef.createNestApplication<NestExpressApplication>({
    bodyParser: false,
  });
  configureApp(app);
  await app.listen(port, "127.0.0.1");
  current = app;
  return { app, http: request(app.getHttpServer()), emitted };
}

/** The credential backfill statement from the better_auth migration. */
function backfillSql(): string {
  const dir = join(__dirname, "..", "prisma", "migrations");
  const migration = readdirSync(dir).find((d) => d.endsWith("_better_auth"));
  if (!migration) throw new Error("better_auth migration not found");
  const sql = readFileSync(join(dir, migration, "migration.sql"), "utf8");
  const match = /-- backfill:start\n([\s\S]*?)-- backfill:end/.exec(sql);
  if (!match) throw new Error("backfill markers not found in migration.sql");
  return match[1];
}

/** Inserts a user the pre-Better-Auth way, then runs the migration's backfill. */
export async function seedLegacyUser(input: {
  email: string;
  password: string;
  role?: "USER" | "ADMIN" | "DOCTOR" | "PENDING_DOCTOR" | "REJECTED" | "BANNED";
  verified?: boolean;
}) {
  if (!current) throw new Error("call bootApp() before seedLegacyUser()");
  const prisma = current.get(PrismaService);
  const user = await prisma.user.create({
    data: {
      email: input.email,
      name: input.email.split("@")[0],
      password: await bcrypt.hash(input.password, 10),
      role: input.role ?? "USER",
      verified: input.verified ?? true,
    },
  });
  await prisma.$executeRawUnsafe(backfillSql());
  return user;
}

const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";

/** Minimal cookie jar (supertest agents will not send Secure cookies over http). */
export class Jar {
  private cookies = new Map<string, string>();

  take(res: HttpResponse) {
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

  header() {
    return [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
  }
}

export type GoogleProfile = { sub: string; email: string; name: string };

/**
 * Google is never contacted: global fetch is stubbed for Google's token
 * endpoint, which answers with an unsigned id_token carrying `profile` (Better
 * Auth's Google provider reads the profile by decoding the id_token from the
 * code exchange). Every other URL, e.g. the guard's JWKS fetch, goes through.
 */
export function stubGoogle(profile: GoogleProfile) {
  const realFetch = globalThis.fetch;
  return jest
    .spyOn(globalThis, "fetch")
    .mockImplementation(
      async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
        const url =
          typeof input === "string"
            ? input
            : input instanceof URL
              ? input.href
              : input.url;
        if (url.startsWith(GOOGLE_TOKEN_URL)) {
          const idToken = new UnsecuredJWT({
            ...profile,
            email_verified: true,
            picture: "https://example.test/p.png",
          })
            .setIssuer("https://accounts.google.com")
            .setAudience("e2e-client-id")
            .setIssuedAt()
            .setExpirationTime("1h")
            .encode();
          return new Response(
            JSON.stringify({
              access_token: "google-access-token",
              id_token: idToken,
              token_type: "Bearer",
              expires_in: 3600,
              scope: "openid email profile",
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        if (/google(apis)?\.com/.test(url)) {
          throw new Error(`test must not call Google: ${url}`);
        }
        return realFetch(input, init);
      },
    );
}
