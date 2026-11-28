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

export const canAccessProposal = (proposal, user) => {
  if (!user) return false;
  if (isProposalOwner(proposal, user.id)) return true;
  if (["admin", "scrutiny"].includes(user.role)) return true;
  return user.role === "reviewer" && isAssignedReviewer(proposal, user.id);
};