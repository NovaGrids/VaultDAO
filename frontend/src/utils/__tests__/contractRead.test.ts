import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchAllContractEvents, type RawContractEvent } from '../contractRead';
import { env } from '../../config/env';

interface RpcRequest {
  id: number;
  method: string;
  params: {
    startLedger?: number;
    filters: unknown[];
    pagination: { limit: number; cursor?: string };
  };
}

const fetchMock = vi.fn();

function jsonResponse(body: unknown, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

/** Queue one getEvents page. */
function queuePage(events: RawContractEvent[], cursor?: string) {
  fetchMock.mockResolvedValueOnce(jsonResponse({ result: { events, cursor } }));
}

function makeEvents(...ids: string[]): RawContractEvent[] {
  return ids.map((id) => ({ id }));
}

function requests(): RpcRequest[] {
  return fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body));
}

const ids = (events: RawContractEvent[]) => events.map((event) => event.id);

describe('fetchAllContractEvents', () => {
  beforeEach(() => {
    fetchMock.mockReset();
    // Fail loudly if the loop asks for more pages than a test queued
    fetchMock.mockImplementation(async () => {
      throw new Error('unexpected getEvents request');
    });
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => vi.unstubAllGlobals());

  describe('paging', () => {
    it('concatenates multiple pages in order', async () => {
      queuePage(makeEvents('a', 'b'), 'cur-1');
      queuePage(makeEvents('c', 'd'), 'cur-2');
      queuePage(makeEvents('e'), 'cur-3');

      const events = await fetchAllContractEvents({ startLedger: 100, pageSize: 2 });

      expect(ids(events)).toEqual(['a', 'b', 'c', 'd', 'e']);
      expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    it('sends startLedger on the first request and only the cursor afterwards', async () => {
      queuePage(makeEvents('a'), 'cur-1');
      queuePage(makeEvents('b'), 'cur-2');
      queuePage([]);

      await fetchAllContractEvents({ startLedger: 100, pageSize: 1 });

      expect(fetchMock.mock.calls.every(([url]) => url === env.sorobanRpcUrl)).toBe(true);
      const filters = [{ type: 'contract', contractIds: [env.contractId] }];
      expect(requests()).toEqual([
        {
          jsonrpc: '2.0',
          id: 1,
          method: 'getEvents',
          params: { startLedger: 100, filters, pagination: { limit: 1 } },
        },
        {
          jsonrpc: '2.0',
          id: 2,
          method: 'getEvents',
          params: { filters, pagination: { limit: 1, cursor: 'cur-1' } },
        },
        {
          jsonrpc: '2.0',
          id: 3,
          method: 'getEvents',
          params: { filters, pagination: { limit: 1, cursor: 'cur-2' } },
        },
      ]);
    });

    it('falls back to the last event for the next cursor', async () => {
      queuePage([{ id: 'a' }, { id: 'b', pagingToken: 'token-b' }]);
      queuePage([{ id: 'c' }, { id: 'd' }]);
      queuePage([]);

      const events = await fetchAllContractEvents({ startLedger: 1, pageSize: 2 });

      expect(ids(events)).toEqual(['a', 'b', 'c', 'd']);
      expect(requests().map((r) => r.params.pagination.cursor)).toEqual([undefined, 'token-b', 'd']);
    });

    it('defaults to 200 events per page and clamps startLedger to 1', async () => {
      queuePage([]);
      await fetchAllContractEvents({ startLedger: -50 });
      expect(requests()[0].params).toMatchObject({ startLedger: 1, pagination: { limit: 200 } });
    });
  });

  describe('stopping', () => {
    it('stops on an empty page even if the RPC still returns a cursor', async () => {
      queuePage(makeEvents('a', 'b'), 'cur-1');
      queuePage([], 'cur-2');

      const events = await fetchAllContractEvents({ startLedger: 1, pageSize: 2 });

      expect(ids(events)).toEqual(['a', 'b']);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('returns nothing after one request when the first page is empty', async () => {
      queuePage([], 'cur-1');
      await expect(fetchAllContractEvents({ startLedger: 1 })).resolves.toEqual([]);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('treats a result without events as an empty page', async () => {
      fetchMock.mockResolvedValueOnce(jsonResponse({ result: { latestLedger: 5 } }));
      await expect(fetchAllContractEvents({ startLedger: 1 })).resolves.toEqual([]);
    });

    it('stops on a short page without another request', async () => {
      queuePage(makeEvents('a'), 'cur-1');
      const events = await fetchAllContractEvents({ startLedger: 1, pageSize: 2 });
      expect(ids(events)).toEqual(['a']);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('stops when the cursor does not advance', async () => {
      queuePage(makeEvents('a'), 'stuck');
      queuePage(makeEvents('b'), 'stuck');
      const events = await fetchAllContractEvents({ startLedger: 1, pageSize: 1 });
      expect(ids(events)).toEqual(['a', 'b']);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('follows no more than maxPages full pages', async () => {
      queuePage(makeEvents('a'), 'cur-1');
      queuePage(makeEvents('b'), 'cur-2');
      const events = await fetchAllContractEvents({ startLedger: 1, pageSize: 1, maxPages: 2 });
      expect(ids(events)).toEqual(['a', 'b']);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });
  });

  describe('errors', () => {
    it('propagates an RPC error message', async () => {
      fetchMock.mockResolvedValueOnce(
        jsonResponse({ error: { code: -32600, message: 'startLedger must be within range' } })
      );
      await expect(fetchAllContractEvents({ startLedger: 1 })).rejects.toThrow(
        'startLedger must be within range'
      );
    });

    it('uses a generic message when the RPC error has none', async () => {
      fetchMock.mockResolvedValueOnce(jsonResponse({ error: { code: -32603 } }));
      await expect(fetchAllContractEvents({ startLedger: 1 })).rejects.toThrow('getEvents failed');
    });

    it('rejects rather than returning partial results when a later page fails', async () => {
      queuePage(makeEvents('a'), 'cur-1');
      fetchMock.mockResolvedValueOnce(jsonResponse({ error: { message: 'cursor expired' } }));
      await expect(fetchAllContractEvents({ startLedger: 1, pageSize: 1 })).rejects.toThrow(
        'cursor expired'
      );
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('rejects on an HTTP error whose body is not a JSON-RPC error', async () => {
      queuePage(makeEvents('a'), 'cur-1');
      fetchMock.mockResolvedValueOnce(jsonResponse({ message: 'rate limited' }, 429));
      await expect(fetchAllContractEvents({ startLedger: 1, pageSize: 1 })).rejects.toThrow(
        'HTTP 429'
      );
    });

    it('propagates a network failure', async () => {
      fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
      await expect(fetchAllContractEvents({ startLedger: 1 })).rejects.toThrow('Failed to fetch');
    });
  });
});
