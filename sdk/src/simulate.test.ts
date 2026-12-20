import { Account, Operation, StrKey, nativeToScVal, rpc, scValToNative } from "@stellar/stellar-sdk";
import type { Transaction, xdr } from "@stellar/stellar-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as s from "./simulate";
import { AuthorizationError } from "./typed-errors";
import type { SdkOptions } from "./types";

const SOURCE = StrKey.encodeEd25519PublicKey(Buffer.alloc(32, 1));
const opts: SdkOptions = {
  rpcUrl: "https://rpc.example.test",
  networkPassphrase: "Test SDF Network ; September 2015",
  contractId: StrKey.encodeContract(Buffer.alloc(32, 2)),
  maxRetries: 1,
  retryDelayMs: 0,
};

const success = {
  _parsed: true,
  id: "1",
  latestLedger: 123,
  events: [],
  transactionData: {},
  minResourceFee: "4567",
  cost: { cpuInsns: "1000", memBytes: "2000" },
  result: { auth: [], retval: nativeToScVal(7n, { type: "u64" }) },
  stateChanges: [{ key: "proposal_1", before: 0, after: 1 }],
};

function mockSimulation(response: unknown) {
  return vi
    .spyOn(rpc.Server.prototype, "simulateTransaction")
    .mockResolvedValue(response as rpc.Api.SimulateTransactionResponse);
}

beforeEach(() => {
  vi.spyOn(rpc.Server.prototype, "getAccount").mockImplementation(
    async () => new Account(SOURCE, "1")
  );
});
afterEach(() => vi.restoreAllMocks());

describe("extractResourceEstimate", () => {
  it.each([
    ["SDK camelCase", success],
    ["raw snake_case", { cost: { cpu_insns: "1000", mem_bytes: "2000" }, min_resource_fee: "4567", latest_ledger: "123" }],
    ["long names", { cost: { cpuInstructions: 1000, memoryBytes: 2000n }, minResourceFees: 4567, latestLedger: 123 }],
  ])("parses the %s shape", (_name, response) => {
    expect(s.extractResourceEstimate(response)).toEqual({
      cpuInstructions: 1000n,
      memoryBytes: 2000n,
      minResourceFee: 4567n,
      latestLedger: 123,
    });
  });

  it.each([
    ["undefined", undefined],
    ["null", null],
    ["an empty response", {}],
    ["malformed values", { cost: { cpuInsns: "abc", memBytes: 1.5 }, minResourceFee: {}, latestLedger: "abc" }],
  ])("falls back to zero for %s", (_name, response) => {
    expect(s.extractResourceEstimate(response)).toEqual({
      cpuInstructions: 0n,
      memoryBytes: 0n,
      minResourceFee: 0n,
      latestLedger: undefined,
    });
  });

  it("keeps precision above Number.MAX_SAFE_INTEGER", () => {
    expect(s.extractResourceEstimate({ minResourceFee: "9007199254740993" }).minResourceFee).toBe(
      9007199254740993n
    );
  });
});

describe("simulateContractCall", () => {
  const call = () => s.simulateContractCall("get_proposal", [], opts, SOURCE);

  it("returns the decoded result, resources and state diff", async () => {
    mockSimulation(success);
    const estimate = await call();
    expect(estimate).toMatchObject({
      method: "get_proposal",
      result: 7n,
      resourceEstimate: { cpuInstructions: 1000n, memoryBytes: 2000n, minResourceFee: 4567n, latestLedger: 123 },
    });
    expect(estimate.stateDiff.modifiedKeys).toEqual({ proposal_1: { before: 0, after: 1 } });
  });

  it("returns the estimate when the RPC also asks for a restore", async () => {
    const response = { ...success, restorePreamble: { minResourceFee: "99", transactionData: {} } };
    expect(rpc.Api.isSimulationRestore(response as never)).toBe(true);
    mockSimulation(response);
    const estimate = await call();
    expect(estimate.result).toBe(7n);
    // The invocation's own fee, not the fee of the restore preamble.
    expect(estimate.resourceEstimate.minResourceFee).toBe(4567n);
  });

  it("maps contract errors to typed errors", async () => {
    mockSimulation({ id: "1", latestLedger: 1, events: [], error: "HostError: Error(Contract, 10)" });
    await expect(call()).rejects.toBeInstanceOf(AuthorizationError);
  });

  it("surfaces other simulation errors", async () => {
    mockSimulation({ id: "1", latestLedger: 1, events: [], error: "budget exceeded" });
    await expect(call()).rejects.toThrow("budget exceeded");
  });

  it("rejects a response without a result", async () => {
    mockSimulation({ ...success, result: undefined });
    await expect(call()).rejects.toThrow("Simulation of get_proposal returned no result");
  });

  it("retries when rate limited", async () => {
    const spy = mockSimulation(success).mockRejectedValueOnce(new Error("429 Too Many Requests"));
    await expect(call()).resolves.toMatchObject({ result: 7n });
    expect(spy).toHaveBeenCalledTimes(2);
  });
});

describe("family helpers", () => {
  type Helper = (method: never, args: xdr.ScVal[], opts: SdkOptions, source: string) => Promise<s.SimulationEstimate>;

  it.each<[string, Helper, string]>([
    ["simulateVote", s.simulateVote, "veto_proposal"],
    ["simulatePause", s.simulatePause, "pause_vault"],
    ["simulateInsurance", s.simulateInsurance, "submit_insurance_claim"],
    ["simulateStaking", s.simulateStaking, "compound_stake"],
    ["simulateWhitelist", s.simulateWhitelist, "add_to_whitelist"],
    ["simulateBatch", s.simulateBatch, "execute_batch"],
    ["simulateSwap", s.simulateSwap, "execute_swap_proposal"],
  ])("%s simulates the requested method and arguments", async (_name, helper, method) => {
    const spy = mockSimulation(success);
    const estimate = await helper(method as never, [nativeToScVal(5, { type: "u32" })], opts, SOURCE);
    expect(estimate.method).toBe(method);

    const tx = spy.mock.calls[0][0] as Transaction;
    expect(tx.source).toBe(SOURCE);
    const invocation = (tx.operations[0] as Operation.InvokeHostFunction).func.invokeContract();
    expect(invocation.functionName().toString()).toBe(method);
    expect(invocation.args().map(scValToNative)).toEqual([5]);
  });
});
