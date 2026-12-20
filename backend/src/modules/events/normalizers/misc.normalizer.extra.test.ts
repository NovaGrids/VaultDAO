import assert from "node:assert/strict";
import { test, describe } from "node:test";

import { MiscNormalizer } from "./misc.normalizer.js";
import { EventNormalizer } from "./index.js";
import type { ContractEvent } from "../events.types.js";
import { EventType, CONTRACT_EVENT_MAP } from "../types.js";

function ev(topic: string[], value: unknown): ContractEvent {
  return {
    id: "evt-1",
    contractId: "CVAULT",
    ledger: 42,
    ledgerClosedAt: "2026-03-25T14:00:00Z",
    topic,
    value,
  };
}

const META = {
  id: "evt-1",
  contractId: "CVAULT",
  ledger: 42,
  ledgerClosedAt: "2026-03-25T14:00:00Z",
};

describe("MiscNormalizer", () => {
  test("reputation_updated", () => {
    const n = MiscNormalizer.normalizeReputationUpdated(ev(["reputation_updated"], ["GADDR", 10, 15, "voted"]));
    assert.equal(n.type, EventType.REPUTATION_UPDATED);
    assert.deepEqual(n.data, { address: "GADDR", oldScore: 10, newScore: 15, reason: "voted" });
    assert.deepEqual(n.metadata, META);
  });

  test("batch_executed uses topic[1] as batchId", () => {
    const n = MiscNormalizer.normalizeBatchExecuted(ev(["batch_executed", "7"], ["GEXEC", 5, 4]));
    assert.deepEqual(n.data, { batchId: "7", executor: "GEXEC", count: 5, successCount: 4 });
  });

  test("retry events", () => {
    const s = MiscNormalizer.normalizeRetryScheduled(ev(["retry_scheduled"], ["9", 500, 2]));
    assert.deepEqual(s.data, { targetId: "9", retryAt: 500, attemptNumber: 2 });
    const a = MiscNormalizer.normalizeRetryAttempted(ev(["retry_attempted"], ["9", 2, true]));
    assert.deepEqual(a.data, { targetId: "9", attemptNumber: 2, success: true });
    const x = MiscNormalizer.normalizeRetriesExhausted(ev(["retries_exhausted"], ["9", 3]));
    assert.deepEqual(x.data, { targetId: "9", maxAttempts: 3 });
  });

  test("token lock events keep amounts as strings", () => {
    const big = "170141183460469231731687303715884105727";
    const l = MiscNormalizer.normalizeTokensLocked(ev(["tokens_locked"], ["GA", big, "CTOK", 900]));
    assert.deepEqual(l.data, { address: "GA", amount: big, token: "CTOK", unlockLedger: 900 });
    const e = MiscNormalizer.normalizeLockExtended(ev(["lock_extended"], ["GA", "CTOK", 1200]));
    assert.deepEqual(e.data, { address: "GA", token: "CTOK", newUnlockLedger: 1200 });
    const u = MiscNormalizer.normalizeTokensUnlocked(ev(["tokens_unlocked"], ["GA", "100", "CTOK"]));
    assert.deepEqual(u.data, { address: "GA", amount: "100", token: "CTOK" });
    const early = MiscNormalizer.normalizeEarlyUnlock(ev(["early_unlock"], ["GA", "100", "CTOK", "10"]));
    assert.deepEqual(early.data, { address: "GA", amount: "100", token: "CTOK", penalty: "10" });
  });

  test("gas_limit_exceeded and cross-vault events", () => {
    const g = MiscNormalizer.normalizeGasLimitExceeded(ev(["gas_limit_exceeded", "3"], [200, 100]));
    assert.deepEqual(g.data, { proposalId: "3", gasUsed: 200, gasLimit: 100 });
    const p = MiscNormalizer.normalizeCrossVaultProposed(ev(["cv_proposed", "4"], ["CSRC", "CDST", "50", "CTOK"]));
    assert.deepEqual(p.data, { proposalId: "4", sourceVault: "CSRC", targetVault: "CDST", amount: "50", token: "CTOK" });
    const x = MiscNormalizer.normalizeCrossVaultExecuted(ev(["cv_executed", "4"], ["CSRC", "CDST", "50", "CTOK"]));
    assert.equal(x.type, EventType.CROSS_VAULT_EXECUTED);
    assert.equal(x.data.proposalId, "4");
  });

  test("config events", () => {
    const c = MiscNormalizer.normalizeConfigUpdated(ev(["config_updated"], ["GADMIN", "threshold", "2", "3"]));
    assert.deepEqual(c.data, { admin: "GADMIN", field: "threshold", oldValue: "2", newValue: "3" });
    const o = MiscNormalizer.normalizeOracleConfigUpdated(ev(["oracle_cfg_updated"], ["GADMIN", "COracle", "cfg"]));
    assert.deepEqual(o.data, { admin: "GADMIN", oracle: "COracle", config: "cfg" });
  });

  test("funding round events use a scalar event value", () => {
    const a = MiscNormalizer.normalizeFundingRoundApproved(ev(["funding_round_approved", "5"], "GAPPR"));
    assert.deepEqual(a.data, { roundId: "5", proposalId: "", approver: "GAPPR" });
    const c = MiscNormalizer.normalizeFundingRoundCancelled(ev(["funding_round_cancelled", "5"], "GCANC"));
    assert.deepEqual(c.data, { roundId: "5", cancelledBy: "GCANC", reason: "" });
    const d = MiscNormalizer.normalizeFundingRoundCompleted(ev(["funding_round_completed", "5"], "1000"));
    assert.deepEqual(d.data, { roundId: "5", totalReleased: "1000" });
  });

  test("missing fields fall back to defaults", () => {
    const n = MiscNormalizer.normalizeTokensLocked(ev(["tokens_locked"], []));
    assert.deepEqual(n.data, { address: "", amount: "0", token: "", unlockLedger: 0 });
    const b = MiscNormalizer.normalizeBatchExecuted(ev(["batch_executed"], []));
    assert.equal(b.data.batchId, "0");
  });
});

describe("EventNormalizer registry", () => {
  test("registeredTypes lists each topic exactly once, sorted", () => {
    const list = EventNormalizer.registeredTypes();
    const topics = list.map((r) => r.topic);
    assert.equal(new Set(topics).size, topics.length);
    assert.equal(topics.length, Object.keys(CONTRACT_EVENT_MAP).length);
    assert.deepEqual(topics, [...topics].sort((a, b) => a.localeCompare(b)));
    for (const { topic, type } of list) assert.equal(CONTRACT_EVENT_MAP[topic], type);
  });

  test("normalize never throws for any registered topic, even with an empty value", () => {
    for (const { topic } of EventNormalizer.registeredTypes()) {
      const out = EventNormalizer.normalize(ev([topic, "1"], []));
      assert.ok(out && typeof out.type === "string", `topic ${topic}`);
      assert.equal(out.metadata.id, "evt-1", `topic ${topic}`);
    }
  });

  test("misc topics resolve to their misc event types", () => {
    assert.equal(EventNormalizer.normalize(ev(["reputation_updated"], ["G", 1, 2, "r"])).type, EventType.REPUTATION_UPDATED);
    assert.equal(EventNormalizer.normalize(ev(["funding_round_completed", "1"], "5")).type, EventType.FUNDING_ROUND_COMPLETED);
    assert.equal(EventNormalizer.normalize(ev(["cv_executed", "1"], ["a", "b", "1", "t"])).type, EventType.CROSS_VAULT_EXECUTED);
  });

  test("unmapped topics become UNKNOWN, including prototype keys", () => {
    assert.equal(EventNormalizer.normalize(ev(["no_such_topic"], [])).type, EventType.UNKNOWN);
    assert.equal(EventNormalizer.normalize(ev(["constructor"], [])).type, EventType.UNKNOWN);
    assert.equal(EventNormalizer.normalize(ev([], [])).type, EventType.UNKNOWN);
  });
});
