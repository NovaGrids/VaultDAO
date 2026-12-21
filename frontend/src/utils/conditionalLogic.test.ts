import { describe, it, expect } from 'vitest';
import {
  calculateFieldVisibility,
  calculateFieldRequiredState,
  validateConditionalLogic,
} from './conditionalLogic';
import type { FormField, ConditionalLogic, ConditionalRule } from '../types';

const makeField = (overrides: Partial<FormField> = {}): FormField => ({
  id: 'field-1',
  type: 'text',
  label: 'Field 1',
  name: 'field1',
  required: false,
  ...overrides,
});

const makeRule = (overrides: Partial<ConditionalRule> = {}): ConditionalRule => ({
  id: 'rule-1',
  fieldId: 'field-1',
  operator: 'equals',
  value: 'yes',
  action: 'show',
  ...overrides,
});

const makeLogic = (rules: ConditionalRule[]): ConditionalLogic => ({
  rules,
  logicType: 'all',
});

describe('validateConditionalLogic', () => {
  it('accepts acyclic conditional logic', () => {
    const fields: FormField[] = [
      makeField({
        id: 'a',
        conditionalLogic: makeLogic([makeRule({ id: 'r1', fieldId: 'b', action: 'show' })]),
      }),
      makeField({
        id: 'b',
        conditionalLogic: makeLogic([makeRule({ id: 'r2', fieldId: 'c', action: 'show' })]),
      }),
      makeField({ id: 'c' }),
    ];

    const result = validateConditionalLogic(fields);
    expect(result.valid).toBe(true);
    expect(result.errors).toHaveLength(0);
  });

  it('accepts fields without conditional logic', () => {
    const fields: FormField[] = [makeField({ id: 'a' }), makeField({ id: 'b' })];
    const result = validateConditionalLogic(fields);
    expect(result.valid).toBe(true);
    expect(result.errors).toHaveLength(0);
  });

  it('rejects a direct circular condition A -> B -> A', () => {
    const fields: FormField[] = [
      makeField({
        id: 'a',
        conditionalLogic: makeLogic([makeRule({ id: 'r1', fieldId: 'b', action: 'show' })]),
      }),
      makeField({
        id: 'b',
        conditionalLogic: makeLogic([makeRule({ id: 'r2', fieldId: 'a', action: 'show' })]),
      }),
    ];

    const result = validateConditionalLogic(fields);
    expect(result.valid).toBe(false);
    expect(result.errors.length).toBeGreaterThan(0);
    expect(result.errors.some((e) => /circular/i.test(e))).toBe(true);
  });

  it('rejects a self-referencing condition A -> A', () => {
    const fields: FormField[] = [
      makeField({
        id: 'a',
        conditionalLogic: makeLogic([makeRule({ id: 'r1', fieldId: 'a', action: 'show' })]),
      }),
    ];

    const result = validateConditionalLogic(fields);
    expect(result.valid).toBe(false);
    expect(result.errors.length).toBeGreaterThan(0);
  });

  it('rejects longer cycles A -> B -> C -> A', () => {
    const fields: FormField[] = [
      makeField({
        id: 'a',
        conditionalLogic: makeLogic([makeRule({ id: 'r1', fieldId: 'b', action: 'show' })]),
      }),
      makeField({
        id: 'b',
        conditionalLogic: makeLogic([makeRule({ id: 'r2', fieldId: 'c', action: 'show' })]),
      }),
      makeField({
        id: 'c',
        conditionalLogic: makeLogic([makeRule({ id: 'r3', fieldId: 'a', action: 'show' })]),
      }),
    ];

    const result = validateConditionalLogic(fields);
    expect(result.valid).toBe(false);
    expect(result.errors.length).toBeGreaterThan(0);
    expect(result.errors.some((e) => /circular/i.test(e))).toBe(true);
  });

  it('accepts a diamond DAG (no cycle)', () => {
    const fields: FormField[] = [
      makeField({
        id: 'a',
        conditionalLogic: makeLogic([makeRule({ id: 'r1', fieldId: 'b', action: 'show' })]),
      }),
      makeField({
        id: 'b',
        conditionalLogic: makeLogic([makeRule({ id: 'r2', fieldId: 'd', action: 'show' })]),
      }),
      makeField({
        id: 'c',
        conditionalLogic: makeLogic([makeRule({ id: 'r3', fieldId: 'd', action: 'show' })]),
      }),
      makeField({ id: 'd' }),
    ];

    const result = validateConditionalLogic(fields);
    expect(result.valid).toBe(true);
    expect(result.errors).toHaveLength(0);
  });
});

describe('calculateFieldVisibility', () => {
  it('hides target field when a show rule condition is unmet', () => {
    const fields: FormField[] = [
      makeField({ id: 'controller', name: 'controller', value: 'no' }),
      makeField({
        id: 'target',
        name: 'target',
        conditionalLogic: makeLogic([
          makeRule({ id: 'r1', fieldId: 'controller', operator: 'equals', value: 'yes', action: 'show' }),
        ]),
      }),
    ];

    const visibility = calculateFieldVisibility(fields);
    expect(visibility['target']).toBe(false);
  });

  it('shows target field when a show rule condition is met', () => {
    const fields: FormField[] = [
      makeField({ id: 'controller', name: 'controller', value: 'yes' }),
      makeField({
        id: 'target',
        name: 'target',
        conditionalLogic: makeLogic([
          makeRule({ id: 'r1', fieldId: 'controller', operator: 'equals', value: 'yes', action: 'show' }),
        ]),
      }),
    ];

    const visibility = calculateFieldVisibility(fields);
    expect(visibility['target']).toBe(true);
  });

  it('hides target field when a hide rule condition is met', () => {
    const fields: FormField[] = [
      makeField({ id: 'controller', name: 'controller', value: 'yes' }),
      makeField({
        id: 'target',
        name: 'target',
        conditionalLogic: makeLogic([
          makeRule({ id: 'r1', fieldId: 'controller', operator: 'equals', value: 'yes', action: 'hide' }),
        ]),
      }),
    ];

    const visibility = calculateFieldVisibility(fields);
    expect(visibility['target']).toBe(false);
  });

  it('shows target field when a hide rule condition is unmet', () => {
    const fields: FormField[] = [
      makeField({ id: 'controller', name: 'controller', value: 'no' }),
      makeField({
        id: 'target',
        name: 'target',
        conditionalLogic: makeLogic([
          makeRule({ id: 'r1', fieldId: 'controller', operator: 'equals', value: 'yes', action: 'hide' }),
        ]),
      }),
    ];

    const visibility = calculateFieldVisibility(fields);
    expect(visibility['target']).toBe(true);
  });

  it('evaluates nested/chained conditions and hides downstream fields when a parent is hidden', () => {
    const fields: FormField[] = [
      makeField({ id: 'a', name: 'a', value: 'no' }),
      makeField({
        id: 'b',
        name: 'b',
        value: 'yes',
        conditionalLogic: makeLogic([
          makeRule({ id: 'r1', fieldId: 'a', operator: 'equals', value: 'yes', action: 'show' }),
        ]),
      }),
      makeField({
        id: 'c',
        name: 'c',
        conditionalLogic: makeLogic([
          makeRule({ id: 'r2', fieldId: 'b', operator: 'equals', value: 'yes', action: 'show' }),
        ]),
      }),
    ];

    const visibility = calculateFieldVisibility(fields);
    expect(visibility['b']).toBe(false);
    // b is hidden, so c's controlling field is not visible -> c should be hidden
    expect(visibility['c']).toBe(false);
  });

  it('evaluates chained conditions when parent is visible', () => {
    const fields: FormField[] = [
      makeField({ id: 'a', name: 'a', value: 'yes' }),
      makeField({
        id: 'b',
        name: 'b',
        value: 'yes',
        conditionalLogic: makeLogic([
          makeRule({ id: 'r1', fieldId: 'a', operator: 'equals', value: 'yes', action: 'show' }),
        ]),
      }),
      makeField({
        id: 'c',
        name: 'c',
        conditionalLogic: makeLogic([
          makeRule({ id: 'r2', fieldId: 'b', operator: 'equals', value: 'yes', action: 'show' }),
        ]),
      }),
    ];

    const visibility = calculateFieldVisibility(fields);
    expect(visibility['b']).toBe(true);
    expect(visibility['c']).toBe(true);
  });

  it('keeps fields without conditional logic visible', () => {
    const fields: FormField[] = [makeField({ id: 'plain', name: 'plain' })];
    const visibility = calculateFieldVisibility(fields);
    expect(visibility['plain']).toBe(true);
  });
});

describe('calculateFieldRequiredState', () => {
  it('marks a required field optional when its controlling field is hidden/unmet', () => {
    const fields: FormField[] = [
      makeField({ id: 'controller', name: 'controller', value: 'no' }),
      makeField({
        id: 'target',
        name: 'target',
        required: true,
        conditionalLogic: makeLogic([
          makeRule({ id: 'r1', fieldId: 'controller', operator: 'equals', value: 'yes', action: 'show' }),
        ]),
      }),
    ];

    const requiredState = calculateFieldRequiredState(fields);
    expect(requiredState['target']).toBe(false);
  });

  it('keeps a required field required when its controlling field condition is met', () => {
    const fields: FormField[] = [
      makeField({ id: 'controller', name: 'controller', value: 'yes' }),
      makeField({
        id: 'target',
        name: 'target',
        required: true,
        conditionalLogic: makeLogic([
          makeRule({ id: 'r1', fieldId: 'controller', operator: 'equals', value: 'yes', action: 'show' }),
        ]),
      }),
    ];

    const requiredState = calculateFieldRequiredState(fields);
    expect(requiredState['target']).toBe(true);
  });

  it('applies setRequired rule when condition is met', () => {
    const fields: FormField[] = [
      makeField({ id: 'controller', name: 'controller', value: 'yes' }),
      makeField({
        id: 'target',
        name: 'target',
        required: false,
        conditionalLogic: makeLogic([
          makeRule({ id: 'r1', fieldId: 'controller', operator: 'equals', value: 'yes', action: 'setRequired' }),
        ]),
      }),
    ];

    const requiredState = calculateFieldRequiredState(fields);
    expect(requiredState['target']).toBe(true);
  });

  it('does not apply setRequired rule when condition is unmet', () => {
    const fields: FormField[] = [
      makeField({ id: 'controller', name: 'controller', value: 'no' }),
      makeField({
        id: 'target',
        name: 'target',
        required: false,
        conditionalLogic: makeLogic([
          makeRule({ id: 'r1', fieldId: 'controller', operator: 'equals', value: 'yes', action: 'setRequired' }),
        ]),
      }),
    ];

    const requiredState = calculateFieldRequiredState(fields);
    expect(requiredState['target']).toBe(false);
  });

  it('applies setOptional rule when condition is met', () => {
    const fields: FormField[] = [
      makeField({ id: 'controller', name: 'controller', value: 'yes' }),
      makeField({
        id: 'target',
        name: 'target',
        required: true,
        conditionalLogic: makeLogic([
          makeRule({ id: 'r1', fieldId: 'controller', operator: 'equals', value: 'yes', action: 'setOptional' }),
        ]),
      }),
    ];

    const requiredState = calculateFieldRequiredState(fields);
    expect(requiredState['target']).toBe(false);
  });

  it('does not apply setOptional rule when condition is unmet', () => {
    const fields: FormField[] = [
      makeField({ id: 'controller', name: 'controller', value: 'no' }),
      makeField({
        id: 'target',
        name: 'target',
        required: true,
        conditionalLogic: makeLogic([
          makeRule({ id: 'r1', fieldId: 'controller', operator: 'equals', value: 'yes', action: 'setOptional' }),
        ]),
      }),
    ];

    const requiredState = calculateFieldRequiredState(fields);
    expect(requiredState['target']).toBe(true);
  });

  it('preserves required state for fields without conditional logic', () => {
    const fields: FormField[] = [
      makeField({ id: 'req', name: 'req', required: true }),
      makeField({ id: 'opt', name: 'opt', required: false }),
    ];

    const requiredState = calculateFieldRequiredState(fields);
    expect(requiredState['req']).toBe(true);
    expect(requiredState['opt']).toBe(false);
  });
});

describe('operator evaluation', () => {
  const visibilityFor = (operator: ConditionalRule['operator'], value: string, fieldValue: unknown) => {
    const fields: FormField[] = [
      makeField({ id: 'controller', name: 'controller', value: fieldValue as string }),
      makeField({
        id: 'target',
        name: 'target',
        conditionalLogic: makeLogic([
          makeRule({ id: 'r1', fieldId: 'controller', operator, value, action: 'show' }),
        ]),
      }),
    ];
    return calculateFieldVisibility(fields)['target'];
  };

  it('equals', () => {
    expect(visibilityFor('equals', 'yes', 'yes')).toBe(true);
    expect(visibilityFor('equals', 'yes', 'no')).toBe(false);
  });

  it('notEquals', () => {
    expect(visibilityFor('notEquals', 'yes', 'no')).toBe(true);
    expect(visibilityFor('notEquals', 'yes', 'yes')).toBe(false);
  });

  it('greaterThan', () => {
    expect(visibilityFor('greaterThan', '10', '15')).toBe(true);
    expect(visibilityFor('greaterThan', '10', '5')).toBe(false);
    expect(visibilityFor('greaterThan', '10', '10')).toBe(false);
  });

  it('lessThan', () => {
    expect(visibilityFor('lessThan', '10', '5')).toBe(true);
    expect(visibilityFor('lessThan', '10', '15')).toBe(false);
    expect(visibilityFor('lessThan', '10', '10')).toBe(false);
  });

  it('contains', () => {
    expect(visibilityFor('contains', 'abc', 'xxabcxx')).toBe(true);
    expect(visibilityFor('contains', 'abc', 'xyz')).toBe(false);
  });

  it('isEmpty', () => {
    expect(visibilityFor('isEmpty', '', '')).toBe(true);
    expect(visibilityFor('isEmpty', '', 'something')).toBe(false);
  });

  it('isNotEmpty', () => {
    expect(visibilityFor('isNotEmpty', '', 'something')).toBe(true);
    expect(visibilityFor('isNotEmpty', '', '')).toBe(false);
  });
});