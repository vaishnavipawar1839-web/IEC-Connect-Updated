import test from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import User from "../models/User.js";
import {
  loginUser,
  logoutUser,
  refreshToken,
  registerUser,
} from "../controllers/userController.js";
import { createReviewer } from "../controllers/adminController.js";
import { authenticate } from "../middleware/authMiddleware.js";
import { ACCESS_COOKIE, REFRESH_COOKIE } from "../utils/authCookies.js";

const makeResponse = () => ({
  statusCode: 200,
  body: null,
  cookies: {},
  clearedCookies: [],
  status(code) {
    this.statusCode = code;
    return this;
  },
  cookie(name, value, options) {
    this.cookies[name] = { value, options };
    return this;
  },
  clearCookie(name) {
    this.clearedCookies.push(name);
    return this;
  },
  sendStatus(code) {
    this.statusCode = code;
    return this;
  },
  json(body) {
    this.body = body;
    return this;
  },
});

const withLoginUser = (t, user) => {
  const originalFindOne = User.findOne;
  User.findOne = async () => user;
  t.after(() => { User.findOne = originalFindOne; });
};

test("login rejects a mismatched role without disclosing the account role", async (t) => {
  const password = "Valid-reviewer-password";
  withLoginUser(t, {
    _id: "64b000000000000000000001",
    email: "reviewer@example.org",
    role: "reviewer",
    password: await bcrypt.hash(password, 10),
  });

  const response = makeResponse();
  await loginUser({ body: { email: "reviewer@example.org", password, role: "researcher" } }, response);

  assert.equal(response.statusCode, 400);
  assert.equal(response.body.message, "Invalid email or password");
  assert.deepEqual(response.cookies, {});
});

test("unknown accounts receive the same login failure response", async (t) => {
  const originalFindOne = User.findOne;
  User.findOne = async () => null;
  t.after(() => { User.findOne = originalFindOne; });

  const response = makeResponse();
  await loginUser({
    body: { email: "missing@example.org", password: "Valid-researcher-password", role: "researcher" },
  }, response);

  assert.equal(response.statusCode, 400);
  assert.equal(response.body.message, "Invalid email or password");
  assert.deepEqual(response.cookies, {});
});

test("reviewer can sign in when the selected role matches", async (t) => {
  const password = "Valid-reviewer-password";
  withLoginUser(t, {
    _id: "64b000000000000000000001",
    name: "Reviewer One",
    email: "reviewer@example.org",
    role: "reviewer",
    password: await bcrypt.hash(password, 10),
  });
  const previousJwtSecret = process.env.JWT_SECRET;
  const previousRefreshSecret = process.env.JWT_REFRESH_SECRET;
  process.env.JWT_SECRET = "test-access-secret";
  process.env.JWT_REFRESH_SECRET = "test-refresh-secret";
  t.after(() => {
    if (previousJwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousJwtSecret;
    if (previousRefreshSecret === undefined) delete process.env.JWT_REFRESH_SECRET;
    else process.env.JWT_REFRESH_SECRET = previousRefreshSecret;
  });

  const response = makeResponse();
  await loginUser({ body: { email: " REVIEWER@Example.ORG ", password, role: "reviewer" } }, response);

  assert.equal(response.statusCode, 200);
  assert.equal(response.body.user.role, "reviewer");
  assert.equal(Object.hasOwn(response.body, "accessToken"), false);
  assert.equal(jwt.decode(response.cookies[ACCESS_COOKIE].value).role, "reviewer");
  assert.ok(response.cookies[REFRESH_COOKIE]);
  assert.equal(response.cookies[ACCESS_COOKIE].options.httpOnly, true);
  assert.equal(response.cookies[REFRESH_COOKIE].options.httpOnly, true);
});

test("all database-backed roles authenticate with bcrypt passwords", async (t) => {
  const previousFindOne = User.findOne;
  const previousJwtSecret = process.env.JWT_SECRET;
  const previousRefreshSecret = process.env.JWT_REFRESH_SECRET;
  process.env.JWT_SECRET = "test-access-secret";
  process.env.JWT_REFRESH_SECRET = "test-refresh-secret";
  t.after(() => {
    User.findOne = previousFindOne;
    if (previousJwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousJwtSecret;
    if (previousRefreshSecret === undefined) delete process.env.JWT_REFRESH_SECRET;
    else process.env.JWT_REFRESH_SECRET = previousRefreshSecret;
  });

  for (const role of ["researcher", "reviewer", "admin", "scrutiny"]) {
    const password = `Valid-${role}-password`;
    User.findOne = async () => ({
      _id: `64b00000000000000000000${role.length}`,
      name: `${role} user`,
      email: `${role}@example.org`,
      role,
      password: await bcrypt.hash(password, 10),
    });

    const response = makeResponse();
    await loginUser({ body: { email: `${role}@example.org`, password, role } }, response);

    assert.equal(response.statusCode, 200, `${role} should authenticate`);
    assert.equal(response.body.user.role, role);
    assert.equal(jwt.decode(response.cookies[ACCESS_COOKIE].value).role, role);
    assert.equal(Object.hasOwn(response.body, "accessToken"), false);
  }
});

test("refresh sets an HttpOnly access cookie and returns user data without a token", async (t) => {
  const previousFindById = User.findById;
  const previousJwtSecret = process.env.JWT_SECRET;
  const previousRefreshSecret = process.env.JWT_REFRESH_SECRET;
  process.env.JWT_SECRET = "test-access-secret";
  process.env.JWT_REFRESH_SECRET = "test-refresh-secret";
  const refresh = jwt.sign(
    { id: "64b000000000000000000001", tokenUse: "refresh", sessionVersion: 0 },
    process.env.JWT_REFRESH_SECRET,
    { expiresIn: "7d" }
  );
  User.findById = () => ({
    select: async () => ({
      _id: "64b000000000000000000001",
      name: "Researcher One",
      email: "researcher@example.org",
      role: "researcher",
    }),
  });
  t.after(() => {
    User.findById = previousFindById;
    if (previousJwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousJwtSecret;
    if (previousRefreshSecret === undefined) delete process.env.JWT_REFRESH_SECRET;
    else process.env.JWT_REFRESH_SECRET = previousRefreshSecret;
  });

  const response = makeResponse();
  await refreshToken({ cookies: { [REFRESH_COOKIE]: refresh } }, response);

  assert.equal(response.statusCode, 200);
  assert.equal(response.body.user.role, "researcher");
  assert.equal(Object.hasOwn(response.body, "accessToken"), false);
  assert.equal(jwt.decode(response.cookies[ACCESS_COOKIE].value).role, "researcher");
});

test("expired refresh cookies are cleared and return unauthorized", async (t) => {
  const previousJwtSecret = process.env.JWT_SECRET;
  const previousRefreshSecret = process.env.JWT_REFRESH_SECRET;
  process.env.JWT_SECRET = "test-access-secret";
  process.env.JWT_REFRESH_SECRET = "test-refresh-secret";
  const expired = jwt.sign(
    { id: "64b000000000000000000001", tokenUse: "refresh", sessionVersion: 0 },
    process.env.JWT_REFRESH_SECRET,
    { expiresIn: -1 }
  );
  t.after(() => {
    if (previousJwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousJwtSecret;
    if (previousRefreshSecret === undefined) delete process.env.JWT_REFRESH_SECRET;
    else process.env.JWT_REFRESH_SECRET = previousRefreshSecret;
  });

  const response = makeResponse();
  await refreshToken({ cookies: { [REFRESH_COOKIE]: expired } }, response);
  assert.equal(response.statusCode, 401);
  assert.deepEqual(response.clearedCookies.sort(), ["accessToken", "csrfToken", "refreshToken"]);
});

test("revoked refresh-token sessions cannot obtain a new access cookie", async (t) => {
  const previousFindById = User.findById;
  const previousJwtSecret = process.env.JWT_SECRET;
  const previousRefreshSecret = process.env.JWT_REFRESH_SECRET;
  process.env.JWT_SECRET = "test-access-secret";
  process.env.JWT_REFRESH_SECRET = "test-refresh-secret";
  const refresh = jwt.sign(
    { id: "64b000000000000000000001", sessionVersion: 0, tokenUse: "refresh" },
    process.env.JWT_REFRESH_SECRET,
    { expiresIn: "7d" }
  );
  User.findById = () => ({
    select: async () => ({ _id: "64b000000000000000000001", sessionVersion: 1 }),
  });
  t.after(() => {
    User.findById = previousFindById;
    if (previousJwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousJwtSecret;
    if (previousRefreshSecret === undefined) delete process.env.JWT_REFRESH_SECRET;
    else process.env.JWT_REFRESH_SECRET = previousRefreshSecret;
  });

  const response = makeResponse();
  await refreshToken({ cookies: { [REFRESH_COOKIE]: refresh } }, response);
  assert.equal(response.statusCode, 401);
  assert.deepEqual(response.clearedCookies.sort(), ["accessToken", "csrfToken", "refreshToken"]);
});

test("legacy refresh tokens without a token purpose require a new login", async (t) => {
  const previousJwtSecret = process.env.JWT_SECRET;
  const previousRefreshSecret = process.env.JWT_REFRESH_SECRET;
  process.env.JWT_SECRET = "test-access-secret";
  process.env.JWT_REFRESH_SECRET = "test-refresh-secret";
  const legacyToken = jwt.sign(
    { id: "64b000000000000000000001" },
    process.env.JWT_REFRESH_SECRET,
    { expiresIn: "7d" }
  );
  t.after(() => {
    if (previousJwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousJwtSecret;
    if (previousRefreshSecret === undefined) delete process.env.JWT_REFRESH_SECRET;
    else process.env.JWT_REFRESH_SECRET = previousRefreshSecret;
  });

  const response = makeResponse();
  await refreshToken({ cookies: { [REFRESH_COOKIE]: legacyToken } }, response);
  assert.equal(response.statusCode, 401);
  assert.deepEqual(response.clearedCookies.sort(), ["accessToken", "csrfToken", "refreshToken"]);
});

test("logout clears all authentication cookies", async () => {
  const response = makeResponse();
  await logoutUser({}, response);
  assert.deepEqual(response.clearedCookies.sort(), ["accessToken", "csrfToken", "refreshToken"]);
});

test("logout revokes the refresh-token session version", async (t) => {
  const previousUpdateOne = User.updateOne;
  const previousRefreshSecret = process.env.JWT_REFRESH_SECRET;
  process.env.JWT_REFRESH_SECRET = "test-refresh-secret";
  const refresh = jwt.sign(
    { id: "64b000000000000000000001", sessionVersion: 0, tokenUse: "refresh" },
    process.env.JWT_REFRESH_SECRET,
    { expiresIn: "7d" }
  );
  let update;
  User.updateOne = async (...args) => { update = args; };
  t.after(() => {
    User.updateOne = previousUpdateOne;
    if (previousRefreshSecret === undefined) delete process.env.JWT_REFRESH_SECRET;
    else process.env.JWT_REFRESH_SECRET = previousRefreshSecret;
  });

  const response = makeResponse();
  await logoutUser({ cookies: { [REFRESH_COOKIE]: refresh } }, response);

  assert.equal(update[0]._id, "64b000000000000000000001");
  assert.deepEqual(update[1], { $inc: { sessionVersion: 1 } });
  assert.deepEqual(response.clearedCookies.sort(), ["accessToken", "csrfToken", "refreshToken"]);
});

test("protected authentication accepts access cookies and ignores bearer tokens", async (t) => {
  const previousJwtSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = "test-access-secret";
  const accessToken = jwt.sign(
    { id: "researcher-1", role: "researcher", tokenUse: "access" },
    process.env.JWT_SECRET,
    { expiresIn: "15m" }
  );
  t.after(() => {
    if (previousJwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousJwtSecret;
  });

  const cookieResponse = makeResponse();
  let nextCalled = false;
  authenticate({ cookies: { [ACCESS_COOKIE]: accessToken }, headers: {} }, cookieResponse, () => {
    nextCalled = true;
  });
  assert.equal(nextCalled, true);

  const bearerResponse = makeResponse();
  authenticate(
    { cookies: {}, headers: { authorization: `Bearer ${accessToken}` } },
    bearerResponse,
    () => assert.fail("Bearer token must not authenticate after the cookie migration")
  );
  assert.equal(bearerResponse.statusCode, 401);

  const legacyToken = jwt.sign(
    { id: "researcher-1", role: "researcher" },
    process.env.JWT_SECRET,
    { expiresIn: "15m" }
  );
  const legacyResponse = makeResponse();
  authenticate({ cookies: { [ACCESS_COOKIE]: legacyToken }, headers: {} }, legacyResponse, () => {
    assert.fail("legacy access cookie must not authenticate");
  });
  assert.equal(legacyResponse.statusCode, 401);

  const expiredToken = jwt.sign(
    { id: "researcher-1", role: "researcher", tokenUse: "access" },
    process.env.JWT_SECRET,
    { expiresIn: -1 }
  );
  const expiredResponse = makeResponse();
  authenticate({ cookies: { [ACCESS_COOKIE]: expiredToken }, headers: {} }, expiredResponse, () => {
    assert.fail("expired access cookie must not authenticate");
  });
  assert.equal(expiredResponse.statusCode, 401);
});

test("admin provisioning creates reviewer accounts with a hashed password", async (t) => {
  const previousFindOne = User.findOne;
  const previousCountDocuments = User.countDocuments;
  const previousCreate = User.create;
  User.findOne = async () => null;
  User.countDocuments = async () => 4;
  let createdUser;
  User.create = async (data) => {
    createdUser = { ...data, _id: "64b000000000000000000005" };
    return createdUser;
  };
  t.after(() => {
    User.findOne = previousFindOne;
    User.countDocuments = previousCountDocuments;
    User.create = previousCreate;
  });

  const response = makeResponse();
  await createReviewer({
    body: {
      name: "Reviewer One",
      designation: "Consultant",
      qualification: "MD",
      department: "Medicine",
      institution: "Example Institute",
      email: "REVIEWER@example.org",
      password: "Valid-reviewer-password",
    },
  }, response);

  assert.equal(response.statusCode, 201);
  assert.equal(createdUser.role, "reviewer");
  assert.equal(createdUser.shortCode, "REV005");
  assert.notEqual(createdUser.password, "Valid-reviewer-password");
  assert.equal(response.body.reviewer.role, "reviewer");
  assert.equal(Object.hasOwn(response.body.reviewer, "password"), false);
});

test("public signup normalizes email and ignores privileged role requests", async (t) => {
  const previousFindOne = User.findOne;
  const previousCountDocuments = User.countDocuments;
  const previousSave = User.prototype.save;
  let savedUser;
  User.findOne = async () => null;
  User.countDocuments = async () => 0;
  User.prototype.save = async function saveUser() {
    savedUser = this;
    return this;
  };
  t.after(() => {
    User.findOne = previousFindOne;
    User.countDocuments = previousCountDocuments;
    User.prototype.save = previousSave;
  });

  const response = makeResponse();
  await registerUser({
    body: {
      name: "Researcher One",
      designation: "Investigator",
      qualification: "MD",
      department: "Medicine",
      institution: "Example Institute",
      email: "  RESEARCHER@Example.ORG ",
      password: "Valid-researcher-password",
      role: "admin",
    },
  }, response);

  assert.equal(response.statusCode, 201);
  assert.equal(savedUser.role, "researcher");
  assert.equal(savedUser.email, "researcher@example.org");
  assert.notEqual(savedUser.password, "Valid-researcher-password");
});
