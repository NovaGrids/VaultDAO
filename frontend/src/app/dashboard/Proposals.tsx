"use client";

import React, { useState, useMemo, useEffect, useRef } from 'react';
import { ArrowUpRight, Clock, SearchX, Check, Loader2, GitCompare, FileText, Plus, Activity } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import type { NewProposalFormData } from '../../components/modals/NewProposalModal';
import NewProposalModal from '../../components/modals/NewProposalModal';
import ProposalDetailModal from '../../components/modals/ProposalDetailModal';
import ConfirmationModal from '../../components/modals/ConfirmationModal';
import ProposalFilters, { type FilterState } from '../../components/proposals/ProposalFilters';
import ProposalComparison from '../../components/ProposalComparison';
import TransactionSimulatorModal from '../../components/TransactionSimulatorModal';
import { VaultSimulatorModal } from '../../components/VaultSimulatorModal';
import { useToast } from '../../hooks/useToast';
import { useOptimisticUpdate } from '../../hooks/useOptimisticUpdate';
import { useVaultContract } from '../../hooks/useVaultContract';
import { useProposals } from '../../hooks/useProposals';
import { useWallet } from '../../hooks/useWallet';
import { filtersToSearchParams, searchParamsToFilters } from '../../utils/search';
import { ProposalSearchIndex } from '../../utils/proposalSearchIndex';
import { stroopsToDecimal } from '../../utils/amount';
import { useActionReadiness } from '../../hooks/useActionReadiness';
import { useRealtime } from '../../context/RealtimeContext';
import type { TokenInfo, TokenBalance } from '../../types';
import { DEFAULT_TOKENS } from '../../constants/tokens';
import VoiceCommands from '../../components/VoiceCommands';
import ReadinessWarning from '../../components/ReadinessWarning';
import { nativeToScVal, Address, xdr } from '@stellar/stellar-sdk';
import { env } from '../../config/env';

const CopyButton = ({ text }: { text: string }) => (
  <button
    onClick={(e) => { e.stopPropagation(); void navigator.clipboard.writeText(text); }}
    className="p-1 hover:bg-gray-700 rounded text-gray-400"
    title="Copy address"
  >
    <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>
  </button>
);

const StatusBadge = ({ status }: { status: string }) => {
  const colors: Record<string, string> = {
    Pending: 'bg-yellow-500/10 text-yellow-500',
    Approved: 'bg-green-500/10 text-green-500',
    Rejected: 'bg-red-500/10 text-red-500',
    Executed: 'bg-blue-500/10 text-blue-500',
  };
  return (
    <span className={`px-3 py-1 rounded-full text-xs font-medium ${colors[status] || 'bg-gray-500/10 text-gray-500'}`}>
      {status}
    </span>
  );
};

export interface Proposal {
  id: string;
  proposer: string;
  recipient: string;
  amount: string;
  token: string;
  tokenSymbol?: string;
  memo: string;
  status: string;
  approvals: number;
  threshold: number;
  approvedBy: string[];
  createdAt: string;
  tags?: string[];
}

const Proposals: React.FC = () => {
  const { notify, showToast } = useToast();
  const { execute: optimisticExecute } = useOptimisticUpdate<Proposal[]>();
  const { rejectProposal, approveProposal, executeProposal, getUserRole, getTokenBalances, getVaultConfig } = useVaultContract();
  const { address } = useWallet();
  const { isReady, checkReady } = useActionReadiness();
  const { subscribe, updatePresence, connectionStatus, trackEvent } = useRealtime();

  const {
    proposals,
    loading,
    error: proposalsError,
    refetch: refetchProposals,
  } = useProposals();

  const [localProposals, setLocalProposals] = useState<Proposal[]>([]);
  const [approvingIds, setApprovingIds] = useState<Set<string>>(new Set());
  const [executingIds, setExecutingIds] = useState<Set<string>>(new Set());
  const [userRole, setUserRole] = useState<number>(0);
  const [showNewProposalModal, setShowNewProposalModal] = useState(false);
  const [selectedProposal, setSelectedProposal] = useState<Proposal | null>(null);
  const [showRejectModal, setShowRejectModal] = useState(false);
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [tokenBalances, setTokenBalances] = useState<TokenBalance[]>([]);
  const [proposalSpendingLimit, setProposalSpendingLimit] = useState<string | undefined>(undefined);
  const [showComparison, setShowComparison] = useState(false);
  const [selectedForComparison, setSelectedForComparison] = useState<Set<string>>(new Set());

  // Vault Simulator modal state
  const [vaultSimulatorOpen, setVaultSimulatorOpen] = useState(false);
  const [simulatorSelectedProposalId, setSimulatorSelectedProposalId] = useState<string | undefined>(undefined);

  // Simulator modal state
  const [simulatorOpen, setSimulatorOpen] = useState(false);
  const [simulatorConfig, setSimulatorConfig] = useState<{
    functionName: string;
    args: xdr.ScVal[];
    actionLabel: string;
    params?: Record<string, unknown>;
    onProceed: () => Promise<void>;
  } | null>(null);

  const [searchParams, setSearchParams] = useSearchParams();

  const [activeFilters, setActiveFilters] = useState<FilterState>(() => {
    const defaults: FilterState = {
      search: '',
      statuses: [],
      dateRange: { from: '', to: '' },
      amountRange: { min: '', max: '' },
      sortBy: 'newest',
      tags: [],
    };
    return searchParamsToFilters(searchParams, defaults);
  });

  // Sync state to URL
  useEffect(() => {
    const params = filtersToSearchParams(activeFilters);
    if (params.toString() !== searchParams.toString()) {
      setSearchParams(params, { replace: true });
    }
  }, [activeFilters, searchParams, setSearchParams]);

  // Sync URL to state (for back/forward navigation)
  useEffect(() => {
    const defaults: FilterState = {
      search: '',
      statuses: [],
      dateRange: { from: '', to: '' },
      amountRange: { min: '', max: '' },
      sortBy: 'newest',
      tags: [],
    };
    const newFilters = searchParamsToFilters(searchParams, defaults);
    // Compare against the latest state via the updater rather than the
    // activeFilters captured by this render, so a stale closure can never
    // overwrite a newer filter change with old URL state.
    setActiveFilters((prev) =>
      JSON.stringify(newFilters) === JSON.stringify(prev) ? prev : newFilters
    );
  }, [searchParams]);

  const [newProposalForm, setNewProposalForm] = useState<NewProposalFormData>({
    recipient: '',
    token: 'NATIVE',
    amount: '',
    memo: '',
  });
  const [selectedToken, setSelectedToken] = useState<TokenInfo | null>(null);

  // Fetch token balances
  useEffect(() => {
    const fetchBalances = async () => {
      try {
        const balances = await getTokenBalances();
        setTokenBalances(balances.map((b: TokenBalance) => ({ ...b, isLoading: false })));
      } catch (error) {
        console.error('Failed to fetch token balances:', error);
        // Set default tokens with zero account balances
        setTokenBalances(DEFAULT_TOKENS.map(token => ({
          token,
          balance: '0',
          isLoading: false,
        })));
      }
    };
    fetchBalances();
  }, [getTokenBalances]);

  // Fetch current user's role for action gating
  useEffect(() => {
    getUserRole().then(setUserRole).catch(() => setUserRole(0));
  }, [getUserRole]);

  // Fetch the per-proposal spending limit for real-time amount validation
  useEffect(() => {
    getVaultConfig()
      .then((config) => setProposalSpendingLimit(stroopsToDecimal(config.spendingLimit).toString()))
      .catch(() => setProposalSpendingLimit(undefined));
  }, [getVaultConfig]);

  // Sync real proposals into local state (local state handles optimistic updates)
  useEffect(() => {
    setLocalProposals(proposals);
  }, [proposals]);

  // Full-text search index over proposals (id, recipient, memo, amount, status).
  // Kept as a single long-lived instance and updated incrementally per
  // changed/added/removed proposal rather than rebuilt on every render.
  const searchIndexRef = useRef(new ProposalSearchIndex());
  const indexedProposalsRef = useRef<Map<string, Proposal>>(new Map());

  useEffect(() => {
    const index = searchIndexRef.current;
    const previous = indexedProposalsRef.current;
    const seen = new Set<string>();

    for (const proposal of localProposals) {
      seen.add(proposal.id);
      const prior = previous.get(proposal.id);
      if (!prior || prior !== proposal) {
        index.upsert({
          id: proposal.id,
          recipient: proposal.recipient,
          proposer: proposal.proposer,
          memo: proposal.memo,
          amount: proposal.amount,
          status: proposal.status,
        });
      }
    }

    for (const id of previous.keys()) {
      if (!seen.has(id)) {
        index.remove(id);
      }
    }

    indexedProposalsRef.current = new Map(localProposals.map((p) => [p.id, p]));
  }, [localProposals]);

  // Runs after the index-update effect above (effects fire in declaration
  // order within a commit), so this always queries the freshly-updated index.
  const [searchMatchedIds, setSearchMatchedIds] = useState<Set<string> | null>(null);
  useEffect(() => {
    const query = activeFilters.search.trim();
    setSearchMatchedIds(query ? new Set(searchIndexRef.current.search(activeFilters.search)) : null);
  }, [activeFilters.search, localProposals]);

  // Subscribe to real-time proposal updates
  useEffect(() => {
    updatePresence('online', 'Proposals');

    const unsubscribers = [
      subscribe('proposal_created', (data: Proposal) => {
        const eventId = `created-${data.id}`;
        if (!trackEvent(eventId)) return;
        setLocalProposals((prev) => [data, ...prev]);
        notify('new_proposal', `New proposal #${data.id} created`, 'info');
      }),
      subscribe('proposal_updated', (data: { id: string; updates: Partial<Proposal> }) => {
        setLocalProposals((prev) =>
          prev.map((p) => (p.id === data.id ? { ...p, ...data.updates } : p))
        );
      }),
      subscribe('proposal_approved', (data: { id: string; approver: string; eventId?: string }) => {
        const eventId = data.eventId ?? `approved-${data.id}-${data.approver}`;
        if (!trackEvent(eventId)) return;
        setLocalProposals((prev) =>
          prev.map((p) => {
            if (p.id === data.id) {
              if (p.approvedBy.includes(data.approver)) return p;
              const newApprovals = p.approvals + 1;
              const newApprovedBy = [...p.approvedBy, data.approver];
              return {
                ...p,
                approvals: newApprovals,
                approvedBy: newApprovedBy,
                status: newApprovals >= p.threshold ? 'Approved' : p.status,
              };
            }
            return p;
          })
        );
        notify('proposal_approved', `Proposal #${data.id} approved`, 'success');
      }),
      subscribe('proposal_rejected', (data: { id: string; eventId?: string }) => {
        const eventId = data.eventId ?? `rejected-${data.id}`;
        if (!trackEvent(eventId)) return;
        setLocalProposals((prev) =>
          prev.map((p) => (p.id === data.id ? { ...p, status: 'Rejected' } : p))
        );
        notify('proposal_rejected', `Proposal #${data.id} rejected`, 'error');
      }),
    ];

    return () => {
      unsubscribers.forEach((unsub) => unsub());
    };
  }, [subscribe, updatePresence, notify, trackEvent]);

  // Filter proposals by token and other filters
  const filteredProposals = useMemo(() => {
    const filtered = localProposals.filter((p) => {
      // Search filter (full-text index; supports operators like
      // `recipient:alice amount:>1000`)
      const matchesSearch = searchMatchedIds === null || searchMatchedIds.has(p.id);

      // Status filter
      const matchesStatus =
        activeFilters.statuses.length === 0 || activeFilters.statuses.includes(p.status);

      // Amount filter
      const amount = parseFloat(p.amount.replace(/,/g, ''));
      const min = activeFilters.amountRange.min ? parseFloat(activeFilters.amountRange.min) : -Infinity;
      const max = activeFilters.amountRange.max ? parseFloat(activeFilters.amountRange.max) : Infinity;
      const matchesAmount = amount >= min && amount <= max;

      // Date filter
      const proposalDate = new Date(p.createdAt).getTime();
      const from = activeFilters.dateRange.from ? new Date(activeFilters.dateRange.from).getTime() : -Infinity;
      const to = activeFilters.dateRange.to ? new Date(activeFilters.dateRange.to).setHours(23, 59, 59, 999) : Infinity;
      const matchesDate = proposalDate >= from && proposalDate <= to;

      // Tags filter
      const matchesTags =
        !activeFilters.tags ||
        activeFilters.tags.length === 0 ||
        (Array.isArray(p.tags) && activeFilters.tags.some((t) => p.tags?.includes(t)));

      return matchesSearch && matchesStatus && matchesAmount && matchesDate && matchesTags;
    });

    return [...filtered].sort((a, b) => {
      const dateA = new Date(a.createdAt).getTime();
      const dateB = new Date(b.createdAt).getTime();
      const amtA = parseFloat(a.amount.replace(/,/g, ''));
      const amtB = parseFloat(b.amount.replace(/,/g, ''));

      switch (activeFilters.sortBy) {
        case 'oldest': return dateA - dateB;
        case 'highest': return amtB - amtA;
        case 'lowest': return amtA - amtB;
        default: return dateB - dateA;
      }
    });
  }, [localProposals, activeFilters, searchMatchedIds]);

  const handleRejectConfirm = async () => {
    if (!rejectingId) return;
    const { ready, message } = checkReady();
    if (!ready) {
      notify('proposal_rejected', message ?? 'Not ready', 'error');
      setShowRejectModal(false);
      setRejectingId(null);
      return;
    }
    try {
      await rejectProposal(Number(rejectingId));
      setLocalProposals(prev => prev.map(p => p.id === rejectingId ? { ...p, status: 'Rejected' } : p));
      notify('proposal_rejected', `Proposal #${rejectingId} rejected`, 'success');
    } catch (err: unknown) {
      const errorMessage = err instanceof Error ? err.message : 'Failed to reject';
      notify('proposal_rejected', errorMessage, 'error');
    } finally {
      setShowRejectModal(false);
      setRejectingId(null);
    }
  };

  const handleApprove = async (proposalId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const { ready, message } = checkReady();
    if (!ready) {
      notify('proposal_rejected', message ?? 'Not ready', 'error');
      return;
    }

    // Build simulator args
    const approverAddr = address!;
    const simArgs: xdr.ScVal[] = [
      new Address(approverAddr).toScVal(),
      nativeToScVal(BigInt(proposalId), { type: 'u64' }),
    ];

    const doApprove = async () => {
      setApprovingIds(prev => new Set(prev).add(proposalId));
      try {
        await optimisticExecute(setLocalProposals, {
          metricLabel: 'approve_proposal',
          applyUpdate: (prev) => prev.map(p => {
            if (p.id === proposalId) {
              const newApprovals = p.approvals + 1;
              const newApprovedBy = [...p.approvedBy, address!];
              return {
                ...p,
                approvals: newApprovals,
                approvedBy: newApprovedBy,
                status: newApprovals >= p.threshold ? 'Approved' : p.status,
              };
            }
            return p;
          }),
          performAction: async () => { await approveProposal(Number(proposalId)); },
          onSuccess: () => {
            notify('proposal_approved', `Proposal #${proposalId} approved successfully`, 'success');
          },
          onError: (err) => {
            const errorMessage = err.message || 'Failed to approve proposal';
            showToast(errorMessage, 'error');
          },
        });
      } finally {
        setApprovingIds(prev => {
          const newSet = new Set(prev);
          newSet.delete(proposalId);
          return newSet;
        });
      }
    };

    setSimulatorConfig({
      functionName: 'approve_proposal',
      args: simArgs,
      actionLabel: 'Approve Proposal',
      params: { proposalId },
      onProceed: doApprove,
    });
    setSimulatorOpen(true);
  };

  // Initialize selected token when tokenBalances load
  useEffect(() => {
    if (!selectedToken && tokenBalances.length > 0) {
      const xlmToken = tokenBalances.find(tb => tb.token.address === 'NATIVE');
      if (xlmToken) {
        setSelectedToken(xlmToken.token);
      } else {
        setSelectedToken(tokenBalances[0].token);
      }
    }
  }, [selectedToken, tokenBalances]);

  const isSigner = userRole >= 1;

  const handleExecute = async (proposalId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const { ready, message } = checkReady();
    if (!ready) {
      notify('proposal_rejected', message ?? 'Not ready', 'error');
      return;
    }

    const executorAddr = address!;
    const simArgs: xdr.ScVal[] = [
      new Address(executorAddr).toScVal(),
      nativeToScVal(BigInt(proposalId), { type: 'u64' }),
    ];

    const doExecute = async () => {
      setExecutingIds(prev => new Set(prev).add(proposalId));
      try {
        await executeProposal(Number(proposalId));
        setLocalProposals(prev => prev.map(p => p.id === proposalId ? { ...p, status: 'Executed' } : p));
        notify('proposal_executed', `Proposal #${proposalId} executed successfully`, 'success');
      } catch (err: unknown) {
        const errorMessage = err instanceof Error ? err.message : 'Failed to execute proposal';
        notify('proposal_rejected', errorMessage, 'error');
      } finally {
        setExecutingIds(prev => { const s = new Set(prev); s.delete(proposalId); return s; });
      }
    };

    setSimulatorConfig({
      functionName: 'execute_proposal',
      args: simArgs,
      actionLabel: 'Execute Proposal',
      params: { proposalId },
      onProceed: doExecute,
    });
    setSimulatorOpen(true);
  };

  /**
   * Optimistic approve triggered from ProposalDetailModal.
   * Immediately updates localProposals, then calls the RPC. On failure,
   * localProposals is rolled back and a toast with the real error is shown.
   */
  const handleApproveFromModal = async (proposalId: string): Promise<void> => {
    const { ready, message } = checkReady();
    if (!ready) {
      showToast(message ?? 'Not ready', 'error');
      return;
    }
    setApprovingIds(prev => new Set(prev).add(proposalId));
    try {
      await optimisticExecute(setLocalProposals, {
        metricLabel: 'approve_proposal_modal',
        applyUpdate: (prev) => prev.map(p => {
          if (p.id === proposalId) {
            const newApprovals = p.approvals + 1;
            const newApprovedBy = [...p.approvedBy, address!];
            return {
              ...p,
              approvals: newApprovals,
              approvedBy: newApprovedBy,
              status: newApprovals >= p.threshold ? 'Approved' : p.status,
            };
          }
          return p;
        }),
        performAction: async () => { await approveProposal(Number(proposalId)); },
        onSuccess: () => {
          notify('proposal_approved', `Proposal #${proposalId} approved successfully`, 'success');
        },
        onError: (err) => {
          showToast(err.message || 'Failed to approve proposal', 'error');
        },
      });
    } finally {
      setApprovingIds(prev => {
        const newSet = new Set(prev);
        newSet.delete(proposalId);
        return newSet;
      });
    }
  };

  return (
    <div className="space-y-6 pb-10">
      <div className="max-w-7xl mx-auto">
        {env.demoMode ? (
          <div className="mb-4 rounded-lg bg-purple-500/10 border border-purple-500/30 px-4 py-2 text-sm text-purple-300">
            Demo mode — exploring seeded treasury data. Connect a wallet anytime to use live testnet actions.
          </div>
        ) : (
          <ReadinessWarning />
        )}
        {connectionStatus === 'connecting' && (
          <div className="mb-4 flex items-center gap-2 rounded-lg bg-yellow-500/10 border border-yellow-500/30 px-4 py-2 text-sm text-yellow-400">
            <Loader2 size={14} className="animate-spin" />
            Reconnecting to realtime updates…
          </div>
        )}
        {connectionStatus === 'error' && (
          <div className="mb-4 rounded-lg bg-red-500/10 border border-red-500/30 px-4 py-2 text-sm text-red-400">
            Realtime updates unavailable. Data may be stale.
          </div>
        )}
        <div className="flex justify-between items-center mb-8">
          <h1 className="text-3xl font-bold">Proposals</h1>
          <div className="flex items-center gap-3">
            <Link to="/dashboard/proposals/graph" className="text-sm underline">
              View graph
            </Link>
            {selectedForComparison.size > 0 && (
              <button
                onClick={() => setShowComparison(true)}
                className="bg-blue-600 hover:bg-blue-700 px-4 py-2 rounded-lg transition flex items-center gap-2"
              >
                <GitCompare size={18} />
                <span>Compare ({selectedForComparison.size})</span>
              </button>
            )}
            <button
              onClick={() => {
                setSimulatorSelectedProposalId(undefined);
                setVaultSimulatorOpen(true);
              }}
              className="bg-purple-600/20 hover:bg-purple-600/30 text-purple-300 border border-purple-500/30 px-4 py-2 rounded-lg transition flex items-center gap-2"
            >
              <Activity size={18} />
              <span>Scenario Simulator</span>
            </button>
            <button
              onClick={() => {
                const { ready, message } = checkReady();
                if (!ready) { notify('proposal_rejected', message ?? 'Not ready', 'error'); return; }
                setShowNewProposalModal(true);
              }}
              disabled={!isReady}
              className="bg-purple-600 hover:bg-purple-700 disabled:bg-gray-700 disabled:cursor-not-allowed px-6 py-2 rounded-lg transition"
            >
              New Proposal
            </button>
          </div>
        </div>

        <ProposalFilters
          proposalCount={filteredProposals.length}
          onFilterChange={setActiveFilters}
          proposals={localProposals}
        />

        <div className="mt-6 grid grid-cols-1 gap-4">
          {loading ? (
            <div className="flex flex-col items-center justify-center py-12 px-4 bg-gray-800/20 rounded-3xl border border-dashed border-gray-700">
              <Loader2 size={40} className="text-purple-400 animate-spin mb-4" />
              <p className="text-gray-400 text-lg font-medium">Loading proposals...</p>
            </div>
          ) : proposalsError ? (
            <div className="flex flex-col items-center justify-center py-12 px-4 bg-gray-800/20 rounded-3xl border border-dashed border-red-700/50">
              <p className="text-red-400 text-lg font-medium mb-3">{proposalsError}</p>
              <button
                onClick={() => void refetchProposals()}
                className="bg-purple-600 hover:bg-purple-700 px-4 py-2 rounded-lg text-sm transition"
              >
                Retry
              </button>
            </div>
          ) : filteredProposals.length > 0 ? (
            filteredProposals.map((prop) => {
              const isApproving = approvingIds.has(prop.id);
              const isExecuting = executingIds.has(prop.id);
              const hasUserApproved = address ? prop.approvedBy.includes(address) : false;
              const progressPercent = (prop.approvals / prop.threshold) * 100;

              return (
                <div key={prop.id} className="bg-gray-800/50 p-5 rounded-2xl border border-gray-700 hover:border-purple-500/50 transition-all group relative">
                  {/* Checkbox for comparison */}
                  <div className="absolute top-4 right-4 z-10">
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        const newSelection = new Set(selectedForComparison);
                        if (newSelection.has(prop.id)) {
                          newSelection.delete(prop.id);
                        } else {
                          if (newSelection.size < 5) {
                            newSelection.add(prop.id);
                          }
                        }
                        setSelectedForComparison(newSelection);
                      }}
                      className={`w-6 h-6 rounded border-2 flex items-center justify-center transition-colors ${
                        selectedForComparison.has(prop.id)
                          ? 'bg-blue-600 border-blue-600'
                          : 'border-gray-600 hover:border-blue-500'
                      }`}
                      title="Select for comparison"
                    >
                      {selectedForComparison.has(prop.id) && (
                        <svg
                          className="w-4 h-4 text-white"
                          fill="none"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeWidth="2"
                          viewBox="0 0 24 24"
                          stroke="currentColor"
                        >
                          <path d="M5 13l4 4L19 7" />
                        </svg>
                      )}
                    </button>
                  </div>

                  <div onClick={() => setSelectedProposal(prop)} className="cursor-pointer">
                    <div className="flex flex-col gap-4">
                      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
                        <div className="flex items-center gap-4 flex-1">
                        <div className="p-3 bg-gray-900 rounded-xl text-purple-400 group-hover:bg-purple-600 group-hover:text-white transition-colors">
                          <ArrowUpRight size={20} />
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2">
                            <h4 className="text-white font-bold">Proposal #{prop.id}</h4>
                            <CopyButton text={prop.recipient} />
                          </div>
                          <p className="text-sm text-gray-400 truncate max-w-[200px] sm:max-w-md">{prop.memo}</p>
                          <div className="flex items-center gap-3 mt-1 text-xs text-gray-500">
                            <span className="flex items-center gap-1"><Clock size={12} /> {new Date(prop.createdAt).toLocaleDateString()}</span>
                            <span>• {stroopsToDecimal(prop.amount).toLocaleString()} {prop.tokenSymbol || (prop.token === 'NATIVE' ? 'XLM' : prop.token)}</span>
                          </div>
                        </div>
                      </div>
                        <div className="flex items-center gap-3 w-full sm:w-auto justify-end">
                          <StatusBadge status={prop.status} />
                        </div>
                      </div>

                      {prop.status === 'Pending' && (
                      <div className="flex flex-col gap-3 pt-3 border-t border-gray-700/50">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div className="flex-1">
                            <div className="flex items-center justify-between mb-2">
                              <span className="text-sm text-gray-400">
                                Approvals: <span className="text-white font-semibold">{prop.approvals}/{prop.threshold}</span>
                              </span>
                              {prop.approvals >= prop.threshold && (
                                <span className="text-xs text-green-400 font-medium">Ready to Execute</span>
                              )}
                            </div>
                            <div className="w-full bg-gray-700/30 rounded-full h-2 overflow-hidden">
                              <div
                                className="bg-gradient-to-r from-purple-500 to-purple-600 h-full rounded-full transition-all duration-500"
                                style={{ width: `${Math.min(progressPercent, 100)}%` }}
                              />
                            </div>
                            {prop.approvedBy.length > 0 && (
                              <div className="mt-2 flex flex-wrap gap-1">
                                {prop.approvedBy.map((approver, idx) => (
                                  <span
                                    key={idx}
                                    className={`text-xs px-2 py-1 rounded-full ${approver === address
                                      ? 'bg-purple-500/20 text-purple-300 border border-purple-500/30'
                                      : 'bg-gray-700/50 text-gray-400'
                                      }`}
                                  >
                                    {approver.slice(0, 6)}...{approver.slice(-4)}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                          <div className="flex gap-2 w-full sm:w-auto">
                            {isSigner && address && !hasUserApproved && (
                              <button
                                onClick={(e) => handleApprove(prop.id, e)}
                                disabled={isApproving}
                                className="flex-1 sm:flex-initial bg-purple-600 hover:bg-purple-700 disabled:bg-gray-600 disabled:cursor-not-allowed text-white px-4 py-2 rounded-lg text-sm font-medium transition-colors flex items-center justify-center gap-2"
                              >
                                {isApproving ? (
                                  <>
                                    <Loader2 size={16} className="animate-spin" />
                                    Approving...
                                  </>
                                ) : (
                                  <>
                                    <Check size={16} />
                                    Approve
                                  </>
                                )}
                              </button>
                            )}
                            {hasUserApproved && (
                              <div className="flex-1 sm:flex-initial bg-green-500/10 text-green-400 px-4 py-2 rounded-lg text-sm font-medium flex items-center justify-center gap-2 border border-green-500/30">
                                <Check size={16} />
                                Approved
                              </div>
                            )}
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                setSimulatorSelectedProposalId(prop.id);
                                setVaultSimulatorOpen(true);
                              }}
                              className="flex-1 sm:flex-initial bg-purple-500/10 hover:bg-purple-500 text-purple-400 hover:text-white px-3 py-2 rounded-lg text-sm font-medium transition-colors flex items-center justify-center gap-1.5 border border-purple-500/20"
                              title="Simulate proposal scenario effect"
                            >
                              <Activity size={16} />
                              Simulate
                            </button>
                            {isSigner && (
                            <button
                              onClick={(e) => { e.stopPropagation(); setRejectingId(prop.id); setShowRejectModal(true); }}
                              className="flex-1 sm:flex-initial bg-red-500/10 hover:bg-red-500 text-red-500 hover:text-white px-4 py-2 rounded-lg text-sm font-medium transition-colors"
                            >
                              Reject
                            </button>
                            )}
                          </div>
                        </div>
                      </div>
                    )}
                    {prop.status === 'Approved' && isSigner && (
                      <div className="flex justify-end pt-3 border-t border-gray-700/50">
                        <button
                          onClick={(e) => handleExecute(prop.id, e)}
                          disabled={isExecuting}
                          className="bg-green-600 hover:bg-green-700 disabled:bg-gray-600 disabled:cursor-not-allowed text-white px-4 py-2 rounded-lg text-sm font-medium transition-colors flex items-center gap-2"
                        >
                          {isExecuting ? (
                            <><Loader2 size={16} className="animate-spin" />Executing...</>
                          ) : (
                            <><Check size={16} />Execute</>
                          )}
                        </button>
                      </div>
                    )}
                    </div>
                  </div>
                </div>
              );
            })
          ) : localProposals.length === 0 ? (
            // True empty state — no proposals exist at all
            <div className="flex flex-col items-center justify-center py-20 px-4 bg-gray-800/20 rounded-3xl border border-dashed border-gray-700">
              <div className="p-5 bg-gray-800/60 rounded-2xl mb-6">
                <FileText size={48} className="text-purple-400" />
              </div>
              <h3 className="text-white text-xl font-semibold mb-2">No proposals yet</h3>
              <p className="text-gray-400 text-sm text-center max-w-sm mb-8">
                This vault has no proposals. Create the first one to start the approval process.
              </p>
              <button
                onClick={() => {
                  const { ready, message } = checkReady();
                  if (!ready) { notify('proposal_rejected', message ?? 'Not ready', 'error'); return; }
                  setShowNewProposalModal(true);
                }}
                disabled={!isReady}
                className="flex items-center gap-2 bg-purple-600 hover:bg-purple-700 disabled:bg-gray-700 disabled:cursor-not-allowed px-6 py-3 rounded-lg font-medium transition min-h-[44px]"
              >
                <Plus size={18} />
                Create First Proposal
              </button>
            </div>
          ) : (
            // Filtered empty state — proposals exist but none match current filters
            <div className="flex flex-col items-center justify-center py-16 px-4 bg-gray-800/20 rounded-3xl border border-dashed border-gray-700">
              <SearchX size={48} className="text-gray-600 mb-4" />
              <p className="text-gray-400 text-lg font-medium">No proposals match your filters</p>
              <p className="text-gray-500 text-sm mt-1">Try adjusting or clearing your filters</p>
            </div>
          )}
        </div>

        <NewProposalModal
          isOpen={showNewProposalModal}
          loading={loading}
          selectedTemplateName={null}
          formData={newProposalForm}
          proposalLimit={proposalSpendingLimit}
          availableBalance={
            tokenBalances.find((tb) => tb.token.address === newProposalForm.token)
              ? stroopsToDecimal(
                  tokenBalances.find((tb) => tb.token.address === newProposalForm.token)!.balance,
                ).toString()
              : undefined
          }
          onFieldChange={(f, v) => setNewProposalForm(prev => ({ ...prev, [f]: v }))}
          onAttachmentsChange={(attachments) => setNewProposalForm(prev => ({ ...prev, attachments }))}
          onSubmit={(e) => { e.preventDefault(); setShowNewProposalModal(false); }}
          onOpenTemplateSelector={() => { }}
          onSaveAsTemplate={() => { }}
          onClose={() => setShowNewProposalModal(false)}
        />
        <ProposalDetailModal isOpen={!!selectedProposal} onClose={() => setSelectedProposal(null)} proposal={selectedProposal} onApprove={handleApproveFromModal} />
        <ConfirmationModal isOpen={showRejectModal} title="Reject Proposal" message="Are you sure you want to reject this?" onConfirm={handleRejectConfirm} onCancel={() => setShowRejectModal(false)} showReasonInput={true} isDestructive={true} />
        {showComparison && (
          <ProposalComparison
            proposals={localProposals}
            selectedIds={selectedForComparison}
            onClose={() => setShowComparison(false)}
            onSelectionChange={setSelectedForComparison}
          />
        )}

        <VoiceCommands 
          onCreateProposal={() => setShowNewProposalModal(true)}
          onApprove={() => selectedProposal && handleApprove(selectedProposal.id, {} as React.MouseEvent)}
          onReject={() => selectedProposal && setShowRejectModal(true)}
        />

        <VaultSimulatorModal
          isOpen={vaultSimulatorOpen}
          onClose={() => setVaultSimulatorOpen(false)}
          proposals={localProposals}
          tokenBalances={tokenBalances}
          selectedProposalId={simulatorSelectedProposalId}
        />

      </div>

      {/* Transaction Simulator Modal */}
      {simulatorConfig && (
        <TransactionSimulatorModal
          isOpen={simulatorOpen}
          functionName={simulatorConfig.functionName}
          args={simulatorConfig.args}
          actionLabel={simulatorConfig.actionLabel}
          params={simulatorConfig.params}
          onProceed={simulatorConfig.onProceed}
          onClose={() => { setSimulatorOpen(false); setSimulatorConfig(null); }}
        />
      )}
    </div>
  );
};

export default Proposals;
