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
import { passwordRecoveryRateLimits } from "../middleware/passwordRecoveryRateLimit.js";
import { loginRateLimits } from "../middleware/loginRateLimit.js";

const router = express.Router();

router.post("/register", registerUser);
router.post("/login", ...loginRateLimits, loginUser);
router.post("/logout", logoutUser);
router.post("/refresh-token", refreshToken);
router.get("/stats", getPublicStats);
router.post("/forgot-password", passwordRecoveryRateLimits.forgotPassword, forgotPassword);
router.get("/reset-password/:token", passwordRecoveryRateLimits.validateResetToken, validateResetToken);
router.post("/reset-password/:token", passwordRecoveryRateLimits.resetPassword, resetPassword);

export default router;
