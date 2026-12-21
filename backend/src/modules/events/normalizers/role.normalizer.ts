import type { ContractEvent } from "../events.types.js";
import type {
  NormalizedEvent,
  RoleAssignedData,
  RecipientListChangedData,
  RecipientListBulkChangedData,
  SignerChangedData,
  QuorumUpdatedData,
} from "../types.js";
import { EventType } from "../types.js";

function meta(event: ContractEvent) {
  return {
    id: event.id,
    contractId: event.contractId,
    ledger: event.ledger,
    ledgerClosedAt: event.ledgerClosedAt,
  };
}

/**
 * Role values the vault contract can emit in `role_assigned`
 * (`contracts/vault/src/types.rs`: Observer = 0, Member = 1, Treasurer = 2, Admin = 3).
 */
export const KNOWN_ROLE_VALUES: readonly number[] = [0, 1, 2, 3];

function nonEmptyAddress(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

function u32(value: unknown): number | null {
  const n = typeof value === "bigint" ? Number(value) : value;
  return typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= 0xffffffff
    ? n
    : null;
}

/**
 * Normalizers for role and signer-set events.
 *
 * Contract shape:
 * - `role_assigned`: topics `["role_assigned"]`, value `[address, role: u32]`
 * - `signer_added` / `signer_removed`: topics `[name]`, value `[signer, total_signers: u32]`
 *
 * Role and signer events decide who can approve proposals, so malformed payloads
 * (missing address, unknown role, missing signer count) throw and the dispatcher
 * records them as unknown events instead of defaulting to an empty address or role 0.
 */
export class RoleNormalizer {
  static normalizeRoleAssigned(event: ContractEvent): NormalizedEvent<RoleAssignedData> {
    const d = event.value;
    if (!Array.isArray(d)) {
      throw new Error("Invalid role_assigned event structure");
    }
    const address = nonEmptyAddress(d[0]);
    const role = u32(d[1]);
    if (address === null || role === null) {
      throw new Error("Invalid role_assigned event structure");
    }
    if (!KNOWN_ROLE_VALUES.includes(role)) {
      throw new Error(`Unknown role value in role_assigned event: ${role}`);
    }
    return {
      type: EventType.ROLE_ASSIGNED,
      data: {
        address,
        role,
      },
      metadata: meta(event),
    };
  }

  static normalizeRecipientListChanged(
    event: ContractEvent,
  ): NormalizedEvent<RecipientListChangedData> {
    const d = event.value;
    return {
      type: EventType.RECIPIENT_LIST_CHANGED,
      data: {
        mode: String(d[0] ?? ""),
        address: String(d[1] ?? ""),
        added: Boolean(d[2]),
      },
      metadata: meta(event),
    };
  }

  static normalizeRecipientListBulkChanged(
    event: ContractEvent,
  ): NormalizedEvent<RecipientListBulkChangedData> {
    const d = event.value;
    return {
      type: EventType.RECIPIENT_LIST_BULK_CHANGED,
      data: {
        mode: String(d[0] ?? ""),
        addresses: Array.isArray(d[1]) ? d[1].map((a: unknown) => String(a)) : [],
        added: Boolean(d[2]),
      },
      metadata: meta(event),
    };
  }

  static normalizeSignerAdded(event: ContractEvent): NormalizedEvent<SignerChangedData> {
    return RoleNormalizer.signerChanged(event, EventType.SIGNER_ADDED, "signer_added");
  }

  static normalizeSignerRemoved(event: ContractEvent): NormalizedEvent<SignerChangedData> {
    return RoleNormalizer.signerChanged(event, EventType.SIGNER_REMOVED, "signer_removed");
  }

  private static signerChanged(
    event: ContractEvent,
    type: EventType.SIGNER_ADDED | EventType.SIGNER_REMOVED,
    topic: string,
  ): NormalizedEvent<SignerChangedData> {
    const d = event.value;
    if (!Array.isArray(d)) {
      throw new Error(`Invalid ${topic} event structure`);
    }
    const signer = nonEmptyAddress(d[0]);
    const totalSigners = u32(d[1]);
    if (signer === null || totalSigners === null) {
      throw new Error(`Invalid ${topic} event structure`);
    }
    return {
      type,
      data: {
        signer,
        totalSigners,
      },
      metadata: meta(event),
    };
  }

  static normalizeQuorumUpdated(event: ContractEvent): NormalizedEvent<QuorumUpdatedData> {
    const d = event.value;
    return {
      type: EventType.QUORUM_UPDATED,
      data: {
        admin: String(d[0] ?? ""),
        oldQuorum: Number(d[1] ?? 0),
        newQuorum: Number(d[2] ?? 0),
      },
      metadata: meta(event),
    };
  }
}
