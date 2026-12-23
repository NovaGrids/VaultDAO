import { describe, it, expect } from 'vitest';
import {
  formatFieldValue,
  parseFieldValue,
  sanitizeFormData,
  validateField,
  validateForm,
} from '../formValidation';
import type { FormField, ValidationRule } from '../../types/formBuilder';

function field(overrides: Partial<FormField> = {}): FormField {
  return {
    id: 'f1',
    name: 'f1',
    label: 'Amount',
    type: 'text',
    required: false,
    validationRules: [],
    order: 0,
    ...overrides,
  } as FormField;
}

function rule(type: ValidationRule['type'], value?: ValidationRule['value'], message = `${type} failed`): ValidationRule {
  return { id: `r-${type}`, type, value, message };
}

describe('validateField (#2353)', () => {
  describe('required', () => {
    it.each([undefined, null, '', []])('rejects %j when required', (value) => {
      expect(validateField(field({ required: true }), value)).toEqual(['Amount is required']);
    });

    it('accepts a present value when required', () => {
      expect(validateField(field({ required: true }), 'x')).toEqual([]);
    });

    it('skips other rules for an empty optional field', () => {
      expect(validateField(field({ validationRules: [rule('minLength', 3)] }), '')).toEqual([]);
    });

    it('stops at the required error without running other rules', () => {
      const f = field({ required: true, validationRules: [rule('minLength', 3)] });
      expect(validateField(f, '')).toEqual(['Amount is required']);
    });
  });

  describe('min / max', () => {
    const f = field({ type: 'number', validationRules: [rule('min', 10), rule('max', 100)] });

    it('accepts the boundaries', () => {
      expect(validateField(f, 10)).toEqual([]);
      expect(validateField(f, 100)).toEqual([]);
    });

    it('rejects values outside the range', () => {
      expect(validateField(f, 9)).toEqual(['min failed']);
      expect(validateField(f, 101)).toEqual(['max failed']);
    });
  });

  describe('minLength / maxLength', () => {
    const f = field({ validationRules: [rule('minLength', 2), rule('maxLength', 4)] });

    it('accepts lengths within bounds', () => {
      expect(validateField(f, 'ab')).toEqual([]);
      expect(validateField(f, 'abcd')).toEqual([]);
    });

    it('rejects lengths outside bounds', () => {
      expect(validateField(f, 'a')).toEqual(['minLength failed']);
      expect(validateField(f, 'abcde')).toEqual(['maxLength failed']);
    });
  });

  describe('pattern rules', () => {
    it('applies a RegExp rule', () => {
      const f = field({ validationRules: [rule('regex', /^INV-\d+$/)] });
      expect(validateField(f, 'INV-42')).toEqual([]);
      expect(validateField(f, 'inv-42')).toEqual(['regex failed']);
    });

    it('applies a string pattern rule', () => {
      const f = field({ validationRules: [rule('regex', '^[a-z]+$')] });
      expect(validateField(f, 'abc')).toEqual([]);
      expect(validateField(f, 'abc1')).toEqual(['regex failed']);
    });

    it('fails closed on an invalid pattern', () => {
      const f = field({ validationRules: [rule('regex', '([')] });
      expect(validateField(f, 'anything')).toEqual(['regex failed']);
    });

    it('validates email and url rules', () => {
      expect(validateField(field({ validationRules: [rule('email')] }), 'a@b.co')).toEqual([]);
      expect(validateField(field({ validationRules: [rule('email')] }), 'not-an-email')).toEqual(['email failed']);
      expect(validateField(field({ validationRules: [rule('url')] }), 'https://vault.example')).toEqual([]);
      expect(validateField(field({ validationRules: [rule('url')] }), 'not a url')).toEqual(['url failed']);
    });

    it('runs a custom validator', () => {
      const custom: ValidationRule = { id: 'c', type: 'custom', message: 'must be even', customValidator: (v) => Number(v) % 2 === 0 };
      expect(validateField(field({ validationRules: [custom] }), 4)).toEqual([]);
      expect(validateField(field({ validationRules: [custom] }), 3)).toEqual(['must be even']);
    });
  });

  it('reports an invalid Stellar address for address fields', () => {
    expect(validateField(field({ type: 'address' }), 'not-an-address')).toEqual(['Invalid Stellar address']);
  });
});

describe('validateForm (#2353)', () => {
  const fields = [field({ id: 'a', label: 'A', required: true }), field({ id: 'b', label: 'B', required: true })];

  it('collects errors per field', () => {
    expect(validateForm(fields, { a: 'x' })).toEqual({ isValid: false, errors: { b: ['B is required'] } });
  });

  it('is valid when every field passes', () => {
    expect(validateForm(fields, { a: 'x', b: 'y' })).toEqual({ isValid: true, errors: {} });
  });

  it('skips hidden fields', () => {
    expect(validateForm(fields, { a: 'x' }, { a: true, b: false }).isValid).toBe(true);
  });
});

describe('sanitizeFormData (#2353)', () => {
  it('strips markup angle brackets and trims strings', () => {
    const out = sanitizeFormData({ memo: '  <script>alert(1)</script>  ', note: '<b>bold</b>' });
    expect(out.memo).toBe('scriptalert(1)/script');
    expect(out.note).toBe('bbold/b');
    expect(String(out.memo)).not.toMatch(/[<>]/);
  });

  it('sanitizes strings inside arrays and leaves other items alone', () => {
    expect(sanitizeFormData({ tags: [' <i>a</i> ', 'b'] }).tags).toEqual(['ia/i', 'b']);
  });

  it('passes through numbers, booleans and null unchanged', () => {
    expect(sanitizeFormData({ n: 5, ok: true, none: null } as never)).toEqual({ n: 5, ok: true, none: null });
  });

  it('does not mutate the input', () => {
    const input = { memo: '<x>' };
    sanitizeFormData(input);
    expect(input.memo).toBe('<x>');
  });
});

describe('parseFieldValue / formatFieldValue round-trip (#2353)', () => {
  it('round-trips numbers', () => {
    const parsed = parseFieldValue('1234.5', 'number');
    expect(parsed).toBe(1234.5);
    expect(formatFieldValue(parsed, 'number')).toBe((1234.5).toLocaleString());
  });

  it('round-trips dates through ISO strings', () => {
    const parsed = parseFieldValue('2026-01-15', 'date');
    expect(parsed).toBe('2026-01-15T00:00:00.000Z');
    expect(formatFieldValue(parsed, 'date')).toBe(new Date('2026-01-15T00:00:00.000Z').toLocaleDateString());
  });

  it('maps empty input to undefined and formats it as empty', () => {
    expect(parseFieldValue('', 'number')).toBeUndefined();
    expect(parseFieldValue('', 'date')).toBeUndefined();
    expect(parseFieldValue('', 'text')).toBeUndefined();
    expect(formatFieldValue(undefined, 'number')).toBe('');
    expect(formatFieldValue(null, 'text')).toBe('');
  });

  it('parses checkbox values', () => {
    expect(parseFieldValue('true', 'checkbox')).toBe(true);
    expect(parseFieldValue('1', 'checkbox')).toBe(true);
    expect(parseFieldValue('false', 'checkbox')).toBe(false);
  });

  it('joins arrays for display', () => {
    expect(formatFieldValue(['a', 'b'], 'multi-select')).toBe('a, b');
  });
});
