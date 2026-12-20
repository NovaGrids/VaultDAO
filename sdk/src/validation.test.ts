import { StrKey } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import * as v from "./validation";

const CONTRACT = StrKey.encodeContract(Buffer.alloc(32, 1));
const ACCOUNT = StrKey.encodeEd25519PublicKey(Buffer.alloc(32, 1));
const F = "field";

type Validator = (field: string, value: unknown) => void;

function expectFailure(run: () => void, field: string, value: unknown, message: string): void {
  let error: unknown;
  try {
    run();
  } catch (e) {
    error = e;
  }
  expect(error).toBeInstanceOf(v.SdkValidationError);
  expect(error).toBeInstanceOf(Error);
  const err = error as v.SdkValidationError;
  expect(err.name).toBe("SdkValidationError");
  expect(err.field).toBe(field);
  expect(err.value).toBe(value);
  expect(err.message).toBe(message);
}

const CASES: { name: string; fn: Validator; message: string; valid: unknown[]; invalid: unknown[] }[] = [
  {
    name: "validateNonEmptyString",
    fn: v.validateNonEmptyString,
    message: "field must be a non-empty string",
    valid: ["a", " a "],
    invalid: ["", "  ", 1, 1n, null, undefined],
  },
  {
    name: "validateAddressList",
    fn: v.validateAddressList,
    message: "field must be a non-empty array of non-empty strings",
    valid: [["G1"], ["G1", "G2"]],
    invalid: [[], ["G1", " "], ["G1", 1], "G1", null, undefined],
  },
  {
    name: "validateIdList",
    fn: v.validateIdList,
    message: "field must be a non-empty array of positive bigints",
    valid: [[1n], [1n, 2n]],
    invalid: [[], [0n], [1n, -1n], [1], [1n, 2], 1n, null],
  },
  {
    name: "validatePositiveBigInt",
    fn: v.validatePositiveBigInt,
    message: "field must be a positive bigint",
    valid: [1n, 2n ** 127n],
    invalid: [0n, -1n, 1, "1", null, undefined],
  },
  {
    name: "validateNonNegativeBigInt",
    fn: v.validateNonNegativeBigInt,
    message: "field must be a non-negative bigint",
    valid: [0n, 1n],
    invalid: [-1n, 0, 1, "0", null, undefined],
  },
  {
    name: "validatePositiveNumber",
    fn: v.validatePositiveNumber,
    message: "field must be a positive integer",
    valid: [1, Number.MAX_SAFE_INTEGER],
    invalid: [0, -1, 1.5, NaN, Infinity, 1n, "1", null],
  },
  {
    name: "validateNonNegativeNumber",
    fn: v.validateNonNegativeNumber,
    message: "field must be a non-negative integer",
    valid: [0, 1],
    invalid: [-1, 0.5, NaN, Infinity, 0n, "0", null],
  },
  {
    name: "validateThreshold",
    fn: (field, value) => v.validateThreshold(field, value),
    message: "field must be an integer >= 1",
    valid: [1, 100],
    invalid: [0, -1, 1.5, NaN, 1n, "1", undefined],
  },
  {
    name: "validateMinInterval",
    fn: v.validateMinInterval,
    message: "field must be at least 720 ledgers (~1 hour)",
    valid: [720n, 721n],
    invalid: [719n, 0n, -720n, 720, "720", undefined],
  },
  {
    name: "validateMemo",
    fn: v.validateMemo,
    message: "field must be a non-empty string of at most 32 characters",
    valid: ["a", "a".repeat(32)],
    invalid: ["", "a".repeat(33), 1, 1n, null],
  },
  {
    name: "validateSymbol",
    fn: v.validateSymbol,
    message: "field must be 1-32 characters of letters, digits, or underscores",
    valid: ["a", "Az_09", "a".repeat(32)],
    invalid: ["", "a".repeat(33), "a b", "a-b", "é", "a\n", 1, null],
  },
  {
    name: "validateRole",
    fn: v.validateRole,
    message: "field must be a valid Role (0=Member, 1=Treasurer, 2=Admin)",
    valid: [0, 1, 2],
    invalid: [-1, 3, 0.5, 1n, "1", null, undefined],
  },
  {
    name: "validateId",
    fn: v.validateId,
    message: "field must be a positive bigint",
    valid: [1n, 2n ** 64n - 1n],
    invalid: [0n, -1n, 1, "1", null, undefined],
  },
];

describe.each(CASES)("$name", ({ fn, message, valid, invalid }) => {
  it("accepts valid and boundary values", () => {
    for (const value of valid) expect(() => fn(F, value)).not.toThrow();
  });

  it("rejects invalid values with a typed error", () => {
    for (const value of invalid) expectFailure(() => fn(F, value), F, value, message);
  });
});

describe("validateThreshold max", () => {
  it("accepts the maximum and rejects one above it", () => {
    expect(() => v.validateThreshold(F, 3, 3)).not.toThrow();
    expectFailure(() => v.validateThreshold(F, 4, 3), F, 4, "field must be <= 3");
  });
});

describe("validateContractId", () => {
  const invalid =
    'field is not a valid Stellar contract address: expected 56 characters starting with "C" with a valid checksum';
  const badChecksum = CONTRACT.slice(0, -1) + (CONTRACT.endsWith("A") ? "B" : "A");

  it("accepts a valid contract address", () => {
    expect(() => v.validateContractId(F, CONTRACT)).not.toThrow();
  });

  it.each([
    ["empty", "", "field must be a non-empty Stellar contract address (C...)"],
    ["blank", "  ", "field must be a non-empty Stellar contract address (C...)"],
    ["bigint", 1n, "field must be a non-empty Stellar contract address (C...)"],
    ["padded", ` ${CONTRACT}`, "field must not contain leading or trailing whitespace"],
    ["too short", CONTRACT.slice(0, -1), invalid],
    ["bad checksum", badChecksum, invalid],
    [
      "account address",
      ACCOUNT,
      `${invalid} (got an account address G..., expected the vault contract address C...)`,
    ],
  ])("rejects %s", (_name, value, message) => {
    expectFailure(() => v.validateContractId(F, value), F, value, message);
  });
});

describe("validateStreamLedgers", () => {
  const run = (start: unknown, end: unknown) => () => v.validateStreamLedgers("start", start, "end", end);

  it("accepts an end after the start", () => {
    expect(run(0n, 1n)).not.toThrow();
  });

  it("rejects invalid ranges and number inputs", () => {
    expectFailure(run(5n, 5n), "end", 5n, "end must be greater than start");
    expectFailure(run(5n, 4n), "end", 4n, "end must be greater than start");
    expectFailure(run(-1n, 4n), "start", -1n, "start must be a non-negative bigint");
    expectFailure(run(1, 4n), "start", 1, "start must be a non-negative bigint");
    expectFailure(run(1n, 4), "end", 4, "end must be a non-negative bigint");
  });
});

describe("validateInitConfig", () => {
  const config = {
    signers: ["G1", "G2"],
    threshold: 2,
    spendingLimit: 0n,
    dailyLimit: 0n,
    weeklyLimit: 0n,
    timelockThreshold: 0n,
    timelockDelay: 0n,
  };

  it("accepts a valid config", () => {
    expect(() => v.validateInitConfig(config)).not.toThrow();
  });

  it.each([null, undefined, "config"])("rejects %s", (value) => {
    expectFailure(() => v.validateInitConfig(value), "config", value, "config must be an object");
  });

  it.each([
    ["signers", [], "must be a non-empty array"],
    ["threshold", 0, "must be an integer >= 1"],
    ["threshold", 3, "must be <= 2"],
    ["threshold", 1n, "must be an integer >= 1"],
    ...["spendingLimit", "dailyLimit", "weeklyLimit", "timelockThreshold", "timelockDelay"].flatMap(
      (key): [string, unknown, string][] => [
        [key, -1n, "must be a non-negative bigint"],
        [key, 1, "must be a non-negative bigint"],
      ]
    ),
  ] as [string, unknown, string][])("rejects %s = %s", (key, value, message) => {
    const field = `config.${key}`;
    expectFailure(() => v.validateInitConfig({ ...config, [key]: value }), field, value, `${field} ${message}`);
  });
});
