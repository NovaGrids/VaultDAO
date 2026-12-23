import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import NotificationSettings from '../NotificationSettings';
import {
  NOTIFICATION_METHODS,
  isValidNotificationEmail,
  isValidWebhookUrl,
  type NotificationMethod,
} from '../../utils/notifications';

vi.mock('../../hooks/useToast', () => ({
  useToast: () => ({ sendTestNotification: vi.fn() }),
}));

const STORAGE_KEY = 'vaultdao_notification_preferences';

const METHOD_LABELS: Record<NotificationMethod, string> = {
  toast: 'In-app toast',
  browser: 'Browser notification',
  email: 'Email (UI only)',
};

function stored(): Record<string, any> | null {
  const raw = localStorage.getItem(STORAGE_KEY);
  return raw ? JSON.parse(raw) : null;
}

function methodSwitch(method: NotificationMethod): HTMLElement {
  return screen.getByRole('switch', { name: new RegExp(`^${METHOD_LABELS[method].replace(/[()]/g, '\\$&')}:`) });
}

/** Event toggles come first in the switch list, in NOTIFICATION_EVENTS order. */
function firstEventSwitch(): HTMLElement {
  return screen.getAllByRole('switch')[0];
}

function fillContact(email: string, webhook: string) {
  fireEvent.change(screen.getByLabelText('Email address'), { target: { value: email } });
  fireEvent.change(screen.getByLabelText('Webhook URL'), { target: { value: webhook } });
  fireEvent.click(screen.getByRole('button', { name: 'Save addresses' }));
}

describe('NotificationSettings', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  describe('channel toggles persist and reload', () => {
    it.each(NOTIFICATION_METHODS.map((m) => [m]))('persists the %s method across a reload', (method) => {
      const { unmount } = render(<NotificationSettings />);
      const before = methodSwitch(method).getAttribute('aria-checked') === 'true';

      fireEvent.click(methodSwitch(method));

      expect(methodSwitch(method)).toHaveAttribute('aria-checked', String(!before));
      expect(stored()?.methods[method]).toBe(!before);

      unmount();
      render(<NotificationSettings />);
      expect(methodSwitch(method)).toHaveAttribute('aria-checked', String(!before));
    });

    it('persists toggling a channel back to its original value', () => {
      const { unmount } = render(<NotificationSettings />);
      fireEvent.click(methodSwitch('browser'));
      fireEvent.click(methodSwitch('browser'));
      unmount();

      render(<NotificationSettings />);
      expect(methodSwitch('browser')).toHaveAttribute('aria-checked', 'false');
      expect(stored()?.methods.browser).toBe(false);
    });

    it('persists event toggles across a reload', () => {
      const { unmount } = render(<NotificationSettings />);
      expect(firstEventSwitch()).toHaveAttribute('aria-checked', 'true');

      fireEvent.click(firstEventSwitch());
      expect(stored()?.events.new_proposal).toBe(false);

      unmount();
      render(<NotificationSettings />);
      expect(firstEventSwitch()).toHaveAttribute('aria-checked', 'false');
    });

    it('persists frequency and Do Not Disturb across a reload', () => {
      const { unmount } = render(<NotificationSettings />);
      fireEvent.click(screen.getByRole('radio', { name: 'Daily digest' }));
      fireEvent.click(screen.getByRole('switch', { name: /^Enable DND:/ }));
      fireEvent.change(screen.getByLabelText('Start (24h)'), { target: { value: '21:30' } });

      unmount();
      render(<NotificationSettings />);
      expect(screen.getByRole('radio', { name: 'Daily digest' })).toBeChecked();
      expect(screen.getByRole('switch', { name: /^Enable DND:/ })).toHaveAttribute('aria-checked', 'true');
      expect(screen.getByLabelText('Start (24h)')).toHaveValue('21:30');
    });

    it('loads previously stored preferences on mount', () => {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ methods: { toast: false, browser: true, email: true }, frequency: 'weekly' }),
      );

      render(<NotificationSettings />);

      expect(methodSwitch('toast')).toHaveAttribute('aria-checked', 'false');
      expect(methodSwitch('browser')).toHaveAttribute('aria-checked', 'true');
      expect(methodSwitch('email')).toHaveAttribute('aria-checked', 'true');
      expect(screen.getByRole('radio', { name: 'Weekly digest' })).toBeChecked();
    });
  });

  describe('email and webhook validation', () => {
    it.each([
      'not-an-email',
      'missing-domain@',
      '@example.com',
      'two words@example.com',
      'user@localhost',
    ])('rejects the invalid email %j', (email) => {
      render(<NotificationSettings />);

      fillContact(email, '');

      expect(screen.getByText('Enter a valid email address.')).toBeInTheDocument();
      expect(screen.getByLabelText('Email address')).toHaveAttribute('aria-invalid', 'true');
      expect(stored()?.emailAddress).toBeUndefined();
    });

    it.each([
      'not a url',
      'example.com/hook',
      'http://example.com/hook',
      'ftp://example.com/hook',
      'javascript:alert(1)',
    ])('rejects the invalid webhook URL %j', (webhook) => {
      render(<NotificationSettings />);

      fillContact('', webhook);

      expect(screen.getByText('Enter a valid https:// webhook URL.')).toBeInTheDocument();
      expect(screen.getByLabelText('Webhook URL')).toHaveAttribute('aria-invalid', 'true');
      expect(stored()?.webhookUrl).toBeUndefined();
    });

    it('saves nothing when only one of the two fields is invalid', () => {
      render(<NotificationSettings />);

      fillContact('ops@example.com', 'http://insecure.example.com');

      expect(screen.getByText('Enter a valid https:// webhook URL.')).toBeInTheDocument();
      expect(stored()).toBeNull();
    });

    it('saves valid addresses and reloads them', () => {
      const { unmount } = render(<NotificationSettings />);

      fillContact('  ops@example.com ', 'https://hooks.example.com/vault');

      expect(screen.getByText('Saved')).toBeInTheDocument();
      expect(stored()).toMatchObject({
        emailAddress: 'ops@example.com',
        webhookUrl: 'https://hooks.example.com/vault',
      });

      unmount();
      render(<NotificationSettings />);
      expect(screen.getByLabelText('Email address')).toHaveValue('ops@example.com');
      expect(screen.getByLabelText('Webhook URL')).toHaveValue('https://hooks.example.com/vault');
    });

    it('ignores invalid addresses that were written to storage directly', () => {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ emailAddress: 'nope', webhookUrl: 'http://example.com' }),
      );

      render(<NotificationSettings />);

      expect(screen.getByLabelText('Email address')).toHaveValue('');
      expect(screen.getByLabelText('Webhook URL')).toHaveValue('');
    });

    it('validators accept and reject the expected values', () => {
      expect(isValidNotificationEmail('a@b.co')).toBe(true);
      expect(isValidNotificationEmail('a@b')).toBe(false);
      expect(isValidWebhookUrl('https://example.com/x')).toBe(true);
      expect(isValidWebhookUrl('http://example.com/x')).toBe(false);
      expect(isValidWebhookUrl('')).toBe(false);
    });
  });

  describe('save failures', () => {
    function failWrites() {
      return vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new Error('QuotaExceededError');
      });
    }

    it('shows an error and keeps the previous channel setting', () => {
      render(<NotificationSettings />);
      expect(methodSwitch('toast')).toHaveAttribute('aria-checked', 'true');

      failWrites();
      fireEvent.click(methodSwitch('toast'));

      expect(screen.getByRole('alert')).toHaveTextContent(
        'Could not save notification settings. Your previous settings were kept.',
      );
      expect(methodSwitch('toast')).toHaveAttribute('aria-checked', 'true');
    });

    it('keeps the previously stored settings after a failed save', () => {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ methods: { toast: true, browser: true, email: false } }));
      const { unmount } = render(<NotificationSettings />);

      failWrites();
      fireEvent.click(methodSwitch('browser'));
      vi.restoreAllMocks();

      unmount();
      render(<NotificationSettings />);
      expect(methodSwitch('browser')).toHaveAttribute('aria-checked', 'true');
      expect(stored()?.methods.browser).toBe(true);
    });

    it('does not report addresses as saved when the write fails', () => {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ emailAddress: 'old@example.com' }));
      render(<NotificationSettings />);

      failWrites();
      fillContact('new@example.com', '');

      expect(screen.getByRole('alert')).toBeInTheDocument();
      expect(screen.queryByText('Saved')).not.toBeInTheDocument();
      vi.restoreAllMocks();
      expect(stored()?.emailAddress).toBe('old@example.com');
    });

    it('clears the error after the next successful save', () => {
      render(<NotificationSettings />);

      const spy = failWrites();
      fireEvent.click(methodSwitch('toast'));
      expect(screen.getByRole('alert')).toBeInTheDocument();

      spy.mockRestore();
      fireEvent.click(methodSwitch('toast'));

      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(methodSwitch('toast')).toHaveAttribute('aria-checked', 'false');
    });
  });
});
