import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import cookieParser from "cookie-parser";
import {
  createCsrfToken,
  createCsrfProtection,
  isValidCsrfToken,
  issueCsrfToken,
} from "../middleware/csrfProtection.js";

const origin = "https://frontend.example.test";
const secret = "csrf-test-secret";

const startCsrfServer = async (t) => {
  const app = express();
  app.use(cookieParser());
  app.get("/csrf-token", issueCsrfToken({ secret }));
  app.use(createCsrfProtection({ allowedOrigins: [origin], secret }));
  app.post("/resource", (_req, res) => res.json({ saved: true }));

  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve, reject) =>
    server.close((error) => error ? reject(error) : resolve())
  ));
  return `http://127.0.0.1:${server.address().port}`;
};

test("CSRF token endpoint issues a signed token in a non-HttpOnly cookie", async (t) => {
  const baseUrl = await startCsrfServer(t);
  const response = await fetch(`${baseUrl}/csrf-token`);
  const payload = await response.json();
  const cookie = response.headers.get("set-cookie");

  assert.equal(response.status, 200);
  assert.equal(isValidCsrfToken(payload.csrfToken, { secret }), true);
  assert.match(cookie, /^csrfToken=/);
  assert.match(cookie, /SameSite=Lax/i);
  assert.doesNotMatch(cookie, /HttpOnly/i);
});

test("state-changing requests reject missing or invalid CSRF data and origins", async (t) => {
  const baseUrl = await startCsrfServer(t);
  const tokenResponse = await fetch(`${baseUrl}/csrf-token`);
  const { csrfToken } = await tokenResponse.json();
  const cookie = tokenResponse.headers.get("set-cookie").split(";")[0];

  const missing = await fetch(`${baseUrl}/resource`, {
    method: "POST",
    headers: { Origin: origin },
  });
  assert.equal(missing.status, 403);
  assert.equal((await missing.json()).code, "CSRF_TOKEN_INVALID");

  const badOrigin = await fetch(`${baseUrl}/resource`, {
    method: "POST",
    headers: {
      Origin: "https://attacker.example.test",
      Cookie: cookie,
      "X-CSRF-Token": csrfToken,
    },
  });
  assert.equal(badOrigin.status, 403);
  assert.equal((await badOrigin.json()).code, "CSRF_ORIGIN_INVALID");

  const accepted = await fetch(`${baseUrl}/resource`, {
    method: "POST",
    headers: { Origin: origin, Cookie: cookie, "X-CSRF-Token": csrfToken },
  });
  assert.equal(accepted.status, 200);
});

test("CSRF token validation rejects expired, altered, and missing tokens", () => {
  const issuedAt = 1_700_000_000_000;
  const token = createCsrfToken({ secret, now: issuedAt });
  assert.equal(isValidCsrfToken(token, { secret, now: issuedAt + 1_000 }), true);
  assert.equal(isValidCsrfToken(token, { secret: "different-secret", now: issuedAt }), false);
  assert.equal(isValidCsrfToken(`${token}x`, { secret, now: issuedAt }), false);
  assert.equal(isValidCsrfToken(token, { secret, now: issuedAt + 8 * 24 * 60 * 60 * 1000 }), false);
  assert.equal(isValidCsrfToken(undefined, { secret }), false);
});
