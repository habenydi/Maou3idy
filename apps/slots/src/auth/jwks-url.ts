/**
 * AUTH_JWKS_URL as a URL, or a boot-time error naming the variable. There is
 * no default: inside the container localhost is not the auth service, and a
 * wrong URL would turn every authenticated request into a 401.
 */
export function readJwksUrl(
  env: Record<string, string | undefined> = process.env,
): URL {
  const value = env.AUTH_JWKS_URL?.trim();
  if (!value) {
    throw new Error("AUTH_JWKS_URL is not set — check the slots service's .env");
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`AUTH_JWKS_URL must be an http(s) URL, got "${value}"`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`AUTH_JWKS_URL must be an http(s) URL, got "${value}"`);
  }
  return url;
}
