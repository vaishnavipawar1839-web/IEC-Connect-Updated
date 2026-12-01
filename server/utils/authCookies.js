import { getAuthCookieSameSite } from "./securityConfig.js";

export const ACCESS_COOKIE = "accessToken";
export const REFRESH_COOKIE = "refreshToken";
export const CSRF_COOKIE = "csrfToken";
export const REFRESH_COOKIE_MAX_AGE = 7 * 24 * 60 * 60 * 1000;
export const ACCESS_COOKIE_MAX_AGE = 15 * 60 * 1000;

const commonCookieOptions = () => ({
  secure: process.env.NODE_ENV === "production",
  sameSite: getAuthCookieSameSite(),
  path: "/",
});

export const authCookieOptions = (maxAge) => ({
  ...commonCookieOptions(),
  httpOnly: true,
  maxAge,
});

export const csrfCookieOptions = () => ({
  ...commonCookieOptions(),
  httpOnly: false,
});

export const clearAuthCookies = (res) => {
  res.clearCookie(ACCESS_COOKIE, authCookieOptions());
  res.clearCookie(REFRESH_COOKIE, authCookieOptions());
  res.clearCookie(CSRF_COOKIE, csrfCookieOptions());
};
