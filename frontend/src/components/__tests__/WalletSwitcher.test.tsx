import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { WalletSwitcher } from '../WalletSwitcher';
import { WalletProvider } from '../../context/WalletContext';
import { useWallet } from '../../context/useWallet';
import type { WalletContextType } from '../../context/WalletContextProps';

const mocks = vi.hoisted(() => {
  const ACCOUNT_A = `GA${'A'.repeat(54)}`;
  const ACCOUNT_B = `GB${'B'.repeat(54)}`;
  const makeAdapter = (id: string, name: string) => ({
    id,
    name,
    url: `https://${id}.example`,
    isAvailable: vi.fn(async () => true),
    connect: vi.fn(async () => ({ publicKey: ACCOUNT_A, network: 'TESTNET' })),
    disconnect: vi.fn(async () => {}),
    getPublicKey: vi.fn(async () => ACCOUNT_A),
    getNetwork: vi.fn(async () => 'TESTNET'),
    signTransaction: vi.fn(async (xdr: string) => `signed:${xdr}`),
    getAccounts: vi.fn(async () => [ACCOUNT_A, ACCOUNT_B]),
  });
  return {
    ACCOUNT_A,
    ACCOUNT_B,
    freighter: makeAdapter('freighter', 'Freighter'),
    albedo: makeAdapter('albedo', 'Albedo'),
    showToast: vi.fn(),
    trackedFetch: vi.fn(async () => ({ ok: true })),
  };
});

vi.mock('../../adapters', () => ({
  detectAvailableWallets: vi.fn(async () => [mocks.freighter, mocks.albedo]),
  getAdapterById: (id: string) => [mocks.freighter, mocks.albedo].find((a) => a.id === id),
  WALLET_ADAPTERS: [],
}));

vi.mock('../../context/ToastContext', () => ({
  useToast: () => ({ showToast: mocks.showToast }),
}));

vi.mock('../../utils/apiTracking', () => ({
  trackedFetch: mocks.trackedFetch,
}));

const { ACCOUNT_A, ACCOUNT_B } = mocks;
const SHORT_A = 'GAAAAA…AAAA';
const SHORT_B = 'GBBBBB…BBBB';

let wallet: WalletContextType;

/** Renders the switcher next to other places that show the active address. */
function Harness() {
  const w = useWallet();
  wallet = w;
  return (
    <>
      <WalletSwitcher
        availableWallets={w.availableWallets}
        selectedWalletId={w.selectedWalletId}
        onSelect={w.switchWallet}
        address={w.address}
        availableAccounts={w.availableAccounts}
        onSwitchAccount={w.switchAccount}
        accountRole={w.accountRole}
      />
      <span data-testid="header-address">{w.address ?? 'disconnected'}</span>
      <span data-testid="signing-as">{w.isConnected ? `signing as ${w.address}` : 'not signing'}</span>
      <button type="button" onClick={() => void w.connect('freighter')}>
        Connect
      </button>
      <button type="button" onClick={() => void w.disconnect()}>
        Disconnect
      </button>
    </>
  );
}

function renderSwitcher() {
  return render(
    <WalletProvider>
      <Harness />
    </WalletProvider>
  );
}

/** Mount with a remembered session so the provider auto-reconnects. */
async function renderConnected() {
  localStorage.setItem('vaultdao_preferred_wallet', 'freighter');
  localStorage.setItem('vaultdao_wallet_connected', 'true');
  const utils = renderSwitcher();
  await waitFor(() => expect(screen.getByTestId('header-address')).toHaveTextContent(ACCOUNT_A));
  // Wait for getAccounts() so both accounts are listed.
  await waitFor(() => expect(wallet.availableAccounts).toEqual([ACCOUNT_A, ACCOUNT_B]));
  return utils;
}

function switcherButton() {
  return screen.getByRole('button', { name: /^Wallet:/ });
}

function openMenu() {
  fireEvent.click(switcherButton());
  return screen.getByRole('listbox');
}

async function switchToAccount(short: string) {
  const menu = openMenu();
  await act(async () => {
    fireEvent.click(within(menu).getByText(short));
  });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

describe('WalletSwitcher', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
  });

  describe('account switching', () => {
    it('shows the reconnected account in the switcher and elsewhere', async () => {
      await renderConnected();

      expect(switcherButton()).toHaveAccessibleName(`Wallet: Freighter, account ${SHORT_A}`);
      expect(screen.getByTestId('signing-as')).toHaveTextContent(`signing as ${ACCOUNT_A}`);

      const menu = openMenu();
      const options = within(menu).getAllByRole('option');
      expect(options.map((o) => o.textContent)).toEqual(
        expect.arrayContaining([expect.stringContaining(SHORT_A), expect.stringContaining(SHORT_B)])
      );
      expect(within(menu).getByText(SHORT_A).closest('[role="option"]')).toHaveAttribute('aria-selected', 'true');
      expect(within(menu).getByText(SHORT_B).closest('[role="option"]')).toHaveAttribute('aria-selected', 'false');
    });

    it('updates the active address everywhere it is shown after switching', async () => {
      await renderConnected();
      await switchToAccount(SHORT_B);

      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
      expect(screen.getByTestId('header-address')).toHaveTextContent(ACCOUNT_B);
      expect(screen.getByTestId('signing-as')).toHaveTextContent(`signing as ${ACCOUNT_B}`);
      expect(screen.getByTestId('signing-as')).not.toHaveTextContent(ACCOUNT_A);
      expect(switcherButton()).toHaveAccessibleName(`Wallet: Freighter, account ${SHORT_B}`);
      expect(wallet.address).toBe(ACCOUNT_B);
      expect(localStorage.getItem('vaultdao_last_account')).toBe(ACCOUNT_B);
      expect(mocks.showToast).toHaveBeenCalledWith(expect.stringContaining('Switched to GBBBBB'), 'info');

      const menu = openMenu();
      expect(within(menu).getByText(SHORT_B).closest('[role="option"]')).toHaveAttribute('aria-selected', 'true');
      expect(within(menu).getByText(SHORT_A).closest('[role="option"]')).toHaveAttribute('aria-selected', 'false');
    });

    it('switches account with the keyboard', async () => {
      await renderConnected();

      const button = switcherButton();
      fireEvent.keyDown(button, { key: 'Enter' });
      expect(screen.getByRole('listbox')).toBeInTheDocument();
      // Two wallets, then the two accounts: index 3 is ACCOUNT_B.
      fireEvent.keyDown(button, { key: 'ArrowDown' });
      fireEvent.keyDown(button, { key: 'ArrowDown' });
      fireEvent.keyDown(button, { key: 'ArrowDown' });
      await act(async () => {
        fireEvent.keyDown(button, { key: 'Enter' });
      });

      expect(screen.getByTestId('header-address')).toHaveTextContent(ACCOUNT_B);
    });

    it('does not switch when Escape closes the menu', async () => {
      await renderConnected();
      const button = switcherButton();
      fireEvent.keyDown(button, { key: 'Enter' });
      fireEvent.keyDown(button, { key: 'ArrowDown' });
      fireEvent.keyDown(button, { key: 'Escape' });

      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
      expect(screen.getByTestId('header-address')).toHaveTextContent(ACCOUNT_A);
    });
  });

  describe('pending signatures', () => {
    it('rejects a signature requested before an account switch so it can be re-confirmed', async () => {
      await renderConnected();
      const pendingSign = deferred<string>();
      mocks.freighter.signTransaction.mockImplementationOnce(() => pendingSign.promise);

      const pending = wallet.signTransaction('AAAA-tx');
      await switchToAccount(SHORT_B);
      pendingSign.resolve('signed-by-previous-account');

      await expect(pending).rejects.toThrow(/account changed while signing/i);

      // Re-confirming after the switch signs normally.
      await expect(wallet.signTransaction('AAAA-tx')).resolves.toBe('signed:AAAA-tx');
    });

    it('rejects a pending signature when the wallet is switched', async () => {
      await renderConnected();
      const pendingSign = deferred<string>();
      mocks.freighter.signTransaction.mockImplementationOnce(() => pendingSign.promise);

      const pending = wallet.signTransaction('AAAA-tx');
      const menu = openMenu();
      await act(async () => {
        fireEvent.click(within(menu).getByText('Albedo'));
      });
      pendingSign.resolve('signed-by-freighter');

      await expect(pending).rejects.toThrow(/account changed while signing/i);
      expect(mocks.freighter.disconnect).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('header-address')).toHaveTextContent('disconnected');
      expect(wallet.selectedWalletId).toBe('albedo');
      expect(screen.getByTestId('signing-as')).toHaveTextContent('not signing');
    });

    it('rejects a pending signature when the wallet disconnects', async () => {
      await renderConnected();
      const pendingSign = deferred<string>();
      mocks.freighter.signTransaction.mockImplementationOnce(() => pendingSign.promise);

      const pending = wallet.signTransaction('AAAA-tx');
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }));
      });
      pendingSign.resolve('signed-after-disconnect');

      await expect(pending).rejects.toThrow(/account changed while signing/i);
    });

    it('returns the signature when nothing changes while signing', async () => {
      await renderConnected();
      await expect(wallet.signTransaction('AAAA-tx')).resolves.toBe('signed:AAAA-tx');
      expect(mocks.freighter.signTransaction).toHaveBeenCalledWith('AAAA-tx', undefined);
    });
  });

  describe('disconnect and reconnect', () => {
    it('clears the address everywhere and refuses to sign after disconnecting', async () => {
      await renderConnected();

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }));
      });

      expect(mocks.freighter.disconnect).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('header-address')).toHaveTextContent('disconnected');
      expect(screen.getByTestId('signing-as')).toHaveTextContent('not signing');
      expect(switcherButton()).toHaveAccessibleName('Wallet: Freighter');
      expect(localStorage.getItem('vaultdao_wallet_connected')).toBeNull();
      expect(localStorage.getItem('vaultdao_last_account')).toBeNull();
      await expect(wallet.signTransaction('AAAA-tx')).rejects.toThrow('Wallet not connected');
    });

    it('reconnects and shows the connected account again', async () => {
      await renderConnected();
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }));
      });
      expect(screen.getByTestId('header-address')).toHaveTextContent('disconnected');

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
      });

      await waitFor(() => expect(screen.getByTestId('header-address')).toHaveTextContent(ACCOUNT_A));
      expect(switcherButton()).toHaveAccessibleName(`Wallet: Freighter, account ${SHORT_A}`);
      expect(localStorage.getItem('vaultdao_wallet_connected')).toBe('true');
      await expect(wallet.signTransaction('AAAA-tx')).resolves.toBe('signed:AAAA-tx');
    });

    it('does not reuse a switched account after reconnecting', async () => {
      await renderConnected();
      await switchToAccount(SHORT_B);
      expect(screen.getByTestId('header-address')).toHaveTextContent(ACCOUNT_B);

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }));
      });
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
      });

      // The wallet reports ACCOUNT_A on connect; the UI must follow the wallet.
      await waitFor(() => expect(screen.getByTestId('header-address')).toHaveTextContent(ACCOUNT_A));
      expect(screen.getByTestId('signing-as')).not.toHaveTextContent(ACCOUNT_B);
    });

    it('stays disconnected when no session was remembered', async () => {
      renderSwitcher();
      await waitFor(() => expect(wallet.selectedWalletId).toBe('freighter'));

      expect(screen.getByTestId('header-address')).toHaveTextContent('disconnected');
      expect(switcherButton()).toHaveAccessibleName('Wallet: Freighter');
      expect(mocks.freighter.getPublicKey).not.toHaveBeenCalled();
    });

    it('lists no accounts and reports no wallets when none are detected', () => {
      render(
        <WalletSwitcher availableWallets={[]} selectedWalletId={null} onSelect={vi.fn()} />
      );
      expect(switcherButton()).toHaveAccessibleName('Wallet: Select wallet');
      openMenu();
      expect(screen.getByText('No wallets detected')).toBeInTheDocument();
    });
  });
});
