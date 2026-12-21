import assert from "node:assert/strict";
import test from "node:test";
import {
  BPS,
  DEFAULT_CONVICTION_PARAMS,
  assertValidConvictionParams,
  decayWeight,
  validateConvictionParams,
} from "./conviction.js";

// Half the weight is lost per step, so stepLedgers is the half-life.
const HALF_LIFE = { decayBps: 5_000, stepLedgers: 1_000, floorBps: 1_000 };

test("decayWeight: no decay at t=0 or before the first full step", () => {
  assert.equal(decayWeight(12_345n, 0), 12_345n);
  assert.equal(decayWeight(12_345n, 999, HALF_LIFE), 12_345n);
});

test("decayWeight: halves at each half-life", () => {
  assert.equal(decayWeight(1_000n, 1_000, HALF_LIFE), 500n);
  assert.equal(decayWeight(1_000n, 1_999, HALF_LIFE), 500n);
  assert.equal(decayWeight(1_000n, 2_000, HALF_LIFE), 250n);
});

test("decayWeight: long durations clamp at floorBps", () => {
  assert.equal(decayWeight(1_000n, 3_000, HALF_LIFE), 125n);
  assert.equal(decayWeight(1_000n, 4_000, HALF_LIFE), 100n);
  assert.equal(decayWeight(1_000n, 10_000_000, HALF_LIFE), 100n);
  assert.equal(decayWeight(1_000n, 10_000_000), 100n);
  assert.equal(decayWeight(1_000n, 10_000_000, { ...HALF_LIFE, floorBps: 0 }), 0n);
});

test("decayWeight: boundary decay rates", () => {
  assert.equal(decayWeight(1_000n, 50_000, { ...HALF_LIFE, decayBps: 0 }), 1_000n);
  assert.equal(decayWeight(1_000n, 1_000, { ...HALF_LIFE, decayBps: 10_000, floorBps: 0 }), 0n);
});

test("decayWeight: accepts string weights; non-positive weights are zero", () => {
  assert.equal(decayWeight("1000", 1_000, HALF_LIFE), 500n);
  assert.equal(decayWeight(0n, 1_000), 0n);
  assert.equal(decayWeight(-5n, 1_000), 0n);
});

test("decayWeight: rejects invalid elapsed ledgers and params", () => {
  for (const elapsed of [-1, NaN, Infinity]) {
    assert.throws(() => decayWeight(1n, elapsed), /elapsedLedgers/);
  }
  assert.throws(() => decayWeight(1n, 0, { ...HALF_LIFE, stepLedgers: 0 }), /stepLedgers/);
});

test("decayWeight: exact for weights far beyond Number.MAX_SAFE_INTEGER", () => {
  // Multiple of 10000^3, so three 1% steps divide exactly.
  const unit = 2n ** 127n + 1n;
  const weight = unit * BPS ** 3n;
  assert.equal(decayWeight(weight, 3_000), unit * 9_900n ** 3n);
  assert.equal(decayWeight(weight.toString(), 3_000), unit * 9_900n ** 3n);
  assert.equal(decayWeight(weight, 10_000_000), (weight * 1_000n) / BPS);
});

test("decayWeight: truncates once at the end, not at every step", () => {
  // floor(2 * 0.99^2) = 1, whereas truncating after each step yields 0.
  const params = { decayBps: 100, stepLedgers: 1, floorBps: 0 };
  assert.equal(decayWeight(2n, 2, params), 1n);
  assert.equal(decayWeight(decayWeight(2n, 1, params), 1, params), 0n);
});

test("validateConvictionParams: accepts defaults and boundary values", () => {
  assert.deepEqual(validateConvictionParams(DEFAULT_CONVICTION_PARAMS), []);
  assert.deepEqual(validateConvictionParams({ decayBps: 0, stepLedgers: 1, floorBps: 10_000 }), []);
  assert.deepEqual(validateConvictionParams({ decayBps: 10_000, stepLedgers: 1, floorBps: 0 }), []);
});

test("validateConvictionParams: rejects out-of-range and fractional values", () => {
  for (const field of ["decayBps", "floorBps", "stepLedgers"] as const) {
    const invalid = field === "stepLedgers" ? [0, -1, 1.5, NaN] : [10_001, -1, 1.5, NaN];
    for (const value of invalid) {
      const errors = validateConvictionParams({ ...DEFAULT_CONVICTION_PARAMS, [field]: value });
      assert.equal(errors.length, 1, `${field}=${value}`);
      assert.ok(errors[0]!.startsWith(field));
    }
  }
});

test("validateConvictionParams: rejects decayBps + floorBps above 10000", () => {
  assert.deepEqual(
    validateConvictionParams({ decayBps: 5_001, stepLedgers: 1, floorBps: 5_000 }),
    ["decayBps + floorBps must not exceed 10000"],
  );
});

test("assertValidConvictionParams: reports every error, passes valid params", () => {
  assert.doesNotThrow(() => assertValidConvictionParams(DEFAULT_CONVICTION_PARAMS));
  assert.throws(
    () => assertValidConvictionParams({ decayBps: -1, stepLedgers: 0, floorBps: 10_001 }),
    /Invalid conviction params: decayBps.*; stepLedgers.*; floorBps/,
  );
});
