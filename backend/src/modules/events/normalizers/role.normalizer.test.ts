import assert from "node:assert/strict";
import { test, describe } from "node:test";

import type { ContractEvent } from "../events.types.js";
import { EventNormalizer } from "./index.js";
import { KNOWN_ROLE_VALUES, RoleNormalizer } from "./role.normalizer.js";
import { EventType } from "../types.js";
import { SnapshotService } from "../../snapshots/snapshot.service.js";
import { MemorySnapshotAdapter } from "../../snapshots/adapters/memory.adapter.js";

// Values as produced by `scValToNative` on the contract's event payloads:
// `Address` -> StrKey string, `u32` -> number.
const ADMIN = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";
const SIGNER = "GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H";
const CONTRACT_ID = "CCJZ5DGASBWQXR5MPFCJXMBI333XE5U3FSJTNQU7RIKE3P5GN2K2WYD5";

// Contract `Role` enum (contracts/vault/src/types.rs).
const OBSERVER = 0;
const MEMBER = 1;
const TREASURER = 2;
const ADMIN_ROLE = 3;

const baseMeta = {
  contractId: CONTRACT_ID,
  ledger: 51234,
  ledgerClosedAt: "2026-03-25T14:00:00Z",
};

function roleAssigned(value: unknown, id = "evt-role-001"): ContractEvent {
  return { ...baseMeta, id, topic: ["role_assigned"], value };
}

function signerEvent(
  topic: "signer_added" | "signer_removed",
  value: unknown,
  id = "evt-signer-001",
): ContractEvent {
  return { ...baseMeta, id, topic: [topic], value };
}

describe("RoleNormalizer", () => {
  describe("role_assigned", () => {
    test("normalizes a grant (Member -> Treasurer) through the dispatcher", () => {
      const normalized = EventNormalizer.normalize(roleAssigned([SIGNER, TREASURER]));

      assert.strictEqual(normalized.type, EventType.ROLE_ASSIGNED);
      assert.deepStrictEqual(normalized.data, { address: SIGNER, role: TREASURER });
    });

    test("normalizes a revoke (Treasurer -> Member)", () => {
      const normalized = RoleNormalizer.normalizeRoleAssigned(roleAssigned([SIGNER, MEMBER]));

      assert.strictEqual(normalized.type, EventType.ROLE_ASSIGNED);
      assert.deepStrictEqual(normalized.data, { address: SIGNER, role: MEMBER });
    });

    test("normalizes a role change to Admin and down to Observer", () => {
      const promoted = RoleNormalizer.normalizeRoleAssigned(
        roleAssigned([SIGNER, ADMIN_ROLE], "evt-role-002"),
      );
      const demoted = RoleNormalizer.normalizeRoleAssigned(
        roleAssigned([SIGNER, OBSERVER], "evt-role-003"),
      );

      assert.strictEqual(promoted.data.role, ADMIN_ROLE);
      assert.strictEqual(demoted.data.role, OBSERVER);
      assert.strictEqual(promoted.data.address, demoted.data.address);
    });

    test("accepts a u32 role decoded as bigint", () => {
      const normalized = RoleNormalizer.normalizeRoleAssigned(roleAssigned([SIGNER, 2n]));

      assert.strictEqual(normalized.data.role, TREASURER);
      assert.strictEqual(typeof normalized.data.role, "number");
    });

    test("accepts every role the contract defines", () => {
      for (const role of KNOWN_ROLE_VALUES) {
        const normalized = RoleNormalizer.normalizeRoleAssigned(roleAssigned([SIGNER, role]));
        assert.strictEqual(normalized.data.role, role);
      }
    });

    test("rejects unknown role values instead of passing them through", () => {
      for (const role of [4, 7, 99, 0xffffffff]) {
        assert.throws(
          () => RoleNormalizer.normalizeRoleAssigned(roleAssigned([SIGNER, role])),
          /Unknown role value in role_assigned event/,
          `role ${role} should be rejected`,
        );
      }
    });

    test("rejects non-u32 role values", () => {
      for (const role of [-1, 1.5, Number.NaN, "2", "Treasurer", true, null, {}]) {
        assert.throws(
          () => RoleNormalizer.normalizeRoleAssigned(roleAssigned([SIGNER, role])),
          /Invalid role_assigned event structure/,
          `role ${String(role)} should be rejected`,
        );
      }
    });

    test("rejects a missing role instead of defaulting to 0", () => {
      assert.throws(
        () => RoleNormalizer.normalizeRoleAssigned(roleAssigned([SIGNER])),
        /Invalid role_assigned event structure/,
      );
      assert.throws(
        () => RoleNormalizer.normalizeRoleAssigned(roleAssigned(SIGNER)),
        /Invalid role_assigned event structure/,
      );
    });

    test("rejects a missing or empty address instead of defaulting to an empty string", () => {
      for (const value of [[], [undefined, TREASURER], ["", TREASURER], [42, TREASURER]]) {
        assert.throws(
          () => RoleNormalizer.normalizeRoleAssigned(roleAssigned(value)),
          /Invalid role_assigned event structure/,
        );
      }
    });

    test("rejects a missing payload", () => {
      for (const value of [undefined, null, {}]) {
        assert.throws(
          () => RoleNormalizer.normalizeRoleAssigned(roleAssigned(value)),
          /Invalid role_assigned event structure/,
        );
      }
    });

    test("dispatcher records a malformed role_assigned as UNKNOWN, not as a role record", () => {
      const normalized = EventNormalizer.normalize(roleAssigned([SIGNER, 9]));

      assert.strictEqual(normalized.type, EventType.UNKNOWN);
      assert.notStrictEqual((normalized.data as { role?: unknown }).role, 0);
    });
  });

  describe("signer_added / signer_removed", () => {
    test("normalizes signer_added (signer grant)", () => {
      const normalized = EventNormalizer.normalize(signerEvent("signer_added", [SIGNER, 3]));

      assert.strictEqual(normalized.type, EventType.SIGNER_ADDED);
      assert.deepStrictEqual(normalized.data, { signer: SIGNER, totalSigners: 3 });
    });

    test("normalizes signer_removed (signer revoke)", () => {
      const normalized = EventNormalizer.normalize(signerEvent("signer_removed", [SIGNER, 2]));

      assert.strictEqual(normalized.type, EventType.SIGNER_REMOVED);
      assert.deepStrictEqual(normalized.data, { signer: SIGNER, totalSigners: 2 });
    });

    test("rejects missing signer or signer count instead of defaulting", () => {
      for (const topic of ["signer_added", "signer_removed"] as const) {
        for (const value of [undefined, [], [SIGNER], ["", 2], [SIGNER, -1], [SIGNER, "2"]]) {
          assert.throws(
            () =>
              topic === "signer_added"
                ? RoleNormalizer.normalizeSignerAdded(signerEvent(topic, value))
                : RoleNormalizer.normalizeSignerRemoved(signerEvent(topic, value)),
            new RegExp(`Invalid ${topic} event structure`),
          );
        }
      }
    });
  });

  describe("output shape", () => {
    test("role_assigned output has exactly the fields the views consume", () => {
      const normalized = RoleNormalizer.normalizeRoleAssigned(
        roleAssigned([SIGNER, TREASURER], "evt-shape-001"),
      );

      assert.deepStrictEqual(normalized, {
        type: EventType.ROLE_ASSIGNED,
        data: { address: SIGNER, role: TREASURER },
        metadata: {
          id: "evt-shape-001",
          contractId: CONTRACT_ID,
          ledger: 51234,
          ledgerClosedAt: "2026-03-25T14:00:00Z",
        },
      });
      assert.strictEqual(typeof normalized.data.address, "string");
      assert.strictEqual(typeof normalized.data.role, "number");
    });

    test("signer output has exactly the fields the views consume", () => {
      const normalized = RoleNormalizer.normalizeSignerAdded(
        signerEvent("signer_added", [ADMIN, 1], "evt-shape-002"),
      );

      assert.deepStrictEqual(Object.keys(normalized).sort(), ["data", "metadata", "type"]);
      assert.deepStrictEqual(Object.keys(normalized.data).sort(), ["signer", "totalSigners"]);
      assert.deepStrictEqual(Object.keys(normalized.metadata).sort(), [
        "contractId",
        "id",
        "ledger",
        "ledgerClosedAt",
      ]);
    });

    test("normalized role_assigned is accepted by the snapshot service", async () => {
      const service = new SnapshotService(new MemorySnapshotAdapter());
      const normalized = EventNormalizer.normalize(
        roleAssigned([SIGNER, TREASURER], "evt-snapshot-001"),
      );

      const result = await service.processEvent(normalized);

      assert.strictEqual(result.success, true);
      assert.strictEqual(result.rolesUpdated, 1);
      const role = await service.getRole(CONTRACT_ID, SIGNER);
      assert.notStrictEqual(role, null);
      assert.strictEqual(role!.address, SIGNER);
      assert.strictEqual(role!.role, TREASURER);
      assert.strictEqual(role!.lastUpdatedLedger, 51234);
    });
  });
});
