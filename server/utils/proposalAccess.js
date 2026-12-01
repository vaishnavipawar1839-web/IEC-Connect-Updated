const researcherEditableFields = [
  "title", "administrative", "research", "participant", "consentData", "declaration",
  "sectionA", "sectionB", "sectionC", "sectionD", "sectionE", "sectionF", "sectionG",
  "checklist", "checklistFiles", "sectionBR", "sectionIC", "sectionSC", "sectionPub",
  "sectionDecl", "summary", "objectives", "methodology", "expectedOutcome",
];

const publicSectionAFields = [
  "nameOfOrganization",
  "nameOfEthicsCommittee",
  "titleOfTheStudy",
  "dateOfSubmission",
  "typeOfResearch",
  "typeOfProject",
  "typeOfReviewRequested",
  "durationOfStudy",
  "acronymShortTitle",
  "protocolNumber",
];

export const toPublicProposal = (proposal) => {
  const data = typeof proposal.toObject === "function" ? proposal.toObject() : proposal;
  const sectionA = Object.fromEntries(
    publicSectionAFields
      .filter((field) => Object.prototype.hasOwnProperty.call(data.sectionA || {}, field))
      .map((field) => [field, data.sectionA[field]])
  );

  return {
    _id: data._id,
    title: data.title,
    createdAt: data.createdAt,
    status: data.status,
    publicView: true,
    sectionA,
  };
};

export const getResearcherFields = (data = {}) => {
  const fields = Object.fromEntries(
    researcherEditableFields
      .filter((field) => Object.prototype.hasOwnProperty.call(data, field))
      .map((field) => [field, data[field]])
  );

  if (fields.sectionG) {
    const { paymentStatus, paymentMethod, transactionId, isVerified, ...sectionG } = fields.sectionG;
    fields.sectionG = sectionG;
  }

  return fields;
};

export const isProposalOwner = (proposal, userId) => {
  const researcherId = proposal.researcher?._id || proposal.researcher;
  return researcherId?.toString() === String(userId);
};

export const isAssignedReviewer = (proposal, userId) =>
  [...(proposal.reviewers || []), ...(proposal.assignedTo || [])]
    .some((reviewer) => (reviewer?._id || reviewer).toString() === String(userId));

const getReferenceId = (value) => {
  const reference = value?._id || value;
  return reference == null ? null : String(reference);
};

const ownReviewRecords = (data, userId) =>
  (data.reviewRecords || []).filter((review) => getReferenceId(review.reviewer) === String(userId));

const ownComments = (data, userId) =>
  (data.comments || []).filter((comment) => getReferenceId(comment.reviewer) === String(userId));

const reviewerIds = (data) => new Set([
  ...(data.reviewers || []),
  ...(data.assignedTo || []),
  ...(data.reviewRecords || []).map((review) => review.reviewer),
  ...(data.comments || []).map((comment) => comment.reviewer),
].map(getReferenceId).filter(Boolean));

const filterReviewerHistory = (data, user) => {
  const assignedReviewerIds = reviewerIds(data);
  const userId = String(user.id);
  return (data.statusHistory || []).map((entry) => {
    const actorId = getReferenceId(entry.actor);
    if (!actorId || (
      entry.actor?.role !== "reviewer" &&
      !assignedReviewerIds.has(actorId)
    )) {
      return entry;
    }
    return user.role === "reviewer" && actorId === userId
      ? entry
      : { ...entry, actor: null };
  });
};

export const toReviewerRecordOnly = (proposal, userId) => {
  const data = typeof proposal.toObject === "function" ? proposal.toObject() : proposal;
  const reviewRecords = ownReviewRecords(data, userId);
  if (!reviewRecords.length) return null;

  return {
    _id: data._id,
    title: data.title,
    status: data.status,
    reviewerRecordOnly: true,
    reviewRecords,
  };
};

export const toProposalForUser = (proposal, user) => {
  const data = typeof proposal.toObject === "function" ? proposal.toObject() : { ...proposal };
  if (user.role === "admin") return data;

  const safeData = {
    ...data,
    statusHistory: filterReviewerHistory(data, user),
  };

  if (user.role === "reviewer") {
    const reviewRecords = ownReviewRecords(data, user.id);
    if (data.status !== "under_review") {
      return toReviewerRecordOnly(data, user.id);
    }

    return {
      ...safeData,
      reviewRecords,
      comments: ownComments(data, user.id),
      reviewers: (data.reviewers || []).filter((reviewer) => getReferenceId(reviewer) === String(user.id)),
      assignedTo: (data.assignedTo || []).filter((reviewer) => getReferenceId(reviewer) === String(user.id)),
      finalDecision: null,
      rejectionReason: undefined,
    };
  }

  return {
    ...safeData,
    reviewRecords: [],
    comments: [],
    reviewers: [],
    assignedTo: [],
  };
};

export const canAccessProposal = (proposal, user) => {
  if (!user) return false;
  if (isProposalOwner(proposal, user.id)) return true;
  if (["admin", "scrutiny"].includes(user.role)) return true;
  return user.role === "reviewer" && isAssignedReviewer(proposal, user.id);
};

export const canAccessProposalFiles = (proposal, user) => {
  if (user?.role === "reviewer" && proposal.status !== "under_review") return false;
  return canAccessProposal(proposal, user);
};