import assert from "node:assert/strict";
import { test, describe } from "node:test";
import express from "express";
import request from "supertest";

import {
  CanonicalTransactionError,
  normalizeHorizonTransaction,
  normalizeSorobanEvent,
} from "./canonical-tx.js";
import { TxTruthService } from "./tx-truth.service.js";
import { createTxTruthAdminRouter } from "./tx-truth.routes.js";
import type { HorizonRawTransaction, SorobanRawEvent } from "./tx-truth.types.js";

const HASH = "3389e9f0f1a65f19736cacf544c2e825313e8447f569233bb8db39aa607c8889";
const RECIPIENT = "GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H";
const VAULT = "CCJZ5DGASBWQXR5MPFCJXMBI333XE5U3FSJTNQU7RIKE3P5GN2K2WYD5";
const USDC = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";

const horizonOp = (o: Partial<HorizonRawTransaction> = {}): HorizonRawTransaction => ({
  id: "219902325555200001",
  transactionHash: HASH,
  ledger: 51234,
  createdAt: "2026-03-25T14:00:00Z",
  successful: true,
  memoType: "text",
  memo: "payroll-march",
  amount: "1000",
  asset: USDC,
  to: RECIPIENT,
  operationType: "payment",
  ...o,
});

const sorobanEv = (o: Partial<SorobanRawEvent> = {}): SorobanRawEvent => ({
  transactionHash: HASH,
  ledger: 51234,
  timestamp: "2026-03-25T14:00:00Z",
  contractId: VAULT,
  fn: "execute_proposal",
  to: RECIPIENT,
  amount: "1000",
  memo: "payroll-march",
  successful: true,
  proposalId: 7,
  ...o,
});

/** Same keys, reversed insertion order. */
function reversed<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).reverse()) as T;
}

describe("canonical-tx", () => {
  describe("equivalent inputs produce identical canonical output", () => {
    test("field order does not matter", () => {
      assert.deepStrictEqual(
        normalizeHorizonTransaction(reversed(horizonOp())),
        normalizeHorizonTransaction(horizonOp()),
      );
      assert.deepStrictEqual(
        normalizeSorobanEvent(reversed(sorobanEv())),
        normalizeSorobanEvent(sorobanEv()),
      );
    });

    test("canonical output is deterministic across calls", () => {
      const a = normalizeSorobanEvent(sorobanEv());
      const b = normalizeSorobanEvent(sorobanEv());
      assert.deepStrictEqual(a, b);
      assert.strictEqual(JSON.stringify(a), JSON.stringify(b));
    });

    test("surrounding whitespace in hash and amount is ignored", () => {
      const base = normalizeHorizonTransaction(horizonOp())!;
      const padded = normalizeHorizonTransaction(
        horizonOp({ transactionHash: `  ${HASH}\n`, amount: " 1000\t" }),
      )!;
      assert.deepStrictEqual(padded, base);
    });

    test("hex hash casing is ignored", () => {
      const lower = normalizeSorobanEvent(sorobanEv())!;
      const upper = normalizeSorobanEvent(sorobanEv({ transactionHash: HASH.toUpperCase() }))!;
      assert.strictEqual(upper.transactionHash, HASH);
      assert.deepStrictEqual(upper, lower);
    });

    test("txHash and id fallbacks resolve to the same hash", () => {
      const viaTransactionHash = normalizeSorobanEvent(sorobanEv())!;
      const viaTxHash = normalizeSorobanEvent(
        sorobanEv({ transactionHash: undefined, txHash: HASH }),
      )!;
      assert.deepStrictEqual(viaTxHash, viaTransactionHash);

      const horizonViaTxHash = normalizeHorizonTransaction(
        horizonOp({ transactionHash: undefined, txHash: HASH }),
      )!;
      assert.strictEqual(horizonViaTxHash.transactionHash, HASH);
    });

    test("equivalent amount encodings collapse to one decimal string", () => {
      const encodings: Array<string | number | bigint> = [
        "1000",
        1000,
        1000n,
        "+1000",
        "01000",
        "1000.0",
        "1000.0000000",
      ];
      for (const amount of encodings) {
        const c = normalizeSorobanEvent(
          sorobanEv({ amount: amount as unknown as SorobanRawEvent["amount"] }),
        )!;
        assert.strictEqual(c.amount, "1000", `amount ${String(amount)}`);
      }
      assert.strictEqual(normalizeSorobanEvent(sorobanEv({ amount: "0012.5000" }))!.amount, "12.5");
      assert.strictEqual(normalizeSorobanEvent(sorobanEv({ amount: "-0" }))!.amount, "0");
      assert.strictEqual(normalizeSorobanEvent(sorobanEv({ amount: "000" }))!.amount, "0");
    });

    test("i128 amounts keep full precision", () => {
      const big = "170141183460469231731687303715884105727";
      assert.strictEqual(normalizeSorobanEvent(sorobanEv({ amount: big }))!.amount, big);
      assert.strictEqual(
        normalizeSorobanEvent(sorobanEv({ amount: BigInt(big) as unknown as string }))!.amount,
        big,
      );
    });

    test("absent amount and memo encodings are equivalent", () => {
      for (const amount of [undefined, ""]) {
        assert.strictEqual(normalizeSorobanEvent(sorobanEv({ amount }))!.amount, "0");
      }
      for (const memo of [undefined, null, ""]) {
        assert.strictEqual(normalizeHorizonTransaction(horizonOp({ memo }))!.memo, null);
      }
    });

    test("proposalId as string or number is the same", () => {
      assert.strictEqual(normalizeSorobanEvent(sorobanEv({ proposalId: "7" }))!.proposalId, 7);
      assert.strictEqual(normalizeSorobanEvent(sorobanEv({ proposalId: 7 }))!.proposalId, 7);
    });

    test("operation type casing does not change the kind", () => {
      assert.strictEqual(
        normalizeHorizonTransaction(horizonOp({ operationType: "PAYMENT" }))!.operationKind,
        normalizeHorizonTransaction(horizonOp({ operationType: "payment" }))!.operationKind,
      );
    });
  });

  describe("meaningful changes change the canonical output", () => {
    const base = normalizeHorizonTransaction(horizonOp())!;
    const changes: Array<[string, Partial<HorizonRawTransaction>, keyof typeof base]> = [
      ["amount", { amount: "1001" }, "amount"],
      ["amount sub-unit", { amount: "1000.0000001" }, "amount"],
      ["amount sign", { amount: "-1000" }, "amount"],
      ["destination", { to: "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7" }, "counterparty"],
      ["memo", { memo: "payroll-april" }, "memo"],
      ["memo whitespace", { memo: "payroll-march " }, "memo"],
      ["asset", { asset: "native" }, "asset"],
      ["success bit", { successful: false }, "successful"],
      ["hash", { transactionHash: "b".repeat(64) }, "transactionHash"],
      ["ledger", { ledger: 51235 }, "ledger"],
      ["operation kind", { operationType: "invoke_host_function" }, "operationKind"],
    ];

    for (const [label, change, field] of changes) {
      test(`${label} changes ${field}`, () => {
        const changed = normalizeHorizonTransaction(horizonOp(change))!;
        assert.notDeepStrictEqual(changed, base);
        assert.notStrictEqual(changed[field], base[field]);
      });
    }

    test("soroban amount, destination, memo, asset and proposal changes are visible", () => {
      const sBase = normalizeSorobanEvent(sorobanEv())!;
      assert.notStrictEqual(normalizeSorobanEvent(sorobanEv({ amount: 999 }))!.amount, sBase.amount);
      assert.notStrictEqual(
        normalizeSorobanEvent(sorobanEv({ to: VAULT }))!.counterparty,
        sBase.counterparty,
      );
      assert.notStrictEqual(normalizeSorobanEvent(sorobanEv({ memo: "x" }))!.memo, sBase.memo);
      assert.notStrictEqual(
        normalizeSorobanEvent(sorobanEv({ contractId: USDC }))!.asset,
        sBase.asset,
      );
      assert.notStrictEqual(
        normalizeSorobanEvent(sorobanEv({ proposalId: 8 }))!.proposalId,
        sBase.proposalId,
      );
    });
  });

  describe("malformed input is rejected with a clear error", () => {
    test("non-numeric amounts throw CanonicalTransactionError naming the field", () => {
      for (const amount of ["abc", "1,000", "1e3", "10 00", "0x10", ".5", "5.", "NaN"]) {
        assert.throws(
          () => normalizeHorizonTransaction(horizonOp({ amount })),
          (err: unknown) =>
            err instanceof CanonicalTransactionError &&
            err.source === "horizon" &&
            err.field === "amount" &&
            err.message.includes(`"${amount.trim()}"`) &&
            err.message.startsWith("Invalid horizon transaction:"),
          `amount ${amount}`,
        );
      }
    });

    test("non-finite or non-scalar amounts are rejected", () => {
      for (const amount of [Number.NaN, Number.POSITIVE_INFINITY, {}, [], true]) {
        assert.throws(
          () => normalizeSorobanEvent(sorobanEv({ amount: amount as unknown as string })),
          { name: "CanonicalTransactionError", field: "amount", source: "soroban" },
        );
      }
    });

    test("invalid ledgers are rejected", () => {
      for (const ledger of [-1, 1.5, Number.NaN, "abc" as unknown as number]) {
        assert.throws(
          () => normalizeSorobanEvent(sorobanEv({ ledger })),
          { name: "CanonicalTransactionError", field: "ledger" },
          `ledger ${String(ledger)}`,
        );
      }
    });

    test("invalid proposal ids are rejected", () => {
      for (const proposalId of ["seven", "", -1, 1.5]) {
        assert.throws(
          () => normalizeSorobanEvent(sorobanEv({ proposalId })),
          { name: "CanonicalTransactionError", field: "proposalId" },
          `proposalId ${String(proposalId)}`,
        );
      }
    });

    test("non-object input is rejected", () => {
      for (const raw of [null, undefined, "tx", 42, []]) {
        assert.throws(
          () => normalizeHorizonTransaction(raw as unknown as HorizonRawTransaction),
          { name: "CanonicalTransactionError", field: "transaction" },
        );
        assert.throws(
          () => normalizeSorobanEvent(raw as unknown as SorobanRawEvent),
          { name: "CanonicalTransactionError", field: "transaction" },
        );
      }
    });

    test("a record without a hash is skipped (null), not an error", () => {
      assert.strictEqual(normalizeHorizonTransaction(horizonOp({ transactionHash: undefined, id: undefined })), null);
      assert.strictEqual(normalizeSorobanEvent(sorobanEv({ transactionHash: " " })), null);
    });

    test("the ingest route answers 400 with the error message", async () => {
      const app = express();
      app.use(express.json());
      app.use("/admin/tx-truth", createTxTruthAdminRouter(new TxTruthService()));

      const res = await request(app)
        .post("/admin/tx-truth/ingest")
        .send({ source: "soroban", transaction: sorobanEv({ amount: "lots" }) })
        .expect(400);

      assert.match(JSON.stringify(res.body), /Invalid soroban transaction: amount \\"lots\\" is not a decimal number/);
    });
  });
});
