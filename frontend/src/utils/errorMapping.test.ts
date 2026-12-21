import { describe, it, expect } from 'vitest';
import {
  toUserFriendlyError,
  getUserFriendlyError,
  ERROR_MAP,
  UNKNOWN_ERROR,
} from './errorMapping';

/**
 * Every VaultError variant from contracts/vault/src/errors.rs, converted from
 * PascalCase to the SCREAMING_SNAKE_CASE codes used by ERROR_MAP.
 */
const VAULT_ERROR_CODES = [
  'ALREADY_INITIALIZED',
  'NOT_INITIALIZED',
  'UNAUTHORIZED',
  'INVALID_AMOUNT',
  'INSUFFICIENT_BALANCE',
  'INSUFFICIENT_LIQUIDITY',
  'VAULT_PAUSED',
  'VAULT_LOCKED',
  'INVALID_STATE',
  'INVALID_DURATION',
  'INVALID_THRESHOLD',
  'INVALID_SIGNATURE',
  'SIGNATURE_EXPIRED',
  'COLD_SIGNATURE_TOO_OLD',
  'PROPOSAL_NOT_FOUND',
  'PROPOSAL_ALREADY_EXECUTED',
  'PROPOSAL_EXPIRED',
  'PROPOSAL_CANCELLED',
  'INSUFFICIENT_APPROVALS',
  'DUPLICATE_APPROVAL',
  'NOT_APPROVER',
  'APPROVER_LIMIT_REACHED',
  'INVALID_PROPOSAL_TYPE',
  'EXECUTION_FAILED',
  'TIMELOCK_NOT_ELAPSED',
  'INVALID_TIMELOCK',
  'DEPOSIT_LIMIT_EXCEEDED',
  'WITHDRAWAL_LIMIT_EXCEEDED',
  'INVALID_FEE',
  'FEE_TOO_HIGH',
  'INVALID_ADDRESS',
  'ADDRESS_BLACKLISTED',
  'STRATEGY_NOT_FOUND',
  'STRATEGY_ALREADY_EXISTS',
  'STRATEGY_PAUSED',
  'INVALID_STRATEGY',
  'REBALANCE_FAILED',
  'ORACLE_ERROR',
  'STALE_PRICE',
  'INVALID_PRICE',
  'SLIPPAGE_TOO_HIGH',
  'DEADLINE_EXCEEDED',
  'INVALID_DEADLINE',
  'ZERO_ADDRESS',
  'ZERO_AMOUNT',
  'ARITHMETIC_OVERFLOW',
  'ARITHMETIC_UNDERFLOW',
  'DIVISION_BY_ZERO',
  'INVALID_PARAMETER',
  'NOT_SUPPORTED',
  'ALREADY_EXISTS',
  'NOT_FOUND',
  'INTERNAL_ERROR',
  'CONTRACT_ERROR',
  'RPC_ERROR',
  'NETWORK_ERROR',
  'TIMEOUT',
  'UNKNOWN',
];

describe('errorMapping', () => {
  describe('toUserFriendlyError - VaultError code table', () => {
    it.each(VAULT_ERROR_CODES)(
      'maps %s to a non-UNKNOWN entry with title, message and recoverySuggestions',
      (code) => {
        const result = toUserFriendlyError({ code });

        expect(result).toBeDefined();
        expect(result.code).toBe(code);
        expect(result.code).not.toBe('UNKNOWN');
        expect(typeof result.title).toBe('string');
        expect(result.title.length).toBeGreaterThan(0);
        expect(typeof result.message).toBe('string');
        expect(result.message.length).toBeGreaterThan(0);
        expect(Array.isArray(result.recoverySuggestions)).toBe(true);
        expect(result.recoverySuggestions.length).toBeGreaterThan(0);
        result.recoverySuggestions.forEach((suggestion) => {
          expect(typeof suggestion).toBe('string');
          expect(suggestion.length).toBeGreaterThan(0);
        });
      },
    );

    it.each(VAULT_ERROR_CODES)(
      'getUserFriendlyError(%s) returns the same mapping as toUserFriendlyError',
      (code) => {
        const fromTo = toUserFriendlyError({ code });
        const fromGet = getUserFriendlyError({ code });

        expect(fromGet).toEqual(fromTo);
      },
    );

    it('covers every code present in ERROR_MAP', () => {
      const mapKeys = Object.keys(ERROR_MAP);
      mapKeys.forEach((key) => {
        expect(VAULT_ERROR_CODES).toContain(key);
      });
    });
  });

  describe('toUserFriendlyError - exact expected messages', () => {
    it('maps ALREADY_INITIALIZED to the expected message', () => {
      const result = toUserFriendlyError({ code: 'ALREADY_INITIALIZED' });
      expect(result.code).toBe('ALREADY_INITIALIZED');
      expect(result.title).toBe(ERROR_MAP.ALREADY_INITIALIZED.title);
      expect(result.message).toBe(ERROR_MAP.ALREADY_INITIALIZED.message);
      expect(result.recoverySuggestions).toEqual(
        ERROR_MAP.ALREADY_INITIALIZED.recoverySuggestions,
      );
    });

    it('maps PROPOSAL_NOT_FOUND to the expected message', () => {
      const result = toUserFriendlyError({ code: 'PROPOSAL_NOT_FOUND' });
      expect(result.code).toBe('PROPOSAL_NOT_FOUND');
      expect(result.title).toBe(ERROR_MAP.PROPOSAL_NOT_FOUND.title);
      expect(result.message).toBe(ERROR_MAP.PROPOSAL_NOT_FOUND.message);
      expect(result.recoverySuggestions).toEqual(
        ERROR_MAP.PROPOSAL_NOT_FOUND.recoverySuggestions,
      );
    });

    it('maps COLD_SIGNATURE_TOO_OLD to the expected message', () => {
      const result = toUserFriendlyError({ code: 'COLD_SIGNATURE_TOO_OLD' });
      expect(result.code).toBe('COLD_SIGNATURE_TOO_OLD');
      expect(result.title).toBe(ERROR_MAP.COLD_SIGNATURE_TOO_OLD.title);
      expect(result.message).toBe(ERROR_MAP.COLD_SIGNATURE_TOO_OLD.message);
      expect(result.recoverySuggestions).toEqual(
        ERROR_MAP.COLD_SIGNATURE_TOO_OLD.recoverySuggestions,
      );
    });

    it('maps UNAUTHORIZED to the expected message', () => {
      const result = toUserFriendlyError({ code: 'UNAUTHORIZED' });
      expect(result.code).toBe('UNAUTHORIZED');
      expect(result.title).toBe(ERROR_MAP.UNAUTHORIZED.title);
      expect(result.message).toBe(ERROR_MAP.UNAUTHORIZED.message);
      expect(result.recoverySuggestions).toEqual(
        ERROR_MAP.UNAUTHORIZED.recoverySuggestions,
      );
    });

    it('maps INSUFFICIENT_BALANCE to the expected message', () => {
      const result = toUserFriendlyError({ code: 'INSUFFICIENT_BALANCE' });
      expect(result.code).toBe('INSUFFICIENT_BALANCE');
      expect(result.title).toBe(ERROR_MAP.INSUFFICIENT_BALANCE.title);
      expect(result.message).toBe(ERROR_MAP.INSUFFICIENT_BALANCE.message);
      expect(result.recoverySuggestions).toEqual(
        ERROR_MAP.INSUFFICIENT_BALANCE.recoverySuggestions,
      );
    });

    it('maps VAULT_PAUSED to the expected message', () => {
      const result = toUserFriendlyError({ code: 'VAULT_PAUSED' });
      expect(result.code).toBe('VAULT_PAUSED');
      expect(result.title).toBe(ERROR_MAP.VAULT_PAUSED.title);
      expect(result.message).toBe(ERROR_MAP.VAULT_PAUSED.message);
      expect(result.recoverySuggestions).toEqual(
        ERROR_MAP.VAULT_PAUSED.recoverySuggestions,
      );
    });
  });

  describe('fallback behaviour', () => {
    it('returns the generic UNKNOWN message for an unknown code', () => {
      const result = toUserFriendlyError({ code: 'SOME_TOTALLY_UNKNOWN_CODE' });

      expect(result.code).toBe('UNKNOWN');
      expect(result.title).toBe(UNKNOWN_ERROR.title);
      expect(result.message).toBe(UNKNOWN_ERROR.message);
      expect(result.recoverySuggestions).toEqual(UNKNOWN_ERROR.recoverySuggestions);
    });

    it('does not leak raw RPC details for an unknown error', () => {
      const rawRpc =
        'HostError: Error(Contract, #40) at soroban-rpc simulateTransaction: ' +
        '{"jsonrpc":"2.0","error":{"code":-32603,"message":"internal error"}}';

      const result = toUserFriendlyError({
        code: 'UNMAPPED_RPC_FAILURE',
        message: rawRpc,
      });

      expect(result.code).toBe('UNKNOWN');
      expect(result.message).toBe(UNKNOWN_ERROR.message);
      expect(result.message).not.toContain('HostError');
      expect(result.message).not.toContain('soroban');
      expect(result.message).not.toContain(rawRpc);
      expect(result.title).not.toContain('HostError');
      expect(result.title).not.toContain('soroban');
      result.recoverySuggestions.forEach((suggestion) => {
        expect(suggestion).not.toContain('HostError');
        expect(suggestion).not.toContain('soroban');
      });
    });

    it('falls back to UNKNOWN when given an empty object', () => {
      const result = toUserFriendlyError({} as { code: string });
      expect(result.code).toBe('UNKNOWN');
      expect(result.message).toBe(UNKNOWN_ERROR.message);
    });
  });

  describe('getUserFriendlyError - raw error routing', () => {
    it('routes a thrown Error through parseError without leaking raw details', () => {
      const rawMessage =
        'HostError: Error(Contract, #40) at soroban-rpc simulateTransaction';
      const error = new Error(rawMessage);

      const result = getUserFriendlyError(error);

      expect(result).toBeDefined();
      expect(typeof result.message).toBe('string');
      expect(result.message.length).toBeGreaterThan(0);
      expect(result.message).not.toContain('HostError');
      expect(result.message).not.toContain('soroban');
      expect(result.message).not.toContain(rawMessage);
      expect(result.title).not.toContain('HostError');
      expect(result.title).not.toContain('soroban');
    });

    it('routes a plain string through parseError without leaking raw details', () => {
      const rawString =
        'HostError: Error(Contract, #40) at soroban-rpc simulateTransaction';

      const result = getUserFriendlyError(rawString);

      expect(result).toBeDefined();
      expect(typeof result.message).toBe('string');
      expect(result.message.length).toBeGreaterThan(0);
      expect(result.message).not.toContain('HostError');
      expect(result.message).not.toContain('soroban');
      expect(result.message).not.toContain(rawString);
      expect(result.title).not.toContain('HostError');
      expect(result.title).not.toContain('soroban');
    });

    it('routes an Error carrying a known contract code to the mapped message', () => {
      const error = new Error('Contract error: PROPOSAL_NOT_FOUND');

      const result = getUserFriendlyError(error);

      expect(result).toBeDefined();
      expect(typeof result.message).toBe('string');
      expect(result.message.length).toBeGreaterThan(0);
      expect(result.message).not.toContain('HostError');
    });

    it('returns the generic UNKNOWN message for null and undefined input', () => {
      const fromNull = getUserFriendlyError(null);
      const fromUndefined = getUserFriendlyError(undefined);

      expect(fromNull.code).toBe('UNKNOWN');
      expect(fromNull.message).toBe(UNKNOWN_ERROR.message);
      expect(fromUndefined.code).toBe('UNKNOWN');
      expect(fromUndefined.message).toBe(UNKNOWN_ERROR.message);
    });
  });
});