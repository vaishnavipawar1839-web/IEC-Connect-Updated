import { ipKeyGenerator } from "express-rate-limit";
import {
  createSharedRateLimiter,
  sharedRateLimitStore,
} from "./sharedRateLimit.js";

const WINDOW_MS = 15 * 60 * 1000;
const RECOVERY_ROLES = new Set(["admin", "scrutiny", "researcher"]);
const RATE_LIMIT_MESSAGE = {
  message: "Too many password recovery attempts. Please try again later.",
};

const createLimiter = ({ limit, namespace, store, roleScoped = false }) =>
  createSharedRateLimiter({
    store,
    namespace,
    windowMs: WINDOW_MS,
    limit,
    message: RATE_LIMIT_MESSAGE,
    keyGenerator: (req) => {
      const ipKey = ipKeyGenerator(req.ip);
      if (!roleScoped) return ipKey;

      const role = RECOVERY_ROLES.has(req.body?.role) ? req.body.role : "unknown";
      return `${ipKey}:${role}`;
    },
  });

export const createPasswordRecoveryRateLimits = ({
  previewLimit = 10,
  sendLimit = 5,
  validationLimit = 10,
  resetLimit = 5,
  store = sharedRateLimitStore,
} = {}) => {
  const previewLimiter = createLimiter({
    limit: previewLimit,
    namespace: "password-recovery-preview",
    roleScoped: true,
    store,
  });
  const sendLimiter = createLimiter({
    limit: sendLimit,
    namespace: "password-recovery-send",
    roleScoped: true,
    store,
  });

  return {
    forgotPassword(req, res, next) {
      const limiter = req.body?.action === "preview" ? previewLimiter : sendLimiter;
      return limiter(req, res, next);
    },
    validateResetToken: createLimiter({
      limit: validationLimit,
      namespace: "password-recovery-validation",
      store,
    }),
    resetPassword: createLimiter({
      limit: resetLimit,
      namespace: "password-recovery-reset",
      store,
    }),
  };
};

export const passwordRecoveryRateLimits = createPasswordRecoveryRateLimits();
