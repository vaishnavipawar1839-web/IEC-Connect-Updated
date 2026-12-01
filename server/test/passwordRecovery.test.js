import test from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import crypto from "node:crypto";
import User from "../models/User.js";
import {
  forgotPassword,
  resetPassword,
  validateResetToken,
} from "../controllers/userController.js";
import { createEmailService, emailService } from "../utils/emailService.js";

const makeResponse = () => ({
  statusCode: 200,
  body: null,
  headers: {},
  status(code) {
    this.statusCode = code;
    return this;
  },
  json(body) {
    this.body = body;
    return this;
  },
  set(name, value) {
    this.headers[name] = value;
    return this;
  },
});

const makeQuery = (value) => {
  let result = value;
  const query = {
    select() {
      return this;
    },
    limit(count) {
      if (Array.isArray(value)) result = value.slice(0, count);
      return this;
    },
    then(resolve, reject) {
      return Promise.resolve(result).then(resolve, reject);
    },
  };
  return query;
};

const makeUser = (role, email) => ({
  role,
  email,
  password: "existing-hash",
  resetPasswordToken: undefined,
  resetPasswordExpires: undefined,
  save: async function saveUser() {},
});

const useRecoveryStore = (t, accounts) => {
  const originalFindOne = User.findOne;
  const originalFind = User.find;
  User.findOne = (filter) =>
    makeQuery(
      accounts.find(
        (account) =>
          account.email === filter.email &&
          account.role === filter.role &&
          (!filter.resetPasswordToken || account.resetPasswordToken === filter.resetPasswordToken)
      ) || null
    );
  User.find = (filter) =>
    makeQuery(
      accounts.filter(
        (account) =>
          account.role === filter.role &&
          (filter.email === undefined || account.email === filter.email)
      )
    );
  t.after(() => {
    User.findOne = originalFindOne;
    User.find = originalFind;
  });
};

test("Gmail password reset transport uses injected credentials without logging them", async () => {
  const sent = [];
  let transportConfig;
  const service = createEmailService({
    env: { EMAIL_USER: "sender@example.org", EMAIL_PASS: "private-test-app-password" },
    createTransport: (config) => {
      transportConfig = config;
      return { sendMail: async (message) => sent.push(message) };
    },
  });

  await service.sendPasswordResetEmail({
    to: "researcher@example.org",
    resetUrl: "https://example.org/reset-password/test-token",
  });

  assert.equal(transportConfig.service, "gmail");
  assert.equal(transportConfig.port, 587);
  assert.equal(transportConfig.secure, false);
  assert.equal(transportConfig.auth.user, "sender@example.org");
  assert.equal(transportConfig.auth.pass, "private-test-app-password");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, "researcher@example.org");
  assert.match(sent[0].text, /test-token/);
});

test("Gmail transport reports missing configuration instead of fake success", async () => {
  const service = createEmailService({ env: {}, createTransport: () => assert.fail("transport must not be created") });

  await assert.rejects(
    service.sendPasswordResetEmail({ to: "user@example.org", resetUrl: "https://example.org/reset" }),
    { code: "EMAIL_NOT_CONFIGURED" }
  );
});

test("role-scoped recovery sends Admin, Scrutiny, and Researcher links only to matching accounts", async (t) => {
  const accounts = [
    makeUser("admin", "admin@example.org"),
    makeUser("scrutiny", "scrutiny@example.org"),
    makeUser("researcher", "researcher@example.org"),
  ];
  useRecoveryStore(t, accounts);

  const originalSend = emailService.sendPasswordResetEmail;
  const originalAppUrl = process.env.APP_URL;
  const sent = [];
  emailService.sendPasswordResetEmail = async (message) => sent.push(message);
  process.env.APP_URL = "https://iec.example.org/";
  t.after(() => {
    emailService.sendPasswordResetEmail = originalSend;
    if (originalAppUrl === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = originalAppUrl;
  });

  const attempts = [
    { role: "admin", email: "scrutiny@example.org", expected: "admin@example.org" },
    { role: "scrutiny", email: "researcher@example.org", expected: "scrutiny@example.org" },
    { role: "researcher", email: " RESEARCHER@Example.org ", expected: "researcher@example.org" },
  ];

  for (const { role, email } of attempts) {
    const response = makeResponse();
    await forgotPassword({ body: { role, action: "send", email } }, response);
    assert.equal(response.statusCode, 202);
    assert.match(response.body.message, /If an account matches/);
  }

  assert.deepEqual(sent.map(({ to }) => to), attempts.map(({ expected }) => expected));
  assert.ok(sent.every(({ resetUrl }) => resetUrl.startsWith("https://iec.example.org/reset-password/")));
});

test("staff recovery previews only the registered role email and ignores supplied email", async (t) => {
  const accounts = [
    makeUser("admin", "admin@example.org"),
    makeUser("scrutiny", "scrutiny@example.org"),
  ];
  useRecoveryStore(t, accounts);

  for (const [role, email] of [["admin", "attacker@example.org"], ["scrutiny", "admin@example.org"]]) {
    const response = makeResponse();
    await forgotPassword({ body: { role, action: "preview", email } }, response);

    assert.equal(response.statusCode, 200);
    assert.equal(response.body.maskedEmail, `${role[0]}*******************@example.org`);
  }
});

test("Researcher preview is role-scoped and does not reveal account existence", async (t) => {
  const accounts = [
    makeUser("admin", "admin@example.org"),
    makeUser("scrutiny", "scrutiny@example.org"),
    makeUser("researcher", "researcher@example.org"),
  ];
  useRecoveryStore(t, accounts);

  const registered = makeResponse();
  await forgotPassword(
    { body: { role: "researcher", action: "preview", email: "researcher@example.org" } },
    registered
  );
  accounts.splice(2, 1);
  const unregistered = makeResponse();
  await forgotPassword(
    { body: { role: "researcher", action: "preview", email: "researcher@example.org" } },
    unregistered
  );
  const adminEmailAsResearcher = makeResponse();
  await forgotPassword(
    { body: { role: "researcher", action: "preview", email: "admin@example.org" } },
    adminEmailAsResearcher
  );

  assert.equal(registered.body.maskedEmail, "r*******************@example.org");
  assert.deepEqual(unregistered.body, registered.body);
  assert.equal(adminEmailAsResearcher.body.maskedEmail, "a*******************@example.org");
});

test("Researcher email lookup trims and lowercases before querying the role and email fields", async (t) => {
  const account = makeUser("researcher", "researcher@example.org");
  const originalFind = User.find;
  let queryFilter;
  User.find = (filter) => {
    queryFilter = filter;
    return makeQuery([account]);
  };
  t.after(() => {
    User.find = originalFind;
  });

  const response = makeResponse();
  await forgotPassword(
    {
      body: {
        role: "researcher",
        action: "preview",
        email: "  RESEARCHER@Example.org  ",
      },
    },
    response
  );

  assert.deepEqual(queryFilter, { role: "researcher", email: "researcher@example.org" });
  assert.equal(response.body.maskedEmail, "r*******************@example.org");
});

test("Researcher requests for Admin, Scrutiny, arbitrary, and unsupported roles send no email", async (t) => {
  const accounts = [
    makeUser("admin", "admin@example.org"),
    makeUser("scrutiny", "scrutiny@example.org"),
    makeUser("researcher", "researcher@example.org"),
  ];
  useRecoveryStore(t, accounts);
  const originalSend = emailService.sendPasswordResetEmail;
  let sendCount = 0;
  emailService.sendPasswordResetEmail = async () => {
    sendCount += 1;
  };
  t.after(() => {
    emailService.sendPasswordResetEmail = originalSend;
  });

  for (const [role, email] of [
    ["researcher", "admin@example.org"],
    ["researcher", "scrutiny@example.org"],
    ["researcher", "unknown@example.org"],
    ["reviewer", "researcher@example.org"],
  ]) {
    const response = makeResponse();
    await forgotPassword({ body: { role, action: "send", email } }, response);
    assert.equal(response.statusCode, 202);
  }

  assert.equal(sendCount, 0);
});

test("Researcher reset email goes only to the uniquely matched account", async (t) => {
  const user = makeUser("researcher", "researcher@example.org");
  useRecoveryStore(t, [
    makeUser("admin", "admin@example.org"),
    makeUser("scrutiny", "scrutiny@example.org"),
    user,
  ]);
  const originalSend = emailService.sendPasswordResetEmail;
  let message;
  emailService.sendPasswordResetEmail = async (sentMessage) => {
    message = sentMessage;
  };
  t.after(() => {
    emailService.sendPasswordResetEmail = originalSend;
  });

  const response = makeResponse();
  await forgotPassword(
    {
      body: {
        role: "researcher",
        action: "send",
        email: " RESEARCHER@Example.org ",
      },
    },
    response
  );

  const token = message.resetUrl.split("/").pop();
  assert.equal(response.statusCode, 202);
  assert.equal(message.to, user.email);
  assert.equal(user.resetPasswordToken, crypto.createHash("sha256").update(token).digest("hex"));
  assert.notEqual(user.resetPasswordToken, token);
});

test("Admin and Scrutiny cannot redirect recovery to another role's email", async (t) => {
  const accounts = [
    makeUser("admin", "admin@example.org"),
    makeUser("scrutiny", "scrutiny@example.org"),
    makeUser("researcher", "researcher@example.org"),
  ];
  useRecoveryStore(t, accounts);
  const originalSend = emailService.sendPasswordResetEmail;
  const recipients = [];
  emailService.sendPasswordResetEmail = async ({ to }) => recipients.push(to);
  t.after(() => {
    emailService.sendPasswordResetEmail = originalSend;
  });

  for (const [role, email] of [
    ["admin", "researcher@example.org"],
    ["admin", "scrutiny@example.org"],
    ["scrutiny", "admin@example.org"],
    ["scrutiny", "researcher@example.org"],
  ]) {
    await forgotPassword({ body: { role, action: "send", email } }, makeResponse());
  }

  assert.deepEqual(recipients, [
    "admin@example.org",
    "admin@example.org",
    "scrutiny@example.org",
    "scrutiny@example.org",
  ]);
});

test("ambiguous staff roles are not allowed to send reset links", async (t) => {
  const accounts = [
    makeUser("admin", "one-admin@example.org"),
    makeUser("admin", "two-admin@example.org"),
  ];
  useRecoveryStore(t, accounts);
  const originalSend = emailService.sendPasswordResetEmail;
  let sendCount = 0;
  emailService.sendPasswordResetEmail = async () => {
    sendCount += 1;
  };
  t.after(() => {
    emailService.sendPasswordResetEmail = originalSend;
  });

  const preview = makeResponse();
  await forgotPassword({ body: { role: "admin", action: "preview" } }, preview);
  const request = makeResponse();
  await forgotPassword({ body: { role: "admin", action: "send" } }, request);

  assert.equal(preview.body.maskedEmail, null);
  assert.equal(request.statusCode, 202);
  assert.equal(sendCount, 0);
});

test("duplicate Researcher emails are not resolved to an arbitrary account", async (t) => {
  const accounts = [
    makeUser("researcher", "duplicate@example.org"),
    makeUser("researcher", "duplicate@example.org"),
  ];
  useRecoveryStore(t, accounts);
  const originalSend = emailService.sendPasswordResetEmail;
  let sendCount = 0;
  emailService.sendPasswordResetEmail = async () => {
    sendCount += 1;
  };
  t.after(() => {
    emailService.sendPasswordResetEmail = originalSend;
  });

  const response = makeResponse();
  await forgotPassword(
    { body: { role: "researcher", action: "send", email: "duplicate@example.org" } },
    response
  );

  assert.equal(response.statusCode, 202);
  assert.equal(sendCount, 0);
});

test("reset tokens are random, stored hashed, and expire in 15 minutes", async (t) => {
  const user = makeUser("admin", "admin@example.org");
  useRecoveryStore(t, [user]);
  const originalSend = emailService.sendPasswordResetEmail;
  let sentMessage;
  emailService.sendPasswordResetEmail = async (message) => {
    sentMessage = message;
  };
  t.after(() => {
    emailService.sendPasswordResetEmail = originalSend;
  });

  const startedAt = Date.now();
  const response = makeResponse();
  await forgotPassword({ body: { role: "admin", action: "send" } }, response);
  const completedAt = Date.now();

  const token = sentMessage.resetUrl.split("/").pop();
  assert.match(token, /^[a-f0-9]{64}$/);
  assert.equal(sentMessage.to, user.email);
  assert.equal(user.resetPasswordToken, crypto.createHash("sha256").update(token).digest("hex"));
  assert.notEqual(user.resetPasswordToken, token);
  assert.ok(user.resetPasswordExpires.getTime() >= startedAt + 15 * 60 * 1000);
  assert.ok(user.resetPasswordExpires.getTime() <= completedAt + 15 * 60 * 1000);
  assert.equal(response.statusCode, 202);
});

test("email delivery failure clears the token and keeps the response generic", async (t) => {
  const user = makeUser("researcher", "researcher@example.org");
  useRecoveryStore(t, [user]);
  const originalSend = emailService.sendPasswordResetEmail;
  emailService.sendPasswordResetEmail = async () => {
    const error = new Error("transport details must not reach the response");
    error.code = "SMTP_TEST_FAILURE";
    throw error;
  };
  t.after(() => {
    emailService.sendPasswordResetEmail = originalSend;
  });

  const response = makeResponse();
  await forgotPassword({ body: { role: "researcher", action: "send", email: user.email } }, response);

  assert.equal(response.statusCode, 202);
  assert.match(response.body.message, /If an account matches/);
  assert.equal(user.resetPasswordToken, undefined);
  assert.equal(user.resetPasswordExpires, undefined);
  assert.doesNotMatch(JSON.stringify(response.body), /transport details/);
});

test("reset-link validation returns the role only for a valid unexpired token", async (t) => {
  const originalFindOne = User.findOne;
  const token = crypto.randomBytes(32).toString("hex");
  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
  const account = {
    role: "scrutiny",
    resetPasswordToken: tokenHash,
    resetPasswordExpires: new Date(Date.now() + 60_000),
  };
  User.findOne = (filter) => {
    assert.equal(filter.resetPasswordToken, tokenHash);
    assert.ok(filter.resetPasswordExpires.$gt);
    assert.deepEqual(filter.role.$in.sort(), ["admin", "researcher", "scrutiny"]);
    return makeQuery(
      account.resetPasswordToken === filter.resetPasswordToken &&
        filter.role.$in.includes(account.role) &&
        account.resetPasswordExpires > filter.resetPasswordExpires.$gt
        ? account
        : null
    );
  };
  t.after(() => {
    User.findOne = originalFindOne;
  });

  const valid = makeResponse();
  await validateResetToken({ params: { token } }, valid);
  assert.equal(valid.body.role, "scrutiny");
  assert.equal(valid.headers["Cache-Control"], "no-store");

  account.resetPasswordExpires = new Date(Date.now() - 60_000);
  const expired = makeResponse();
  await validateResetToken({ params: { token } }, expired);
  assert.equal(expired.statusCode, 400);

  account.role = "reviewer";
  account.resetPasswordExpires = new Date(Date.now() + 60_000);
  const unsupportedRole = makeResponse();
  await validateResetToken({ params: { token } }, unsupportedRole);
  assert.equal(unsupportedRole.statusCode, 400);
});

test("reset password validates supported-role tokens, hashes passwords, and consumes each token once", async (t) => {
  const originalFindOneAndUpdate = User.findOneAndUpdate;
  let currentUser;
  User.findOneAndUpdate = async (filter, update, options) => {
    assert.match(filter.resetPasswordToken, /^[a-f0-9]{64}$/);
    assert.ok(filter.resetPasswordExpires.$gt);
    assert.deepEqual(filter.role.$in.sort(), ["admin", "researcher", "scrutiny"]);
    assert.deepEqual(update.$unset, { resetPasswordToken: "", resetPasswordExpires: "" });
    assert.deepEqual(update.$inc, { sessionVersion: 1 });
    assert.match(update.$set.password, /^\$2[aby]\$\d{2}\$/);
    assert.equal(options.new, false);
    assert.equal(options.runValidators, true);

    if (
      filter.resetPasswordToken !== currentUser.resetPasswordToken ||
      !filter.role.$in.includes(currentUser.role) ||
      currentUser.resetPasswordExpires <= filter.resetPasswordExpires.$gt
    ) {
      return null;
    }

    currentUser.password = update.$set.password;
    currentUser.sessionVersion = (currentUser.sessionVersion || 0) + update.$inc.sessionVersion;
    delete currentUser.resetPasswordToken;
    delete currentUser.resetPasswordExpires;
    return currentUser;
  };
  t.after(() => {
    User.findOneAndUpdate = originalFindOneAndUpdate;
  });

  const tooShort = makeResponse();
  await resetPassword(
    { params: { token: crypto.randomBytes(32).toString("hex") }, body: { password: "short" } },
    tooShort
  );
  assert.equal(tooShort.statusCode, 400);

  for (const role of ["admin", "scrutiny", "researcher"]) {
    const token = crypto.randomBytes(32).toString("hex");
    const newPassword = `new-${role}-password-long`;
    currentUser = {
      role,
      password: "old-hash",
      resetPasswordToken: crypto.createHash("sha256").update(token).digest("hex"),
      resetPasswordExpires: new Date(Date.now() + 60_000),
    };

    const response = makeResponse();
    await resetPassword({ params: { token }, body: { password: newPassword } }, response);

    assert.equal(response.statusCode, 200);
    assert.equal(await bcrypt.compare(newPassword, currentUser.password), true);
    assert.equal(currentUser.resetPasswordToken, undefined);
    assert.equal(currentUser.resetPasswordExpires, undefined);
    assert.equal(currentUser.sessionVersion, 1);
    assert.equal(response.body.role, role);

    const reusedToken = makeResponse();
    await resetPassword({ params: { token }, body: { password: `again-${newPassword}` } }, reusedToken);
    assert.equal(reusedToken.statusCode, 400);
  }

  const reviewerToken = crypto.randomBytes(32).toString("hex");
  currentUser = {
    role: "reviewer",
    resetPasswordToken: crypto.createHash("sha256").update(reviewerToken).digest("hex"),
    resetPasswordExpires: new Date(Date.now() + 60_000),
  };
  const unsupportedRole = makeResponse();
  await resetPassword(
    { params: { token: reviewerToken }, body: { password: "new-reviewer-password" } },
    unsupportedRole
  );
  assert.equal(unsupportedRole.statusCode, 400);
});

test("expired reset tokens cannot be consumed", async (t) => {
  const originalFindOneAndUpdate = User.findOneAndUpdate;
  const token = crypto.randomBytes(32).toString("hex");
  const expiredUser = {
    resetPasswordToken: crypto.createHash("sha256").update(token).digest("hex"),
    resetPasswordExpires: new Date(Date.now() - 60_000),
  };
  User.findOneAndUpdate = async (filter) => {
    assert.ok(filter.resetPasswordExpires.$gt);
    assert.deepEqual(filter.role.$in.sort(), ["admin", "researcher", "scrutiny"]);
    return expiredUser.resetPasswordToken === filter.resetPasswordToken &&
      expiredUser.resetPasswordExpires > filter.resetPasswordExpires.$gt
      ? expiredUser
      : null;
  };
  t.after(() => {
    User.findOneAndUpdate = originalFindOneAndUpdate;
  });

  const response = makeResponse();
  await resetPassword(
    { params: { token }, body: { password: "new-valid-password" } },
    response
  );
  assert.equal(response.statusCode, 400);
});

test("concurrent reset attempts with the same token allow only one password update", async (t) => {
  const originalFindOneAndUpdate = User.findOneAndUpdate;
  const token = crypto.randomBytes(32).toString("hex");
  const user = {
    role: "researcher",
    resetPasswordToken: crypto.createHash("sha256").update(token).digest("hex"),
    resetPasswordExpires: new Date(Date.now() + 60_000),
  };
  User.findOneAndUpdate = async (filter, update) => {
    assert.deepEqual(filter.role.$in.sort(), ["admin", "researcher", "scrutiny"]);
    if (
      user.resetPasswordToken !== filter.resetPasswordToken ||
      !filter.role.$in.includes(user.role) ||
      user.resetPasswordExpires <= filter.resetPasswordExpires.$gt
    ) {
      return null;
    }

    const previousDocument = { role: user.role };
    user.password = update.$set.password;
    delete user.resetPasswordToken;
    delete user.resetPasswordExpires;
    return previousDocument;
  };
  t.after(() => {
    User.findOneAndUpdate = originalFindOneAndUpdate;
  });

  const responses = [makeResponse(), makeResponse()];
  await Promise.all(
    responses.map((response, index) =>
      resetPassword(
        {
          params: { token },
          body: { password: `parallel-reset-password-${index}` },
        },
        response
      )
    )
  );

  assert.deepEqual(responses.map(({ statusCode }) => statusCode).sort(), [200, 400]);
  assert.match(user.password, /^\$2[aby]\$\d{2}\$/);
  assert.equal(user.resetPasswordToken, undefined);
});

test("reset password does not expose database errors", async (t) => {
  const originalFindOneAndUpdate = User.findOneAndUpdate;
  User.findOneAndUpdate = async () => {
    throw new Error("private password/hash detail");
  };
  t.after(() => {
    User.findOneAndUpdate = originalFindOneAndUpdate;
  });

  const response = makeResponse();
  await resetPassword(
    { params: { token: crypto.randomBytes(32).toString("hex") }, body: { password: "new-valid-password" } },
    response
  );

  assert.equal(response.statusCode, 500);
  assert.doesNotMatch(JSON.stringify(response.body), /private password\/hash detail/);
});
