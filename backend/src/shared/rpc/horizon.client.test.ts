import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  HorizonClient,
  HorizonError,
  type FetchLike,
  type FetchResponseLike,
} from './horizon.client';

interface RecordedCall {
  url: string;
  init?: RequestInit;
}

function makeResponse(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): FetchResponseLike {
  const headerMap = new Map(
    Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]),
  );
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: String(status),
    headers: {
      get: (name: string) => headerMap.get(name.toLowerCase()) ?? null,
    },
    text: async () => text,
    json: async () => (typeof body === 'string' ? JSON.parse(body) : body),
  };
}

function makeFetch(
  handler: (url: string, init?: RequestInit) => Promise<FetchResponseLike>,
): { fetchFn: FetchLike; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const fetchFn: FetchLike = async (url, init) => {
    calls.push({ url: String(url), init });
    return handler(String(url), init);
  };
  return { fetchFn, calls };
}

function createClient(fetchFn: FetchLike, overrides: Record<string, unknown> = {}) {
  return new HorizonClient({
    baseUrl: 'https://horizon.test',
    fetchFn,
    retryDelayMs: 0,
    maxRetries: 2,
    timeoutMs: 1000,
    ...overrides,
  } as never);
}

describe('HorizonClient', () => {
  it('returns parsed JSON on 200 success', async () => {
    const payload = { _embedded: { records: [{ id: '1' }] } };
    const { fetchFn, calls } = makeFetch(async () => makeResponse(200, payload));
    const client = createClient(fetchFn);

    const result = await client.get('/accounts/GABC');

    assert.deepEqual(result, payload);
    assert.equal(calls.length, 1);
    assert.match(calls[0].url, /\/accounts\/GABC$/);
  });

  it('throws a HorizonError with status 404 (never a plain Error)', async () => {
    const { fetchFn } = makeFetch(async () =>
      makeResponse(404, { status: 404, title: 'Resource Missing' }),
    );
    const client = createClient(fetchFn);

    await assert.rejects(
      () => client.get('/accounts/GMISSING'),
      (err: unknown) => {
        assert.ok(err instanceof HorizonError, 'expected HorizonError');
        assert.ok(err instanceof Error);
        assert.equal(err.constructor, HorizonError);
        assert.equal(err.status, 404);
        assert.equal(err.name, 'HorizonError');
        return true;
      },
    );
  });

  it('retries on 429 and honours Retry-After', async () => {
    let attempt = 0;
    const { fetchFn, calls } = makeFetch(async () => {
      attempt += 1;
      if (attempt === 1) {
        return makeResponse(
          429,
          { status: 429, title: 'Rate Limit Exceeded' },
          { 'Retry-After': '1' },
        );
      }
      return makeResponse(200, { ok: true });
    });
    const client = createClient(fetchFn);

    const started = Date.now();
    const result = await client.get('/ledgers');
    const elapsed = Date.now() - started;

    assert.deepEqual(result, { ok: true });
    assert.equal(calls.length, 2);
    assert.ok(elapsed >= 900, `expected Retry-After delay, got ${elapsed}ms`);
  });

  it('throws HorizonError with status 429 when retries are exhausted', async () => {
    const { fetchFn, calls } = makeFetch(async () =>
      makeResponse(
        429,
        { status: 429, title: 'Rate Limit Exceeded' },
        { 'Retry-After': '0' },
      ),
    );
    const client = createClient(fetchFn, { maxRetries: 1 });

    await assert.rejects(
      () => client.get('/ledgers'),
      (err: unknown) => {
        assert.ok(err instanceof HorizonError);
        assert.equal(err.status, 429);
        return true;
      },
    );
    assert.equal(calls.length, 2);
  });

  it('retries on 5xx and succeeds when a later attempt is 200', async () => {
    let attempt = 0;
    const { fetchFn, calls } = makeFetch(async () => {
      attempt += 1;
      if (attempt < 3) {
        return makeResponse(503, { status: 503, title: 'Service Unavailable' });
      }
      return makeResponse(200, { recovered: true });
    });
    const client = createClient(fetchFn, { maxRetries: 3 });

    const result = await client.get('/transactions');

    assert.deepEqual(result, { recovered: true });
    assert.equal(calls.length, 3);
  });

  it('throws HorizonError with the 5xx status after exhausting retries', async () => {
    const { fetchFn, calls } = makeFetch(async () =>
      makeResponse(500, { status: 500, title: 'Internal Server Error' }),
    );
    const client = createClient(fetchFn, { maxRetries: 2 });

    await assert.rejects(
      () => client.get('/transactions'),
      (err: unknown) => {
        assert.ok(err instanceof HorizonError);
        assert.equal(err.status, 500);
        assert.notEqual(err.constructor, Error);
        return true;
      },
    );
    assert.equal(calls.length, 3);
  });

  it('does not retry on 404', async () => {
    const { fetchFn, calls } = makeFetch(async () =>
      makeResponse(404, { status: 404, title: 'Resource Missing' }),
    );
    const client = createClient(fetchFn, { maxRetries: 3 });

    await assert.rejects(() => client.get('/accounts/GMISSING'));
    assert.equal(calls.length, 1);
  });

  it('aborts and throws HorizonError on timeout', async () => {
    const { fetchFn } = makeFetch(
      (_url, init) =>
        new Promise<FetchResponseLike>((_resolve, reject) => {
          const signal = init?.signal;
          if (signal) {
            if (signal.aborted) {
              reject(new DOMException('Aborted', 'AbortError'));
              return;
            }
            signal.addEventListener('abort', () => {
              reject(new DOMException('Aborted', 'AbortError'));
            });
          }
        }),
    );
    const client = createClient(fetchFn, { timeoutMs: 25, maxRetries: 0 });

    await assert.rejects(
      () => client.get('/slow'),
      (err: unknown) => {
        assert.ok(err instanceof HorizonError, 'expected HorizonError on timeout');
        assert.equal(err.constructor, HorizonError);
        return true;
      },
    );
  });
});