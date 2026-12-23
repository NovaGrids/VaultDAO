import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import ErrorDashboard from '../ErrorDashboard';
import { recordError, clearErrorAnalytics, getTotalErrorCount } from '../../utils/errorAnalytics';
import { reportError } from '../ErrorReporting';

const ACCOUNT = 'GABCDE234567ABCDE234567ABCDE234567ABCDE234567ABCDE234567';
const SECRET = 'SABCDE234567ABCDE234567ABCDE234567ABCDE234567ABCDE234567';
const SIGNED_XDR =
  'AAAAAgAAAABexampleSignedEnvelopeXDRpayloadThatIsLongEnough0123456789+/AAAAAQ==';

function expectNoSecrets(text: string) {
  expect(text).not.toContain(ACCOUNT);
  expect(text).not.toContain(SECRET);
  expect(text).not.toContain(SIGNED_XDR);
}

/**
 * Record an event directly in the analytics store, bypassing reportError's
 * redaction, as older or third-party callers may have done.
 */
function recordSensitiveError() {
  return recordError({
    code: 'TX_FAILED',
    message: `Signing failed for ${ACCOUNT}`,
    stack: `Error: boom\n  at sign (${SIGNED_XDR})\n  seed=${SECRET}`,
    context: `\n    at ProposalCard (${ACCOUNT})`,
  });
}

describe('ErrorDashboard', () => {
  let writeText: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    clearErrorAnalytics();
    localStorage.clear();
    writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('shows the empty state when there are no errors', () => {
    render(<ErrorDashboard />);
    expect(screen.getByText('No errors recorded in this session')).toBeInTheDocument();
  });

  describe('redaction', () => {
    it('redacts addresses, keys and signed XDR in the list and expanded details', () => {
      const id = recordSensitiveError();
      const { container } = render(<ErrorDashboard />);

      expect(screen.getByText('Signing failed for G***REDACTED***')).toBeInTheDocument();
      fireEvent.click(screen.getByText(id));

      expect(screen.getByText('Error Stack')).toBeInTheDocument();
      expect(screen.getByText('Component Stack')).toBeInTheDocument();
      expect(container.textContent).toContain('XDR***REDACTED***');
      expectNoSecrets(container.textContent ?? '');
    });

    it('redacts the GitHub issue report', () => {
      const id = recordSensitiveError();
      const open = vi.spyOn(window, 'open').mockImplementation(() => null);
      render(<ErrorDashboard />);

      fireEvent.click(screen.getByText(id));
      fireEvent.click(screen.getByRole('button', { name: /Report to GitHub/ }));

      expect(open).toHaveBeenCalledTimes(1);
      const url = decodeURIComponent(String(open.mock.calls[0][0]));
      expect(url).toContain('G***REDACTED***');
      expectNoSecrets(url);
    });

    it('redacts the copied error text', async () => {
      const id = recordSensitiveError();
      render(<ErrorDashboard />);

      fireEvent.click(screen.getByText(id));
      fireEvent.click(screen.getByRole('button', { name: /Copy Error/ }));

      await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
      const copied = String(writeText.mock.calls[0][0]);
      expect(copied).toContain('Signing failed for G***REDACTED***');
      expectNoSecrets(copied);
      expect(await screen.findByText('Copied!')).toBeInTheDocument();
    });

    it('redacts the JSON export', async () => {
      recordSensitiveError();
      let exported: Blob | undefined;
      vi.spyOn(URL, 'createObjectURL').mockImplementation((blob: Blob | MediaSource) => {
        exported = blob as Blob;
        return 'blob:mock';
      });
      vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
      const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
      render(<ErrorDashboard />);

      fireEvent.click(screen.getByRole('button', { name: /Export JSON/ }));

      expect(click).toHaveBeenCalledTimes(1);
      expect(exported).toBeDefined();
      const text = await exported!.text();
      expect(text).toContain('G***REDACTED***');
      expectNoSecrets(text);
    });
  });

  describe('grouping and clearing', () => {
    it('groups errors with the same message and shows the occurrence count', () => {
      recordError({ code: 'RPC_ERROR', message: 'Network timeout' });
      recordError({ code: 'SIM_ERROR', message: 'Network timeout' });
      recordError({ code: 'TX_FAILED', message: 'Insufficient balance' });
      render(<ErrorDashboard />);

      expect(screen.getAllByText('Network timeout')).toHaveLength(1);
      expect(screen.getByText('x2')).toBeInTheDocument();
      expect(screen.getByText('Insufficient balance')).toBeInTheDocument();
    });

    it('groups errors whose messages differ only by a redacted address', () => {
      const other = 'GZZZZZ234567ABCDE234567ABCDE234567ABCDE234567ABCDE234567';
      recordError({ code: 'A', message: `Unauthorized signer ${ACCOUNT}` });
      recordError({ code: 'B', message: `Unauthorized signer ${other}` });
      render(<ErrorDashboard />);

      expect(screen.getAllByText('Unauthorized signer G***REDACTED***')).toHaveLength(1);
      expect(screen.getByText('x2')).toBeInTheDocument();
    });

    it('shows errors recorded after mount once Refresh is clicked', () => {
      render(<ErrorDashboard />);
      expect(screen.getByText('No errors recorded in this session')).toBeInTheDocument();

      recordError({ code: 'TX_FAILED', message: 'Late failure' });
      fireEvent.click(screen.getByRole('button', { name: /Refresh/ }));

      expect(screen.getByText('Late failure')).toBeInTheDocument();
    });

    it('clears all errors after confirmation', () => {
      recordError({ code: 'TX_FAILED', message: 'Insufficient balance' });
      vi.spyOn(window, 'confirm').mockReturnValue(true);
      render(<ErrorDashboard />);
      expect(screen.getByText('Insufficient balance')).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: /Clear All/ }));

      expect(window.confirm).toHaveBeenCalledWith('common.confirmClearErrorHistory');
      expect(screen.queryByText('Insufficient balance')).not.toBeInTheDocument();
      expect(screen.getByText('No errors recorded in this session')).toBeInTheDocument();
      expect(getTotalErrorCount()).toBe(0);
      expect(localStorage.getItem('vaultdao_error_events')).toBeNull();
    });

    it('keeps errors when clearing is cancelled', () => {
      recordError({ code: 'TX_FAILED', message: 'Insufficient balance' });
      vi.spyOn(window, 'confirm').mockReturnValue(false);
      render(<ErrorDashboard />);

      fireEvent.click(screen.getByRole('button', { name: /Clear All/ }));

      expect(screen.getByText('Insufficient balance')).toBeInTheDocument();
      expect(getTotalErrorCount()).toBe(1);
    });
  });

  describe('reporting failures', () => {
    it('keeps the page usable when copying to the clipboard fails', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      writeText.mockRejectedValue(new Error('denied'));
      const id = recordSensitiveError();
      render(<ErrorDashboard />);

      fireEvent.click(screen.getByText(id));
      fireEvent.click(screen.getByRole('button', { name: /Copy Error/ }));

      await waitFor(() => expect(warn).toHaveBeenCalledWith('Clipboard API not available'));
      expect(screen.getByRole('button', { name: /Copy Error/ })).toBeInTheDocument();
      expect(screen.getByText('Error Dashboard')).toBeInTheDocument();
    });

    it('still lists an error whose backend report failed', async () => {
      vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network down')));
      expect(() =>
        reportError({ code: 'TX_FAILED', message: `Submit failed for ${ACCOUNT}` })
      ).not.toThrow();

      render(<ErrorDashboard />);
      expect(screen.getByText('Submit failed for G***REDACTED***')).toBeInTheDocument();
    });
  });
});
