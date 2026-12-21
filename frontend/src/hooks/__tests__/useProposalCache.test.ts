import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  useBatchLoading,
  useProgressiveLoading,
  useProposalCache,
} from '../useProposalCache';

describe('useProposalCache', () => {
  beforeEach(() => {
    sessionStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns a miss before storing data, then returns a hit', () => {
    const { result } = renderHook(() => useProposalCache<{ id: string }>('cache-hit'));

    expect(result.current.get('proposal-1')).toBeNull();
    expect(result.current.has('proposal-1')).toBe(false);

    act(() => {
      result.current.set('proposal-1', { id: 'proposal-1' });
    });

    expect(result.current.get('proposal-1')).toEqual({ id: 'proposal-1' });
    expect(result.current.has('proposal-1')).toBe(true);
    expect(
      JSON.parse(sessionStorage.getItem('proposal_cache_cache-hit') ?? '{}')
    ).toHaveProperty('proposal-1.data.id', 'proposal-1');
  });

  it('invalidates an expired entry and removes it from persisted cache', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const { result } = renderHook(() => useProposalCache<string>('cache-expiry', 100));

    act(() => {
      result.current.set('proposal-1', 'cached');
    });
    vi.advanceTimersByTime(101);

    act(() => {
      expect(result.current.get('proposal-1')).toBeNull();
    });

    expect(result.current.has('proposal-1')).toBe(false);
    expect(
      JSON.parse(sessionStorage.getItem('proposal_cache_cache-expiry') ?? '{}')
    ).not.toHaveProperty('proposal-1');
  });

  it('treats a zero TTL as immediately expired', () => {
    const { result } = renderHook(() => useProposalCache<string>('cache-zero-ttl', 0));

    act(() => {
      result.current.set('proposal-1', 'cached');
    });

    expect(result.current.get('proposal-1')).toBeNull();
  });

  it('clears one key or the entire cache', () => {
    const { result } = renderHook(() => useProposalCache<string>('cache-clear'));

    act(() => {
      result.current.set('keep', 'one');
      result.current.set('remove', 'two');
    });
    act(() => {
      result.current.clear('remove');
    });

    expect(result.current.get('keep')).toBe('one');
    expect(result.current.get('remove')).toBeNull();

    act(() => {
      result.current.clear();
    });

    expect(result.current.get('keep')).toBeNull();
  });

  it('does not persist a cache update attempted after unmount', () => {
    const { result, unmount } = renderHook(() => useProposalCache<string>('cache-unmount'));
    const setCacheValue = result.current.set;
    const storageKey = 'proposal_cache_cache-unmount';

    unmount();
    act(() => {
      setCacheValue('proposal-1', 'late update');
    });

    expect(JSON.parse(sessionStorage.getItem(storageKey) ?? '{}')).not.toHaveProperty(
      'proposal-1'
    );
  });
});

describe('useProgressiveLoading', () => {
  it('reveals successive batches in original item order and resets', () => {
    const items = ['first', 'second', 'third', 'fourth', 'fifth'];
    const { result } = renderHook(() => useProgressiveLoading(items, 2));

    expect(result.current.displayedItems).toEqual(['first', 'second']);
    expect(result.current.hasMore).toBe(true);

    act(() => {
      result.current.loadMore();
    });
    expect(result.current.displayedItems).toEqual([
      'first',
      'second',
      'third',
      'fourth',
    ]);

    act(() => {
      result.current.loadMore();
    });
    expect(result.current.displayedItems).toEqual(items);
    expect(result.current.hasMore).toBe(false);

    act(() => {
      result.current.reset();
    });
    expect(result.current.displayedItems).toEqual(['first', 'second']);
  });
});

describe('useBatchLoading', () => {
  it('loads batches in order and reports the final partial batch', () => {
    const items = ['first', 'second', 'third', 'fourth', 'fifth'];
    const onBatchLoad = vi.fn();
    const { result } = renderHook(() => useBatchLoading(items, 2, onBatchLoad));

    expect(result.current.totalBatches).toBe(3);
    expect([...result.current.loadedBatches]).toEqual([0]);

    act(() => {
      result.current.loadBatch(1);
    });
    act(() => {
      result.current.loadBatch(2);
    });

    expect(onBatchLoad.mock.calls).toEqual([
      [['third', 'fourth'], 1],
      [['fifth'], 2],
    ]);
    expect([...result.current.loadedBatches]).toEqual([0, 1, 2]);
  });

  it('does not load a later batch before the next batch in sequence', () => {
    const items = ['first', 'second', 'third', 'fourth', 'fifth'];
    const onBatchLoad = vi.fn();
    const { result } = renderHook(() => useBatchLoading(items, 2, onBatchLoad));

    act(() => {
      result.current.loadBatch(2);
    });

    expect(onBatchLoad).not.toHaveBeenCalled();
    expect([...result.current.loadedBatches]).toEqual([0]);

    act(() => {
      result.current.loadBatch(1);
    });
    act(() => {
      result.current.loadBatch(2);
    });

    expect(onBatchLoad.mock.calls).toEqual([
      [['third', 'fourth'], 1],
      [['fifth'], 2],
    ]);
  });

  it('does not invoke a batch callback after unmount', () => {
    const onBatchLoad = vi.fn();
    const { result, unmount } = renderHook(() =>
      useBatchLoading(['first', 'second', 'third'], 2, onBatchLoad)
    );
    const loadBatch = result.current.loadBatch;

    unmount();
    loadBatch(1);

    expect(onBatchLoad).not.toHaveBeenCalled();
  });
});
