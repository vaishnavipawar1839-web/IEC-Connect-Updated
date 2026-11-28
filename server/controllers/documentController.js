import Proposal from "../models/Proposal.js";
import { toPublicProposal } from "../utils/proposalAccess.js";

export const approvedProposals = async (req, res) => {
  try {
    const approvedProposals = await Proposal.find({ status: "approved" })
      .lean();
    res.status(200).json({ approvedProposals: approvedProposals.map(toPublicProposal) });
  }
  catch (error) {
    res.status(500).json({
      message: "Failed to load approved proposals"
    });
  }
};  