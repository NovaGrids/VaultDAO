import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ConfirmActionModal from '../modals/ConfirmActionModal';

describe('ConfirmActionModal', () => {
  const baseProps = {
    isOpen: true,
    onClose: vi.fn(),
    onConfirm: vi.fn(),
    actionType: 'execute' as const,
    proposalId: '42',
    proposalTitle: 'Treasury payout',
  };

  it('moves focus into the modal when opened', async () => {
    render(<ConfirmActionModal {...baseProps} />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
    });
    expect(screen.getByRole('dialog', { name: 'Execute Proposal' })).toBeInTheDocument();
  });

  it('traps focus within the modal until closed', async () => {
    const user = userEvent.setup();
    render(<ConfirmActionModal {...baseProps} confirmationText="EXECUTE" />);

    const cancel = screen.getByRole('button', { name: 'Cancel' });
    const close = screen.getByRole('button', { name: 'Close dialog' });
    const input = screen.getByLabelText(/type/i);
    const confirm = screen.getByRole('button', { name: 'Confirm Action' });

    await waitFor(() => expect(cancel).toHaveFocus());
    expect(confirm).toBeDisabled();

    // Forward tab cycles through enabled focusable controls and wraps.
    await user.tab(); // close (X)
    expect(close).toHaveFocus();
    await user.tab(); // confirmation input
    expect(input).toHaveFocus();
    await user.tab(); // disabled confirm is skipped -> wrap to first
    expect(cancel).toHaveFocus();

    // Shift+Tab wraps from first to last enabled control.
    await user.tab({ shift: true });
    expect(input).toHaveFocus();
  });

  it('Escape cancels and does not confirm', () => {
    const onClose = vi.fn();
    const onConfirm = vi.fn();
    render(<ConfirmActionModal {...baseProps} onClose={onClose} onConfirm={onConfirm} />);

    fireEvent.keyDown(document, { key: 'Escape' });

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('keeps confirm disabled until the required confirmation text matches exactly', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    render(
      <ConfirmActionModal
        {...baseProps}
        onConfirm={onConfirm}
        confirmationText="EXECUTE 42"
      />,
    );

    const confirm = screen.getByRole('button', { name: 'Confirm Action' });
    const input = screen.getByLabelText(/type/i);

    expect(confirm).toBeDisabled();

    await user.type(input, 'EXECUTE');
    expect(confirm).toBeDisabled();
    expect(onConfirm).not.toHaveBeenCalled();

    await user.type(input, ' 42');
    expect(input).toHaveValue('EXECUTE 42');
    expect(confirm).toBeEnabled();

    await user.click(confirm);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
});
