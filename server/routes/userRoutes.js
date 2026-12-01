import express from "express";
import {
  registerUser,
  loginUser,
  logoutUser,
  refreshToken,
  getPublicStats,
  forgotPassword,
  validateResetToken,
  resetPassword,
} from "../controllers/userController.js";
import { issueCsrfToken } from "../middleware/csrfProtection.js";
import { createPasswordRecoveryRateLimits } from "../middleware/passwordRecoveryRateLimit.js";
import { createLoginRateLimits } from "../middleware/loginRateLimit.js";
import { sharedRateLimitStore } from "../middleware/sharedRateLimit.js";

export const createUserRouter = (store = sharedRateLimitStore) => {
  const router = express.Router();
  const recoveryLimits = createPasswordRecoveryRateLimits({ store });
  const loginLimits = createLoginRateLimits({ store });

  router.get("/csrf-token", issueCsrfToken());
  router.post("/register", registerUser);
  router.post("/login", ...loginLimits, loginUser);
  router.post("/logout", logoutUser);
  router.post("/refresh-token", refreshToken);
  router.get("/stats", getPublicStats);
  router.post("/forgot-password", recoveryLimits.forgotPassword, forgotPassword);
  router.get("/reset-password/:token", recoveryLimits.validateResetToken, validateResetToken);
  router.post("/reset-password/:token", recoveryLimits.resetPassword, resetPassword);

  return router;
};

export default createUserRouter();
