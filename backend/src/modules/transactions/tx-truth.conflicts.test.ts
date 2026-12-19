import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import request from "supertest";
import type { MetricsRegistry } from "../health/metrics.registry.js";
import {
  normalizeHorizonTransaction,
  normalizeSorobanEvent,
  preferredSourceFor,
} from "./canonical-tx.js";
import { TxTruthService } from "./tx-truth.service.js";
import { createTxTruthAdminRouter } from "./tx-truth.routes.js";
import type { HorizonRawTransaction, SorobanRawEvent } from "./tx-truth.types.js";

const HASH = "a".repeat(64);

const horizonOp = (o: Partial<HorizonRawTransaction> = {}): HorizonRawTransaction => ({
  transactionHash: HASH,
  ledger: 100,
  createdAt: "2026-01-01T00:00:00Z",
  successful: true,
  amount: "1000",
  memo: "m",
  operationType: "invoke_host_function",
  ...o,
});

const sorobanEv = (o: Partial<SorobanRawEvent> = {}): SorobanRawEvent => ({
  transactionHash: HASH,
  ledger: 100,
  timestamp: "2026-01-01T00:00:00Z",
  contractId: "CVAULT",
  successful: true,
  amount: "1000",
  memo: "m",
  proposalId: 7,
  ...o,
});

function fakeMetrics() {
  const counters: Record<string, number> = {};
  const gauges: Record<string, number> = {};
  const m = {
    register: () => undefined,
    incrementCounter: (n: string) => {
      counters[n] = (counters[n] ?? 0) + 1;
    },
    setGauge: (n: string, v: number) => {
      gauges[n] = v;
    },
  };
  return { counters, gauges, registry: m as unknown as MetricsRegistry };
}

test("canonical normalizers and precedence", async (t) => {
  await t.test("preferredSourceFor: soroban for contract calls, horizon for payments", () => {
    assert.equal(preferredSourceFor("contract_call"), "soroban");
    assert.equal(preferredSourceFor("payment"), "horizon");
  });

  await t.test("horizon: payment types map to payment, others to contract_call", () => {
    assert.equal(normalizeHorizonTransaction(horizonOp({ operationType: "payment" }))?.operationKind, "payment");
    assert.equal(normalizeHorizonTransaction(horizonOp({ operationType: "PAYMENT" }))?.operationKind, "payment");
    assert.equal(normalizeHorizonTransaction(horizonOp())?.operationKind, "contract_call");
  });

  await t.test("missing hash yields null; empty amount/memo normalise to '0'/null", () => {
    assert.equal(normalizeHorizonTransaction({ amount: "1" }), null);
    assert.equal(normalizeSorobanEvent({ amount: "1", transactionHash: "  " }), null);
    const c = normalizeSorobanEvent(sorobanEv({ amount: "", memo: "" }))!;
    assert.equal(c.amount, "0");
    assert.equal(c.memo, null);
  });

  await t.test("soroban: numeric amount becomes a string, successful must be exactly true", () => {
    const c = normalizeSorobanEvent(sorobanEv({ amount: 5 }))!;
    assert.equal(c.amount, "5");
    assert.equal(c.source, "soroban");
    assert.equal(c.operationKind, "contract_call");
    assert.equal(c.proposalId, 7);
    assert.equal(normalizeSorobanEvent(sorobanEv({ successful: undefined }))!.successful, false);
  });
});

test("TxTruthService reconciliation", async (t) => {
  await t.test("agreement creates no conflict but counts as reconciled", () => {
    const s = new TxTruthService();
    s.ingestHorizon(horizonOp());
    s.ingestSoroban(sorobanEv());
    assert.deepEqual(s.listConflicts(), []);
    const st = s.getStats();
    assert.equal(st.reconciled, 1);
    assert.equal(st.conflicts, 0);
    assert.equal(st.conflictRate, 0);
  });

  await t.test("horizon-only transaction is tracked, canonical is horizon, no conflict", () => {
    const s = new TxTruthService();
    s.ingestHorizon(horizonOp());
    assert.equal(s.getCanonicalTransaction(HASH)?.source, "horizon");
    assert.equal(s.getStats().reconciled, 0);
    assert.equal(s.getStats().horizonPending, 0);
    assert.deepEqual(s.listConflicts(), []);
  });

  await t.test("soroban-only event is queued as horizon-pending until horizon arrives", () => {
    const s = new TxTruthService();
    s.ingestSoroban(sorobanEv());
    assert.deepEqual(s.getHorizonPendingHashes(), [HASH]);
    assert.equal(s.getStats().horizonPending, 1);
    assert.equal(s.getCanonicalTransaction(HASH)?.source, "soroban");
    s.ingestHorizon(horizonOp());
    assert.deepEqual(s.getHorizonPendingHashes(), []);
  });

  await t.test("conflicting amount: report shape, retained records, soroban preferred for contract calls", () => {
    const m = fakeMetrics();
    const s = new TxTruthService(m.registry);
    s.ingestHorizon(horizonOp({ amount: "1000" }));
    s.ingestSoroban(sorobanEv({ amount: "999" }));
    const [c] = s.listConflicts();
    assert.ok(c);
    assert.equal(c.conflictId, "conflict-1");
    assert.equal(c.transactionHash, HASH);
    assert.equal(c.ledger, 100);
    assert.equal(c.status, "unresolved");
    assert.equal(c.resolution, null);
    assert.equal(c.resolvedAt, null);
    assert.equal(c.preferredSource, "soroban");
    assert.deepEqual(c.fields, [{ field: "amount", horizon: "1000", soroban: "999" }]);
    assert.equal(c.horizon.amount, "1000");
    assert.equal(c.soroban.amount, "999");
    assert.equal(s.getCanonicalTransaction(HASH)?.source, "soroban");
    assert.equal(m.counters["vaultdao_tx_truth_reconciled_total"], 1);
    assert.equal(m.counters["vaultdao_tx_truth_conflict_total"], 1);
    assert.equal(m.gauges["vaultdao_tx_truth_conflict_rate"], 1);
  });

  await t.test("conflicting status and memo are both reported", () => {
    const s = new TxTruthService();
    s.ingestHorizon(horizonOp({ successful: true, memo: null }));
    s.ingestSoroban(sorobanEv({ successful: false, memo: "x" }));
    const fields = s.listConflicts()[0]!.fields;
    assert.deepEqual(fields, [
      { field: "memo", horizon: "<none>", soroban: "x" },
      { field: "success", horizon: "true", soroban: "false" },
    ]);
  });

  await t.test("payment-kind conflict prefers horizon", () => {
    const s = new TxTruthService();
    s.ingestHorizon(horizonOp({ operationType: "payment", amount: "5" }));
    s.ingestSoroban(sorobanEv({ amount: "6" }));
    assert.equal(s.listConflicts()[0]!.preferredSource, "horizon");
    assert.equal(s.getCanonicalTransaction(HASH)?.source, "horizon");
  });

  await t.test("re-ingesting the same source is a no-op and does not overwrite", () => {
    const s = new TxTruthService();
    s.ingestHorizon(horizonOp({ amount: "1" }));
    s.ingestHorizon(horizonOp({ amount: "2" }));
    s.ingestSoroban(sorobanEv({ amount: "1" }));
    assert.deepEqual(s.listConflicts(), []);
  });

  await t.test("resolveConflict serves the chosen source, keeps both records, is idempotent", () => {
    const s = new TxTruthService();
    s.ingestHorizon(horizonOp({ amount: "1000" }));
    s.ingestSoroban(sorobanEv({ amount: "999" }));
    const r = s.resolveConflict("conflict-1", "horizon")!;
    assert.equal(r.status, "resolved");
    assert.equal(r.resolution, "horizon");
    assert.ok(r.resolvedAt);
    assert.equal(r.soroban.amount, "999");
    assert.equal(s.getCanonicalTransaction(HASH)?.source, "horizon");
    assert.deepEqual(s.listConflicts(), []);
    assert.equal(s.listConflicts({ status: "resolved" }).length, 1);
    assert.equal(s.resolveConflict("conflict-1", "soroban")!.resolution, "horizon");
    assert.equal(s.resolveConflict("nope", "horizon"), null);
    assert.equal(s.getStats().unresolvedConflicts, 0);
  });

  await t.test("unknown hash has no canonical transaction; hashless input returns null", () => {
    const s = new TxTruthService();
    assert.equal(s.getCanonicalTransaction("missing"), null);
    assert.equal(s.ingestHorizon({ amount: "1" }), null);
    assert.equal(s.ingestSoroban({ amount: "1" }), null);
  });
});

test("tx-truth admin routes", async (t) => {
  const make = () => {
    const service = new TxTruthService();
    const app = express();
    app.use(express.json());
    app.use("/admin/tx-truth", createTxTruthAdminRouter(service));
    return { service, app };
  };

  await t.test("ingest rejects an invalid source, a missing transaction, and a hashless transaction with 400", async () => {
    const { app } = make();
    await request(app).post("/admin/tx-truth/ingest").send({ source: "x", transaction: {} }).expect(400);
    await request(app).post("/admin/tx-truth/ingest").send({ source: "horizon" }).expect(400);
    await request(app)
      .post("/admin/tx-truth/ingest")
      .send({ source: "horizon", transaction: { amount: "1" } })
      .expect(400);
  });

  await t.test("divergent ingests surface as a conflict via the API", async () => {
    const { app } = make();
    await request(app).post("/admin/tx-truth/ingest").send({ source: "horizon", transaction: horizonOp({ amount: "1" }) }).expect(202);
    await request(app).post("/admin/tx-truth/ingest").send({ source: "soroban", transaction: sorobanEv({ amount: "2" }) }).expect(202);
    const list = await request(app).get("/admin/tx-truth/conflicts").expect(200);
    assert.equal(list.body.data.conflicts.length, 1);
    const one = await request(app).get("/admin/tx-truth/conflicts/conflict-1").expect(200);
    assert.equal(one.body.data.fields[0].field, "amount");
    const stats = await request(app).get("/admin/tx-truth/stats").expect(200);
    assert.equal(stats.body.data.conflicts, 1);
  });

  await t.test("unknown conflict id is 404 for get and resolve; bad resolution and bad status are 400", async () => {
    const { app } = make();
    await request(app).get("/admin/tx-truth/conflicts/unknown").expect(404);
    await request(app).post("/admin/tx-truth/conflicts/unknown/resolve").send({ resolution: "horizon" }).expect(404);
    await request(app).post("/admin/tx-truth/conflicts/unknown/resolve").send({ resolution: "bogus" }).expect(400);
    await request(app).get("/admin/tx-truth/conflicts?status=bogus").expect(400);
  });
});
