import type { BackendEnv } from "../../config/env.js";
import { createLogger } from "../../shared/logging/logger.js";
import {
  NormalizedRecurringPayment,
  PredictedDue,
  RawRecurringPayment,
  RecurringCursor,
  RecurringEvent,
  RecurringFilter,
  RecurringIndexerState,
  RecurringPredictionEvent,
  RecurringStatus,
} from "./types.js";
import {
  isInBackoff,
  recordFailure,
  type BackoffOptions,
  type PaymentBackoffEvent,
} from "./backoff.js";
import type { ConsecutiveMissResetData } from "../events/types.js";
import { EventType } from "../events/types.js";

/**
 * A due payment enriched with the reason it was triggered.
 * - exact       : next_payment_ledger === current_ledger
 * - jitter_early: payment was within the jitter window before its due date
 * - jitter_late : payment is past due but within the jitter look-back window
 */
export interface DuePaymentResult {
  readonly payment: NormalizedRecurringPayment;
  readonly trigger_reason: "exact" | "jitter_early" | "jitter_late";
}

/**
 * Returned by `transformRawRecurringPayment` alongside the normalized payment
 * when a consecutive-miss reset occurred.  Callers that have an event bus
 * should emit this as a `CONSECUTIVE_MISS_RESET` event.
 */
export interface ConsecutiveMissResetEvent {
  readonly type: typeof EventType.CONSECUTIVE_MISS_RESET;
  readonly data: ConsecutiveMissResetData;
}

const logger = createLogger("recurring-indexer");

/** Bounds of a page, applied by storage before results are materialised. */
export interface RecurringPageRequest {
  /** Start index; only a fallback when `afterId` is given and still exists. */
  readonly offset: number;
  readonly limit: number;
  /** Start right after this payment ID (cursor pagination). */
  readonly afterId?: string;
}

export interface RecurringPage {
  readonly items: NormalizedRecurringPayment[];
  /** Number of payments matching the filter, across all pages. */
  readonly total: number;
  /** Resolved start index of `items`. */
  readonly offset: number;
}

function matchesFilter(
  p: NormalizedRecurringPayment,
  filter?: RecurringFilter,
): boolean {
  if (!filter) return true;
  if (filter.contractId && p.metadata.contractId !== filter.contractId) return false;
  if (filter.status && p.status !== filter.status) return false;
  if (filter.proposer && p.proposer !== filter.proposer) return false;
  if (filter.recipient && p.recipient !== filter.recipient) return false;
  if (filter.token && p.token !== filter.token) return false;
  if (filter.minPaymentLedger !== undefined && p.nextPaymentLedger < filter.minPaymentLedger) return false;
  if (filter.maxPaymentLedger !== undefined && p.nextPaymentLedger > filter.maxPaymentLedger) return false;
  if (filter.dueByLedger !== undefined) {
    const effectiveLedger = Math.max(p.nextPaymentLedger, p.retryNextLedger ?? 0);
    if (p.status === RecurringStatus.CANCELLED || effectiveLedger > filter.dueByLedger) return false;
  }
  return true;
}

/**
 * Storage adapter interface for recurring payments.
 * Implement this to connect to your persistence layer.
 */
export interface RecurringStorageAdapter {
  /** Get all recurring payments (optionally filtered) */
  getAll(filter?: RecurringFilter): Promise<NormalizedRecurringPayment[]>;
  /** Get one page of matching payments, in the same order as `getAll` */
  getPage(
    filter: RecurringFilter | undefined,
    page: RecurringPageRequest,
  ): Promise<RecurringPage>;
  /** Get a single recurring payment by ID */
  getById(paymentId: string): Promise<NormalizedRecurringPayment | null>;
  /** Save or update a recurring payment */
  save(payment: NormalizedRecurringPayment): Promise<void>;
  /** Delete a recurring payment */
  delete(paymentId: string): Promise<void>;
  /** Get cursor for pagination */
  getCursor(): Promise<RecurringCursor | null>;
  /** Save cursor for pagination */
  saveCursor(cursor: RecurringCursor): Promise<void>;
}

/**
 * Memory-based storage adapter for development/testing.
 * Replace with a persistent adapter in production.
 */
export class MemoryRecurringStorageAdapter implements RecurringStorageAdapter {
  private payments: Map<string, NormalizedRecurringPayment> = new Map();
  private cursor: RecurringCursor | null = null;

  async getAll(
    filter?: RecurringFilter,
  ): Promise<NormalizedRecurringPayment[]> {
    return Array.from(this.payments.values()).filter((p) => matchesFilter(p, filter));
  }

  async getPage(
    filter: RecurringFilter | undefined,
    { offset, limit, afterId }: RecurringPageRequest,
  ): Promise<RecurringPage> {
    // Single pass that only retains the candidate windows: one starting at
    // `offset`, and one starting right after `afterId` if it is encountered.
    const byOffset: NormalizedRecurringPayment[] = [];
    const afterCursor: NormalizedRecurringPayment[] = [];
    let cursorStart = -1;
    let total = 0;

    for (const payment of this.payments.values()) {
      if (!matchesFilter(payment, filter)) continue;
      if (cursorStart !== -1) {
        if (afterCursor.length < limit) afterCursor.push(payment);
      } else if (afterId !== undefined && payment.paymentId === afterId) {
        cursorStart = total + 1;
      }
      if (total >= offset && byOffset.length < limit) byOffset.push(payment);
      total++;
    }

    return cursorStart !== -1
      ? { items: afterCursor, total, offset: cursorStart }
      : { items: byOffset, total, offset };
  }

  async getById(paymentId: string): Promise<NormalizedRecurringPayment | null> {
    return this.payments.get(paymentId) ?? null;
  }

  async save(payment: NormalizedRecurringPayment): Promise<void> {
    this.payments.set(payment.paymentId, payment);
  }

  async delete(paymentId: string): Promise<void> {
    this.payments.delete(paymentId);
  }

  async getCursor(): Promise<RecurringCursor | null> {
    return this.cursor;
  }

  async saveCursor(cursor: RecurringCursor): Promise<void> {
    this.cursor = cursor;
  }
}

/**
 * Transform raw contract data to normalized recurring payment.
 *
 * Returns the normalized payment plus an optional `ConsecutiveMissResetEvent`
 * that callers should emit when the consecutive-miss counter transitions from
 * a non-zero streak back to 0 (i.e. the payment is recovering after failures).
 */
export function transformRawRecurringPayment(
  raw: RawRecurringPayment,
  contractId: string,
  ledger: number,
  existingPayment?: NormalizedRecurringPayment,
): { payment: NormalizedRecurringPayment; resetEvent: ConsecutiveMissResetEvent | null } {
  const now = new Date().toISOString();
  const events: RecurringEvent[] = existingPayment?.events ?? [];

  const nextPaymentLedger = Number(raw.next_payment_ledger);
  const retryNextLedger = Number(raw.retry_next_ledger || "0");
  const effectiveNextLedger = Math.max(nextPaymentLedger, retryNextLedger);

  // Determine status
  let status: RecurringStatus;
  if (!raw.is_active) {
    status = RecurringStatus.CANCELLED;
    if (!events.includes(RecurringEvent.CANCELLED)) {
      events.push(RecurringEvent.CANCELLED);
    }
  } else if (effectiveNextLedger <= ledger) {
    status = RecurringStatus.DUE;
    if (!events.includes(RecurringEvent.BECAME_DUE)) {
      events.push(RecurringEvent.BECAME_DUE);
    }
  } else {
    status = RecurringStatus.ACTIVE;
  }

  // Add CREATED event if this is new
  if (!existingPayment) {
    events.unshift(RecurringEvent.CREATED);
  }

  // Check if executed (payment count increased)
  if (
    existingPayment &&
    Number(raw.payment_count) > existingPayment.paymentCount
  ) {
    if (!events.includes(RecurringEvent.EXECUTED)) {
      events.push(RecurringEvent.EXECUTED);
    }
    // If jitter is configured and this payment is past its first cycle, the
    // contract will have emitted a recurring_pay_jittered event on-chain.
    // Mirror that in the local event log for audit-trail completeness.
    if (Number(raw.jitter_window ?? "0") > 0 && Number(raw.payment_count) > 1) {
      if (!events.includes(RecurringEvent.JITTERED)) {
        events.push(RecurringEvent.JITTERED);
      }
    }
  }

  // Calculate computed fields
  const currentLedger = ledger;
  const interval = Number(raw.interval);

  let computedStatus: "active" | "paused" | "stopped" | "overdue" = "active";
  let ledgersUntilDue = effectiveNextLedger - currentLedger;
  let missedPayments = 0;

  if (!raw.is_active) {
    computedStatus = "stopped";
    ledgersUntilDue = 0;
    missedPayments = 0;
  } else if (effectiveNextLedger < currentLedger) {
    computedStatus = "overdue";
    // Calculate missed payments: floor((currentLedger - effectiveNextLedger) / interval)
    missedPayments = Math.floor((currentLedger - effectiveNextLedger) / interval);
  } else if (effectiveNextLedger === currentLedger) {
    computedStatus = "active";
  } else {
    computedStatus = "active";
  }

  const retryStrategyRaw = raw.retry_strategy?.toString() ?? "1";
  const retryStrategy =
    retryStrategyRaw === "0" || retryStrategyRaw.toUpperCase() === "LINEAR"
      ? "LINEAR"
      : "EXPONENTIAL";
  // Detect a new successful execution (payment_count increased).
  // Used both to push the EXECUTED event and to reset retry state.
  const wasExecuted =
    existingPayment !== undefined &&
    Number(raw.payment_count) > existingPayment.paymentCount;

  // ── Retry / backoff state ────────────────────────────────────────────────
  //
  // `retryCount`           — consecutive failures since last success.
  //                          Reset to 0 on every successful execution.
  //                          This gates backoff and scheduling behaviour.
  //
  // `totalMissedExecutions` — lifetime audit total; never decremented or
  //                          reset.  Does NOT affect backoff or scheduling.

  const priorRetryCount = existingPayment?.retryCount ?? 0;
  const priorTotalMissed = existingPayment?.totalMissedExecutions ?? 0;

  // On successful execution: reset consecutive counter, carry forward total.
  const retryCount = wasExecuted ? 0 : priorRetryCount;
  const lastAttemptAt = wasExecuted ? 0 : (existingPayment?.lastAttemptAt ?? 0);
  const nextRetryAt = wasExecuted ? 0 : (existingPayment?.nextRetryAt ?? 0);
  const totalMissedExecutions = priorTotalMissed; // never reset

  // Emit a reset event only when recovering from a non-zero streak.
  let resetEvent: ConsecutiveMissResetEvent | null = null;
  if (wasExecuted && priorRetryCount > 0) {
    resetEvent = {
      type: EventType.CONSECUTIVE_MISS_RESET,
      data: {
        paymentId: raw.id,
        contractId,
        clearedConsecutiveMisses: priorRetryCount,
        totalMissedExecutions,
      },
    };
  }

  const payment: NormalizedRecurringPayment = {
    paymentId: raw.id,
    proposer: raw.proposer,
    recipient: raw.recipient,
    token: raw.token,
    amount: raw.amount,
    memo: raw.memo,
    intervalLedgers: Number(raw.interval),
    nextPaymentLedger: nextPaymentLedger,
    retryStrategy,
    retryCount,
    retryNextLedger: retryNextLedger,
    paymentCount: Number(raw.payment_count),
    status,
    events,
    metadata: {
      id: raw.id,
      contractId,
      createdAt: existingPayment?.metadata.createdAt ?? now,
      lastUpdatedAt: now,
      ledger,
    },
    computedStatus,
    ledgersUntilDue,
    missedPayments,
    lastAttemptAt,
    nextRetryAt,
    totalMissedExecutions,
    // Jitter fields — default to 0 for payments created before jitter support
    // or when not returned by the RPC (optional in RawRecurringPayment).
    jitterWindow: Number(raw.jitter_window ?? "0"),
    jitterOffset: Number(raw.jitter_offset ?? "0"),
  };

  return { payment, resetEvent };
}

/**
 * RecurringPaymentIndexerService
 *
 * A background service that indexes recurring payment states from the contract.
 * Supports automation triggers, reminders, and reporting.
 */
export class RecurringIndexerService {
  private isRunning: boolean = false;
  private syncInProgress: boolean = false;
  private timer: NodeJS.Timeout | null = null;
  private lastLedgerProcessed: number = 0;
  private consecutiveErrors: number = 0;
  private totalPaymentsIndexed: number = 0;
  /** Tracks payment IDs already alerted to avoid duplicate warn logs/callbacks. */
  private readonly alertedIds = new Set<string>();

  constructor(
    private readonly env: BackendEnv,
    private readonly storage: RecurringStorageAdapter,
    private readonly onPaymentDue?: (
      payment: NormalizedRecurringPayment,
    ) => void,
  ) {}

  /**
   * Seeds alertedIds with payments already in DUE status so they don't
   * re-trigger alerts when the service starts.
   */
  private async seedAlertedIds(): Promise<void> {
    const existing = await this.storage.getAll({ status: RecurringStatus.DUE });
    for (const p of existing) {
      this.alertedIds.add(p.paymentId);
    }
  }

  /**
   * Starts the indexing loop if enabled in config.
   */
  public async start(): Promise<void> {
    if (this.isRunning) return;
    if (!this.env.eventPollingEnabled) {
      logger.info("disabled in config");
      return;
    }

    // Load last cursor from storage
    const lastCursor = await this.storage.getCursor();
    if (lastCursor) {
      this.lastLedgerProcessed = lastCursor.lastLedger;
      this.totalPaymentsIndexed = (await this.storage.getAll()).length;
      logger.info("resuming from cursor", { ledger: this.lastLedgerProcessed });
    } else {
      this.lastLedgerProcessed = 0;
      logger.info("no cursor found, starting fresh");
    }

    this.isRunning = true;
    logger.info("starting indexer loop", {
      rpc: this.env.sorobanRpcUrl,
      contract: this.env.contractId,
      intervalMs: this.env.eventPollingIntervalMs,
    });

    // Seed alerted IDs so pre-existing DUE payments don't re-trigger alerts.
    await this.seedAlertedIds();

    this.scheduleNextSync();
  }

  /**
   * Gracefully stops the indexing loop.
   */
  public stop(): void {
    if (!this.isRunning) return;

    this.isRunning = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    logger.info("stopped indexer loop");
  }

  private scheduleNextSync(): void {
    if (!this.isRunning) return;

    let delayMs = this.env.eventPollingIntervalMs;
    if (this.consecutiveErrors > 0) {
      const MAX_BACKOFF_MS = 5 * 60 * 1000;
      const backoff = delayMs * Math.pow(2, this.consecutiveErrors);
      delayMs = Math.min(backoff, MAX_BACKOFF_MS);
      logger.info("backing off", { delayMs });
    }

    this.timer = setTimeout(async () => {
      if (!this.isRunning) return;

      try {
        await this.sync();
        this.consecutiveErrors = 0;
      } catch (error) {
        this.consecutiveErrors++;
        logger.error("sync error", {
          attempt: this.consecutiveErrors,
          error: String(error),
        });
      } finally {
        this.scheduleNextSync();
      }
    }, delayMs);
  }

  /**
   * Performs a sync cycle: fetches recurring payments and updates index.
   */
  public async sync(): Promise<void> {
    this.syncInProgress = true;
    try {
      // TODO: Implement RPC call to fetch recurring payments
      // const payments = await this.rpcService.getRecurringPayments({
      //   offset: 0,
      //   limit: 100,
      // });

      // Placeholder for development
      const mockPayments: RawRecurringPayment[] = [];

      if (mockPayments.length > 0) {
        await this.indexPayments(mockPayments);
      }

      this.lastLedgerProcessed += 1;

      // Persist cursor
      await this.storage.saveCursor({
        lastId: "",
        lastLedger: this.lastLedgerProcessed,
        updatedAt: new Date().toISOString(),
      });
    } finally {
      this.syncInProgress = false;
    }
  }

  /** Returns true if a sync cycle is currently in progress. */
  public isSyncing(): boolean {
    return this.syncInProgress;
  }

  /**
   * Indexes a batch of recurring payments.
   */
  private async indexPayments(payments: RawRecurringPayment[]): Promise<void> {
    logger.info("indexing payments", { count: payments.length });

    for (const raw of payments) {
      const existing = await this.storage.getById(raw.id);
      const { payment: normalized, resetEvent } = transformRawRecurringPayment(
        raw,
        this.env.contractId,
        this.lastLedgerProcessed,
        existing ?? undefined,
      );
      await this.storage.save(normalized);
      this.totalPaymentsIndexed++;

      // Log the consecutive-miss reset when a payment recovers from a streak.
      if (resetEvent) {
        logger.info("recurring payment consecutive-miss counter reset", {
          paymentId: resetEvent.data.paymentId,
          clearedConsecutiveMisses: resetEvent.data.clearedConsecutiveMisses,
          totalMissedExecutions: resetEvent.data.totalMissedExecutions,
        });
      }

      // Emit alert on first transition to DUE — not on every sync.
      if (
        normalized.status === RecurringStatus.DUE &&
        !this.alertedIds.has(normalized.paymentId)
      ) {
        this.alertedIds.add(normalized.paymentId);
        logger.warn("recurring payment is due", {
          paymentId: normalized.paymentId,
          recipient: normalized.recipient,
          amount: normalized.amount,
          token: normalized.token,
        });
        this.onPaymentDue?.(normalized);
      }
    }
  }

  /**
   * Manually sync a single payment by ID.
   * Falls back to storage when the RPC client is available; until then throws.
   */
  public async syncPayment(
    paymentId: string,
  ): Promise<NormalizedRecurringPayment | null> {
    // TODO: replace with RPC fetch once SorobanRpcClient is wired up:
    // const raw = await this.rpcService.getRecurringPayment(paymentId);
    // if (!raw) return null;
    // const normalized = transformRawRecurringPayment(raw, this.env.contractId, this.lastLedgerProcessed);
    // await this.storage.save(normalized);
    // return normalized;

    // RPC client not yet available — fall back to storage index.
    const stored = await this.storage.getById(paymentId);
    if (stored !== null) return stored;

    throw new Error("syncPayment: RPC client not yet available");
  }

  /**
   * Get paginated indexed payments with optional filtering.
   * Enriches payments with computed status fields using current ledger.
   */
  public async getPayments(
    filter?: RecurringFilter,
    pagination?: RecurringPageRequest,
    currentLedger?: number,
  ): Promise<{
    items: NormalizedRecurringPayment[];
    total: number;
    offset: number;
    limit: number;
  }> {
    const limit = pagination?.limit ?? 50;
    const page = await this.storage.getPage(filter, {
      offset: pagination?.offset ?? 0,
      limit,
      afterId: pagination?.afterId,
    });
    let items = page.items;

    // Enrich payments with computed status if current ledger is provided
    if (currentLedger !== undefined) {
      items = items.map((payment) => {
        // Calculate computed fields based on current ledger
        const interval = payment.intervalLedgers;

        const effectiveLedger = Math.max(payment.nextPaymentLedger, payment.retryNextLedger);
        let computedStatus: "active" | "paused" | "stopped" | "overdue" =
          "active";
        let ledgersUntilDue = effectiveLedger - currentLedger;
        let missedPayments = 0;

        if (!payment.status || payment.status === RecurringStatus.CANCELLED) {
          computedStatus = "stopped";
        } else if (effectiveLedger < currentLedger) {
          computedStatus = "overdue";
          // Calculate missed payments: floor((currentLedger - effectiveLedger) / interval)
          missedPayments = Math.floor(
            (currentLedger - effectiveLedger) / interval,
          );
        } else if (effectiveLedger === currentLedger) {
          computedStatus = "active";
        } else {
          computedStatus = "active";
        }

        return {
          ...payment,
          computedStatus,
          ledgersUntilDue,
          missedPayments,
        };
      });
    }

    return { items, total: page.total, offset: page.offset, limit };
  }

  /**
   * Get a single payment by ID.
   */
  public async getPayment(
    paymentId: string,
  ): Promise<NormalizedRecurringPayment | null> {
    return this.storage.getById(paymentId);
  }

  /**
   * Get all payments that are currently due.
   */
  public async getDuePayments(): Promise<NormalizedRecurringPayment[]> {
    return this.storage.getAll({ status: RecurringStatus.DUE });
  }

  /**
   * Get payments that are ready for execution at a specific ledger.
   * (Exact match — legacy method retained for backward compatibility.)
   */
  public async getDuePaymentsAtLedger(
    currentLedger: number,
  ): Promise<NormalizedRecurringPayment[]> {
    return this.storage.getAll({ dueByLedger: currentLedger });
  }

  /**
   * Get one page of the payments ready for execution at a specific ledger.
   */
  public async getDuePaymentsPage(
    currentLedger: number,
    page: RecurringPageRequest,
  ): Promise<RecurringPage> {
    return this.storage.getPage({ dueByLedger: currentLedger }, page);
  }

  /**
   * Get payments due within a ledger window to account for on-chain jitter.
   *
   * Window: [currentLedger - jitterWindowMax, currentLedger + 1]
   *
   * Returns DuePaymentResult entries with a trigger_reason indicating
   * whether the payment was triggered exactly on time, early (jitter_early),
   * or late (jitter_late).
   *
   * @param currentLedger  - Current on-chain ledger
   * @param jitterWindowMax - Width of the jitter look-back/ahead window
   */
  public async getDuePaymentsInWindow(
    currentLedger: number,
    jitterWindowMax: number,
  ): Promise<DuePaymentResult[]> {
    const windowStart = currentLedger - jitterWindowMax;
    const windowEnd = currentLedger + 1; // inclusive upper bound
    const nowSeconds = Math.floor(Date.now() / 1000);

    const all = await this.storage.getAll();
    const inWindow = all.filter((payment) => {
      if (payment.status === RecurringStatus.CANCELLED) {
        return false;
      }
      const effectiveLedger = Math.max(
        payment.nextPaymentLedger,
        payment.retryNextLedger ?? 0,
      );
      if (effectiveLedger < windowStart || effectiveLedger > windowEnd) {
        return false;
      }
      // Skip payments that are still within their backoff window.
      // This is the guard that eliminates the tight-polling loop when
      // a vault balance issue causes repeated failures.
      return !isInBackoff(
        {
          retryCount: payment.retryCount,
          lastAttemptAt: payment.lastAttemptAt,
          nextRetryAt: payment.nextRetryAt,
          totalMissedExecutions: payment.totalMissedExecutions,
        },
        nowSeconds,
      );
    });

    return inWindow.map((payment) => {
      const effectiveLedger = Math.max(payment.nextPaymentLedger, payment.retryNextLedger);
      let trigger_reason: DuePaymentResult["trigger_reason"];
      if (effectiveLedger === currentLedger) {
        trigger_reason = "exact";
      } else if (effectiveLedger > currentLedger) {
        trigger_reason = "jitter_early";
      } else {
        trigger_reason = "jitter_late";
      }
      return { payment, trigger_reason };
    });
  }

  /**
   * Get all active payments.
   */
  public async getActivePayments(): Promise<NormalizedRecurringPayment[]> {
    return this.storage.getAll({ status: RecurringStatus.ACTIVE });
  }

  /**
   * Get all cancelled payments.
   */
  public async getCancelledPayments(): Promise<NormalizedRecurringPayment[]> {
    return this.storage.getAll({ status: RecurringStatus.CANCELLED });
  }

  /**
   * Check for conflicting recurring payments based on similarity criteria:
   * - Same recipient AND same amount (within 5% tolerance) AND overlapping interval
   *
   * Returns conflicts sorted by similarity score descending (100 = exact match).
   * Runs in-memory in < 50ms against active payments.
   */
  public async checkConflicts(params: {
    recipient: string;
    amount: string;
    intervalLedgers: number;
  }): Promise<Array<{ id: string; similarity_score: number; description: string }>> {
    const actives = await this.storage.getAll({ status: RecurringStatus.ACTIVE });
    const conflicts: Array<{ id: string; similarity_score: number; description: string }> = [];

    const proposedAmount = Number(params.amount);

    for (const payment of actives) {
      if (payment.recipient !== params.recipient) continue;

      const existingAmount = Number(payment.amount);
      const amountDiff = Math.abs(existingAmount - proposedAmount) / (proposedAmount || 1);
      if (amountDiff > 0.05) continue;

      // Check overlapping interval: intervals overlap if they share any execution window
      // Simplified: intervals overlap when they are equal or one divides the other
      const intervalOverlap =
        payment.intervalLedgers === params.intervalLedgers ||
        params.intervalLedgers % payment.intervalLedgers === 0 ||
        payment.intervalLedgers % params.intervalLedgers === 0;
      if (!intervalOverlap) continue;

      // Compute similarity score 0-100
      const amountScore = Math.round((1 - amountDiff) * 50);
      const intervalScore = payment.intervalLedgers === params.intervalLedgers ? 50 : 25;
      const similarity_score = amountScore + intervalScore;

      conflicts.push({
        id: payment.paymentId,
        similarity_score,
        description: `Existing payment to ${payment.recipient} for ${payment.amount} every ${payment.intervalLedgers} ledgers`,
      });
    }

    return conflicts.sort((a, b) => b.similarity_score - a.similarity_score);
  }

  /**
   * Record a failed execution attempt for a payment and persist the updated
   * backoff state.  Returns the `PaymentBackoffEvent` that callers should
   * emit/log so observers can track retry progression.
   *
   * Call this from the keeper job whenever a payment execution fails.  The
   * scheduler will automatically skip the payment until `nextRetryAt` has
   * elapsed (via the `isInBackoff` guard in `getDuePaymentsInWindow`).
   *
   * @param paymentId  - ID of the recurring payment that failed.
   * @param options    - Backoff strategy and base-delay overrides.
   * @returns The backoff event data, or null if the payment is not found.
   */
  public async recordPaymentFailure(
    paymentId: string,
    options: BackoffOptions = {},
  ): Promise<PaymentBackoffEvent | null> {
    const payment = await this.storage.getById(paymentId);
    if (!payment) return null;

    const nowSeconds = Math.floor(Date.now() / 1000);
    const { state, event } = recordFailure(
      paymentId,
      {
        retryCount: payment.retryCount,
        lastAttemptAt: payment.lastAttemptAt,
        nextRetryAt: payment.nextRetryAt,
        totalMissedExecutions: payment.totalMissedExecutions,
      },
      nowSeconds,
      options,
    );

    await this.storage.save({
      ...payment,
      retryCount: state.retryCount,
      lastAttemptAt: state.lastAttemptAt,
      nextRetryAt: state.nextRetryAt,
      totalMissedExecutions: state.totalMissedExecutions,
    });

    return event;
  }

  /**
   * Project the next N due dates for every active/due recurring payment that
   * falls within `windowLedgers` ledgers of `currentLedger`.
   *
   * Algorithm
   * ---------
   * For each non-cancelled payment whose first upcoming cycle lands at or
   * before `currentLedger + windowLedgers`:
   *   1. Walk forward through successive cycles (nextPaymentLedger + n *
   *      intervalLedgers) until we exceed the window.
   *   2. Assign a confidence score:
   *      - `"high"`   – clean history (retryCount = 0, not overdue).
   *      - `"medium"` – has had at least one failure (retryCount > 0) but is
   *                     not currently overdue.
   *      - `"low"`    – currently overdue or in active backoff.
   *   3. Sort results by ascending ledger.
   *
   * At query time the method emits a `RECURRING_PREDICTION_QUERIED` log entry
   * so the prediction is always visible in the audit trail.
   *
   * @param windowLedgers  – How many ledgers ahead to project (must be > 0).
   * @param currentLedger  – The ledger to project from.  Defaults to the
   *                         indexer's `lastLedgerProcessed`.
   * @returns Sorted array of PredictedDue entries (empty when no payments
   *          are due within the window).
   */
  public async predictRecurringDues(
    windowLedgers: number,
    currentLedger?: number,
  ): Promise<PredictedDue[]> {
    if (windowLedgers <= 0) {
      throw new Error("windowLedgers must be a positive integer");
    }

    const effectiveLedger = currentLedger ?? this.lastLedgerProcessed;
    const windowEnd = effectiveLedger + windowLedgers;

    // Fetch all non-cancelled payments.
    const all = await this.storage.getAll();
    const active = all.filter(
      (p) => p.status !== RecurringStatus.CANCELLED,
    );

    const nowSeconds = Math.floor(Date.now() / 1000);
    const predictions: PredictedDue[] = [];

    for (const payment of active) {
      const interval = payment.intervalLedgers;
      if (interval <= 0) continue; // defensive: skip degenerate payments

      // Determine the first upcoming execution ledger.
      // For overdue payments the first occurrence is already past — we still
      // include it (occurrenceIndex 1) to surface it as a planning signal.
      const firstDue = Math.max(
        payment.nextPaymentLedger,
        payment.retryNextLedger ?? 0,
      );

      if (firstDue > windowEnd) continue; // entirely outside window

      // Confidence scoring.
      const isOverdue = firstDue < effectiveLedger;
      const inBackoff = isInBackoff(
        {
          retryCount: payment.retryCount,
          lastAttemptAt: payment.lastAttemptAt,
          nextRetryAt: payment.nextRetryAt,
          totalMissedExecutions: payment.totalMissedExecutions,
        },
        nowSeconds,
      );
      let confidence: PredictedDue["confidence"];
      if (isOverdue || inBackoff) {
        confidence = "low";
      } else if (payment.retryCount > 0 || payment.missedPayments > 0) {
        confidence = "medium";
      } else {
        confidence = "high";
      }

      // Emit every cycle within the window.
      let occurrenceIndex = 1;
      let ledger = firstDue;
      while (ledger <= windowEnd) {
        predictions.push({
          paymentId: payment.paymentId,
          proposer: payment.proposer,
          recipient: payment.recipient,
          token: payment.token,
          amount: payment.amount,
          ledger,
          ledgersFromNow: ledger - effectiveLedger,
          occurrenceIndex,
          confidence,
        });
        occurrenceIndex++;
        ledger += interval;
      }
    }

    // Sort by ascending ledger, then by paymentId for stability.
    predictions.sort((a, b) => a.ledger - b.ledger || a.paymentId.localeCompare(b.paymentId));

    // Emit prediction event to the audit trail.
    const predictionEvent: RecurringPredictionEvent = {
      type: "RECURRING_PREDICTION_QUERIED",
      windowLedgers,
      currentLedger: effectiveLedger,
      resultCount: predictions.length,
      queriedAt: new Date().toISOString(),
    };

    logger.info("recurring prediction queried", {
      windowLedgers: predictionEvent.windowLedgers,
      currentLedger: predictionEvent.currentLedger,
      resultCount: predictionEvent.resultCount,
    });

    return predictions;
  }

  /**
   * Returns current indexer state for health monitoring.
   */
  public getStatus(): RecurringIndexerState {
    return {
      lastLedgerProcessed: this.lastLedgerProcessed,
      isIndexing: this.isRunning,
      totalPaymentsIndexed: this.totalPaymentsIndexed,
      errors: this.consecutiveErrors,
    };
  }
}
