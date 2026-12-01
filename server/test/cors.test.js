import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createCorsMiddleware } from "../middleware/cors.js";

test("CORS allows exact configured origins with credentials and no wildcard", async (t) => {
  const app = express();
  app.use(createCorsMiddleware(["https://frontend.example.test"]));
  app.get("/resource", (_req, res) => res.json({ ok: true }));

  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve, reject) =>
    server.close((error) => error ? reject(error) : resolve())
  ));
  const url = `http://127.0.0.1:${server.address().port}/resource`;

  const allowed = await fetch(url, { headers: { Origin: "https://frontend.example.test" } });
  assert.equal(allowed.headers.get("access-control-allow-origin"), "https://frontend.example.test");
  assert.equal(allowed.headers.get("access-control-allow-credentials"), "true");

  const rejected = await fetch(url, { headers: { Origin: "https://attacker.example.test" } });
  assert.equal(rejected.headers.get("access-control-allow-origin"), null);

  const noOrigin = await fetch(url);
  assert.equal(noOrigin.headers.get("access-control-allow-origin"), null);
});
