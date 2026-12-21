import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const ACCOUNT = 'GABCDE234567ABCDE234567ABCDE234567ABCDE234567ABCDE234567';
const SECRET = 'SABCDE234567ABCDE234567ABCDE234567ABCDE234567ABCDE234567';
const SIGNED_XDR =
  'AAAAAgAAAABexampleSignedEnvelopeXDRpayloadThatIsLongEnough0123456789+/AAAAAQ==';
const ENDPOINT = 'https://errors.example.test/report';
const QUEUE_KEY = 'vaultdao_error_report_queue';

/** Load fresh copies so REPORT_ENDPOINT and the in-memory event store are re-read. */
async function loadModules() {
  vi.resetModules();
  const reporting = await import('../ErrorReporting');
  const analytics = await import('../../utils/errorAnalytics');
  return { ...reporting, ...analytics };
}

function setOnline(value: boolean) {
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => value });
}

function sensitiveError() {
  return {
    code: 'TX_FAILED',
    message: `Signing failed for ${ACCOUNT}`,
    stack: `Error: boom\n  at sign (${SIGNED_XDR})\n  seed=${SECRET}`,
    context: `\n    at ProposalCard (${ACCOUNT})`,
  };
}

function expectNoSecrets(text: string) {
  expect(text).not.toContain(ACCOUNT);
  expect(text).not.toContain(SECRET);
  expect(text).not.toContain(SIGNED_XDR);
}

describe('ErrorReporting', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    localStorage.clear();
    vi.stubEnv('VITE_ERROR_REPORT_ENDPOINT', ENDPOINT);
    fetchMock = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal('fetch', fetchMock);
    setOnline(true);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    setOnline(true);
  });

  describe('redaction', () => {
    it('redacts addresses, keys and signed XDR before recording the error locally', async () => {
      const { reportError, getErrorEvents } = await loadModules();
      reportError(sensitiveError());

      const [event] = getErrorEvents();
      expect(event.message).toBe('Signing failed for G***REDACTED***');
      expectNoSecrets(event.stack ?? '');
      expectNoSecrets(event.context ?? '');
      expectNoSecrets(localStorage.getItem('vaultdao_error_events') ?? '');
    });

    it('redacts before sending the report to the backend', async () => {
      const { reportError } = await loadModules();
      reportError(sensitiveError());

      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe(ENDPOINT);
      const body = JSON.parse(init.body as string);
      expect(body.message).toBe('Signing failed for G***REDACTED***');
      expect(body.stack).toContain('XDR***REDACTED***');
      expect(body.stack).toContain('S***REDACTED***');
      expectNoSecrets(init.body as string);
    });

    it('redacts before queueing the report while offline', async () => {
      setOnline(false);
      const { reportError, getOfflineQueueLength } = await loadModules();
      reportError(sensitiveError());

      expect(fetchMock).not.toHaveBeenCalled();
      expect(getOfflineQueueLength()).toBe(1);
      expectNoSecrets(localStorage.getItem(QUEUE_KEY) ?? '');
    });

    it('redacts plain Error objects that carry only a message', async () => {
      const { reportError, getErrorEvents } = await loadModules();
      reportError({ code: 'UNKNOWN', message: `wallet ${ACCOUNT} rejected ${SIGNED_XDR}` });
      expectNoSecrets(getErrorEvents()[0].message);
    });
  });

  describe('reporting failures', () => {
    it('does not throw and queues the report when the backend request rejects', async () => {
      fetchMock.mockRejectedValue(new Error('network down'));
      const { reportError, getOfflineQueueLength } = await loadModules();

      let id = '';
      expect(() => {
        id = reportError(sensitiveError());
      }).not.toThrow();
      expect(id).toMatch(/^[A-Z0-9]+$/);

      await vi.waitFor(() => expect(getOfflineQueueLength()).toBe(1));
    });

    it('queues the report when the backend responds with an error status', async () => {
      fetchMock.mockResolvedValue({ ok: false, status: 500 });
      const { reportError, getOfflineQueueLength } = await loadModules();
      reportError(sensitiveError());

      await vi.waitFor(() => expect(getOfflineQueueLength()).toBe(1));
    });

    it('does not throw when storage is unavailable', async () => {
      const { reportError } = await loadModules();
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new Error('QuotaExceededError');
      });
      setOnline(false);

      expect(() => reportError(sensitiveError())).not.toThrow();
    });

    it('keeps queued reports when flushing fails and sends them once the backend recovers', async () => {
      setOnline(false);
      const { reportError, flushOfflineErrorQueue, getOfflineQueueLength } = await loadModules();
      reportError(sensitiveError());
      expect(getOfflineQueueLength()).toBe(1);

      setOnline(true);
      fetchMock.mockRejectedValueOnce(new Error('still down'));
      await expect(flushOfflineErrorQueue()).resolves.toBe(0);
      expect(getOfflineQueueLength()).toBe(1);

      fetchMock.mockResolvedValueOnce({ ok: true });
      await expect(flushOfflineErrorQueue()).resolves.toBe(1);
      expect(getOfflineQueueLength()).toBe(0);
    });

    it('records locally without sending when no endpoint is configured', async () => {
      vi.stubEnv('VITE_ERROR_REPORT_ENDPOINT', '');
      const { reportError, getErrorEvents, getOfflineQueueLength } = await loadModules();
      reportError(sensitiveError());

      expect(getErrorEvents()).toHaveLength(1);
      expect(fetchMock).not.toHaveBeenCalled();
      await vi.waitFor(() => expect(getOfflineQueueLength()).toBe(1));
    });
  });
});
