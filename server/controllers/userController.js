import User from "../models/User.js";
import Proposal from "../models/Proposal.js";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import crypto from "crypto";
import { emailService } from "../utils/emailService.js";
import { logServerError, publicErrorMessage } from "../utils/errorHandling.js";

const refreshCookieOptions = () => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: process.env.NODE_ENV === "production" ? "none" : "lax",
  path: "/",
});

export const registerUser = async (req, res) => {
  try {
    const {
    name,
    designation,
    qualification,
    department,
    subDepartment,
    institution,
    contact,
    email,
    password,
  } = req.body;

  const role = "researcher";
  const normalizedEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
  const requiredFields = [name, designation, qualification, department, institution, password];
  if (requiredFields.some((value) => typeof value !== "string" || !value.trim())) {
    return res.status(400).json({ message: "Complete all required registration fields" });
  }
  if (password.length < 10) {
    return res.status(400).json({ message: "Password must be at least 10 characters" });
  }

  // Validate email format
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRegex.test(normalizedEmail)) {
    return res.status(400).json({ message: "Invalid email format" });
  }

  const existingUser = await User.findOne({ email: normalizedEmail });
  if (existingUser) return res.status(400).json({ message: "User already exists" });

    const hashedPassword = await bcrypt.hash(password, 10);

    const rolePrefix = role === "reviewer" ? "REV" : role === "admin" ? "ADM" : role === "scrutiny" ? "SCR" : "RES";
    const count = await User.countDocuments({ role: role || "researcher" });
    const shortCode = `${rolePrefix}${String(count + 1).padStart(3, "0")}`;

    const newUser = new User({
      name,
      designation,
      qualification,
      department,
      subDepartment,
      institution,
      contact,
      email: normalizedEmail,
      password: hashedPassword,
      role: role || "researcher",
      shortCode
    });

    await newUser.save();

    res.status(201).json({ message: "User registered successfully" });
  } catch (err) {
    logServerError("User registration failed", err);
    res.status(500).json({
      message: "Server error",
      error: publicErrorMessage(err, "Request could not be completed"),
    });
  }
};

export const loginUser = async (req, res) => {
  try {
    const { email, password, role: requestedRole } = req.body;
    const normalizedEmail = typeof email === "string" ? email.trim().toLowerCase() : "";

    const user = await User.findOne({ email: normalizedEmail });
    if (!user) return res.status(400).json({ message: "Invalid email or password" });

    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) return res.status(400).json({ message: "Invalid email or password" });
    if (requestedRole && requestedRole !== user.role) {
      return res.status(403).json({
        message: `This account is registered as ${user.role}. Select that role to sign in.`,
      });
    }

    // 🔑 Access token (short lived)
    const accessToken = jwt.sign(
      { id: user._id, role: user.role },
      process.env.JWT_SECRET,
      { expiresIn: "15m" }
    );

    // 🔁 Refresh token (long lived)
    const refreshToken = jwt.sign(
      { id: user._id },
      process.env.JWT_REFRESH_SECRET,
      { expiresIn: "7d" }
    );

    // 🍪 HttpOnly cookie
    res.cookie("refreshToken", refreshToken, {
      ...refreshCookieOptions(),
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });


    res.json({
      message: "Login successful",
      accessToken,
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        role: user.role
      }
    });

  } catch (error) {
    logServerError("Login failed", error);
    res.status(500).json({
      message: "Server error",
      error: publicErrorMessage(error, "Request could not be completed"),
    });
  }
};

export const logoutUser = (req, res) => {
  res.clearCookie("refreshToken", refreshCookieOptions());
  res.json({ message: "Logged out successfully" });
};

export const refreshToken = async (req, res) => {
  const token = req.cookies.refreshToken;
  if (!token) return res.sendStatus(401);

  try {
    const decoded = jwt.verify(token, process.env.JWT_REFRESH_SECRET);

    const user = await User.findById(decoded.id).select("role");
    if (!user) return res.sendStatus(403);

    const newAccessToken = jwt.sign(
      { id: user._id, role: user.role },
      process.env.JWT_SECRET,
      { expiresIn: "15m" }
    );

    res.json({ accessToken: newAccessToken });
  } catch (err) {
    return res.sendStatus(403);
  }
};

export const getPublicStats = async (req, res) => {
  try {
    const researchersCount = await User.countDocuments({ role: "researcher" });
    const proposalsCount = await Proposal.countDocuments();
    const approvedCount = await Proposal.countDocuments({ status: "approved" });
    const approvalRate =
      proposalsCount > 0 ? Math.round((approvedCount / proposalsCount) * 100) : 0;

    res.json({
      researchers: researchersCount,
      proposals: proposalsCount,
      approvalRate: approvalRate
    });
  } catch (error) {
    logServerError("Public stats lookup failed", error);
    res.status(500).json({
      message: "Error fetching public stats",
      error: publicErrorMessage(error, "Request could not be completed"),
    });
  }
};

const PASSWORD_RECOVERY_ROLES = new Set(["admin", "scrutiny", "researcher"]);
const RECOVERY_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const RECOVERY_RESPONSE = {
  message: "If an account matches this recovery request, reset instructions will be sent to its registered address.",
};
const PREVIEW_RESPONSE = {
  message: "Confirm the masked destination. If an account matches, the link will be sent to its registered address.",
};

const maskEmail = (email) => {
  if (typeof email !== "string") return null;
  const atIndex = email.lastIndexOf("@");
  if (atIndex <= 0 || atIndex === email.length - 1) return null;
  return `${email[0]}*******************${email.slice(atIndex)}`;
};

const findRecoveryAccount = async (role, email) => {
  const projection = "email role resetPasswordToken resetPasswordExpires";
  if (role === "researcher" && !RECOVERY_EMAIL_PATTERN.test(email)) return null;
  const filter = role === "researcher" ? { role, email } : { role };
  const accounts = await User.find(filter)
    .select(projection)
    .limit(2);
  return accounts.length === 1 ? accounts[0] : null;
};

export const forgotPassword = async (req, res) => {
  const { role, action } = req.body || {};
  const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
  if (!PASSWORD_RECOVERY_ROLES.has(role) || !["preview", "send"].includes(action)) {
    return res.status(202).json({ ...RECOVERY_RESPONSE, maskedEmail: null });
  }

  try {
    const user = await findRecoveryAccount(role, email);
    if (action === "preview") {
      const emailToMask = role === "researcher" ? user?.email || email : user?.email;
      return res.json({
        ...PREVIEW_RESPONSE,
        maskedEmail: maskEmail(emailToMask),
      });
    }

    if (user) {
      const resetToken = crypto.randomBytes(32).toString("hex");
      user.resetPasswordToken = crypto.createHash("sha256").update(resetToken).digest("hex");
      user.resetPasswordExpires = new Date(Date.now() + 15 * 60 * 1000);

      try {
        await user.save();
        const appUrl = process.env.APP_URL || process.env.ALLOWED_ORIGIN || "http://localhost:5173";
        const resetUrl = `${appUrl.replace(/\/$/, "")}/reset-password/${resetToken}`;
        await emailService.sendPasswordResetEmail({ to: user.email, resetUrl });
      } catch (error) {
        user.resetPasswordToken = undefined;
        user.resetPasswordExpires = undefined;
        try {
          await user.save();
        } catch {
          console.error("Could not clear the unused password reset token");
        }

        console.error("Password reset delivery failed:", error.code || error.name || "unknown");
      }
    }
  } catch (error) {
    console.error("Password recovery request failed:", error.name || "unknown");
    if (action === "preview") {
      return res.status(503).json({
        ...PREVIEW_RESPONSE,
        maskedEmail: null,
      });
    }
  }

  return res.status(202).json(RECOVERY_RESPONSE);
};

export const validateResetToken = async (req, res) => {
  const { token } = req.params;
  if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) {
    return res.status(400).json({ message: "Invalid or expired reset token" });
  }

  try {
    const hashedToken = crypto.createHash("sha256").update(token).digest("hex");
    const user = await User.findOne({
      resetPasswordToken: hashedToken,
      resetPasswordExpires: { $gt: Date.now() },
      role: { $in: [...PASSWORD_RECOVERY_ROLES] },
    }).select("role");
    if (!user) return res.status(400).json({ message: "Invalid or expired reset token" });

    res.set("Cache-Control", "no-store");
    return res.json({ role: user.role });
  } catch {
    return res.status(500).json({ message: "Unable to validate the reset link" });
  }
};

export const resetPassword = async (req, res) => {
  try {
    const { token } = req.params;
    const { password } = req.body;

    if (typeof password !== "string" || password.length < 10) {
      return res.status(400).json({ message: "Password must be at least 10 characters" });
    }
    if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) {
      return res.status(400).json({ message: "Invalid or expired reset token" });
    }

    const hashedToken = crypto.createHash("sha256").update(token).digest("hex");
    const hashedPassword = await bcrypt.hash(password, 10);
    const user = await User.findOneAndUpdate(
      {
        resetPasswordToken: hashedToken,
        resetPasswordExpires: { $gt: Date.now() },
        role: { $in: [...PASSWORD_RECOVERY_ROLES] },
      },
      {
        $set: { password: hashedPassword },
        $unset: { resetPasswordToken: "", resetPasswordExpires: "" },
      },
      { new: false, runValidators: true }
    );

    if (!user) return res.status(400).json({ message: "Invalid or expired reset token" });

    res.set("Cache-Control", "no-store");
    res.json({ message: "Password reset successful", role: user.role });
  } catch {
    res.status(500).json({ message: "Unable to reset the password" });
  }
};