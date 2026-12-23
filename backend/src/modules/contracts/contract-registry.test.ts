import assert from "node:assert/strict";
import test from "node:test";
import { ContractRegistry } from "./contract-registry.js";
import { createTestEnv } from "../../config/env.js";

const VALID_ID = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
const OTHER_ID = "C" + "B".repeat(55);

function makeRegistry(): ContractRegistry {
  return new ContractRegistry(createTestEnv({ contractId: OTHER_ID, contractIds: [OTHER_ID] }));
}

test("ContractRegistry.register: accepts a valid C... contract id", () => {
  const registry = makeRegistry();
  const result = registry.register(VALID_ID);
  assert.deepStrictEqual(result, { success: true });
});

test("ContractRegistry.register: rejects malformed ids with a message", () => {
  const malformed = [
    "",
    "C1",
    "G" + "A".repeat(55), // account id, not a contract
    "C" + "A".repeat(54), // too short
    "C" + "A".repeat(56), // too long
    "c" + "A".repeat(55), // lowercase prefix
    "C" + "a".repeat(55), // lowercase body
    "C" + "1".repeat(55), // invalid base32 digit
    ` ${VALID_ID}`,
  ];
  for (const id of malformed) {
    const registry = makeRegistry();
    const result = registry.register(id);
    assert.strictEqual(result.success, false, `expected ${JSON.stringify(id)} to be rejected`);
    assert.match(result.error ?? "", /Invalid contract id/);
    assert.strictEqual(registry.get(id), undefined);
    assert.strictEqual(registry.list().length, 1);
  }
});

test("ContractRegistry.register: rejects duplicate ids with a message", () => {
  const registry = makeRegistry();
  assert.strictEqual(registry.register(VALID_ID).success, true);
  const dup = registry.register(VALID_ID);
  assert.strictEqual(dup.success, false);
  assert.match(dup.error ?? "", /already registered/);
  assert.strictEqual(registry.list().filter((c) => c.id === VALID_ID).length, 1);
});

test("ContractRegistry.get: returns the contract after register", () => {
  const registry = makeRegistry();
  assert.strictEqual(registry.get(VALID_ID), undefined);
  registry.register(VALID_ID, "1.1.0");
  const info = registry.get(VALID_ID);
  assert.ok(info);
  assert.strictEqual(info.id, VALID_ID);
  assert.strictEqual(info.pollingStatus, "idle");
  assert.strictEqual(info.abiVersion, "1.1.0");
});
