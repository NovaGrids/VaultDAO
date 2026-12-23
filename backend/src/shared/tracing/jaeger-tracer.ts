type Tracer = any;
type Span = any;

export const Format = {
  HTTP_HEADERS: 'http_headers',
  TEXT_MAP: 'text_map',
  BINARY: 'binary',
} as const;

let globalTracer: Tracer | null = null;

export function initializeJaegerTracing(): Tracer {
  if (globalTracer) {
    return globalTracer;
  }

  // Lazy import to avoid hard dependency at module-load time.
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { initTracer } = require('jaeger-client');

  const tracerConfig = {
    serviceName: process.env.SERVICE_NAME || 'vaultdao-backend',
    sampler: {
      type: process.env.JAEGER_SAMPLER_TYPE || 'const',
      param: parseInt(process.env.JAEGER_SAMPLER_PARAM || '1', 10),
    },
    reporter_loggers: true,
  };

  const tracerOptions = {
    logger: console,
    metrics: {
      createMetricsCollector: () => ({
        recordSpanStart: () => {},
        recordSpanFinish: () => {},
      }),
    },
  };

  const jaegerEndpoint = process.env.JAEGER_AGENT_HOST || 'localhost';
  const jaegerPort = parseInt(process.env.JAEGER_AGENT_PORT || '6831', 10);

  globalTracer = initTracer(tracerConfig, {
    host: jaegerEndpoint,
    port: jaegerPort,
    ...tracerOptions,
  } as any);

  console.log(`Jaeger tracing initialized: ${jaegerEndpoint}:${jaegerPort}`);
  return globalTracer;
}

export function getTracer(): Tracer {
  if (!globalTracer) {
    throw new Error('Tracer not initialized. Call initializeJaegerTracing() first.');
  }
  return globalTracer;
}

export function shutdownTracer(): Promise<void> {
  if (globalTracer && typeof (globalTracer as any).close === 'function') {
    return (globalTracer as any).close();
  }
  return Promise.resolve();
}

export type { Tracer, Span };
