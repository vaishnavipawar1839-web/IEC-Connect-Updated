import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import {
  createHttpsEnforcement,
  createSecurityHeaders,
} from "../middleware/securityHeaders.js";

test("security headers allow the configured frontend to frame protected PDF responses", async (t) => {
  const app = express();
  app.use(createSecurityHeaders({ frontendOrigin: "https://frontend.example.test/app" }));
  app.get("/resource", (_req, res) => res.type("application/pdf").send("%PDF-1.4"));

  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve, reject) =>
    server.close((error) => error ? reject(error) : resolve())
  ));

  const response = await fetch(`http://127.0.0.1:${server.address().port}/resource`);
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(response.headers.get("referrer-policy"), "no-referrer");
  assert.equal(response.headers.get("cross-origin-resource-policy"), "cross-origin");
  assert.match(response.headers.get("content-security-policy"), /default-src 'none'/);
  assert.match(
    response.headers.get("content-security-policy"),
    /frame-ancestors 'self' https:\/\/frontend\.example\.test/
  );
  assert.equal(response.headers.get("x-frame-options"), null);
  assert.equal(response.headers.get("strict-transport-security"), null);
});

test("HSTS is emitted only for HTTPS requests and does not enable subdomains or preload", async (t) => {
  const app = express();
  app.set("trust proxy", 1);
  app.use(createSecurityHeaders({
    environment: "production",
    frontendOrigins: ["https://frontend.example.test"],
    enableHsts: true,
  }));
  app.get("/resource", (_req, res) => res.send("ok"));

  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve, reject) =>
    server.close((error) => error ? reject(error) : resolve())
  ));

  const url = `http://127.0.0.1:${server.address().port}/resource`;
  const insecure = await fetch(url);
  const secure = await fetch(url, { headers: { "X-Forwarded-Proto": "https" } });
  assert.equal(insecure.headers.get("strict-transport-security"), null);
  assert.equal(secure.headers.get("strict-transport-security"), "max-age=31536000");
});

test("production HTTPS enforcement rejects requests not recognized as secure", async (t) => {
  const app = express();
  app.use(createHttpsEnforcement({ production: true }));
  app.get("/protected", (_req, res) => res.json({ ok: true }));

  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve, reject) =>
    server.close((error) => error ? reject(error) : resolve())
  ));

  const response = await fetch(`http://127.0.0.1:${server.address().port}/protected`);
  assert.equal(response.status, 426);
  assert.equal((await response.json()).message, "HTTPS is required");
});
