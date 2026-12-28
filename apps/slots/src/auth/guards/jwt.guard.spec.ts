import { ExecutionContext, UnauthorizedException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { Role } from "@prisma/client";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import type { JWTVerifyGetKey, CryptoKey } from "jose";
import { JwtGuard } from "./jwt.guard";
import { IS_PUBLIC_KEY } from "src/auth/decorator/public.decorator";

const claims = {
  role: "USER",
  name: "Test",
  email: "t@example.com",
  verified: true,
};

describe("JwtGuard (JWKS)", () => {
  let privateKey: CryptoKey;
  let jwks: JWTVerifyGetKey;
  let findUnique: jest.Mock;
  let guard: JwtGuard;

  const sign = (
    opts: { iss?: string; aud?: string; exp?: string | number } = {},
  ) =>
    new SignJWT(claims)
      .setProtectedHeader({ alg: "EdDSA", kid: "k1" })
      .setSubject("u1")
      .setIssuer(opts.iss ?? "maou3idy-auth")
      .setAudience(opts.aud ?? "maou3idy")
      .setIssuedAt()
      .setExpirationTime(opts.exp ?? "15m")
      .sign(privateKey);

  const ctx = (token?: string, isPublicRoute = false) => {
    const req: Record<string, unknown> = {
      cookies: token ? { access_token: token } : {},
    };
    const context = {
      getHandler: () => ({ isPublicRoute }),
      getClass: () => ({}),
      switchToHttp: () => ({ getRequest: () => req }),
    } as unknown as ExecutionContext;
    return { context, req };
  };

  beforeAll(async () => {
    const pair = await generateKeyPair("EdDSA", { extractable: true });
    privateKey = pair.privateKey;
    const jwk = await exportJWK(pair.publicKey);
    jwks = createLocalJWKSet({
      keys: [{ ...jwk, kid: "k1", alg: "EdDSA", use: "sig" }],
    });
  });

  beforeEach(() => {
    findUnique = jest.fn().mockResolvedValue({
      id: "u1",
      role: Role.USER,
      name: "Test",
      email: "t@example.com",
      verified: true,
    });
    const reflector = {
      getAllAndOverride: (
        key: string,
        targets: { isPublicRoute?: boolean }[],
      ) => key === IS_PUBLIC_KEY && !!targets[0]?.isPublicRoute,
    } as unknown as Reflector;
    guard = new JwtGuard(jwks, { user: { findUnique } } as never, reflector);
  });

  it("accepts a valid token and sets req.user", async () => {
    const { context, req } = ctx(await sign());
    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(req.user).toEqual({
      sub: "u1",
      role: Role.USER,
      name: "Test",
      email: "t@example.com",
      verified: true,
    });
  });

  it.each([
    ["wrong iss", () => sign({ iss: "someone-else" })],
    ["wrong aud", () => sign({ aud: "other" })],
    ["expired", () => sign({ exp: Math.floor(Date.now() / 1000) - 60 })],
    [
      "HS256 signed with the old shared secret",
      () =>
        new SignJWT(claims)
          .setProtectedHeader({ alg: "HS256" })
          .setSubject("u1")
          .setIssuer("maou3idy-auth")
          .setAudience("maou3idy")
          .setExpirationTime("15m")
          .sign(new TextEncoder().encode("Yassir_SecretKey")),
    ],
  ])("rejects %s with 401", async (_name, make) => {
    const { context } = ctx(await make());
    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it("rejects a BANNED user with 401", async () => {
    findUnique.mockResolvedValue({ id: "u1", role: Role.BANNED });
    const { context } = ctx(await sign());
    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it("rejects a missing cookie with 401", async () => {
    const { context } = ctx();
    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it("@Public() routes pass without a cookie", async () => {
    const { context } = ctx(undefined, true);
    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(findUnique).not.toHaveBeenCalled();
  });
});
