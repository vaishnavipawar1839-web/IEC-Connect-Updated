import test from "node:test";
import assert from "node:assert/strict";
import Proposal from "../models/Proposal.js";
import { saveDraft, updateProposal } from "../controllers/proposalController.js";

const editableStatuses = ["draft", "returned", "revision_required"];
const lockedStatuses = [
  "submitted",
  "fees_pending",
  "payment_completed",
  "admin_verified",
  "scrutiny_verified",
  "under_review",
  "approved",
  "rejected",
  "withdrawn",
];

const makeResponse = () => ({
  statusCode: 200,
  body: null,
  status(code) {
    this.statusCode = code;
    return this;
  },
  json(body) {
    this.body = body;
    return this;
  },
});

const editPaths = [
  {
    name: "saveDraft",
    handler: saveDraft,
    request: () => ({
      body: { _id: "proposal-1", title: "Updated study" },
      user: { id: "researcher-1" },
    }),
  },
  {
    name: "updateProposal",
    handler: updateProposal,
    request: () => ({
      params: { id: "proposal-1" },
      body: { title: "Updated study" },
      user: { id: "researcher-1" },
    }),
  },
];

for (const editPath of editPaths) {
  test(`${editPath.name} only updates allowed states with owner and status in the query`, async (t) => {
    const originalFindOneAndUpdate = Proposal.findOneAndUpdate;
    const originalFindOne = Proposal.findOne;
    let currentProposal;

    Proposal.findOneAndUpdate = async (filter) => {
      assert.deepEqual(filter, {
        _id: "proposal-1",
        researcher: "researcher-1",
        status: { $in: editableStatuses },
      });
      return editableStatuses.includes(currentProposal.status) ? currentProposal : null;
    };
    Proposal.findOne = async (filter) => {
      assert.deepEqual(filter, { _id: "proposal-1", researcher: "researcher-1" });
      return currentProposal.researcher === filter.researcher ? currentProposal : null;
    };
    t.after(() => {
      Proposal.findOneAndUpdate = originalFindOneAndUpdate;
      Proposal.findOne = originalFindOne;
    });

    for (const status of [...editableStatuses, ...lockedStatuses]) {
      currentProposal = { _id: "proposal-1", researcher: "researcher-1", status };
      const response = makeResponse();
      await editPath.handler(editPath.request(), response);

      if (editableStatuses.includes(status)) {
        assert.equal(response.statusCode, 200, `${status} should be editable`);
      } else {
        assert.equal(response.statusCode, 409, `${status} should be locked`);
      }
    }
  });

  test(`${editPath.name} does not update another researcher's proposal`, async (t) => {
    const originalFindOneAndUpdate = Proposal.findOneAndUpdate;
    const originalFindOne = Proposal.findOne;
    Proposal.findOneAndUpdate = async (filter) => {
      assert.deepEqual(filter, {
        _id: "proposal-1",
        researcher: "researcher-1",
        status: { $in: editableStatuses },
      });
      return null;
    };
    Proposal.findOne = async (filter) => {
      assert.deepEqual(filter, { _id: "proposal-1", researcher: "researcher-1" });
      return null;
    };
    t.after(() => {
      Proposal.findOneAndUpdate = originalFindOneAndUpdate;
      Proposal.findOne = originalFindOne;
    });

    const response = makeResponse();
    await editPath.handler(editPath.request(), response);

    assert.equal(response.statusCode, 404);
  });
}
