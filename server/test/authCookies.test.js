import test from "node:test";
import assert from "node:assert/strict";
import { authCookieOptions, csrfCookieOptions } from "../utils/authCookies.js";

test("production authentication cookies are Secure, HttpOnly, host-only, and SameSite-configured", () => {
  const previousEnvironment = process.env.NODE_ENV;
  const previousSameSite = process.env.AUTH_COOKIE_SAME_SITE;
  process.env.NODE_ENV = "production";
  process.env.AUTH_COOKIE_SAME_SITE = "lax";
  try {
    const authOptions = authCookieOptions(60_000);
    const csrfOptions = csrfCookieOptions();
    assert.equal(authOptions.secure, true);
    assert.equal(authOptions.httpOnly, true);
    assert.equal(authOptions.sameSite, "lax");
    assert.equal(authOptions.path, "/");
    assert.equal(Object.hasOwn(authOptions, "domain"), false);
    assert.equal(csrfOptions.secure, true);
    assert.equal(csrfOptions.httpOnly, false);
    assert.equal(csrfOptions.sameSite, "lax");
  } finally {
    if (previousEnvironment === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousEnvironment;
    if (previousSameSite === undefined) delete process.env.AUTH_COOKIE_SAME_SITE;
    else process.env.AUTH_COOKIE_SAME_SITE = previousSameSite;
  }
});
