import test from "node:test";
import assert from "node:assert/strict";
import Notification from "../models/Notification.js";
import User from "../models/User.js";
import { notifyProposalUsers } from "../utils/proposalNotifications.js";

test("proposal notifications complete successfully without exposing delivery errors", async (t) => {
  const originalInsertMany = Notification.insertMany;
  const originalFind = User.find;
  const originalConsoleError = console.error;
  const logs = [];

  Notification.insertMany = async () => [];
  User.find = () => ({ select: async () => [] });
  console.error = (...values) => logs.push(values.join(" "));
  t.after(() => {
    Notification.insertMany = originalInsertMany;
    User.find = originalFind;
    console.error = originalConsoleError;
  });

  await notifyProposalUsers({
    recipients: ["user-1"],
    proposalId: "proposal-1",
    type: "proposal_submitted",
    title: "Proposal submitted",
    message: "A proposal was submitted.",
  });

  assert.deepEqual(logs, []);
});

test("proposal notification failures log safe diagnostics, not raw error messages", async (t) => {
  const originalInsertMany = Notification.insertMany;
  const originalFind = User.find;
  const originalConsoleError = console.error;
  const logs = [];

  Notification.insertMany = async () => {
    throw new Error("mongodb://user:secret@example.test/private");
  };
  User.find = () => ({
    select: async () => {
      throw new Error("Sensitive database diagnostic");
    },
  });
  console.error = (...values) => logs.push(values.join(" "));
  t.after(() => {
    Notification.insertMany = originalInsertMany;
    User.find = originalFind;
    console.error = originalConsoleError;
  });

  await notifyProposalUsers({
    recipients: ["user-1"],
    proposalId: "proposal-1",
    type: "proposal_submitted",
    title: "Proposal submitted",
    message: "A proposal was submitted.",
  });

  assert.equal(logs.length, 2);
  assert.match(logs.join(" "), /In-app proposal notification delivery failed: Error unknown/);
  assert.match(logs.join(" "), /Could not load proposal notification recipients: Error unknown/);
  assert.doesNotMatch(logs.join(" "), /secret|Sensitive database diagnostic|mongodb:\/\//i);
});
