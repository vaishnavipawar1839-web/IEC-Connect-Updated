import test from "node:test";
import assert from "node:assert/strict";
import {
  getAllowedOrigins,
  getAuthCookieSameSite,
} from "../utils/securityConfig.js";

test("production origin allowlists require explicit HTTPS origins", () => {
  assert.deepEqual(
    getAllowedOrigins({
      NODE_ENV: "production",
      ALLOWED_ORIGIN: "https://frontend.example.test",
      ALLOWED_ORIGINS: "https://frontend.example.test, https://admin.example.test/",
    }),
    ["https://frontend.example.test", "https://admin.example.test"]
  );
  assert.throws(
    () => getAllowedOrigins({ NODE_ENV: "production" }),
    /must be configured in production/
  );
  assert.throws(
    () => getAllowedOrigins({
      NODE_ENV: "production",
      ALLOWED_ORIGINS: "https://frontend.example.test",
    }),
    /ALLOWED_ORIGIN must be configured/
  );
  assert.throws(
    () => getAllowedOrigins({ NODE_ENV: "production", ALLOWED_ORIGIN: "http://localhost:5173" }),
    /must use HTTPS/
  );
});

test("cross-site cookie policy is explicit and requires production", () => {
  assert.equal(getAuthCookieSameSite({ NODE_ENV: "development" }), "lax");
  assert.equal(getAuthCookieSameSite({ NODE_ENV: "production", AUTH_COOKIE_SAME_SITE: "none" }), "none");
  assert.throws(
    () => getAuthCookieSameSite({ NODE_ENV: "development", AUTH_COOKIE_SAME_SITE: "none" }),
    /requires production HTTPS/
  );
  assert.throws(
    () => getAuthCookieSameSite({ NODE_ENV: "production", AUTH_COOKIE_SAME_SITE: "invalid" }),
    /must be lax, strict, or none/
  );
});
