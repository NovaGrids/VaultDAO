import assert from "node:assert/strict";
import { test, describe } from "node:test";

import { ProposalNormalizer } from "./proposal.normalizer.js";
import { EventNormalizer } from "./index.js";
import type { ContractEvent } from "../events.types.js";
import { EventType } from "../types.js";

function ev(topic: string[], value: unknown): ContractEvent {
  return {
    id: "evt-3",
    contractId: "CVAULT",
    ledger: 55,
    ledgerClosedAt: "2026-05-01T00:00:00Z",
    topic,
    value,
  };
}

describe("ProposalNormalizer", () => {
  test("created", () => {
    const n = ProposalNormalizer.normalizeCreated(ev(["proposal_created", "1"], ["GPROP", "GREC", "CTOK", "1000", "50"]));
    assert.equal(n.type, EventType.PROPOSAL_CREATED);
    assert.deepEqual(n.data, { proposalId: "1", proposer: "GPROP", recipient: "GREC", token: "CTOK", amount: "1000", insuranceAmount: "50" });
    assert.deepEqual(n.metadata, { id: "evt-3", contractId: "CVAULT", ledger: 55, ledgerClosedAt: "2026-05-01T00:00:00Z" });
  });

  test("approved", () => {
    const n = ProposalNormalizer.normalizeApproved(ev(["proposal_approved", "1"], ["GSIGN", 2, 3]));
    assert.deepEqual(n.data, { proposalId: "1", approver: "GSIGN", approvalCount: 2, threshold: 3 });
  });

  test("executed", () => {
    const n = ProposalNormalizer.normalizeExecuted(ev(["proposal_executed", "1"], ["GEXEC", "GREC", "CTOK", "1000", 99]));
    assert.deepEqual(n.data, { proposalId: "1", executor: "GEXEC", recipient: "GREC", token: "CTOK", amount: "1000", ledger: 99 });
  });

  test("rejected", () => {
    const n = ProposalNormalizer.normalizeRejected(ev(["proposal_rejected", "1"], ["GREJ", "GPROP"]));
    assert.deepEqual(n.data, { proposalId: "1", rejector: "GREJ", proposer: "GPROP" });
  });

  test("cancelled", () => {
    const n = ProposalNormalizer.normalizeCancelled(ev(["proposal_cancelled", "1"], ["GPROP", "changed mind", "50"]));
    assert.deepEqual(n.data, { proposalId: "1", cancelledBy: "GPROP", reason: "changed mind", refundedAmount: "50" });
  });

  test("scalar-valued events", () => {
    assert.deepEqual(ProposalNormalizer.normalizeReady(ev(["proposal_ready", "1"], 120)).data, { proposalId: "1", unlockLedger: 120 });
    assert.deepEqual(ProposalNormalizer.normalizeExpired(ev(["proposal_expired", "1"], 130)).data, { proposalId: "1", expiresAt: 130 });
    assert.deepEqual(ProposalNormalizer.normalizeVetoed(ev(["proposal_vetoed", "1"], "GVETO")).data, { proposalId: "1", vetoer: "GVETO" });
  });

  test("abstained, scheduled, delegated vote, quorum, deadline", () => {
    assert.deepEqual(ProposalNormalizer.normalizeAbstained(ev(["proposal_abstained", "1"], ["GA", 1, 2])).data, { proposalId: "1", abstainer: "GA", abstentionCount: 1, quorumVotes: 2 });
    assert.deepEqual(ProposalNormalizer.normalizeScheduled(ev(["proposal_scheduled", "1"], [500, 600])).data, { proposalId: "1", executionTime: 500, unlockLedger: 600 });
    assert.deepEqual(ProposalNormalizer.normalizeDelegatedVote(ev(["delegated_vote", "1"], ["GEFF", "GSIGN"])).data, { proposalId: "1", effectiveVoter: "GEFF", signer: "GSIGN" });
    assert.deepEqual(ProposalNormalizer.normalizeQuorumReached(ev(["quorum_reached", "1"], [3, 2])).data, { proposalId: "1", quorumVotes: 3, requiredQuorum: 2 });
    assert.deepEqual(ProposalNormalizer.normalizeVotingDeadlineExtended(ev(["voting_deadline_extended", "1"], [10, 20, "GADM"])).data, { proposalId: "1", oldDeadline: 10, newDeadline: 20, admin: "GADM" });
  });

  test("missing proposal id defaults to 0", () => {
    assert.equal(ProposalNormalizer.normalizeApproved(ev(["proposal_approved"], [])).data.proposalId, "0");
  });
});

describe("EventNormalizer proposal routing and malformed input", () => {
  test("lifecycle topics route to the right type", () => {
    assert.equal(EventNormalizer.normalize(ev(["proposal_created", "1"], ["a", "b", "c", "1", "0"])).type, EventType.PROPOSAL_CREATED);
    assert.equal(EventNormalizer.normalize(ev(["proposal_approved", "1"], ["a", 1, 2])).type, EventType.PROPOSAL_APPROVED);
    assert.equal(EventNormalizer.normalize(ev(["proposal_executed", "1"], ["a", "b", "c", "1", 1])).type, EventType.PROPOSAL_EXECUTED);
    assert.equal(EventNormalizer.normalize(ev(["proposal_rejected", "1"], ["a", "b"])).type, EventType.PROPOSAL_REJECTED);
    assert.equal(EventNormalizer.normalize(ev(["proposal_cancelled", "1"], ["a", "r", "0"])).type, EventType.PROPOSAL_CANCELLED);
  });

  test("deadline-rejected and scheduled-cancelled map to the cancelled normalizer", () => {
    assert.equal(EventNormalizer.normalize(ev(["proposal_deadline_rejected", "1"], ["a", "r", "0"])).type, EventType.PROPOSAL_CANCELLED);
    assert.equal(EventNormalizer.normalize(ev(["scheduled_proposal_cancelled", "1"], ["a", "r", "0"])).type, EventType.PROPOSAL_CANCELLED);
  });

  test("a malformed (null) value does not throw and yields UNKNOWN", () => {
    let out: ReturnType<typeof EventNormalizer.normalize> | undefined;
    assert.doesNotThrow(() => {
      out = EventNormalizer.normalize(ev(["proposal_created", "1"], null));
    });
    assert.equal(out?.type, EventType.UNKNOWN);
    assert.match(String((out?.data as { reason?: string }).reason), /Normalization error/);
  });

  test("an unknown topic yields UNKNOWN without throwing", () => {
    const out = EventNormalizer.normalize(ev(["proposal_bogus", "1"], []));
    assert.equal(out.type, EventType.UNKNOWN);
    assert.equal((out.data as { reason?: string }).reason, "Unmapped topic");
  });
});
