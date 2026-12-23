// @vitest-environment node
import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  buildAuditChain,
  entryDetailAmount,
  hashEntry,
  sha256Hex,
  signAuditData,
  verifyAuditChain,
  type AuditEntry,
} from '../auditVerification';

function entry(n: number, overrides: Partial<AuditEntry> = {}): AuditEntry {
  return {
    id: `entry-${n}`,
    sourceEventId: `event-${n}`,
    timestamp: `2026-01-0${n}T00:00:00.000Z`,
    ledger: String(1000 + n),
    contractId: 'CVAULT',
    user: `GUSER${n}`,
    action: 'transfer',
    details: { amount: n * 10 },
    transactionHash: `tx-${n}`,
    topicFingerprint: `transfer|${n}`,
    payloadDigest: `digest-${n}`,
    callSucceeded: true,
    ...overrides,
  };
}

function chain(count = 4): AuditEntry[] {
  return buildAuditChain(Array.from({ length: count }, (_, i) => entry(i + 1)));
}

describe('sha256Hex / signAuditData (#2351)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('matches the FIPS 180-2 test vectors', async () => {
    expect(await sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(await sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  });

  it('returns a real SHA-256 digest over the entries and timestamp', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-02-03T04:05:06.000Z'));
    const entries = chain(2);

    const result = await signAuditData(entries);

    expect(result.algorithm).toBe('SHA-256');
    expect(result.timestamp).toBe('2026-02-03T04:05:06.000Z');
    expect(result.entryCount).toBe(2);
    expect(result.digest).toMatch(/^[0-9a-f]{64}$/);
    expect(result.digest).toBe(await sha256Hex(`${JSON.stringify(entries)}${result.timestamp}`));
  });

  it('keeps the deprecated signature alias equal to the digest', async () => {
    const result = await signAuditData(chain(1));
    expect(result.signature).toBe(result.digest);
  });

  it('changes the digest when any entry changes', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-02-03T04:05:06.000Z'));
    const original = chain(2);
    const edited = original.map((e, i) => (i === 1 ? { ...e, details: { amount: 999 } } : e));
    expect((await signAuditData(original)).digest).not.toBe((await signAuditData(edited)).digest);
  });
});

describe('buildAuditChain / verifyAuditChain tamper detection (#2352)', () => {
  it('links each entry to the previous hash', () => {
    const entries = chain(3);
    expect(entries[0].previousHash).toBeUndefined();
    expect(entries[1].previousHash).toBe(entries[0].hash);
    expect(entries[2].previousHash).toBe(entries[1].hash);
    for (const e of entries) expect(e.hash).toBe(hashEntry(e));
  });

  it('verifies an untouched chain with strong integrity', () => {
    const result = verifyAuditChain(chain(4));
    expect(result.isValid).toBe(true);
    expect(result.tamperedEntries).toEqual([]);
    expect(result.issues).toEqual([]);
    expect(result.integrity).toBe('strong');
  });

  it('reports an empty chain as valid with no integrity', () => {
    const result = verifyAuditChain([]);
    expect(result.isValid).toBe(true);
    expect(result.integrity).toBe('none');
  });

  it('flags a modified entry at its own index', () => {
    const entries = chain(4);
    entries[2] = { ...entries[2], details: { amount: 1_000_000 } };

    const result = verifyAuditChain(entries);

    expect(result.isValid).toBe(false);
    expect(result.tamperedEntries).toEqual(['entry-3']);
    expect(result.issues).toEqual([expect.objectContaining({ entryId: 'entry-3', code: 'hash_mismatch' })]);
  });

  it('flags swapped entries as chain breaks', () => {
    const entries = chain(4);
    [entries[1], entries[2]] = [entries[2], entries[1]];

    const result = verifyAuditChain(entries);

    expect(result.isValid).toBe(false);
    expect(result.issues.every((i) => i.code === 'chain_break')).toBe(true);
    // Every row from the first swapped position onwards no longer continues its predecessor.
    expect(result.tamperedEntries).toEqual(['entry-3', 'entry-2', 'entry-4']);
  });

  it('flags the row after a removed entry', () => {
    const entries = chain(4);
    entries.splice(1, 1);

    const result = verifyAuditChain(entries);

    expect(result.isValid).toBe(false);
    expect(result.tamperedEntries).toEqual(['entry-3']);
    expect(result.issues).toEqual([expect.objectContaining({ entryId: 'entry-3', code: 'chain_break' })]);
  });

  it('flags a re-hashed edit through the broken link to the next row', () => {
    const entries = chain(3);
    const edited = { ...entries[1], details: { amount: 5 } };
    entries[1] = { ...edited, hash: hashEntry(edited) };

    const result = verifyAuditChain(entries);

    expect(result.isValid).toBe(false);
    expect(result.tamperedEntries).toEqual(['entry-3']);
  });

  it('marks missing payloads and failed calls as degraded but still valid', () => {
    const entries = buildAuditChain([entry(1, { payloadDigest: '' }), entry(2, { callSucceeded: false })]);

    const result = verifyAuditChain(entries);

    expect(result.isValid).toBe(true);
    expect(result.integrity).toBe('degraded');
    expect(result.issues.map((i) => i.code)).toEqual(['missing_payload', 'failed_call']);
  });
});

describe('entryDetailAmount (#2352)', () => {
  const withAmount = (amount: unknown) => entry(1, { details: { amount } });

  it('reads finite numbers', () => {
    expect(entryDetailAmount(withAmount(42.5))).toBe(42.5);
  });

  it('parses comma-grouped strings', () => {
    expect(entryDetailAmount(withAmount('1,234,567.89'))).toBe(1234567.89);
  });

  it('converts bigint', () => {
    expect(entryDetailAmount(withAmount(12345678901234n))).toBe(12345678901234);
  });

  it('reads the capitalised Amount key', () => {
    expect(entryDetailAmount(entry(1, { details: { Amount: '7' } }))).toBe(7);
  });

  it('returns null for NaN, non-numeric strings and missing amounts', () => {
    expect(entryDetailAmount(withAmount(Number.NaN))).toBeNull();
    expect(entryDetailAmount(withAmount(Number.POSITIVE_INFINITY))).toBeNull();
    expect(entryDetailAmount(withAmount('abc'))).toBeNull();
    expect(entryDetailAmount(entry(1, { details: {} }))).toBeNull();
  });
});
