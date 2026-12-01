import helmet from "helmet";

const normalizeOrigin = (value) => {
  try {
    return new URL(value).origin;
  } catch {
    return "http://localhost:5173";
  }
};

export const createSecurityHeaders = ({
  frontendOrigin = process.env.ALLOWED_ORIGIN || "http://localhost:5173",
} = {}) => helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'none'"],
      baseUri: ["'none'"],
      objectSrc: ["'none'"],
      frameAncestors: [
        "'self'",
        normalizeOrigin(frontendOrigin),
        "http://localhost:5173",
        "http://127.0.0.1:5173",
      ],
    },
  },
  crossOriginEmbedderPolicy: false,
  crossOriginResourcePolicy: { policy: "cross-origin" },
  frameguard: false,
  referrerPolicy: { policy: "no-referrer" },
  strictTransportSecurity: false,
});

