import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { validateCorsOrigin, CorsAllowlist } from './corsAllowlist';

describe('validateCorsOrigin', () => {
  const originalNodeEnv = process.env.NODE_ENV;

  afterEach(() => {
    process.env.NODE_ENV = originalNodeEnv;
  });

  it('allows an exact match', () => {
    const allowed = ['https://vaultdao.com'];
    expect(validateCorsOrigin('https://vaultdao.com', allowed)).toBe(true);
  });

  it('rejects a lookalike suffix origin', () => {
    const allowed = ['https://vaultdao.com'];
    expect(validateCorsOrigin('https://evil-vaultdao.com', allowed)).toBe(false);
  });

  it('rejects a lookalike prefix origin', () => {
    const allowed = ['https://vaultdao.com'];
    expect(validateCorsOrigin('https://vaultdao.com.evil.com', allowed)).toBe(false);
  });

  it('rejects the literal "null" origin', () => {
    const allowed = ['https://vaultdao.com'];
    expect(validateCorsOrigin('null', allowed)).toBe(false);
  });

  it('rejects the literal "null" origin even when wildcard is configured', () => {
    expect(validateCorsOrigin('null', ['*'])).toBe(false);
  });

  it('rejects scheme mismatches (http vs https)', () => {
    const allowed = ['https://vaultdao.com'];
    expect(validateCorsOrigin('http://vaultdao.com', allowed)).toBe(false);
  });

  it('rejects scheme mismatches in production', () => {
    process.env.NODE_ENV = 'production';
    const allowed = ['https://vaultdao.com'];
    expect(validateCorsOrigin('http://vaultdao.com', allowed)).toBe(false);
  });

  it('rejects scheme mismatches in non-production', () => {
    process.env.NODE_ENV = 'development';
    const allowed = ['https://vaultdao.com'];
    expect(validateCorsOrigin('http://vaultdao.com', allowed)).toBe(false);
  });

  it('rejects port mismatches', () => {
    const allowed = ['https://vaultdao.com'];
    expect(validateCorsOrigin('https://vaultdao.com:8443', allowed)).toBe(false);
  });

  it('rejects when allowed origin has a port and request does not', () => {
    const allowed = ['https://vaultdao.com:8443'];
    expect(validateCorsOrigin('https://vaultdao.com', allowed)).toBe(false);
  });

  it('allows exact match including port', () => {
    const allowed = ['https://vaultdao.com:8443'];
    expect(validateCorsOrigin('https://vaultdao.com:8443', allowed)).toBe(true);
  });

  it('rejects trailing slash mismatch', () => {
    const allowed = ['https://vaultdao.com'];
    expect(validateCorsOrigin('https://vaultdao.com/', allowed)).toBe(false);
  });

  it('rejects origins with paths', () => {
    const allowed = ['https://vaultdao.com'];
    expect(validateCorsOrigin('https://vaultdao.com/path', allowed)).toBe(false);
  });

  it('rejects origins with query strings', () => {
    const allowed = ['https://vaultdao.com'];
    expect(validateCorsOrigin('https://vaultdao.com?foo=bar', allowed)).toBe(false);
  });

  it('rejects origins with hashes', () => {
    const allowed = ['https://vaultdao.com'];
    expect(validateCorsOrigin('https://vaultdao.com#section', allowed)).toBe(false);
  });

  it('rejects empty or malformed origins', () => {
    const allowed = ['https://vaultdao.com'];
    expect(validateCorsOrigin('', allowed)).toBe(false);
    expect(validateCorsOrigin('not-a-url', allowed)).toBe(false);
  });

  it('allows any origin when wildcard is configured', () => {
    expect(validateCorsOrigin('https://anything.example.com', ['*'])).toBe(true);
  });

  it('rejects when allowlist is empty', () => {
    expect(validateCorsOrigin('https://vaultdao.com', [])).toBe(false);
  });
});

describe('CorsAllowlist', () => {
  const originalNodeEnv = process.env.NODE_ENV;

  afterEach(() => {
    process.env.NODE_ENV = originalNodeEnv;
  });

  it('allows exact configured origins', () => {
    const allowlist = new CorsAllowlist(['https://vaultdao.com']);
    expect(allowlist.isAllowed('https://vaultdao.com')).toBe(true);
  });

  it('rejects lookalike suffix origins', () => {
    const allowlist = new CorsAllowlist(['https://vaultdao.com']);
    expect(allowlist.isAllowed('https://evil-vaultdao.com')).toBe(false);
  });

  it('rejects the "null" origin', () => {
    const allowlist = new CorsAllowlist(['https://vaultdao.com']);
    expect(allowlist.isAllowed('null')).toBe(false);
  });

  it('rejects scheme and port mismatches', () => {
    const allowlist = new CorsAllowlist(['https://vaultdao.com']);
    expect(allowlist.isAllowed('http://vaultdao.com')).toBe(false);
    expect(allowlist.isAllowed('https://vaultdao.com:8443')).toBe(false);
  });

  it('rejects trailing slashes, paths, queries, and hashes', () => {
    const allowlist = new CorsAllowlist(['https://vaultdao.com']);
    expect(allowlist.isAllowed('https://vaultdao.com/')).toBe(false);
    expect(allowlist.isAllowed('https://vaultdao.com/path')).toBe(false);
    expect(allowlist.isAllowed('https://vaultdao.com?x=1')).toBe(false);
    expect(allowlist.isAllowed('https://vaultdao.com#hash')).toBe(false);
  });

  it('handles wildcard origin', () => {
    const allowlist = new CorsAllowlist(['*']);
    expect(allowlist.isAllowed('https://anything.example.com')).toBe(true);
  });

  it('never allows credentials with a wildcard origin', () => {
    const allowlist = new CorsAllowlist(['*']);
    expect(allowlist.isAllowed('https://anything.example.com')).toBe(true);
    expect(allowlist.allowsCredentials()).toBe(false);
  });

  it('rejects combining specific origins with a wildcard', () => {
    expect(() => new CorsAllowlist(['*', 'https://vaultdao.com'])).toThrow();
  });

  it('allows credentials when only specific origins are configured', () => {
    const allowlist = new CorsAllowlist(['https://vaultdao.com']);
    expect(allowlist.allowsCredentials()).toBe(true);
  });

  it('rejects credentials when no origins are configured', () => {
    const allowlist = new CorsAllowlist([]);
    expect(allowlist.allowsCredentials()).toBe(false);
  });
});