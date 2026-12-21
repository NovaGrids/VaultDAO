import { csvRecords } from "../../shared/utils/csv.js";
import { createHash } from "node:crypto";
import type { Response as ExpressResponse } from "express";
import { decodeCursor, buildCursorWindow, type CursorDirection } from "../../shared/pagination.js";
import type {
  AuditEntry,
  AuditPage,
  AuditVerificationResult,
  MerkleProof,
  ArchiveResult,
} from "./audit.types.js";
import { AUDIT_ACTION_DISCRIMINANT } from "./audit.types.js";

export class AuditRpcError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AuditRpcError";
  }
}

/** Entries requested per RPC call when loading a complete trail. */
export const AUDIT_FETCH_PAGE_SIZE = 1_000;

/** Hard cap on the entries loaded into memory for a whole-trail computation. */
export const MAX_FULL_AUDIT_ENTRIES = 100_000;

/** Thrown instead of silently truncating a trail that exceeds the hard cap. */
export class AuditTrailTooLargeError extends Error {
  constructor(total: number, max: number) {
    super(`Audit trail has ${total} entries, which exceeds the maximum of ${max}`);
    this.name = "AuditTrailTooLargeError";
  }
}

interface RpcSimulateResult {
  entries: AuditEntry[];
  total: number;
}

interface RpcResponse {
  error?: { code: number; message: string };
  result?: RpcSimulateResult;
}

/**
 * Recomputes SHA-256(id || action || actor || target || timestamp || prev_hash)
 * matching the on-chain compute_audit_hash algorithm exactly.
 *
 * On-chain layout (68 bytes, all little-endian):
 *   id:        u64  (8 bytes LE)
 *   action:    u32  (4 bytes LE)
 *   actor:     [u8; 32] (raw Stellar address bytes — we use the hex string as UTF-8 bytes)
 *   target:    u64  (8 bytes LE)
 *   timestamp: u64  (8 bytes LE)
 *   prev_hash: u64  (8 bytes LE)
 *
 * Returns the first 8 bytes of SHA-256 interpreted as u64 LE, as a hex string.
 */
function computeAuditHash(entry: AuditEntry): string {
  const buf = Buffer.alloc(68);
  let offset = 0;

  // id: u64 LE
  buf.writeBigUInt64LE(BigInt(entry.id), offset);
  offset += 8;

  // action: u32 LE (discriminant)
  const actionDiscriminant = AUDIT_ACTION_DISCRIMINANT[entry.action] ?? 0;
  buf.writeUInt32LE(actionDiscriminant, offset);
  offset += 4;

  // actor: 32 bytes (pad/truncate UTF-8 bytes of the actor string)
  const actorBytes = Buffer.from(entry.actor, "utf8");
  actorBytes.copy(buf, offset, 0, Math.min(actorBytes.length, 32));
  offset += 32;

  // target: u64 LE
  buf.writeBigUInt64LE(BigInt(entry.target), offset);
  offset += 8;

  // timestamp: u64 LE
  buf.writeBigUInt64LE(BigInt(entry.timestamp), offset);
  offset += 8;

  // prev_hash: u64 LE
  buf.writeBigUInt64LE(BigInt(entry.prev_hash), offset);

  const sha = createHash("sha256").update(buf).digest();
  // First 8 bytes as u64 LE
  return sha.readBigUInt64LE(0).toString();
}

export function verifyAuditChain(
  entries: AuditEntry[],
): AuditVerificationResult {
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]!;
    const computed = computeAuditHash(entry);
    if (computed !== entry.hash) {
      return { verified: false, brokenAtEntry: i };
    }
    if (i > 0) {
      const prev = entries[i - 1]!;
      if (entry.prev_hash !== prev.hash) {
        return { verified: false, brokenAtEntry: i };
      }
    }
  }
  return { verified: true, brokenAtEntry: null };
}

/**
 * Streams audit entries as CSV to the response.
 * Every cell goes through the shared serializer (RFC 4180 quoting and formula
 * neutralization), and rows are yielded lazily so nothing is buffered.
 */
export function streamAuditCsv(
  res: ExpressResponse,
  entries: AuditEntry[],
  verificationResult?: AuditVerificationResult,
): void {
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", 'attachment; filename="audit-log.csv"');

  const brokenAt = verificationResult?.brokenAtEntry ?? null;

  function* records(): Generator<unknown[]> {
    yield ["id", "action", "actor", "target", "timestamp", "hash", "verified"];
    for (let idx = 0; idx < entries.length; idx++) {
      const entry = entries[idx]!;
      const verified =
        verificationResult !== undefined ? brokenAt === null || idx < brokenAt : "";
      yield [entry.id, entry.action, entry.actor, entry.target, entry.timestamp, entry.hash, verified];
    }
  }

  for (const chunk of csvRecords(records(), "\n")) res.write(chunk);
  res.end();
}

function hashLeaf(entry: AuditEntry): string {
  const data = `${entry.id}:${entry.action}:${entry.actor}:${entry.target}:${entry.timestamp}:${entry.hash}`;
  return createHash("sha256").update(data).digest("hex");
}

function hashPair(left: string, right: string): string {
  const sorted = left < right ? left + right : right + left;
  return createHash("sha256").update(sorted).digest("hex");
}

function buildMerkleTree(leaves: string[]): string[][] {
  if (leaves.length === 0) return [[]];
  const levels: string[][] = [leaves];
  let current = leaves;
  while (current.length > 1) {
    const next: string[] = [];
    for (let i = 0; i < current.length; i += 2) {
      const left = current[i]!;
      const right = current[i + 1] ?? left;
      next.push(hashPair(left, right));
    }
    levels.push(next);
    current = next;
  }
  return levels;
}

export function generateMerkleRoot(entries: AuditEntry[]): string {
  if (entries.length === 0) return "";
  const leaves = entries.map(hashLeaf);
  const tree = buildMerkleTree(leaves);
  return tree[tree.length - 1]![0]!;
}

export function generateMerkleProof(
  entries: AuditEntry[],
  targetIndex: number,
): MerkleProof {
  if (targetIndex < 0 || targetIndex >= entries.length) {
    throw new Error(`Index ${targetIndex} out of range [0, ${entries.length})`);
  }
  const leaves = entries.map(hashLeaf);
  const tree = buildMerkleTree(leaves);
  const proof: string[] = [];
  let idx = targetIndex;

  for (let level = 0; level < tree.length - 1; level++) {
    const layer = tree[level]!;
    const siblingIdx = idx % 2 === 0 ? idx + 1 : idx - 1;
    if (siblingIdx < layer.length) {
      proof.push(layer[siblingIdx]!);
    } else {
      proof.push(layer[idx]!);
    }
    idx = Math.floor(idx / 2);
  }

  return {
    entryId: entries[targetIndex]!.id,
    root: tree[tree.length - 1]![0]!,
    proof,
    leafHash: leaves[targetIndex]!,
    index: targetIndex,
    totalLeaves: entries.length,
  };
}

export function archiveEntries(entries: AuditEntry[]): ArchiveResult {
  if (entries.length === 0) {
    throw new Error("Cannot archive empty entries");
  }
  const merkleRoot = generateMerkleRoot(entries);
  return {
    archivedCount: entries.length,
    merkleRoot,
    archiveTimestamp: new Date().toISOString(),
    fromEntryId: entries[0]!.id,
    toEntryId: entries[entries.length - 1]!.id,
  };
}

export class AuditService {
  constructor(
    private readonly rpcUrl: string,
    private readonly fetchFn: typeof fetch = globalThis.fetch,
  ) {}

  async getAuditTrail(
    contractId: string,
    offset: number,
    limit: number,
    verify = false,
    cursor?: string | null,
  ): Promise<AuditPage> {
    // If a cursor is provided, decode it and use its offset/direction as the
    // seek point. A cursor that fails to decode here (e.g. one hand-crafted
    // by a caller bypassing the controller's validation) silently falls back
    // to the supplied offset/"next" direction — the controller-level
    // `validateCursorPagination` is what turns a malformed *client-supplied*
    // cursor into a 400 before this method is ever reached.
    let anchorOffset = offset;
    let direction: CursorDirection = "next";
    if (cursor) {
      const decoded = decodeCursor(cursor);
      if (decoded !== null) {
        anchorOffset = decoded.offset;
        direction = decoded.direction ?? "next";
      }
    }

    // "next": fetch `limit` entries starting at the anchor offset.
    // "prev": fetch the `limit` entries immediately *before* the anchor offset.
    const fetchOffset =
      direction === "prev" ? Math.max(0, anchorOffset - limit) : anchorOffset;
    const fetchLimit =
      direction === "prev" ? Math.max(0, anchorOffset - fetchOffset) : limit;

    let response: globalThis.Response;
    try {
      response = await this.fetchFn(this.rpcUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "simulateTransaction",
          params: {
            transaction: this.buildInvocationXdr(contractId, fetchOffset, fetchLimit),
          },
        }),
      });
    } catch (err) {
      throw new AuditRpcError(
        `RPC request failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    if (!response.ok) {
      throw new AuditRpcError(
        `RPC returned HTTP ${response.status}: ${response.statusText}`,
      );
    }

    const json = (await response.json()) as RpcResponse;

    if (json.error) {
      throw new AuditRpcError(
        `RPC error ${json.error.code}: ${json.error.message}`,
      );
    }

    if (!json.result) {
      throw new AuditRpcError("RPC returned empty result");
    }

    const { entries, total } = json.result;

    const page: AuditPage = { data: entries, total, offset: fetchOffset, limit };

    if (verify) {
      page.verification = verifyAuditChain(entries);
    }

    const startIndex = fetchOffset;
    const endIndex = fetchOffset + entries.length;
    const { nextCursor, prevCursor, hasMore } = buildCursorWindow({
      startIndex,
      endIndex,
      total,
      direction,
      firstId: entries[0]?.id,
      lastId: entries[entries.length - 1]?.id,
    });

    page.nextCursor = nextCursor;
    page.prevCursor = prevCursor;
    page.hasMore = hasMore;

    return page;
  }

  /**
   * Loads every audit entry, paging until the reported total is reached.
   * Never returns a partial trail: it throws when the trail exceeds
   * `maxEntries` or when the RPC stops returning entries early.
   */
  async getFullAuditTrail(
    contractId: string,
    maxEntries: number = MAX_FULL_AUDIT_ENTRIES,
  ): Promise<AuditEntry[]> {
    const entries: AuditEntry[] = [];
    for (;;) {
      const page = await this.getAuditTrail(contractId, entries.length, AUDIT_FETCH_PAGE_SIZE);
      if (page.total > maxEntries) {
        throw new AuditTrailTooLargeError(page.total, maxEntries);
      }
      // Advance by what was actually returned: the RPC may cap pages lower.
      for (const entry of page.data) entries.push(entry);
      if (entries.length >= page.total) return entries;
      if (page.data.length === 0) {
        throw new AuditRpcError(
          `Audit trail incomplete: received ${entries.length} of ${page.total} entries`,
        );
      }
    }
  }

  private buildInvocationXdr(
    contractId: string,
    offset: number,
    limit: number,
  ): string {
    return Buffer.from(
      JSON.stringify({ fn: "get_audit_trail", contractId, offset, limit }),
    ).toString("base64");
  }
}
