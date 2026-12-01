import test from "node:test";
import assert from "node:assert/strict";
import Proposal from "../models/Proposal.js";
import {
  getProposalById,
  getProposalForReview,
} from "../controllers/proposalController.js";
import {
  researcherDashboard,
  reviewerDashboard,
} from "../controllers/dashboardController.js";
import { getProposalTracking } from "../controllers/trackingController.js";

const responseStub = () => ({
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

const createProposal = (status = "under_review") => ({
  _id: "proposal-1",
  title: "Confidential study",
  status,
  researcher: "researcher-1",
  reviewers: ["reviewer-1", "reviewer-2"],
  assignedTo: ["reviewer-1", "reviewer-2"],
  reviewCycle: 1,
  reviewRecords: [
    { _id: "record-1", reviewer: "reviewer-1", cycle: 1, recommendation: "approve", comments: "Own review" },
    { _id: "record-2", reviewer: "reviewer-2", cycle: 1, recommendation: "reject", comments: "Colleague review" },
  ],
  comments: [
    { reviewer: "reviewer-1", text: "Own comment" },
    { reviewer: "reviewer-2", text: "Colleague comment" },
  ],
  statusHistory: [
    { actor: "reviewer-1", to: "under_review" },
    { actor: "reviewer-2", to: "under_review" },
  ],
  documents: [{ storageKey: "private-document.pdf" }],
  toObject() {
    const { toObject, ...data } = this;
    return data;
  },
});

const queryReturning = (value) => ({
  populate() {
    return this;
  },
  select() {
    return this;
  },
  sort: async () => value,
  then(resolve, reject) {
    return Promise.resolve(value).then(resolve, reject);
  },
});

test("proposal details hide reviewer records from the owner and Scrutiny", async (t) => {
  const originalFindById = Proposal.findById;
  const proposal = createProposal();
  Proposal.findById = () => queryReturning(proposal);
  t.after(() => { Proposal.findById = originalFindById; });

  for (const user of [
    { id: "researcher-1", role: "researcher" },
    { id: "scrutiny-1", role: "scrutiny" },
  ]) {
    const response = responseStub();
    await getProposalById({ params: { id: proposal._id }, user }, response);
    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.body.reviewRecords, []);
    assert.deepEqual(response.body.comments, []);
    assert.deepEqual(response.body.reviewers, []);
    assert.deepEqual(response.body.statusHistory.map((entry) => entry.actor), [null, null]);
  }
});

test("researcher dashboard hides reviewer identities and confidential feedback", async (t) => {
  const originalFind = Proposal.find;
  const originalCountDocuments = Proposal.countDocuments;
  Proposal.find = () => queryReturning([createProposal()]);
  Proposal.countDocuments = async () => 1;
  t.after(() => {
    Proposal.find = originalFind;
    Proposal.countDocuments = originalCountDocuments;
  });

  const response = responseStub();
  await researcherDashboard({ user: { id: "researcher-1", role: "researcher" } }, response);

  const [proposal] = response.body.recentProposals;
  assert.deepEqual(proposal.reviewRecords, []);
  assert.deepEqual(proposal.comments, []);
  assert.deepEqual(proposal.reviewers, []);
  assert.deepEqual(proposal.assignedTo, []);
  assert.deepEqual(proposal.statusHistory.map((entry) => entry.actor), [null, null]);
});

test("reviewers receive only their own proposal and tracking records", async (t) => {
  const originalFindById = Proposal.findById;
  const proposal = createProposal();
  Proposal.findById = () => queryReturning(proposal);
  t.after(() => { Proposal.findById = originalFindById; });

  const detailResponse = responseStub();
  await getProposalById({
    params: { id: proposal._id },
    user: { id: "reviewer-1", role: "reviewer" },
  }, detailResponse);

  assert.equal(detailResponse.statusCode, 200);
  assert.deepEqual(detailResponse.body.reviewRecords, [proposal.reviewRecords[0]]);
  assert.deepEqual(detailResponse.body.comments, [proposal.comments[0]]);
  assert.deepEqual(detailResponse.body.reviewers, ["reviewer-1"]);
  assert.equal(detailResponse.body.statusHistory[1].actor, null);

  const trackingResponse = responseStub();
  await getProposalTracking({
    params: { id: proposal._id },
    user: { id: "reviewer-1", role: "reviewer" },
  }, trackingResponse);

  assert.equal(trackingResponse.statusCode, 200);
  assert.deepEqual(trackingResponse.body.reviewRecords, [proposal.reviewRecords[0]]);
  assert.deepEqual(trackingResponse.body.assignedReviewers, ["reviewer-1"]);
});

test("completed reviewers receive only their own record and cannot load full review details", async (t) => {
  const originalFindById = Proposal.findById;
  const proposal = createProposal("admin_decision_pending");
  Proposal.findById = () => queryReturning(proposal);
  t.after(() => { Proposal.findById = originalFindById; });

  const detailResponse = responseStub();
  await getProposalById({
    params: { id: proposal._id },
    user: { id: "reviewer-1", role: "reviewer" },
  }, detailResponse);

  assert.deepEqual(detailResponse.body, {
    _id: proposal._id,
    title: proposal.title,
    status: proposal.status,
    reviewerRecordOnly: true,
    reviewRecords: [proposal.reviewRecords[0]],
  });

  const reviewResponse = responseStub();
  await getProposalForReview({
    params: { proposalId: proposal._id },
    user: { id: "reviewer-1", role: "reviewer" },
  }, reviewResponse);

  assert.deepEqual(reviewResponse.body, detailResponse.body);

  const trackingResponse = responseStub();
  await getProposalTracking({
    params: { id: proposal._id },
    user: { id: "reviewer-1", role: "reviewer" },
  }, trackingResponse);

  assert.deepEqual(trackingResponse.body, {
    proposalId: proposal._id,
    reviewerRecordOnly: true,
    reviewRecords: [proposal.reviewRecords[0]],
  });
});

test("reviewer dashboard omits colleagues' records and completed proposal data", async (t) => {
  const originalFind = Proposal.find;
  const originalCountDocuments = Proposal.countDocuments;
  const activeProposal = createProposal();
  const completedProposal = createProposal("admin_decision_pending");
  Proposal.find = () => queryReturning([activeProposal, completedProposal]);
  Proposal.countDocuments = async () => 2;
  t.after(() => {
    Proposal.find = originalFind;
    Proposal.countDocuments = originalCountDocuments;
  });

  const response = responseStub();
  await reviewerDashboard({ user: { id: "reviewer-1" } }, response);

  const [active, completed] = response.body.assignedProposals;
  assert.deepEqual(active.reviewRecords, [activeProposal.reviewRecords[0]]);
  assert.deepEqual(completed.reviewRecords, [completedProposal.reviewRecords[0]]);
  assert.equal(completed.documents, undefined);
  assert.equal(completed.researcher, undefined);
  assert.equal(completed.createdAt, undefined);
});
