# Better Auth in the auth service — design

Date: 2026-12-14 · Status: direction approved; builder check done; awaiting approval of this document

## Why

Today the auth service implements login, Google sign-in, email verification, password reset and sessions by hand. We want a maintained library to own those flows so they are tested and safe by default, while everything that works today keeps working.

Problems in today's code that the change must remove:

1. **One token type is used for everything.** Login cookies, password reset links and email verification links are all the same 1-day JWT, signed with the same `SECRET_KEY` and carrying the same payload (`auth.service.ts` `signToken`). A reset link is therefore a full login, and a login cookie works as a reset token.
2. **Logout can't end a session.** `/auth/logout` only clears the cookie, and a copied token stays valid for 24 h.
3. **Login reveals which emails exist.** It answers "User not found" for an unknown email and "Wrong password" for a wrong password.
4. **Every session ends after 1 day** (`access_token` `maxAge` 24 h) and there is no refresh.

## Goals

- Better Auth (with the Prisma adapter) owns credentials, sessions, Google sign-in, email verification and password reset inside the NestJS auth service.
- Users notice nothing except staying logged in longer:
  - same pages, same `/auth/*` endpoints and same responses for the frontend;
  - existing passwords keep working (no forced reset).
- Other services keep checking requests **locally**, with no call to the auth service per request. The AI agent keeps forwarding the `access_token` cookie unchanged.
- Sessions last 7 days and slide (renewed at most once a day while in use). Logout and bans end the session.

## Non-goals

- New login methods (2FA, magic links, passkeys) — possible later as Better Auth plugins.
- Replacing our roles (`USER/DOCTOR/ADMIN/BANNED`) or admin screens with Better Auth's admin plugin.
- Moving the frontend to the Better Auth client SDK or redesigning auth pages.

## Anti-goals (failure even if it "works")

- Any existing user forced to reset their password or unable to log in with Google.
- Slots, the agent or any service needing a network call to auth to check each request.
- The AI assistant breaking or showing "log in" to a logged-in user because a short token expired.
- Reset or verification links that can be used as login tokens.

## Approaches considered

1. **Better Auth sessions + JWT plugin for services (chosen).** Better Auth keeps a database session (`session_token` cookie, 7 days, sliding). From that session the auth service mints a short `access_token` JWT, signed with an Ed25519 key pair by the JWT plugin. Services verify it with the public key from the JWKS endpoint. This gives revocable sessions plus local checks.
2. **Better Auth sessions only; services ask auth on every request.** This is the simplest code, but it adds a network hop and a single point of failure to every request in slots and the agent. It violates an anti-goal.
3. **Better Auth cookie cache with the `jwt` strategy (HS256 with the shared secret).** Services could verify with the shared secret, but every service would then hold a signing secret, and this cookie format is internal to Better Auth. Rejected.

## Design

### Tokens and cookies

| Cookie | What | Lifetime | Who reads it |
|---|---|---|---|
| Better Auth session cookie (`session_token`) | DB session id, httpOnly, secure, `sameSite=lax` | 7 days, extended once a day while in use | auth service only |
| `access_token` | EdDSA (Ed25519) JWT from the JWT plugin, httpOnly, secure, `sameSite=lax` | JWT valid 15 minutes; cookie `maxAge` = session lifetime, so an expired token is still sent and answered with 401 (not treated as "never logged in") | every service's guard (forwarded by the agent) |

- **`access_token` payload:** the same claims as today, so every `req.user` consumer is unchanged: `{ sub, role, name, email, verified }`. Built with `jwt.definePayload`.
- **Issuer and audience:** fixed (for example `iss=maou3idy-auth`, `aud=maou3idy`), set with `jwt.issuer` / `jwt.audience`. Every guard checks them.
- **Private keys:** kept in the `jwks` table, encrypted (the plugin's default). Rotation stays off at first, and the plugin's grace period keeps old keys valid.
- **No session JWTs in browser headers:** the auth service sets the `access_token` cookie itself. `disableSettingJwtHeader: true`, and `/token` is disabled for the browser.

### Getting a new `access_token` (refresh)

New endpoint **`POST /auth/refresh`** (public). It reads the session cookie, asks Better Auth for the session (which also slides it), mints a new `access_token` and sets the cookie. It returns 401 if there is no valid session. Login, register, Google callback, email verification and password reset all set **both** cookies.

The design refreshes **before** the token expires, rather than retrying after a 401. The frontend makes about 35 direct `axios` calls, server components forward `access_token` themselves, and the agent turns a tool's 401 into a chat message. Retrying after 401 would have to touch all of these.

- **Next.js middleware:** on every page request where the `access_token` is missing or has under 5 minutes left and a session cookie exists, call `/auth/refresh` server-side and set the new cookie on both the response and the forwarded request. Server components (`app/admin/users`, `app/admin/doctors`, `app/booking`, …) then always read a fresh token.
- **`AuthProvider`:**
  - calls `/auth/refresh` on load;
  - repeats every 10 minutes while the tab is open;
  - repeats on `visibilitychange` back to visible (laptop wake).
  - Client-side calls therefore always carry a valid token, with no change to the 35 call sites.
- **Safety net:** the two shared axios instances (`lib/api.ts`, `services/api.ts`) try `/auth/refresh` once before their existing 401 → login redirect.
- **Assistant client (`lib/assistant.ts`):** before sending, refresh if the last refresh is more than 10 minutes old. This keeps a run of up to 120 s inside a valid token, so the agent itself needs no change.

### Checking requests in services

- **Auth service and slots:** the `JwtGuard` changes from `jwtService.verifyAsync` with `SECRET_KEY` to `jose.jwtVerify` with `createRemoteJWKSet(<auth internal URL>/…/jwks)`, checking `iss`, `aud` and `exp`. jose caches the keys, so there is one fetch, plus another on an unknown `kid`.
- **Kept as today:** the database lookup of the user and the BANNED check. The `@Public()` decorator and the `req.user` shape are unchanged.
- **Inside the auth service:** the guard may read keys directly, but should use the same code path as slots.
- **No change needed:** the AI agent and the gateway. Neither the gateway nor the notification service verifies tokens today. The agent only forwards the cookie, and the proactive refresh above keeps that cookie valid.

### Flows (same `/auth/*` endpoints, now thin wrappers over `auth.api.*`)

- **register:** Better Auth sign-up.
  - Side effects move to `databaseHooks.user.create.after`, so they run once for every new user, email or Google: audit log, stats, welcome notification and `user.created`.
  - `user.created` is emitted only there and no longer carries a token. Slots keeps syncing users from it.
- **doctor-register:** requires login (decided by the user).
  - The `@Public()` decorator is removed. The application is filed for `req.user.sub`, never for an email from the form, and the caller must be verified.
  - Any `email` in the body is ignored; the license upload and doctor row are unchanged.
  - The page (`app/(auth)/doctor-register/page.tsx`) already redirects logged-out visitors to `/login`. It stops sending `email`.
  - This closes today's hole, where anyone could file a doctor application for any verified email.
- **login:** Better Auth email sign-in. On any failure it returns one generic message ("Invalid email or password"). `activeSessions` metrics are kept.
- **Google:**
  - Better Auth `socialProviders.google` replaces passport-google; `GET /auth/google` keeps starting the flow.
  - Account linking trusts Google for an existing email, so today's Google users (who have an empty password) are linked on their first sign-in.
  - It still redirects to `${FRONTEND_URL}/google-callback`.
  - **User action:** add Better Auth's callback URL in the Google console.
- **verify email:**
  - Better Auth `emailVerification` (`sendOnSignUp: true`) with its own one-time tokens.
  - `sendVerificationEmail` emits a **new** event, `user.verify_email`, with `{ id, email, name, token }`.
  - **Notification service change:** it sends the verification email on `user.verify_email` instead of on `user.created`. The link (`/verification-email?token=…`) is unchanged, and the existing endpoint verifies it via Better Auth.
  - Google users arrive with `emailVerified = true` and get no verification email.
  - Do not block login on verification (same as today).
- **forgot / reset password:**
  - `sendResetPassword` emits `user.forget_password` with Better Auth's one-time token. The frontend link is unchanged.
  - `PATCH /auth/reset-password/token=:token` calls Better Auth reset.
  - `revokeSessionsOnPasswordReset: true`.
- **change password:** Better Auth change password, which revokes other sessions.
- **me:** unchanged; it returns `req.user` from the guard.
- **logout:** revokes the Better Auth session and clears both cookies. A copied `access_token` remains valid for up to 15 minutes. This is accepted and documented.
- **ban / delete user (admin):** also revoke all of that user's sessions.

### Data

- **Prisma models:** add `Session`, `Account`, `Verification` and `Jwks` (field names from `npx auth generate`) to the auth schema.
- **`User` stays the user model:**
  - Better Auth's `emailVerified` maps to the existing `verified` column, and `image` is reused.
  - `role`, `phone` and `hide_doctor_button` are `additionalFields` with `input: false`, except `phone`, which is input on register.
  - Ids stay string UUIDs.
- **Passwords:**
  - Passwords move to `Account` (`providerId = "credential"`, exactly that string).
  - `emailAndPassword.password.hash` / `verify` use **bcrypt** (cost 10, as today), so old and new hashes share one format.
  - The old `User.password` column stays (unused) for one release for rollback, then is dropped.
- **Data migration (SQL, in the Prisma migration):**
  - insert one credential `Account` per user with a non-empty password;
  - Google users get their `Google` `Account` on first Google sign-in (linking above). They also have a random bcrypt password today (`validateGoogleUser`), so they get a credential account nobody knows the password to. This is harmless: they can use forgot-password if they ever want one.
- **Backups:** the new tables live in the existing auth database, which is already backed up.

### Rollout

- One cutover:
  - deploy the migration and the new code;
  - old HS256 `access_token` cookies stop being accepted, so everyone logs in once with their same password.
- **Config:**
  - `BETTER_AUTH_SECRET` (new);
  - `BETTER_AUTH_URL`: origin only (`https://localhost:4430`); a path would make Better Auth ignore its `/auth/ba` base path. nginx routes `/auth/ba/` to the gateway, and only the Google callback and the JWKS are reachable there;
  - `PUBLIC_API_URL` (`https://localhost:4430/api`) for links back into the Nest API;
  - the auth service's internal URL for slots to fetch JWKS;
  - Google keys reused.
- `SECRET_KEY` is no longer needed by slots once its guard uses JWKS.
- **Installs (ask first):**
  - `better-auth` and the Prisma adapter, in auth;
  - `jose`, in auth and slots;
  - remove `passport-google-oauth20` and `passport-jwt` when unused.

## Testing expectations

- **Auth service (jest):**
  - register → both cookies set and `access_token` verifies with JWKS and has the expected claims;
  - login with a **pre-existing bcrypt user** works;
  - wrong email and wrong password give the same message;
  - a reset token cannot be used as `access_token`, and vice versa;
  - logout → `/auth/refresh` 401;
  - ban → refresh 401;
  - expired `access_token` + valid session → refresh gives a new one.
- **doctor-register:** no session → 401; unverified → 400; a body `email` of another user is ignored (the application goes to the caller).
- **Slots:** the guard accepts a JWKS-signed token and rejects a wrong `iss`/`aud`, an expired token, an HS256 token signed with the old secret, and a BANNED user.
- **Frontend:**
  - the shared axios instances try `/auth/refresh` once, and redirect to login only if it fails;
  - parallel 401s share a single refresh;
  - the assistant refreshes before sending when the last refresh is more than 10 minutes old.
- **Frontend middleware:** an expired or near-expiry `access_token` plus a session → the page gets a fresh token; no session → no refresh call loops.
- **Agent:** the existing suite stays green (it only forwards the cookie).

## Left to the builder

- Better Auth's mount path inside the gateway's existing auth route (`/auth/**`). For example `/auth/ba/*`, so it doesn't collide with our `/auth/*` wrappers. Don't break `trustedOrigins`; it must list the platform origin.
- The NestJS integration style: mount `toNodeHandler(auth)` on Express, or use the community `nestjs-better-auth` package.
- Exact Prisma field names as generated, and whether the migration SQL lives in the same Prisma migration or a follow-up one.
