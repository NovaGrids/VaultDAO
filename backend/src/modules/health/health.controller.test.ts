import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  getDetailedHealthController,
  getReadinessController,
} from "./health.controller.js";

function mockRes() {
  return {
    statusCode: 200,
    body: undefined as unknown,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    set() {
      return this;
    },
    setHeader() {
      return this;
    },
    json(body: unknown) {
      this.body = body;
      return this;
    },
  };
}

const SECRET = "super-secret-api-key-123";

const baseEnv = {
  nodeEnv: "test",
  sorobanRpcUrl: "https://rpc.example",
  horizonUrl: "",
  websocketUrl: "",
  databasePath: ":memory:",
  apiKey: SECRET,
  contractId: "C".repeat(56),
};

async function run(handler: (...args: never[]) => unknown) {
  const res = mockRes();
  await (handler as any)({}, res, () => {});
  return res;
}

describe("getReadinessController", () => {
  test("returns 200 when ready", async () => {
    const runtime = { startedAt: new Date().toISOString() };
    const res = await run(getReadinessController(baseEnv as never, runtime as never));
    assert.equal(res.statusCode, 200);
  });

  test("returns 503 when the RPC URL is missing", async () => {
    const runtime = { startedAt: new Date().toISOString() };
    const env = { ...baseEnv, sorobanRpcUrl: "" };
    const res = await run(getReadinessController(env as never, runtime as never));
    assert.equal(res.statusCode, 503);
  });

  test("returns 503 while shutting down", async () => {
    const runtime = {
      startedAt: new Date().toISOString(),
      lifecycleManager: { isShuttingDown: () => true },
    };
    const res = await run(getReadinessController(baseEnv as never, runtime as never));
    assert.equal(res.statusCode, 503);
  });
});

describe("getDetailedHealthController", () => {
  test("returns 500 with a message when a dependency check throws", async () => {
    const runtime = {
      startedAt: new Date().toISOString(),
      eventPollingService: {
        getStatus: () => {
          throw new Error("poller exploded");
        },
      },
    };
    const env = { ...baseEnv, sorobanRpcUrl: "" };
    const res = await run(getDetailedHealthController(env as never, runtime as never));
    assert.equal(res.statusCode, 500);
    assert.match(JSON.stringify(res.body), /Detailed health check failed/);
    assert.ok(!JSON.stringify(res.body).includes(SECRET));
  });

  test("does not leak secrets in detailed output", async () => {
    const runtime = {
      startedAt: new Date().toISOString(),
      notificationQueue: { size: () => 0 },
      eventPollingService: {
        getStatus: () => ({ lastLedgerPolled: 1, isPolling: true, errors: 0 }),
      },
      jobManager: { getAllJobs: () => [] },
    };
    const env = { ...baseEnv, sorobanRpcUrl: "" };
    const res = await run(getDetailedHealthController(env as never, runtime as never));
    const body = JSON.stringify(res.body);
    assert.equal(res.statusCode, 200);
    assert.ok(!body.includes(SECRET), "detailed health must not include the API key");
  });
});
