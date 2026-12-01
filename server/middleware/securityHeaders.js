import helmet from "helmet";

export const createSecurityHeaders = ({
  frontendOrigin,
  frontendOrigins = frontendOrigin ? [frontendOrigin] : undefined,
  enableHsts = false,
  environment = process.env.NODE_ENV,
} = {}) => {
  const origins = frontendOrigins || (
    environment === "production"
      ? []
      : ["http://localhost:5173", "http://127.0.0.1:5173"]
  );
  const normalizedOrigins = origins.map((origin) => new URL(origin).origin);
  const frameAncestors = ["'self'", ...normalizedOrigins];
  if (environment !== "production") {
    frameAncestors.push("http://localhost:5173", "http://127.0.0.1:5173");
  }

  const helmetHeaders = helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'none'"],
        baseUri: ["'none'"],
        objectSrc: ["'none'"],
        frameAncestors,
      },
    },
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: { policy: "cross-origin" },
    frameguard: false,
    referrerPolicy: { policy: "no-referrer" },
    strictTransportSecurity: false,
  });

  return (req, res, next) => helmetHeaders(req, res, (error) => {
    if (error) return next(error);
    if (enableHsts && req.secure) {
      res.setHeader("Strict-Transport-Security", "max-age=31536000");
    }
    return next();
  });
};

export const createHttpsEnforcement = ({
  production = process.env.NODE_ENV === "production",
} = {}) => (req, res, next) => {
  if (production && !req.secure) {
    return res.status(426).json({ message: "HTTPS is required" });
  }
  return next();
};

