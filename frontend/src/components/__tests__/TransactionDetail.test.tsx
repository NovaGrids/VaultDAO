import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import TransactionDetail from '../TransactionDetail';
import type { VaultActivity } from '../../types/activity';

const baseTransaction: VaultActivity = {
  id: 'evt-1',
  type: 'proposal_created',
  timestamp: '2024-01-15T10:30:00.000Z',
  ledger: 123456,
  eventId: 'event-abc-123',
  txHash: 'tx-hash-xyz-789',
  actor: 'GABC1234567890ABCDEFGHIJKLMNOPQRSTUVWXYZ',
  pagingToken: '123456-0',
  details: {
    status: 'pending',
    amount: '1000.00',
    recipient: 'GDEF0987654321ZYXWVUTSRQPONMLKJIHGFEDCBA',
  },
};

function renderDetail(overrides: Partial<VaultActivity> = {}, explorerBaseUrl?: string) {
  const transaction: VaultActivity = {
    ...baseTransaction,
    ...overrides,
    details: { ...baseTransaction.details, ...(overrides.details ?? {}) },
  };
  const onClose = vi.fn();
  const utils = render(
    <TransactionDetail
      isOpen
      transaction={transaction}
      onClose={onClose}
      explorerBaseUrl={explorerBaseUrl}
    />,
  );
  return { ...utils, onClose, transaction };
}

afterEach(() => {
  cleanup();
  document.body.style.overflow = '';
});

describe('TransactionDetail', () => {
  it('renders nothing when closed', () => {
    const { container } = render(
      <TransactionDetail isOpen={false} transaction={baseTransaction} onClose={vi.fn()} />,
    );
    expect(container.firstChild).toBeNull();
  });

  it('renders nothing when transaction is null', () => {
    const { container } = render(
      <TransactionDetail isOpen transaction={null} onClose={vi.fn()} />,
    );
    expect(container.firstChild).toBeNull();
  });

  it('renders the pending status badge and type label', () => {
    renderDetail({ details: { status: 'pending' } });
    expect(screen.getAllByText('pending').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Proposal Created').length).toBeGreaterThan(0);
  });

  it('renders the success status badge', () => {
    renderDetail({ details: { status: 'success' } });
    expect(screen.getAllByText('success').length).toBeGreaterThan(0);
  });

  it('renders the failed status badge', () => {
    renderDetail({ details: { status: 'failed' } });
    expect(screen.getAllByText('failed').length).toBeGreaterThan(0);
  });

  it('defaults to pending when status is missing or unrecognized', () => {
    renderDetail({ details: { status: 'weird' } });
    expect(screen.getByText('pending')).toBeInTheDocument();
  });

  it('builds testnet explorer links', () => {
    renderDetail({}, 'https://stellar.expert/explorer/testnet');
    const txLink = screen.getByRole('link', { name: /open transaction/i });
    const ledgerLink = screen.getByRole('link', { name: /open ledger/i });
    expect(txLink).toHaveAttribute(
      'href',
      'https://stellar.expert/explorer/testnet/tx/tx-hash-xyz-789',
    );
    expect(ledgerLink).toHaveAttribute(
      'href',
      'https://stellar.expert/explorer/testnet/ledger/123456',
    );
  });

  it('builds mainnet explorer links', () => {
    renderDetail({}, 'https://stellar.expert/explorer/public');
    const txLink = screen.getByRole('link', { name: /open transaction/i });
    const ledgerLink = screen.getByRole('link', { name: /open ledger/i });
    expect(txLink).toHaveAttribute(
      'href',
      'https://stellar.expert/explorer/public/tx/tx-hash-xyz-789',
    );
    expect(ledgerLink).toHaveAttribute(
      'href',
      'https://stellar.expert/explorer/public/ledger/123456',
    );
  });

  it('normalizes trailing slashes in the explorer base URL', () => {
    renderDetail({}, 'https://stellar.expert/explorer/testnet///');
    const txLink = screen.getByRole('link', { name: /open transaction/i });
    const ledgerLink = screen.getByRole('link', { name: /open ledger/i });
    expect(txLink).toHaveAttribute(
      'href',
      'https://stellar.expert/explorer/testnet/tx/tx-hash-xyz-789',
    );
    expect(ledgerLink).toHaveAttribute(
      'href',
      'https://stellar.expert/explorer/testnet/ledger/123456',
    );
  });

  it('falls back to eventId when txHash is missing', () => {
    renderDetail({ txHash: undefined }, 'https://stellar.expert/explorer/testnet');
    const txLink = screen.getByRole('link', { name: /open transaction/i });
    expect(txLink).toHaveAttribute(
      'href',
      'https://stellar.expert/explorer/testnet/tx/event-abc-123',
    );
  });

  it('renders amounts and addresses consistently', () => {
    renderDetail();
    expect(screen.getAllByText('1000.00').length).toBeGreaterThan(0);
    expect(
      screen.getAllByText('GDEF0987654321ZYXWVUTSRQPONMLKJIHGFEDCBA').length,
    ).toBeGreaterThan(0);
    expect(
      screen.getAllByText('GABC1234567890ABCDEFGHIJKLMNOPQRSTUVWXYZ').length,
    ).toBeGreaterThan(0);
  });

  it('calls onClose when the close button is clicked', () => {
    const { onClose } = renderDetail();
    fireEvent.click(screen.getByRole('button', { name: /close transaction detail/i }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('calls onClose when Escape is pressed', () => {
    const { onClose } = renderDetail();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('calls onClose when the backdrop is clicked', () => {
    const { onClose } = renderDetail();
    fireEvent.click(screen.getByRole('presentation'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
