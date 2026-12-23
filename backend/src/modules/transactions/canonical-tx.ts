/**
 * Normalizers turning raw Horizon operations and raw Soroban events into the
 * canonical transaction model (#2227). Every field that participates in
 * conflict detection (amount, memo, success) is normalized the same way from
 * both sources so the comparison is apples-to-apples.
 */

import type {
  CanonicalOperationKind,
  CanonicalTransaction,
  HorizonRawTransaction,
  SorobanRawEvent,
  TransactionSource,
} from "./tx-truth.types.js";

/** Horizon operation types that are classic payments. */
const HORIZON_PAYMENT_TYPES = new Set([
  "payment",
  "create_account",
  "account_merge",
  "path_payment_strict_receive",
  "path_payment_strict_send",
]);

/**
 * Thrown when a raw record is present but malformed (non-numeric amount,
 * invalid ledger, ...). A record that simply lacks a transaction hash is not
 * an error: the normalizers return null for it.
 */
export class CanonicalTransactionError extends Error {
  constructor(
    public readonly source: TransactionSource,
    public readonly field: string,
    message: string,
  ) {
    super(`Invalid ${source} transaction: ${message}`);
    this.name = "CanonicalTransactionError";
  }
}

const DECIMAL_AMOUNT = /^([+-]?)(\d+)(?:\.(\d+))?$/;
const HEX_HASH = /^[0-9a-f]{64}$/i;

function normalizeAmount(
  value: string | number | bigint | undefined | null,
  source: TransactionSource,
): string {
  if (value === undefined || value === null) return "0";
  if (typeof value === "number" && !Number.isFinite(value)) {
    throw new CanonicalTransactionError(source, "amount", `amount ${value} is not a finite number`);
  }
  if (typeof value !== "string" && typeof value !== "number" && typeof value !== "bigint") {
    throw new CanonicalTransactionError(source, "amount", `amount must be a decimal string or number, got ${typeof value}`);
  }
  const asString = String(value).trim();
  if (asString === "") return "0";
  // Soroban i128 amounts can arrive as a raw integer string or number; both
  // are kept as decimal strings in the smallest unit. Equivalent encodings
  // ("+0100", "100.0", 100, 100n) collapse to the same string.
  const match = DECIMAL_AMOUNT.exec(asString);
  if (!match) {
    throw new CanonicalTransactionError(source, "amount", `amount "${asString}" is not a decimal number`);
  }
  const [, sign, intPart, fracPart = ""] = match;
  const integer = intPart.replace(/^0+(?=\d)/, "");
  const fraction = fracPart.replace(/0+$/, "");
  const magnitude = fraction === "" ? integer : `${integer}.${fraction}`;
  return sign === "-" && magnitude !== "0" ? `-${magnitude}` : magnitude;
}

function normalizeLedger(value: number | undefined, source: TransactionSource): number {
  const ledger = Number(value ?? 0);
  if (!Number.isSafeInteger(ledger) || ledger < 0) {
    throw new CanonicalTransactionError(source, "ledger", `ledger ${String(value)} is not a non-negative integer`);
  }
  return ledger;
}

function normalizeProposalId(
  value: string | number | null | undefined,
  source: TransactionSource,
): number | null {
  if (value === undefined || value === null) return null;
  const id = typeof value === "string" && value.trim() === "" ? Number.NaN : Number(value);
  if (!Number.isSafeInteger(id) || id < 0) {
    throw new CanonicalTransactionError(source, "proposalId", `proposalId ${String(value)} is not a non-negative integer`);
  }
  return id;
}

function assertRecord(raw: unknown, source: TransactionSource): void {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new CanonicalTransactionError(source, "transaction", "expected a transaction object");
  }
}

function normalizeMemo(value: string | null | undefined): string | null {
  if (value === undefined || value === null) return null;
  const asString = String(value);
  return asString === "" ? null : asString;
}

function normalizeSuccess(value: boolean | undefined | null): boolean {
  return value === true;
}

function normalizeHash(
  primary: string | undefined,
  fallback: string | undefined,
): string | null {
  const value = (primary ?? fallback ?? "").trim();
  if (value === "") return null;
  // Hex transaction hashes are case-insensitive; keep one spelling.
  return HEX_HASH.test(value) ? value.toLowerCase() : value;
}

function kindFromHorizon(raw: HorizonRawTransaction): CanonicalOperationKind {
  const type = (raw.operationType ?? raw.type ?? "").toLowerCase();
  return HORIZON_PAYMENT_TYPES.has(type) ? "payment" : "contract_call";
}

/**
 * Normalize a raw Horizon operation into the canonical model.
 * Horizon is authoritative for classic payments.
 * Returns null when the record has no transaction hash; throws
 * {@link CanonicalTransactionError} when it is malformed.
 */
export function normalizeHorizonTransaction(
  raw: HorizonRawTransaction,
): CanonicalTransaction | null {
  assertRecord(raw, "horizon");
  const transactionHash = normalizeHash(raw.transactionHash, raw.txHash ?? raw.id);
  if (!transactionHash) return null;

  return {
    source: "horizon",
    transactionHash,
    ledger: normalizeLedger(raw.ledger, "horizon"),
    timestamp: raw.createdAt ?? new Date().toISOString(),
    operationKind: kindFromHorizon(raw),
    amount: normalizeAmount(raw.amount, "horizon"),
    memo: normalizeMemo(raw.memo),
    successful: normalizeSuccess(raw.successful),
    counterparty: raw.to ?? null,
    asset: raw.asset ?? "native",
    proposalId: null,
  };
}

/**
 * Normalize a raw Soroban contract event into the canonical model.
 * Soroban is authoritative for contract calls.
 * Returns null when the event has no transaction hash; throws
 * {@link CanonicalTransactionError} when it is malformed.
 */
export function normalizeSorobanEvent(
  raw: SorobanRawEvent,
): CanonicalTransaction | null {
  assertRecord(raw, "soroban");
  const transactionHash = normalizeHash(raw.transactionHash, raw.txHash);
  if (!transactionHash) return null;

  return {
    source: "soroban",
    transactionHash,
    ledger: normalizeLedger(raw.ledger, "soroban"),
    timestamp: raw.timestamp ?? new Date().toISOString(),
    // Events emitted by the vault contract are always contract calls;
    // classic payments never produce them.
    operationKind: "contract_call",
    amount: normalizeAmount(raw.amount, "soroban"),
    memo: normalizeMemo(raw.memo),
    successful: normalizeSuccess(raw.successful),
    counterparty: raw.to ?? raw.contractId ?? null,
    asset: raw.contractId ?? "native",
    proposalId: normalizeProposalId(raw.proposalId, "soroban"),
  };
}

/**
 * Precedence rule (#2227): Soroban events win for contract calls, Horizon
 * operations win for classic payments. The losing record is retained on the
 * conflict, never overwritten.
 */
export function preferredSourceFor(
  operationKind: CanonicalOperationKind,
): TransactionSource {
  return operationKind === "contract_call" ? "soroban" : "horizon";
}
