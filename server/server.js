import dotenv from "dotenv";
dotenv.config();

import express from "express";
import mongoose from "mongoose";
import { createCorsMiddleware } from "./middleware/cors.js";
import userRoutes from "./routes/userRoutes.js";
import cookieParser from "cookie-parser";
import dashboardRoutes from "./routes/dashboardRoutes.js";
import proposalRoutes from "./routes/proposalRoutes.js";
import reviewerRoutes from "./routes/reviewerRoutes.js";
import adminRoutes from "./routes/adminRoutes.js";
import adminDataRoutes from "./routes/adminDataRoutes.js";
import documentRoutes from "./routes/documentRoutes.js";

import scrutinyRoutes from "./routes/scrutinyRoutes.js";
import publicRoutes from "./routes/publicRoutes.js";
import trackingRoutes from "./routes/trackingRoutes.js";
import notificationRoutes from "./routes/notificationRoutes.js";
import {
  createHttpsEnforcement,
  createSecurityHeaders,
} from "./middleware/securityHeaders.js";
import { getTrustProxyHops } from "./middleware/loginRateLimit.js";
import { createCsrfProtection } from "./middleware/csrfProtection.js";
import { getAllowedOrigins } from "./utils/securityConfig.js";
import {
  sharedRateLimitStore,
  shouldUseSharedMongoRateLimitStore,
} from "./middleware/sharedRateLimit.js";
import { logServerError } from "./utils/errorHandling.js";

const app = express();
const useSharedMongoRateLimits = shouldUseSharedMongoRateLimitStore();
if (useSharedMongoRateLimits) sharedRateLimitStore.useMongo();
const allowedOrigins = getAllowedOrigins();

app.set("trust proxy", getTrustProxyHops());
app.use(createSecurityHeaders({
  frontendOrigins: allowedOrigins,
  enableHsts: process.env.ENABLE_HSTS === "true",
}));
app.use(createHttpsEnforcement());

app.use(express.json({ limit: "50mb" }));
app.use(cookieParser());

app.use(createCorsMiddleware(allowedOrigins));

app.use("/api", createCsrfProtection({ allowedOrigins }));

// Diagnostic / Health Check Routes
app.get("/", (req, res) => res.json({ message: "EthixPortal API is live", env: process.env.NODE_ENV }));
app.get("/api", (req, res) => res.json({ message: "API endpoint reachable" }));


app.use("/api/users", userRoutes);
app.use("/api/dashboard", dashboardRoutes);
app.use("/api/proposals", proposalRoutes);
app.use("/api/reviewer", reviewerRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/admin-data", adminDataRoutes);
app.use("/api/documents", documentRoutes);

app.use("/api/scrutiny", scrutinyRoutes);
app.use("/api/public", publicRoutes);
app.use("/api/tracking", trackingRoutes);
app.use("/api/notifications", notificationRoutes);
const PORT = process.env.PORT || 3000;

mongoose.connect(process.env.MONGO_URI, {
  useNewUrlParser: true,
  useUnifiedTopology: true
})
  .then(() => {
    console.log("MongoDB connected");
    console.log("Connected DB:", mongoose.connection.name);
    console.log("Host:", mongoose.connection.host);
    if (sharedRateLimitStore.usesMongo) {
      return sharedRateLimitStore.initialize(mongoose.connection.db);
    }
    if (process.env.NODE_ENV === "production") {
      console.warn("Login and recovery rate limits are process-local; use a single backend instance unless shared MongoDB rate limits are verified and enabled");
    }
  })
  .then(() => {
    app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
  })
  .catch(err => {
    logServerError("MongoDB connection failed", err);
    process.exit(1);
  });



