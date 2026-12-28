import { readJwksUrl } from "./jwks-url";

describe("readJwksUrl (required config, checked at boot)", () => {
  it("returns AUTH_JWKS_URL as a URL", () => {
    expect(
      readJwksUrl({ AUTH_JWKS_URL: "http://auth:8081/auth/ba/jwks" }).href,
    ).toBe("http://auth:8081/auth/ba/jwks");
  });

  it.each([undefined, "", "  "])(
    "throws naming AUTH_JWKS_URL when it is %p",
    (value) => {
      expect(() => readJwksUrl({ AUTH_JWKS_URL: value })).toThrow(
        "AUTH_JWKS_URL",
      );
    },
  );

  it.each(["auth:8081/auth/ba/jwks", "ftp://auth/jwks"])(
    "throws naming AUTH_JWKS_URL when it is not an http(s) URL (%s)",
    (value) => {
      expect(() => readJwksUrl({ AUTH_JWKS_URL: value })).toThrow(
        "AUTH_JWKS_URL",
      );
    },
  );
});
