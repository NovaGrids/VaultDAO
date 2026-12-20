import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import express from 'express';
import type { Server } from 'http';
import type { AddressInfo } from 'net';

// ---------------------------------------------------------------------------
// Mocks must be declared before importing the modules under test.
// ---------------------------------------------------------------------------

const mockSnapshotService = {
  listSnapshots: vi.fn(),
  getSnapshotById: vi.fn(),
  diffSnapshots: vi.fn(),
};

vi.mock('./snapshots.service', () => ({
  snapshotService: mockSnapshotService,
  default: mockSnapshotService,
}));

import { createSnapshotRouter } from './snapshots.routes';
import { SnapshotNormalizer } from './normalizer';
import { DEFAULT_SEMANTIC_RULES } from './semantic-diff-config';

// ---------------------------------------------------------------------------
// Test-support server helper
// ---------------------------------------------------------------------------

interface TestServer {
  baseUrl: string;
  close: () => Promise<void>;
}

async function startTestServer(router: express.Router): Promise<TestServer> {
  const app = express();
  app.use(express.json());
  app.use('/api/snapshots', router);

  // Generic error handler so thrown errors surface as JSON.
  app.use(
    (
      err: any,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction,
    ) => {
      const status = err?.status ?? err?.statusCode ?? 500;
      res.status(status).json({ error: err?.message ?? 'Internal Server Error' });
    },
  );

  const server: Server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });

  const { port } = server.address() as AddressInfo;

  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const VALID_SNAPSHOT_ID = 'snap_01HZX9Y8V7Q6R5T4S3B2A1C0D9';
const UNKNOWN_SNAPSHOT_ID = 'snap_01HZX9Y8V7Q6R5T4S3B2A1C0D0';

const VALID_STELLAR_ADDRESS =
  'GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H';
const MALFORMED_STELLAR_ADDRESS = 'not-a-stellar-address';

const sampleSnapshot = {
  id: VALID_SNAPSHOT_ID,
  contractId: 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC',
  ledger: 123456,
  createdAt: '2024-01-01T00:00:00.000Z',
  state: {
    admin: VALID_STELLAR_ADDRESS,
    totalSupply: '1000000',
    paused: false,
  },
};

const sampleDiff = {
  fromId: VALID_SNAPSHOT_ID,
  toId: UNKNOWN_SNAPSHOT_ID,
  changes: [
    {
      path: 'state.totalSupply',
      kind: 'modified',
      before: '1000000',
      after: '2000000',
      severity: 'medium',
    },
  ],
  summary: {
    added: 0,
    removed: 0,
    modified: 1,
    breaking: 0,
  },
};

// ---------------------------------------------------------------------------
// Route tests
// ---------------------------------------------------------------------------

describe('createSnapshotRouter', () => {
  let testServer: TestServer;

  beforeAll(async () => {
    const router = createSnapshotRouter();
    testServer = await startTestServer(router);
  });

  afterAll(async () => {
    await testServer.close();
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('GET /api/snapshots (list)', () => {
    it('returns a list of snapshots', async () => {
      mockSnapshotService.listSnapshots.mockResolvedValue({
        items: [sampleSnapshot],
        total: 1,
      });

      const res = await fetch(`${testServer.baseUrl}/api/snapshots`);

      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body).toEqual({
        items: [sampleSnapshot],
        total: 1,
      });
      expect(mockSnapshotService.listSnapshots).toHaveBeenCalledTimes(1);
    });

    it('returns an empty list when there are no snapshots', async () => {
      mockSnapshotService.listSnapshots.mockResolvedValue({
        items: [],
        total: 0,
      });

      const res = await fetch(`${testServer.baseUrl}/api/snapshots`);

      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body).toEqual({ items: [], total: 0 });
    });

    it('forwards query parameters to the service', async () => {
      mockSnapshotService.listSnapshots.mockResolvedValue({
        items: [],
        total: 0,
      });

      const res = await fetch(
        `${testServer.baseUrl}/api/snapshots?contractId=${sampleSnapshot.contractId}&limit=10`,
      );

      expect(res.status).toBe(200);
      expect(mockSnapshotService.listSnapshots).toHaveBeenCalledWith(
        expect.objectContaining({
          contractId: sampleSnapshot.contractId,
          limit: expect.anything(),
        }),
      );
    });

    it('returns 500 when the service throws', async () => {
      mockSnapshotService.listSnapshots.mockRejectedValue(
        new Error('database unavailable'),
      );

      const res = await fetch(`${testServer.baseUrl}/api/snapshots`);

      expect(res.status).toBe(500);
    });
  });

  describe('GET /api/snapshots/:id (get)', () => {
    it('returns the snapshot for a known id', async () => {
      mockSnapshotService.getSnapshotById.mockResolvedValue(sampleSnapshot);

      const res = await fetch(
        `${testServer.baseUrl}/api/snapshots/${VALID_SNAPSHOT_ID}`,
      );

      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body).toEqual(sampleSnapshot);
      expect(mockSnapshotService.getSnapshotById).toHaveBeenCalledWith(
        VALID_SNAPSHOT_ID,
      );
    });

    it('returns 404 for an unknown id', async () => {
      mockSnapshotService.getSnapshotById.mockResolvedValue(null);

      const res = await fetch(
        `${testServer.baseUrl}/api/snapshots/${UNKNOWN_SNAPSHOT_ID}`,
      );

      expect(res.status).toBe(404);
      const body = await res.json();
      expect(body).toHaveProperty('error');
    });

    it('returns 404 when the service throws a not-found error', async () => {
      const notFound = Object.assign(new Error('Snapshot not found'), {
        status: 404,
      });
      mockSnapshotService.getSnapshotById.mockRejectedValue(notFound);

      const res = await fetch(
        `${testServer.baseUrl}/api/snapshots/${UNKNOWN_SNAPSHOT_ID}`,
      );

      expect(res.status).toBe(404);
    });

    it('returns 400 for a malformed Stellar address in the id', async () => {
      const res = await fetch(
        `${testServer.baseUrl}/api/snapshots/${MALFORMED_STELLAR_ADDRESS}`,
      );

      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body).toHaveProperty('error');
      expect(mockSnapshotService.getSnapshotById).not.toHaveBeenCalled();
    });
  });

  describe('GET /api/snapshots/:id/diff (diff)', () => {
    it('returns a semantic diff between two snapshots', async () => {
      mockSnapshotService.diffSnapshots.mockResolvedValue(sampleDiff);

      const res = await fetch(
        `${testServer.baseUrl}/api/snapshots/${VALID_SNAPSHOT_ID}/diff?to=${UNKNOWN_SNAPSHOT_ID}`,
      );

      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body).toEqual(sampleDiff);
      expect(mockSnapshotService.diffSnapshots).toHaveBeenCalledWith(
        VALID_SNAPSHOT_ID,
        UNKNOWN_SNAPSHOT_ID,
      );
    });

    it('returns 404 when either snapshot is unknown', async () => {
      const notFound = Object.assign(new Error('Snapshot not found'), {
        status: 404,
      });
      mockSnapshotService.diffSnapshots.mockRejectedValue(notFound);

      const res = await fetch(
        `${testServer.baseUrl}/api/snapshots/${UNKNOWN_SNAPSHOT_ID}/diff?to=${VALID_SNAPSHOT_ID}`,
      );

      expect(res.status).toBe(404);
    });

    it('returns 400 when the target id is missing', async () => {
      const res = await fetch(
        `${testServer.baseUrl}/api/snapshots/${VALID_SNAPSHOT_ID}/diff`,
      );

      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body).toHaveProperty('error');
      expect(mockSnapshotService.diffSnapshots).not.toHaveBeenCalled();
    });

    it('returns 400 for a malformed Stellar address in the target id', async () => {
      const res = await fetch(
        `${testServer.baseUrl}/api/snapshots/${VALID_SNAPSHOT_ID}/diff?to=${MALFORMED_STELLAR_ADDRESS}`,
      );

      expect(res.status).toBe(400);
      expect(mockSnapshotService.diffSnapshots).not.toHaveBeenCalled();
    });
  });
});

// ---------------------------------------------------------------------------
// SnapshotNormalizer unit tests
// ---------------------------------------------------------------------------

describe('SnapshotNormalizer', () => {
  it('normalizes a snapshot into a deterministic structure', () => {
    const normalizer = new SnapshotNormalizer();

    const normalized = normalizer.normalize(sampleSnapshot as any);

    expect(normalized).toBeDefined();
    expect(normalized).toHaveProperty('state');
  });

  it('produces identical output for snapshots with reordered keys', () => {
    const normalizer = new SnapshotNormalizer();

    const a = normalizer.normalize({
      id: VALID_SNAPSHOT_ID,
      ledger: 1,
      state: { b: 2, a: 1 },
    } as any);

    const b = normalizer.normalize({
      state: { a: 1, b: 2 },
      ledger: 1,
      id: VALID_SNAPSHOT_ID,
    } as any);

    expect(a).toEqual(b);
  });

  it('ignores volatile fields when normalizing', () => {
    const normalizer = new SnapshotNormalizer();

    const base = {
      id: VALID_SNAPSHOT_ID,
      ledger: 1,
      createdAt: '2024-01-01T00:00:00.000Z',
      state: { a: 1 },
    };

    const withDifferentVolatile = {
      ...base,
      createdAt: '2025-12-31T23:59:59.000Z',
      timestamp: 999999,
    };

    const normalizedBase = normalizer.normalize(base as any);
    const normalizedVolatile = normalizer.normalize(
      withDifferentVolatile as any,
    );

    expect(normalizedBase).toEqual(normalizedVolatile);
  });

  it('handles empty state objects', () => {
    const normalizer = new SnapshotNormalizer();

    const normalized = normalizer.normalize({
      id: VALID_SNAPSHOT_ID,
      ledger: 1,
      state: {},
    } as any);

    expect(normalized).toBeDefined();
  });
});

// ---------------------------------------------------------------------------
// DEFAULT_SEMANTIC_RULES unit tests
// ---------------------------------------------------------------------------

describe('DEFAULT_SEMANTIC_RULES', () => {
  it('is defined and non-empty', () => {
    expect(DEFAULT_SEMANTIC_RULES).toBeDefined();
    expect(Array.isArray(DEFAULT_SEMANTIC_RULES)).toBe(true);
    expect(DEFAULT_SEMANTIC_RULES.length).toBeGreaterThan(0);
  });

  it('every rule has a severity and description', () => {
    for (const rule of DEFAULT_SEMANTIC_RULES) {
      expect(rule).toHaveProperty('severity');
      expect(rule).toHaveProperty('description');
      expect(typeof rule.description).toBe('string');
      expect(rule.description.length).toBeGreaterThan(0);
      expect(['low', 'medium', 'high', 'critical']).toContain(rule.severity);
    }
  });

  it('ignores configured volatile fields', () => {
    const volatileRules = DEFAULT_SEMANTIC_RULES.filter(
      (rule: any) => rule.ignore === true || rule.volatile === true,
    );

    // Volatile fields should be explicitly configured to be ignored.
    expect(volatileRules.length).toBeGreaterThan(0);

    for (const rule of volatileRules) {
      expect(rule.ignore === true || rule.volatile === true).toBe(true);
    }
  });

  it('marks timestamp-like fields as ignored', () => {
    const timestampRule = DEFAULT_SEMANTIC_RULES.find((rule: any) =>
      /timestamp|createdAt|updatedAt/i.test(
        `${rule.field ?? ''} ${rule.path ?? ''} ${rule.description ?? ''}`,
      ),
    );

    expect(timestampRule).toBeDefined();
    expect(
      (timestampRule as any).ignore === true ||
        (timestampRule as any).volatile === true,
    ).toBe(true);
  });

  it('has unique rule identifiers', () => {
    const ids = DEFAULT_SEMANTIC_RULES.map(
      (rule: any) => rule.id ?? rule.field ?? rule.path,
    ).filter(Boolean);

    expect(new Set(ids).size).toBe(ids.length);
  });
});