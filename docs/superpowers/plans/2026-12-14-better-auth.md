# Better Auth Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the auth service's hand-written login, sessions, email verification, password reset and Google sign-in with Better Auth. Services keep checking a short `access_token` JWT locally via JWKS, and users notice nothing except staying logged in.

**Architecture:**
- Better Auth runs inside the NestJS auth service, mounted at `/auth/ba/*`. It uses the Prisma adapter on the existing auth database.
- The existing `/auth/*` endpoints become thin wrappers over `auth.api.*`. They set two cookies:
  - Better Auth's session cookie (7 days, sliding);
  - `access_token`, an Ed25519 JWT from the JWT plugin, valid 15 minutes.
- Guards in auth and slots verify `access_token` with `jose` against the JWKS. The frontend refreshes the token before it expires: in the Next.js `proxy.ts`, on a timer in `AuthProvider`, and before assistant sends.

**Tech Stack:** NestJS 11, Prisma 7 (Postgres), better-auth (JWT plugin, Prisma adapter), jose, Next.js 16, jest + supertest, node:test.

**Spec:** `docs/superpowers/specs/2026-12-14-better-auth-design.md`

## Global Constraints

- **User rules:** the user makes all git commits (executor hands over commands). Ask before any install: npm packages, docker images, `npm ci` into new volumes.
- **Nothing installed on the host:**
  - Node work runs in `node:22-alpine` with `node_modules` in docker volumes: `auth_check_node_modules`, `slots_check_node_modules`, `fe_check_node_modules`.
  - Test databases run in `postgres:15`.
- **Cookies:**
  - Better Auth session: 7 days, `updateAge` 1 day, cookie prefix `maou3idy`.
  - `access_token`: JWT `exp` 15 minutes; cookie httpOnly, secure, `sameSite=lax`, `maxAge` 7 days.
- **JWT:**
  - Algorithm EdDSA (Ed25519);
  - `iss = "maou3idy-auth"`, `aud = "maou3idy"`;
  - payload exactly `{ sub, role, name, email, verified }`;
  - keys in the `jwks` table, encrypted (plugin default);
  - rotation off.
- **Better Auth settings:**
  - `basePath = "/auth/ba"`;
  - `disableSettingJwtHeader: true`;
  - `disabledPaths: ["/token"]`;
  - `trustedOrigins` include `FRONTEND_URL`.
- **Passwords:**
  - bcrypt cost 10, used for both `hash` and `verify`;
  - credential accounts use `providerId = "credential"` exactly;
  - minimum length 8 (today's rule).
- **Login error:** any login failure returns 401 `"Invalid email or password"`.
- **Events:**
  - `user.created` is emitted once per new user, from `databaseHooks.user.create.after`, with `{ id, email, name, role, verified }` and no token;
  - verification mail goes out on new event `user.verify_email` `{ id, email, name, token }`;
  - reset mail goes out on `user.forget_password` `{ id, email, name, token }` with Better Auth's token.
- **Unchanged for the frontend:**
  - endpoint paths and response bodies: `{ user: { id, email, name, phone, role, verified } }`;
  - `/auth/me` returns `{ sub, role, name, email, verified, image }`.
- **Refresh timing:**
  - `POST /auth/refresh` is public, returns 401 without a valid session, and with one returns `{ ok: true }` and sets `access_token`;
  - the frontend refreshes when under 5 minutes remain, every 10 minutes while a tab is open, and on tab focus.
- **Kept for one release:** `User.password` stays in the schema (unused) for rollback.

## Review Focus

1. **A logged-out visitor browsing pages.** `proxy.ts` must not call `/auth/refresh` when there is no session cookie: no added latency and no redirect loop. (Task 6 test)
2. **The first visit after cutover with an old HS256 `access_token`.** The token is rejected, the refresh finds no session, and the user lands on login exactly once, with no loop. (Task 2 test + Task 6 test)
3. **A banned user still holding a valid 15-minute token.** They are rejected at once by the guard's DB BANNED check, and their refresh fails. (Task 4 test)
4. **Two tabs or parallel requests refreshing at the same time.** One refresh in flight per tab, and both tabs stay logged in. (Task 6 test)
5. **An existing Google user signing in after cutover.** Linked to their existing `User` by email; no duplicate user and no new `user.created`. (Task 4 test with a stubbed Google profile, plus Task 7 manual check)

---

### Task 1: Better Auth core in the auth service

**Files:**
- Modify: `apps/auth/package.json` (add `better-auth`, `jose`; ask first), `apps/auth/prisma/schema.prisma`, `apps/auth/src/main.ts`, `apps/auth/src/app.module.ts`
- Create:
  - `apps/auth/prisma/migrations/<ts>_better_auth/migration.sql`
  - `apps/auth/src/better-auth/auth.ts`
  - `apps/auth/src/better-auth/better-auth.module.ts`
- Create test harness:
  - `apps/auth/test/jest-e2e.json` (same shape as `apps/slots/test/jest-e2e.json`, plus `moduleNameMapper` `^src/(.*)$ → <rootDir>/../src/$1`)
  - `apps/auth/test/run-e2e.sh`
  - `apps/auth/test/helpers.ts`
- Test: `apps/auth/test/better-auth.e2e-spec.ts`

**Interfaces:**
- Produces:
  - `createAuth(prisma: PrismaClient, emit: (pattern: string, data: unknown) => void)`, which returns the Better Auth instance. Its type is `type Auth = ReturnType<typeof createAuth>`.
  - Nest provider token `BETTER_AUTH` (an `Auth` instance, built with the app's `PrismaService` and `RabbitMqService.emit`).
  - `test/helpers.ts`:
    - `bootApp(): Promise<{ app, http, emitted: {pattern, data}[] }>`: AppModule with `RabbitMqService` overridden to record emits, booted with the same setup as `main.ts` (exported `configureApp(app)` from `main.ts`);
    - `seedLegacyUser({email, password, role?, verified?})`: inserts a `User` with a bcrypt(10) `password` the old way, and runs the migration's backfill SQL for it.
- `run-e2e.sh` does the following:
  - starts `postgres:15` on a private docker network;
  - runs `node:22-alpine` with volume `auth_check_node_modules`, `npm ci`, `npx prisma migrate deploy`, `npx prisma generate`, then `npx jest --config test/jest-e2e.json --runInBand "$@"`;
  - removes both containers afterwards.

- [ ] **Step 1: Add the harness and failing tests** in `better-auth.e2e-spec.ts`:
  - `legacy bcrypt user signs in through Better Auth`: after `seedLegacyUser({email:"old@x.io", password:"password123"})`, `auth.api.signInEmail({ body:{ email:"old@x.io", password:"password123" } })` returns a user with `id` equal to the seeded id.
  - `migration backfills one credential account per password user`: `prisma.account.count({ where:{ providerId:"credential", userId: seeded.id } }) === 1`, and its `password` equals `User.password`.
  - `jwks endpoint serves an Ed25519 key`: `GET /auth/ba/jwks` returns 200 and `keys[0].crv === "Ed25519"`.
  - `new sign-up stores a bcrypt hash`: after `auth.api.signUpEmail`, the account's `password` starts with `$2`.
- [ ] **Step 2: Run** `bash apps/auth/test/run-e2e.sh better-auth` — Expected: FAIL (no `account` table / module not found).
- [ ] **Step 3: Implement.**
  - **Schema:** add `Session`, `Account`, `Verification`, `Jwks` (names from `npx auth generate`, adapted to our naming).
  - **`User` mapping:**
    - `fields: { emailVerified: "verified" }`;
    - `additionalFields` `role` (`input:false`), `phone` (`input:true`, default `""`), `hide_doctor_button` (`input:false`).
  - **Migration SQL:** create the tables, then `INSERT INTO "account" (...) SELECT ... FROM "User" WHERE password <> ''` with `providerId='credential'`, `accountId=id`.
  - **`createAuth`:** emailAndPassword with bcrypt `hash`/`verify` and `minPasswordLength: 8`; the session and cookie settings, the `jwt()` plugin settings and the `basePath` from Global Constraints. Nothing else yet.
  - **`main.ts`:**
    - create Nest with `bodyParser: false`;
    - mount `toNodeHandler(auth)` on `/auth/ba` before re-adding `express.json()` / `urlencoded` for the other routes;
    - export `configureApp(app)`.
  - **Adapter import:** use `prismaAdapter` from `better-auth/adapters/prisma`. If the installed version moved it to `@better-auth/prisma-adapter`, ledger the ruling.
- [ ] **Step 4: Run** `bash apps/auth/test/run-e2e.sh` — Expected: all pass.
- [ ] **Step 5: Commit** (user runs): `git add apps/auth && git commit -m "Add Better Auth to the auth service with bcrypt-compatible credentials"`

### Task 2: `access_token` from the session, JWKS guard, login/register/refresh/logout/me

**Files:**
- Create:
  - `apps/auth/src/better-auth/access-token.service.ts`
  - `apps/auth/src/better-auth/verify-access-token.ts`
- Modify:
  - `apps/auth/src/auth/guards/jwt.guard.ts`
  - `apps/auth/src/auth/auth.controller.ts`
  - `apps/auth/src/auth/auth.service.ts`
  - `apps/auth/src/auth/auth.module.ts` (drop `JwtModule` once unused)
- Test: `apps/auth/test/session.e2e-spec.ts`

**Interfaces:**
- Consumes: `BETTER_AUTH`, `bootApp`, `seedLegacyUser` (Task 1).
- Produces:
  - **`verifyAccessToken(token: string, key: JWTVerifyGetKey): Promise<JwtPayload>`:** checks `iss`, `aud`, `exp` and EdDSA, and throws on failure.
    - Its file has no Nest imports, so Task 5 copies it verbatim into slots.
    - `JwtPayload` keeps its current shape.
  - **`JWKS_KEY` provider:** `createRemoteJWKSet(new URL(process.env.AUTH_JWKS_URL ?? "http://localhost:8081/auth/ba/jwks"))`.
  - **`AccessTokenService`:**
    - `issueFor(userId: string): Promise<string>` reads the user, builds the payload and signs it with `auth.api.signJWT`. If that endpoint is absent in the installed version, use the plugin's exported signing helper; ruling.
    - `setCookies(res, betterAuthHeaders: Headers, token: string)` copies Better Auth's `set-cookie` headers and sets `access_token`.
    - `clear(res)`.
  - **Endpoints:**
    - `POST /auth/refresh` (public);
    - `POST /auth/login`, `POST /auth/register`: same bodies and responses as today;
    - `POST /auth/logout` revokes the session and clears both cookies;
    - `GET /auth/me` unchanged.

- [ ] **Step 1: Failing tests** in `session.e2e-spec.ts` (supertest `agent` keeps cookies):
  - `login sets both cookies and a verifiable access_token`:
    - the response sets `access_token` and `maou3idy.session_token` (or the `__Secure-` variant);
    - the decoded payload equals `{sub, role:"USER", name, email, verified}`, with `iss "maou3idy-auth"`, `aud "maou3idy"`, and `exp - iat === 900`;
    - the body is `{ user: {id,email,name,phone,role,verified} }`.
  - `register returns 201, sets both cookies and emits one user.created without token`:
    - exactly one `emitted` entry with pattern `user.created`;
    - `data.token === undefined`.
  - `wrong password and unknown email give the same answer`: both return 401 with body message `"Invalid email or password"`.
  - `refresh with a session issues a new access_token`: log in, clear only `access_token` from the agent's jar, `POST /auth/refresh` → 200 and a new `access_token`.
  - `refresh without a session is 401`.
  - `logout ends the session`: after logout, `/auth/refresh` → 401 and `/auth/me` without cookies → 401.
  - `old HS256 token is rejected`: a cookie signed with `jsonwebtoken`-style HS256 and the old secret → `/auth/me` 401.
  - `banned user's valid token is rejected`: set the role to `BANNED` in the DB → `/auth/me` 401.
- [ ] **Step 2: Run** `bash apps/auth/test/run-e2e.sh session` — Expected: FAIL.
- [ ] **Step 3: Implement.**
  - **Guard:** `verifyAccessToken` via `JWKS_KEY`, then the existing DB lookup and BANNED check. The `@Public()` decorator and the `req.user` shape are unchanged.
  - **Controller wrappers** call `auth.api.signInEmail` / `signUpEmail` with `returnHeaders: true`, then `AccessTokenService.setCookies`.
    - Map any sign-in error to `UnauthorizedException("Invalid email or password")`.
    - Register maps "user exists" to `400 "Email already exists"` (today's text).
  - **Register side effects** (audit log, stats, welcome notification, `user.created`) move into `databaseHooks.user.create.after` in `createAuth`, so they run exactly once for every creation path.
  - Keep the `activeSessions` metrics calls.
  - **`GET /auth/verify/:token`:** now checks the token with `verifyAccessToken`.
- [ ] **Step 4: Run** `bash apps/auth/test/run-e2e.sh` — Expected: all pass.
- [ ] **Step 5: Commit** (user runs): `git add apps/auth && git commit -m "Issue short access tokens from Better Auth sessions and verify them with JWKS"`

### Task 3: Email verification, password reset, change password (+ notification service)

**Files:**
- Modify:
  - `apps/auth/src/better-auth/auth.ts`
  - `apps/auth/src/auth/auth.controller.ts`
  - `apps/auth/src/auth/auth.service.ts` (delete `signToken`, `forget_password`/`reset_password`/`verify_email` bodies)
  - `apps/notification/src/notification/notification.controller.ts`
  - `apps/notification/src/notification/notification.service.ts`
- Test: `apps/auth/test/email-flows.e2e-spec.ts`; `apps/notification/src/notification/notification.controller.spec.ts`

**Interfaces:**
- Consumes: `AccessTokenService`, `bootApp` (Tasks 1–2).
- Produces:
  - **Events:** `user.verify_email {id,email,name,token}`, sent via `emailVerification.sendVerificationEmail` with `sendOnSignUp: true`, not awaited; and `user.forget_password {id,email,name,token}`, sent via `emailAndPassword.sendResetPassword`.
  - **Endpoints:** paths unchanged; tokens are Better Auth one-time tokens.
    - `GET /auth/verify_email/token=:token` → verifies and sets both cookies; response unchanged.
    - `PATCH /auth/reset-password/token=:token` → resets, sets both cookies; `revokeSessionsOnPasswordReset: true`.
    - `PATCH /auth/change-password` → `auth.api.changePassword` with `revokeOtherSessions: true`; wrong old password → 401 `"Wrong password"` (today's text).

- [ ] **Step 1: Failing tests**
  - `register emits user.verify_email with a token`, and the follow-up `verify_email with that token sets verified true and both cookies`.
  - `forgot-password emits user.forget_password; reset with its token changes the password`: the old password then fails login and the new one succeeds.
  - `reset token is not a login token`: `access_token` cookie = the reset token → `/auth/me` 401.
  - `access_token is not a reset token`: `PATCH /auth/reset-password/token=<access_token>` → 403.
  - `reset revokes other sessions`: a second agent logged in before the reset → `/auth/refresh` 401.
  - `forgot-password for unknown email answers the same 200 message and emits nothing`.
  - Notification spec: `user.verify_email sends the verification mail with /verification-email?token=<token>`; `user.created no longer sends a verification mail`.
- [ ] **Step 2: Run** `bash apps/auth/test/run-e2e.sh email-flows` and the notification jest spec (same docker pattern, volume `notification_check_node_modules`) — Expected: FAIL.
- [ ] **Step 3: Implement** as in Interfaces. The notification link formats stay as today's (`notification.service.ts` line ~42 for reset).
- [ ] **Step 4: Run** both suites — Expected: all pass.
- [ ] **Step 5: Commit** (user runs): `git add apps/auth apps/notification && git commit -m "Use Better Auth one-time tokens for email verification and password reset"`

### Task 4: Google sign-in, doctor registration, ban/delete revoke sessions

**Files:**
- Modify:
  - `apps/auth/src/better-auth/auth.ts`
  - `apps/auth/src/auth/auth.controller.ts`
  - `apps/auth/src/auth/auth.service.ts` (remove `validateGoogleUser`, `generateTokenForGoogleUser`)
  - `apps/auth/src/admin/admin.service.ts`
  - `apps/frontend/app/(auth)/doctor-register/page.tsx`
- Delete: `apps/auth/src/auth/strategies/google.strategy.ts`
- Test: `apps/auth/test/google-doctor-ban.e2e-spec.ts`

**Interfaces:**
- Consumes: Tasks 1–3.
- Produces:
  - **Google sign-in:**
    - `GET /auth/google` → `auth.api.signInSocial({ provider:"google", callbackURL: "/auth/google/done" })` redirect.
    - `GET /auth/google/done` (public) issues `access_token` from the session and redirects to `${FRONTEND_URL}/google-callback`.
    - `account.accountLinking: { enabled: true, trustedProviders: ["google"] }`.
  - **`POST /auth/doctor-register`:**
    - not public;
    - uses `req.user.sub`;
    - 400 `"The email is not verified"` if not verified;
    - ignores body `email`.
  - **`AdminService.banUser` / `deleteUser`:** call `auth.api.revokeUserSessions({ body:{ userId } })` (or delete the user's `session` rows if that endpoint needs the admin plugin; ruling).

- [ ] **Step 1: Failing tests**
  - `existing user signing in with Google is linked, not duplicated`:
    - drive Better Auth's internal user/account creation with a stubbed Google profile for an existing email;
    - use the adapter-level `internalAdapter` call the OAuth callback uses, or nock the Google token/userinfo endpoints. Ruling on the method.
    - Then: one `User` with that email, one `account` with `providerId "google"`, no new `user.created`.
  - `new Google user is created verified and gets no verification mail`.
  - `doctor-register without session is 401`.
  - `doctor-register files for the caller, not the body email`: user A, logged in, posts `email: B` → A becomes `PENDING_DOCTOR`, B is unchanged.
  - `doctor-register unverified caller is 400`.
  - `ban revokes sessions`: ban user → their `/auth/refresh` 401 and `/auth/me` 401.
- [ ] **Step 2: Run** `bash apps/auth/test/run-e2e.sh google-doctor-ban` — Expected: FAIL.
- [ ] **Step 3: Implement.**
  - **Google config:** `socialProviders.google` from the existing env `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`.
  - **Frontend page:** stop appending `email` to the form payload.
- [ ] **Step 4: Run** `bash apps/auth/test/run-e2e.sh` — Expected: all pass.
- [ ] **Step 5: Commit** (user runs): `git add apps/auth "apps/frontend/app/(auth)/doctor-register/page.tsx" && git commit -m "Google sign-in via Better Auth, doctor applications require login, bans end sessions"`

### Task 5: Slots verifies `access_token` with JWKS

**Files:**
- Create: `apps/slots/src/auth/verify-access-token.ts` (verbatim copy of Task 2's file)
- Modify:
  - `apps/slots/src/auth/guards/jwt.guard.ts`
  - `apps/slots/src/auth/auth.module.ts` (drop `JwtModule`/`SECRET_KEY`, provide `JWKS_KEY` from `AUTH_JWKS_URL`)
  - `apps/slots/package.json` (add `jose`; ask first)
- Test: `apps/slots/src/auth/guards/jwt.guard.spec.ts`

**Interfaces:**
- Consumes: `verifyAccessToken`, claims and `iss`/`aud` values (Task 2).

- [ ] **Step 1: Failing tests.** Generate an Ed25519 key with `jose.generateKeyPair("EdDSA")`, provide `JWKS_KEY` as `createLocalJWKSet`, and mock `PrismaService.user.findUnique`:
  - `accepts a valid token and sets req.user`;
  - rejects a wrong `iss`, a wrong `aud`, an expired token, an HS256 token signed with `"Yassir_SecretKey"`, and a `BANNED` user (each 401);
  - `@Public() routes pass without a cookie`.
- [ ] **Step 2: Run** `docker run --rm -v "$PWD/apps/slots":/app -v slots_check_node_modules:/app/node_modules -w /app node:22-alpine sh -c "npm ci && npx jest src/auth"` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command — Expected: PASS.
- [ ] **Step 5: Commit** (user runs): `git add apps/slots && git commit -m "Slots verifies access tokens with the auth service's public keys"`

### Task 6: Frontend keeps the token fresh

**Files:**
- Create:
  - `apps/frontend/lib/authRefresh.ts` (dependency-free logic)
  - `apps/frontend/proxy.ts` (Next 16's replacement for `middleware.ts`)
  - `apps/frontend/tests/authRefresh.test.ts`
- Modify:
  - `apps/frontend/app/layout.tsx` (`AuthProvider`)
  - `apps/frontend/lib/api.ts`
  - `apps/frontend/services/api.ts`
  - `apps/frontend/lib/assistant.ts`
  - `apps/frontend/tsconfig.json` (exclude `tests`)

**Interfaces:**
- Consumes: `POST /auth/refresh` (Task 2).
- Produces (`lib/authRefresh.ts`):
  - `msUntilExpiry(token: string | undefined, now: number): number`: reads the JWT `exp` without verifying; missing or garbage gives `-Infinity`.
  - `needsRefresh(token, hasSession: boolean, now): boolean`: `hasSession && msUntilExpiry(token, now) < 5*60_000`.
  - `hasSessionCookie(names: string[]): boolean`: matches `maou3idy.session_token` and `__Secure-maou3idy.session_token`.
  - `singleFlight<T>(fn: () => Promise<T>): () => Promise<T>`.
  - `refreshSession: () => Promise<boolean>` = `singleFlight` of `POST ${NEXT_PUBLIC_URL}/auth/refresh` with credentials (`true` on 200).
  - `lastRefreshAt(): number`.

- [ ] **Step 1: Failing tests** (`node:test`):
  - `needsRefresh false without a session, even with no token` (Review Focus 1);
  - `needsRefresh true when token has 4 min left, false at 6 min`;
  - `needsRefresh true for a garbage or old-format token with a session`;
  - `singleFlight runs fn once for 3 parallel callers and again after it settles` (Review Focus 4);
  - `hasSessionCookie matches both cookie names and nothing else`.
- [ ] **Step 2: Run** `docker run --rm -v "$PWD/apps/frontend":/app -w /app node:22-alpine node --experimental-strip-types --no-warnings --test tests/authRefresh.test.ts` — Expected: FAIL (module not found).
- [ ] **Step 3: Implement** `lib/authRefresh.ts`, then wire it up:
  - **`proxy.ts`:** for page requests (matcher excludes `_next`, static and `api`), if `needsRefresh(...)`, server-side `POST ${INTERNAL_API_URL}/auth/refresh` with the incoming cookies.
    - On 200, set the returned `access_token` on the response, and on the forwarded request cookies so server components read it in the same request.
    - On 401, do nothing.
  - **`AuthProvider`:** `await refreshSession()` before the first `/auth/me`; `setInterval` 10 min; `visibilitychange` → visible.
  - **Shared axios instances:** on 401, call `refreshSession()` once per request and retry; redirect to login only if it fails (Review Focus 2: no loop).
  - **`lib/assistant.ts`:** before `sendMessage` and `confirmAction`, `if (Date.now() - lastRefreshAt() > 10*60_000) await refreshSession()`.
- [ ] **Step 4: Run** the tests, then `docker run --rm -v "$PWD/apps/frontend":/app -v fe_check_node_modules:/app/node_modules -w /app node:22-alpine sh -c "npx tsc --noEmit && npx eslint proxy.ts lib/authRefresh.ts lib/api.ts services/api.ts lib/assistant.ts app/layout.tsx"` — Expected: tests pass, tsc clean, 0 lint errors in these files (the 2 existing font warnings in layout.tsx are allowed).
- [ ] **Step 5: Commit** (user runs): `git add apps/frontend && git commit -m "Keep the access token fresh from the frontend"`

### Task 7: Configuration, cleanup and end-to-end check

**Files:**
- Modify:
  - `apps/auth/.env.example` (`BETTER_AUTH_SECRET`, `BETTER_AUTH_URL` origin-only, `PUBLIC_API_URL`, `AUTH_JWKS_URL`; remove `SECRET_KEY`)
  - `apps/slots/.env.example` (`AUTH_JWKS_URL=http://auth:8081/auth/ba/jwks`; remove `SECRET_KEY`)
  - `apps/auth/package.json` (remove `passport-google-oauth20`, `passport-jwt`, `@nestjs/passport`, `@nestjs/jwt` if unused; ask first)
  - `apps/slots/package.json` (remove `@nestjs/jwt` if unused)

- [ ] **Step 1:** `grep -rn "SECRET_KEY\|Yassir_SecretKey\|passport" apps/auth/src apps/slots/src` — Expected: no matches.
- [ ] **Step 2:** Run all suites (auth e2e, slots, notification, frontend tests + tsc, `apps/agent` pytest) — Expected: all green. Then build the images: `docker compose -f infra/docker-compose.yml build auth slots notification frontend` — Expected: success.
- [ ] **Step 3: Manual checks by the user** on the real stack. The user adds Better Auth's callback URL in the Google console first: `https://localhost:4430/auth/ba/callback/google`. Correction from the final review: `BETTER_AUTH_URL` must be origin-only (`https://localhost:4430`), because a URL with a path makes Better Auth ignore `basePath`. nginx routes `/auth/ba/` to the gateway unstripped, and `PUBLIC_API_URL=https://localhost:4430/api` builds the `/auth/google/done` callback.
  1. An existing account logs in with its old password.
  2. An existing Google user signs in with Google and lands on the same account (same appointments).
  3. Stay on a page for 20 minutes, then click around and use the assistant: no logout, no "log in" in chat.
  4. Close the browser, come back the next day: still logged in.
  5. Logout, then the browser back button and refresh: logged out.
  6. Forgot password: the mail arrives, the link works once, a second use fails.
  7. Register: the verification mail arrives and the link verifies.
  8. Doctor application while logged in works; logged out redirects to login.
  9. Admin bans a user who is logged in elsewhere: that session is gone within one request.
- [ ] **Step 4: Commit** (user runs): `git add apps/auth/.env.example apps/slots/.env.example apps/auth/package.json apps/auth/package-lock.json apps/slots/package.json apps/slots/package-lock.json && git commit -m "Remove the shared JWT secret and old passport strategies"`
