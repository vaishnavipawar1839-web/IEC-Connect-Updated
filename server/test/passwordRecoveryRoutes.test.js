import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createUserRouter } from "../routes/userRoutes.js";
import User from "../models/User.js";
import { MemoryRateLimitStore } from "../middleware/sharedRateLimit.js";

test("recovery operations and roles have independent rate limits", async (t) => {
  const originalFind = User.find;
  User.find = () => ({
    select() {
      return this;
    },
    limit() {
      return this;
    },
    then(resolve, reject) {
      return Promise.resolve([]).then(resolve, reject);
    },
  });

  const app = express();
  app.use(express.json());
  app.use("/users", createUserRouter(new MemoryRateLimitStore()));
  const server = app.listen(0);
  t.after(() => {
    User.find = originalFind;
    return new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  });
  await new Promise((resolve) => server.once("listening", resolve));

  const baseUrl = `http://127.0.0.1:${server.address().port}/users`;
  const forgot = (role, action) =>
    fetch(`${baseUrl}/forgot-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ role, action, email: "researcher@example.org" }),
    });
  const validate = () => fetch(`${baseUrl}/reset-password/invalid-token`);
  const reset = () =>
    fetch(`${baseUrl}/reset-password/invalid-token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: "short" }),
    });

  const researcherPreview = await forgot("researcher", "preview");
  assert.equal(researcherPreview.status, 200);
  const researcherSend = await forgot("researcher", "send");
  assert.equal(researcherSend.status, 202);
  assert.equal((await forgot("admin", "preview")).status, 200);
  assert.equal((await forgot("scrutiny", "preview")).status, 200);

  for (let attempt = 1; attempt < 10; attempt += 1) {
    assert.equal((await forgot("researcher", "preview")).status, 200);
  }
  assert.equal((await forgot("researcher", "preview")).status, 429);

  for (let attempt = 1; attempt < 5; attempt += 1) {
    assert.equal((await forgot("researcher", "send")).status, 202);
  }
  assert.equal((await forgot("researcher", "send")).status, 429);

  for (let attempt = 1; attempt < 10; attempt += 1) {
    assert.equal((await forgot("admin", "preview")).status, 200);
  }
  assert.equal((await forgot("admin", "preview")).status, 429);

  for (let attempt = 1; attempt <= 10; attempt += 1) {
    assert.equal((await validate()).status, 400);
  }
  assert.equal((await validate()).status, 429);

  for (let attempt = 1; attempt <= 5; attempt += 1) {
    assert.equal((await reset()).status, 400);
  }
  assert.equal((await reset()).status, 429);
});
