import { describe, it, expect } from 'vitest';
import {
  aggregateSpendingByToken,
  aggregateTreasuryBalance,
  aggregateSignerActivity,
  computeStats,
  filterTransactionsByDateRange,
} from './analyticsAggregation';

describe('analyticsAggregation', () => {
  describe('aggregateSpendingByToken', () => {
    it('aggregates spending across multiple tokens', () => {
      const activities = [
        { token: 'XLM', amount: '100', timestamp: '2024-01-01T00:00:00Z' },
        { token: 'XLM', amount: '50', timestamp: '2024-01-02T00:00:00Z' },
        { token: 'USDC', amount: '25', timestamp: '2024-01-03T00:00:00Z' },
      ];

      const result = aggregateSpendingByToken(activities as any);

      expect(result).toEqual({
        XLM: '150',
        USDC: '25',
      });
    });

    it('returns an empty object for empty activity arrays', () => {
      const result = aggregateSpendingByToken([] as any);
      expect(result).toEqual({});
    });

    it('sums i128 string amounts without float precision loss', () => {
      const activities = [
        { token: 'XLM', amount: '9007199254740993', timestamp: '2024-01-01T00:00:00Z' },
        { token: 'XLM', amount: '1', timestamp: '2024-01-02T00:00:00Z' },
      ];

      const result = aggregateSpendingByToken(activities as any);

      expect(result.XLM).toBe('9007199254740994');
      expect(result.XLM).not.toBe('9007199254740992');
    });

    it('sums very large i128 amounts exactly', () => {
      const activities = [
        { token: 'XLM', amount: '123456789012345678901234567890', timestamp: '2024-01-01T00:00:00Z' },
        { token: 'XLM', amount: '1', timestamp: '2024-01-02T00:00:00Z' },
      ];

      const result = aggregateSpendingByToken(activities as any);

      expect(result.XLM).toBe('123456789012345678901234567891');
    });
  });

  describe('aggregateTreasuryBalance', () => {
    it('aggregates treasury balance across multiple tokens', () => {
      const activities = [
        { token: 'XLM', amount: '1000', timestamp: '2024-01-01T00:00:00Z' },
        { token: 'XLM', amount: '500', timestamp: '2024-01-02T00:00:00Z' },
        { token: 'USDC', amount: '250', timestamp: '2024-01-03T00:00:00Z' },
      ];

      const result = aggregateTreasuryBalance(activities as any);

      expect(result).toEqual({
        XLM: '1500',
        USDC: '250',
      });
    });

    it('returns an empty object for empty activity arrays', () => {
      const result = aggregateTreasuryBalance([] as any);
      expect(result).toEqual({});
    });

    it('sums i128 string amounts without float precision loss', () => {
      const activities = [
        { token: 'XLM', amount: '9007199254740993', timestamp: '2024-01-01T00:00:00Z' },
        { token: 'XLM', amount: '1', timestamp: '2024-01-02T00:00:00Z' },
      ];

      const result = aggregateTreasuryBalance(activities as any);

      expect(result.XLM).toBe('9007199254740994');
    });

    it('sums very large i128 amounts exactly', () => {
      const activities = [
        { token: 'XLM', amount: '123456789012345678901234567890', timestamp: '2024-01-01T00:00:00Z' },
        { token: 'XLM', amount: '1', timestamp: '2024-01-02T00:00:00Z' },
      ];

      const result = aggregateTreasuryBalance(activities as any);

      expect(result.XLM).toBe('123456789012345678901234567891');
    });
  });

  describe('aggregateSignerActivity', () => {
    it('aggregates signer activity across multiple recipients', () => {
      const activities = [
        { signer: 'GABC', amount: '10', timestamp: '2024-01-01T00:00:00Z' },
        { signer: 'GABC', amount: '20', timestamp: '2024-01-02T00:00:00Z' },
        { signer: 'GDEF', amount: '5', timestamp: '2024-01-03T00:00:00Z' },
      ];

      const result = aggregateSignerActivity(activities as any);

      expect(result).toEqual({
        GABC: '30',
        GDEF: '5',
      });
    });

    it('returns an empty object for empty activity arrays', () => {
      const result = aggregateSignerActivity([] as any);
      expect(result).toEqual({});
    });

    it('sums i128 string amounts without float precision loss', () => {
      const activities = [
        { signer: 'GABC', amount: '9007199254740993', timestamp: '2024-01-01T00:00:00Z' },
        { signer: 'GABC', amount: '1', timestamp: '2024-01-02T00:00:00Z' },
      ];

      const result = aggregateSignerActivity(activities as any);

      expect(result.GABC).toBe('9007199254740994');
    });

    it('sums very large i128 amounts exactly', () => {
      const activities = [
        { signer: 'GABC', amount: '123456789012345678901234567890', timestamp: '2024-01-01T00:00:00Z' },
        { signer: 'GABC', amount: '1', timestamp: '2024-01-02T00:00:00Z' },
      ];

      const result = aggregateSignerActivity(activities as any);

      expect(result.GABC).toBe('123456789012345678901234567891');
    });
  });

  describe('computeStats', () => {
    it('computes stats for multiple activities', () => {
      const activities = [
        { token: 'XLM', amount: '100', timestamp: '2024-01-01T00:00:00Z' },
        { token: 'XLM', amount: '200', timestamp: '2024-01-02T00:00:00Z' },
        { token: 'USDC', amount: '50', timestamp: '2024-01-03T00:00:00Z' },
      ];

      const result = computeStats(activities as any);

      expect(result).toEqual({
        total: '350',
        count: 3,
        average: '116.66666666666667',
      });
    });

    it('returns zeroed stats for empty activity arrays', () => {
      const result = computeStats([] as any);

      expect(result).toEqual({
        total: '0',
        count: 0,
        average: '0',
      });
    });

    it('computes exact total for i128 string amounts without float precision loss', () => {
      const activities = [
        { token: 'XLM', amount: '9007199254740993', timestamp: '2024-01-01T00:00:00Z' },
        { token: 'XLM', amount: '1', timestamp: '2024-01-02T00:00:00Z' },
      ];

      const result = computeStats(activities as any);

      expect(result.total).toBe('9007199254740994');
      expect(result.count).toBe(2);
    });

    it('computes exact total for very large i128 amounts', () => {
      const activities = [
        { token: 'XLM', amount: '123456789012345678901234567890', timestamp: '2024-01-01T00:00:00Z' },
        { token: 'XLM', amount: '1', timestamp: '2024-01-02T00:00:00Z' },
      ];

      const result = computeStats(activities as any);

      expect(result.total).toBe('123456789012345678901234567891');
      expect(result.count).toBe(2);
    });
  });

  describe('filterTransactionsByDateRange', () => {
    it('filters activities within the date range', () => {
      const activities = [
        { token: 'XLM', amount: '100', timestamp: '2024-01-01T00:00:00Z' },
        { token: 'XLM', amount: '200', timestamp: '2024-02-01T00:00:00Z' },
        { token: 'XLM', amount: '300', timestamp: '2024-03-01T00:00:00Z' },
      ];

      const result = filterTransactionsByDateRange(
        activities as any,
        '2024-01-15T00:00:00Z',
        '2024-02-15T00:00:00Z'
      );

      expect(result).toHaveLength(1);
      expect(result[0].amount).toBe('200');
    });

    it('excludes activities outside the date range', () => {
      const activities = [
        { token: 'XLM', amount: '100', timestamp: '2023-12-01T00:00:00Z' },
        { token: 'XLM', amount: '200', timestamp: '2024-01-01T00:00:00Z' },
        { token: 'XLM', amount: '300', timestamp: '2024-06-01T00:00:00Z' },
      ];

      const result = filterTransactionsByDateRange(
        activities as any,
        '2024-01-01T00:00:00Z',
        '2024-03-01T00:00:00Z'
      );

      expect(result).toHaveLength(1);
      expect(result[0].amount).toBe('200');
    });

    it('returns an empty array when no activities fall in range', () => {
      const activities = [
        { token: 'XLM', amount: '100', timestamp: '2023-01-01T00:00:00Z' },
        { token: 'XLM', amount: '200', timestamp: '2025-01-01T00:00:00Z' },
      ];

      const result = filterTransactionsByDateRange(
        activities as any,
        '2024-01-01T00:00:00Z',
        '2024-03-01T00:00:00Z'
      );

      expect(result).toEqual([]);
    });

    it('returns an empty array for empty activity arrays', () => {
      const result = filterTransactionsByDateRange(
        [] as any,
        '2024-01-01T00:00:00Z',
        '2024-03-01T00:00:00Z'
      );

      expect(result).toEqual([]);
    });
  });
});