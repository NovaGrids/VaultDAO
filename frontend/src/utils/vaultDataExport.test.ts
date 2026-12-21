import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  toCSV,
  toJSON,
  filterByDateRange,
  deriveFinancialSummary,
  escapeCsvCell,
  downloadCSV,
  generatePdf,
} from './vaultDataExport';

describe('vaultDataExport', () => {
  describe('CSV formula-injection escaping', () => {
    it('escapes cells starting with =', () => {
      const csv = toCSV([{ name: '=SUM(A1:A2)' }]);
      expect(csv).toContain("'=SUM(A1:A2)");
      expect(csv).not.toMatch(/(^|,)"?=SUM/);
    });

    it('escapes cells starting with +', () => {
      const csv = toCSV([{ name: '+1+1' }]);
      expect(csv).toContain("'+1+1");
    });

    it('escapes cells starting with -', () => {
      const csv = toCSV([{ name: '-2+3' }]);
      expect(csv).toContain("'-2+3");
    });

    it('escapes cells starting with @', () => {
      const csv = toCSV([{ name: '@SUM(A1)' }]);
      expect(csv).toContain("'@SUM(A1)");
    });

    it('escapes cells starting with a tab', () => {
      const csv = toCSV([{ name: '\tmalicious' }]);
      expect(csv).toContain("'\tmalicious");
    });

    it('escapes cells starting with a carriage return', () => {
      const csv = toCSV([{ name: '\rmalicious' }]);
      expect(csv).toContain("'\rmalicious");
    });

    it('does not escape normal cells', () => {
      const csv = toCSV([{ name: 'Alice', amount: 100 }]);
      expect(csv).toContain('Alice');
      expect(csv).toContain('100');
      expect(csv).not.toContain("'Alice");
    });

    it('escapes formula prefixes via escapeCsvCell directly', () => {
      expect(escapeCsvCell('=1+1')).toBe("'=1+1");
      expect(escapeCsvCell('+1')).toBe("'+1");
      expect(escapeCsvCell('-1')).toBe("'-1");
      expect(escapeCsvCell('@x')).toBe("'@x");
      expect(escapeCsvCell('\tx')).toBe("'\tx");
      expect(escapeCsvCell('\rx')).toBe("'\rx");
      expect(escapeCsvCell('safe')).toBe('safe');
    });

    it('escapes formula prefixes in header cells as well', () => {
      const csv = toCSV([{ '=evil': 'value' }]);
      expect(csv).toContain("'=evil");
    });

    it('handles cells containing quotes and commas', () => {
      const csv = toCSV([{ name: 'Doe, "John"' }]);
      expect(csv).toContain('"Doe, ""John"""');
    });

    it('handles empty input', () => {
      expect(toCSV([])).toBe('');
    });
  });

  describe('toJSON', () => {
    it('serializes rows to JSON', () => {
      const rows = [{ name: 'Alice', amount: 100 }];
      const json = toJSON(rows);
      expect(JSON.parse(json)).toEqual(rows);
    });
  });

  describe('filterByDateRange', () => {
    const rows = [
      { id: 1, date: '2024-01-01' },
      { id: 2, date: '2024-02-15' },
      { id: 3, date: '2024-03-20' },
      { id: 4, date: '2024-04-30' },
    ];

    it('filters rows within the inclusive date range', () => {
      const result = filterByDateRange(rows, '2024-02-01', '2024-03-31');
      expect(result.map((r) => r.id)).toEqual([2, 3]);
    });

    it('includes rows exactly on the boundary dates', () => {
      const result = filterByDateRange(rows, '2024-01-01', '2024-04-30');
      expect(result.map((r) => r.id)).toEqual([1, 2, 3, 4]);
    });

    it('returns an empty array when no rows fall in range', () => {
      const result = filterByDateRange(rows, '2025-01-01', '2025-12-31');
      expect(result).toEqual([]);
    });

    it('handles rows with ISO datetime strings', () => {
      const dated = [
        { id: 1, date: '2024-02-10T12:00:00Z' },
        { id: 2, date: '2024-03-10T12:00:00Z' },
      ];
      const result = filterByDateRange(dated, '2024-02-01', '2024-02-28');
      expect(result.map((r) => r.id)).toEqual([1]);
    });

    it('returns all rows when no range is provided', () => {
      const result = filterByDateRange(rows);
      expect(result).toHaveLength(4);
    });
  });

  describe('deriveFinancialSummary', () => {
    it('computes totals from transaction rows', () => {
      const rows = [
        { amount: 100, type: 'income' },
        { amount: 50, type: 'income' },
        { amount: 30, type: 'expense' },
      ];
      const summary = deriveFinancialSummary(rows);
      expect(summary.totalIncome).toBe(150);
      expect(summary.totalExpenses).toBe(30);
      expect(summary.netBalance).toBe(120);
    });

    it('handles empty rows', () => {
      const summary = deriveFinancialSummary([]);
      expect(summary.totalIncome).toBe(0);
      expect(summary.totalExpenses).toBe(0);
      expect(summary.netBalance).toBe(0);
    });

    it('handles negative amounts', () => {
      const rows = [
        { amount: -25, type: 'expense' },
        { amount: 75, type: 'income' },
      ];
      const summary = deriveFinancialSummary(rows);
      expect(summary.totalIncome).toBe(75);
      expect(summary.totalExpenses).toBe(25);
      expect(summary.netBalance).toBe(50);
    });
  });

  describe('downloadCSV', () => {
    let createObjectURLSpy: ReturnType<typeof vi.spyOn>;
    let revokeObjectURLSpy: ReturnType<typeof vi.spyOn>;
    let clickSpy: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
      createObjectURLSpy = vi
        .spyOn(URL, 'createObjectURL')
        .mockReturnValue('blob:mock-url');
      revokeObjectURLSpy = vi
        .spyOn(URL, 'revokeObjectURL')
        .mockImplementation(() => {});
      clickSpy = vi
        .spyOn(HTMLAnchorElement.prototype, 'click')
        .mockImplementation(() => {});
    });

    afterEach(() => {
      createObjectURLSpy.mockRestore();
      revokeObjectURLSpy.mockRestore();
      clickSpy.mockRestore();
    });

    it('creates a blob URL and triggers a download', () => {
      downloadCSV([{ name: 'Alice' }], 'export.csv');
      expect(createObjectURLSpy).toHaveBeenCalledTimes(1);
      expect(clickSpy).toHaveBeenCalledTimes(1);
      expect(revokeObjectURLSpy).toHaveBeenCalledWith('blob:mock-url');
    });
  });

  describe('generatePdf', () => {
    it('is exported as a function', () => {
      expect(typeof generatePdf).toBe('function');
    });
  });
});