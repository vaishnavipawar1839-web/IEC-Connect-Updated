import bcrypt from "bcryptjs";

const staffRoles = ["admin", "scrutiny"];
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const rolePrefixes = { admin: "ADM", scrutiny: "SCR" };

const createProvisioningError = (code, message) => {
  const error = new Error(message);
  error.code = code;
  return error;
};

const normalizeAccount = (account) => {
  const normalized = {
    ...account,
    email: typeof account.email === "string" ? account.email.trim().toLowerCase() : "",
  };

  if (!emailPattern.test(normalized.email)) {
    throw createProvisioningError("INVALID_EMAIL", "A valid staff email address is required");
  }
  if (typeof normalized.password !== "string" || normalized.password.length < 10) {
    throw createProvisioningError("INVALID_PASSWORD", "Staff passwords must be at least 10 characters");
  }
  for (const field of ["name", "designation", "qualification", "department", "institution"]) {
    if (typeof normalized[field] !== "string" || !normalized[field].trim()) {
      throw createProvisioningError("INVALID_PROFILE", "All required staff profile fields are required");
    }
    normalized[field] = normalized[field].trim();
  }

  return normalized;
};

const getExistingAccounts = async (User, session) => {
  let query = User.find({}, "email role shortCode");
  if (session) query = query.session(session);
  return query.lean();
};

const assertAccountsCanBeProvisioned = (accounts, existingAccounts) => {
  const inputEmails = new Set();
  for (const account of accounts) {
    if (inputEmails.has(account.email)) {
      throw createProvisioningError("DUPLICATE_EMAIL", "The requested staff emails must be different");
    }
    inputEmails.add(account.email);
  }

  const existingEmails = new Set(
    existingAccounts
      .filter((user) => typeof user.email === "string")
      .map((user) => user.email.trim().toLowerCase())
  );
  if (accounts.some((account) => existingEmails.has(account.email))) {
    throw createProvisioningError("DUPLICATE_EMAIL", "A requested email already has an account");
  }

  if (existingAccounts.some((user) => staffRoles.includes(user.role))) {
    throw createProvisioningError(
      "STAFF_ALREADY_PROVISIONED",
      "An initial admin or scrutiny account already exists"
    );
  }
};

const createDocuments = async ({ accounts, existingAccounts, User, mongoose }) => {
  const usedShortCodes = new Set(existingAccounts.map((user) => user.shortCode).filter(Boolean));
  const documents = [];

  for (const account of accounts) {
    let sequence = 1;
    let shortCode;
    do {
      shortCode = `${rolePrefixes[account.role]}${String(sequence).padStart(3, "0")}`;
      sequence += 1;
    } while (usedShortCodes.has(shortCode));
    usedShortCodes.add(shortCode);

    documents.push({
      _id: new mongoose.Types.ObjectId(),
      name: account.name,
      designation: account.designation,
      qualification: account.qualification,
      department: account.department,
      institution: account.institution,
      email: account.email,
      password: await bcrypt.hash(account.password, 10),
      role: account.role,
      shortCode,
    });
  }

  return documents;
};

const rollbackCreatedAccounts = async (User, ids) => {
  await User.deleteMany({ _id: { $in: ids } });
  const remaining = await User.countDocuments({ _id: { $in: ids } });
  if (remaining !== 0) {
    throw createProvisioningError(
      "ROLLBACK_FAILED",
      "Provisioning failed and rollback could not be verified; inspect the reported account IDs"
    );
  }
};

export const provisionInitialStaffAccounts = async ({
  User,
  mongoose,
  accounts,
  transactionsSupported,
}) => {
  if (!Array.isArray(accounts) || accounts.length !== staffRoles.length) {
    throw createProvisioningError("INVALID_ACCOUNTS", "Exactly one admin and one scrutiny account are required");
  }

  const normalizedAccounts = accounts.map(normalizeAccount);
  if (staffRoles.some((role) => normalizedAccounts.filter((account) => account.role === role).length !== 1)) {
    throw createProvisioningError("INVALID_ROLES", "Exactly one admin and one scrutiny account are required");
  }

  const existingAccounts = await getExistingAccounts(User);
  assertAccountsCanBeProvisioned(normalizedAccounts, existingAccounts);
  const documents = await createDocuments({
    accounts: normalizedAccounts,
    existingAccounts,
    User,
    mongoose,
  });
  const ids = documents.map((document) => document._id);

  if (transactionsSupported) {
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        const transactionalExisting = await getExistingAccounts(User, session);
        assertAccountsCanBeProvisioned(normalizedAccounts, transactionalExisting);
        await User.create(documents, { session });
      });
    } catch {
      throw createProvisioningError(
        "PROVISIONING_FAILED",
        "Staff provisioning transaction failed; no accounts were committed"
      );
    } finally {
      await session.endSession();
    }
  } else {
    try {
      await User.create(documents[0]);
      await User.create(documents[1]);
    } catch {
      try {
        await rollbackCreatedAccounts(User, ids);
      } catch {
        const rollbackError = createProvisioningError(
          "ROLLBACK_FAILED",
          "Provisioning failed and rollback could not be verified; inspect the reported account IDs"
        );
        rollbackError.accountIds = ids.map(String);
        throw rollbackError;
      }
      throw createProvisioningError(
        "PROVISIONING_FAILED",
        "Staff provisioning failed; created accounts were rolled back"
      );
    }
  }

  return documents.map(({ _id, email, role, shortCode }) => ({ id: String(_id), email, role, shortCode }));
};
