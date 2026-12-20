import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  validateRequestBody,
  validateBodyWithGuard,
  validateRequiredBodyProperties,
  validateBodyPropertyTypes,
} from './validateBody';
import { errorResponse, successResponse } from './response';

describe('validateBody helpers', () => {
  const requestId = 'req-123';
  const fixedTimestamp = '2024-01-01T00:00:00.000Z';

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(fixedTimestamp));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const expectErrorShape = (result: any, expectedCode?: string) => {
    expect(result).toBeDefined();
    expect(result.success).toBe(false);
    expect(result.error).toBeDefined();
    expect(typeof result.error.message).toBe('string');
    expect(result.error.message.length).toBeGreaterThan(0);
    expect(result.error.code).toBeDefined();
    if (expectedCode) {
      expect(result.error.code).toBe(expectedCode);
    }
    expect(result.meta).toBeDefined();
    expect(result.meta.requestId).toBe(requestId);
    expect(result.meta.timestamp).toBe(fixedTimestamp);
  };

  const expectSuccessShape = (result: any) => {
    expect(result).toBeDefined();
    expect(result.success).toBe(true);
    expect(result.data).toBeDefined();
  };

  describe('validateRequestBody', () => {
    it('accepts a valid object body', () => {
      const body = { name: 'Alice', age: 30 };
      const result = validateRequestBody(body, requestId);
      expectSuccessShape(result);
      expect(result.data).toEqual(body);
    });

    it('rejects null body', () => {
      const result = validateRequestBody(null, requestId);
      expectErrorShape(result);
    });

    it('rejects undefined body', () => {
      const result = validateRequestBody(undefined, requestId);
      expectErrorShape(result);
    });

    it('rejects array body', () => {
      const result = validateRequestBody([1, 2, 3], requestId);
      expectErrorShape(result);
    });

    it('rejects primitive string body', () => {
      const result = validateRequestBody('hello', requestId);
      expectErrorShape(result);
    });

    it('rejects primitive number body', () => {
      const result = validateRequestBody(42, requestId);
      expectErrorShape(result);
    });

    it('rejects primitive boolean body', () => {
      const result = validateRequestBody(true, requestId);
      expectErrorShape(result);
    });

    it('produces error shape matching response.ts', () => {
      const result = validateRequestBody(null, requestId);
      const expected = errorResponse('Invalid request body', 'INVALID_BODY', requestId);
      expect(result.success).toBe(expected.success);
      expect(result.error.code).toBe(expected.error.code);
      expect(result.meta.requestId).toBe(expected.meta.requestId);
      expect(result.meta.timestamp).toBe(expected.meta.timestamp);
    });
  });

  describe('validateBodyWithGuard', () => {
    const guard = (body: unknown): body is { name: string } =>
      typeof body === 'object' &&
      body !== null &&
      !Array.isArray(body) &&
      typeof (body as any).name === 'string';

    it('accepts a body that passes the guard', () => {
      const body = { name: 'Alice' };
      const result = validateBodyWithGuard(body, guard, requestId);
      expectSuccessShape(result);
      expect(result.data).toEqual(body);
    });

    it('rejects a body that fails the guard', () => {
      const body = { name: 123 };
      const result = validateBodyWithGuard(body, guard, requestId);
      expectErrorShape(result);
    });

    it('rejects null body', () => {
      const result = validateBodyWithGuard(null, guard, requestId);
      expectErrorShape(result);
    });

    it('rejects array body', () => {
      const result = validateBodyWithGuard([], guard, requestId);
      expectErrorShape(result);
    });

    it('rejects primitive body', () => {
      const result = validateBodyWithGuard('string', guard, requestId);
      expectErrorShape(result);
    });

    it('produces error shape matching response.ts', () => {
      const result = validateBodyWithGuard(null, guard, requestId);
      const expected = errorResponse('Invalid request body', 'INVALID_BODY', requestId);
      expect(result.success).toBe(expected.success);
      expect(result.error.code).toBe(expected.error.code);
      expect(result.meta.requestId).toBe(expected.meta.requestId);
      expect(result.meta.timestamp).toBe(expected.meta.timestamp);
    });
  });

  describe('validateRequiredBodyProperties', () => {
    it('accepts a body with all required properties', () => {
      const body = { name: 'Alice', age: 30 };
      const result = validateRequiredBodyProperties(body, ['name', 'age'], requestId);
      expectSuccessShape(result);
      expect(result.data).toEqual(body);
    });

    it('rejects a body missing a required property', () => {
      const body = { name: 'Alice' };
      const result = validateRequiredBodyProperties(body, ['name', 'age'], requestId);
      expectErrorShape(result);
    });

    it('rejects a body missing multiple required properties', () => {
      const body = {};
      const result = validateRequiredBodyProperties(body, ['name', 'age'], requestId);
      expectErrorShape(result);
    });

    it('rejects a body with a required property set to undefined', () => {
      const body = { name: 'Alice', age: undefined };
      const result = validateRequiredBodyProperties(body, ['name', 'age'], requestId);
      expectErrorShape(result);
    });

    it('rejects a body with a required property set to null', () => {
      const body = { name: 'Alice', age: null };
      const result = validateRequiredBodyProperties(body, ['name', 'age'], requestId);
      expectErrorShape(result);
    });

    it('allows extra fields beyond required properties', () => {
      const body = { name: 'Alice', age: 30, extra: 'value' };
      const result = validateRequiredBodyProperties(body, ['name', 'age'], requestId);
      expectSuccessShape(result);
      expect(result.data).toEqual(body);
    });

    it('rejects null body', () => {
      const result = validateRequiredBodyProperties(null, ['name'], requestId);
      expectErrorShape(result);
    });

    it('rejects array body', () => {
      const result = validateRequiredBodyProperties([], ['name'], requestId);
      expectErrorShape(result);
    });

    it('rejects primitive body', () => {
      const result = validateRequiredBodyProperties('string', ['name'], requestId);
      expectErrorShape(result);
    });

    it('produces error shape matching response.ts', () => {
      const result = validateRequiredBodyProperties({}, ['name'], requestId);
      const expected = errorResponse('Missing required properties', 'MISSING_REQUIRED_PROPERTIES', requestId);
      expect(result.success).toBe(expected.success);
      expect(result.error.code).toBe(expected.error.code);
      expect(result.meta.requestId).toBe(expected.meta.requestId);
      expect(result.meta.timestamp).toBe(expected.meta.timestamp);
    });
  });

  describe('validateBodyPropertyTypes', () => {
    const schema = {
      name: 'string',
      age: 'number',
      active: 'boolean',
    } as const;

    it('accepts a body with correct property types', () => {
      const body = { name: 'Alice', age: 30, active: true };
      const result = validateBodyPropertyTypes(body, schema, requestId);
      expectSuccessShape(result);
      expect(result.data).toEqual(body);
    });

    it('rejects a body with wrong property type', () => {
      const body = { name: 'Alice', age: 'thirty', active: true };
      const result = validateBodyPropertyTypes(body, schema, requestId);
      expectErrorShape(result);
    });

    it('rejects a body with multiple wrong property types', () => {
      const body = { name: 123, age: 'thirty', active: 'yes' };
      const result = validateBodyPropertyTypes(body, schema, requestId);
      expectErrorShape(result);
    });

    it('rejects a body missing a typed property', () => {
      const body = { name: 'Alice', age: 30 };
      const result = validateBodyPropertyTypes(body, schema, requestId);
      expectErrorShape(result);
    });

    it('allows extra fields not in the schema', () => {
      const body = { name: 'Alice', age: 30, active: true, extra: 'value' };
      const result = validateBodyPropertyTypes(body, schema, requestId);
      expectSuccessShape(result);
      expect(result.data).toEqual(body);
    });

    it('rejects null body', () => {
      const result = validateBodyPropertyTypes(null, schema, requestId);
      expectErrorShape(result);
    });

    it('rejects array body', () => {
      const result = validateBodyPropertyTypes([], schema, requestId);
      expectErrorShape(result);
    });

    it('rejects primitive body', () => {
      const result = validateBodyPropertyTypes('string', schema, requestId);
      expectErrorShape(result);
    });

    it('produces error shape matching response.ts', () => {
      const result = validateBodyPropertyTypes({ name: 123, age: 30, active: true }, schema, requestId);
      const expected = errorResponse('Invalid property types', 'INVALID_PROPERTY_TYPES', requestId);
      expect(result.success).toBe(expected.success);
      expect(result.error.code).toBe(expected.error.code);
      expect(result.meta.requestId).toBe(expected.meta.requestId);
      expect(result.meta.timestamp).toBe(expected.meta.timestamp);
    });
  });

  describe('response helper shape consistency', () => {
    it('successResponse has success true and data', () => {
      const result = successResponse({ ok: true }, requestId);
      expect(result.success).toBe(true);
      expect(result.data).toEqual({ ok: true });
      expect(result.meta.requestId).toBe(requestId);
      expect(result.meta.timestamp).toBe(fixedTimestamp);
    });

    it('errorResponse has success false, error message/code, and meta', () => {
      const result = errorResponse('Something went wrong', 'SOME_ERROR', requestId);
      expect(result.success).toBe(false);
      expect(result.error.message).toBe('Something went wrong');
      expect(result.error.code).toBe('SOME_ERROR');
      expect(result.meta.requestId).toBe(requestId);
      expect(result.meta.timestamp).toBe(fixedTimestamp);
    });
  });
});