import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

const mockContract = {
  createSession: vi.fn(),
  revokeSession: vi.fn(),
  renewSession: vi.fn(),
  getSession: vi.fn(),
  isSessionValid: vi.fn(),
  signWithSession: vi.fn(),
};

const mockSigner = {
  publicKey: vi.fn(),
  signTransaction: vi.fn(),
  signMessage: vi.fn(),
};

vi.mock('./contract', () => ({
  Contract: vi.fn(() => mockContract),
}));

vi.mock('./signer', () => ({
  Signer: vi.fn(() => mockSigner),
}));

import { SessionManager } from './session-manager';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const SESSION_KEY = 'super-secret-session-key-0123456789abcdef';
const SESSION_ID = 'session-123';
const PUBLIC_KEY = 'GABC123PUBLICKEY';

function makeSession(overrides: Record<string, unknown> = {}) {
  return {
    id: SESSION_ID,
    key: SESSION_KEY,
    publicKey: PUBLIC_KEY,
    createdAt: Date.now(),
    expiresAt: Date.now() + 60_000,
    revoked: false,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Suite
// ---------------------------------------------------------------------------

describe('SessionManager', () => {
  let manager: SessionManager;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2024-01-01T00:00:00.000Z'));
    vi.clearAllMocks();

    mockContract.createSession.mockResolvedValue(makeSession());
    mockContract.revokeSession.mockResolvedValue(true);
    mockContract.renewSession.mockResolvedValue(makeSession({ expiresAt: Date.now() + 120_000 }));
    mockContract.getSession.mockResolvedValue(makeSession());
    mockContract.isSessionValid.mockResolvedValue(true);
    mockContract.signWithSession.mockResolvedValue('signed-payload');

    mockSigner.publicKey.mockResolvedValue(PUBLIC_KEY);
    mockSigner.signTransaction.mockResolvedValue('signed-tx');
    mockSigner.signMessage.mockResolvedValue('signed-msg');

    manager = new SessionManager({
      contract: mockContract as any,
      signer: mockSigner as any,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  // -------------------------------------------------------------------------
  // Creation
  // -------------------------------------------------------------------------

  describe('session creation', () => {
    it('creates a session and stores it', async () => {
      const session = await manager.createSession({ ttl: 60_000 });

      expect(mockContract.createSession).toHaveBeenCalledTimes(1);
      expect(session).toBeDefined();
      expect(session.id).toBe(SESSION_ID);
      expect(session.publicKey).toBe(PUBLIC_KEY);
    });

    it('returns a session that is valid immediately after creation', async () => {
      const session = await manager.createSession({ ttl: 60_000 });
      expect(manager.isValid(session.id)).toBe(true);
    });

    it('throws when the contract fails to create a session', async () => {
      mockContract.createSession.mockRejectedValueOnce(new Error('contract failure'));
      await expect(manager.createSession({ ttl: 60_000 })).rejects.toThrow('contract failure');
    });
  });

  // -------------------------------------------------------------------------
  // Expiry
  // -------------------------------------------------------------------------

  describe('session expiry', () => {
    it('marks a session as invalid after its TTL elapses', async () => {
      const session = await manager.createSession({ ttl: 60_000 });
      expect(manager.isValid(session.id)).toBe(true);

      vi.advanceTimersByTime(60_001);

      expect(manager.isValid(session.id)).toBe(false);
    });

    it('reports expired sessions as expired', async () => {
      const session = await manager.createSession({ ttl: 30_000 });
      vi.advanceTimersByTime(30_001);

      expect(manager.isExpired(session.id)).toBe(true);
    });

    it('prevents an expired session from signing', async () => {
      const session = await manager.createSession({ ttl: 10_000 });
      vi.advanceTimersByTime(10_001);

      await expect(
        manager.signWithSession(session.id, { payload: 'hello' }),
      ).rejects.toThrow(/expired/i);

      expect(mockContract.signWithSession).not.toHaveBeenCalled();
    });

    it('cleans up expired sessions on prune', async () => {
      const session = await manager.createSession({ ttl: 5_000 });
      vi.advanceTimersByTime(5_001);

      manager.pruneExpired();

      expect(manager.getSession(session.id)).toBeUndefined();
    });
  });

  // -------------------------------------------------------------------------
  // Renewal
  // -------------------------------------------------------------------------

  describe('session renewal', () => {
    it('renews an active session and extends its expiry', async () => {
      const session = await manager.createSession({ ttl: 60_000 });
      const originalExpiry = session.expiresAt;

      vi.advanceTimersByTime(30_000);
      const renewed = await manager.renewSession(session.id, { ttl: 120_000 });

      expect(mockContract.renewSession).toHaveBeenCalledTimes(1);
      expect(renewed.expiresAt).toBeGreaterThan(originalExpiry);
      expect(manager.isValid(session.id)).toBe(true);
    });

    it('refuses to renew an expired session', async () => {
      const session = await manager.createSession({ ttl: 10_000 });
      vi.advanceTimersByTime(10_001);

      await expect(manager.renewSession(session.id, { ttl: 60_000 })).rejects.toThrow(/expired/i);
      expect(mockContract.renewSession).not.toHaveBeenCalled();
    });

    it('refuses to renew a revoked session', async () => {
      const session = await manager.createSession({ ttl: 60_000 });
      await manager.revokeSession(session.id);

      await expect(manager.renewSession(session.id, { ttl: 60_000 })).rejects.toThrow(/revoked/i);
      expect(mockContract.renewSession).not.toHaveBeenCalled();
    });
  });

  // -------------------------------------------------------------------------
  // Revocation
  // -------------------------------------------------------------------------

  describe('session revocation', () => {
    it('revokes an active session', async () => {
      const session = await manager.createSession({ ttl: 60_000 });
      await manager.revokeSession(session.id);

      expect(mockContract.revokeSession).toHaveBeenCalledTimes(1);
      expect(manager.isValid(session.id)).toBe(false);
      expect(manager.isRevoked(session.id)).toBe(true);
    });

    it('prevents a revoked session from signing', async () => {
      const session = await manager.createSession({ ttl: 60_000 });
      await manager.revokeSession(session.id);

      await expect(
        manager.signWithSession(session.id, { payload: 'hello' }),
      ).rejects.toThrow(/revoked/i);

      expect(mockContract.signWithSession).not.toHaveBeenCalled();
    });

    it('is idempotent when revoking an already revoked session', async () => {
      const session = await manager.createSession({ ttl: 60_000 });
      await manager.revokeSession(session.id);
      await manager.revokeSession(session.id);

      expect(manager.isRevoked(session.id)).toBe(true);
    });

    it('throws when revoking an unknown session', async () => {
      await expect(manager.revokeSession('does-not-exist')).rejects.toThrow(/not found/i);
    });
  });

  // -------------------------------------------------------------------------
  // Signing
  // -------------------------------------------------------------------------

  describe('signing with a session', () => {
    it('signs with an active session', async () => {
      const session = await manager.createSession({ ttl: 60_000 });
      const result = await manager.signWithSession(session.id, { payload: 'hello' });

      expect(mockContract.signWithSession).toHaveBeenCalledTimes(1);
      expect(result).toBe('signed-payload');
    });

    it('throws when signing with an unknown session', async () => {
      await expect(
        manager.signWithSession('unknown-id', { payload: 'hello' }),
      ).rejects.toThrow(/not found/i);
    });
  });

  // -------------------------------------------------------------------------
  // Secret handling
  // -------------------------------------------------------------------------

  describe('secret handling', () => {
    it('never logs the session key to console', async () => {
      const consoleSpies = [
        vi.spyOn(console, 'log').mockImplementation(() => {}),
        vi.spyOn(console, 'info').mockImplementation(() => {}),
        vi.spyOn(console, 'warn').mockImplementation(() => {}),
        vi.spyOn(console, 'error').mockImplementation(() => {}),
        vi.spyOn(console, 'debug').mockImplementation(() => {}),
      ];

      const session = await manager.createSession({ ttl: 60_000 });
      await manager.signWithSession(session.id, { payload: 'hello' });
      await manager.renewSession(session.id, { ttl: 60_000 });
      await manager.revokeSession(session.id);

      for (const spy of consoleSpies) {
        for (const call of spy.mock.calls) {
          const serialized = call.map((arg) => {
            try {
              return typeof arg === 'string' ? arg : JSON.stringify(arg);
            } catch {
              return String(arg);
            }
          }).join(' ');
          expect(serialized).not.toContain(SESSION_KEY);
        }
      }
    });

    it('never serializes the session key in plain text via JSON.stringify', async () => {
      const stringifySpy = vi.spyOn(JSON, 'stringify');

      const session = await manager.createSession({ ttl: 60_000 });
      await manager.signWithSession(session.id, { payload: 'hello' });

      // Serialize the session object and manager state; the key must be redacted.
      const sessionJson = JSON.stringify(session);
      const managerJson = JSON.stringify(manager);

      expect(sessionJson).not.toContain(SESSION_KEY);
      expect(managerJson).not.toContain(SESSION_KEY);

      // Also ensure no intermediate stringify call leaked the key.
      for (const call of stringifySpy.mock.results) {
        if (call.type === 'return' && typeof call.value === 'string') {
          expect(call.value).not.toContain(SESSION_KEY);
        }
      }
    });

    it('redacts the session key when the session is inspected', async () => {
      const session = await manager.createSession({ ttl: 60_000 });
      const inspected = JSON.stringify(session);
      expect(inspected).not.toContain(SESSION_KEY);
    });
  });
});