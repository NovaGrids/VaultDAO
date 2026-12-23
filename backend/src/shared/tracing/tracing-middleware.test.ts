import assert from "node:assert/strict";
import test from "node:test";
import type { Request, Response } from "express";
import { tracingMiddleware, TRACE_ID_HEADER, SPAN_ID_HEADER } from "./tracing-middleware.js";

type MockSpan = {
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

function makeSpan(): MockSpan {
  const span: MockSpan = {
    tags: {},
    logs: [],
    finished: false,
    context: () => ({ traceId: "trace-1", spanId: "span-1" }),
    getTraceId: () => "trace-1",
    getSpanId: () => "span-1",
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
  return span;
}

function makeTracer(span: MockSpan) {
  const calls: { extract?: { format: unknown; headers: unknown }; start?: { name: string; options: any } } = {};
  return {
    calls,
    tracer: {
      extract(format: unknown, headers: unknown) {
        calls.extract = { format, headers };
        return { parent: true };
      },
      startSpan(name: string, options: any) {
        calls.start = { name, options };
        return span;
      },
    },
  };
}

function makeMockReq(overrides: Partial<Request> & { headers?: Record<string, any> } = {}) {
  const headers = overrides.headers ?? {};
  return {
    method: "GET",
    path: "/vaults/123",
    url: "/vaults/123?limit=1",
    headers,
    get(name: string) {
      const key = name.toLowerCase();
      const v = (headers as any)[key] ?? (headers as any)[name];
      return v;
    },
    ...overrides,
  } as unknown as Request;
}

function makeMockRes() {
  const headers: Record<string, string> = {};
  const res: any = {
    statusCode: 200,
    setHeader(name: string, value: string) {
      headers[name.toLowerCase()] = String(value);
    },
    getHeader(name: string) {
      return headers[name.toLowerCase()];
    },
    send(body: unknown) {
      return body;
    },
    json(body: unknown) {
      return body;
    },
    on(_event: string, _cb: () => void) {
      return res;
    },
  };
  return { res: res as Response, headers };
}

test("tracingMiddleware creates a span per request with method, route and status", () => {
  const span = makeSpan();
  const { tracer, calls } = makeTracer(span);
  const mw = tracingMiddleware({ getTracer: () => tracer });

  const req = makeMockReq({
    method: "POST",
    path: "/api/proposals",
    url: "/api/proposals?verbose=1",
    headers: { "x-trace-id": "incoming-trace" },
  });
  const { res, headers } = makeMockRes();
  let nextCalled = false;

  mw(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, true);
  assert.equal(calls.start?.name, "POST /api/proposals");
  assert.equal(calls.start?.options.tags["http.method"], "POST");
  assert.equal(calls.start?.options.tags["http.route"], "/api/proposals");
  assert.equal(calls.start?.options.tags["trace.id"], "incoming-trace");
  assert.equal((req as any).traceId, "incoming-trace");
  assert.equal(headers[TRACE_ID_HEADER], "incoming-trace");
  assert.equal(headers[SPAN_ID_HEADER], "span-1");

  res.statusCode = 201;
  (res as any).json({ ok: true });

  assert.equal(span.tags["http.status_code"], 201);
  assert.equal(span.tags["http.status_class"], "2xx");
  assert.equal(span.finished, true);
});

test("tracingMiddleware never records Authorization, cookies or API keys as span attributes", () => {
  const span = makeSpan();
  const { tracer, calls } = makeTracer(span);
  const mw = tracingMiddleware({ getTracer: () => tracer });

  const req = makeMockReq({
    method: "GET",
    path: "/secret",
    url: "/secret",
    headers: {
      authorization: "Bearer super-secret",
      cookie: "session=abc123",
      "x-api-key": "api-key-secret",
      "x-request-id": "req-1",
      accept: "application/json",
    },
  });
  const { res } = makeMockRes();

  mw(req, res, () => {});

  const extractedHeaders = calls.extract?.headers as Record<string, unknown>;
  assert.equal("authorization" in extractedHeaders, false);
  assert.equal("cookie" in extractedHeaders, false);
  assert.equal("x-api-key" in extractedHeaders, false);
  assert.equal(extractedHeaders["x-request-id"], "req-1");
  assert.equal(extractedHeaders.accept, "application/json");

  const tagValues = JSON.stringify(span.tags).toLowerCase();
  assert.equal(tagValues.includes("bearer"), false);
  assert.equal(tagValues.includes("session=abc123"), false);
  assert.equal(tagValues.includes("api-key-secret"), false);
  assert.equal(tagValues.includes("authorization"), false);
  assert.equal(tagValues.includes("cookie"), false);
  assert.equal(tagValues.includes("x-api-key"), false);
});

test("tracingMiddleware marks error spans as failed", () => {
  const span = makeSpan();
  const { tracer } = makeTracer(span);
  const mw = tracingMiddleware({ getTracer: () => tracer });

  const req = makeMockReq({ method: "GET", path: "/boom", url: "/boom" });
  const { res } = makeMockRes();

  mw(req, res, () => {});
  res.statusCode = 500;
  (res as any).json({ error: "internal", code: "E_INTERNAL" });

  assert.equal(span.tags["http.status_code"], 500);
  assert.equal(span.tags["error"], true);
  assert.equal(span.finished, true);
  assert.ok(span.logs.some((l) => l.event === "error" && l.message === "internal"));
});

test("tracingMiddleware still completes requests when tracing is disabled", () => {
  const mw = tracingMiddleware({ enabled: false, getTracer: () => { throw new Error("should not be called"); } });

  const req = makeMockReq({ method: "GET", path: "/health", url: "/health" });
  const { res, headers } = makeMockRes();
  let nextCalled = false;

  mw(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, true);
  assert.ok(headers[TRACE_ID_HEADER]);
  assert.equal((req as any).span, undefined);
});

test("tracingMiddleware still completes requests when tracer initialization fails", () => {
  const mw = tracingMiddleware({ getTracer: () => { throw new Error("no tracer"); } });

  const req = makeMockReq({ method: "GET", path: "/health", url: "/health" });
  const { res } = makeMockRes();
  let nextCalled = false;

  mw(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, true);
  assert.ok((req as any).traceId);
});
