import type { NotificationPriority } from '../types/notification';

/**
 * Notification preferences and helpers for issue #25.
 * Centralizes preference persistence, filtering, browser API, and digest queue.
 */

// ---- Event types ----
export const NOTIFICATION_EVENTS = [
  'new_proposal',
  'proposal_approved',
  'proposal_executed',
  'proposal_rejected',
  'signer_updated',
  'config_updated',
  'spending_limit_warning',
  'audit_error',
  'audit_tamper',
  'audit_fetch_error',
  'audit_verify_error',
  'no_data',
  'preview_ready',
  'preview_error',
  'report_downloaded',
  'report_error',
  'export_success',
  'export_error',
  'approval_failed',
  'approval_success',
  'schedule_created',
  'schedule_deleted',
  'schedule_error',
  'pdf_exported',
  'pdf_error',
  'csv_exported',
] as const;

export type NotificationEventKey = (typeof NOTIFICATION_EVENTS)[number];

// ---- Methods ----
export const NOTIFICATION_METHODS = ['toast', 'browser', 'email'] as const;

export type NotificationMethod = (typeof NOTIFICATION_METHODS)[number];

// ---- Frequency ----
export const NOTIFICATION_FREQUENCIES = ['real-time', 'daily', 'weekly', 'off'] as const;

export type NotificationFrequency = (typeof NOTIFICATION_FREQUENCIES)[number];

// ---- DND ----
export interface DoNotDisturbConfig {
  enabled: boolean;
  /** HH:mm 24-hour (e.g. "22:00") */
  start: string;
  /** HH:mm 24-hour (e.g. "08:00") */
  end: string;
}

// ---- Preferences ----
export interface NotificationPreferences {
  /** Per-event toggles; if missing, treated as enabled for backward compat */
  events: Partial<Record<NotificationEventKey, boolean>>;
  /** Per-method toggles */
  methods: Partial<Record<NotificationMethod, boolean>>;
  frequency: NotificationFrequency;
  dnd: DoNotDisturbConfig;
  priorities: Record<NotificationEventKey, NotificationPriority>;
  /** Address for the email method; omitted when not set */
  emailAddress?: string;
  /** HTTPS endpoint that receives notification webhooks; omitted when not set */
  webhookUrl?: string;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Basic email check for the notification email field. */
export function isValidNotificationEmail(value: string): boolean {
  return EMAIL_RE.test(value.trim());
}

/** Webhook URLs must be absolute https:// URLs with a host. */
export function isValidWebhookUrl(value: string): boolean {
  try {
    const url = new URL(value.trim());
    return url.protocol === 'https:' && url.hostname.length > 0;
  } catch {
    return false;
  }
}

// ---- Defaults ----
const DEFAULT_DND: DoNotDisturbConfig = {
  enabled: false,
  start: '22:00',
  end: '08:00',
};

export const DEFAULT_EVENT_PRIORITIES: Record<NotificationEventKey, NotificationPriority> = {
  new_proposal: 'high',
  proposal_approved: 'high',
  proposal_executed: 'normal',
  proposal_rejected: 'high',
  signer_updated: 'high',
  config_updated: 'normal',
  spending_limit_warning: 'high',
  audit_error: 'critical',
  audit_tamper: 'critical',
  audit_fetch_error: 'critical',
  audit_verify_error: 'critical',
  no_data: 'normal',
  preview_ready: 'normal',
  preview_error: 'normal',
  report_downloaded: 'normal',
  report_error: 'normal',
  export_success: 'normal',
  export_error: 'normal',
  approval_failed: 'high',
  approval_success: 'normal',
  schedule_created: 'normal',
  schedule_deleted: 'normal',
  schedule_error: 'high',
  pdf_exported: 'normal',
  pdf_error: 'normal',
  csv_exported: 'normal',
};

export const DEFAULT_PREFERENCES: NotificationPreferences = {
  events: {},
  methods: {
    toast: true,
    browser: false,
    email: false,
  },
  frequency: 'real-time',
  dnd: { ...DEFAULT_DND },
  priorities: { ...DEFAULT_EVENT_PRIORITIES },
};

// ---- Storage ----
const STORAGE_KEY = 'vaultdao_notification_preferences';

/** Parses HH:mm string to minutes since midnight. Returns NaN if invalid. */
function parseHHmm(s: string): number {
  if (typeof s !== 'string') return NaN;
  const m = s.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return NaN;
  const h = parseInt(m[1], 10);
  const min = parseInt(m[2], 10);
  if (h < 0 || h > 23 || min < 0 || min > 59) return NaN;
  return h * 60 + min;
}

/** Returns true if `now` falls within DND window (start..end, may wrap across midnight). */
export function isInDoNotDisturbWindow(dnd: DoNotDisturbConfig, now?: Date): boolean {
  if (!dnd.enabled) return false;
  const t = now ?? new Date();
  const curr = t.getHours() * 60 + t.getMinutes();
  const start = parseHHmm(dnd.start);
  const end = parseHHmm(dnd.end);
  if (Number.isNaN(start) || Number.isNaN(end)) return false;
  if (start <= end) return curr >= start && curr < end;
  return curr >= start || curr < end;
}

function isEventKey(x: string): x is NotificationEventKey {
  return NOTIFICATION_EVENTS.includes(x as NotificationEventKey);
}

function isMethod(x: string): x is NotificationMethod {
  return NOTIFICATION_METHODS.includes(x as NotificationMethod);
}

function isFrequency(x: string): x is NotificationFrequency {
  return NOTIFICATION_FREQUENCIES.includes(x as NotificationFrequency);
}

function validatePreferences(raw: unknown): NotificationPreferences {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_PREFERENCES };
  const obj = raw as Record<string, unknown>;
  const events: Partial<Record<NotificationEventKey, boolean>> = {};
  if (obj.events && typeof obj.events === 'object') {
    for (const [k, v] of Object.entries(obj.events as Record<string, unknown>)) {
      if (isEventKey(k) && typeof v === 'boolean') events[k] = v;
    }
  }
  const methods: Partial<Record<NotificationMethod, boolean>> = { ...DEFAULT_PREFERENCES.methods };
  if (obj.methods && typeof obj.methods === 'object') {
    for (const [k, v] of Object.entries(obj.methods as Record<string, unknown>)) {
      if (isMethod(k) && typeof v === 'boolean') methods[k] = v;
    }
  }
  const frequency: NotificationFrequency = isFrequency(String(obj.frequency))
    ? (obj.frequency as NotificationFrequency)
    : DEFAULT_PREFERENCES.frequency;
  let dnd: DoNotDisturbConfig = { ...DEFAULT_DND };
  if (obj.dnd && typeof obj.dnd === 'object') {
    const d = obj.dnd as Record<string, unknown>;
    dnd = {
      enabled: typeof d.enabled === 'boolean' ? d.enabled : DEFAULT_DND.enabled,
      start: typeof d.start === 'string' ? d.start : DEFAULT_DND.start,
      end: typeof d.end === 'string' ? d.end : DEFAULT_DND.end,
    };
  }
  const priorities: Record<NotificationEventKey, NotificationPriority> = { ...DEFAULT_EVENT_PRIORITIES };
  if (obj.priorities && typeof obj.priorities === 'object') {
    for (const [k, v] of Object.entries(obj.priorities as Record<string, unknown>)) {
      if (isEventKey(k) && (v === 'critical' || v === 'high' || v === 'normal' || v === 'low')) {
        priorities[k] = v;
      }
    }
  }
  const contact: Pick<NotificationPreferences, 'emailAddress' | 'webhookUrl'> = {};
  if (typeof obj.emailAddress === 'string' && isValidNotificationEmail(obj.emailAddress)) {
    contact.emailAddress = obj.emailAddress.trim();
  }
  if (typeof obj.webhookUrl === 'string' && isValidWebhookUrl(obj.webhookUrl)) {
    contact.webhookUrl = obj.webhookUrl.trim();
  }
  return { events, methods, frequency, dnd, priorities, ...contact };
}

/** Load preferences from localStorage with validation and fallback to defaults. */
export function loadNotificationPreferences(): NotificationPreferences {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PREFERENCES };
    const parsed = JSON.parse(raw) as unknown;
    return validatePreferences(parsed);
  } catch {
    return { ...DEFAULT_PREFERENCES };
  }
}

/**
 * Save preferences to localStorage. Never throws; returns false when the write
 * failed (e.g. storage full or disabled) so callers can surface the error.
 */
export function saveNotificationPreferences(prefs: NotificationPreferences): boolean {
  try {
    const validated = validatePreferences(prefs);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(validated));
    return true;
  } catch {
    // localStorage may be full or disabled
    return false;
  }
}

/** Returns true if a notification should be sent now for the given event/method. Loads prefs from storage. */
export function shouldNotify(
  eventType: NotificationEventKey,
  method: NotificationMethod,
  now?: Date
): boolean {
  const prefs = loadNotificationPreferences();
  if (prefs.frequency === 'off') return false;
  if (prefs.frequency === 'daily' || prefs.frequency === 'weekly') return false;
  if (isInDoNotDisturbWindow(prefs.dnd, now)) return false;
  const eventEnabled = prefs.events[eventType] !== false;
  if (!eventEnabled) return false;
  const methodEnabled = prefs.methods[method] === true;
  if (!methodEnabled) return false;
  return true;
}

// ---- Browser Notification API ----

/** Whether the Notification API is available. */
export function browserNotificationsSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

/** Current permission: "default" | "granted" | "denied". */
export function getBrowserNotificationPermission(): NotificationPermission | 'unsupported' {
  if (!browserNotificationsSupported()) return 'unsupported';
  return Notification.permission;
}

/** Request browser notification permission. Returns the resulting permission. */
export async function requestBrowserNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (!browserNotificationsSupported()) return 'unsupported';
  const perm = await Notification.requestPermission();
  return perm;
}

/** Send a browser notification. No-op if unsupported or permission denied. */
export function sendBrowserNotification(title: string, options?: NotificationOptions): void {
  if (!browserNotificationsSupported() || Notification.permission !== 'granted') return;
  try {
    const n = new Notification(title, options);
    n.onclick = () => {
      n.close();
      if (typeof window !== 'undefined' && window.focus) window.focus();
    };
    // Auto-close after ~4s to avoid clutter
    setTimeout(() => n.close(), 4000);
  } catch {
    // ignore
  }
}

// ---- Digest helpers (best-effort, in-memory) ----

export interface DigestEvent {
  eventType: NotificationEventKey;
  message: string;
  timestamp: string; // ISO
}

const digestQueue: DigestEvent[] = [];

const DIGEST_SENT_KEY = 'vaultdao_notification_digest_sent';

/** Enqueue an event for digest delivery. */
export function enqueueDigestEvent(event: DigestEvent): void {
  digestQueue.push(event);
}

/** Get summary of queued events for digest. Clears queue. */
export function getDigestSummary(): DigestEvent[] {
  const copy = [...digestQueue];
  digestQueue.length = 0;
  return copy;
}

/** Clear digest queue without consuming. */
export function clearDigestQueue(): void {
  digestQueue.length = 0;
}

/** Whether it's time to send a digest based on frequency and last sent. */
export function shouldSendDigestNow(
  frequency: NotificationFrequency,
  lastSentAt: string | null
): boolean {
  if (frequency !== 'daily' && frequency !== 'weekly') return false;
  const now = new Date();
  if (!lastSentAt) return true;
  const last = new Date(lastSentAt);
  if (Number.isNaN(last.getTime())) return true;
  if (frequency === 'daily') {
    const diff = now.getTime() - last.getTime();
    return diff >= 24 * 60 * 60 * 1000;
  }
  if (frequency === 'weekly') {
    const diff = now.getTime() - last.getTime();
    return diff >= 7 * 24 * 60 * 60 * 1000;
  }
  return false;
}

/** Persist that a digest was just sent. */
export function markDigestSentNow(): string {
  const iso = new Date().toISOString();
  try {
    localStorage.setItem(DIGEST_SENT_KEY, iso);
  } catch {
    // ignore
  }
  return iso;
}

/** Load last digest sent timestamp. */
export function getLastDigestSentAt(): string | null {
  try {
    return localStorage.getItem(DIGEST_SENT_KEY);
  } catch {
    return null;
  }
}

// ---- Tests ----
// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  isInDoNotDisturbWindow,
  loadNotificationPreferences,
  saveNotificationPreferences,
  DEFAULT_PREFERENCES,
  DEFAULT_EVENT_PRIORITIES,
  type DoNotDisturbConfig,
  type NotificationPreferences,
} from './notifications';

const STORAGE_KEY = 'vaultdao_notification_preferences';

/** Build a Date at explicit local hours/minutes (timezone-independent). */
function localDate(hours: number, minutes: number): Date {
  return new Date(2024, 0, 15, hours, minutes, 0, 0);
}

describe('isInDoNotDisturbWindow', () => {
  it('returns false when DND is disabled', () => {
    const dnd: DoNotDisturbConfig = { enabled: false, start: '22:00', end: '08:00' };
    expect(isInDoNotDisturbWindow(dnd, localDate(23, 0))).toBe(false);
    expect(isInDoNotDisturbWindow(dnd, localDate(3, 0))).toBe(false);
  });

  it('handles same-day windows', () => {
    const dnd: DoNotDisturbConfig = { enabled: true, start: '09:00', end: '17:00' };
    expect(isInDoNotDisturbWindow(dnd, localDate(8, 59))).toBe(false);
    expect(isInDoNotDisturbWindow(dnd, localDate(9, 0))).toBe(true);
    expect(isInDoNotDisturbWindow(dnd, localDate(12, 30))).toBe(true);
    expect(isInDoNotDisturbWindow(dnd, localDate(16, 59))).toBe(true);
    expect(isInDoNotDisturbWindow(dnd, localDate(17, 0))).toBe(false);
  });

  it('handles windows that cross midnight', () => {
    const dnd: DoNotDisturbConfig = { enabled: true, start: '22:00', end: '08:00' };
    expect(isInDoNotDisturbWindow(dnd, localDate(21, 59))).toBe(false);
    expect(isInDoNotDisturbWindow(dnd, localDate(22, 0))).toBe(true);
    expect(isInDoNotDisturbWindow(dnd, localDate(23, 59))).toBe(true);
    expect(isInDoNotDisturbWindow(dnd, localDate(0, 0))).toBe(true);
    expect(isInDoNotDisturbWindow(dnd, localDate(7, 59))).toBe(true);
    expect(isInDoNotDisturbWindow(dnd, localDate(8, 0))).toBe(false);
    expect(isInDoNotDisturbWindow(dnd, localDate(12, 0))).toBe(false);
  });

  it('treats start === end as an empty window', () => {
    const dnd: DoNotDisturbConfig = { enabled: true, start: '10:00', end: '10:00' };
    expect(isInDoNotDisturbWindow(dnd, localDate(10, 0))).toBe(false);
    expect(isInDoNotDisturbWindow(dnd, localDate(9, 59))).toBe(false);
  });

  it('returns false for invalid HH:mm strings', () => {
    const invalid: DoNotDisturbConfig[] = [
      { enabled: true, start: '25:00', end: '08:00' },
      { enabled: true, start: '22:60', end: '08:00' },
      { enabled: true, start: 'not-a-time', end: '08:00' },
      { enabled: true, start: '22:00', end: '' },
      { enabled: true, start: '22:00', end: '8' },
    ];
    for (const dnd of invalid) {
      expect(isInDoNotDisturbWindow(dnd, localDate(23, 0))).toBe(false);
    }
  });

  it('uses local time of the provided Date (timezone handling)', () => {
    const dnd: DoNotDisturbConfig = { enabled: true, start: '22:00', end: '08:00' };
    // Constructed with local hours/minutes, so result is independent of TZ.
    expect(isInDoNotDisturbWindow(dnd, localDate(23, 30))).toBe(true);
    expect(isInDoNotDisturbWindow(dnd, localDate(6, 30))).toBe(true);
    expect(isInDoNotDisturbWindow(dnd, localDate(14, 0))).toBe(false);
  });

  it('uses the current time when `now` is omitted', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(localDate(23, 0));
      const dnd: DoNotDisturbConfig = { enabled: true, start: '22:00', end: '08:00' };
      expect(isInDoNotDisturbWindow(dnd)).toBe(true);
      vi.setSystemTime(localDate(12, 0));
      expect(isInDoNotDisturbWindow(dnd)).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('loadNotificationPreferences / saveNotificationPreferences', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('falls back to DEFAULT_PREFERENCES when storage is empty', () => {
    const prefs = loadNotificationPreferences();
    expect(prefs).toEqual(DEFAULT_PREFERENCES);
  });

  it('falls back to DEFAULT_PREFERENCES on invalid JSON', () => {
    localStorage.setItem(STORAGE_KEY, '{not valid json');
    const prefs = loadNotificationPreferences();
    expect(prefs).toEqual(DEFAULT_PREFERENCES);
  });

  it('falls back to DEFAULT_PREFERENCES on structurally corrupt values', () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify('a string'));
    expect(loadNotificationPreferences()).toEqual(DEFAULT_PREFERENCES);

    localStorage.setItem(STORAGE_KEY, JSON.stringify(null));
    expect(loadNotificationPreferences()).toEqual(DEFAULT_PREFERENCES);

    localStorage.setItem(STORAGE_KEY, JSON.stringify(42));
    expect(loadNotificationPreferences()).toEqual(DEFAULT_PREFERENCES);
  });

  it('ignores unknown keys and invalid field values', () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        events: { new_proposal: false, unknown_event: true, proposal_approved: 'yes' },
        methods: { toast: false, unknown_method: true, email: 'nope' },
        frequency: 'hourly',
        dnd: { enabled: 'yes', start: 123, end: '07:30' },
        priorities: { new_proposal: 'urgent', audit_error: 'critical', bogus: 'high' },
      })
    );
    const prefs = loadNotificationPreferences();
    expect(prefs.events).toEqual({ new_proposal: false });
    expect(prefs.methods).toEqual({ toast: false, browser: false, email: false });
    expect(prefs.frequency).toBe(DEFAULT_PREFERENCES.frequency);
    expect(prefs.dnd).toEqual({ enabled: false, start: '22:00', end: '07:30' });
    expect(prefs.priorities.new_proposal).toBe(DEFAULT_EVENT_PRIORITIES.new_proposal);
    expect(prefs.priorities.audit_error).toBe('critical');
  });

  it('round-trips preferences through save and load', () => {
    const prefs: NotificationPreferences = {
      events: { new_proposal: false, audit_error: true },
      methods: { toast: true, browser: true, email: false },
      frequency: 'daily',
      dnd: { enabled: true, start: '23:00', end: '06:30' },
      priorities: { ...DEFAULT_EVENT_PRIORITIES, new_proposal: 'low' },
    };
    saveNotificationPreferences(prefs);
    expect(loadNotificationPreferences()).toEqual(prefs);
  });

  it('swallows localStorage errors when saving', () => {
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    expect(() => saveNotificationPreferences(DEFAULT_PREFERENCES)).not.toThrow();
    spy.mockRestore();
  });

  it('falls back to defaults when reading throws', () => {
    const spy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError');
    });
    expect(loadNotificationPreferences()).toEqual(DEFAULT_PREFERENCES);
    spy.mockRestore();
  });
});
