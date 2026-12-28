// Required at boot by AuthModule (readJwksUrl); the e2e app never fetches it.
process.env.AUTH_JWKS_URL ??= "http://127.0.0.1:8081/auth/ba/jwks";
