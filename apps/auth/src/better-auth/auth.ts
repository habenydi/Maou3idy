import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { jwt } from "better-auth/plugins";
import * as bcrypt from "bcrypt";
import { Role } from "@prisma/client";
import type { PrismaClient } from "@prisma/client";
import { readAuthEnv } from "./auth-env";
import { JWT_AUDIENCE, JWT_ISSUER } from "./verify-access-token";

export const BETTER_AUTH = "BETTER_AUTH";
export const COOKIE_PREFIX = "maou3idy";
/** Nest token for the JWKS key getter the guard verifies `access_token` with. */
export const JWKS_KEY = "JWKS_KEY";

export const BETTER_AUTH_BASE_PATH = "/auth/ba";
// Defined next to verifyAccessToken (which slots copies verbatim) so issuer and
// verifier share one source.
export { JWT_ISSUER, JWT_AUDIENCE };

const DAY = 60 * 60 * 24;
const BCRYPT_COST = 10;

/** Audit log, user count and welcome notification for a new user. */
async function onUserCreated(
  prisma: PrismaClient,
  user: { id: string; email: string; name: string },
) {
  await prisma.$transaction(async (tx) => {
    await tx.auditlog.create({
      data: {
        user_id: user.id,
        action: "User registered with email: " + user.email,
      },
    });
    const stats = await tx.stats.findFirst();
    if (!stats) {
      await tx.stats.create({ data: { TotalUsers: 1 } });
    } else {
      await tx.stats.update({
        where: { id: stats.id },
        data: { TotalUsers: { increment: 1 } },
      });
    }
    await tx.notification.create({
      data: {
        user_id: user.id,
        message: `Welcome ${user.name}! Thank you for registering. Please verify your email to access all features.`,
        title: "Welcome to Our Platform!",
        isRead: false,
      },
    });
  });
}

export function createAuth(
  prisma: PrismaClient,
  emit: (pattern: string, data: unknown) => void,
) {
  // Throws at boot when required config is missing or invalid.
  const env = readAuthEnv();
  return betterAuth({
    databaseHooks: {
      session: {
        create: {
          // No session for a BANNED user, whatever the sign-in path (Nest
          // login, Google callback). Returning false makes Better Auth's
          // createSession return null: sign-in then fails with an APIError
          // and the OAuth callback redirects to its error URL.
          before: async (session) => {
            const user = await prisma.user.findUnique({
              where: { id: session.userId },
              select: { role: true },
            });
            if (user?.role === Role.BANNED) return false;
          },
        },
      },
      user: {
        create: {
          // Runs once for every creation path (register, seed, Google),
          // replacing the side effects the old register() did by hand.
          after: async (user) => {
            const role = (user as { role?: string }).role ?? "USER";
            await onUserCreated(prisma, user);
            emit("user.created", {
              id: user.id,
              email: user.email,
              name: user.name,
              role,
              verified: user.emailVerified,
            });
          },
        },
      },
    },
    basePath: BETTER_AUTH_BASE_PATH,
    // Origin only: with a path of its own Better Auth would ignore basePath.
    baseURL: env.baseURL,
    secret: env.secret,
    trustedOrigins: [process.env.FRONTEND_URL ?? "http://localhost:8000"],
    database: prismaAdapter(prisma, { provider: "postgresql" }),
    disabledPaths: ["/token"],
    advanced: {
      cookiePrefix: COOKIE_PREFIX,
      // Ids stay string UUIDs, like the existing User ids.
      database: { generateId: "uuid" },
    },
    session: {
      expiresIn: 7 * DAY,
      updateAge: DAY,
    },
    socialProviders: {
      google: {
        clientId: process.env.GOOGLE_CLIENT_ID ?? "",
        clientSecret: process.env.GOOGLE_CLIENT_SECRET ?? "",
      },
    },
    account: {
      // Today's Google users already exist (with a credential account from the
      // backfill); their first Google sign-in links to them by email.
      accountLinking: { enabled: true, trustedProviders: ["google"] },
    },
    user: {
      modelName: "user",
      fields: { emailVerified: "verified" },
      additionalFields: {
        role: {
          type: "string",
          required: false,
          input: false,
          defaultValue: "USER",
        },
        phone: {
          type: "string",
          required: false,
          input: true,
          defaultValue: "",
        },
        hide_doctor_button: {
          type: "boolean",
          required: false,
          input: false,
          defaultValue: false,
        },
      },
    },
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 8,
      revokeSessionsOnPasswordReset: true,
      // Better Auth's one-time token; the notification service builds the link.
      sendResetPassword: ({ user, token }) => {
        // emit is fire and forget; Better Auth runs this in the background.
        emit("user.forget_password", {
          id: user.id,
          email: user.email,
          name: user.name,
          token,
        });
        return Promise.resolve();
      },
      password: {
        hash: (password) => bcrypt.hash(password, BCRYPT_COST),
        verify: ({ hash, password }) => bcrypt.compare(password, hash),
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      // The link must not log anyone in: the Nest route verifies for the
      // caller's own session, and the public Better Auth route sets no cookie.
      autoSignInAfterVerification: false,
      sendVerificationEmail: ({ user, token }) => {
        emit("user.verify_email", {
          id: user.id,
          email: user.email,
          name: user.name,
          token,
        });
        return Promise.resolve();
      },
      afterEmailVerification: async (user) => {
        await prisma.$transaction(async (tx) => {
          await tx.auditlog.create({
            data: {
              user_id: user.id,
              action: "User verified their email: " + user.email,
            },
          });
          await tx.notification.create({
            data: {
              user_id: user.id,
              message: `Your email has been verified successfully.`,
              title: "Email Verified",
              isRead: false,
            },
          });
        });
      },
    },
    plugins: [
      jwt({
        jwks: {
          keyPairConfig: { alg: "EdDSA", crv: "Ed25519" },
        },
        jwt: {
          issuer: JWT_ISSUER,
          audience: JWT_AUDIENCE,
          expirationTime: "15m",
          definePayload: ({ user }) => ({
            sub: user.id,
            role: user.role as string,
            name: user.name,
            email: user.email,
            verified: user.emailVerified,
          }),
        },
        disableSettingJwtHeader: true,
      }),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;
