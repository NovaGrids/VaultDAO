import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import VaultPortfolio from '../VaultPortfolio';
import type { TokenBalance } from '../../types';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, fallback?: string) => fallback ?? _key,
  }),
}));

vi.mock('../../utils/localeFormatter', () => ({
  formatCurrency: (amount: number) => `$${amount.toFixed(2)}`,
}));

const balances: TokenBalance[] = [
  {
    token: { symbol: 'XLM', name: 'Stellar Lumens', decimals: 7, isNative: true },
    balance: '1234.5678901',
    usdValue: 246.91,
  },
  {
    token: { symbol: 'USDC', name: 'USD Coin', decimals: 7 },
    balance: '50.0000000',
    usdValue: 50,
  },
  {
    token: { symbol: 'BTC', name: 'Bitcoin', decimals: 7 },
    balance: '0.0012345',
    usdValue: 100.5,
  },
];

describe('VaultPortfolio', () => {
  it('renders total USD value across multiple assets and shows 7-decimal balances', () => {
    render(<VaultPortfolio tokenBalances={balances} />);

    // Total: 246.91 + 50 + 100.5 = 397.41
    expect(screen.getByText('$397.41')).toBeInTheDocument();

    // Token balances are formatted by TokenBalanceCard (7-decimal Stellar amounts in source)
    const text = document.body.textContent ?? '';
    expect(text).toContain('1,234.56789'); // XLM (7 decimals source, formatted)
    expect(text).toContain('50'); // USDC
    expect(text).toContain('0.001235'); // BTC (rounded display)
  });

  it('handles assets with zero or missing price data without breaking totals/allocation', () => {
    const mixed: TokenBalance[] = [
      {
        token: { symbol: 'XLM', name: 'Stellar Lumens', decimals: 7, isNative: true },
        balance: '10.0000000',
        usdValue: 2.5,
      },
      {
        token: { symbol: 'NOUSD', name: 'No Price Token', decimals: 7 },
        balance: '999.0000000',
        usdValue: undefined,
      },
      {
        token: { symbol: 'ZERO', name: 'Zero Price Token', decimals: 7 },
        balance: '5.0000000',
        usdValue: 0,
      },
    ];

    render(<VaultPortfolio tokenBalances={mixed} />);

    // Only the priced asset contributes to total (also shown on priced token card).
    const totals = screen.getAllByText('$2.50');
    expect(totals.length).toBeGreaterThanOrEqual(1);

    // Allocation section should only include assets with > 0 usdValue.
    expect(screen.getByText('XLM 100.0%')).toBeInTheDocument();
    expect(screen.queryByText(/NOUSD 0/)).not.toBeInTheDocument();
    expect(screen.queryByText(/ZERO 0/)).not.toBeInTheDocument();

    // Cards still render for zero/missing price assets.
    expect(screen.getAllByText('NOUSD').length).toBeGreaterThan(0);
    expect(screen.getAllByText('ZERO').length).toBeGreaterThan(0);
  });

  it('shows loading state on refresh and calls onRefresh when clicked', () => {
    const onRefresh = vi.fn();
    const { rerender } = render(
      <VaultPortfolio tokenBalances={balances} isLoading={false} onRefresh={onRefresh} />,
    );

    const refreshButton = screen.getByRole('button', { name: 'Refresh' });
    expect(refreshButton).not.toBeDisabled();
    fireEvent.click(refreshButton);
    expect(onRefresh).toHaveBeenCalledTimes(1);

    rerender(<VaultPortfolio tokenBalances={balances} isLoading={true} onRefresh={onRefresh} />);
    expect(screen.getByRole('button', { name: 'Refresh' })).toBeDisabled();
  });

  it('renders a stable empty/zero state when there are no assets', () => {
    render(<VaultPortfolio tokenBalances={[]} />);

    expect(screen.getByText('$0.00')).toBeInTheDocument();
    expect(screen.queryByText('Token Allocation')).not.toBeInTheDocument();
  });
});
