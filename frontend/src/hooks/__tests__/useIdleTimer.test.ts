import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useIdleTimer, type UseIdleTimerOptions } from '../useIdleTimer';

const ACTIVITY_EVENTS = ['mousemove', 'mousedown', 'keydown', 'touchstart', 'scroll', 'click'];

const onIdle = vi.fn();
const onCountdown = vi.fn();

/** 10s timeout whose last 3s are the warning countdown. */
function setup(overrides: Partial<UseIdleTimerOptions> = {}) {
  return renderHook((props: Partial<UseIdleTimerOptions>) => useIdleTimer({
    timeoutMs: 10_000,
    warningSeconds: 3,
    onIdle,
    onCountdown,
    ...overrides,
    ...props,
  }), { initialProps: {} });
}

const advance = (ms: number) => act(() => vi.advanceTimersByTime(ms));
const fire = (event: string) => act(() => window.dispatchEvent(new Event(event)));
const countdownValues = () => onCountdown.mock.calls.map(([seconds]) => seconds);

describe('useIdleTimer', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  describe('timeout', () => {
    it('fires onIdle once, exactly when the timeout elapses', () => {
      setup();
      advance(9_999);
      expect(onIdle).not.toHaveBeenCalled();
      advance(1);
      expect(onIdle).toHaveBeenCalledTimes(1);
      advance(60_000);
      expect(onIdle).toHaveBeenCalledTimes(1);
    });

    it('counts down each second of the warning window', () => {
      setup();
      advance(6_999);
      expect(onCountdown).not.toHaveBeenCalled();
      advance(1);
      expect(countdownValues()).toEqual([3]);
      advance(3_000);
      expect(countdownValues()).toEqual([3, 2, 1, 0]);
    });

    it('defaults to 15 minutes with a 60 second warning', () => {
      setup({ timeoutMs: undefined, warningSeconds: undefined });
      advance(14 * 60_000);
      expect(countdownValues()).toEqual([60]);
      advance(59_999);
      expect(onIdle).not.toHaveBeenCalled();
      advance(1);
      expect(onIdle).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['the timeout is shorter than the warning', { timeoutMs: 2_000, warningSeconds: 60 }],
      ['the timeout is under a second', { timeoutMs: 500, warningSeconds: 60 }],
      ['there is no warning', { timeoutMs: 5_000, warningSeconds: 0 }],
    ])('still fires on time when %s', (_label, options) => {
      setup(options);
      advance(options.timeoutMs - 1);
      expect(onIdle).not.toHaveBeenCalled();
      advance(1);
      expect(onIdle).toHaveBeenCalledTimes(1);
    });

    it('calls the latest onIdle without restarting the timer', () => {
      const { rerender } = setup();
      advance(5_000);
      const latest = vi.fn();
      rerender({ onIdle: latest });
      advance(5_000);
      expect(onIdle).not.toHaveBeenCalled();
      expect(latest).toHaveBeenCalledTimes(1);
    });
  });

  describe('activity', () => {
    it.each(ACTIVITY_EVENTS)('%s restarts the full timeout', (event) => {
      setup();
      advance(6_000);
      fire(event);
      advance(9_999);
      expect(onIdle).not.toHaveBeenCalled();
      advance(1);
      expect(onIdle).toHaveBeenCalledTimes(1);
    });

    it('during the countdown dismisses the warning and restarts the timeout', () => {
      setup();
      advance(8_000);
      expect(countdownValues()).toEqual([3, 2]);
      fire('keydown');
      expect(countdownValues()).toEqual([3, 2, 0]);

      advance(6_999);
      expect(countdownValues()).toEqual([3, 2, 0]);
      advance(3_000);
      expect(onIdle).not.toHaveBeenCalled();
      advance(1);
      expect(onIdle).toHaveBeenCalledTimes(1);
    });

    it('does not restart a timer that already went idle', () => {
      setup();
      advance(10_000);
      fire('mousemove');
      advance(60_000);
      expect(onIdle).toHaveBeenCalledTimes(1);
    });

    it('can be signalled manually through resetTimer', () => {
      const { result } = setup();
      advance(8_000);
      act(() => result.current.resetTimer());
      advance(9_999);
      expect(onIdle).not.toHaveBeenCalled();
      advance(1);
      expect(onIdle).toHaveBeenCalledTimes(1);
    });
  });

  describe('cleanup', () => {
    it('removes every listener it added on unmount', () => {
      const added = vi.spyOn(window, 'addEventListener');
      const removed = vi.spyOn(window, 'removeEventListener');
      const pairs = (spy: typeof added | typeof removed) =>
        spy.mock.calls
          .filter(([type]) => ACTIVITY_EVENTS.includes(type))
          .map(([type, handler]) => [type, handler]);

      const { unmount } = setup();
      expect(pairs(added).map(([type]) => type)).toEqual(ACTIVITY_EVENTS);
      expect(pairs(removed)).toEqual([]);

      unmount();
      expect(pairs(removed)).toEqual(pairs(added));
    });

    it.each([
      ['while waiting', 1_000],
      ['during the countdown', 8_000],
    ])('cancels pending timers when unmounted %s', (_label, elapsed) => {
      const { unmount } = setup();
      advance(elapsed);
      onCountdown.mockClear();
      unmount();
      expect(vi.getTimerCount()).toBe(0);

      fire('mousemove');
      advance(60_000);
      expect(onIdle).not.toHaveBeenCalled();
      expect(onCountdown).not.toHaveBeenCalled();
    });
  });

  describe('enabled', () => {
    it('does nothing while disabled, even on activity', () => {
      setup({ enabled: false });
      fire('mousemove');
      expect(vi.getTimerCount()).toBe(0);
      advance(60_000);
      expect(onIdle).not.toHaveBeenCalled();
    });

    it('stops when disabled and starts afresh when re-enabled', () => {
      const { rerender } = setup();
      advance(9_000);
      rerender({ enabled: false });
      advance(60_000);
      expect(onIdle).not.toHaveBeenCalled();

      rerender({ enabled: true });
      advance(9_999);
      expect(onIdle).not.toHaveBeenCalled();
      advance(1);
      expect(onIdle).toHaveBeenCalledTimes(1);
    });
  });
});
