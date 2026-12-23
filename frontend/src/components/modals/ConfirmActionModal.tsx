import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, ShieldAlert, X } from 'lucide-react';

interface ConfirmActionModalProps {
    isOpen: boolean;
    onClose: () => void;
    onConfirm: () => void;
    actionType: 'approve' | 'execute' | 'reject';
    proposalId: string;
    proposalTitle?: string;
    consequences?: string[];
    /** When provided, the user must type this exact text to enable confirmation. */
    confirmationText?: string;
}

const getFocusable = (root: HTMLElement | null): HTMLElement[] => {
    if (!root) return [];
    return Array.from(
        root.querySelectorAll<HTMLElement>(
            'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
    ).filter((el) => !el.hasAttribute('disabled') && el.getAttribute('aria-hidden') !== 'true');
};

const ConfirmActionModal: React.FC<ConfirmActionModalProps> = ({
    isOpen,
    onClose,
    onConfirm,
    actionType,
    proposalId,
    proposalTitle,
    consequences = [],
    confirmationText,
}) => {
    const dialogRef = useRef<HTMLDivElement>(null);
    const cancelRef = useRef<HTMLButtonElement>(null);
    const [typed, setTyped] = useState('');

    useEffect(() => {
        if (!isOpen) {
            setTyped('');
            return;
        }
        // Move focus into the modal when it opens.
        const frame = requestAnimationFrame(() => {
            (cancelRef.current ?? getFocusable(dialogRef.current)[0])?.focus();
        });
        return () => cancelAnimationFrame(frame);
    }, [isOpen]);

    useEffect(() => {
        if (!isOpen) return;
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                event.preventDefault();
                onClose();
                return;
            }
            if (event.key !== 'Tab') return;
            const focusable = getFocusable(dialogRef.current);
            if (focusable.length === 0) {
                event.preventDefault();
                return;
            }
            const first = focusable[0];
            const last = focusable[focusable.length - 1];
            const active = document.activeElement as HTMLElement | null;
            if (event.shiftKey) {
                if (active === first || !dialogRef.current?.contains(active)) {
                    event.preventDefault();
                    last.focus();
                }
            } else if (active === last) {
                event.preventDefault();
                first.focus();
            }
        };
        document.addEventListener('keydown', onKeyDown);
        return () => document.removeEventListener('keydown', onKeyDown);
    }, [isOpen, onClose]);

    if (!isOpen) return null;

    const getActionLabel = () => {
        switch (actionType) {
            case 'execute':
                return 'Execute Proposal';
            case 'reject':
                return 'Cancel / Reject Proposal';
            case 'approve':
                return 'Approve Proposal';
            default:
                return 'Confirm Action';
        }
    };

    const isDestructive = actionType === 'reject' || actionType === 'execute';
    const requiresConfirmation = typeof confirmationText === 'string' && confirmationText.length > 0;
    const confirmDisabled = requiresConfirmation && typed !== confirmationText;

    return (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
            <div
                ref={dialogRef}
                role="dialog"
                aria-modal="true"
                aria-labelledby="confirm-action-modal-title"
                className="bg-gray-900 border border-gray-800 rounded-2xl w-full max-w-md shadow-2xl overflow-hidden animate-in fade-in zoom-in duration-200"
            >
                {/* Header */}
                <div className="px-6 py-4 border-b border-gray-800 flex justify-between items-center bg-gray-900/50">
                    <div className="flex items-center gap-2 text-white">
                        {isDestructive ? (
                            <ShieldAlert className="text-red-500" size={20} />
                        ) : (
                            <AlertTriangle className="text-yellow-500" size={20} />
                        )}
                        <h3 id="confirm-action-modal-title" className="font-bold text-lg">{getActionLabel()}</h3>
                    </div>
                    <button 
                        onClick={onClose}
                        aria-label="Close dialog"
                        className="p-1 hover:bg-gray-800 rounded-lg text-gray-500 hover:text-white transition-colors"
                    >
                        <X size={20} />
                    </button>
                </div>

                {/* Content */}
                <div className="p-6 space-y-4">
                    <div className="space-y-2">
                        <p className="text-sm text-gray-400 font-medium uppercase tracking-wider">Proposal</p>
                        <p className="text-white font-semibold">
                            #{proposalId} {proposalTitle ? `- ${proposalTitle}` : ''}
                        </p>
                    </div>

                    <div className="p-4 bg-gray-800/50 rounded-xl border border-gray-700/50 space-y-3">
                        <p className="text-sm text-gray-300">
                            You are about to perform an irreversible on-chain action. Please confirm the following consequences:
                        </p>
                        <ul className="space-y-2">
                            {consequences.length > 0 ? (
                                consequences.map((consequence, idx) => (
                                    <li key={idx} className="flex items-start gap-2 text-xs text-gray-400">
                                        <div className="mt-1 w-1 h-1 rounded-full bg-purple-500 shrink-0" />
                                        <span>{consequence}</span>
                                    </li>
                                ))
                            ) : (
                                <li className="flex items-start gap-2 text-xs text-gray-400">
                                    <div className="mt-1 w-1 h-1 rounded-full bg-purple-500 shrink-0" />
                                    <span>This action will be permanently recorded on the blockchain.</span>
                                </li>
                            )}
                            {actionType === 'execute' && (
                                <li className="flex items-start gap-2 text-xs text-gray-400">
                                    <div className="mt-1 w-1 h-1 rounded-full bg-purple-500 shrink-0" />
                                    <span>Funds will be transferred if the proposal objectives involve a payout.</span>
                                </li>
                            )}
                            {actionType === 'reject' && (
                                <li className="flex items-start gap-2 text-xs text-gray-400">
                                    <div className="mt-1 w-1 h-1 rounded-full bg-purple-500 shrink-0" />
                                    <span>This proposal will be marked as rejected and cannot be reactivated.</span>
                                </li>
                            )}
                        </ul>
                    </div>

                    {requiresConfirmation && (
                        <div className="space-y-2">
                            <label htmlFor="confirm-action-input" className="text-sm text-gray-300">
                                Type <span className="font-mono text-white">{confirmationText}</span> to confirm
                            </label>
                            <input
                                id="confirm-action-input"
                                value={typed}
                                onChange={(e) => setTyped(e.target.value)}
                                className="w-full bg-gray-900/50 border border-gray-700 rounded-lg p-2 text-sm text-white focus:outline-none focus:border-purple-500"
                                autoComplete="off"
                                spellCheck={false}
                            />
                        </div>
                    )}
                </div>

                {/* Actions */}
                <div className="p-6 bg-gray-900/50 border-t border-gray-800 flex flex-col sm:flex-row gap-3">
                    <button
                        ref={cancelRef}
                        onClick={onClose}
                        className="flex-1 px-4 py-2.5 rounded-xl border border-gray-700 text-gray-300 font-bold hover:bg-gray-800 transition-colors text-sm"
                    >
                        Cancel
                    </button>
                    <button
                        onClick={() => {
                            onConfirm();
                            onClose();
                        }}
                        disabled={confirmDisabled}
                        className={`flex-1 px-4 py-2.5 rounded-xl text-white font-bold transition-colors text-sm disabled:opacity-50 disabled:cursor-not-allowed ${
                            isDestructive 
                                ? 'bg-red-600 hover:bg-red-700 shadow-lg shadow-red-900/20' 
                                : 'bg-purple-600 hover:bg-purple-700 shadow-lg shadow-purple-900/20'
                        }`}
                    >
                        Confirm Action
                    </button>
                </div>
            </div>
        </div>
    );
};

export default ConfirmActionModal;
