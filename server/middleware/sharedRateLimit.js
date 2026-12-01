import { createHash } from "node:crypto";
import { logServerError } from "../utils/errorHandling.js";

const digestKey = (namespace, key) =>
  createHash("sha256").update(`${namespace}\0${key}`).digest("hex");

export class MongoRateLimitStore {
  constructor({ collectionName = "iecRateLimitCounters", now = Date.now } = {}) {
    this.collectionName = collectionName;
    this.now = now;
    this.collection = null;
  }

  async initialize(database) {
    if (!database?.collection) throw new Error("MongoDB rate-limit database is unavailable");
    const collection = database.collection(this.collectionName);
    await collection.createIndex({ key: 1 }, { unique: true, name: "rate_limit_key_unique" });
    await collection.createIndex(
      { expiresAt: 1 },
      { expireAfterSeconds: 0, name: "rate_limit_expiry_ttl" }
    );
    this.collection = collection;
  }

  async increment(namespace, key, windowMs) {
    if (!this.collection) throw new Error("MongoDB rate-limit store is not initialized");
    if (!Number.isSafeInteger(windowMs) || windowMs < 1) {
      throw new Error("Rate-limit window must be a positive integer");
    }

    const hashedKey = digestKey(namespace, key);
    const now = new Date(this.now());
    const expiresAt = new Date(now.getTime() + windowMs);
    const activeWindow = { $gt: ["$expiresAt", now] };
    const pipeline = [{
      $set: {
        count: {
          $cond: [
            activeWindow,
            { $add: [{ $ifNull: ["$count", 0] }, 1] },
            1,
          ],
        },
        expiresAt: { $cond: [activeWindow, "$expiresAt", expiresAt] },
      },
    }];

    try {
      await this.collection.updateOne({ key: hashedKey }, pipeline, { upsert: true });
    } catch (error) {
      if (error?.code !== 11000) throw error;
      await this.collection.updateOne({ key: hashedKey }, pipeline);
    }

    const record = await this.collection.findOne({ key: hashedKey });
    if (!record || !Number.isSafeInteger(record.count)) {
      throw new Error("MongoDB rate-limit counter could not be read");
    }
    return { count: record.count, expiresAt: record.expiresAt };
  }

  async decrement(namespace, key) {
    if (!this.collection) throw new Error("MongoDB rate-limit store is not initialized");
    await this.collection.updateOne(
      {
        key: digestKey(namespace, key),
        expiresAt: { $gt: new Date(this.now()) },
        count: { $gt: 0 },
      },
      { $inc: { count: -1 } }
    );
  }
}

export class MemoryRateLimitStore {
  constructor({ now = Date.now } = {}) {
    this.now = now;
    this.records = new Map();
  }

  async increment(namespace, key, windowMs) {
    const storageKey = digestKey(namespace, key);
    const now = this.now();
    const record = this.records.get(storageKey);
    const current = record && record.expiresAt > now ? record : null;
    const updated = {
      count: (current?.count || 0) + 1,
      expiresAt: current?.expiresAt || now + windowMs,
    };
    this.records.set(storageKey, updated);
    return updated;
  }

  async decrement(namespace, key) {
    const record = this.records.get(digestKey(namespace, key));
    if (record && record.expiresAt > this.now() && record.count > 0) record.count -= 1;
  }
}

export const shouldUseSharedMongoRateLimitStore = (env = process.env) => {
  const configured = env.RATE_LIMIT_SHARED_MONGODB;
  if (configured === undefined || configured === "" || configured === "false") return false;
  if (configured === "true") return true;
  throw new Error("RATE_LIMIT_SHARED_MONGODB must be true or false");
};

class ConfigurableRateLimitStore {
  constructor() {
    this.activeStore = new MemoryRateLimitStore();
  }

  get usesMongo() {
    return this.activeStore instanceof MongoRateLimitStore;
  }

  useMongo() {
    this.activeStore = new MongoRateLimitStore();
  }

  initialize(database) {
    if (this.usesMongo) return this.activeStore.initialize(database);
    return Promise.resolve();
  }

  increment(...args) {
    return this.activeStore.increment(...args);
  }

  decrement(...args) {
    return this.activeStore.decrement(...args);
  }
}

export const sharedRateLimitStore = new ConfigurableRateLimitStore();

export const createSharedRateLimiter = ({
  store = sharedRateLimitStore,
  namespace,
  windowMs,
  limit,
  keyGenerator,
  skipSuccessfulRequests = false,
  message,
}) => {
  if (!namespace || typeof keyGenerator !== "function") {
    throw new Error("Rate limiter namespace and key generator are required");
  }

  return async (req, res, next) => {
    let key;
    let counter;
    try {
      key = String(keyGenerator(req));
      counter = await store.increment(namespace, key, windowMs);
    } catch (error) {
      logServerError("Shared rate-limit store unavailable", error);
      return res.status(503).json({ message: "Authentication service is temporarily unavailable" });
    }

    const resetSeconds = Math.max(0, Math.ceil((counter.expiresAt.getTime
      ? counter.expiresAt.getTime()
      : counter.expiresAt) / 1000 - Date.now() / 1000));
    res.setHeader("RateLimit-Policy", `${limit};w=${Math.ceil(windowMs / 1000)}`);
    res.setHeader(
      "RateLimit",
      `limit=${limit}, remaining=${Math.max(0, limit - counter.count)}, reset=${resetSeconds}`
    );

    if (counter.count > limit) return res.status(429).json(message);

    if (skipSuccessfulRequests) {
      res.once("finish", () => {
        if (res.statusCode >= 200 && res.statusCode < 400) {
          store.decrement(namespace, key).catch((error) =>
            logServerError("Shared rate-limit decrement failed", error)
          );
        }
      });
    }
    return next();
  };
};
