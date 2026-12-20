import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  CircuitBreaker,
  createRpcCircuitBreaker,
  CircuitState,
} from './circuit-breaker';

describe('CircuitBreaker', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('starts in the Closed state', () => {
    const breaker = new CircuitBreaker();
    expect(breaker.getState()).toBe(CircuitState.Closed);
  });

  it('opens after N consecutive failures', () => {
    const breaker = new CircuitBreaker({ failureThreshold: 3 });

    breaker.recordFailure();
    breaker.recordFailure();
    expect(breaker.getState()).toBe(CircuitState.Closed);

    breaker.recordFailure();
    expect(breaker.getState()).toBe(CircuitState.Open);
  });

  it('resets the failure count on success while closed', () => {
    const breaker = new CircuitBreaker({ failureThreshold: 3 });

    breaker.recordFailure();
    breaker.recordFailure();
    breaker.recordSuccess();
    breaker.recordFailure();
    breaker.recordFailure();

    expect(breaker.getState()).toBe(CircuitState.Closed);
  });

  it('remains open during the reset timeout', () => {
    const breaker = new CircuitBreaker({
      failureThreshold: 1,
      resetTimeoutMs: 1000,
    });

    breaker.recordFailure();
    expect(breaker.getState()).toBe(CircuitState.Open);

    vi.advanceTimersByTime(999);
    expect(breaker.getState()).toBe(CircuitState.Open);
  });

  it('transitions to HalfOpen after the reset timeout', () => {
    const breaker = new CircuitBreaker({
      failureThreshold: 1,
      resetTimeoutMs: 1000,
    });

    breaker.recordFailure();
    expect(breaker.getState()).toBe(CircuitState.Open);

    vi.advanceTimersByTime(1000);
    expect(breaker.getState()).toBe(CircuitState.HalfOpen);
  });

  it('closes on a successful half-open probe', () => {
    const breaker = new CircuitBreaker({
      failureThreshold: 1,
      resetTimeoutMs: 1000,
    });

    breaker.recordFailure();
    vi.advanceTimersByTime(1000);
    expect(breaker.getState()).toBe(CircuitState.HalfOpen);

    breaker.recordSuccess();
    expect(breaker.getState()).toBe(CircuitState.Closed);
  });

  it('re-opens when the half-open probe fails', () => {
    const breaker = new CircuitBreaker({
      failureThreshold: 1,
      resetTimeoutMs: 1000,
    });

    breaker.recordFailure();
    vi.advanceTimersByTime(1000);
    expect(breaker.getState()).toBe(CircuitState.HalfOpen);

    breaker.recordFailure();
    expect(breaker.getState()).toBe(CircuitState.Open);

    // Should remain open for another full reset timeout
    vi.advanceTimersByTime(999);
    expect(breaker.getState()).toBe(CircuitState.Open);

    vi.advanceTimersByTime(1);
    expect(breaker.getState()).toBe(CircuitState.HalfOpen);
  });

  it('reset() returns the breaker to the Closed state', () => {
    const breaker = new CircuitBreaker({
      failureThreshold: 1,
      resetTimeoutMs: 1000,
    });

    breaker.recordFailure();
    expect(breaker.getState()).toBe(CircuitState.Open);

    breaker.reset();
    expect(breaker.getState()).toBe(CircuitState.Closed);

    // Failure count should also be reset
    breaker.recordFailure();
    expect(breaker.getState()).toBe(CircuitState.Open);
  });

  it('reset() clears the failure count while closed', () => {
    const breaker = new CircuitBreaker({ failureThreshold: 3 });

    breaker.recordFailure();
    breaker.recordFailure();
    breaker.reset();
    breaker.recordFailure();
    breaker.recordFailure();

    expect(breaker.getState()).toBe(CircuitState.Closed);
  });
});

describe('createRpcCircuitBreaker', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('creates a CircuitBreaker instance', () => {
    const breaker = createRpcCircuitBreaker();
    expect(breaker).toBeInstanceOf(CircuitBreaker);
  });

  it('applies default configuration', () => {
    const breaker = createRpcCircuitBreaker();

    // Default failure threshold should require multiple failures before opening
    breaker.recordFailure();
    expect(breaker.getState()).toBe(CircuitState.Closed);
  });

  it('opens after the default failure threshold is reached', () => {
    const breaker = createRpcCircuitBreaker();

    // Drive failures until the breaker opens
    let attempts = 0;
    while (breaker.getState() === CircuitState.Closed && attempts < 100) {
      breaker.recordFailure();
      attempts++;
    }

    expect(breaker.getState()).toBe(CircuitState.Open);
    expect(attempts).toBeGreaterThan(1);
  });

  it('transitions to HalfOpen after the default reset timeout', () => {
    const breaker = createRpcCircuitBreaker();

    let attempts = 0;
    while (breaker.getState() === CircuitState.Closed && attempts < 100) {
      breaker.recordFailure();
      attempts++;
    }
    expect(breaker.getState()).toBe(CircuitState.Open);

    // Advance a generous amount of time to exceed the default reset timeout
    vi.advanceTimersByTime(60_000);
    expect(breaker.getState()).toBe(CircuitState.HalfOpen);
  });

  it('respects custom options passed to the factory', () => {
    const breaker = createRpcCircuitBreaker({
      failureThreshold: 2,
      resetTimeoutMs: 500,
    });

    breaker.recordFailure();
    expect(breaker.getState()).toBe(CircuitState.Closed);

    breaker.recordFailure();
    expect(breaker.getState()).toBe(CircuitState.Open);

    vi.advanceTimersByTime(500);
    expect(breaker.getState()).toBe(CircuitState.HalfOpen);
  });
});