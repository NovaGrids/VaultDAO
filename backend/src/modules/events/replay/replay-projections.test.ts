import assert from "node:assert/strict";
import { test } from "node:test";

import { InMemoryStorageAdapter } from "../../../shared/storage/storage.adapter.js";
import { EventNormalizer } from "../normalizers/index.js";
import type { NormalizedEvent } from "../types.js";
import type { ContractEvent } from "../events.types.js";
import {
  ReplayProjectionWriter,
  isAlreadyApplied,
  type ProposalProjection,
  type RecurringProjection,
} from "./replay-projections.js";
import {
  FIXTURE_CONTRACT_ID,
  FIXTURE_EVENTS,
  createPagedRpc,
} from "./fixtures/replay-event-pages.js";

function setup(dryRun = false) {
  const proposals = new InMemoryStorageAdapter<ProposalProjection>();
  const recurring = new InMemoryStorageAdapter<RecurringProjection>();
  const writer = new ReplayProjectionWriter({ proposals, recurring, dryRun });
  return { proposals, recurring, writer };
}

const normalize = (events: readonly ContractEvent[]): NormalizedEvent[] =>
  events.map((e) => EventNormalizer.normalize(e));

async function fixturePages(limit = 4): Promise<ContractEvent[][]> {
  const rpc = createPagedRpc();
  const pages: ContractEvent[][] = [];
  let page = await rpc.getContractEvents({ startLedger: 100, pagination: { limit } });
  while (page.length > 0) {
    pages.push(page);
    page = await rpc.getContractEvents({ pagination: { limit, cursor: page[page.length - 1]!.id } });
  }
  return pages;
}

async function assertFixtureState(
  proposals: InMemoryStorageAdapter<ProposalProjection>,
  recurring: InMemoryStorageAdapter<RecurringProjection>,
) {
  const p1 = await proposals.getById(`${FIXTURE_CONTRACT_ID}:1`);
  const p2 = await proposals.getById(`${FIXTURE_CONTRACT_ID}:2`);
  const p3 = await proposals.getById(`${FIXTURE_CONTRACT_ID}:3`);
  assert.ok(p1 && p2 && p3);
  assert.equal(p1.status, "executed");
  assert.equal(p1.createdLedger, 100);
  assert.equal(p1.executedLedger, 118);
  assert.equal(p1.updatedLedger, 118);
  assert.equal(p2.status, "cancelled");
  assert.equal(p2.createdLedger, 121);
  assert.equal(p3.status, "approved");
  assert.equal(p3.createdLedger, 155);
  assert.equal(p3.updatedLedger, 159);

  const r7 = await recurring.getById(`${FIXTURE_CONTRACT_ID}:7`);
  assert.ok(r7);
  assert.equal(r7.status, "active");
  assert.equal(r7.executions, 2);
  assert.equal(r7.updatedLedger, 150);
}

test("projects the fixture pages into proposal and recurring state", async () => {
  const { proposals, recurring, writer } = setup();
  const pages = await fixturePages(4);
  assert.ok(pages.length > 1, "fixture spans several pages");
  for (const page of pages) await writer.applyBatch(normalize(page));

  await assertFixtureState(proposals, recurring);
  const summary = writer.summary();
  assert.equal(summary.proposal.skipped, 0);
  assert.equal(summary.recurring.applied, 4);
  assert.equal(summary.recurring.skipped, 0);
  assert.equal(summary.proposal.applied + summary.recurring.applied + summary.ignored, FIXTURE_EVENTS.length);
});

test("replaying the same pages again is idempotent (duplicates skipped)", async () => {
  const { proposals, recurring, writer } = setup();
  const events = normalize(FIXTURE_EVENTS);
  await writer.applyBatch(events);
  const first = writer.summary();
  const results = await writer.applyBatch(events);

  for (const r of results) assert.notEqual(r.outcome, "applied");
  const second = writer.summary();
  assert.equal(second.proposal.applied, first.proposal.applied);
  assert.equal(second.recurring.applied, first.recurring.applied);
  assert.equal(second.proposal.skipped, first.proposal.applied);
  assert.equal(second.recurring.skipped, first.recurring.applied);
  await assertFixtureState(proposals, recurring);
});

test("duplicate event within a batch is applied once", async () => {
  const { recurring, writer } = setup();
  const exec = normalize([FIXTURE_EVENTS.find((e) => e.id === "110-0-0")!])[0]!;
  const results = await writer.applyBatch([exec, exec]);
  assert.deepEqual(results.map((r) => r.outcome), ["applied", "skipped"]);
  const r7 = await recurring.getById(`${FIXTURE_CONTRACT_ID}:7`);
  assert.equal(r7?.executions, 1);
});

test("out-of-order events older than the row position are skipped", async () => {
  const { proposals, writer } = setup();
  const byId = new Map(normalize(FIXTURE_EVENTS).map((e) => [e.metadata.id, e]));
  // Apply execute (ledger 118) before the earlier approvals (105, 112)
  await writer.apply(byId.get("100-0-0")!);
  await writer.apply(byId.get("118-1-0")!);
  const late = await writer.applyBatch([byId.get("105-0-0")!, byId.get("112-0-0")!]);
  assert.deepEqual(late.map((r) => r.outcome), ["skipped", "skipped"]);

  const p1 = await proposals.getById(`${FIXTURE_CONTRACT_ID}:1`);
  assert.equal(p1?.status, "executed");
  assert.equal(p1?.updatedLedger, 118);
});

test("terminal proposal state does not regress on later non-terminal events", async () => {
  const { proposals, writer } = setup();
  const events = normalize([
    FIXTURE_EVENTS.find((e) => e.id === "121-0-0")!,
    FIXTURE_EVENTS.find((e) => e.id === "134-0-0")!,
    {
      ...FIXTURE_EVENTS.find((e) => e.id === "121-0-1")!,
      id: "140-0-0",
      ledger: 140,
      ledgerClosedAt: new Date(Date.UTC(2026, 0, 1, 0, 0, 140)).toISOString(),
    },
  ]);
  const results = await writer.applyBatch(events);
  assert.equal(results[2]!.outcome, "applied");
  const p2 = await proposals.getById(`${FIXTURE_CONTRACT_ID}:2`);
  assert.equal(p2?.status, "cancelled");
});

test("unknown event types are ignored safely", async () => {
  const { proposals, recurring, writer } = setup();
  const unknown = normalize([FIXTURE_EVENTS.find((e) => e.id === "121-2-0")!])[0]!;
  const result = await writer.apply(unknown);
  assert.deepEqual(result, { projection: null, outcome: "ignored" });

  const bogus = { ...unknown, type: "totally_made_up" } as unknown as NormalizedEvent;
  assert.deepEqual(await writer.apply(bogus), { projection: null, outcome: "ignored" });

  assert.equal(writer.summary().ignored, 2);
  assert.equal((await proposals.getAll?.())?.length ?? 0, 0);
  assert.equal((await recurring.getAll?.())?.length ?? 0, 0);
});

test("dry run records writes without touching the stores", async () => {
  const { proposals, recurring, writer } = setup(true);
  await writer.applyBatch(normalize(FIXTURE_EVENTS));
  assert.equal(await proposals.getById(`${FIXTURE_CONTRACT_ID}:1`), null);
  assert.equal(await recurring.getById(`${FIXTURE_CONTRACT_ID}:7`), null);
  const writes = writer.getWrites();
  const s = writer.summary();
  assert.equal(writes.length, s.proposal.applied + s.recurring.applied);
  const lastP1 = [...writes].reverse().find((w) => w.key === `${FIXTURE_CONTRACT_ID}:1`);
  assert.equal((lastP1?.record as ProposalProjection).status, "executed");
});

test("isAlreadyApplied compares positions and tie-breaks on event id", () => {
  const row = {
    lastPosition: { ledger: 10, txIndex: 1, eventIndex: 2 },
    lastEventIds: ["a"],
    lastEventId: "a",
    updatedLedger: 10,
  } as any;
  assert.equal(isAlreadyApplied(null, { ledger: 1, txIndex: 0, eventIndex: 0 } as any, "x"), false);
  assert.equal(isAlreadyApplied(row, { ledger: 9, txIndex: 9, eventIndex: 9 } as any, "x"), true);
  assert.equal(isAlreadyApplied(row, { ledger: 10, txIndex: 1, eventIndex: 1 } as any, "x"), true);
  assert.equal(isAlreadyApplied(row, { ledger: 10, txIndex: 1, eventIndex: 2 } as any, "a"), true);
  assert.equal(isAlreadyApplied(row, { ledger: 10, txIndex: 1, eventIndex: 2 } as any, "b"), false);
  assert.equal(isAlreadyApplied(row, { ledger: 10, txIndex: 2, eventIndex: 0 } as any, "x"), false);
});
