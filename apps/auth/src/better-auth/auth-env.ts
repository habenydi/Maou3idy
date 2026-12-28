/** Required auth config, read and checked once at boot. */
export interface AuthEnv {
  /** BETTER_AUTH_SECRET: signs cookies and encrypts the JWKS private keys. */
  secret: string;
  /** BETTER_AUTH_URL: public origin Better Auth is reached at (no path). */
  baseURL: string;
  /** PUBLIC_API_URL: public base of the Nest API, e.g. https://host/api. */
  publicApiUrl: string;
  /** AUTH_JWKS_URL: where the guard fetches the JWKS. */
  jwksUrl: string;
}

const MIN_SECRET_LENGTH = 32;

type Env = Record<string, string | undefined>;

function required(env: Env, name: string): string {
  const value = env[name]?.trim();
  if (!value) {
    throw new Error(`${name} is not set — check the auth service's .env`);
  }
  return value;
}

function httpUrl(env: Env, name: string): URL {
  const value = required(env, name);
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${name} must be an http(s) URL, got "${value}"`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`${name} must be an http(s) URL, got "${value}"`);
  }
  return url;
}

function withoutTrailingSlash(url: URL): string {
  return url.href.replace(/\/+$/, "");
}

/**
 * Throws, naming the variable, when any required value is missing or invalid,
 * instead of letting Better Auth fall back to its public default secret or a
 * relative callback URL.
 */
export function readAuthEnv(env: Env = process.env): AuthEnv {
  const secret = required(env, "BETTER_AUTH_SECRET");
  if (secret.length < MIN_SECRET_LENGTH) {
    throw new Error(
      `BETTER_AUTH_SECRET must be at least ${MIN_SECRET_LENGTH} characters`,
    );
  }

  const base = httpUrl(env, "BETTER_AUTH_URL");
  // Better Auth ignores basePath (/auth/ba) when baseURL has a path of its own.
  if (base.pathname !== "/" || base.search || base.hash) {
    throw new Error(
      `BETTER_AUTH_URL must be an origin only (e.g. https://localhost:4430), got "${env.BETTER_AUTH_URL}"`,
    );
  }

  return {
    secret,
    baseURL: base.origin,
    publicApiUrl: withoutTrailingSlash(httpUrl(env, "PUBLIC_API_URL")),
    jwksUrl: httpUrl(env, "AUTH_JWKS_URL").href,
  };
}
