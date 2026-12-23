import { useState, useEffect, useCallback, useRef } from 'react';
import type { ReactNode } from 'react';
import { useToast } from './ToastContext';
import { WalletContext } from './WalletContextProps';
import type { WalletType } from './WalletContextProps';
import { detectAvailableWallets, getAdapterById } from '../adapters';
import type { WalletAdapter } from '../adapters';
import { useIdleTimer } from '../hooks/useIdleTimer';
import { env } from '../config/env';

const PREFERRED_WALLET_KEY = 'vaultdao_preferred_wallet';
const WALLET_CONNECTED_KEY = 'vaultdao_wallet_connected';
const LAST_ACCOUNT_KEY = 'vaultdao_last_account';

export const WalletProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [availableWallets, setAvailableWallets] = useState<WalletAdapter[]>([]);
  const [selectedWalletId, setSelectedWalletId] = useState<WalletType | null>(null);
  const [connected, setConnected] = useState(false);
  const [address, setAddress] = useState<string | null>(null);
  const [network, setNetwork] = useState<string | null>(null);
  const [availableAccounts, setAvailableAccounts] = useState<string[]>([]);
  const [accountRole, setAccountRole] = useState<string | null>(null);
  const activeAdapterRef = useRef<WalletAdapter | null>(null);
  // Bumped whenever the signing account changes (switch, disconnect) so a
  // signature requested for the previous account is never handed back.
  const signingEpochRef = useRef(0);
  const { showToast } = useToast();
  const [showWarningModal, setShowWarningModal] = useState(false);
  const [countdown, setCountdown] = useState(60);

  const detectWallets = useCallback(async () => {
    const wallets = await detectAvailableWallets();
    setAvailableWallets(wallets);
    return wallets;
  }, []);

  const savePreferredWallet = useCallback((id: string) => {
    try {
      localStorage.setItem(PREFERRED_WALLET_KEY, id);
    } catch {
      // ignore
    }
  }, []);

  const validateNetwork = useCallback(
    async (adapter: WalletAdapter) => {
      try {
        const currentNetwork = await adapter.getNetwork();
        setNetwork(currentNetwork);
        if (currentNetwork && currentNetwork !== 'TESTNET' && currentNetwork !== 'testnet' && connected) {
          showToast('Please switch to Stellar Testnet in your wallet', 'warning');
        }
        return currentNetwork;
      } catch {
        return null;
      }
    },
    [connected, showToast]
  );

  const updateWalletState = useCallback(
    async (adapter: WalletAdapter) => {
      try {
        const pubkey = await adapter.getPublicKey();
        if (activeAdapterRef.current !== adapter) {
          return false;
        }
        if (pubkey) {
          setAddress(pubkey);
          setConnected(true);
          activeAdapterRef.current = adapter;
          await validateNetwork(adapter);
          // Persist last-used account
          try { localStorage.setItem(LAST_ACCOUNT_KEY, pubkey); } catch { /* ignore */ }
          // Fetch all accounts if adapter supports it
          if (typeof (adapter as any).getAccounts === 'function') {
            try {
              const accounts: string[] = await (adapter as any).getAccounts();
              setAvailableAccounts(accounts);
            } catch {
              setAvailableAccounts([pubkey]);
            }
          } else {
            setAvailableAccounts([pubkey]);
          }
          return true;
        } else {
          setAddress(null);
          setConnected(false);
          activeAdapterRef.current = null;
          setAvailableAccounts([]);
          setAccountRole(null);
          localStorage.removeItem(WALLET_CONNECTED_KEY);
          localStorage.removeItem(LAST_ACCOUNT_KEY);
        }
      } catch (e) {
        console.error('Failed to update wallet state', e);
      }
      return false;
    },
    [validateNetwork]
  );

  // On mount: detect wallets, set selected wallet, then attempt auto-reconnect
  // if the user had previously connected. All in one effect to avoid the race
  // condition where the reconnect effect fires before selectedWalletId is set.
  useEffect(() => {
    let cancelled = false;
    detectWallets().then(async (wallets) => {
      if (cancelled) return;

      const preferred = localStorage.getItem(PREFERRED_WALLET_KEY);
      const id = preferred && getAdapterById(preferred) ? preferred : wallets[0]?.id ?? null;
      if (id) setSelectedWalletId(id as WalletType);

      const wasConnected = localStorage.getItem(WALLET_CONNECTED_KEY);
      if (!wasConnected || !id) return;

      const adapter = getAdapterById(id);
      if (!adapter) return;

      try {
        const available = await adapter.isAvailable();
        if (!cancelled && available) {
          activeAdapterRef.current = adapter;
          const reconnected = await updateWalletState(adapter);
          // updateWalletState swallows adapter errors; if the reconnect didn't
          // take, drop the persisted flag so we don't retry on every load.
          if (!reconnected && !cancelled && activeAdapterRef.current === adapter) {
            activeAdapterRef.current = null;
            localStorage.removeItem(WALLET_CONNECTED_KEY);
          }
        } else if (!cancelled) {
          // Stored wallet no longer available — clear persisted state silently
          localStorage.removeItem(WALLET_CONNECTED_KEY);
        }
      } catch {
        // Auto-reconnect failed — clear persisted state without crashing
        if (!cancelled) localStorage.removeItem(WALLET_CONNECTED_KEY);
      }
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Poll wallet state while connected to catch external disconnects
  // Pause polling when tab is hidden to save resources
  useEffect(() => {
    if (!selectedWalletId || !connected) return;
    const adapter = getAdapterById(selectedWalletId);
    if (!adapter || !adapter.isAvailable) return;

    let interval: NodeJS.Timeout | null = null;

    const startPolling = () => {
      if (interval) return; // Already polling
      interval = setInterval(async () => {
        if (await adapter.isAvailable()) {
          await updateWalletState(adapter);
        }
      }, 3000);
    };

    const stopPolling = () => {
      if (interval) {
        clearInterval(interval);
        interval = null;
      }
    };

    const handleVisibilityChange = async () => {
      if (document.visibilityState === 'hidden') {
        stopPolling();
      } else {
        // Tab became visible - check state once immediately, then resume polling
        if (await adapter.isAvailable()) {
          await updateWalletState(adapter);
        }
        startPolling();
      }
    };

    // Start polling if tab is visible
    if (document.visibilityState === 'visible') {
      startPolling();
    }

    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      stopPolling();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
     
  }, [selectedWalletId, connected, updateWalletState]);

  const connect = useCallback(async (walletType?: WalletType): Promise<boolean> => {
    // Re-detect right before connect so a freshly installed / late-injected
    // extension is visible (Freighter content scripts can load after first paint).
    const wallets = await detectWallets();
    const targetWalletId = walletType ?? selectedWalletId;
    const adapter =
      (targetWalletId ? getAdapterById(targetWalletId) : undefined) ??
      wallets[0] ??
      availableWallets[0];

    if (!adapter) {
      showToast('No wallet selected. Please install Freighter, Albedo, or Rabet.', 'error');
      window.open('https://www.freighter.app/', '_blank');
      return false;
    }
    setSelectedWalletId(adapter.id as WalletType);

    let isAvailable = await adapter.isAvailable();
    if (!isAvailable) {
      await new Promise((r) => setTimeout(r, 400));
      isAvailable = await adapter.isAvailable();
    }
    if (!isAvailable) {
      showToast(`${adapter.name} not found. Install the extension, then refresh and try again.`, 'error');
      window.open(adapter.url, '_blank');
      return false;
    }

    try {
      const connectedAccount = await adapter.connect();
      activeAdapterRef.current = adapter;
      // Prefer the key returned by connect(); fall back to adapter state sync.
      if (connectedAccount?.publicKey) {
        setAddress(connectedAccount.publicKey);
        setConnected(true);
        if (connectedAccount.network) setNetwork(connectedAccount.network);
        setAvailableAccounts([connectedAccount.publicKey]);
        try { localStorage.setItem(LAST_ACCOUNT_KEY, connectedAccount.publicKey); } catch { /* ignore */ }
        localStorage.setItem(WALLET_CONNECTED_KEY, 'true');
        savePreferredWallet(adapter.id);
        showToast('Wallet connected successfully!', 'success');
        const net = connectedAccount.network ?? (await adapter.getNetwork());
        if (net && net !== 'TESTNET' && net !== 'testnet' && net !== 'Test SDF Network ; September 2015') {
          showToast('Application works best on Testnet — switch network in your wallet.', 'warning');
        }
        return true;
      }

      const success = await updateWalletState(adapter);
      if (success) {
        localStorage.setItem(WALLET_CONNECTED_KEY, 'true');
        savePreferredWallet(adapter.id);
        showToast('Wallet connected successfully!', 'success');
        return true;
      }
      return false;
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Connection failed';
      showToast(msg, 'error');
      return false;
    }
  }, [selectedWalletId, availableWallets, detectWallets, updateWalletState, savePreferredWallet, showToast]);

  const disconnect = useCallback(async () => {
    signingEpochRef.current += 1;
    setConnected(false);
    setAddress(null);
    setNetwork(null);
    localStorage.removeItem(WALLET_CONNECTED_KEY);
    localStorage.removeItem(LAST_ACCOUNT_KEY);
    localStorage.removeItem(PREFERRED_WALLET_KEY);

    const adapter = activeAdapterRef.current;
    if (adapter) {
      try {
        await adapter.disconnect();
      } catch {
        // ignore
      }
      activeAdapterRef.current = null;
    }
    showToast('Wallet disconnected', 'info');
  }, [showToast]);

  const { resetTimer } = useIdleTimer({
    timeoutMs: env.walletIdleTimeoutMs ?? 15 * 60 * 1000,
    onIdle: () => {
      setShowWarningModal(false);
      disconnect();
    },
    onCountdown: (remainingSeconds) => {
      if (remainingSeconds > 0) {
        setShowWarningModal(true);
        setCountdown(remainingSeconds);
      } else {
        setShowWarningModal(false);
      }
    },
    warningSeconds: 60,
    enabled: connected,
  });

  const keepSessionAlive = useCallback(() => {
    setShowWarningModal(false);
    resetTimer();
  }, [resetTimer]);

  const switchWallet = useCallback((adapter: WalletAdapter) => {
    signingEpochRef.current += 1;
    setSelectedWalletId(adapter.id as WalletType);
    savePreferredWallet(adapter.id);
    if (connected) {
      disconnect();
    }
  }, [connected, disconnect, savePreferredWallet]);

  const switchAccount = useCallback(async (account: string) => {
    // Clear any pending transaction state
    const adapter = activeAdapterRef.current;
    if (!adapter) return;
    signingEpochRef.current += 1;
    setAddress(account);
    try { localStorage.setItem(LAST_ACCOUNT_KEY, account); } catch { /* ignore */ }
    // Emit analytics event
    try {
      const { trackedFetch } = await import('../utils/apiTracking');
      void trackedFetch('/api/v1/analytics/events', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ event: 'wallet_switched', account: account.slice(0, 8) }),
      }).catch(() => { /* non-critical */ });
    } catch { /* ignore */ }
    showToast(`Switched to ${account.slice(0, 6)}...${account.slice(-4)}`, 'info');
  }, [showToast]);

  const signTransaction = useCallback(
    async (xdr: string, options?: { network?: string }): Promise<string> => {
      const adapter = activeAdapterRef.current;
      if (!adapter) throw new Error('Wallet not connected');
      const epoch = signingEpochRef.current;
      const signed = await adapter.signTransaction(xdr, options);
      if (signingEpochRef.current !== epoch) {
        throw new Error('Wallet account changed while signing. Please review and confirm the transaction again.');
      }
      return signed;
    },
    []
  );

  return (
    <WalletContext.Provider
      value={{
        isConnected: connected,
        isInstalled: availableWallets.length > 0,
        address,
        network,
        walletType: (activeAdapterRef.current?.id ?? selectedWalletId) as WalletType | null,
        connect,
        disconnect,
        availableWallets,
        selectedWalletId,
        setSelectedWallet: (id: WalletType) => setSelectedWalletId(id),
        switchWallet,
        signTransaction,
        detectWallets,
        availableAccounts,
        switchAccount,
        accountRole,
      }}
    >
      {children}
      {showWarningModal && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black bg-opacity-70" role="dialog" aria-modal="true" data-testid="idle-warning-modal">
          <div className="bg-gray-800 rounded-xl border border-gray-700 w-full max-w-md p-6 space-y-6">
            <h3 className="text-xl font-bold text-yellow-400">Session Warning</h3>
            <p className="text-gray-300">Session expiring in {countdown}s</p>
            <div className="flex justify-end gap-3">
              <button
                onClick={keepSessionAlive}
                className="px-6 py-2 bg-purple-600 hover:bg-purple-700 text-white rounded-lg font-medium transition-colors"
                data-testid="idle-keep-alive-btn"
              >
                Keep Active
              </button>
            </div>
          </div>
        </div>
      )}
    </WalletContext.Provider>
  );
};
