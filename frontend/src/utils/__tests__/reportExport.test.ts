import { describe, it, expect } from 'vitest';
import { exportComplianceCSV, type ComplianceExportData } from '../reportExport';
import type { RuleResult } from '../complianceRules';

/** Split one CSV record into fields, honouring quoted fields and "" escapes. */
function parseCsvRecord(line: string): string[] {
  const fields: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        current += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      fields.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  fields.push(current);
  return fields;
}

async function readCsv(data: ComplianceExportData): Promise<string[][]> {
  const text = await exportComplianceCSV(data).text();
  return text.split('\n').map(parseCsvRecord);
}

const VAULT = 'CABCDE234567ABCDE234567ABCDE234567ABCDE234567ABCDE234567';

function rule(overrides: Partial<RuleResult> = {}): RuleResult {
  return {
    id: 'timelock',
    label: 'Timelock respected',
    evaluated: 12,
    violations: 0,
    status: 'compliant',
    ...overrides,
  };
}

function data(overrides: Partial<ComplianceExportData> = {}): ComplianceExportData {
  return {
    vaultAddress: VAULT,
    reportPeriod: { start: '2026-01-01', end: '2026-01-31' },
    complianceScore: 85,
    rules: [rule()],
    entries: [],
    reportType: 'Monthly',
    ...overrides,
  };
}

describe('exportComplianceCSV', () => {
  it('returns a UTF-8 CSV blob', () => {
    const blob = exportComplianceCSV(data());
    expect(blob.type).toBe('text/csv;charset=utf-8;');
  });

  it('writes the header row in a fixed column order', async () => {
    const [header] = await readCsv(data());
    expect(header).toEqual([
      'Rule',
      'Report Type',
      'Vault Address',
      'Period Start',
      'Period End',
      'Compliance Score',
      'Events Evaluated',
      'Violations',
      'Status',
    ]);
  });

  it('writes one row per rule with values in header order', async () => {
    const records = await readCsv(
      data({
        rules: [
          rule(),
          rule({ id: 'spend', label: 'Spending limit', evaluated: 4, violations: 2, status: 'review' }),
          rule({ id: 'signer', label: 'Signer quorum', evaluated: 0, violations: 0, status: 'not_evaluated' }),
        ],
      })
    );

    expect(records).toHaveLength(4);
    expect(records[1]).toEqual([
      'Timelock respected',
      'Monthly',
      VAULT,
      '2026-01-01',
      '2026-01-31',
      '85%',
      '12',
      '0',
      'COMPLIANT',
    ]);
    expect(records[2]).toEqual([
      'Spending limit',
      'Monthly',
      VAULT,
      '2026-01-01',
      '2026-01-31',
      '85%',
      '4',
      '2',
      'REVIEW',
    ]);
    expect(records[3][8]).toBe('NOT EVALUATED');
  });

  it('formats the compliance score as a percentage', async () => {
    const records = await readCsv(data({ complianceScore: 0 }));
    expect(records[1][5]).toBe('0%');

    const full = await readCsv(data({ complianceScore: 100 }));
    expect(full[1][5]).toBe('100%');
  });

  it('writes "Not evaluated" when there is no compliance score', async () => {
    const records = await readCsv(data({ complianceScore: null }));
    expect(records[1][5]).toBe('Not evaluated');
  });

  it('writes counts as plain integers without separators', async () => {
    const records = await readCsv(data({ rules: [rule({ evaluated: 1234567, violations: 1000 })] }));
    expect(records[1][6]).toBe('1234567');
    expect(records[1][7]).toBe('1000');
  });

  it('writes only the header row when there are no rules', async () => {
    const records = await readCsv(data({ rules: [] }));
    expect(records).toHaveLength(1);
  });

  it.each(['=', '+', '-', '@'])('escapes cells starting with "%s" so they are not run as formulas', async (ch) => {
    const payload = `${ch}HYPERLINK("http://evil.example","x")`;
    const records = await readCsv(
      data({
        reportType: payload,
        rules: [rule({ label: payload })],
      })
    );

    expect(records[1][0]).toBe(`'${payload}`);
    expect(records[1][1]).toBe(`'${payload}`);
  });

  it('escapes formula characters in the report period fields', async () => {
    const records = await readCsv(
      data({ reportPeriod: { start: '=1+1', end: '@SUM(A1:A2)' } })
    );
    expect(records[1][3]).toBe("'=1+1");
    expect(records[1][4]).toBe("'@SUM(A1:A2)");
  });

  it('quotes cells containing commas, quotes or newlines', async () => {
    const text = await exportComplianceCSV(
      data({ rules: [rule({ label: 'Limit, "daily"' })] })
    ).text();
    expect(text.split('\n')[1].startsWith('"Limit, ""daily"""')).toBe(true);
  });

  it('leaves normal text and the vault address untouched', async () => {
    const records = await readCsv(data());
    expect(records[1][0]).toBe('Timelock respected');
    expect(records[1][2]).toBe(VAULT);
  });
});
