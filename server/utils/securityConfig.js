const LOCAL_ORIGINS = ["http://localhost:5173", "http://127.0.0.1:5173"];

const parseOrigin = (value) => {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error("Configured frontend origins must be valid absolute URLs");
  }
  if (!["http:", "https:"].includes(url.protocol) || url.origin === "null") {
    throw new Error("Configured frontend origins must use HTTP or HTTPS");
  }
  return url.origin;
};

export const getAllowedOrigins = (env = process.env) => {
  if (env.NODE_ENV === "production" && !env.ALLOWED_ORIGIN) {
    throw new Error("ALLOWED_ORIGIN must be configured in production");
  }

  const configured = [env.ALLOWED_ORIGIN, env.ALLOWED_ORIGINS]
    .filter(Boolean)
    .join(",")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

  const origins = configured.map(parseOrigin);
  if (env.NODE_ENV === "production" && origins.some((origin) => !origin.startsWith("https://"))) {
    throw new Error("Production frontend origins must use HTTPS");
  }
  if (env.NODE_ENV !== "production") origins.push(...LOCAL_ORIGINS);
  return [...new Set(origins)];
};

export const getAuthCookieSameSite = (env = process.env) => {
  const sameSite = String(env.AUTH_COOKIE_SAME_SITE || "lax").toLowerCase();
  if (!["lax", "strict", "none"].includes(sameSite)) {
    throw new Error("AUTH_COOKIE_SAME_SITE must be lax, strict, or none");
  }
  if (sameSite === "none" && env.NODE_ENV !== "production") {
    throw new Error("AUTH_COOKIE_SAME_SITE=none requires production HTTPS");
  }
  return sameSite;
};
