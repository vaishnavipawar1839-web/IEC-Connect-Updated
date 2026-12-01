import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import {
  CSRF_COOKIE,
  csrfCookieOptions,
} from "../utils/authCookies.js";
import { getAllowedOrigins } from "../utils/securityConfig.js";

const TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const TOKEN_COOKIE_MAX_AGE = TOKEN_TTL_MS;

const tokenSignature = (payload, secret) =>
  createHmac("sha256", secret).update(payload).digest("hex");

export const createCsrfToken = ({
  secret = process.env.JWT_SECRET,
  now = Date.now(),
  nonce = randomBytes(32).toString("hex"),
} = {}) => {
  if (!secret) throw new Error("JWT_SECRET is required to issue CSRF tokens");
  const payload = `${Math.floor(now / 1000)}.${nonce}`;
  return `${payload}.${tokenSignature(payload, secret)}`;
};

export const isValidCsrfToken = (
  token,
  { secret = process.env.JWT_SECRET, now = Date.now() } = {}
) => {
  if (!secret || typeof token !== "string") return false;
  const [timestamp, nonce, signature, ...extra] = token.split(".");
  if (
    extra.length ||
    !/^\d+$/.test(timestamp || "") ||
    !/^[a-f0-9]{64}$/i.test(nonce || "") ||
    !/^[a-f0-9]{64}$/i.test(signature || "")
  ) {
    return false;
  }

  const issuedAt = Number(timestamp) * 1000;
  if (issuedAt > now + 60_000 || now - issuedAt > TOKEN_TTL_MS) return false;

  const payload = `${timestamp}.${nonce}`;
  const expected = Buffer.from(tokenSignature(payload, secret), "hex");
  const supplied = Buffer.from(signature || "", "hex");
  return expected.length === supplied.length && timingSafeEqual(expected, supplied);
};

const getRequestOrigin = (req) => {
  const origin = req.get?.("origin") || req.headers?.origin;
  if (origin && origin !== "null") return origin;
  const referer = req.get?.("referer") || req.headers?.referer;
  if (!referer) return null;
  try {
    return new URL(referer).origin;
  } catch {
    return null;
  }
};

const isAllowedRequestOrigin = (req, allowedOrigins) => {
  const origin = getRequestOrigin(req);
  if (!origin) return false;
  try {
    return allowedOrigins.includes(new URL(origin).origin);
  } catch {
    return false;
  }
};

export const issueCsrfToken = ({ secret = process.env.JWT_SECRET } = {}) => (req, res) => {
  const existingToken = req.cookies?.[CSRF_COOKIE];
  const csrfToken = isValidCsrfToken(existingToken, { secret })
    ? existingToken
    : createCsrfToken({ secret });

  res.cookie(CSRF_COOKIE, csrfToken, {
    ...csrfCookieOptions(),
    maxAge: TOKEN_COOKIE_MAX_AGE,
  });
  res.set("Cache-Control", "no-store");
  res.json({ csrfToken });
};

export const createCsrfProtection = ({
  allowedOrigins = getAllowedOrigins(),
  secret = process.env.JWT_SECRET,
} = {}) => (req, res, next) => {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
  if (!isAllowedRequestOrigin(req, allowedOrigins)) {
    return res.status(403).json({
      message: "Request origin is not allowed",
      code: "CSRF_ORIGIN_INVALID",
    });
  }

  const cookieToken = req.cookies?.[CSRF_COOKIE];
  const headerToken = req.get?.("X-CSRF-Token") || req.headers?.["x-csrf-token"];
  if (
    typeof cookieToken !== "string" ||
    typeof headerToken !== "string" ||
    cookieToken !== headerToken ||
    !isValidCsrfToken(cookieToken, { secret })
  ) {
    return res.status(403).json({
      message: "CSRF validation failed",
      code: "CSRF_TOKEN_INVALID",
    });
  }
  return next();
};
