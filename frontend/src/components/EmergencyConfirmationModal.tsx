import { useState, useEffect, useRef } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { Clock, Check, X, ShieldAlert, ExternalLink } from 'lucide-react';
import { useEmergencyHistory } from '../hooks/useEmergencyHistory';
import { env } from '../config/env';

interface EmergencyConfirmationModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void;
  currentUserAddress?: string;
}

export const EMERGENCY_SIGNERS = [
  'GAIH3ULLFQ4DGSECF2AR555KZ4KNDGEKN4AFI4SU2M7B43MGK3QJZNSR',
  'GBIH3ULLFQ4DGSECF2AR555KZ4KNDGEKN4AFI4SU2M7B43MGK3QJZNSR',
  'GCIH3ULLFQ4DGSECF2AR555KZ4KNDGEKN4AFI4SU2M7B43MGK3QJZNSR'
];

function truncateAddress(addr: string): string {
  if (!addr || addr.length <= 12) return addr;
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

export function EmergencyConfirmationModal({
  isOpen,
  onClose,
  onConfirm,
  currentUserAddress = EMERGENCY_SIGNERS[0]
}: EmergencyConfirmationModalProps) {
  const [confirmations, setConfirmations] = useState<Record<string, boolean>>({});
  const [timeLeft, setTimeLeft] = useState(60.0);
  // Emergency history comes from on-chain vault_paused / vault_unpaused
  // events so it is shared by all signers and cannot be edited locally.
  const { entries: history, loading: historyLoading, error: historyError } = useEmergencyHistory(isOpen);

  // requestAnimationFrame variables
  const animationFrameId = useRef<number | null>(null);
  const startTimeRef = useRef<number | null>(null);
  const triggeringElementRef = useRef<HTMLElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);

  // Trap focus inside the dialog and handle Escape to cancel
  useEffect(() => {
    if (!isOpen) return;

    const dialog = dialogRef.current;
    if (!dialog) return;

    const getFocusableElements = (): HTMLElement[] =>
      Array.from(
        dialog.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), textarea, input, select, [tabindex]:not([tabindex="-1"])'
        )
      ).filter(el => el.offsetParent !== null || el === document.activeElement);

    // Move focus into the dialog on open
    const focusable = getFocusableElements();
    if (focusable.length > 0) {
      focusable[0].focus();
    } else {
      dialog.focus();
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }

      if (event.key !== 'Tab') return;

      const elements = getFocusableElements();
      if (elements.length === 0) {
        event.preventDefault();
        dialog.focus();
        return;
      }

      const first = elements[0];
      const last = elements[elements.length - 1];
      const active = document.activeElement as HTMLElement | null;

      if (event.shiftKey) {
        if (active === first || !dialog.contains(active)) {
          event.preventDefault();
          last.focus();
        }
      } else if (active === last || !dialog.contains(active)) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  // requestAnimationFrame countdown
  useEffect(() => {
    if (!isOpen) {
      if (animationFrameId.current) {
        cancelAnimationFrame(animationFrameId.current);
      }
      startTimeRef.current = null;

      // Restore focus to the triggering element
      if (triggeringElementRef.current) {
        triggeringElementRef.current.focus();
      }
      return;
    }

    // Store the currently focused element when modal opens
    triggeringElementRef.current = document.activeElement as HTMLElement;

    // Reset countdown and confirmations when modal opens
    setTimeLeft(60.0);
    setConfirmations({
      [currentUserAddress]: true // Auto-confirm current user if they are an emergency signer
    });

    const updateTimer = (now: number) => {
      if (startTimeRef.current === null) {
        startTimeRef.current = now;
      }
      const elapsed = (now - startTimeRef.current) / 1000;
      const remaining = Math.max(0, 60.0 - elapsed);
      setTimeLeft(remaining);

      if (remaining > 0) {
        animationFrameId.current = requestAnimationFrame(updateTimer);
      } else {
        // Timeout reached: close modal
        onClose();
      }
    };

    animationFrameId.current = requestAnimationFrame(updateTimer);

    return () => {
      if (animationFrameId.current) {
        cancelAnimationFrame(animationFrameId.current);
      }
    };
  }, [isOpen, onClose, currentUserAddress]);

  const toggleConfirm = (signer: string) => {
    setConfirmations(prev => {
      const next = { ...prev, [signer]: !prev[signer] };
      return next;
    });
  };

  const confirmedSigners = EMERGENCY_SIGNERS.filter(s => confirmations[s]);
  const isConfirmed = confirmedSigners.length >= 2;

  const handleExecute = () => {
    if (!isConfirmed) return;
    onConfirm();
    onClose();
  };

  if (!isOpen) return null;

  // Payload for offline QR code signing
  const qrPayload = JSON.stringify({
    action: 'pause_vault',
    timestamp: Date.now(),
    requiredConfirmations: 2,
    signers: confirmedSigners
  });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="emergency-confirmation-title"
        aria-describedby="emergency-confirmation-description"
        tabIndex={-1}
        className="relative w-full max-w-2xl overflow-hidden bg-gray-900 border-2 border-red-500 rounded-2xl shadow-2xl text-white"
      >
        
        {/* Decorative caution header */}
        <div className="bg-red-950/40 px-6 py-4 border-b border-red-500/30 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-red-500/20 rounded-lg animate-pulse text-red-500">
              <ShieldAlert size={24} />
            </div>
            <div>
              <h2
                id="emergency-confirmation-title"
                className="text-xl font-bold uppercase tracking-wider text-red-500"
              >
                Emergency Pause Multi-Sig
              </h2>
              <p
                id="emergency-confirmation-description"
                className="text-xs text-red-400"
              >
                Requires 2 of 3 Signer Approvals to Execute
              </p>
            </div>
          </div>
          <button 
            onClick={onClose}
            aria-label="Close emergency confirmation dialog"
            className="p-1.5 hover:bg-gray-800 rounded-lg transition-colors text-gray-400 hover:text-white"
          >
            <X size={20} />
          </button>
        </div>

        {/* Content Body */}
        <div className="p-6 space-y-6 max-h-[80vh] overflow-y-auto">
          
          {/* Timeout Countdown Banner */}
          <div className="flex items-center justify-between bg-gray-800/60 rounded-xl p-4 border border-gray-700">
            <div className="flex items-center gap-3 text-yellow-500">
              <Clock className="animate-spin" size={20} />
              <span className="text-sm font-semibold tracking-wide uppercase">
                Signature Timeout Countdown
              </span>
            </div>
            <span className="text-2xl font-mono font-bold text-red-500">
              {timeLeft.toFixed(2)}s
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            
            {/* Signers Checklist */}
            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-gray-400 uppercase tracking-wider">
                Emergency Signers
              </h3>
              <div className="space-y-2">
                {EMERGENCY_SIGNERS.map((signer, idx) => {
                  const isCurrent = signer === currentUserAddress;
                  const isSigned = !!confirmations[signer];
                  return (
                    <div 
                      key={signer}
                      role="checkbox"
                      aria-checked={isSigned}
                      aria-label={`Confirm signer ${idx + 1}${isCurrent ? ' (You)' : ''}`}
                      tabIndex={0}
                      onClick={() => toggleConfirm(signer)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          toggleConfirm(signer);
                        }
                      }}
                      className={`flex items-center justify-between p-3 rounded-xl border cursor-pointer transition-all duration-200 ${
                        isSigned 
                          ? 'bg-red-950/20 border-red-500/50 text-white' 
                          : 'bg-gray-800/40 border-gray-700 text-gray-400 hover:border-gray-600'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-semibold text-gray-300">
                          Signer #{idx + 1} {isCurrent && '(You)'}
                        </p>
                        <p className="text-[10px] font-mono truncate text-gray-500">
                          {signer}
                        </p>
                      </div>
                      <div className={`p-1.5 rounded-full border transition-all ${
                        isSigned 
                          ? 'bg-red-500 border-red-500 text-white' 
                          : 'border-gray-600 text-transparent'
                      }`}>
                        <Check size={14} />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Offline QR Code generation */}
            <div className="flex flex-col items-center justify-center p-4 bg-gray-800/40 rounded-2xl border border-gray-800">
              <h4 className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-3">
                Scan for Offline Signing
              </h4>
              <div className="bg-white p-3 rounded-xl shadow-lg">
                <QRCodeSVG value={qrPayload} size={130} />
              </div>
              <p className="text-[10px] text-gray-500 text-center mt-3 max-w-[200px]">
                Signers can scan this QR code using a cold wallet or offline client to sign.
              </p>
            </div>
          </div>

          {/* Action Log */}
          <div className="border-t border-gray-800 pt-6 space-y-3">
            <h3 className="text-sm font-semibold text-gray-400 uppercase tracking-wider">
              Emergency Action Log
            </h3>
            <p className="text-[10px] text-gray-500">
              Read from on-chain <code>vault_paused</code> / <code>vault_unpaused</code> events.
            </p>
            {historyLoading ? (
              <p className="text-xs text-gray-500 italic">Loading emergency history…</p>
            ) : historyError ? (
              <p className="text-xs text-red-400" role="alert">
                Could not load emergency history: {historyError}
              </p>
            ) : history.length === 0 ? (
              <p className="text-xs text-gray-600 italic">
                No emergency pause events found on-chain.
              </p>
            ) : (
              <div className="max-h-36 overflow-y-auto space-y-2 pr-2">
                {history.map((entry) => {
                  const paused = entry.type === 'vault_paused';
                  const cause = typeof entry.details.cause === 'string' ? entry.details.cause : '';
                  return (
                    <div
                      key={entry.id}
                      className="flex justify-between items-center gap-3 p-2.5 rounded-lg bg-gray-800/30 border border-gray-800 text-xs"
                    >
                      <div className="min-w-0">
                        <p className={`font-semibold ${paused ? 'text-red-400' : 'text-green-400'}`}>
                          {paused ? 'Vault Paused' : 'Vault Unpaused'}
                          {paused && cause ? ` — ${cause}` : ''}
                        </p>
                        <p className="text-[10px] text-gray-500 font-mono truncate" title={entry.actor}>
                          By {truncateAddress(entry.actor) || 'unknown'} · ledger {entry.ledger}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-[10px] text-gray-400 font-mono">
                          {new Date(entry.timestamp).toLocaleString()}
                        </span>
                        {entry.txHash && (
                          <a
                            href={`${env.explorerUrl}/tx/${entry.txHash}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-gray-500 hover:text-white"
                            aria-label="View transaction"
                          >
                            <ExternalLink size={12} />
                          </a>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Action Footer */}
        <div className="bg-gray-950/60 px-6 py-4 border-t border-gray-800 flex gap-4">
          <button
            onClick={onClose}
            className="flex-1 py-2.5 bg-gray-800 hover:bg-gray-700 rounded-xl text-sm font-medium transition-colors border border-gray-700"
          >
            Cancel
          </button>
          <button
            onClick={handleExecute}
            disabled={!isConfirmed}
            className={`flex-1 py-2.5 rounded-xl text-sm font-bold tracking-wide uppercase transition-all duration-200 ${
              isConfirmed 
                ? 'bg-red-600 hover:bg-red-500 text-white shadow-lg shadow-red-500/20' 
                : 'bg-gray-800 text-gray-600 cursor-not-allowed border border-gray-700'
            }`}
          >
            Execute Pause
          </button>
        </div>

      </div>
    </div>
  );
}

// --- Tests ---------------------------------------------------------------
// Run with Vitest + Testing Library. Kept in this file per the task step
// ("Add a Vitest + Testing Library test suite ... in
// frontend/src/components/EmergencyConfirmationModal.tsx").
//
// NOTE: If your Vitest config only collects `*.test.tsx` files, move the
// `describe(...)` block below into
// `frontend/src/components/EmergencyConfirmationModal.test.tsx` verbatim.
if (typeof import.meta !== 'undefined' && (import.meta as any).vitest) {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { describe, it, expect, vi, beforeEach, afterEach } = require('vitest');
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { render, screen, fireEvent, cleanup, act } = require('@testing-library/react');

  vi.mock('../hooks/useEmergencyHistory', () => ({
    useEmergencyHistory: () => ({ entries: [], loading: false, error: null })
  }));

  vi.mock('qrcode.react', () => ({
    QRCodeSVG: () => <div data-testid="qr-code" />
  }));

  describe('EmergencyConfirmationModal', () => {
    let originalRAF: typeof window.requestAnimationFrame;
    let originalCAF: typeof window.cancelAnimationFrame;

    beforeEach(() => {
      originalRAF = window.requestAnimationFrame;
      originalCAF = window.cancelAnimationFrame;
      // Never advance the countdown during tests.
      window.requestAnimationFrame = vi.fn(() => 1) as any;
      window.cancelAnimationFrame = vi.fn() as any;
    });

    afterEach(() => {
      cleanup();
      window.requestAnimationFrame = originalRAF;
      window.cancelAnimationFrame = originalCAF;
      vi.clearAllMocks();
    });

    it('exposes an accessible dialog name', () => {
      render(
        <EmergencyConfirmationModal isOpen onClose={vi.fn()} onConfirm={vi.fn()} />
      );
      const dialog = screen.getByRole('dialog');
      expect(dialog).toHaveAttribute('aria-modal', 'true');
      expect(dialog).toHaveAccessibleName(/Emergency Pause Multi-Sig/i);
    });

    it('keeps Execute disabled until 2 signers confirm', () => {
      render(
        <EmergencyConfirmationModal isOpen onClose={vi.fn()} onConfirm={vi.fn()} />
      );
      const execute = screen.getByRole('button', { name: /execute pause/i });
      // Current user is auto-confirmed -> only 1 of 2 required.
      expect(execute).toBeDisabled();

      fireEvent.click(screen.getByRole('checkbox', { name: /Confirm signer 2/i }));
      expect(execute).toBeEnabled();
    });

    it('cancels on Escape', () => {
      const onClose = vi.fn();
      render(
        <EmergencyConfirmationModal isOpen onClose={onClose} onConfirm={vi.fn()} />
      );
      act(() => {
        fireEvent.keyDown(document, { key: 'Escape' });
      });
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('traps focus within the dialog', () => {
      render(
        <EmergencyConfirmationModal isOpen onClose={vi.fn()} onConfirm={vi.fn()} />
      );
      const dialog = screen.getByRole('dialog');
      const focusables = Array.from(
        dialog.querySelectorAll<HTMLElement>('button:not([disabled]), [tabindex="0"]')
      );
      expect(focusables.length).toBeGreaterThan(0);

      const first = focusables[0];
      const last = focusables[focusables.length - 1];

      last.focus();
      fireEvent.keyDown(document, { key: 'Tab' });
      expect(document.activeElement).toBe(first);

      first.focus();
      fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
      expect(document.activeElement).toBe(last);
    });
  });
}
