import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createLoginRateLimits, getTrustProxyHops } from "../middleware/loginRateLimit.js";
import { MemoryRateLimitStore } from "../middleware/sharedRateLimit.js";

const startLoginServer = async (limits, loginStatus = 401) => {
  const app = express();
  app.use(express.json());
  app.post("/login", ...createLoginRateLimits({
    ...limits,
    store: new MemoryRateLimitStore(),
  }), (_req, res) => {
    res.status(loginStatus).json({ message: "Invalid email or password" });
  });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  return {
    server,
    login: async (email) => fetch(`http://127.0.0.1:${server.address().port}/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email }),
    }),
    close: () => new Promise((resolve, reject) =>
      server.close((error) => error ? reject(error) : resolve())
    ),
  };
};

test("login account limiter normalizes identifiers and does not share counters across accounts", async (t) => {
  const instance = await startLoginServer({
    windowMs: 60_000,
    ipLimit: 10,
    accountLimit: 1,
  });
  t.after(instance.close);

  assert.equal((await instance.login("Researcher@example.test")).status, 401);
  const blocked = await instance.login(" researcher@EXAMPLE.test ");
  assert.equal(blocked.status, 429);
  assert.equal((await blocked.json()).message, "Too many login attempts. Please try again later.");
  assert.equal((await instance.login("other@example.test")).status, 401);
});

test("login IP limiter caps attempts across different account identifiers", async (t) => {
  const instance = await startLoginServer({
    windowMs: 60_000,
    ipLimit: 1,
    accountLimit: 10,
  });
  t.after(instance.close);

  assert.equal((await instance.login("first@example.test")).status, 401);
  assert.equal((await instance.login("second@example.test")).status, 429);
});

test("successful login responses do not consume login attempts", async (t) => {
  const instance = await startLoginServer({
    windowMs: 60_000,
    ipLimit: 1,
    accountLimit: 1,
  }, 200);
  t.after(instance.close);

  assert.equal((await instance.login("valid@example.test")).status, 200);
  assert.equal((await instance.login("valid@example.test")).status, 200);
});

test("proxy trust accepts only a bounded numeric hop count", () => {
  assert.equal(getTrustProxyHops(""), 0);
  assert.equal(getTrustProxyHops("2"), 2);
  assert.throws(() => getTrustProxyHops("true"), /non-negative integer/);
  assert.throws(() => getTrustProxyHops("11"), /between 0 and 10/);
});
