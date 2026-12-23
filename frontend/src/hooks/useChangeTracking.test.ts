import { renderHook, act } from '@testing-library/react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { useChangeTracking } from './useChangeTracking';

describe('useChangeTracking', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('records changes from multiple authors with attribution', () => {
    const { result } = renderHook(() => useChangeTracking('draft-1'));

    act(() => {
      result.current.trackChange('u1', 'Alice', 'amount', '100', '150');
    });
    act(() => {
      result.current.trackChange('u2', 'Bob', 'memo', 'old', 'new');
    });

    expect(result.current.changes).toHaveLength(2);
    // Newest first
    expect(result.current.changes[0].userName).toBe('Bob');
    expect(result.current.changes[0].field).toBe('memo');
    expect(result.current.changes[1].userName).toBe('Alice');
    expect(result.current.changes[1].oldValue).toBe('100');
    expect(result.current.changes[1].newValue).toBe('150');
  });

  it('orders loaded changes newest-first when changes arrived out of order', () => {
    // Simulate out-of-order arrivals persisted previously.
    localStorage.setItem(
      'draft_changes_draft-2',
      JSON.stringify([
        { id: 'c1', draftId: 'draft-2', userId: 'u1', userName: 'Alice', field: 'amount', oldValue: '100', newValue: '200', timestamp: 1000 },
        { id: 'c3', draftId: 'draft-2', userId: 'u1', userName: 'Alice', field: 'amount', oldValue: '200', newValue: '300', timestamp: 3000 },
        { id: 'c2', draftId: 'draft-2', userId: 'u1', userName: 'Alice', field: 'amount', oldValue: '150', newValue: '250', timestamp: 2000 },
      ]),
    );

    const { result } = renderHook(() => useChangeTracking('draft-2'));

    expect(result.current.changes.map((c) => c.id)).toEqual(['c3', 'c2', 'c1']);
    expect(result.current.changes.map((c) => c.timestamp)).toEqual([3000, 2000, 1000]);
  });

  it('clearChanges marks the current draft state as accepted/saved baseline', () => {
    const { result } = renderHook(() => useChangeTracking('draft-3'));

    act(() => {
      result.current.trackChange('u1', 'Alice', 'amount', '100', '150');
    });
    act(() => {
      result.current.trackChange('u1', 'Alice', 'memo', '', 'hello');
    });

    // Before clear, getChanges reports fields changed since initial state.
    expect(result.current.getChanges().length).toBeGreaterThan(0);

    act(() => {
      result.current.clearChanges();
    });

    // After accepting/saving, no pending changes relative to baseline.
    expect(result.current.getChanges()).toEqual([]);
    // History remains visible for audit.
    expect(result.current.changes).toHaveLength(2);
  });
});
