import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// ---------------------------------------------------------------------------
// Mocked stores
// ---------------------------------------------------------------------------

interface ScheduleRecord {
  id: string;
  status: 'active' | 'paused' | 'cancelled';
  nextDueAt: Date;
  intervalMs: number;
  amount: number;
  currency: string;
  lastTriggeredAt?: Date | null;
}

interface PaymentRecord {
  id: string;
  scheduleId: string;
  dueAt: Date;
  triggeredAt?: Date | null;
}

const scheduleStore = new Map<string, ScheduleRecord>();
const paymentStore = new Map<string, PaymentRecord>();
const triggered: Array<{ scheduleId: string; dueAt: Date }> = [];

const scheduleRepository = {
  findActive: vi.fn(async () => {
    return Array.from(scheduleStore.values()).filter(
      (s) => s.status === 'active',
    );
  }),
  findAll: vi.fn(async () => Array.from(scheduleStore.values())),
  findById: vi.fn(async (id: string) => scheduleStore.get(id) ?? null),
  update: vi.fn(async (id: string, patch: Partial<ScheduleRecord>) => {
    const existing = scheduleStore.get(id);
    if (!existing) return null;
    const updated = { ...existing, ...patch };
    scheduleStore.set(id, updated);
    return updated;
  }),
};

const paymentRepository = {
  findByScheduleAndDueAt: vi.fn(
    async (scheduleId: string, dueAt: Date) => {
      return (
        Array.from(paymentStore.values()).find(
          (p) =>
            p.scheduleId === scheduleId &&
            p.dueAt.getTime() === dueAt.getTime(),
        ) ?? null
      );
    },
  ),
  create: vi.fn(async (data: { scheduleId: string; dueAt: Date }) => {
    const id = `pay_${paymentStore.size + 1}`;
    const record: PaymentRecord = {
      id,
      scheduleId: data.scheduleId,
      dueAt: data.dueAt,
      triggeredAt: new Date(),
    };
    paymentStore.set(id, record);
    return record;
  }),
  findBySchedule: vi.fn(async (scheduleId: string) =>
    Array.from(paymentStore.values()).filter(
      (p) => p.scheduleId === scheduleId,
    ),
  ),
};

const paymentTriggerService = {
  trigger: vi.fn(async (scheduleId: string, dueAt: Date) => {
    triggered.push({ scheduleId, dueAt });
    return { id: `trig_${triggered.length}`, scheduleId, dueAt };
  }),
};

// ---------------------------------------------------------------------------
// Module under test (imported after mocks are registered)
// ---------------------------------------------------------------------------

vi.mock('./due-check.job', async () => {
  // The real module is imported dynamically below so that we can wire the
  // mocked dependencies. If the real module exports a class/factory that
  // accepts dependencies, we use it; otherwise we fall back to the default
  // export.
  const mod = await vi.importActual<typeof import('./due-check.job')>(
    './due-check.job',
  );
  return mod;
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const BASE_TIME = new Date('2025-01-15T12:00:00.000Z');
const ONE_DAY = 24 * 60 * 60 * 1000;

function addSchedule(overrides: Partial<ScheduleRecord> = {}): ScheduleRecord {
  const schedule: ScheduleRecord = {
    id: `sched_${scheduleStore.size + 1}`,
    status: 'active',
    nextDueAt: new Date(BASE_TIME.getTime()),
    intervalMs: ONE_DAY,
    amount: 1000,
    currency: 'USD',
    lastTriggeredAt: null,
    ...overrides,
  };
  scheduleStore.set(schedule.id, schedule);
  return schedule;
}

/**
 * Builds a job instance wired to the mocked stores. The real
 * `RecurringDueCheckJob` is expected to accept its dependencies via
 * constructor or a factory; we support both shapes so the suite remains
 * resilient to minor refactors.
 */
async function buildJob() {
  const mod = await import('./due-check.job');
  const JobCtor: any =
    (mod as any).RecurringDueCheckJob ??
    (mod as any).default ??
    (mod as any).createRecurringDueCheckJob;

  if (typeof JobCtor === 'function') {
    try {
      return new JobCtor({
        scheduleRepository,
        paymentRepository,
        paymentTriggerService,
      });
    } catch {
      return JobCtor({
        scheduleRepository,
        paymentRepository,
        paymentTriggerService,
      });
    }
  }

  throw new Error(
    'Unable to construct RecurringDueCheckJob from module exports',
  );
}

async function runJob(job: any, now: Date) {
  if (typeof job.run === 'function') {
    return job.run(now);
  }
  if (typeof job.execute === 'function') {
    return job.execute(now);
  }
  if (typeof job.handle === 'function') {
    return job.handle(now);
  }
  throw new Error('Job instance exposes no runnable method');
}

// ---------------------------------------------------------------------------
// Suite
// ---------------------------------------------------------------------------

describe('RecurringDueCheckJob', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(BASE_TIME);
    scheduleStore.clear();
    paymentStore.clear();
    triggered.length = 0;
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('boundary conditions', () => {
    it('triggers a payment due exactly at the boundary (nextDueAt === now)', async () => {
      const schedule = addSchedule({
        nextDueAt: new Date(BASE_TIME.getTime()),
      });

      const job = await buildJob();
      await runJob(job, new Date(BASE_TIME.getTime()));

      expect(paymentTriggerService.trigger).toHaveBeenCalledTimes(1);
      expect(paymentTriggerService.trigger).toHaveBeenCalledWith(
        schedule.id,
        new Date(BASE_TIME.getTime()),
      );
    });

    it('does not trigger a payment due just after now', async () => {
      addSchedule({
        nextDueAt: new Date(BASE_TIME.getTime() + 1),
      });

      const job = await buildJob();
      await runJob(job, new Date(BASE_TIME.getTime()));

      expect(paymentTriggerService.trigger).not.toHaveBeenCalled();
    });

    it('triggers a payment that became due just before now', async () => {
      const schedule = addSchedule({
        nextDueAt: new Date(BASE_TIME.getTime() - 1),
      });

      const job = await buildJob();
      await runJob(job, new Date(BASE_TIME.getTime()));

      expect(paymentTriggerService.trigger).toHaveBeenCalledTimes(1);
      expect(paymentTriggerService.trigger).toHaveBeenCalledWith(
        schedule.id,
        new Date(BASE_TIME.getTime() - 1),
      );
    });

    it('advances nextDueAt by one interval after a boundary trigger', async () => {
      const schedule = addSchedule({
        nextDueAt: new Date(BASE_TIME.getTime()),
      });

      const job = await buildJob();
      await runJob(job, new Date(BASE_TIME.getTime()));

      const updated = scheduleStore.get(schedule.id);
      expect(updated?.nextDueAt.getTime()).toBe(
        BASE_TIME.getTime() + ONE_DAY,
      );
    });
  });

  describe('missed cycles', () => {
    it('produces catch-up triggers for multiple missed cycles', async () => {
      // Schedule was due 3 intervals ago; job should catch up all 3 cycles.
      const firstDue = new Date(BASE_TIME.getTime() - 3 * ONE_DAY);
      const schedule = addSchedule({
        nextDueAt: firstDue,
        intervalMs: ONE_DAY,
      });

      const job = await buildJob();
      await runJob(job, new Date(BASE_TIME.getTime()));

      expect(paymentTriggerService.trigger).toHaveBeenCalledTimes(3);

      const triggeredDueAts = triggered
        .filter((t) => t.scheduleId === schedule.id)
        .map((t) => t.dueAt.getTime())
        .sort((a, b) => a - b);

      expect(triggeredDueAts).toEqual([
        firstDue.getTime(),
        firstDue.getTime() + ONE_DAY,
        firstDue.getTime() + 2 * ONE_DAY,
      ]);

      const updated = scheduleStore.get(schedule.id);
      expect(updated?.nextDueAt.getTime()).toBe(
        firstDue.getTime() + 3 * ONE_DAY,
      );
    });

    it('does not trigger cycles that are still in the future', async () => {
      const firstDue = new Date(BASE_TIME.getTime() - ONE_DAY);
      const schedule = addSchedule({
        nextDueAt: firstDue,
        intervalMs: ONE_DAY,
      });

      const job = await buildJob();
      await runJob(job, new Date(BASE_TIME.getTime()));

      // Only the single past-due cycle should fire; the next one is in the
      // future.
      expect(paymentTriggerService.trigger).toHaveBeenCalledTimes(1);
      expect(triggered[0].dueAt.getTime()).toBe(firstDue.getTime());

      const updated = scheduleStore.get(schedule.id);
      expect(updated?.nextDueAt.getTime()).toBe(BASE_TIME.getTime());
    });
  });

  describe('paused schedules', () => {
    it('produces no triggers for paused schedules', async () => {
      addSchedule({
        status: 'paused',
        nextDueAt: new Date(BASE_TIME.getTime() - ONE_DAY),
      });

      const job = await buildJob();
      await runJob(job, new Date(BASE_TIME.getTime()));

      expect(paymentTriggerService.trigger).not.toHaveBeenCalled();
    });

    it('produces no triggers for cancelled schedules', async () => {
      addSchedule({
        status: 'cancelled',
        nextDueAt: new Date(BASE_TIME.getTime() - ONE_DAY),
      });

      const job = await buildJob();
      await runJob(job, new Date(BASE_TIME.getTime()));

      expect(paymentTriggerService.trigger).not.toHaveBeenCalled();
    });

    it('does not advance nextDueAt for paused schedules', async () => {
      const schedule = addSchedule({
        status: 'paused',
        nextDueAt: new Date(BASE_TIME.getTime() - ONE_DAY),
      });

      const job = await buildJob();
      await runJob(job, new Date(BASE_TIME.getTime()));

      const updated = scheduleStore.get(schedule.id);
      expect(updated?.nextDueAt.getTime()).toBe(
        BASE_TIME.getTime() - ONE_DAY,
      );
    });
  });

  describe('idempotency', () => {
    it('triggers only once when the job runs twice within one interval', async () => {
      const schedule = addSchedule({
        nextDueAt: new Date(BASE_TIME.getTime()),
      });

      const job = await buildJob();

      // First run at the boundary.
      await runJob(job, new Date(BASE_TIME.getTime()));
      expect(paymentTriggerService.trigger).toHaveBeenCalledTimes(1);

      // Second run shortly after, still within the same interval.
      await runJob(job, new Date(BASE_TIME.getTime() + 1000));
      expect(paymentTriggerService.trigger).toHaveBeenCalledTimes(1);

      // nextDueAt should have advanced exactly one interval.
      const updated = scheduleStore.get(schedule.id);
      expect(updated?.nextDueAt.getTime()).toBe(
        BASE_TIME.getTime() + ONE_DAY,
      );
    });

    it('does not double-trigger catch-up cycles when run twice', async () => {
      const firstDue = new Date(BASE_TIME.getTime() - 2 * ONE_DAY);
      const schedule = addSchedule({
        nextDueAt: firstDue,
        intervalMs: ONE_DAY,
      });

      const job = await buildJob();

      await runJob(job, new Date(BASE_TIME.getTime()));
      expect(paymentTriggerService.trigger).toHaveBeenCalledTimes(2);

      await runJob(job, new Date(BASE_TIME.getTime() + 1000));
      expect(paymentTriggerService.trigger).toHaveBeenCalledTimes(2);

      const updated = scheduleStore.get(schedule.id);
      expect(updated?.nextDueAt.getTime()).toBe(
        firstDue.getTime() + 2 * ONE_DAY,
      );
    });

    it('dedupes via existing payment records for the same due date', async () => {
      const dueAt = new Date(BASE_TIME.getTime());
      const schedule = addSchedule({ nextDueAt: dueAt });

      // Simulate a payment already recorded for this due date (e.g. from a
      // previous partial run).
      paymentStore.set('pay_existing', {
        id: 'pay_existing',
        scheduleId: schedule.id,
        dueAt,
        triggeredAt: new Date(BASE_TIME.getTime() - 500),
      });

      const job = await buildJob();
      await runJob(job, new Date(BASE_TIME.getTime()));

      expect(paymentTriggerService.trigger).not.toHaveBeenCalled();
    });
  });

  describe('multiple schedules', () => {
    it('processes each due schedule independently', async () => {
      const dueNow = addSchedule({
        nextDueAt: new Date(BASE_TIME.getTime()),
      });
      const dueLater = addSchedule({
        nextDueAt: new Date(BASE_TIME.getTime() + ONE_DAY),
      });
      const paused = addSchedule({
        status: 'paused',
        nextDueAt: new Date(BASE_TIME.getTime() - ONE_DAY),
      });

      const job = await buildJob();
      await runJob(job, new Date(BASE_TIME.getTime()));

      expect(paymentTriggerService.trigger).toHaveBeenCalledTimes(1);
      expect(paymentTriggerService.trigger).toHaveBeenCalledWith(
        dueNow.id,
        new Date(BASE_TIME.getTime()),
      );

      expect(
        triggered.some((t) => t.scheduleId === dueLater.id),
      ).toBe(false);
      expect(triggered.some((t) => t.scheduleId === paused.id)).toBe(false);
    });
  });
});