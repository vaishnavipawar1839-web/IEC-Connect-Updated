import { createHash } from "node:crypto";
import { ipKeyGenerator } from "express-rate-limit";
import dotenv from "dotenv";
import {
  createSharedRateLimiter,
  sharedRateLimitStore,
} from "./sharedRateLimit.js";

dotenv.config();

const parsePositiveInteger = (name, fallback, maximum) => {
  const value = process.env[name];
  if (value === undefined || value === "") return fallback;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > maximum) {
    throw new Error(`${name} must be an integer between 1 and ${maximum}`);
  }
  return parsed;
};

const getLoginAccountKey = (req) => {
  const ip = ipKeyGenerator(req.ip);
  const email = typeof req.body?.email === "string"
    ? req.body.email.trim().toLowerCase()
    : "";
  const accountHash = createHash("sha256").update(email).digest("hex");
  return `${ip}:${accountHash}`;
};

export const createLoginRateLimits = ({
  windowMs = 15 * 60 * 1000,
  ipLimit = 30,
  accountLimit = 5,
  store = sharedRateLimitStore,
} = {}) => {
  return [
    createSharedRateLimiter({
      store,
      namespace: "login-ip",
      windowMs,
      limit: ipLimit,
      keyGenerator: (req) => ipKeyGenerator(req.ip),
      skipSuccessfulRequests: true,
      message: { message: "Too many login attempts. Please try again later." },
    }),
    createSharedRateLimiter({
      store,
      namespace: "login-account-ip",
      windowMs,
      limit: accountLimit,
      keyGenerator: getLoginAccountKey,
      skipSuccessfulRequests: true,
      message: { message: "Too many login attempts. Please try again later." },
    }),
  ];
};

export const loginRateLimits = createLoginRateLimits({
  windowMs: parsePositiveInteger("LOGIN_RATE_LIMIT_WINDOW_MS", 15 * 60 * 1000, 24 * 60 * 60 * 1000),
  ipLimit: parsePositiveInteger("LOGIN_RATE_LIMIT_IP_MAX", 30, 1000),
  accountLimit: parsePositiveInteger("LOGIN_RATE_LIMIT_ACCOUNT_MAX", 5, 1000),
});

export const getTrustProxyHops = (value = process.env.TRUST_PROXY_HOPS) => {
  if (value === undefined || value === "") return 0;
  if (!/^\d+$/.test(String(value))) {
    throw new Error("TRUST_PROXY_HOPS must be a non-negative integer");
  }
  const hops = Number(value);
  if (!Number.isSafeInteger(hops) || hops > 10) {
    throw new Error("TRUST_PROXY_HOPS must be between 0 and 10");
  }
  return hops;
};
