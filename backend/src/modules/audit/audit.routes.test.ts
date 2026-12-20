import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import request from "supertest";

import { createAuditRouter } from "./audit.routes.js";
import {
  AuditService,
  MAX_FULL_AUDIT_ENTRIES,
  generateMerkleRoot,
} from "./audit.service.js";
import { AuditAction, type AuditEntry } from "./audit.types.js";

const RPC_URL = "https://secret-key.rpc.example.invalid/v1";

function makeEntries(count: number): AuditEntry[] {
  return Array.from({ length: count }, (_, i) => ({
    id: String(i),
    action: AuditAction.ProposalCreated,
    actor: "GABC",
    target: "1",
    timestamp: String(i),
    prev_hash: String(i),
    hash: String(i + 1),
    ledger: i,
  }));
}

function makeApp(service: AuditService) {
  const app = express();
  app.use("/audit", createAuditRouter(RPC_URL, (_req, _res, next) => next(), service));
  return app;
}

/** Service whose getAuditTrail serves `entries`, at most `pageCap` at a time. */
function pagedService(entries: AuditEntry[], total = entries.length, pageCap = Infinity) {
  const service = new AuditService(RPC_URL);
  service.getAuditTrail = async (_contractId, offset, limit) => ({
    data: entries.slice(offset, offset + Math.min(limit, pageCap)),
    total,
    offset,
    limit,
  });
  return service;
}

const entries = makeEntries(10_001);
const fullRoot = generateMerkleRoot(entries);

test("merkle-root covers all 10,001 entries", async () => {
  const res = await request(makeApp(pagedService(entries)))
    .get("/audit/merkle-root?contractId=C1")
    .expect(200);
  assert.equal(res.body.data.entryCount, 10_001);
  assert.equal(res.body.data.merkleRoot, fullRoot);
  assert.notEqual(fullRoot, generateMerkleRoot(entries.slice(0, 10_000)));
});

test("merkle-root is complete when the RPC caps pages below the requested size", async () => {
  const res = await request(makeApp(pagedService(entries, entries.length, 300)))
    .get("/audit/merkle-root?contractId=C1")
    .expect(200);
  assert.equal(res.body.data.merkleRoot, fullRoot);
});

test("merkle-proof works for the entry past 10,000", async () => {
  const res = await request(makeApp(pagedService(entries)))
    .get("/audit/merkle-proof/10000?contractId=C1")
    .expect(200);
  assert.equal(res.body.data.entryId, "10000");
  assert.equal(res.body.data.root, fullRoot);
  assert.equal(res.body.data.totalLeaves, 10_001);
});

test("merkle-proof returns 404 for an index beyond the entry count", async () => {
  const res = await request(makeApp(pagedService(entries)))
    .get("/audit/merkle-proof/10001?contractId=C1")
    .expect(404);
  assert.equal(res.body.error.code, "NOT_FOUND");
});

test("archive covers all 10,001 entries", async () => {
  const res = await request(makeApp(pagedService(entries)))
    .post("/audit/archive?contractId=C1")
    .expect(200);
  assert.equal(res.body.data.archivedCount, 10_001);
  assert.equal(res.body.data.merkleRoot, fullRoot);
});

test("a trail above the hard cap returns 409 instead of a truncated root", async () => {
  const res = await request(makeApp(pagedService(entries, MAX_FULL_AUDIT_ENTRIES + 1)))
    .get("/audit/merkle-root?contractId=C1")
    .expect(409);
  assert.equal(res.body.error.code, "CONFLICT");
});

test("a trail that ends before its reported total is an error, not a partial root", async () => {
  await request(makeApp(pagedService(makeEntries(5), 10)))
    .get("/audit/merkle-root?contractId=C1")
    .expect(500);
});

for (const [method, path] of [
  ["get", "/audit/merkle-root"],
  ["get", "/audit/merkle-proof/0"],
  ["post", "/audit/archive"],
] as const) {
  test(`${method} ${path}: 500 hides the RPC URL but logs it with the request id`, async (t) => {
    const logged: string[] = [];
    t.mock.method(console, "error", (...args: unknown[]) => {
      logged.push(args.map(String).join(" "));
    });
    const service = new AuditService(RPC_URL, async () => {
      throw new Error(`connect ECONNREFUSED ${RPC_URL}`);
    });
    const app = express();
    app.use((req, _res, next) => {
      (req as any).requestId = "req-123";
      next();
    });
    app.use(makeApp(service));

    const res = await request(app)[method](`${path}?contractId=C1`).expect(500);
    assert.equal(res.body.error.code, "INTERNAL_ERROR");
    assert.equal(res.body.error.message, "Internal server error");
    assert.ok(!res.text.includes(RPC_URL));
    assert.ok(!res.text.includes("ECONNREFUSED"));
    assert.ok(logged.some((l) => l.includes(RPC_URL) && l.includes("req-123")));
  });
}
