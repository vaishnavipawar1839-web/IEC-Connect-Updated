import test from "node:test";
import assert from "node:assert/strict";
import {
  canAccessProposal,
  canAccessProposalFiles,
  getResearcherFields,
  isAssignedReviewer,
  isProposalOwner,
  toProposalForUser,
  toPublicProposal,
} from "../utils/proposalAccess.js";

const objectId = (value) => ({ toString: () => value });

test("proposal ownership supports populated and unpopulated researcher IDs", () => {
  assert.equal(isProposalOwner({ researcher: objectId("researcher-1") }, "researcher-1"), true);
  assert.equal(
    isProposalOwner({ researcher: { _id: objectId("researcher-1") } }, "researcher-1"),
    true
  );
  assert.equal(isProposalOwner({ researcher: objectId("researcher-2") }, "researcher-1"), false);
});

test("only assigned reviewers can access non-public proposals", () => {
  const proposal = {
    status: "under_review",
    researcher: objectId("researcher-1"),
    reviewers: [objectId("reviewer-1")],
  };

  assert.equal(canAccessProposal(proposal, { id: "reviewer-1", role: "reviewer" }), true);
  assert.equal(canAccessProposal(proposal, { id: "reviewer-2", role: "reviewer" }), false);
  assert.equal(isAssignedReviewer(proposal, "reviewer-1"), true);
  assert.equal(
    isAssignedReviewer({ reviewers: [{ _id: objectId("reviewer-1") }] }, "reviewer-1"),
    true
  );
});

test("approved proposals remain public only through the public projection", () => {
  const proposal = {
    status: "approved",
    researcher: objectId("researcher-1"),
    reviewers: [objectId("reviewer-1")],
  };
  assert.equal(canAccessProposal(proposal, null), false);
  assert.equal(canAccessProposal(proposal, { id: "researcher-1", role: "researcher" }), true);
  assert.equal(
    canAccessProposal(proposal, { id: "reviewer-2", role: "reviewer" }),
    false
  );
  assert.equal(canAccessProposal(proposal, { id: "reviewer-1", role: "reviewer" }), true);
  assert.equal(canAccessProposal(proposal, { id: "admin-1", role: "admin" }), true);
  assert.equal(canAccessProposal(proposal, { id: "scrutiny-1", role: "scrutiny" }), true);

  proposal.status = "submitted";
  assert.equal(canAccessProposal(proposal, { id: "admin-1", role: "admin" }), true);
  assert.equal(canAccessProposal(proposal, { id: "scrutiny-1", role: "scrutiny" }), true);
  assert.equal(canAccessProposal(proposal, null), false);
});

test("public proposal projection includes safe paper details but excludes private data", () => {
  const projected = toPublicProposal({
    _id: "proposal-1",
    title: "Study",
    createdAt: "2026-01-01",
    status: "approved",
    researcher: { name: "Researcher", email: "private@example.test" },
    paymentStatus: "Verified",
    paymentProofUrl: "/private/payment-proof",
    documents: [{ storageKey: "private-document.pdf" }],
    reviewRecords: [{ comments: "Private review" }],
    sectionA: {
      titleOfTheStudy: "Study",
      nameOfPrincipalInvestigator: "Private researcher",
      departmentDivision: "Private department",
    },
    sectionF: { detailedProtocol: "private protocol" },
  });

  assert.deepEqual(projected, {
    _id: "proposal-1",
    title: "Study",
    createdAt: "2026-01-01",
    status: "approved",
    publicView: true,
    sectionA: { titleOfTheStudy: "Study" },
  });
});

test("proposal owners and Scrutiny cannot view reviewer identities or review content", () => {
  const proposal = {
    status: "under_review",
    researcher: "researcher-1",
    reviewers: ["reviewer-1", "reviewer-2"],
    assignedTo: ["reviewer-1", "reviewer-2"],
    reviewRecords: [
      { reviewer: "reviewer-1", comments: "Private one", recommendation: "approve" },
      { reviewer: "reviewer-2", comments: "Private two", recommendation: "reject" },
    ],
    comments: [
      { reviewer: "reviewer-1", text: "Private one" },
      { reviewer: "reviewer-2", text: "Private two" },
    ],
    statusHistory: [
      { actor: "reviewer-1", to: "under_review" },
      { actor: "reviewer-2", to: "admin_decision_pending" },
      { actor: { _id: "former-reviewer", role: "reviewer", name: "Former Reviewer" }, to: "returned" },
      { actor: "admin-1", to: "approved" },
    ],
  };

  for (const user of [
    { id: "researcher-1", role: "researcher" },
    { id: "scrutiny-1", role: "scrutiny" },
  ]) {
    const result = toProposalForUser(proposal, user);
    assert.deepEqual(result.reviewRecords, []);
    assert.deepEqual(result.comments, []);
    assert.deepEqual(result.reviewers, []);
    assert.deepEqual(result.assignedTo, []);
    assert.deepEqual(result.statusHistory.map((entry) => entry.actor), [null, null, null, "admin-1"]);
  }

  const adminResult = toProposalForUser(proposal, { id: "admin-1", role: "admin" });
  assert.deepEqual(adminResult.reviewRecords, proposal.reviewRecords);
  assert.deepEqual(adminResult.comments, proposal.comments);
});

test("reviewers see only their own review data while review is active", () => {
  const proposal = {
    status: "under_review",
    reviewers: ["reviewer-1", "reviewer-2"],
    assignedTo: ["reviewer-1", "reviewer-2"],
    reviewRecords: [
      { reviewer: "reviewer-1", comments: "Own review", recommendation: "approve" },
      { reviewer: "reviewer-2", comments: "Colleague review", recommendation: "reject" },
    ],
    comments: [
      { reviewer: "reviewer-1", text: "Own comment" },
      { reviewer: "reviewer-2", text: "Colleague comment" },
    ],
    statusHistory: [
      { actor: "reviewer-1", to: "under_review" },
      { actor: "reviewer-2", to: "under_review" },
    ],
  };

  const result = toProposalForUser(proposal, { id: "reviewer-1", role: "reviewer" });
  assert.deepEqual(result.reviewRecords, [proposal.reviewRecords[0]]);
  assert.deepEqual(result.comments, [proposal.comments[0]]);
  assert.deepEqual(result.reviewers, ["reviewer-1"]);
  assert.deepEqual(result.assignedTo, ["reviewer-1"]);
  assert.deepEqual(result.statusHistory.map((entry) => entry.actor), ["reviewer-1", null]);
});

test("reviewers retain only their own record after review is complete", () => {
  const proposal = {
    _id: "proposal-1",
    title: "Study title",
    status: "admin_decision_pending",
    documents: [{ storageKey: "private.pdf" }],
    paymentProofUrl: "private-proof",
    reviewers: ["reviewer-1"],
    reviewRecords: [
      { reviewer: "reviewer-1", comments: "Own review", recommendation: "approve" },
    ],
  };

  assert.deepEqual(
    toProposalForUser(proposal, { id: "reviewer-1", role: "reviewer" }),
    {
      _id: "proposal-1",
      title: "Study title",
      status: "admin_decision_pending",
      reviewerRecordOnly: true,
      reviewRecords: [proposal.reviewRecords[0]],
    }
  );
  assert.equal(toProposalForUser({
    ...proposal,
    reviewRecords: [],
  }, { id: "reviewer-1", role: "reviewer" }), null);
  assert.equal(canAccessProposalFiles(proposal, { id: "reviewer-1", role: "reviewer" }), false);
  assert.equal(canAccessProposalFiles({
    ...proposal,
    status: "under_review",
  }, { id: "reviewer-1", role: "reviewer" }), true);
});

test("researcher updates exclude server-owned fields and payment verification", () => {
  const fields = getResearcherFields({
    title: "Study",
    researcher: "attacker",
    status: "approved",
    reviewers: ["reviewer-1"],
    paymentStatus: "Verified",
    sectionG: {
      receiptUrl: "uploaded-proof",
      paymentStatus: "Verified",
      paymentMethod: "Razorpay",
      transactionId: "forged",
      isVerified: true,
    },
  });

  assert.deepEqual(fields, { title: "Study", sectionG: { receiptUrl: "uploaded-proof" } });
});