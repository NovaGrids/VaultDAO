import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import request from "supertest";
import { TxTruthService } from "./tx-truth.service.js";
import { createTxTruthAdminRouter } from "./tx-truth.routes.js";
import type { HorizonRawTransaction } from "./tx-truth.types.js";

const HASH = "a".repeat(64);
const UNKNOWN_HASH = "b".repeat(64);
const SECRET = "connection refused: postgres://admin:hunter2@10.0.0.5/vault";

const horizonOp = (o: Partial<HorizonRawTransaction> = {}): HorizonRawTransaction => ({
  transactionHash: HASH,
  ledger: 100,
  createdAt: "2026-01-01T00:00:00Z",
  successful: true,
  amount: "1000",
  memo: "m",
  operationType: "payment",
  ...o,
});

function appFor(service: TxTruthService): express.Express {
  const app = express();
  app.use(express.json());
  app.use("/admin/tx-truth", createTxTruthAdminRouter(service));
  return app;
}

/** A service whose every method throws an error carrying internal details. */
function throwingService(): TxTruthService {
  const fail = () => {
    throw new Error(SECRET);
  };
  return {
    listConflicts: fail,
    getConflict: fail,
    resolveConflict: fail,
    ingestHorizon: fail,
    ingestSoroban: fail,
    getStats: fail,
    getCanonicalTransaction: fail,
  } as unknown as TxTruthService;
}

function assertErrorBody(
  body: unknown,
  code: string,
  messagePrefix: string,
): void {
  const b = body as {
    success: unknown;
    error: { code: unknown; message: unknown };
    meta: { requestId: unknown; timestamp: unknown };
  };
  assert.equal(b.success, false);
  assert.equal(b.error.code, code);
  assert.equal(typeof b.error.message, "string");
  assert.ok(
    (b.error.message as string).startsWith(messagePrefix),
    `expected message to start with "${messagePrefix}", got "${String(b.error.message)}"`,
  );
  assert.equal(typeof b.meta.requestId, "string");
  assert.equal(typeof b.meta.timestamp, "string");
  assert.ok(!Number.isNaN(Date.parse(b.meta.timestamp as string)));
}

test("tx-truth routes: request validation (400)", async (t) => {
  const app = appFor(new TxTruthService());

  for (const bad of ["not-a-hash", "a".repeat(63), "a".repeat(65), "z".repeat(64)]) {
    await t.test(`invalid transaction hash "${bad.slice(0, 12)}…" is rejected`, async () => {
      const res = await request(app)
        .get(`/admin/tx-truth/transactions/${bad}`)
        .expect(400)
        .expect("Content-Type", /application\/json/);
      assert.deepEqual(res.body.error, {
        message: "Bad Request: hash must be a 64-character hex transaction hash",
        code: "VALIDATION_ERROR",
      });
      assertErrorBody(res.body, "VALIDATION_ERROR", "Bad Request:");
    });
  }

  await t.test("invalid status query param is rejected", async () => {
    const res = await request(app).get("/admin/tx-truth/conflicts?status=bogus").expect(400);
    assert.deepEqual(res.body.error, {
      message: "Bad Request: status must be 'unresolved' or 'resolved'",
      code: "VALIDATION_ERROR",
    });
    assertErrorBody(res.body, "VALIDATION_ERROR", "Bad Request:");
  });

  for (const limit of ["abc", "0", "-5", "1.5", ""]) {
    await t.test(`invalid limit query param "${limit}" is rejected`, async () => {
      const res = await request(app)
        .get(`/admin/tx-truth/conflicts?limit=${encodeURIComponent(limit)}`)
        .expect(400);
      assert.deepEqual(res.body.error, {
        message: "Bad Request: limit must be a positive integer",
        code: "VALIDATION_ERROR",
      });
    });
  }

  await t.test("valid status and limit are accepted", async () => {
    const res = await request(app)
      .get("/admin/tx-truth/conflicts?status=resolved&limit=10")
      .expect(200);
    assert.deepEqual(res.body, { success: true, data: { status: "resolved", conflicts: [] } });
  });

  await t.test("ingest without a transaction hash is rejected", async () => {
    const res = await request(app)
      .post("/admin/tx-truth/ingest")
      .send({ source: "horizon", transaction: { amount: "1" } })
      .expect(400);
    assert.deepEqual(res.body.error, {
      message: "Bad Request: transaction is missing a transaction hash",
      code: "VALIDATION_ERROR",
    });
  });

  await t.test("ingest with an invalid source or missing transaction is rejected", async () => {
    const badSource = await request(app)
      .post("/admin/tx-truth/ingest")
      .send({ source: "ethereum", transaction: horizonOp() })
      .expect(400);
    assert.equal(badSource.body.error.message, "Bad Request: source must be 'horizon' or 'soroban'");
    const missing = await request(app)
      .post("/admin/tx-truth/ingest")
      .send({ source: "horizon", transaction: "nope" })
      .expect(400);
    assert.equal(missing.body.error.message, "Bad Request: transaction object is required");
  });

  await t.test("resolve with an invalid resolution is rejected", async () => {
    const res = await request(app)
      .post("/admin/tx-truth/conflicts/conflict-1/resolve")
      .send({ resolution: "both" })
      .expect(400);
    assert.equal(res.body.error.message, "Bad Request: resolution must be 'horizon' or 'soroban'");
  });
});

test("tx-truth routes: unknown resources (404)", async (t) => {
  const service = new TxTruthService();
  service.ingestHorizon(horizonOp());
  const app = appFor(service);

  await t.test("unknown transaction hash returns 404", async () => {
    const res = await request(app).get(`/admin/tx-truth/transactions/${UNKNOWN_HASH}`).expect(404);
    assert.deepEqual(res.body.error, {
      message: "Not Found: unknown transaction hash",
      code: "NOT_FOUND",
    });
    assertErrorBody(res.body, "NOT_FOUND", "Not Found:");
  });

  await t.test("known transaction hash returns its canonical view", async () => {
    const res = await request(app).get(`/admin/tx-truth/transactions/${HASH}`).expect(200);
    assert.equal(res.body.success, true);
    assert.equal(res.body.data.transactionHash, HASH);
    assert.equal(res.body.data.source, "horizon");
  });

  await t.test("unknown conflict id returns 404 for get and resolve", async () => {
    const get = await request(app).get("/admin/tx-truth/conflicts/conflict-999").expect(404);
    assertErrorBody(get.body, "NOT_FOUND", "Not Found:");
    const resolve = await request(app)
      .post("/admin/tx-truth/conflicts/conflict-999/resolve")
      .send({ resolution: "horizon" })
      .expect(404);
    assertErrorBody(resolve.body, "NOT_FOUND", "Not Found:");
  });
});

test("tx-truth routes: service errors (500) do not leak internals", async (t) => {
  const app = appFor(throwingService());

  const cases: Array<[string, () => request.Test]> = [
    ["GET /conflicts", () => request(app).get("/admin/tx-truth/conflicts")],
    ["GET /conflicts/:id", () => request(app).get("/admin/tx-truth/conflicts/conflict-1")],
    [
      "POST /conflicts/:id/resolve",
      () => request(app).post("/admin/tx-truth/conflicts/conflict-1/resolve").send({ resolution: "horizon" }),
    ],
    [
      "POST /ingest",
      () => request(app).post("/admin/tx-truth/ingest").send({ source: "horizon", transaction: horizonOp() }),
    ],
    ["GET /stats", () => request(app).get("/admin/tx-truth/stats")],
    ["GET /transactions/:hash", () => request(app).get(`/admin/tx-truth/transactions/${HASH}`)],
  ];

  for (const [name, send] of cases) {
    await t.test(`${name} returns a generic 500`, async () => {
      const res = await send().expect(500).expect("Content-Type", /application\/json/);
      assert.deepEqual(res.body.error, {
        message: "Internal Server Error",
        code: "INTERNAL_ERROR",
      });
      assertErrorBody(res.body, "INTERNAL_ERROR", "Internal Server Error");
      assert.ok(!res.text.includes("hunter2"), "response must not leak internal error details");
      assert.ok(!res.text.includes(SECRET));
      assert.equal(res.body.error.details, undefined);
      assert.equal(res.body.stack, undefined);
    });
  }
});
