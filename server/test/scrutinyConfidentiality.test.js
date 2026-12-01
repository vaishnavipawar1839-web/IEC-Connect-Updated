import test from "node:test";
import assert from "node:assert/strict";
import Proposal from "../models/Proposal.js";
import Notification from "../models/Notification.js";
import User from "../models/User.js";
import { scrutinyAction } from "../controllers/scrutinyController.js";

test("scrutiny action response excludes reviewer identities, comments, and recommendations", async (t) => {
  const originalFindById = Proposal.findById;
  const originalInsertMany = Notification.insertMany;
  const originalUserFind = User.find;
  const proposal = {
    _id: "proposal-1",
    status: "admin_verified",
    researcher: "researcher-1",
    reviewers: ["reviewer-1"],
    assignedTo: ["reviewer-1"],
    reviewRecords: [
      { reviewer: "reviewer-1", comments: "Confidential review", recommendation: "reject" },
    ],
    comments: [{ reviewer: "reviewer-1", text: "Confidential comment" }],
    statusHistory: [{ actor: "reviewer-1", to: "under_review" }],
    save: async () => {},
  };
  Proposal.findById = async () => proposal;
  Notification.insertMany = async () => [];
  User.find = () => ({ select: async () => [] });
  t.after(() => {
    Proposal.findById = originalFindById;
    Notification.insertMany = originalInsertMany;
    User.find = originalUserFind;
  });

  const response = {
    statusCode: 200,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
  await scrutinyAction({
    params: { id: proposal._id },
    body: { decision: "reject", comments: "Please revise the proposal" },
    user: { id: "scrutiny-1", role: "scrutiny" },
  }, response);

  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.body.proposal.reviewRecords, []);
  assert.deepEqual(response.body.proposal.comments, []);
  assert.deepEqual(response.body.proposal.reviewers, []);
  assert.deepEqual(response.body.proposal.assignedTo, []);
  assert.equal(response.body.proposal.statusHistory[0].actor, null);
});
