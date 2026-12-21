import assert from "node:assert/strict";
import { test, describe } from "node:test";

import { EscrowNormalizer } from "./escrow.normalizer.js";
import { SubscriptionNormalizer } from "./subscription.normalizer.js";
import { InsuranceNormalizer } from "./insurance.normalizer.js";
import { EventNormalizer } from "./index.js";
import type { ContractEvent } from "../events.types.js";
import { EventType } from "../types.js";

const I128_MAX = "170141183460469231731687303715884105727";

function ev(topic: string[], value: unknown): ContractEvent {
  return {
    id: "evt-2",
    contractId: "CVAULT",
    ledger: 77,
    ledgerClosedAt: "2026-04-01T00:00:00Z",
    topic,
    value,
  };
}

const META = { id: "evt-2", contractId: "CVAULT", ledger: 77, ledgerClosedAt: "2026-04-01T00:00:00Z" };

describe("EscrowNormalizer", () => {
  test("escrow_created", () => {
    const n = EscrowNormalizer.normalizeEscrowCreated(ev(["escrow_created", "11"], ["GFUND", "GREC", "CTOK", I128_MAX, 1000]));
    assert.equal(n.type, EventType.ESCROW_CREATED);
    assert.deepEqual(n.data, { escrowId: "11", funder: "GFUND", recipient: "GREC", token: "CTOK", amount: I128_MAX, durationLedgers: 1000 });
    assert.deepEqual(n.metadata, META);
  });

  test("bigint amounts are decoded to decimal strings", () => {
    const n = EscrowNormalizer.normalizeEscrowReleased(ev(["escrow_released", "11"], ["GREC", 12345678901234567890n, true]));
    assert.equal(n.data.amount, "12345678901234567890");
    assert.equal(n.data.isRefund, true);
  });

  test("escrow_disputed and escrow_resolved", () => {
    const d = EscrowNormalizer.normalizeEscrowDisputed(ev(["escrow_disputed", "11"], ["GDIS", "late"]));
    assert.deepEqual(d.data, { escrowId: "11", disputer: "GDIS", reason: "late" });
    const r = EscrowNormalizer.normalizeEscrowResolved(ev(["escrow_resolved", "11"], ["GARB", true]));
    assert.deepEqual(r.data, { escrowId: "11", arbitrator: "GARB", releasedToRecipient: true });
  });

  test("milestone events carry the requested type", () => {
    for (const t of [EventType.MILESTONE_COMPLETE, EventType.MILESTONE_SUBMITTED, EventType.MILESTONE_VERIFIED, EventType.MILESTONE_REJECTED]) {
      const n = EscrowNormalizer.normalizeMilestone(ev(["milestone", "1"], ["2", "GACT"]), t);
      assert.equal(n.type, t);
      assert.equal(n.data.milestoneId, "2");
      assert.equal(n.data.actor, "GACT");
    }
  });

  test("funding round created and released", () => {
    const c = EscrowNormalizer.normalizeFundingRoundCreated(ev(["funding_round_created", "3"], ["8", "GREC", "CTOK", "500", 4]));
    assert.deepEqual(c.data, { roundId: "3", proposalId: "8", recipient: "GREC", token: "CTOK", totalAmount: "500", milestoneCount: 4 });
    const r = EscrowNormalizer.normalizeFundingReleased(ev(["funding_released", "3"], ["GREC", "125", 1]));
    assert.deepEqual(r.data, { roundId: "3", recipient: "GREC", amount: "125", milestoneIndex: 1 });
  });

  test("missing values use defaults", () => {
    const n = EscrowNormalizer.normalizeEscrowCreated(ev(["escrow_created"], []));
    assert.deepEqual(n.data, { escrowId: "0", funder: "", recipient: "", token: "", amount: "0", durationLedgers: 0 });
  });
});

describe("SubscriptionNormalizer", () => {
  test("stream events", () => {
    const a = SubscriptionNormalizer.normalizeStreamRateAdjusted(ev(["stream_rate_adj", "6"], ["10", "20", "GADM"]));
    assert.deepEqual(a.data, { streamId: "6", oldRate: "10", newRate: "20", adjustedBy: "GADM" });
    const s = SubscriptionNormalizer.normalizeStreamStatus(ev(["stream_status", "6"], ["paused", "GADM"]));
    assert.deepEqual(s.data, { streamId: "6", status: "paused", updatedBy: "GADM" });
    const c = SubscriptionNormalizer.normalizeStreamClaimed(ev(["stream_claimed", "6"], ["GREC", I128_MAX]));
    assert.deepEqual(c.data, { streamId: "6", recipient: "GREC", amount: I128_MAX });
  });

  test("subscription lifecycle", () => {
    const c = SubscriptionNormalizer.normalizeSubscriptionCreated(ev(["subscription_created", "9"], ["GSUB", 2, "100"]));
    assert.deepEqual(c.data, { subscriptionId: "9", subscriber: "GSUB", tier: 2, amount: "100" });
    const r = SubscriptionNormalizer.normalizeSubscriptionRenewed(ev(["subscription_renewed", "9"], [3, "100"]));
    assert.deepEqual(r.data, { subscriptionId: "9", paymentNumber: 3, amount: "100" });
    const x = SubscriptionNormalizer.normalizeSubscriptionCancelled(ev(["subscription_cancelled", "9"], ["GSUB"]));
    assert.deepEqual(x.data, { subscriptionId: "9", cancelledBy: "GSUB" });
    const u = SubscriptionNormalizer.normalizeSubscriptionUpgraded(ev(["subscription_upgraded", "9"], [1, 2, "50"]));
    assert.deepEqual(u.data, { subscriptionId: "9", oldTier: "1", newTier: "2", additionalAmount: "50" });
  });

  test("subscription_expired prefers topic[1], falls back to value", () => {
    assert.equal(SubscriptionNormalizer.normalizeSubscriptionExpired(ev(["subscription_expired", "9"], [])).data.subscriptionId, "9");
    assert.equal(SubscriptionNormalizer.normalizeSubscriptionExpired(ev(["subscription_expired"], "12")).data.subscriptionId, "12");
  });

  test("metadata is copied from the raw event", () => {
    assert.deepEqual(SubscriptionNormalizer.normalizeSubscriptionCancelled(ev(["subscription_cancelled", "1"], ["G"])).metadata, META);
  });
});

describe("InsuranceNormalizer", () => {
  test("insurance events", () => {
    const l = InsuranceNormalizer.normalizeInsuranceLocked(ev(["insurance_locked", "5"], ["GPROP", I128_MAX, "CTOK"]));
    assert.deepEqual(l.data, { proposalId: "5", proposer: "GPROP", amount: I128_MAX, token: "CTOK" });
    const s = InsuranceNormalizer.normalizeInsuranceSlashed(ev(["insurance_slashed", "5"], ["GPROP", "30", "70"]));
    assert.deepEqual(s.data, { proposalId: "5", proposer: "GPROP", slashedAmount: "30", returnedAmount: "70" });
    const r = InsuranceNormalizer.normalizeInsuranceReturned(ev(["insurance_returned", "5"], ["GPROP", "100"]));
    assert.deepEqual(r.data, { proposalId: "5", proposer: "GPROP", amount: "100" });
  });

  test("stake events", () => {
    const l = InsuranceNormalizer.normalizeStakeLocked(ev(["stake_locked", "5"], ["GSTK", "10", "CTOK"]));
    assert.deepEqual(l.data, { proposalId: "5", staker: "GSTK", amount: "10", token: "CTOK" });
    const s = InsuranceNormalizer.normalizeStakeSlashed(ev(["stake_slashed", "5"], ["GSTK", "4", "6"]));
    assert.deepEqual(s.data, { proposalId: "5", staker: "GSTK", slashedAmount: "4", returnedAmount: "6" });
    const r = InsuranceNormalizer.normalizeStakeRefunded(ev(["stake_refunded", "5"], ["GSTK", "10"]));
    assert.deepEqual(r.data, { proposalId: "5", staker: "GSTK", amount: "10" });
  });

  test("missing values use defaults", () => {
    const n = InsuranceNormalizer.normalizeStakeSlashed(ev(["stake_slashed"], []));
    assert.deepEqual(n.data, { proposalId: "0", staker: "", slashedAmount: "0", returnedAmount: "0" });
  });
});

describe("registry dispatch for these normalizers", () => {
  test("mapped topics route to the matching event type", () => {
    assert.equal(EventNormalizer.normalize(ev(["escrow_created", "1"], ["a", "b", "c", "1", 1])).type, EventType.ESCROW_CREATED);
    assert.equal(EventNormalizer.normalize(ev(["subscription_renewed", "1"], [1, "1"])).type, EventType.SUBSCRIPTION_RENEWED);
    assert.equal(EventNormalizer.normalize(ev(["stake_refunded", "1"], ["a", "1"])).type, EventType.STAKE_REFUNDED);
  });

  test("unknown topics are ignored as UNKNOWN", () => {
    assert.equal(EventNormalizer.normalize(ev(["escrow_mystery", "1"], [])).type, EventType.UNKNOWN);
  });
});
