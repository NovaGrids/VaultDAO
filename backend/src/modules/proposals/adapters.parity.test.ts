/**
 * Runs one suite against the SQLite and memory proposal adapters.
 *
 * The adapters expose different record shapes (sync rows vs. async activity
 * records), so each is wrapped in a small harness that takes the same fixtures
 * and reports results as fixture keys.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { InMemoryProposalActivityAdapter } from "./adapters/in-memory-adapter.js";
import { MemoryProposalPersistence } from "./adapters/memory.adapter.js";
import { SqliteProposalActivityAdapter } from "./adapters/sqlite-adapter.js";
import {
  ProposalActivityType,
  type ProposalActivityRecord,
  type SyncProposalActivityPersistence,
} from "./types.js";

interface Fixture {
  key: string;
  proposalId: string;
  contractId: string;
  txHash: string;
  timestamp: number;
}

interface Summary {
  proposalId: string;
  contractId: string;
  totalEvents: number;
  lastEventAt: number;
}

interface Harness {
  save(fixture: Fixture): Promise<void>;
  saveBatch(fixtures: Fixture[]): Promise<void>;
  byProposal(proposalId: string): Promise<string[]>;
  byContract(contractId: string): Promise<string[]>;
  byTx(contractId: string, txHash: string): Promise<string[]>;
  summary(proposalId: string): Promise<Summary | null>;
  close(): void;
}

function syncHarness(
  adapter: SyncProposalActivityPersistence & { close?: () => void },
): Harness {
  const toRow = ({ key, ...rest }: Fixture) => ({
    ...rest,
    activityType: "vote_cast",
    data: { key },
  });
  const keys = (rows: { data?: Record<string, unknown> }[]) =>
    rows.map((row) => String(row.data?.key));
  return {
    save: async (f) => void adapter.save(toRow(f)),
    saveBatch: async (fs) => void adapter.saveBatch(fs.map(toRow)),
    byProposal: async (id) => keys(adapter.getByProposalId(id)),
    byContract: async (id) => keys(adapter.getByContractId(id)),
    byTx: async (id, tx) => keys(adapter.getByTransactionHash!(id, tx)),
    summary: async (id) => {
      const s = adapter.getSummary(id);
      return (
        s && {
          proposalId: s.proposalId,
          contractId: s.contractId,
          totalEvents: s.totalEvents,
          lastEventAt: s.lastEventAt,
        }
      );
    },
    close: () => adapter.close?.(),
  };
}

function memoryHarness(): Harness {
  const adapter = new MemoryProposalPersistence();
  const toRecord = (f: Fixture): ProposalActivityRecord => {
    const timestamp = new Date(f.timestamp).toISOString();
    return {
      activityId: f.key,
      proposalId: f.proposalId,
      type: ProposalActivityType.VETOED,
      timestamp,
      metadata: {
        id: f.key,
        contractId: f.contractId,
        ledger: 1,
        ledgerClosedAt: timestamp,
        transactionHash: f.txHash,
        eventIndex: 0,
      },
      data: { activityType: ProposalActivityType.VETOED, vetoer: "GABC" },
    };
  };
  const keys = (records: ProposalActivityRecord[]) =>
    records.map((record) => record.activityId);
  return {
    save: (f) => adapter.save(toRecord(f)),
    saveBatch: (fs) => adapter.saveBatch(fs.map(toRecord)),
    byProposal: async (id) => keys(await adapter.getByProposalId(id)),
    byContract: async (id) => keys(await adapter.getByContractId(id)),
    byTx: async (id, tx) => keys(await adapter.getByTransactionHash(id, tx)),
    summary: async (id) => {
      const s = await adapter.getSummary(id);
      return (
        s && {
          proposalId: s.proposalId,
          contractId: s.contractId,
          totalEvents: s.totalEvents,
          lastEventAt: Date.parse(s.lastActivityAt),
        }
      );
    },
    close: () => {},
  };
}

const row = (
  key: string,
  proposalId: string,
  contractId: string,
  txHash: string,
  timestamp: number,
): Fixture => ({ key, proposalId, contractId, txHash, timestamp });

// Out of order, with timestamp ties both within and across proposals.
const FIXTURES: Fixture[] = [
  row("a", "p1", "c1", "t1", 3000),
  row("b", "p2", "c1", "t1", 1000),
  row("c", "p1", "c1", "t2", 1000),
  row("d", "p3", "c2", "t1", 2000),
  row("e", "p2", "c1", "t1", 3000),
  row("f", "p1", "c1", "t1", 3000),
  row("g", "p1", "c1", "t1", 2000),
];

const HARNESSES: [string, () => Harness][] = [
  ["sqlite-adapter", () => syncHarness(new SqliteProposalActivityAdapter(":memory:"))],
  ["memory.adapter", memoryHarness],
  ["in-memory-adapter", () => syncHarness(new InMemoryProposalActivityAdapter())],
];

for (const [name, create] of HARNESSES) {
  describe(`proposal adapter parity: ${name}`, () => {
    const check = (title: string, run: (h: Harness) => Promise<void>) =>
      it(title, async () => {
        const harness = create();
        try {
          await harness.saveBatch(FIXTURES);
          await run(harness);
        } finally {
          harness.close();
        }
      });

    check("filters by proposal, oldest first, ties in insertion order", async (h) => {
      assert.deepEqual(await h.byProposal("p1"), ["c", "g", "a", "f"]);
      assert.deepEqual(await h.byProposal("p2"), ["b", "e"]);
    });

    check("filters by contract across proposals in the same order", async (h) => {
      assert.deepEqual(await h.byContract("c1"), ["b", "c", "g", "a", "e", "f"]);
      assert.deepEqual(await h.byContract("c2"), ["d"]);
    });

    check("filters by contract and transaction hash", async (h) => {
      assert.deepEqual(await h.byTx("c1", "t1"), ["b", "g", "a", "e", "f"]);
      assert.deepEqual(await h.byTx("c2", "t1"), ["d"]);
      assert.deepEqual(await h.byTx("c2", "t2"), []);
    });

    // Adapters return full lists; callers page by slicing them.
    check("yields identical pages when results are sliced", async (h) => {
      const pages: string[][] = [];
      for (let offset = 0; offset < 8; offset += 4) {
        pages.push((await h.byContract("c1")).slice(offset, offset + 4));
      }
      assert.deepEqual(pages, [["b", "c", "g", "a"], ["e", "f"]]);
    });

    check("places a late save chronologically", async (h) => {
      await h.save(row("h", "p1", "c1", "t3", 1500));
      assert.deepEqual(await h.byProposal("p1"), ["c", "h", "g", "a", "f"]);
    });

    check("summarises a proposal", async (h) => {
      assert.deepEqual(await h.summary("p1"), {
        proposalId: "p1",
        contractId: "c1",
        totalEvents: 4,
        lastEventAt: 3000,
      });
    });

    check("returns empty results for unknown keys", async (h) => {
      assert.deepEqual(await h.byProposal("nope"), []);
      assert.deepEqual(await h.byContract("nope"), []);
      assert.equal(await h.summary("nope"), null);
    });
  });
}
