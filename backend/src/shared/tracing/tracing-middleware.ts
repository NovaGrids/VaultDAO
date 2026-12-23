import { Request, Response, NextFunction } from 'express';
import { getTracer as defaultGetTracer, Format } from './jaeger-tracer.js';
import { randomUUID } from 'node:crypto';

export const TRACE_ID_HEADER = 'x-trace-id';
export const SPAN_ID_HEADER = 'x-span-id';
export const PARENT_SPAN_ID_HEADER = 'x-parent-span-id';

declare global {
  namespace Express {
    interface Request {
      traceId?: string;
      spanId?: string;
      span?: any;
    }
  }
}

type TracerLike = {
  extract: (...args: any[]) => any;
  startSpan: (...args: any[]) => any;
  inject?: (...args: any[]) => any;
};

type TracingMiddlewareOptions = {
  getTracer?: () => TracerLike;
  enabled?: boolean;
};

const SENSITIVE_HEADER_KEYS = new Set([
  'authorization',
  'cookie',
  'set-cookie',
  'x-api-key',
  'api-key',
  'x-auth-token',
]);

function sanitizeHeaders(headers: Request['headers']): Record<string, unknown> {
  const sanitized: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(headers)) {
    if (!SENSITIVE_HEADER_KEYS.has(key.toLowerCase())) {
      sanitized[key] = value;
    }
  }
  return sanitized;
}

function ensureTraceId(raw: string | undefined): string {
  if (raw && raw.trim().length > 0) return raw;
  return typeof randomUUID === 'function'
    ? randomUUID()
    : `trace-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export function tracingMiddleware(options: TracingMiddlewareOptions = {}) {
  return (req: Request, res: Response, next: NextFunction) => {
    const traceId = ensureTraceId(req.get(TRACE_ID_HEADER));
    req.traceId = traceId;
    res.setHeader(TRACE_ID_HEADER, traceId);

    const enabled = options.enabled ?? process.env.TRACING_ENABLED !== 'false';
    const getTracer = options.getTracer ?? defaultGetTracer;

    let tracer: TracerLike | null = null;
    if (enabled) {
      try {
        tracer = getTracer();
      } catch {
        tracer = null;
      }
    }

    if (!tracer) {
      return next();
    }

    try {
      // Extract trace context from incoming request headers (sensitive headers omitted)
      const spanContext = tracer.extract(Format.HTTP_HEADERS, sanitizeHeaders(req.headers));
      const span = tracer.startSpan(`${req.method} ${req.path}`, {
        childOf: spanContext || undefined,
        tags: {
          'http.method': req.method,
          'http.route': req.path,
          'http.target': req.path,
          'span.kind': 'server',
          'component': 'express',
          'trace.id': traceId,
        },
      });

      req.spanId = typeof span.getTraceId === 'function' ? span.getTraceId() : undefined;
      req.span = span;
      if (typeof span.getSpanId === 'function') {
        res.setHeader(SPAN_ID_HEADER, span.getSpanId());
      }

      let finished = false;
      const finishSpan = (data?: any) => {
        if (finished) return;
        finished = true;
        try {
          span.setTag('http.status_code', res.statusCode);
          span.setTag('http.status_class', `${Math.floor(res.statusCode / 100)}xx`);
          if (res.statusCode >= 400) {
            span.setTag('error', true);
            if (data && typeof data === 'object' && 'error' in data) {
              span.log({
                event: 'error',
                message: (data as any).error,
                'error.kind': (data as any).code,
              });
            }
          }
          span.finish();
        } catch {
          // Tracing failures must not break the request.
        }
      };

      // Handle response
      const originalSend = res.send.bind(res);
      res.send = function (data: any) {
        finishSpan(data);
        return originalSend(data);
      };

      // Handle errors
      const originalJson = res.json.bind(res);
      res.json = function (data: any) {
        finishSpan(data);
        return originalJson(data);
      };

      res.on('finish', () => {
        finishSpan();
      });

      console.log(`[${traceId}] ${req.method} ${req.path}`);
      return next();
    } catch {
      // Tracing failures must not block requests.
      return next();
    }
  };
}

export function withSpan(
  operationName: string,
  fn: (span: any) => Promise<any>,
): Promise<any> {
  const tracer = getTracer();
  const span = tracer.startSpan(operationName);

  return Promise.resolve()
    .then(() => fn(span))
    .catch((error) => {
      span.setTag('error', true);
      span.log({
        event: 'error',
        message: error.message,
        stack: error.stack,
      });
      throw error;
    })
    .finally(() => {
      span.finish();
    });
}

export function childSpan(
  parentSpan: any,
  operationName: string,
): any {
  const tracer = getTracer();
  return tracer.startSpan(operationName, {
    childOf: parentSpan,
  });
}
