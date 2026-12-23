import { describe, it, expect } from 'vitest';
import { redactSensitive, redactOptional } from '../redactSensitive';

const ACCOUNT = 'GABCDE234567ABCDE234567ABCDE234567ABCDE234567ABCDE234567';
const CONTRACT = 'CABCDE234567ABCDE234567ABCDE234567ABCDE234567ABCDE234567';
const SECRET = 'SABCDE234567ABCDE234567ABCDE234567ABCDE234567ABCDE234567';
const MUXED = `M${'ABCDE234567'.repeat(7).slice(0, 68)}`;
const EVM = '0x1234567890abcdef1234567890abcdef12345678';
const SIGNED_XDR =
  'AAAAAgAAAABexampleSignedEnvelopeXDRpayloadThatIsLongEnough0123456789+/AAAAAQ==';

describe('redactSensitive', () => {
  it('redacts Stellar account addresses', () => {
    const out = redactSensitive(`op failed for ${ACCOUNT}`);
    expect(out).toBe('op failed for G***REDACTED***');
  });

  it('redacts contract addresses', () => {
    expect(redactSensitive(`contract ${CONTRACT} trapped`)).toBe('contract C***REDACTED*** trapped');
  });

  it('redacts secret keys', () => {
    const out = redactSensitive(`bad seed ${SECRET}`);
    expect(out).not.toContain(SECRET);
    expect(out).toContain('S***REDACTED***');
  });

  it('redacts muxed addresses', () => {
    expect(MUXED).toHaveLength(69);
    const out = redactSensitive(`to ${MUXED}`);
    expect(out).toBe('to M***REDACTED***');
  });

  it('redacts EVM-style addresses', () => {
    expect(redactSensitive(`from ${EVM}`)).toBe('from 0x***REDACTED***');
  });

  it('redacts signed transaction XDR', () => {
    const out = redactSensitive(`submit failed: ${SIGNED_XDR}`);
    expect(out).toBe('submit failed: XDR***REDACTED***');
  });

  it('redacts every match in multi-line text', () => {
    const out = redactSensitive(`${ACCOUNT}\n  at sign (${SIGNED_XDR})\n  key=${SECRET}`);
    expect(out).not.toContain(ACCOUNT);
    expect(out).not.toContain(SIGNED_XDR);
    expect(out).not.toContain(SECRET);
  });

  it('leaves ordinary text untouched', () => {
    const text = 'TypeError: Cannot read properties of undefined (reading "amount")';
    expect(redactSensitive(text)).toBe(text);
  });

  it('is idempotent', () => {
    const once = redactSensitive(`${ACCOUNT} ${SIGNED_XDR}`);
    expect(redactSensitive(once)).toBe(once);
  });

  it('redactOptional passes undefined through', () => {
    expect(redactOptional(undefined)).toBeUndefined();
    expect(redactOptional(ACCOUNT)).toBe('G***REDACTED***');
  });
});
