import assert from "node:assert/strict";
import { test, mock } from "node:test";
import { CursorCleanupJob } from "./cursor-cleanup.job.js";
import { createTestEnv } from "../../../config/env.js";
import type { ProposalActivityAggregator } from "../../proposals/aggregator.js";

const INTERVAL_MS = 1_000;

function makeJob(pruneRecords: (d: Date) => number, enabled = true) {
  const env = createTestEnv({
    cursorCleanupJobEnabled: enabled,
    cursorCleanupJobIntervalMs: INTERVAL_MS,
    cursorRetentionDays: 30,
  });
  const aggregator = { pruneRecords } as unknown as ProposalActivityAggregator;
  const job = new CursorCleanupJob(env, aggregator);
  const errors: Array<{ msg: string; meta: unknown }> = [];
  const logger = (job as any).logger;
  logger.info = () => {};
  logger.error = (msg: string, meta: unknown) => errors.push({ msg, meta });
  return { job, errors };
}

/** Let the async interval callback settle. */
async function flush() {
  for (let i = 0; i < 5; i++) await Promise.resolve();
}

test("CursorCleanupJob: runs on start and then on every interval", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const calls: Date[] = [];
  const { job } = makeJob((d) => (calls.push(d), 0));

  await job.start();
  assert.strictEqual(calls.length, 1);
  assert.strictEqual(job.isRunning(), true);

  t.mock.timers.tick(INTERVAL_MS);
  await flush();
  assert.strictEqual(calls.length, 2);

  t.mock.timers.tick(INTERVAL_MS * 2);
  await flush();
  assert.strictEqual(calls.length, 4);

  // retention cutoff is ~30 days in the past
  const ageDays = (Date.now() - calls[0]!.getTime()) / 86_400_000;
  assert.ok(ageDays > 29 && ageDays < 31);

  await job.stop();
});

test("CursorCleanupJob: stop() clears the interval", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  let calls = 0;
  const { job } = makeJob(() => (calls++, 0));

  await job.start();
  await job.stop();
  assert.strictEqual(job.isRunning(), false);
  assert.strictEqual((job as any).intervalHandle, null);

  t.mock.timers.tick(INTERVAL_MS * 5);
  await flush();
  assert.strictEqual(calls, 1);

  // stopping again is a no-op
  await job.stop();
});

test("CursorCleanupJob: starting twice does not double-schedule", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  let calls = 0;
  const { job } = makeJob(() => (calls++, 0));
  const spy = mock.method(globalThis, "setInterval");

  await job.start();
  await job.start();
  assert.strictEqual(spy.mock.callCount(), 1);
  assert.strictEqual(calls, 1);

  t.mock.timers.tick(INTERVAL_MS);
  await flush();
  assert.strictEqual(calls, 2);

  await job.stop();
  spy.mock.restore();
});

test("CursorCleanupJob: does not schedule when disabled", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  let calls = 0;
  const { job } = makeJob(() => (calls++, 0), false);
  await job.start();
  assert.strictEqual(job.isRunning(), false);
  t.mock.timers.tick(INTERVAL_MS * 3);
  await flush();
  assert.strictEqual(calls, 0);
});

test("CursorCleanupJob: errors are caught and logged, and scheduling continues", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  let calls = 0;
  const { job, errors } = makeJob(() => {
    calls++;
    throw new Error("disk full");
  });

  const unhandled: unknown[] = [];
  const onUnhandled = (r: unknown) => unhandled.push(r);
  process.on("unhandledRejection", onUnhandled);
  try {
    await job.start(); // must not reject
    t.mock.timers.tick(INTERVAL_MS);
    await flush();
    await new Promise((r) => setImmediate(r));

    assert.strictEqual(calls, 2);
    assert.strictEqual(errors.length, 2);
    assert.strictEqual(errors[0]!.msg, "pruning cycle failed");
    assert.deepStrictEqual(errors[0]!.meta, { error: "disk full" });
    assert.deepStrictEqual(unhandled, []);
    assert.strictEqual(job.isRunning(), true);
  } finally {
    process.off("unhandledRejection", onUnhandled);
    await job.stop();
  }
});

test("CursorCleanupJob: non-Error throwables are stringified in the log", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const { job, errors } = makeJob(() => {
    throw "boom";
  });
  await job.start();
  assert.deepStrictEqual(errors[0]!.meta, { error: "boom" });
  await job.stop();
});
