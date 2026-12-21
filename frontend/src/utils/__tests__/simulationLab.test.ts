import { describe, expect, it } from 'vitest';
import {
  SIMULATION_LAB_FIXTURES,
  SimulationSdkError,
  computeLimitAndBreakerPreview,
  extractTxAmountStroops,
  formatStroopsToXlm,
  parseTypedSdkError,
  type ContractStateFixture,
} from '../simulationLab';

const XLM = 10_000_000n;

/**
 * Healthy fixture, in XLM: per-proposal 10,000; daily 5,000/25,000;
 * weekly 15,000/75,000; spendable 40,000; breaker 3,000/15,000.
 */
function makeFixture(overrides: Partial<ContractStateFixture> = {}): ContractStateFixture {
  return { ...SIMULATION_LAB_FIXTURES.healthy, ...overrides };
}

describe('formatStroopsToXlm', () => {
  it.each([
    [0n, '0'],
    [1n, '0.0000001'],
    [10n, '0.000001'],
    [9_999_999n, '0.9999999'],
    [10_000_000n, '1'],
    [10_000_001n, '1.0000001'],
    [15_000_000n, '1.5'],
    [10_500_000n, '1.05'],
    [1_234_567_891n, '123.4567891'],
    [100_000_000_000n, '10000'],
  ])('formats %s stroops as %s XLM', (stroops, expected) => {
    expect(formatStroopsToXlm(stroops)).toBe(expected);
  });

  it('stays exact beyond Number.MAX_SAFE_INTEGER', () => {
    expect(formatStroopsToXlm(90_071_992_547_409_931n)).toBe('9007199254.7409931');
    // i128::MAX, the largest amount the contract can hold
    expect(formatStroopsToXlm(2n ** 127n - 1n)).toBe('17014118346046923173168730371588.4105727');
  });

  it.each([
    [-1n, '-0.0000001'],
    [-5_000_000n, '-0.5'],
    [-10_000_000n, '-1'],
    [-15_000_000n, '-1.5'],
  ])('keeps the sign when formatting %s stroops', (stroops, expected) => {
    expect(formatStroopsToXlm(stroops)).toBe(expected);
  });
});

describe('extractTxAmountStroops', () => {
  it('uses the transfer amount for create and execute', () => {
    expect(
      extractTxAmountStroops({
        action: 'create',
        recipient: 'GRECIPIENT',
        token: 'XLM',
        amountStroops: 12_345_678n,
        memo: '',
      })
    ).toBe(12_345_678n);
    expect(
      extractTxAmountStroops({ action: 'execute', proposalId: '7', amountStroops: 1n })
    ).toBe(1n);
  });

  it('uses the input amount, not the minimum output, for swaps', () => {
    expect(
      extractTxAmountStroops({
        action: 'swap',
        dex: 'DEX',
        tokenIn: 'XLM',
        tokenOut: 'USDC',
        amountInStroops: 500n,
        minAmountOutStroops: 900n,
      })
    ).toBe(500n);
  });

  it('is zero for votes, which move no funds', () => {
    expect(extractTxAmountStroops({ action: 'vote', proposalId: '7', choice: 'approve' })).toBe(0n);
  });
});

describe('computeLimitAndBreakerPreview', () => {
  describe('spending limits', () => {
    it('flags the per-proposal limit only once the amount passes it', () => {
      const atLimit = computeLimitAndBreakerPreview(makeFixture(), 10_000n * XLM);
      expect(atLimit.perProposal).toEqual({ limitStroops: 10_000n * XLM, exceeds: false });

      const overLimit = computeLimitAndBreakerPreview(makeFixture(), 10_000n * XLM + 1n);
      expect(overLimit.perProposal.exceeds).toBe(true);
      expect(overLimit.daily.exceeds).toBe(false);
      expect(overLimit.weekly.exceeds).toBe(false);
    });

    it('flags the daily limit one stroop past the remaining allowance', () => {
      const atLimit = computeLimitAndBreakerPreview(makeFixture(), 20_000n * XLM);
      expect(atLimit.daily).toEqual({
        limitStroops: 25_000n * XLM,
        usedBeforeStroops: 5_000n * XLM,
        usedAfterStroops: 25_000n * XLM,
        remainingAfterStroops: 0n,
        utilizationPercent: 100,
        exceeds: false,
      });

      const overLimit = computeLimitAndBreakerPreview(makeFixture(), 20_000n * XLM + 1n);
      expect(overLimit.daily.exceeds).toBe(true);
      expect(overLimit.daily.usedAfterStroops).toBe(25_000n * XLM + 1n);
      expect(overLimit.weekly.exceeds).toBe(false);
    });

    it('flags the weekly limit independently of the daily one', () => {
      const fixture = makeFixture({ weeklySpentStroops: 74_000n * XLM });

      const atLimit = computeLimitAndBreakerPreview(fixture, 1_000n * XLM);
      expect(atLimit.weekly.exceeds).toBe(false);
      expect(atLimit.weekly.remainingAfterStroops).toBe(0n);

      const overLimit = computeLimitAndBreakerPreview(fixture, 1_000n * XLM + 1n);
      expect(overLimit.weekly.exceeds).toBe(true);
      expect(overLimit.daily.exceeds).toBe(false);
    });

    it('clamps remaining to zero and utilization to 100% when far over the limit', () => {
      const { daily, weekly } = computeLimitAndBreakerPreview(makeFixture(), 1_000_000n * XLM);
      for (const metric of [daily, weekly]) {
        expect(metric.exceeds).toBe(true);
        expect(metric.remainingAfterStroops).toBe(0n);
        expect(metric.utilizationPercent).toBe(100);
      }
    });

    it('rounds utilization to one decimal place', () => {
      // 25,000 of 75,000 XLM
      const { weekly } = computeLimitAndBreakerPreview(makeFixture(), 10_000n * XLM);
      expect(weekly.utilizationPercent).toBe(33.3);
    });

    it('treats a limit of zero as not configured', () => {
      const preview = computeLimitAndBreakerPreview(
        makeFixture({ spendingLimitStroops: 0n, dailyLimitStroops: 0n, weeklyLimitStroops: 0n }),
        30_000n * XLM
      );
      expect(preview.perProposal.exceeds).toBe(false);
      expect(preview.daily.exceeds).toBe(false);
      expect(preview.daily.utilizationPercent).toBe(0);
      expect(preview.weekly.exceeds).toBe(false);
      expect(preview.weekly.utilizationPercent).toBe(0);
    });
  });

  describe('circuit breaker', () => {
    it('trips one stroop past the threshold, not at it', () => {
      const atThreshold = computeLimitAndBreakerPreview(makeFixture(), 12_000n * XLM);
      expect(atThreshold.willTripBreaker).toBe(false);
      expect(atThreshold.breakerOutflowBeforeStroops).toBe(3_000n * XLM);
      expect(atThreshold.breakerOutflowAfterStroops).toBe(15_000n * XLM);
      expect(atThreshold.breakerHeadroomBeforeStroops).toBe(12_000n * XLM);
      expect(atThreshold.breakerHeadroomAfterStroops).toBe(0n);
      expect(atThreshold.breakerHeadroomPercentAfter).toBe(0);

      const overThreshold = computeLimitAndBreakerPreview(makeFixture(), 12_000n * XLM + 1n);
      expect(overThreshold.willTripBreaker).toBe(true);
      expect(overThreshold.breakerHeadroomAfterStroops).toBe(0n);
    });

    it('counts outflow already in the window', () => {
      // 13,000 of 15,000 XLM already used
      const fixture = SIMULATION_LAB_FIXTURES.lowBreaker;
      expect(computeLimitAndBreakerPreview(fixture, 2_000n * XLM).willTripBreaker).toBe(false);
      expect(computeLimitAndBreakerPreview(fixture, 2_001n * XLM).willTripBreaker).toBe(true);
    });

    it('stays tripped for any amount when the contract already tripped it', () => {
      const preview = computeLimitAndBreakerPreview(makeFixture({ breakerTripped: true }), 0n);
      expect(preview.willTripBreaker).toBe(true);
    });

    it('never trips and reports full headroom when no threshold is configured', () => {
      const preview = computeLimitAndBreakerPreview(
        makeFixture({ breakerThresholdStroops: 0n }),
        30_000n * XLM
      );
      expect(preview.willTripBreaker).toBe(false);
      expect(preview.breakerHeadroomPercentAfter).toBe(100);
    });
  });

  describe('spendable balance', () => {
    it('is insufficient one stroop past balance minus reserves', () => {
      const atBalance = computeLimitAndBreakerPreview(makeFixture(), 40_000n * XLM);
      expect(atBalance.spendableStroops).toBe(40_000n * XLM);
      expect(atBalance.insufficientSpendable).toBe(false);
      expect(
        computeLimitAndBreakerPreview(makeFixture(), 40_000n * XLM + 1n).insufficientSpendable
      ).toBe(true);
    });

    it('floors at zero when reserves exceed the balance', () => {
      const fixture = makeFixture({ balanceStroops: 1n });
      expect(computeLimitAndBreakerPreview(fixture, 1n)).toMatchObject({
        spendableStroops: 0n,
        insufficientSpendable: true,
      });
      // A vote moves no funds, so an empty vault must not block it
      expect(computeLimitAndBreakerPreview(fixture, 0n).insufficientSpendable).toBe(false);
    });
  });

  it('treats a negative amount as zero so it cannot free up allowance', () => {
    expect(computeLimitAndBreakerPreview(makeFixture(), -5_000n * XLM)).toEqual(
      computeLimitAndBreakerPreview(makeFixture(), 0n)
    );
  });
});

describe('parseTypedSdkError', () => {
  // Codes from contracts/vault/src/errors.rs
  it.each([
    [10, 'Unauthorized'],
    [20, 'ProposalNotFound'],
    [30, 'AlreadyApproved'],
    [41, 'ExceedsProposalLimit'],
    [42, 'ExceedsDailyLimit'],
    [43, 'ExceedsWeeklyLimit'],
    [60, 'TimelockNotExpired'],
    [70, 'InsufficientBalance'],
    [1210, 'TwapUnavailable'],
    [1212, 'SwapSlippageExceeded'],
    [1224, 'TokenCircuitBreakerTripped'],
  ])('maps contract error #%i to %s', (code, name) => {
    const message = `HostError: Error(Contract, #${code})`;
    const info = parseTypedSdkError(new Error(message));
    expect(info).toMatchObject({ code, name, rawMessage: message });
    expect(info.description).not.toBe(message);
    expect(info.remediation).not.toBe('');
  });

  it('reads the code from a VaultError message', () => {
    expect(parseTypedSdkError('VaultError(43) ExceedsWeeklyLimit')).toMatchObject({
      code: 43,
      name: 'ExceedsWeeklyLimit',
    });
  });

  it('prefers an explicit numeric code over one in the message', () => {
    const err = Object.assign(new Error('Error(Contract, #42)'), { code: 70 });
    expect(parseTypedSdkError(err).name).toBe('InsufficientBalance');
  });

  it('ignores a non-numeric code property', () => {
    const err = Object.assign(new Error('Error(Contract, #42)'), { code: 'ECONNRESET' });
    expect(parseTypedSdkError(err).code).toBe(42);
  });

  it('returns the info of a SimulationSdkError unchanged', () => {
    const info = parseTypedSdkError('Error(Contract, #41)');
    expect(parseTypedSdkError(new SimulationSdkError(info))).toBe(info);
  });

  it('keeps an uncatalogued contract code and its message', () => {
    expect(parseTypedSdkError('Error(Contract, #9999)')).toMatchObject({
      code: 9999,
      name: 'ContractError_9999',
      description: 'Error(Contract, #9999)',
    });
  });

  it('falls back to a generic simulation error when there is no code', () => {
    expect(parseTypedSdkError(new Error('network down'))).toMatchObject({
      code: 0,
      name: 'SimulationError',
      description: 'network down',
    });
    expect(parseTypedSdkError(new Error('')).description).toBe(
      'Transaction simulation reverted on Soroban RPC.'
    );
  });
});
