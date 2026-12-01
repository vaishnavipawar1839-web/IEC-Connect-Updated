import jwt from "jsonwebtoken";
import { ACCESS_COOKIE } from "../utils/authCookies.js";

export const authenticate = (req, res, next) => {
  const token = req.cookies?.[ACCESS_COOKIE];
  if (!token) {
    return res.status(401).json({ message: "Unauthorized" });
  }

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ["HS256"] });
    if (decoded.tokenUse !== "access") {
      return res.status(401).json({ message: "Invalid or expired token" });
    }
    req.user = decoded;
    next();
  } catch (err) {
    return res.status(401).json({ message: "Invalid or expired token" });
  }
};

export const optionalAuthenticate = (req, res, next) => {
  const token = req.cookies?.[ACCESS_COOKIE];
  if (!token) {
    return next();
  }
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ["HS256"] });
    if (decoded.tokenUse !== "access") return next();
    req.user = decoded;
    next();
  } catch (err) {
    next();
  }
};