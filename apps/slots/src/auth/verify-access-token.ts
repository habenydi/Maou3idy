// No Nest imports: this file is copied verbatim into apps/slots.
import { jwtVerify } from "jose";
import type { JWTVerifyGetKey } from "jose";
import type { JwtPayload } from "src/auth/guards/jwt.guard";

export const JWT_ISSUER = "maou3idy-auth";
export const JWT_AUDIENCE = "maou3idy";

/**
 * Verifies an `access_token` issued by the auth service: EdDSA signature
 * against the JWKS, plus `iss`, `aud` and `exp`. Throws on any failure.
 */
export async function verifyAccessToken(
  token: string,
  key: JWTVerifyGetKey,
): Promise<JwtPayload> {
  const { payload } = await jwtVerify(token, key, {
    algorithms: ["EdDSA"],
    issuer: JWT_ISSUER,
    audience: JWT_AUDIENCE,
    requiredClaims: ["exp", "sub"],
  });
  return {
    sub: payload.sub as string,
    role: payload.role as JwtPayload["role"],
    name: payload.name as string,
    email: payload.email as string,
    verified: payload.verified as boolean,
  };
}
