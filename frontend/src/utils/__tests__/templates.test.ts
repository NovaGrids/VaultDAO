import { describe, it, expect, beforeEach } from 'vitest';
import {
  ImmutableTemplateError,
  MissingVariableError,
  TemplateNotFoundError,
  deactivateTemplate,
  deleteTemplate,
  extractTemplateVariables,
  getTemplateById,
  interpolateTemplate,
  updateTemplate,
  type ProposalTemplate,
} from '../templates';

function template(overrides: Partial<ProposalTemplate> = {}): ProposalTemplate {
  return {
    id: 'custom-test',
    name: 'Test',
    category: 'Payroll',
    description: '',
    recipient: '{{employee_address}}',
    amount: '{{salary}}',
    token: 'USDC',
    memo: 'Salary for {{month}} ({{employee_address}})',
    isDefault: false,
    isActive: true,
    version: 1,
    usageCount: 0,
    lastUsedAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

beforeEach(() => {
  localStorage.clear();
});

describe('extractTemplateVariables (#2354)', () => {
  it('returns each variable once, in order of first appearance', () => {
    const { variableNames, variables } = extractTemplateVariables(template());
    expect(variableNames).toEqual(['employee_address', 'salary', 'month']);
    expect(variables).toEqual({ employee_address: '', salary: '', month: '' });
  });

  it('returns nothing for a template without placeholders', () => {
    expect(extractTemplateVariables(template({ recipient: 'GABC', amount: '10', memo: 'fixed' })).variableNames).toEqual([]);
  });

  it('gives the same result on repeated calls', () => {
    const t = template();
    expect(extractTemplateVariables(t)).toEqual(extractTemplateVariables(t));
  });
});

describe('interpolateTemplate (#2354)', () => {
  const values = { employee_address: 'GEMPLOYEE', salary: '5000', month: 'March' };

  it('replaces every placeholder, including repeats', () => {
    expect(interpolateTemplate(template(), values)).toEqual({
      recipient: 'GEMPLOYEE',
      amount: '5000',
      token: 'USDC',
      memo: 'Salary for March (GEMPLOYEE)',
    });
  });

  it('throws MissingVariableError naming the missing variable', () => {
    const { month: _month, ...partial } = values;
    expect(() => interpolateTemplate(template(), partial)).toThrow(MissingVariableError);
    expect(() => interpolateTemplate(template(), partial)).toThrow('Missing required variable: month');
  });

  it('accepts an empty string as a provided value', () => {
    expect(interpolateTemplate(template(), { ...values, month: '' }).memo).toBe('Salary for  (GEMPLOYEE)');
  });

  it('does not re-interpolate values that contain {{ placeholders', () => {
    const result = interpolateTemplate(template(), { ...values, month: '{{salary}}', salary: '{{month}}' });
    expect(result.amount).toBe('{{month}}');
    expect(result.memo).toBe('Salary for {{salary}} (GEMPLOYEE)');
  });

  it('leaves the token untouched even if it looks like a placeholder', () => {
    expect(interpolateTemplate(template({ token: '{{token}}' }), values).token).toBe('{{token}}');
  });
});

describe('built-in templates are immutable (#2354)', () => {
  it('ships a default payroll template', () => {
    expect(getTemplateById('default-payroll')?.isDefault).toBe(true);
  });

  it('rejects updating a default template', () => {
    expect(() => updateTemplate('default-payroll', { name: 'Hacked' })).toThrow(ImmutableTemplateError);
    expect(getTemplateById('default-payroll')?.name).toBe('Monthly Payroll');
  });

  it('rejects deleting or deactivating a default template', () => {
    expect(() => deleteTemplate('default-payroll')).toThrow(ImmutableTemplateError);
    expect(() => deactivateTemplate('default-payroll')).toThrow(ImmutableTemplateError);
    expect(getTemplateById('default-payroll')).not.toBeNull();
  });

  it('reports an unknown id as not found rather than immutable', () => {
    expect(() => updateTemplate('does-not-exist', { name: 'x' })).toThrow(TemplateNotFoundError);
  });
});
