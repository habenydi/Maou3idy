import { NestExpressApplication } from "@nestjs/platform-express";
import { bootApp, seedLegacyUser } from "./helpers";

// main.ts creates the app with bodyParser:false and configureApp adds the
// JSON/urlencoded parsers back after the /auth/ba handler. These tests pin
// that the Nest routes still parse bodies.
describe("body parsing with Better Auth mounted", () => {
  let app: NestExpressApplication;
  let http: Awaited<ReturnType<typeof bootApp>>["http"];

  // A LoginDto-valid body for an unknown user: parsed -> passes validation and
  // fails auth (401); not parsed -> empty body fails validation (400).
  const unknownLogin = { email: "nobody@x.io", password: "Password123!" };

  beforeAll(async () => {
    ({ app, http } = await bootApp());
  });

  afterAll(async () => {
    await app?.close();
  });

  it("parses a JSON body on a Nest route", async () => {
    const res = await http
      .post("/auth/login")
      .set("Content-Type", "application/json")
      .send(JSON.stringify(unknownLogin));

    expect(res.status).toBe(401);
  });

  it("parses a urlencoded body on a Nest route", async () => {
    const res = await http
      .post("/auth/login")
      .type("form")
      .send(new URLSearchParams(unknownLogin).toString());

    expect(res.status).toBe(401);
  });

  it("an unparsed (empty) body is rejected by validation, not auth", async () => {
    const res = await http.post("/auth/login");

    expect(res.status).toBe(400);
  });

  // The raw-body case that used POST /auth/ba/sign-in/email is gone: that route
  // is closed (see raw-routes.e2e-spec.ts) and every route still open under
  // /auth/ba is a GET without a body.
  it("raw Better Auth sign-in is closed, so no body reaches Better Auth over HTTP", async () => {
    await seedLegacyUser({ email: "raw-body@x.io", password: "password123" });

    const res = await http
      .post("/auth/ba/sign-in/email")
      .set("Content-Type", "application/json")
      .set("Origin", process.env.FRONTEND_URL ?? "http://localhost:8000")
      .send(
        JSON.stringify({ email: "raw-body@x.io", password: "password123" }),
      );

    expect(res.status).toBe(404);
  });
});
