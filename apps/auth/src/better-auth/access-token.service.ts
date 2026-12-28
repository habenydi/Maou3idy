import { Inject, Injectable, UnauthorizedException } from "@nestjs/common";
import type { CookieOptions, Response } from "express";
import { Role } from "@prisma/client";
import { PrismaService } from "src/prisma/prisma.service";
import type { JwtPayload } from "src/auth/guards/jwt.guard";
import { BETTER_AUTH, COOKIE_PREFIX } from "./auth";
import type { Auth } from "./auth";

export const ACCESS_TOKEN_COOKIE = "access_token";

const ACCESS_TOKEN_COOKIE_OPTIONS: CookieOptions = {
  httpOnly: true,
  secure: true,
  sameSite: "lax",
};
const ACCESS_TOKEN_COOKIE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** Mints the short `access_token` JWT for a user and manages its cookie. */
@Injectable()
export class AccessTokenService {
  constructor(
    @Inject(BETTER_AUTH) private readonly auth: Auth,
    private readonly prisma: PrismaService,
  ) {}

  /** Signs `{ sub, role, name, email, verified }` with the JWT plugin's key. */
  async issueFor(userId: string): Promise<string> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || user.role === Role.BANNED) {
      throw new UnauthorizedException("User not found");
    }
    const claims: JwtPayload = {
      sub: user.id,
      role: user.role,
      name: user.name,
      email: user.email,
      verified: user.verified,
    };
    // signJWT only sets iat when given; exp is derived from it (15m).
    const payload = { ...claims, iat: Math.floor(Date.now() / 1000) };
    const { token } = await this.auth.api.signJWT({ body: { payload } });
    return token;
  }

  /** Copies Better Auth's session cookies onto `res` and sets `access_token`. */
  setCookies(res: Response, betterAuthHeaders: Headers, token: string) {
    for (const cookie of betterAuthHeaders.getSetCookie()) {
      res.append("Set-Cookie", cookie);
    }
    res.cookie(ACCESS_TOKEN_COOKIE, token, {
      ...ACCESS_TOKEN_COOKIE_OPTIONS,
      maxAge: ACCESS_TOKEN_COOKIE_MAX_AGE_MS,
    });
  }

  clear(res: Response) {
    res.clearCookie(ACCESS_TOKEN_COOKIE, ACCESS_TOKEN_COOKIE_OPTIONS);
  }

  /**
   * Expires Better Auth's session cookie in both its plain and `__Secure-`
   * forms, independent of what signOut returned.
   */
  clearSession(res: Response) {
    const name = `${COOKIE_PREFIX}.session_token`;
    res.clearCookie(name, { httpOnly: true, sameSite: "lax", path: "/" });
    res.clearCookie(`__Secure-${name}`, {
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      path: "/",
    });
  }
}
