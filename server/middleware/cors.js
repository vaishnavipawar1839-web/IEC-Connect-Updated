import cors from "cors";

export const createCorsMiddleware = (allowedOrigins) => cors({
  origin: (origin, callback) => {
    if (!origin) return callback(null, false);
    let normalizedOrigin;
    try {
      normalizedOrigin = new URL(origin).origin;
    } catch {
      return callback(null, false);
    }
    return callback(null, allowedOrigins.includes(normalizedOrigin));
  },
  credentials: true,
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: [
    "Origin",
    "X-Requested-With",
    "Content-Type",
    "Accept",
    "X-CSRF-Token",
    "X-Field-Path",
    "X-File-Name",
  ],
});
