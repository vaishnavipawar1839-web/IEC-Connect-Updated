import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import {
  createSharedRateLimiter,
  MongoRateLimitStore,
  shouldUseSharedMongoRateLimitStore,
} from "../middleware/sharedRateLimit.js";

class FakeMongoCollection {
  constructor() {
    this.records = new Map();
    this.indexes = [];
    this.updates = Promise.resolve();
  }

  async createIndex(keys, options) {
    this.indexes.push({ keys, options });
  }

  async updateOne(filter, update, options = {}) {
    const operation = this.updates.then(() => {
      const current = this.records.get(filter.key);
      if (Array.isArray(update)) {
        const fields = update[0].$set;
        const now = fields.count.$cond[0].$gt[1];
        const expiresAt = fields.expiresAt.$cond[2];
        const active = current?.expiresAt > now;
        if (!current && !options.upsert) return;
        this.records.set(filter.key, {
          key: filter.key,
          count: active ? current.count + 1 : 1,
          expiresAt: active ? current.expiresAt : expiresAt,
        });
        return;
      }

      if (
        current &&
        current.expiresAt > filter.expiresAt.$gt &&
        current.count > 0
      ) {
        current.count -= 1;
      }
    });
    this.updates = operation;
    await operation;
  }

  async findOne(filter) {
    await this.updates;
    return this.records.get(filter.key) || null;
  }
}

test("shared Mongo rate limits require explicit topology confirmation", () => {
  assert.equal(shouldUseSharedMongoRateLimitStore({}), false);
  assert.equal(
    shouldUseSharedMongoRateLimitStore({ RATE_LIMIT_SHARED_MONGODB: "false" }),
    false
  );
  assert.equal(
    shouldUseSharedMongoRateLimitStore({ RATE_LIMIT_SHARED_MONGODB: "true" }),
    true
  );
  assert.throws(
    () => shouldUseSharedMongoRateLimitStore({ RATE_LIMIT_SHARED_MONGODB: "yes" }),
    /must be true or false/
  );
});

test("Mongo rate-limit store shares atomic counters and expires windows", async () => {
  let now = 1_700_000_000_000;
  const collection = new FakeMongoCollection();
  const database = { collection: () => collection };
  const first = new MongoRateLimitStore({ now: () => now });
  const second = new MongoRateLimitStore({ now: () => now });
  await Promise.all([first.initialize(database), second.initialize(database)]);

  const increments = Array.from({ length: 40 }, (_value, index) =>
    (index % 2 ? first : second).increment("login-ip", "hashed-client", 60_000)
  );
  await Promise.all(increments);

  const key = collection.records.keys().next().value;
  assert.equal(collection.records.get(key).count, 40);
  assert.equal(collection.records.get(key).expiresAt.getTime(), now + 60_000);
  assert.ok(collection.indexes.some(({ options }) => options.unique === true));
  assert.ok(collection.indexes.some(({ options }) => options.expireAfterSeconds === 0));

  now += 60_001;
  const reset = await second.increment("login-ip", "hashed-client", 60_000);
  assert.equal(reset.count, 1);
  assert.equal(reset.expiresAt.getTime(), now + 60_000);
});

test("shared rate limiter fails closed when MongoDB is unavailable", async (t) => {
  const app = express();
  app.post(
    "/login",
    createSharedRateLimiter({
      store: { increment: async () => { throw new Error("database details"); } },
      namespace: "login-ip",
      windowMs: 60_000,
      limit: 1,
      keyGenerator: () => "client",
      message: { message: "Too many attempts" },
    }),
    (_req, res) => res.json({ loggedIn: true })
  );

  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve, reject) =>
    server.close((error) => error ? reject(error) : resolve())
  ));

  const response = await fetch(`http://127.0.0.1:${server.address().port}/login`, {
    method: "POST",
  });
  assert.equal(response.status, 503);
  assert.equal((await response.json()).message, "Authentication service is temporarily unavailable");
});
