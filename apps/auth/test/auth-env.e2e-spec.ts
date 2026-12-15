import { readAuthEnv } from "src/better-auth/auth-env";

// Unit-level: no app, no database. Named .e2e-spec so run-e2e.sh runs it.
describe("readAuthEnv (required config, checked at boot)", () => {
  const valid = {
    BETTER_AUTH_SECRET: "0123456789abcdef0123456789abcdef",
    BETTER_AUTH_URL: "https://localhost:4430",
    PUBLIC_API_URL: "https://localhost:4430/api",
    AUTH_JWKS_URL: "http://auth:8081/auth/ba/jwks",
  };

  it("returns the values when all are valid", () => {
    expect(readAuthEnv(valid)).toEqual({
      secret: valid.BETTER_AUTH_SECRET,
      baseURL: "https://localhost:4430",
      publicApiUrl: "https://localhost:4430/api",
      jwksUrl: "http://auth:8081/auth/ba/jwks",
    });
  });

  it("drops trailing slashes from the URLs it joins paths onto", () => {
    const env = readAuthEnv({
      ...valid,
      BETTER_AUTH_URL: "https://localhost:4430/",
      PUBLIC_API_URL: "https://localhost:4430/api/",
    });
    expect(env.baseURL).toBe("https://localhost:4430");
    expect(env.publicApiUrl).toBe("https://localhost:4430/api");
  });

  it.each([
    "BETTER_AUTH_SECRET",
    "BETTER_AUTH_URL",
    "PUBLIC_API_URL",
    "AUTH_JWKS_URL",
  ])("throws naming %s when it is missing or empty", (name) => {
    const missing: Record<string, string | undefined> = { ...valid };
    delete missing[name];
    expect(() => readAuthEnv(missing)).toThrow(name);
    expect(() => readAuthEnv({ ...valid, [name]: "  " })).toThrow(name);
  });

  it("throws when BETTER_AUTH_SECRET is shorter than 32 characters", () => {
    expect(() =>
      readAuthEnv({ ...valid, BETTER_AUTH_SECRET: "a".repeat(31) }),
    ).toThrow(/BETTER_AUTH_SECRET.*32/);
  });

  it.each(["PUBLIC_API_URL", "AUTH_JWKS_URL", "BETTER_AUTH_URL"])(
    "throws naming %s when it is not an http(s) URL",
    (name) => {
      expect(() => readAuthEnv({ ...valid, [name]: "localhost:4430" })).toThrow(
        name,
      );
      expect(() =>
        readAuthEnv({ ...valid, [name]: "ftp://localhost:4430" }),
      ).toThrow(name);
    },
  );

  it("throws when BETTER_AUTH_URL has a path (Better Auth would ignore basePath)", () => {
    expect(() =>
      readAuthEnv({ ...valid, BETTER_AUTH_URL: "https://localhost:4430/api" }),
    ).toThrow(/BETTER_AUTH_URL.*origin/);
  });
});
