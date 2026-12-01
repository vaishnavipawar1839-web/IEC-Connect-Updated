import { ipKeyGenerator, rateLimit } from "express-rate-limit";

const WINDOW_MS = 15 * 60 * 1000;
const RECOVERY_ROLES = new Set(["admin", "scrutiny", "researcher"]);
const RATE_LIMIT_MESSAGE = {
  message: "Too many password recovery attempts. Please try again later.",
};

const createLimiter = ({ limit, roleScoped = false }) =>
  rateLimit({
    windowMs: WINDOW_MS,
    limit,
    standardHeaders: "draft-8",
    legacyHeaders: false,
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
} = {}) => {
  const previewLimiter = createLimiter({ limit: previewLimit, roleScoped: true });
  const sendLimiter = createLimiter({ limit: sendLimit, roleScoped: true });

  return {
    forgotPassword(req, res, next) {
      const limiter = req.body?.action === "preview" ? previewLimiter : sendLimiter;
      return limiter(req, res, next);
    },
    validateResetToken: createLimiter({ limit: validationLimit }),
    resetPassword: createLimiter({ limit: resetLimit }),
  };
};

export const passwordRecoveryRateLimits = createPasswordRecoveryRateLimits();
