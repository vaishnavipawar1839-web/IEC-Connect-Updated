import dotenv from "dotenv";
import mongoose from "mongoose";
import { fileURLToPath } from "node:url";
import User from "../models/User.js";
import { provisionInitialStaffAccounts } from "../utils/staffProvisioning.js";
import { readHidden, readLine } from "../utils/terminalInput.js";

dotenv.config({ path: fileURLToPath(new URL("../.env", import.meta.url)) });

const readPassword = async (role) => {
  const environmentKey = `INITIAL_${role.toUpperCase()}_PASSWORD`;
  const injectedPassword = process.env[environmentKey];
  if (typeof injectedPassword === "string" && injectedPassword.length > 0) {
    delete process.env[environmentKey];
    return injectedPassword;
  }

  const password = await readHidden(`${role} password (input hidden): `);
  const confirmation = await readHidden(`Confirm ${role} password (input hidden): `);
  if (password !== confirmation) throw new Error("Password confirmation did not match");
  return password;
};

const readAccount = async (role) => {
  const displayRole = role === "admin" ? "Admin" : "Scrutiny";
  const email = await readLine(`${displayRole} email: `);
  const name = await readLine(`${displayRole} name: `);
  const designation = await readLine(`${displayRole} designation: `);
  const qualification = await readLine(`${displayRole} qualification: `);
  const department = await readLine(`${displayRole} department: `);
  const institution = await readLine(`${displayRole} institution: `);
  const password = await readPassword(role);
  return { role, email, name, designation, qualification, department, institution, password };
};

const supportsTransactions = async () => {
  const hello = await mongoose.connection.db.admin().command({ hello: 1 });
  return Boolean(hello.setName || hello.msg === "isdbgrid");
};

const run = async () => {
  if (!process.env.MONGO_URI) throw new Error("MONGO_URI is not configured");
  await mongoose.connect(process.env.MONGO_URI);

  const accounts = [await readAccount("admin"), await readAccount("scrutiny")];
  const databaseName = mongoose.connection.name;
  const transactionsAvailable = await supportsTransactions();

  console.log(`Target database: ${databaseName}`);
  console.log("Planned operation: create one admin and one scrutiny account.");
  console.log(`Admin email: ${accounts[0].email.trim().toLowerCase()}`);
  console.log(`Scrutiny email: ${accounts[1].email.trim().toLowerCase()}`);
  console.log(
    transactionsAvailable
      ? "Creation will use a MongoDB transaction."
      : "Transactions are unavailable; creation will use verified rollback on failure."
  );
  const confirmation = await readLine('Type "CREATE INITIAL STAFF ACCOUNTS" to continue: ');
  if (confirmation !== "CREATE INITIAL STAFF ACCOUNTS") {
    throw new Error("Provisioning was not confirmed");
  }

  const created = await provisionInitialStaffAccounts({
    User,
    mongoose,
    accounts,
    transactionsSupported: transactionsAvailable,
  });
  for (const account of created) {
    console.log(`Created ${account.role} account ${account.email} (${account.id})`);
  }
};

run()
  .catch((error) => {
    const safeMessages = new Set([
      "MONGO_URI is not configured",
      "Interactive profile input requires a terminal",
      "Hidden password input requires a terminal or secret-manager environment injection",
      "Input cancelled",
      "Unable to restore terminal input state",
      "Password confirmation did not match",
      "Password must be at least 10 characters",
      "Provisioning was not confirmed",
      "A valid staff email address is required",
      "All required staff profile fields are required",
      "The requested staff emails must be different",
      "A requested email already has an account",
      "An initial admin or scrutiny account already exists",
      "Staff provisioning transaction failed; no accounts were committed",
      "Staff provisioning failed; created accounts were rolled back",
      "Provisioning failed and rollback could not be verified; inspect the reported account IDs",
    ]);
    console.error(
      safeMessages.has(error.message)
        ? error.message
        : "Staff provisioning failed; diagnostic details were withheld."
    );
    if (Array.isArray(error.accountIds)) {
      console.error(`Generated account IDs requiring inspection: ${error.accountIds.join(", ")}`);
    }
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect().catch(() => {});
  });
