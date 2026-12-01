import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createSecurityHeaders } from "../middleware/securityHeaders.js";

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
});
