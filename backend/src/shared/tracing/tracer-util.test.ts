import assert from "node:assert/strict";
import test from "node:test";
import { TracerUtil } from "./tracer-util.js";
import { Format } from "./jaeger-tracer.js";

type MockSpan = {
  name?: string;
  tags: Record<string, unknown>;
  logs: Array<Record<string, unknown>>;
  finished: boolean;
  context: () => { traceId: string; spanId: string };
  getTraceId: () => string;
  getSpanId: () => string;
  setTag: (key: string, value: unknown) => void;
  log: (event: Record<string, unknown>) => void;
  finish: () => void;
};

function makeSpan(name?: string): MockSpan {
  return {
    name,
    tags: {},
    logs: [],
    finished: false,
    context: () => ({ traceId: "trace-abc", spanId: "span-abc" }),
    getTraceId: () => "trace-abc",
    getSpanId: () => "span-abc",
    setTag(key, value) {
      this.tags[key] = value;
    },
    log(event) {
      this.logs.push(event);
    },
    finish() {
      this.finished = true;
    },
  };
}

test("TracerUtil.traceAsync creates a span and finishes it on success", async () => {
  const span = makeSpan("op");
  const original = TracerUtil.getTracer;
  TracerUtil.getTracer = () => ({
    startSpan: (name: string) => {
      span.name = name;
      return span;
    },
  });

  try {
    const result = await TracerUtil.traceAsync("db.query", async (s) => {
      assert.equal(s, span);
      return 42;
    });

    assert.equal(result, 42);
    assert.equal(span.name, "db.query");
    assert.equal(span.finished, true);
    assert.equal(span.tags["error"], undefined);
  } finally {
    TracerUtil.getTracer = original;
  }
});

test("TracerUtil.traceAsync marks span as failed and rethrows on error", async () => {
  const span = makeSpan();
  const original = TracerUtil.getTracer;
  TracerUtil.getTracer = () => ({
    startSpan: () => span,
  });

  try {
    await assert.rejects(
      () => TracerUtil.traceAsync("db.query", async () => {
        throw new Error("boom");
      }),
      /boom/,
    );

    assert.equal(span.tags["error"], true);
    assert.equal(span.finished, true);
    assert.ok(span.logs.some((l) => l.event === "error" && l.message === "boom"));
  } finally {
    TracerUtil.getTracer = original;
  }
});

test("TracerUtil.traceSync marks span as failed and rethrows on sync error", () => {
  const span = makeSpan();
  const original = TracerUtil.getTracer;
  TracerUtil.getTracer = () => ({
    startSpan: () => span,
  });

  try {
    assert.throws(
      () => TracerUtil.traceSync("compute", () => {
        throw new Error("sync-boom");
      }),
      /sync-boom/,
    );

    assert.equal(span.tags["error"], true);
    assert.equal(span.finished, true);
  } finally {
    TracerUtil.getTracer = original;
  }
});

test("TracerUtil.injectTraceContext propagates only tracer-managed headers", () => {
  const span = makeSpan();
  const original = TracerUtil.getTracer;
  TracerUtil.getTracer = () => ({
    inject: (_ctx: unknown, format: unknown, headers: Record<string, string>) => {
      assert.equal(format, Format.HTTP_HEADERS);
      headers["uber-trace-id"] = "trace-abc:span-abc:0:1";
    },
  });

  try {
    const headers = TracerUtil.injectTraceContext(span);
    assert.deepEqual(headers, { "uber-trace-id": "trace-abc:span-abc:0:1" });
    // Ensure no sensitive app headers are injected by default.
    assert.equal("authorization" in headers, false);
    assert.equal("cookie" in headers, false);
    assert.equal("x-api-key" in headers, false);
  } finally {
    TracerUtil.getTracer = original;
  }
});

test("TracerUtil.extractTraceContext delegates to tracer.extract with HTTP headers format", () => {
  const original = TracerUtil.getTracer;
  const input = { "uber-trace-id": "abc" };
  let seen: any;
  TracerUtil.getTracer = () => ({
    extract: (format: unknown, headers: unknown) => {
      seen = { format, headers };
      return { extracted: true };
    },
  });

  try {
    const ctx = TracerUtil.extractTraceContext(input);
    assert.deepEqual(ctx, { extracted: true });
    assert.equal(seen.format, Format.HTTP_HEADERS);
    assert.equal(seen.headers, input);
  } finally {
    TracerUtil.getTracer = original;
  }
});
