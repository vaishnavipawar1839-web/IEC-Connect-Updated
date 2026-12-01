import test from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import { provisionInitialStaffAccounts } from "../utils/staffProvisioning.js";

const makeAccounts = () => [
  {
    role: "admin",
    email: " ADMIN@EXAMPLE.ORG ",
    name: "Initial Admin",
    designation: "Administrator",
    qualification: "Administrator",
    department: "Administration",
    institution: "Example Institute",
    password: "admin-test-password",
  },
  {
    role: "scrutiny",
    email: "SRC@example.org",
    name: "Initial Scrutiny",
    designation: "Committee Member",
    qualification: "Member",
    department: "Research",
    institution: "Example Institute",
    password: "scrutiny-test-password",
  },
];

const makeStore = (initial = []) => {
  const users = [...initial];
  let nextId = 0;
  let createCalls = 0;
  let failCreateAt = 0;
  let failBatchAfterOne = false;
  let failDelete = false;

  const User = {
    find(_filter, _projection) {
      return {
        session() {
          return this;
        },
        lean: async () => users.map(({ email, role, shortCode }) => ({ email, role, shortCode })),
      };
    },
    async create(docs) {
      createCalls += 1;
      if (createCalls === failCreateAt) throw new Error("storage detail not exposed");
      const batch = Array.isArray(docs) ? docs : [docs];
      if (failBatchAfterOne && batch.length > 1) {
        users.push(batch[0]);
        throw new Error("transaction must roll back this partial batch");
      }
      users.push(...batch);
      return batch;
    },
    async deleteMany({ _id: { $in: ids } }) {
      if (failDelete) throw new Error("rollback detail not exposed");
      const requestedIds = new Set(ids.map(String));
      for (let index = users.length - 1; index >= 0; index -= 1) {
        if (requestedIds.has(String(users[index]._id))) users.splice(index, 1);
      }
      return { deletedCount: 0 };
    },
    async countDocuments({ _id: { $in: ids } }) {
      const requestedIds = new Set(ids.map(String));
      return users.filter((user) => requestedIds.has(String(user._id))).length;
    },
    setFailCreateAt(value) {
      failCreateAt = value;
    },
    setFailBatchAfterOne(value) {
      failBatchAfterOne = value;
    },
    setFailDelete(value) {
      failDelete = value;
    },
    users,
  };

  const mongoose = {
    Types: {
      ObjectId: class TestObjectId {
        constructor() {
          this.value = `test-id-${++nextId}`;
        }
        toString() {
          return this.value;
        }
      },
    },
    async startSession() {
      return {
        async withTransaction(callback) {
          const before = users.slice();
          try {
            await callback();
          } catch (error) {
            users.splice(0, users.length, ...before);
            throw error;
          }
        },
        async endSession() {},
      };
    },
  };

  return {
    User,
    mongoose,
    users,
    setFailCreateAt: User.setFailCreateAt,
    setFailBatchAfterOne: User.setFailBatchAfterOne,
    setFailDelete: User.setFailDelete,
  };
};

test("provisioning normalizes account emails and stores bcrypt hashes transactionally", async () => {
  const store = makeStore();
  const created = await provisionInitialStaffAccounts({
    ...store,
    accounts: makeAccounts(),
    transactionsSupported: true,
  });

  assert.deepEqual(created.map(({ role, email }) => ({ role, email })), [
    { role: "admin", email: "admin@example.org" },
    { role: "scrutiny", email: "src@example.org" },
  ]);
  assert.equal(store.users.length, 2);
  assert.equal(store.users[0].role, "admin");
  assert.equal(store.users[1].role, "scrutiny");
  assert.equal(await bcrypt.compare("admin-test-password", store.users[0].password), true);
  assert.equal(await bcrypt.compare("scrutiny-test-password", store.users[1].password), true);
  assert.equal(store.users.some((user) => user.password === "admin-test-password"), false);
});

test("provisioning refuses duplicate email addresses before creating accounts", async () => {
  const store = makeStore();
  const accounts = makeAccounts();
  accounts[1].email = "admin@example.org";

  await assert.rejects(
    provisionInitialStaffAccounts({
      ...store,
      accounts,
      transactionsSupported: false,
    }),
    { code: "DUPLICATE_EMAIL" }
  );
  assert.equal(store.users.length, 0);
});

test("provisioning refuses existing staff or email accounts without writes", async () => {
  const existingUser = {
    email: "admin@example.org",
    role: "researcher",
    shortCode: "RES001",
    _id: "existing-id",
  };
  const store = makeStore([existingUser]);

  await assert.rejects(
    provisionInitialStaffAccounts({
      ...store,
      accounts: makeAccounts(),
      transactionsSupported: false,
    }),
    { code: "DUPLICATE_EMAIL" }
  );
  assert.equal(store.users.length, 1);

  const staffStore = makeStore([{ email: "other@example.org", role: "admin", shortCode: "ADM001" }]);
  await assert.rejects(
    provisionInitialStaffAccounts({
      ...staffStore,
      accounts: makeAccounts(),
      transactionsSupported: false,
    }),
    { code: "STAFF_ALREADY_PROVISIONED" }
  );
  assert.equal(staffStore.users.length, 1);
});

test("standalone MongoDB fallback rolls back both generated IDs after a failed create", async () => {
  const store = makeStore();
  store.setFailCreateAt(2);

  await assert.rejects(
    provisionInitialStaffAccounts({
      ...store,
      accounts: makeAccounts(),
      transactionsSupported: false,
    }),
    { code: "PROVISIONING_FAILED" }
  );
  assert.equal(store.users.length, 0);
});

test("transactional provisioning leaves no partial accounts after a failed batch", async () => {
  const store = makeStore();
  store.setFailBatchAfterOne(true);

  await assert.rejects(
    provisionInitialStaffAccounts({
      ...store,
      accounts: makeAccounts(),
      transactionsSupported: true,
    }),
    { code: "PROVISIONING_FAILED" }
  );
  assert.equal(store.users.length, 0);
});

test("failed rollback is surfaced with only the generated account IDs", async () => {
  const store = makeStore();
  store.setFailCreateAt(2);
  store.setFailDelete(true);

  await assert.rejects(
    provisionInitialStaffAccounts({
      ...store,
      accounts: makeAccounts(),
      transactionsSupported: false,
    }),
    (error) => {
      assert.equal(error.code, "ROLLBACK_FAILED");
      assert.equal(error.accountIds.length, 2);
      assert.doesNotMatch(error.message, /password|admin@example|scrutiny@example/i);
      return true;
    }
  );
  assert.equal(store.users.length, 1);
});
