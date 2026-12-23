import { act, renderHook } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { useIncidentWarRoom } from '../useIncidentWarRoom';
import type { IncidentSnapshot } from '../../types/incident';

const baseSnapshot: IncidentSnapshot = {
  pause: { paused: false },
  tokens: [
    { symbol: 'XLM', outflow: '100', limit: '1000', tripped: false, windowLabel: 'Hourly' },
  ],
  reservations: [],
  updatedAt: null,
  incidentId: 'inc-1',
  recoveryProposalId: null,
};

function makeRealtime() {
  const handlers = new Map<string, (payload: unknown) => void>();
  const unsubscribes: Array<ReturnType<typeof vi.fn>> = [];
  const subscribe = vi.fn((type: string, handler: (payload: unknown) => void) => {
    handlers.set(type, handler);
    const unsub = vi.fn();
    unsubscribes.push(unsub);
    return unsub;
  });
  const sendUpdate = vi.fn();
  return {
    realtime: { isConnected: true, connectionStatus: 'connected', subscribe, sendUpdate },
    handlers,
    unsubscribes,
    subscribe,
    sendUpdate,
  };
}

describe('useIncidentWarRoom', () => {
  it('tracks state transitions (tripped/open -> paused/acknowledged context -> resolved)', () => {
    const { realtime, handlers } = makeRealtime();
    const { result } = renderHook(() =>
      useIncidentWarRoom({ initialSnapshot: baseSnapshot, realtime }),
    );

    expect(result.current.snapshot.pause.paused).toBe(false);
    expect(result.current.connection).toBe('live');

    // Open/tripped incident: breaker trips.
    act(() => {
      handlers.get('token_breaker_tripped')?.({
        symbol: 'XLM',
        outflow: '1200',
        threshold: '1000',
        timestamp: '2026-01-01T00:00:00.000Z',
      });
    });
    expect(result.current.snapshot.tokens[0].tripped).toBe(true);
    expect(result.current.snapshot.tokens[0].outflow).toBe('1200');
    expect(result.current.lastEvent?.type).toBe('token_breaker_tripped');

    // Acknowledged/response signal arrives (surface as last event).
    act(() => {
      handlers.get('incident_acknowledged')?.({ incidentId: 'inc-1' });
    });
    expect(result.current.lastEvent).toEqual({
      type: 'incident_acknowledged',
      message: 'Incident acknowledged.',
    });

    // Paused escalation.
    act(() => {
      handlers.get('vault_paused')?.({ cause: 'manual', pausedAt: '2026-01-01T01:00:00.000Z' });
    });
    expect(result.current.snapshot.pause.paused).toBe(true);
    expect(result.current.snapshot.pause.cause).toBe('manual');

    // Resolved: unpaused and breaker reset.
    act(() => {
      handlers.get('vault_unpaused')?.({ timestamp: '2026-01-01T02:00:00.000Z' });
    });
    expect(result.current.snapshot.pause.paused).toBe(false);

    act(() => {
      handlers.get('token_breaker_reset')?.({ symbol: 'XLM' });
    });
    expect(result.current.snapshot.tokens[0].tripped).toBe(false);
  });

  it('merges realtime updates without duplicating reservations', () => {
    const { realtime, handlers } = makeRealtime();
    const { result } = renderHook(() =>
      useIncidentWarRoom({ initialSnapshot: baseSnapshot, realtime }),
    );

    const reservation = { proposalId: '77', tokenSymbol: 'XLM', amount: '50', createdAt: '2026-01-01T00:00:00Z' };
    act(() => {
      handlers.get('reservation_created')?.(reservation);
    });
    expect(result.current.snapshot.reservations).toHaveLength(1);

    // Duplicate delivery must not create a second row.
    act(() => {
      handlers.get('reservation_created')?.(reservation);
    });
    expect(result.current.snapshot.reservations).toHaveLength(1);
    expect(result.current.snapshot.reservations[0].proposalId).toBe('77');

    // A different reservation is merged.
    act(() => {
      handlers.get('reservation_created')?.({ proposalId: '78', tokenSymbol: 'USDC', amount: '10' });
    });
    expect(result.current.snapshot.reservations).toHaveLength(2);

    // Release removes only the matching reservation.
    act(() => {
      handlers.get('reservation_released')?.({ proposalId: '77' });
    });
    expect(result.current.snapshot.reservations).toHaveLength(1);
    expect(result.current.snapshot.reservations[0].proposalId).toBe('78');
  });

  it('cleans up subscriptions on unmount (no leaked subscriptions)', () => {
    const { realtime, unsubscribes, subscribe } = makeRealtime();
    const { unmount } = renderHook(() =>
      useIncidentWarRoom({ initialSnapshot: baseSnapshot, realtime }),
    );

    // One subscription per known incident event.
    expect(subscribe).toHaveBeenCalled();
    const eventNames = subscribe.mock.calls.map((c) => c[0]);
    expect(eventNames).toContain('incident_snapshot');
    expect(eventNames).toContain('vault_paused');
    expect(eventNames).toContain('token_breaker_tripped');
    expect(unsubscribes.length).toBe(eventNames.length);
    unsubscribes.forEach((unsub) => expect(unsub).not.toHaveBeenCalled());

    unmount();

    unsubscribes.forEach((unsub) => expect(unsub).toHaveBeenCalledTimes(1));
  });
});
