//! VaultDAO - Type Definitions
//!
//! Core data structures for the multisig treasury contract.
//!
//! # Gas Optimization Notes

#![allow(clippy::enum_variant_names)]
//!
//! This module implements several gas optimization techniques:
//!
//! 1. **Type Size Optimization**: Using smaller integer types (u32 instead of u64) where
//!    values won't exceed the smaller type's range. This reduces storage and serialization costs.
//!
//! 2. **Storage Packing**: Related fields are grouped in `Packed*` structs to minimize
//!    the number of storage operations. A single storage read/write is cheaper than multiple.
//!
//! 3. **Lazy Loading**: Large optional fields (attachments, conditions) are stored separately
//!    to avoid paying for their serialization when not needed.
//!
//! 4. **Bit Packing**: Boolean flags are combined into a single u8 bitfield where possible.

use soroban_sdk::{contracttype, Address, BytesN, Env, Map, String, Symbol, Vec};

/// Oracle configuration for price feeds
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct VaultOracleConfig {
    /// Address of the oracle contract
    pub address: Address,
    /// Asset symbol for the base currency (e.g., USD)
    pub base_symbol: Symbol,
    /// Maximum age in seconds before price is considered stale
    pub max_staleness: u32,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum OptionalVaultOracleConfig {
    None,
    Some(VaultOracleConfig),
}

/// Price data from an oracle
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct VaultPriceData {
    pub price: i128,
    pub timestamp: u64,
}

/// Initialization configuration - groups all config params to reduce function arguments
#[contracttype]
#[derive(Clone, Debug)]
pub struct InitConfig {
    /// List of authorized signers
    pub signers: Vec<Address>,
    /// Required number of approvals (M in M-of-N). Must be >= 2: a threshold of 1
    /// degrades the vault to a single-signer wallet, so `initialize` rejects it
    /// with `VaultError::ThresholdTooLow`.
    pub threshold: u32,
    /// Minimum number of votes (approvals + abstentions) required before threshold is checked.
    /// Set to 0 to disable quorum enforcement.
    pub quorum: u32,
    /// Quorum as a percentage of total signers (1-100). Ignored when quorum > 0.
    pub quorum_percentage: u32,
    /// Maximum amount per proposal (in stroops)
    pub spending_limit: i128,
    /// Maximum aggregate daily spending (in stroops)
    pub daily_limit: i128,
    /// Maximum aggregate weekly spending (in stroops)
    pub weekly_limit: i128,
    /// Amount threshold above which a timelock applies
    pub timelock_threshold: i128,
    /// Delay in ledgers for timelocked proposals
    pub timelock_delay: u64,
    pub velocity_limit: VelocityConfig,
    /// Threshold strategy configuration
    pub threshold_strategy: ThresholdStrategy,
    /// Default voting deadline in ledgers (0 = no deadline)
    pub default_voting_deadline: u64,
    /// Addresses allowed to veto proposals.
    pub veto_addresses: Vec<Address>,
    /// Veto window in ledgers after proposal creation (0 = veto disabled)
    pub veto_window_ledgers: u64,
    /// Retry configuration for failed executions
    pub retry_config: RetryConfig,
    /// Recovery configuration
    pub recovery_config: RecoveryConfig,
    /// Staking configuration
    pub staking_config: StakingConfig,
    /// Pre-execution hook addresses
    pub pre_execution_hooks: Vec<Address>,
    /// Post-execution hook addresses
    pub post_execution_hooks: Vec<Address>,

    /// Proposal ID namespace prefix for multi-vault coordination.
    ///
    /// Must be a multiple of 1_000_000, or 0 to disable namespacing. Each vault
    /// must use a prefix no other vault uses: two vaults with the same prefix
    /// generate colliding proposal IDs, and `get_cross_vault_proposal` can then
    /// return the other vault's data. Proposals whose ID is outside this vault's
    /// prefix are rejected by `execute_cross_vault` (InvalidProposalIdPrefix).
    pub proposal_id_prefix: u64,
    /// Whether recipient whitelist enforcement is enabled (issue #1094)
    pub whitelist_mode: bool,
    /// Grace period in ledgers after voting deadline before auto-expiry (default: 100)
    pub grace_period_ledgers: u64,
    /// Vote weight model: Flat, TokenWeighted, or Quadratic
    pub vote_weight: VoteWeight,
    /// High impact score threshold (0-100). Proposals at or above trigger extended timelock (+48h)
    pub high_impact_threshold: u32,
    /// Minimum delay in ledgers before admin role can be rotated (≥ 1440 ≈ 24 h)
    pub admin_rotation_delay: u64,
    /// Minimum delay in ledgers for the upgrade timelock (≥ 17_280 ≈ 24 h at 5 s/ledger)
    pub upgrade_timelock_delay: u64,
}

/// Result of one bounded page of `expire_overdue_subscriptions` (#1924).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ExpiryBatch {
    /// Number of subscriptions expired in this page.
    pub expired_count: u32,
    /// Pass as `start_id` to continue scanning from the next page.
    pub next_cursor: u64,
    /// True when the scan has reached the end of the subscription IDs.
    pub done: bool,
}

/// Vault configuration
#[contracttype(export = false)]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Config {
    /// List of authorized signers
    pub signers: Vec<Address>,
    /// Per-signer unilateral spending authority.
    pub signer_tiers: Map<Address, SignerTier>,
    /// Amounts above this threshold require approval from every signer.
    /// A value of zero disables the override.
    pub full_quorum_threshold: i128,
    /// Required number of approvals (M in M-of-N)
    pub threshold: u32,
    /// Minimum number of votes (approvals + abstentions) required before threshold is checked.
    /// Set to 0 to disable quorum enforcement.
    pub quorum: u32,
    /// Quorum requirement as a percentage of total signers.
    pub quorum_percentage: u32,
    /// Maximum amount per proposal (in stroops)
    pub spending_limit: i128,
    /// Maximum aggregate daily spending (in stroops)
    pub daily_limit: i128,
    /// Maximum aggregate weekly spending (in stroops)
    pub weekly_limit: i128,
    /// Amount threshold above which a timelock applies
    pub timelock_threshold: i128,
    /// Delay in ledgers for timelocked proposals
    pub timelock_delay: u64,
    pub velocity_limit: VelocityConfig,
    /// Threshold strategy configuration
    pub threshold_strategy: ThresholdStrategy,
    /// Pre-execution hooks
    pub pre_execution_hooks: Vec<Address>,
    /// Post-execution hooks
    pub post_execution_hooks: Vec<Address>,
    /// Default voting deadline in ledgers (0 = no deadline)
    pub default_voting_deadline: u64,
    /// Addresses allowed to veto proposals.
    pub veto_addresses: Vec<Address>,
    /// Veto window in ledgers after proposal creation (0 = veto disabled)
    pub veto_window_ledgers: u64,
    /// Retry configuration for failed executions
    pub retry_config: RetryConfig,
    /// Recovery configuration
    pub recovery_config: RecoveryConfig,
    // pub staking_config: StakingConfig, // Feature incomplete

    // ---- Issue #1081: Multi-Token Vault Support ----
    /// Supported token addresses (max 10). The first entry is the default token and is never removable.
    pub supported_tokens: Vec<Address>,
    /// Per-token daily spending limits keyed by token address index in supported_tokens
    pub token_daily_limits: Vec<i128>,
    /// Per-token weekly spending limits
    pub token_weekly_limits: Vec<i128>,
    /// Issue #2137: per-token minimum recurring-payment interval (in ledgers).
    /// When an entry exists for a token it replaces the global
    /// `MIN_RECURRING_INTERVAL` for recurring payments in that token. Overrides
    /// may only tighten the bound: values below the global minimum are rejected.
    pub min_interval_per_token: Map<Address, u64>,

    // ---- Issue #1064: Streaming Rate Limiter ----
    /// Maximum cumulative stream outflow allowed within the rolling window (in stroops, 0 = disabled)
    pub stream_max_window_amount: i128,
    /// Burst allowance multiplier * 100 (e.g. 150 = 1.5x). Default 150.
    pub burst_factor: u32,
    pub staking_config: StakingConfig,
    /// Proposal ID namespace prefix for multi-vault coordination
    pub proposal_id_prefix: u64,
    /// Whether recipient whitelist enforcement is enabled (issue #1094)
    pub whitelist_mode: bool,
    /// Grace period in ledgers after voting deadline before auto-expiry (default: 100)
    pub grace_period_ledgers: u64,
    /// Vote weight model: Flat, TokenWeighted, or Quadratic
    pub vote_weight: VoteWeight,
    /// High impact score threshold (0-100). Proposals at or above trigger extended timelock (+48h)
    pub high_impact_threshold: u32,
    /// Minimum delay in ledgers before admin role can be rotated (≥ 1440 ≈ 24 h)
    pub admin_rotation_delay: u64,
    /// Default amount for auto top-up before subscription renewal (0 = disabled)
    pub auto_topup_amount: i128,
    /// Whether subscription tier usage tracking is enabled
    pub tier_usage_tracking: bool,
    /// Arbitration timeout in ledgers for escrow disputes (default: 30 days)
    pub arbitration_timeout_ledgers: u64,
    /// Timeout in ledgers for proposal approval (0 = disabled, issue #1425)
    pub approval_timeout_ledgers: u64,
    /// Execution window in ledgers after approval before the proposal auto-expires (0 = no window).
    pub exec_window_ledgers: u64,
    /// Minimum delay in ledgers for the upgrade timelock (≥ 17_280 ≈ 24 h at 5 s/ledger).
    /// Enforced at initialization and must satisfy MIN_UPGRADE_TIMELOCK.
    pub upgrade_timelock_delay: u64,
    /// Maximum pending proposals per signer (default: 50).
    /// Kept under Soroban's 30-character contract field-name limit.
    pub max_pending_per_signer: u32,

    // ---- Issue #1093: Signer Participation Scoring ----
    // Grouped so `Config` stays within the 40-field contracttype limit.
    pub participation: ParticipationConfig,
}

/// Config layout persisted before the pending-proposal cap was added.
#[contracttype(export = false)]
#[derive(Clone, Debug, Eq, PartialEq)]
pub(crate) struct ConfigV1 {
    pub signers: Vec<Address>,
    pub signer_tiers: Map<Address, SignerTier>,
    pub full_quorum_threshold: i128,
    pub threshold: u32,
    pub quorum: u32,
    pub quorum_percentage: u32,
    pub spending_limit: i128,
    pub daily_limit: i128,
    pub weekly_limit: i128,
    pub timelock_threshold: i128,
    pub timelock_delay: u64,
    pub velocity_limit: VelocityConfig,
    pub threshold_strategy: ThresholdStrategy,
    pub pre_execution_hooks: Vec<Address>,
    pub post_execution_hooks: Vec<Address>,
    pub default_voting_deadline: u64,
    pub veto_addresses: Vec<Address>,
    pub veto_window_ledgers: u64,
    pub retry_config: RetryConfig,
    pub recovery_config: RecoveryConfig,
    pub supported_tokens: Vec<Address>,
    pub token_daily_limits: Vec<i128>,
    pub token_weekly_limits: Vec<i128>,
    pub stream_max_window_amount: i128,
    pub burst_factor: u32,
    pub staking_config: StakingConfig,
    pub proposal_id_prefix: u64,
    pub whitelist_mode: bool,
    pub grace_period_ledgers: u64,
    pub vote_weight: VoteWeight,
    pub high_impact_threshold: u32,
    pub admin_rotation_delay: u64,
    pub auto_topup_amount: i128,
    pub tier_usage_tracking: bool,
    pub arbitration_timeout_ledgers: u64,
    pub approval_timeout_ledgers: u64,
    pub exec_window_ledgers: u64,
    pub upgrade_timelock_delay: u64,
    pub participation: ParticipationConfig,
}

impl From<ConfigV1> for Config {
    fn from(old: ConfigV1) -> Self {
        let env = old.signers.env().clone();
        Self {
            signers: old.signers,
            signer_tiers: old.signer_tiers,
            full_quorum_threshold: old.full_quorum_threshold,
            threshold: old.threshold,
            quorum: old.quorum,
            quorum_percentage: old.quorum_percentage,
            spending_limit: old.spending_limit,
            daily_limit: old.daily_limit,
            weekly_limit: old.weekly_limit,
            timelock_threshold: old.timelock_threshold,
            timelock_delay: old.timelock_delay,
            velocity_limit: old.velocity_limit,
            threshold_strategy: old.threshold_strategy,
            pre_execution_hooks: old.pre_execution_hooks,
            post_execution_hooks: old.post_execution_hooks,
            default_voting_deadline: old.default_voting_deadline,
            veto_addresses: old.veto_addresses,
            veto_window_ledgers: old.veto_window_ledgers,
            retry_config: old.retry_config,
            recovery_config: old.recovery_config,
            supported_tokens: old.supported_tokens,
            token_daily_limits: old.token_daily_limits,
            token_weekly_limits: old.token_weekly_limits,
            min_interval_per_token: Map::new(&env),
            stream_max_window_amount: old.stream_max_window_amount,
            burst_factor: old.burst_factor,
            staking_config: old.staking_config,
            proposal_id_prefix: old.proposal_id_prefix,
            whitelist_mode: old.whitelist_mode,
            grace_period_ledgers: old.grace_period_ledgers,
            vote_weight: old.vote_weight,
            high_impact_threshold: old.high_impact_threshold,
            admin_rotation_delay: old.admin_rotation_delay,
            auto_topup_amount: old.auto_topup_amount,
            tier_usage_tracking: old.tier_usage_tracking,
            arbitration_timeout_ledgers: old.arbitration_timeout_ledgers,
            approval_timeout_ledgers: old.approval_timeout_ledgers,
            exec_window_ledgers: old.exec_window_ledgers,
            upgrade_timelock_delay: old.upgrade_timelock_delay,
            max_pending_per_signer: 50,
            participation: old.participation,
        }
    }
}

/// A pinned upgrade awaiting its earliest permitted apply ledger (Issue #2063).
///
/// Stored as a singleton so a proposal cannot be swapped for different code
/// after signers approve it. `earliest_apply_ledger` is fixed at proposal time
/// from `Config::upgrade_timelock_delay`.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PendingUpgrade {
    pub proposal_id: u64,
    pub wasm_hash: BytesN<32>,
    pub earliest_apply_ledger: u64,
    pub proposer: Address,
}

/// Signer participation scoring thresholds (Issue #1093).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ParticipationConfig {
    /// Minimum acceptable participation rate (0-100). Below this for
    /// `low_participation_streak_n` in a row triggers an alert.
    pub min_participation_rate: u32,
    /// Number of consecutive below-threshold proposals before a
    /// `LowParticipationAlert` event is emitted.
    pub low_participation_streak_n: u32,
    /// Window size (in proposals, max 100) used when evaluating whether a
    /// signer is currently below `min_participation_rate`.
    pub participation_rate_window: u32,
}

/// Audit record for a cancelled proposal
#[contracttype]
#[derive(Clone, Debug)]
pub struct CancellationRecord {
    pub proposal_id: u64,
    pub cancelled_by: Address,
    pub reason: Symbol,
    pub cancelled_at_ledger: u64,
    pub refunded_amount: i128,
}

/// Audit record for a proposal amendment
#[contracttype]
#[derive(Clone, Debug)]
pub struct ProposalAmendment {
    pub proposal_id: u64,
    pub amended_by: Address,
    pub amended_at_ledger: u64,
    pub old_recipient: Address,
    pub new_recipient: Address,
    pub old_amount: i128,
    pub new_amount: i128,
    pub old_memo: Symbol,
    pub new_memo: Symbol,
    /// Free-form reason/comment explaining why the amendment was made (empty symbol if none given)
    pub reason: Symbol,
}

/// Diff between two points in a proposal's amendment history, highlighting
/// which fields changed and, for the amount, by how much.
#[contracttype]
#[derive(Clone, Debug)]
pub struct AmendmentDiff {
    pub proposal_id: u64,
    /// Index into amendment history used as the "before" side of the diff
    pub from_index: u32,
    /// Index into amendment history used as the "after" side of the diff
    pub to_index: u32,
    pub recipient_changed: bool,
    pub old_recipient: Address,
    pub new_recipient: Address,
    pub amount_changed: bool,
    pub old_amount: i128,
    pub new_amount: i128,
    /// new_amount - old_amount (signed delta)
    pub amount_delta: i128,
    pub memo_changed: bool,
    pub old_memo: Symbol,
    pub new_memo: Symbol,
    pub reason_changed: bool,
    pub old_reason: Symbol,
    pub new_reason: Symbol,
}

/// Threshold strategy for dynamic approval requirements
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum ThresholdStrategy {
    /// Fixed threshold (original behavior)
    Fixed,
    /// Percentage-based: threshold = ceil(signers * percentage / 100)
    Percentage(u32),
    /// Amount-based tiers: (amount_threshold, required_approvals)
    AmountBased(Vec<AmountTier>),
    /// Time-based: threshold reduces after time passes
    TimeBased(TimeBasedThreshold),
}

/// Voting strategy used to determine whether a proposal has enough voting power.
#[contracttype]
#[derive(Clone, Debug)]
pub enum VotingStrategy {
    /// Original behavior: approval count must satisfy threshold strategy.
    Simple,
    /// Token-weighted voting (simplified)
    Weighted,
    /// Quadratic voting (simplified)
    Quadratic,
    /// Conviction voting (simplified)
    Conviction,
}

/// Vote weight model for threshold calculations.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum VoteWeight {
    /// 1 vote per signer regardless of token balance.
    Flat = 0,
    /// Vote weight equals raw token balance.
    TokenWeighted = 1,
    /// Vote weight equals floor(sqrt(token_balance)). Zero balance counts as 1.
    Quadratic = 2,
}

/// Amount-based threshold tier
#[contracttype]
#[derive(Clone, Debug)]
pub struct AmountTier {
    /// Amount threshold for this tier
    pub amount: i128,
    /// Required approvals for this tier
    pub approvals: u32,
}

/// Time-based threshold configuration
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct TimeBasedThreshold {
    /// Initial threshold
    pub initial_threshold: u32,
    /// Reduced threshold after delay
    pub reduced_threshold: u32,
    /// Ledgers to wait before reduction
    pub reduction_delay: u64,
}

/// Permissions assigned to vault participants.
#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum Role {
    /// Read-only access for external auditors (passes no permission checks).
    Observer = 0,
    /// Read-only access (default for non-signers).
    Member = 1,
    /// Authorized to initiate and approve transfer proposals.
    Treasurer = 2,
    /// Full operational control: manages roles, signers, and configuration.
    Admin = 3,
    /// Can resolve disputes.
    DisputeArbitrator = 4,
}

impl Role {
    /// Check whether `actual` satisfies the `required` role.
    /// Hierarchy: Admin >= Treasurer >= Member >= Observer
    /// Special case: Admin and DisputeArbitrator can resolve disputes, but DisputeArbitrator
    /// does NOT have general Admin privileges
    pub fn role_satisfies(required: Role, actual: Role) -> bool {
        match (required, actual) {
            // Dispute resolution: both Admin and DisputeArbitrator can resolve disputes
            (Role::DisputeArbitrator, Role::Admin) => true,
            (Role::DisputeArbitrator, Role::DisputeArbitrator) => true,
            // Admin cannot satisfy DisputeArbitrator when checking if someone is ONLY DisputeArbitrator
            // (DisputeArbitrator is NOT an Admin-equivalent role)
            (Role::Admin, Role::DisputeArbitrator) => false,
            // Standard hierarchy for other roles: higher discriminants satisfy lower requirements
            (Role::Admin, Role::Treasurer) => false,
            (Role::Admin, Role::Member) => false,
            (Role::Admin, Role::Observer) => false,
            (Role::Treasurer, Role::Admin) => true,
            (Role::Treasurer, Role::Treasurer) => true,
            (Role::Treasurer, Role::Member) => false,
            (Role::Treasurer, Role::Observer) => false,
            (Role::Member, Role::Admin) => true,
            (Role::Member, Role::Treasurer) => true,
            (Role::Member, Role::Member) => true,
            (Role::Member, Role::Observer) => false,
            (Role::Observer, Role::Admin) => true,
            (Role::Observer, Role::Treasurer) => true,
            (Role::Observer, Role::Member) => true,
            (Role::Observer, Role::Observer) => true,
            // DisputeArbitrator checking for non-dispute requirements
            (Role::Treasurer, Role::DisputeArbitrator) => false,
            (Role::Member, Role::DisputeArbitrator) => false,
            (Role::Observer, Role::DisputeArbitrator) => false,
            // Same-role and remaining DisputeArbitrator cross-checks
            (Role::Admin, Role::Admin) => true,
            (Role::DisputeArbitrator, Role::Observer) => false,
            (Role::DisputeArbitrator, Role::Member) => false,
            (Role::DisputeArbitrator, Role::Treasurer) => false,
        }
    }
}

/// Address-role pair returned by role enumeration queries.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RoleAssignment {
    pub addr: Address,
    pub role: Role,
}

// =========================================================
// Issue #1093: Proposal Analytics Aggregator / Signer Participation Scoring
// =========================================================

/// Per-signer voting participation record. Scores are advisory only —
/// they never block voting or proposal execution.
#[contracttype]
#[derive(Clone, Debug)]
pub struct SignerParticipationScore {
    pub signer: Address,
    /// Total proposals this signer has explicitly approved or abstained on.
    pub proposals_voted: u32,
    /// Total proposals that expired while this signer was eligible but did not vote.
    pub proposals_missed: u32,
    /// Ledger sequence of this signer's most recent vote (0 = never voted).
    pub last_active_ledger: u32,
    /// Circular buffer of the last up-to-100 outcomes (true = voted, false = missed),
    /// in insertion order, oldest-overwritten-first once full.
    pub history: Vec<bool>,
    /// Next write index into `history` once it reaches its 100-entry cap.
    pub history_cursor: u32,
    /// Number of consecutive proposals for which the rate over
    /// `Config.participation_rate_window` has been below `Config.min_participation_rate`.
    pub consecutive_low_periods: u32,
    /// Ledger sequence when participation first dropped below the threshold in the
    /// current low-participation streak (cleared once participation recovers).
    /// Used to gate force-rotation eligibility (30-day sustained threshold).
    pub low_participation_since_ledger: Option<u32>,
}

/// A pending force-rotation mini-proposal for an underperforming signer,
/// requiring `Config.threshold` distinct signer approvals before it executes
/// (Issue #1093: "Force-rotation requires separate governance vote").
#[contracttype]
#[derive(Clone, Debug)]
pub struct ForceRotationRequest {
    pub id: u64,
    pub target: Address,
    pub replacement: Address,
    pub approvals: Vec<Address>,
    pub created_at: u32,
    pub executed: bool,
}

/// Granular permissions for fine-grained access control
#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum Permission {
    CreateProposal = 0,
    ApproveProposal = 1,
    ExecuteProposal = 2,
    CancelProposal = 3,
    ManageRoles = 4,
    ManageSigners = 5,
    ManageConfig = 6,
    ManageRecurring = 7,
    ManageLists = 8,
    ManageTemplates = 9,
    ManageEscrow = 10,
    ManageSubscriptions = 11,
    ViewMetrics = 12,
    ManageRecovery = 13,
}

/// Permission grant with optional expiry
#[contracttype]
#[derive(Clone, Debug)]
pub struct PermissionGrant {
    pub permission: Permission,
    pub granted_by: Address,
    pub granted_at: u64,
    pub expires_at: Option<u64>,
}

/// Delegated permission with expiry
#[contracttype]
#[derive(Clone, Debug)]
pub struct DelegatedPermission {
    pub permission: Permission,
    pub delegator: Address,
    pub delegatee: Address,
    pub granted_at: u64,
    pub expires_at: u64,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct Delegation {
    pub delegator: Address,
    pub delegate: Address,
    pub created_at: u64,
    pub expiry_ledger: u64,
    pub is_active: bool,
    /// Number of delegation hops from this signer to the final delegate.
    pub chain_depth: u32,
}

/// Per-signer authority for unilateral treasury transfers.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum SignerTier {
    Junior(i128),
    Senior(i128),
    /// Principals deliberately have no unilateral spending authority.
    Principal,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct DelegationHistory {
    pub id: u64,
    pub delegator: Address,
    pub previous_delegate: Address,
    pub new_delegate: Address,
    pub changed_at: u64,
}

/// The lifecycle states of a proposal.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum ProposalStatus {
    /// Initial state, awaiting more approvals.
    Pending = 0,
    /// Voting threshold met. Ready for execution (checked against timelocks).
    Approved = 1,
    /// Funds successfully transferred and record finalized.
    Executed = 2,
    /// Manually cancelled by an admin or the proposer.
    Rejected = 3,
    /// Reached expiration ledger without hitting the approval threshold.
    Expired = 4,
    /// Cancelled by proposer or admin, with spending refunded.
    Cancelled = 5,
    /// Approved and scheduled for future execution at a specific time.
    Scheduled = 6,
    /// Vetoed by a veto address
    Vetoed = 7,
}

#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum VoteChoice {
    Approve = 0,
    Abstain = 1,
}

/// Proposal priority level for queue ordering
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum Priority {
    Low = 0,
    Normal = 1,
    High = 2,
    Critical = 3,
}

/// Execution condition type
#[contracttype]
#[derive(Clone, Debug)]
pub enum Condition {
    /// Execute only when balance is above threshold
    BalanceAbove(i128),
    /// Execute only after this ledger sequence
    DateAfter(u64),
    /// Execute only before this ledger sequence
    DateBefore(u64),
    /// Execute only when asset price is above threshold (in USD)
    PriceAbove(Address, i128),
    /// Execute only when asset price is below threshold (in USD)
    PriceBelow(Address, i128),
}

/// Logic for combining multiple conditions
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum ConditionLogic {
    /// All conditions must be true
    And = 0,
    /// At least one condition must be true
    Or = 1,
    /// More than half of conditions must be true
    Majority = 2,
    /// Always passes regardless of conditions (used when conditions vec is empty)
    None = 3,
}

/// Recipient list access mode
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ListMode {
    /// No restriction on recipients
    Disabled,
    /// Only whitelisted recipients are allowed
    Whitelist,
    /// Blacklisted recipients are blocked
    Blacklist,
}

/// Proposal impact score — quantifies risk relative to treasury health
/// Computed at proposal creation time and immutable thereafter.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ImpactScore {
    /// Treasury impact in basis points: (amount / treasury_balance) * 10000
    /// 0-1000 = low impact, 1000-5000 = medium, 5000+ = high
    pub treasury_impact_bps: u32,
    /// Recipient risk score: 0 (whitelisted) to 100 (unknown)
    /// Used to gauge exposure to new or untrusted addresses
    pub recipient_risk_score: u32,
    /// Complexity score: 0-100 based on:
    ///   - Number of conditions (0-20 points)
    ///   - Dependencies on other proposals (0-30 points)
    ///   - Scheduled vs immediate execution (0-20 points)
    ///   - Insurance/staking requirements (0-30 points)
    pub complexity_score: u32,
    /// Total impact score: weighted average of the three components (0-100)
    /// Formula: (treasury_impact_bps / 100) * 0.4 + recipient_risk_score * 0.3 + complexity_score * 0.3
    pub total_score: u32,
}

/// Transfer proposal
/// Parameters for a scheduled transfer proposal.
#[contracttype]
#[derive(Clone, Debug)]
pub struct ScheduledTransferConfig {
    /// Ledger sequence at which the proposal becomes executable
    pub execution_time: u64,
    /// Number of ledgers after execution_time within which execution is valid (0 = no upper bound)
    pub execution_window_ledgers: u64,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct Proposal {
    /// Unique proposal ID
    pub id: u64,
    /// Address that created the proposal
    pub proposer: Address,
    /// Recipient of the transfer
    pub recipient: Address,
    /// Token contract address (SAC or custom)
    pub token: Address,
    /// Amount to transfer (in token's smallest unit)
    pub amount: i128,
    /// Optional memo/description
    pub memo: Symbol,
    /// Extensible metadata map for proposal context and integration tags
    pub metadata: Map<Symbol, String>,
    /// Optional categorical labels for proposal filtering
    pub tags: Vec<Symbol>,
    /// Addresses that have approved
    pub approvals: Vec<Address>,
    /// Addresses that explicitly abstained
    pub abstentions: Vec<Address>,
    /// IPFS hashes of supporting documents
    pub attachments: Vec<String>,
    /// Merkle root of attachment hashes — zero hash if no attachments.
    /// Computed at proposal creation for tamper-evidence. (Issue #1063)
    pub attachment_merkle_root: BytesN<32>,
    /// Current status
    pub status: ProposalStatus,
    /// Proposal urgency level
    pub priority: Priority,
    /// Execution conditions
    pub conditions: Vec<Condition>,
    /// Logic operator for combining conditions
    pub condition_logic: ConditionLogic,
    /// Ledger sequence when created
    pub created_at: u64,
    /// Ledger sequence when proposal expires
    pub expires_at: u64,
    /// Earliest ledger sequence when proposal can be executed (0 if no timelock)
    pub unlock_ledger: u64,
    /// Optional scheduled execution time (ledger number) for delayed execution
    pub execution_time: Option<u64>,
    /// Execution window in ledgers after execution_time (0 = no upper bound)
    pub execution_window_ledgers: u64,
    /// Insurance amount staked by proposer (0 = no insurance). Held in vault.
    pub insurance_amount: i128,
    /// Stake amount locked by proposer (0 = no stake). Held in vault.
    pub stake_amount: i128,
    /// Gas (CPU instruction) limit for execution (0 = use global config default)
    pub gas_limit: u64,
    /// Estimated gas used during execution (populated on execution)
    pub gas_used: u64,
    /// Ledger sequence at which signers were snapshotted for this proposal
    pub snapshot_ledger: u64,
    /// Voting power snapshot — addresses eligible to vote at creation time
    pub snapshot_signers: Vec<Address>,
    /// Proposal IDs that must be executed before this proposal can execute
    pub depends_on: Vec<u64>,
    /// Flag indicating if this is a swap proposal
    pub is_swap: bool,
    /// Ledger sequence when voting must complete (0 = no deadline)
    pub voting_deadline: u64,
    /// Ledger sequence when this proposal was executed (0 = not yet executed)
    pub execution_ledger: u64,
    /// Voting power snapshot at proposal creation: signer -> voting_power
    /// Used by vote_on_proposal to prevent vote-buying attacks
    pub signer_snapshot: Map<Address, i128>,
    /// Cached execution fee estimate (Issue #1428)
    pub fee_estimate_cache: Option<i128>,
    /// Ledger timestamp when fee cache was last computed (Issue #1428)
    pub fee_cache_timestamp: u64,
    /// Day-number bucket where spending was reserved at creation (Issue #1345)
    pub spend_day: u64,
    /// Week-number bucket where spending was reserved at creation (Issue #1345)
    pub spend_week: u64,
    /// True once spend_day/spend_week were recorded at reservation time (Issue #1345).
    /// False on legacy proposals that predate these fields (Soroban default).
    pub has_spend_buckets: bool,
    /// Ledger when the proposal was approved (0 = not yet approved).
    /// Used to enforce the execution window (Issue #1349).
    pub approved_at: u64,
    /// Addresses that have voted to reject this proposal
    pub rejection_votes: Vec<Address>,
}

/// Represents a grouped batch of proposals for atomic execution.
#[contracttype]
#[derive(Clone, Debug)]
pub struct BatchTransaction {
    pub id: u64,
    pub proposal_ids: Vec<u64>,
    pub creator: Address,
    pub status: BatchStatus,
    pub created_at: u64,
    pub executed_count: u32,
    pub failed_count: u32,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum BatchStatus {
    Pending = 0,
    Executing = 1,
    Completed = 2,
    RolledBack = 3,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct BatchExecutionResult {
    pub executed_count: u32,
    pub failed_count: u32,
}

#[contracttype]
#[derive(Clone, Debug)]
pub enum BatchOperation {
    Transfer(u64), // proposal id
}

/// On-chain comment on a proposal
#[contracttype]
#[derive(Clone, Debug)]
pub struct Comment {
    pub id: u64,
    pub proposal_id: u64,
    pub author: Address,
    pub text: Symbol,
    /// Parent comment ID (0 = top-level)
    pub parent_id: u64,
    pub created_at: u64,
    pub edited_at: u64,
}

/// Status of a recurring payment
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum RecurringStatus {
    /// Payment is active and will execute on schedule
    Active = 0,
    /// Payment is temporarily paused; duration does not count toward schedule
    Paused = 1,
    /// Payment has been permanently stopped and cannot be resumed
    Stopped = 2,
    /// Payment is in the process of stopping (within its grace period)
    Stopping = 3,
}

/// How a recurring payment due on a non-business ledger is adjusted.
#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum HolidayBehavior {
    PayEarly,
    PayLate,
}

/// Backoff strategies for recurring payment retry scheduling.
#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RetryBackoffStrategy {
    Linear = 0,
    Exponential = 1,
}

/// Policy applied when one or more recurring cycles were missed (Issue #2225).
///
/// - `Skip`: discard missed cycles and execute only the current cycle.
/// - `PayOne`: execute exactly one cycle for the whole catch-up window.
/// - `PayUpToBudget`: execute as many whole cycles as the per-period catch-up
///   budget and the vault spending limits allow.
#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum MissedCyclePolicy {
    Skip = 0,
    PayOne = 1,
    PayUpToBudget = 2,
}

/// Sorted list of administratively maintained holiday ledgers.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct HolidayCalendar {
    pub holiday_ledgers: Vec<u64>,
}

/// Recurring payment schedule.
///
/// Lifecycle is tracked by `status` ([`RecurringStatus`]); there is no
/// separate `is_active` flag. Check `status == RecurringStatus::Active`.
#[contracttype]
#[derive(Clone, Debug)]
pub struct RecurringPayment {
    /// Unique recurring payment ID
    pub id: u64,
    /// Address that created the schedule
    pub proposer: Address,
    /// Address receiving each payment
    pub recipient: Address,
    /// Token contract address
    pub token: Address,
    /// Amount transferred per execution
    pub amount: i128,
    /// Short memo attached to each payment
    pub memo: Symbol,
    /// Interval in ledgers (e.g., 172800 for ~1 week)
    pub interval: u64,
    /// Next scheduled execution ledger
    pub next_payment_ledger: u64,
    /// Total payments made so far
    pub payment_count: u32,
    /// Configured status (Active/Paused/Stopped)
    pub status: RecurringStatus,
    /// Maximum missed payments to catch up (0 = unlimited)
    pub max_missed_payments: u32,
    /// Number of grace period executions allowed before Stopped
    pub grace_executions: u32,
    /// Ledger at which the payment was paused (0 = not paused)
    pub paused_at_ledger: u64,
    /// Whether holiday/weekend adjustment is enabled.
    pub skip_holidays: bool,
    /// Direction used when the scheduled ledger is not a business ledger.
    pub holiday_behavior: HolidayBehavior,
    /// Maximum ledger spread before/after scheduled time for load distribution (0 = no jitter).
    /// Capped at 10% of the payment interval.
    pub jitter_window: u32,
    /// Deterministic jitter offset computed as sha256(id || creation_ledger) % jitter_window.
    /// Added to the base schedule ledger. Zero for the first payment.
    ///
    /// **Audit trail note**: When `jitter_window > 0`, the `next_payment_ledger` stored
    /// after each execution (starting from the second cycle) will differ from the nominal
    /// schedule by exactly `jitter_offset` ledgers.  Consecutive execution timestamps that
    /// appear `interval + jitter_offset` ledgers apart (rather than exactly `interval`) are
    /// expected and intentional — check for a `recurring_pay_jittered` on-chain event to
    /// confirm.  Do not treat this timing variance as a missed or delayed payment.
    pub jitter_offset: u32,
    /// Retry backoff strategy for transient recurring execution failures.
    pub retry_strategy: RetryBackoffStrategy,
    /// Number of failed retry attempts for the currently pending payment execution.
    pub retry_count: u32,
    /// Earliest ledger when the next retry may be attempted.
    pub retry_next_ledger: u64,
}

/// On-chain token vesting schedule.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct VestingSchedule {
    pub id: u64,
    pub beneficiary: Address,
    pub token: Address,
    pub total: i128,
    pub cliff_ledger: u32,
    pub start_ledger: u32,
    pub end_ledger: u32,
    pub claimed: i128,
    pub cancelled: bool,
}

// ============================================================================
// Streaming Payments (Issue: feature/streaming-payments)
// ============================================================================

/// Status of a token stream
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum StreamStatus {
    /// Stream is active and accumulating claimable tokens
    Active = 0,
    /// Stream is paused; no tokens accumulate until resumed
    Paused = 1,
    /// Stream was cancelled; any remaining tokens returned to sender
    Cancelled = 2,
    /// Stream has reached its end time and all tokens are claimed
    Completed = 3,
}

/// Continuous token transfer over time.
///
/// The committed amount is `total_amount` (not `amount_total`), and
/// lifecycle is tracked by `status` ([`StreamStatus`]).
#[contracttype]
#[derive(Clone, Debug)]
pub struct StreamingPayment {
    /// Unique stream ID
    pub id: u64,
    /// Address that created and funded the stream
    pub sender: Address,
    /// Address receiving the tokens
    pub recipient: Address,
    /// Token contract address
    pub token_addr: Address,
    /// Tokens per second (scaled to token decimals)
    pub rate: i128,
    /// Total amount committed to the stream
    pub total_amount: i128,
    /// Total amount already claimed by recipient
    pub claimed_amount: i128,
    /// Ledger timestamp when the stream was created
    pub start_timestamp: u64,
    /// Ledger timestamp when the stream will finish
    pub end_timestamp: u64,
    /// Ledger timestamp of the last status update or claim
    pub last_update_timestamp: u64,
    /// Total active seconds accumulated before the last pause
    pub accumulated_seconds: u64,
    /// Current status
    pub status: StreamStatus,
    /// Total duration paused (in ledgers) - Issue #1429
    pub pause_duration: u64,
    /// Number of pause cycles for tracking history - Issue #1429
    pub pause_cycles: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct VelocityConfig {
    /// Maximum number of transfers allowed in the window (global per proposer)
    pub limit: u32,
    /// The time window in seconds (e.g., 3600 for 1 hour)
    pub window: u64,
    /// Maximum transfers per token per proposer in the window (0 = disabled)
    pub per_token_limit: u32,
}

/// Audit action types
// ============================================================================
// Reputation System (Issue: feature/reputation-system)
// ============================================================================

/// Admin-configurable parameters for reputation decay.
///
/// Decay formula (integer approximation):
///   score = max(decay_min_score, score * 0.5 ^ (ledgers_since_last / half_life))
///
/// The exponent is computed as the number of complete half-life periods elapsed.
/// Each period halves the distance between the current score and `decay_min_score`.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ReputationConfig {
    /// Number of ledgers that constitute one half-life (~30 days default).
    /// Must be > 0; a value of 0 disables decay entirely.
    pub decay_half_life_ledgers: u64,
    /// Floor score that decay can never push below (0–1000).
    pub decay_min_score: u32,
}

impl Default for ReputationConfig {
    fn default() -> Self {
        ReputationConfig {
            // ~30 days at 5 s/ledger
            decay_half_life_ledgers: 17_280 * 30,
            decay_min_score: 100,
        }
    }
}

/// Tracks proposer/approver behavior for incentive alignment
#[contracttype]
#[derive(Clone, Debug)]
pub struct Reputation {
    /// Composite score (higher = more trusted)
    pub score: u32,
    /// Total proposals successfully executed
    pub proposals_executed: u32,
    /// Total proposals rejected
    pub proposals_rejected: u32,
    /// Total proposals created
    pub proposals_created: u32,
    /// Total approvals given
    pub approvals_given: u32,
    /// Total abstentions recorded
    pub abstentions_given: u32,
    /// Total governance votes cast (approvals + abstentions)
    pub participation_count: u32,
    /// Ledger when the signer last cast a governance vote
    pub last_participation_ledger: u64,
    /// Ledger when reputation was last decayed
    pub last_decay_ledger: u64,
}

impl Default for Reputation {
    fn default() -> Self {
        Reputation {
            score: 500, // Start at neutral 500/1000
            proposals_executed: 0,
            proposals_rejected: 0,
            proposals_created: 0,
            approvals_given: 0,
            abstentions_given: 0,
            participation_count: 0,
            last_participation_ledger: 0,
            last_decay_ledger: 0,
        }
    }
}

// ============================================================================
// Insurance System (Issue: feature/proposal-insurance)
// ============================================================================

/// Insurance configuration stored on-chain
#[contracttype]
#[derive(Clone, Debug)]
pub struct InsuranceConfig {
    /// Whether insurance is required for proposals above min_amount
    pub enabled: bool,
    /// Minimum proposal amount that requires insurance (in stroops)
    pub min_amount: i128,
    /// Minimum insurance as basis points of proposal amount (e.g. 100 = 1%)
    pub min_insurance_bps: u32,
    /// Percentage of insurance slashed on rejection (0-100)
    pub slash_percentage: u32,
}

// ============================================================================
// Notification Preferences (Issue: feature/execution-notifications)
// ============================================================================

/// Per-user notification preferences stored on-chain
#[contracttype]
#[derive(Clone, Debug)]
pub struct NotificationPreferences {
    pub notify_on_proposal: bool,
    pub notify_on_approval: bool,
    pub notify_on_execution: bool,
    pub notify_on_rejection: bool,
    pub notify_on_expiry: bool,
}

impl Default for NotificationPreferences {
    fn default() -> Self {
        NotificationPreferences {
            notify_on_proposal: true,
            notify_on_approval: true,
            notify_on_execution: true,
            notify_on_rejection: true,
            notify_on_expiry: false,
        }
    }
}

/// Extended per-user notification preferences, including the amount threshold
/// and the quiet-hours window that `compute_relevant_signers` filters on.
///
/// A separate type from [`NotificationPreferences`] so the existing
/// `set_notification_preferences` entry point keeps its XDR layout for clients
/// already built against it (#1741).
///
/// Constraints (validated by `set_notification_preferences_v2`):
/// - `min_amount_threshold`: must not be negative; 0 means "no threshold"
/// - `quiet_hours_start` / `quiet_hours_end`: ledger offsets within one
///   `QUIET_HOURS_CYCLE`; the window is `[start, end)`, and `start > end`
///   is a wrapping window that spans the cycle boundary.
#[contracttype]
#[derive(Clone, Debug)]
pub struct NotificationPreferencesV2 {
    pub notify_on_proposal: bool,
    pub notify_on_approval: bool,
    pub notify_on_execution: bool,
    pub notify_on_rejection: bool,
    pub notify_on_expiry: bool,
    /// Only notify when the event amount is >= this value (0 = no threshold).
    pub min_amount_threshold: i128,
    /// Start of the quiet window (inclusive), as a ledger offset in the cycle.
    pub quiet_hours_start: u32,
    /// End of the quiet window (exclusive), as a ledger offset in the cycle.
    pub quiet_hours_end: u32,
}

/// Rich per-signer notification preferences for on-chain subscriber filtering.
///
/// Stored in Instance storage (hot path) keyed by `signer` address so indexers
/// can selectively push events without polling every signer off-chain.
///
/// Constraints:
/// - `subscribed_events`: at most 20 Symbol entries (e.g. `"proposal_created"`)
/// - `quiet_hours_*`: ledger offsets inside one `QUIET_HOURS_CYCLE`
///   Signers are excluded from `relevant_signers` while in their quiet window.
#[contracttype]
#[derive(Clone, Debug)]
pub struct NotificationPrefs {
    /// Address whose preferences these are; also the storage key.
    pub signer: Address,
    /// Event type names the signer subscribes to (max 20).
    pub subscribed_events: Vec<Symbol>,
    /// Only notify if proposal amount >= this value (0 = no threshold).
    pub min_amount_threshold: i128,
    /// Start of the quiet window (inclusive), as offset 0–1440 within a day.
    pub quiet_hours_start: u32,
    /// End of the quiet window (exclusive), as offset 0–1440 within a day.
    pub quiet_hours_end: u32,
}

// ============================================================================
// Gas Limits (Issue: feature/gas-limits)
// ============================================================================

/// Per-vault gas (CPU instruction budget) configuration
#[contracttype]
#[derive(Clone, Debug)]
pub struct GasConfig {
    /// Whether gas limiting is enforced
    pub enabled: bool,
    /// Default gas limit applied to new proposals (0 = unlimited)
    pub default_gas_limit: u64,
    /// Base cost charged per execution
    pub base_cost: u64,
    /// Extra cost per execution condition
    pub condition_cost: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct StakingConfig {
    pub enabled: bool,
    pub min_amount: i128,
    pub base_stake_bps: u32,
    pub max_stake_amount: i128,
    pub reputation_discount_threshold: u32,
    pub reputation_discount_percentage: u32,
    /// Issue #1360: percentage of the stake slashed when a proposal is **rejected**.
    /// Executed proposals are never slashed (0%); see `cancellation_slash_percentage`
    /// for the proposer-initiated cancellation rate.
    pub slash_percentage: u32,
    /// Issue #1360: percentage of the stake slashed when a proposer **cancels** their
    /// own proposal. Higher than the rejection rate because cancellation is the
    /// cheapest way to spam the queue: propose, occupy signer attention, withdraw.
    pub cancellation_slash_percentage: u32,
    /// Issue #1360: route slashed stake to the insurance pool instead of the stake pool.
    pub slash_to_insurance_pool: bool,
    pub compound_lock_period: u64,
    pub compound_epoch: u64,
    pub reward_bps_per_execution: u32,
}

impl Default for StakingConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            min_amount: 0,
            base_stake_bps: 100,
            max_stake_amount: i128::MAX,
            reputation_discount_threshold: 900,
            reputation_discount_percentage: 0,
            slash_percentage: 10,
            cancellation_slash_percentage: 50,
            slash_to_insurance_pool: false,
            compound_lock_period: 17280, // ~1 day at 5s/ledger
            compound_epoch: 17280,       // ~1 day at 5s/ledger
            reward_bps_per_execution: 0,
        }
    }
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct StakeRecord {
    pub proposal_id: u64,
    pub staker: Address,
    pub token: Address,
    pub amount: i128,
    pub locked_at: u64,
    pub refunded: bool,
    pub slashed: bool,
    pub slashed_amount: i128,
    pub released_at: u64,
    pub auto_compound: bool,
    pub reinvestment_lock_until: u64,
    pub last_compounded: u64,
    pub staking_tier: u32,
    pub accumulated_rewards: i128,
}

impl Default for GasConfig {
    fn default() -> Self {
        GasConfig {
            enabled: false,
            default_gas_limit: 0,
            base_cost: 1_000,
            condition_cost: 500,
        }
    }
}

/// Estimated execution fee breakdown for a proposal.
#[contracttype]
#[derive(Clone, Debug)]
pub struct ExecutionFeeEstimate {
    /// Flat base fee component.
    pub base_fee: u64,
    /// Dynamic fee component based on proposal execution complexity.
    pub resource_fee: u64,
    /// Total estimated execution fee.
    pub total_fee: u64,
    /// Number of logical operations used to derive `resource_fee`.
    pub operation_count: u32,
}

// ============================================================================
// Performance Metrics (Issue: feature/performance-metrics)
// ============================================================================

/// Vault-wide cumulative performance metrics
#[contracttype]
#[derive(Clone, Debug, Default)]
pub struct VaultMetrics {
    /// Total number of proposals ever created
    pub total_proposals: u64,
    /// Number of proposals successfully executed
    pub executed_count: u64,
    /// Number of proposals rejected
    pub rejected_count: u64,
    /// Number of proposals that expired without execution
    pub expired_count: u64,
    /// Cumulative ledgers elapsed from proposal creation to execution
    pub total_execution_time_ledgers: u64,
    /// Total gas units consumed across all executions
    pub total_gas_used: u64,
    /// Ledger when metrics were last updated
    pub last_updated_ledger: u64,
}

impl VaultMetrics {
    /// Success rate in basis points (0-10000)
    pub fn success_rate_bps(&self) -> u32 {
        let total = self.executed_count + self.rejected_count + self.expired_count;
        if total == 0 {
            return 0;
        }
        (self.executed_count * 10_000 / total) as u32
    }

    /// Average ledgers from creation to execution (0 if none executed)
    pub fn avg_execution_time_ledgers(&self) -> u64 {
        if self.executed_count == 0 {
            return 0;
        }
        self.total_execution_time_ledgers / self.executed_count
    }
}

// ============================================================================
// AMM/DEX Integration (Issue: feature/amm-integration)
// ============================================================================

/// DEX configuration for automated trading
#[contracttype]
#[derive(Clone, Debug)]
pub struct DexConfig {
    /// Enabled DEX protocols
    pub enabled_dexs: Vec<Address>,
    /// Maximum slippage tolerance in basis points (e.g., 100 = 1%)
    pub max_slippage_bps: u32,
    /// Maximum price impact in basis points (e.g., 500 = 5%)
    pub max_price_impact_bps: u32,
    /// Minimum liquidity required for swaps
    pub min_liquidity: i128,
}

/// Swap proposal type
#[contracttype]
#[derive(Clone, Debug)]
pub enum SwapProposal {
    /// Simple token swap: (dex, token_in, token_out, amount_in, min_amount_out)
    Swap(Address, Address, Address, i128, i128),
    /// Add liquidity: (dex, token_a, token_b, amount_a, amount_b, min_lp_tokens)
    AddLiquidity(Address, Address, Address, i128, i128, i128),
    /// Remove liquidity: (dex, lp_token, amount, min_token_a, min_token_b)
    RemoveLiquidity(Address, Address, i128, i128, i128),
    /// Stake LP tokens: (farm, lp_token, amount)
    StakeLp(Address, Address, i128),
    /// Unstake LP tokens: (farm, lp_token, amount)
    UnstakeLp(Address, Address, i128),
    /// Claim farming rewards: (farm)
    ClaimRewards(Address),
    /// Guarded swap with TWAP, slippage band and multi-hop path (Issue #2057)
    RoutedSwap(RoutedSwapArgs),
}

/// DEX operation result
#[contracttype]
#[derive(Clone, Debug)]
pub struct SwapResult {
    pub amount_in: i128,
    pub amount_out: i128,
    pub price_impact_bps: u32,
    pub executed_at: u64,
}

// ============================================================================
// Cross-Chain Bridge (Issue: feature/cross-chain-bridge)
// ============================================================================

/// Identifies an external chain for bridge operations.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ChainId {
    /// Human-readable chain name (e.g. "ethereum", "polygon")
    pub name: soroban_sdk::Symbol,
    /// Numeric chain identifier (e.g. EVM chain ID)
    pub chain_id: u64,
}

/// A single asset transfer leg in a cross-chain proposal.
///
/// # Fee accounting for multi-hop transfers
/// Each hop may incur a bridge fee deducted from `amount`. The caller is
/// responsible for supplying an `amount` that already accounts for all
/// intermediate fees so that the final recipient receives the intended value.
/// Fee documentation should be provided off-chain (e.g. in proposal metadata).
#[contracttype]
#[derive(Clone, Debug)]
pub struct CrossChainAsset {
    /// Token contract address on the source chain (Stellar SAC or custom)
    pub token: soroban_sdk::Address,
    /// Amount to bridge (in token's smallest unit)
    pub amount: i128,
    /// Destination chain identifier
    pub destination_chain: ChainId,
    /// Recipient address on the destination chain (encoded as a Symbol/String)
    pub destination_address: soroban_sdk::String,
}

/// Configuration for the bridge module.
#[contracttype]
#[derive(Clone, Debug)]
pub struct BridgeConfig {
    /// Whether the bridge feature is enabled
    pub enabled: bool,
    /// Authorized bridge adapter contract addresses
    pub bridge_adapters: soroban_sdk::Vec<soroban_sdk::Address>,
    /// Maximum amount per single bridge action (in stroops)
    pub max_action_amount: i128,
    /// Maximum number of actions per bridge proposal
    pub max_actions: u32,
}

/// A cross-chain bridge proposal stored alongside the base Proposal.
#[contracttype]
#[derive(Clone, Debug)]
pub struct CrossChainProposal {
    /// Assets to bridge
    pub assets: soroban_sdk::Vec<CrossChainAsset>,
    /// Current execution status
    pub status: CrossVaultStatus,
    /// Per-asset execution results (true = success)
    pub execution_results: soroban_sdk::Vec<bool>,
    /// Ledger when executed (0 if not yet executed)
    pub executed_at: u64,
}

/// Chain identifier for cross-chain operations
#[contracttype(export = false)]
#[derive(Clone, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum AuditAction {
    Initialize = 0,
    ProposeTransfer = 1,
    ApproveProposal = 2,
    ExecuteProposal = 3,
    RejectProposal = 4,
    SetRole = 5,
    /// A pending proposal was cancelled by an admin (used by cancel_proposal).
    ProposalCancelled = 6,
    RemoveSigner = 7,
    UpdateLimits = 8,
    UpdateThreshold = 9,
    AbstainProposal = 10,
    AmendProposal = 11,
    /// Entire signer set replaced via governance-approved proposal (#1692)
    SignersReplaced = 12,
    // Issue #1738: fund-movement audit coverage
    VestingCreated = 13,
    VestingClaimed = 14,
    VestingCancelled = 15,
    TokensLocked = 16,
    TokensUnlocked = 17,
    TokensUnlockedEarly = 18,
    EscrowCreated = 19,
    EscrowReleased = 20,
    FundingRoundCreated = 21,
    FundingRoundApproved = 22,
    FundingRoundReleased = 23,
    FundingRoundCancelled = 24,
    SubscriptionCreated = 25,
    SubscriptionCancelled = 26,
    /// Funds left a pool (insurance, stake or fees) via a governed withdrawal proposal.
    PoolWithdrawn = 27,
    /// Collected fees withdrawn directly by an Admin (within the spending limit).
    FeesWithdrawn = 28,
    /// A bounded page of overdue subscriptions was expired (#1924).
    SubscriptionsExpired = 31,
    /// A capability token was granted.
    CapabilityGranted = 48,
    /// A capability token was revoked.
    CapabilityRevoked = 32,
    /// Vault paused by an emergency signer or the circuit breaker (#1937).
    /// `target` is the fingerprint of the pause cause.
    VaultPaused = 49,
    /// Vault unpaused by an emergency signer (#1937).
    /// `target` is the number of ledgers the vault was paused.
    VaultUnpaused = 50,
    /// Supported-token list or per-token limits changed (#1938).
    /// `target` is a fingerprint of the setter arguments.
    TokenConfigUpdated = 33,
    /// Fee structure changed (#1938). `target` is a fingerprint of the arguments.
    FeeConfigUpdated = 34,
    /// Insurance configuration changed (#1938). `target` is a fingerprint of the arguments.
    InsuranceConfigUpdated = 35,
    /// Signer quorum changed (#1938). `target` is a fingerprint of the arguments.
    QuorumUpdated = 36,
    /// Voting strategy changed (#1938). `target` is a fingerprint of the arguments.
    VotingStrategyUpdated = 37,
    /// Threshold strategy changed (#1938). `target` is a fingerprint of the arguments.
    ThresholdStrategyUpdated = 38,
    /// DEX configuration changed (#1938). `target` is a fingerprint of the arguments.
    DexConfigUpdated = 39,
    /// Time-weighted voting configuration changed (#1938).
    /// `target` is a fingerprint of the arguments.
    TimeWeightedConfigUpdated = 40,
    /// Permission granted to an address (#1938). `target` is a fingerprint of the arguments.
    PermissionGranted = 41,
    /// Permission revoked from an address (#1938). `target` is a fingerprint of the arguments.
    PermissionRevoked = 42,
    /// Signer tier changed (#1938). `target` is a fingerprint of the arguments.
    SignerTierUpdated = 43,
    /// Pre- or post-execution hook registered (#1938). `target` is a fingerprint of the arguments.
    HookRegistered = 44,
    /// Pre- or post-execution hook removed (#1938). `target` is a fingerprint of the arguments.
    HookRemoved = 45,
    /// Keeper hook registered (#1938). `target` is a fingerprint of the arguments.
    KeeperHookRegistered = 46,
    /// Keeper hook removed (#1938). `target` is a fingerprint of the arguments.
    KeeperHookRemoved = 47,
    /// A milestone of an escrow was marked complete by the funder or arbitrator.
    MilestoneCompleted = 51,
    /// A streaming payment was created (#1914).
    /// `target` is the stream id.
    StreamCreated = 52,
    /// A cold signer rotation was proposed, approved, or executed (#2085).
    ColdSignerRotation = 53,
}

/// A governed replacement of a cold signer's on-chain address.
#[contracttype]
#[derive(Clone, Debug)]
pub struct ColdSignerRotation {
    pub id: u64,
    pub proposer: soroban_sdk::Address,
    pub old_signer: soroban_sdk::Address,
    pub new_signer: soroban_sdk::Address,
    pub approvals: soroban_sdk::Vec<soroban_sdk::Address>,
    pub signers: soroban_sdk::Vec<soroban_sdk::Address>,
    pub threshold: u32,
    pub status: ProposalStatus,
    pub created_at: u64,
    pub expires_at: u64,
    pub rotation_delay: u64,
    pub approved_at: u64,
    pub execute_after_ledger: u64,
}

/// Audit trail entry with cryptographic verification
#[contracttype]
#[derive(Clone, Debug)]
pub struct AuditEntry {
    /// Unique entry ID
    pub id: u64,
    /// Action performed
    pub action: AuditAction,
    /// Actor who performed the action
    pub actor: Address,
    /// Target of the action (proposal ID, address, etc.)
    pub target: u64,
    /// Ledger timestamp
    pub timestamp: u64,
    /// Hash of previous entry (chain integrity)
    pub prev_hash: u64,
    /// Hash of this entry
    pub hash: u64,
}
// ============================================================================
// Issue #1087: Audit Trail Compression with Selective Disclosure
// ============================================================================

/// A Merkle-root checkpoint over a batch of archived audit entries.
///
/// Once created, the individual `AuditEntry` records in the batch are removed
/// from Persistent storage. A Merkle proof can later prove that a specific
/// entry was included in the checkpoint without re-storing all entries.
#[contracttype]
#[derive(Clone, Debug)]
pub struct AuditCheckpoint {
    /// Unique sequential checkpoint ID (1-based)
    pub id: u64,
    /// First audit entry ID in the checkpointed batch (inclusive)
    pub from_entry_id: u64,
    /// Last audit entry ID in the checkpointed batch (inclusive)
    pub to_entry_id: u64,
    /// SHA-256 Merkle root of all entry hashes in the batch
    pub merkle_root: BytesN<32>,
    /// Ledger at which this checkpoint was created
    pub created_at: u64,
}

/// Comment on a proposal
// Proposal Templates (Issue: feature/contract-templates)
// ============================================================================

/// Proposal template for recurring operations
///
/// Templates allow pre-approved proposal configurations to be stored on-chain,
/// enabling quick creation of common proposals like monthly payroll.
#[contracttype]
#[derive(Clone, Debug)]
pub struct ProposalTemplate {
    /// Unique template identifier
    pub id: u64,
    /// Human-readable template name
    pub name: Symbol,
    /// Template description
    pub description: Symbol,
    /// Default recipient address (optional - can be overridden)
    pub recipient: Address,
    /// Default token contract address
    pub token: Address,
    /// Default amount (can be overridden within min/max bounds)
    pub amount: i128,
    /// Default memo/description
    pub memo: Symbol,
    /// Address that created the template
    pub creator: Address,
    /// Template version number (incremented on updates)
    pub version: u32,
    /// Whether the template is active and usable
    pub is_active: bool,
    /// Ledger sequence when template was created
    pub created_at: u64,
    /// Ledger sequence when template was last updated
    pub updated_at: u64,
    /// Minimum allowed amount (0 = no minimum)
    pub min_amount: i128,
    /// Maximum allowed amount (0 = no maximum)
    pub max_amount: i128,
}

/// Overrides for creating a proposal from a template
#[contracttype]
#[derive(Clone, Debug)]
pub struct TemplateOverrides {
    /// Whether to override recipient
    pub override_recipient: bool,
    /// Override recipient address (only used if override_recipient is true)
    pub recipient: Address,
    /// Whether to override amount
    pub override_amount: bool,
    /// Override amount (only used if override_amount is true, must be within template bounds)
    pub amount: i128,
    /// Whether to override memo
    pub override_memo: bool,
    /// Override memo (only used if override_memo is true)
    pub memo: Symbol,
    /// Whether to override priority
    pub override_priority: bool,
    /// Override priority level (only used if override_priority is true)
    pub priority: Priority,
}

// ============================================================================
// Execution Retry (Issue: feature/execution-retry)
// ============================================================================

/// Configuration for automatic retry of failed proposal executions
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RetryConfig {
    /// Whether retry logic is enabled
    pub enabled: bool,
    /// Maximum number of retry attempts allowed per proposal
    pub max_retries: u32,
    /// Initial backoff period in ledgers before first retry (~5 sec/ledger)
    pub initial_backoff_ledgers: u64,
    /// Maximum backoff delay in ledgers (cap for exponential growth)
    pub max_retry_delay: u64,
}

/// Tracks retry state for a specific proposal execution
#[contracttype]
#[derive(Clone, Debug)]
pub struct RetryState {
    /// Number of retry attempts made so far
    pub retry_count: u32,
    /// Earliest ledger when next retry is allowed (exponential backoff)
    pub next_retry_ledger: u64,
    /// Ledger of the last retry attempt
    pub last_retry_ledger: u64,
}

/// Record for proposals that exhausted all retry attempts
#[contracttype]
#[derive(Clone, Debug)]
pub struct DeadLetterRecord {
    pub id: u64,
    pub proposal_id: u64,
    pub retry_count: u32,
    pub last_error: u32,
    pub added_at: u64,
    pub processed: bool,
}

// ============================================================================
// Subscription System (Issue: feature/subscription-system)
// ============================================================================

/// Subscription tier levels
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum SubscriptionTier {
    Basic = 0,
    Standard = 1,
    Premium = 2,
    Enterprise = 3,
}

/// Subscription status
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum SubscriptionStatus {
    Active = 0,
    Cancelled = 1,
    Expired = 2,
    Suspended = 3,
    Paused = 4,
}

/// Subscription record
#[contracttype]
#[derive(Clone, Debug)]
pub struct Subscription {
    pub id: u64,
    pub subscriber: Address,
    pub service_provider: Address,
    pub tier: SubscriptionTier,
    pub token: Address,
    pub amount_per_period: i128,
    pub interval_ledgers: u64,
    pub next_renewal_ledger: u64,
    pub created_at: u64,
    pub status: SubscriptionStatus,
    pub total_payments: u32,
    pub last_payment_ledger: u64,
    pub auto_renew: bool,
    /// Number of ledgers after next_renewal_ledger during which late renewal is still accepted
    pub grace_period_ledgers: u64,
    /// Ledger at which the subscription was paused (0 = not paused)
    pub paused_at_ledger: u64,
    /// Source wallet for auto top-up before renewal
    pub auto_topup_source: Option<Address>,
    /// Amount to top-up if balance insufficient (0 = disabled)
    pub auto_topup_amount: i128,
}

/// Payment record for subscription tracking
#[contracttype]
#[derive(Clone, Debug)]
pub struct SubscriptionPayment {
    pub subscription_id: u64,
    pub payment_number: u32,
    pub amount: i128,
    pub paid_at: u64,
    pub period_start: u64,
    pub period_end: u64,
}

// ============================================================================
// Cross-Vault Proposal Coordination (Issue: feature/cross-vault-coordination)
// ============================================================================

/// Status of a cross-vault proposal
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum CrossVaultStatus {
    Pending = 0,
    Approved = 1,
    Executed = 2,
    Failed = 3,
    Cancelled = 4,
}

/// Status of a cross-vault bridge operation
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum BridgeStatus {
    /// Funds reserved in the source vault, awaiting receipt confirmation
    Initiated = 0,
    /// Receipt confirmed. Reserved funds are released to the target vault
    /// immediately, or after the challenge window when one is configured
    /// (see `BridgeReceipt::released`).
    Confirmed = 1,
    Rejected = 2,
    /// Timed out without a receipt; the reservation was unlocked
    Returned = 3,
    /// A fraud proof against the receipt was accepted; the reservation was
    /// unlocked and nothing was released (Issue #2051)
    Disputed = 4,
}

/// Receipt-confirmation settings for `bridge_to_vault` transfers (Issue #2051).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BridgeReceiptConfig {
    /// Optional fraud-proof verifier contract. Must expose
    /// `verify_bridge_fraud_proof(bridge_id: BytesN<32>, claimed_amount: i128, proof: Bytes) -> bool`.
    pub fraud_proof_verifier: Option<Address>,
    /// Ledgers a confirmed receipt stays challengeable before funds can be
    /// released. 0 releases on confirmation.
    pub challenge_window_ledgers: u64,
}

/// First (and only accepted) receipt recorded for a bridge transfer (Issue #2051).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BridgeReceipt {
    pub confirmer: Address,
    pub actual_amount: i128,
    pub confirmed_at: u64,
    /// Ledger after which the reserved funds may be released
    pub release_after: u64,
    /// Whether the reserved funds were transferred to the target vault
    pub released: bool,
}

/// Record of a cross-vault bridge operation
#[contracttype]
#[derive(Clone, Debug)]
pub struct BridgeRecord {
    /// Unique bridge ID (hash of source + target + amount + ledger)
    pub bridge_id: soroban_sdk::BytesN<32>,
    /// Source vault address
    pub source_vault: Address,
    /// Target vault address
    pub target_vault: Address,
    /// Token contract address
    pub token: Address,
    /// Initiated amount
    pub amount: i128,
    /// Minimum amount to receive (slippage protection)
    pub min_received: i128,
    /// Deadline ledger
    pub deadline_ledger: u64,
    /// Current status
    pub status: BridgeStatus,
    /// Actual received amount (only set when Confirmed)
    pub actual_amount: i128,
    /// Ledger when bridge was initiated
    pub initiated_at: u64,
    /// Ledger when bridge was finalized
    pub finalized_at: u64,
}

/// Describes a single action to be executed on a participant vault
#[contracttype]
#[derive(Clone, Debug)]
pub struct VaultAction {
    /// Address of the participant vault contract
    pub vault_address: Address,
    /// Recipient of the transfer from the participant vault
    pub recipient: Address,
    /// Token contract address
    pub token: Address,
    /// Amount to transfer
    pub amount: i128,
    /// Optional memo
    pub memo: Symbol,
}

/// Cross-vault proposal stored alongside the base Proposal
#[contracttype]
#[derive(Clone, Debug)]
pub struct CrossVaultProposal {
    /// List of actions to execute across participant vaults
    pub actions: Vec<VaultAction>,
    /// Current status of the cross-vault proposal
    pub status: CrossVaultStatus,
    /// Per-action execution results (true = success)
    pub execution_results: Vec<bool>,
    /// Ledger when executed (0 if not yet executed)
    pub executed_at: u64,
}

/// Configuration for cross-vault participation
#[contracttype]
#[derive(Clone, Debug)]
pub struct CrossVaultConfig {
    /// Whether this vault participates in cross-vault operations
    pub enabled: bool,
    /// Vault addresses authorized to coordinate actions on this vault
    pub authorized_coordinators: Vec<Address>,
    /// Maximum amount per single cross-vault action
    pub max_action_amount: i128,
    /// Maximum number of actions in a single cross-vault proposal
    pub max_actions: u32,
}

// ============================================================================
// Dispute Resolution (Issue: feature/dispute-resolution)
// ============================================================================

/// Lifecycle status of a dispute
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum DisputeStatus {
    /// Dispute has been filed, awaiting arbitrator review
    Filed = 0,
    /// Arbitrator is actively reviewing the dispute
    UnderReview = 1,
    /// Dispute has been resolved by an arbitrator
    Resolved = 2,
    /// Dispute was dismissed by an arbitrator
    Dismissed = 3,
}

/// Outcome of a dispute resolution (old, kept for compatibility)
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum DisputeResolution {
    /// Ruling in favor of the original proposer (proposal proceeds)
    InFavorOfProposer = 0,
    /// Ruling in favor of the disputer (proposal rejected)
    InFavorOfDisputer = 1,
    /// Compromise reached (proposal modified or partially executed)
    Compromise = 2,
    /// Dispute dismissed as invalid
    Dismissed = 3,
}

/// Outcome of a dispute resolution with bond slashing
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
#[repr(u32)]
#[allow(clippy::enum_variant_names)]
pub enum DisputeOutcome {
    /// Uphold the dispute - release bond to disputer
    UpholdDispute = 0,
    /// Dismiss the dispute - slash 50% of bond
    DismissDispute = 1,
    /// Draw - return full bond to disputer
    DrawDispute = 2,
}

/// On-chain dispute record for a contested proposal
#[contracttype]
#[derive(Clone, Debug)]
pub struct Dispute {
    /// Unique dispute ID
    pub id: u64,
    /// ID of the disputed proposal
    pub proposal_id: u64,
    /// Address that filed the dispute
    pub disputer: Address,
    /// Short reason for the dispute
    pub reason: Symbol,
    /// IPFS hashes or on-chain references to supporting evidence
    pub evidence: Vec<String>,
    /// Current status
    pub status: DisputeStatus,
    /// Resolution outcome (only set when status is Resolved or Dismissed)
    pub resolution: DisputeResolution,
    /// New dispute outcome with bond handling
    pub outcome: DisputeOutcome,
    /// Arbitrator who resolved the dispute (zero-value until resolved)
    pub arbitrator: Address,
    /// Ledger when dispute was filed
    pub filed_at: u64,
    /// Ledger when dispute was resolved (0 if unresolved)
    pub resolved_at: u64,
    /// Bond posted by disputer
    pub dispute_bond: i128,
    /// Token used for the bond
    pub bond_token: Address,
}

// ============================================================================
// Wallet Recovery (Issue: feature/wallet-recovery)
// ============================================================================

/// Recovery configuration stored on-chain
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RecoveryConfig {
    /// List of trusted guardians
    pub guardians: Vec<Address>,
    /// Number of guardian approvals required for recovery
    pub threshold: u32,
    /// Delay in ledgers before recovery can be executed
    pub delay: u64,
    /// Ledgers a recovery proposal stays live after creation. Zero disables expiry.
    pub recovery_ttl_ledgers: u64,
}

impl RecoveryConfig {
    pub fn default(env: &Env) -> Self {
        RecoveryConfig {
            guardians: Vec::new(env),
            threshold: 0,
            delay: 0,
            recovery_ttl_ledgers: 0,
        }
    }
}

/// Recovery proposal status
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum RecoveryStatus {
    Pending = 0,
    Approved = 1,
    Executed = 2,
    Cancelled = 3,
    Expired = 4,
}

/// Proposal to recover wallet access by replacing signers
#[contracttype]
#[derive(Clone, Debug)]
pub struct RecoveryProposal {
    pub id: u64,
    /// Proposed new list of signers
    pub new_signers: Vec<Address>,
    /// Proposed new threshold
    pub new_threshold: u32,
    /// Guardians who have approved this proposal
    pub approvals: Vec<Address>,
    /// Guardians who have voted to cancel an Approved proposal (Issue #1936)
    pub cancel_votes: Vec<Address>,
    /// Current status
    pub status: RecoveryStatus,
    /// Ledger when the proposal was created
    pub created_at: u64,
    /// Earliest ledger when this recovery can be executed
    pub execution_after: u64,
    /// Last ledger on which this proposal can still be approved or executed
    pub expires_at: u64,
    /// Recovery epoch the proposal was opened in (Issue #2059). Approvals
    /// and execution are refused once the vault's epoch has moved on.
    pub epoch: u64,
}

/// Recovery configuration change proposal (Issue #1702)
/// Routes recovery config changes through multisig governance with timelock.
#[contracttype]
#[derive(Clone, Debug)]
pub struct RecoveryConfigChangeProposal {
    pub id: u64,
    /// Address proposing the change
    pub proposer: Address,
    /// New recovery configuration
    pub new_config: RecoveryConfig,
    /// Signers who have approved this proposal
    pub approvals: Vec<Address>,
    /// Current status
    pub status: ProposalStatus,
    /// Ledger when the proposal was created
    pub created_at: u64,
    /// Expiration ledger for voting
    pub expires_at: u64,
}

// ============================================================================
// Escrow System (Issue: feature/escrow-system)
// ============================================================================

/// Status lifecycle of an escrow
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum EscrowStatus {
    /// Escrow created, awaiting funding
    Pending = 0,
    /// Funds locked, milestone phase active
    Active = 1,
    /// All milestones completed, funds ready for release
    MilestonesComplete = 2,
    /// Funds released to recipient
    Released = 3,
    /// Refunded to funder (on failure or dispute)
    Refunded = 4,
    /// Disputed, awaiting arbitration
    Disputed = 5,
}

impl EscrowStatus {
    /// Formal escrow state machine (Issue #2056).
    ///
    /// ```text
    /// Pending (Created) ──fund──▶ Active (Funded) ──milestone*──▶ Active / MilestonesComplete
    ///      Active | MilestonesComplete ──dispute──▶ Disputed
    ///      Active | MilestonesComplete ──expiry / consent / release──▶ Released | Refunded
    ///      Disputed ──arbitration / timeout fallback──▶ Released | Refunded
    /// ```
    ///
    /// `Released` and `Refunded` are terminal. Self-transitions are allowed only
    /// for `Active` (completing or releasing one milestone keeps it `Active`).
    pub fn can_transition_to(&self, next: &EscrowStatus) -> bool {
        use EscrowStatus::*;
        matches!(
            (self, next),
            (Pending, Active)
                | (Active, Active)
                | (Active, MilestonesComplete)
                | (Active, Disputed)
                | (Active, Released)
                | (Active, Refunded)
                | (MilestonesComplete, Disputed)
                | (MilestonesComplete, Released)
                | (MilestonesComplete, Refunded)
                | (Disputed, Released)
                | (Disputed, Refunded)
        )
    }

    /// Whether the escrow can no longer move funds.
    pub fn is_terminal(&self) -> bool {
        matches!(self, EscrowStatus::Released | EscrowStatus::Refunded)
    }
}

/// Milestone tracking unit for progressive fund release
#[contracttype]
#[derive(Clone, Debug)]
pub struct Milestone {
    /// Amount released when this milestone completes; must sum to the escrow total
    pub amount: i128,
    /// Unique milestone ID
    pub id: u64,
    /// Percentage of total escrow amount (0-100)
    pub percentage: u32,
    /// Ledger when this milestone can be marked complete
    pub release_ledger: u64,
    /// Whether this milestone has been verified as complete
    pub is_completed: bool,
    /// Ledger when milestone was completed (0 if not completed)
    pub completion_ledger: u64,
}

/// Pause history record for streaming payments - Issue #1429
#[contracttype]
#[derive(Clone, Debug)]
pub struct PauseRecord {
    /// Ledger when pause started
    pub pause_ledger: u64,
    /// Ledger when pause ended (0 if still paused)
    pub resume_ledger: u64,
    /// Duration of pause in ledgers
    pub duration_ledgers: u64,
}

/// Vote record for escrow release voting - Issue #1431
#[contracttype]
#[derive(Clone, Debug)]
pub struct EscrowVote {
    /// Signer who voted
    pub voter: Address,
    /// Whether they approved (true) or rejected (false)
    pub approved: bool,
    /// Ledger when vote was cast
    pub voted_at: u64,
}

/// Fan-out recipient for multi-recipient streaming - Issue #1430
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FanOutRecipient {
    /// Recipient address
    pub address: Address,
    /// Percentage of stream (0-100)
    pub percentage: u32,
}

/// Escrow agreement holding funds with milestone-based releases
#[contracttype]
#[derive(Clone, Debug)]
pub struct Escrow {
    /// Unique escrow ID
    pub id: u64,
    /// Address that funded the escrow
    pub funder: Address,
    /// Address that receives funds on completion
    pub recipient: Address,
    /// Token contract address
    pub token: Address,
    /// Total escrow amount (in token's smallest unit)
    pub total_amount: i128,
    /// Amount already released
    pub released_amount: i128,
    /// Milestones for progressive fund release
    pub milestones: Vec<Milestone>,
    /// Current escrow status
    pub status: EscrowStatus,
    /// Arbitrator for dispute resolution
    pub arbitrator: Address,
    /// Optional dispute details if disputed
    pub dispute_reason: Symbol,
    /// Ledger when escrow was created
    pub created_at: u64,
    /// Ledger when escrow expires (full refund if not completed)
    pub expires_at: u64,
    /// Ledger when escrow was released/refunded (0 if still active)
    pub finalized_at: u64,
    /// Ledger when the escrow was disputed (0 if never disputed).
    /// Arbitration timeout is measured from this ledger.
    pub disputed_at: u64,
    /// Whether escrow release requires signer voting approval - Issue #1431
    pub requires_signer_approval: bool,
    /// Count of approval votes received - Issue #1431
    pub approval_votes: u32,
    /// Count of rejection votes received - Issue #1431
    pub rejection_votes: u32,
}

/// Pending mutual-consent release for an escrow (Issue #2142).
///
/// Each party records the release amount they agree to. Settlement happens once
/// both parties have recorded the same amount.
#[contracttype]
#[derive(Clone, Debug)]
pub struct EscrowConsent {
    /// Amount the funder consented to release to the recipient (None = not yet consented)
    pub funder_amount: Option<i128>,
    /// Amount the recipient consented to release to themselves (None = not yet consented)
    pub recipient_amount: Option<i128>,
}

// ============================================================================
// Time-Weighted Voting (Issue: feature/time-weighted-voting)
// ============================================================================

/// Token lock for time-weighted voting power
#[contracttype]
#[derive(Clone, Debug)]
pub struct TokenLock {
    /// Address that locked the tokens
    pub owner: Address,
    /// Token contract address
    pub token: Address,
    /// Amount of tokens locked
    pub amount: i128,
    /// Ledger when tokens were locked
    pub locked_at: u64,
    /// Duration of the lock in ledgers
    pub duration: u64,
    /// Ledger when tokens can be unlocked
    pub unlock_at: u64,
    /// Whether the lock is active
    pub is_active: bool,
    /// Voting power multiplier (basis points, e.g., 10000 = 1x, 20000 = 2x)
    pub power_multiplier_bps: u32,
}

impl TokenLock {
    /// Calculate voting power based on locked amount and duration
    /// Longer locks get higher multipliers:
    /// - < 30 days: 1.0x (10000 bps)
    /// - 30-90 days: 1.5x (15000 bps)
    /// - 90-180 days: 2.0x (20000 bps)
    /// - 180-365 days: 3.0x (30000 bps)
    /// - > 365 days: 4.0x (40000 bps)
    pub fn calculate_voting_power(&self) -> i128 {
        if !self.is_active {
            return 0;
        }
        (self.amount * self.power_multiplier_bps as i128) / 10_000
    }

    /// Calculate power multiplier based on lock duration
    pub fn calculate_multiplier(duration_ledgers: u64) -> u32 {
        const DAY_LEDGERS: u64 = 17_280; // ~24 hours at 5 sec/ledger

        if duration_ledgers < 30 * DAY_LEDGERS {
            10_000 // 1.0x
        } else if duration_ledgers < 90 * DAY_LEDGERS {
            15_000 // 1.5x
        } else if duration_ledgers < 180 * DAY_LEDGERS {
            20_000 // 2.0x
        } else if duration_ledgers < 365 * DAY_LEDGERS {
            30_000 // 3.0x
        } else {
            40_000 // 4.0x
        }
    }

    /// Calculate remaining voting power with time decay
    /// Power decays linearly as lock approaches expiration
    pub fn calculate_decayed_power(&self, current_ledger: u64) -> i128 {
        if !self.is_active || current_ledger >= self.unlock_at {
            return 0;
        }

        let _elapsed = current_ledger.saturating_sub(self.locked_at);
        let remaining = self.unlock_at.saturating_sub(current_ledger);

        // Linear decay: power = base_power * (remaining / duration)
        let base_power = self.calculate_voting_power();
        (base_power * remaining as i128) / self.duration as i128
    }
}

/// Time-weighted voting configuration
#[contracttype]
#[derive(Clone, Debug)]
pub struct TimeWeightedConfig {
    /// Whether time-weighted voting is enabled
    pub enabled: bool,
    /// Minimum lock duration in ledgers
    pub min_lock_duration: u64,
    /// Maximum lock duration in ledgers
    pub max_lock_duration: u64,
    /// Whether to apply time decay to voting power
    pub apply_decay: bool,
    /// Penalty for early unlock (basis points, e.g., 1000 = 10%)
    pub early_unlock_penalty_bps: u32,
    /// The only token that may be locked for voting power (#1705).
    /// `None` means no token is accepted.
    pub governance_token: Option<Address>,
}

impl Default for TimeWeightedConfig {
    fn default() -> Self {
        const DAY_LEDGERS: u64 = 17_280;
        TimeWeightedConfig {
            enabled: false,
            min_lock_duration: 7 * DAY_LEDGERS,   // 7 days minimum
            max_lock_duration: 730 * DAY_LEDGERS, // 2 years maximum
            apply_decay: true,
            early_unlock_penalty_bps: 1000, // 10% penalty
            governance_token: None,
        }
    }
}

impl Escrow {
    /// Calculate total percentage from all milestones
    pub fn total_milestone_percentage(&self) -> u32 {
        let mut total: u32 = 0;
        for i in 0..self.milestones.len() {
            if let Some(m) = self.milestones.get(i) {
                total = total.saturating_add(m.percentage);
            }
        }
        total
    }

    /// Calculate amount available for immediate release
    pub fn amount_to_release(&self) -> i128 {
        let mut completed_percentage: u32 = 0;
        for i in 0..self.milestones.len() {
            if let Some(m) = self.milestones.get(i) {
                if m.is_completed {
                    completed_percentage = completed_percentage.saturating_add(m.percentage);
                }
            }
        }
        (self.total_amount * completed_percentage as i128) / 100 - self.released_amount
    }
}

// ============================================================================
// Price-Gated Escrow Conditions (Issue: feature/escrow-oracle)
// ============================================================================

/// Oracle + asset information shared by both price-condition variants.
/// Stored as a tuple variant payload because `#[contracttype]` enums require
/// tuple or unit variants (not named/struct variants).
#[contracttype]
#[derive(Clone, Debug)]
pub struct PriceConditionArgs {
    /// Address of the oracle contract exposing `get_price(asset_pair) -> VaultPriceData`.
    pub oracle: Address,
    /// The asset-pair symbol the oracle understands (e.g. `"XLM_USD"`).
    pub asset_pair: Symbol,
    /// Price threshold in oracle-native units; must be strictly positive.
    pub threshold: i128,
}

/// Release condition attached to an escrow.
///
/// `Manual`     — original behaviour; only `release_escrow_funds` can release.
/// `PriceAbove` — release when oracle reports `price > threshold`.
/// `PriceBelow` — release when oracle reports `price < threshold`.
#[contracttype]
#[derive(Clone, Debug)]
pub enum EscrowCondition {
    /// No programmatic condition — release is triggered manually.
    Manual,
    /// Release when the oracle price is strictly above the threshold.
    PriceAbove(PriceConditionArgs),
    /// Release when the oracle price is strictly below the threshold.
    PriceBelow(PriceConditionArgs),
}

/// Thin client interface for an external oracle contract.
///
/// The oracle must expose a single `get_price(asset_pair: Symbol) -> VaultPriceData`
/// method.  Any contract that satisfies this ABI (including the in-test MockOracle)
/// can be used as the `oracle` address inside an `EscrowCondition`.
#[soroban_sdk::contractclient(name = "PriceOracleClient")]
pub trait PriceOracleInterface {
    fn get_price(env: soroban_sdk::Env, asset_pair: soroban_sdk::Symbol) -> VaultPriceData;
}

// ============================================================================
// Dynamic Fee Structure (Issue: feature/dynamic-fees)
// ============================================================================

/// Status of a funding round milestone
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum FundingMilestoneStatus {
    /// Milestone is pending completion
    Pending,
    /// Milestone has been submitted for verification
    Submitted,
    /// Milestone has been verified and approved
    Verified,
    /// Milestone has been verified and its tranche paid out; cannot be paid again
    Released,
    /// Milestone was rejected
    Rejected,
}

/// A milestone within a funding round
#[contracttype]
#[derive(Clone, Debug)]
pub struct FundingMilestone {
    /// Milestone description
    pub description: String,
    /// Amount to release upon completion (in stroops) — used when release_percentage_bps = 0
    pub amount: i128,
    /// Percentage of total amount in basis points (e.g. 2500 = 25%).
    /// Must sum to exactly 10000 across all milestones in a round.
    /// When 0 for all milestones, the fixed `amount` field is used instead.
    pub release_percentage_bps: u32,
    /// Current status
    pub status: FundingMilestoneStatus,

    /// Ledger when milestone was submitted
    pub submitted_at: u64,

    /// Ledger when milestone was first verified/submitted for verification
    pub verified_at: u64,

    /// Number of required approvals for quorum
    pub required_verifiers: u32,

    /// All addresses that have verified this milestone
    pub verifications: Vec<Address>,

    /// Rejection reason, if rejected
    pub rejection_reason: Option<String>,
}

/// Status of a funding round
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum FundingRoundStatus {
    /// Round is pending approval
    Pending,
    /// Round has been approved by admin (ready to become active)
    Approved,
    /// Round is active — milestones can be submitted and verified
    Active,
    /// Round has been completed (all milestones verified and paid)
    Completed,
    /// Round was cancelled
    Cancelled,
}

/// A funding round with multiple milestones
#[contracttype]
#[derive(Clone, Debug)]
pub struct FundingRound {
    /// Unique round ID
    pub id: u64,
    /// Associated proposal ID
    pub proposal_id: u64,
    /// Project recipient
    pub recipient: Address,
    /// Token address for funding
    pub token: Address,
    /// Total amount for this round
    pub total_amount: i128,
    /// Amount already released
    pub released_amount: i128,
    /// Milestones for this round
    pub milestones: Vec<FundingMilestone>,
    /// Current status
    pub status: FundingRoundStatus,
    /// Ledger when round was created
    pub created_at: u64,
    /// Ledger when round was approved
    pub approved_at: u64,
    /// Ledger when round was completed/cancelled
    pub finalized_at: u64,
}

impl FundingRound {
    /// Calculate total amount from all milestones
    pub fn total_milestone_amount(&self) -> i128 {
        let mut total: i128 = 0;
        for i in 0..self.milestones.len() {
            if let Some(m) = self.milestones.get(i) {
                total = total.saturating_add(m.amount);
            }
        }
        total
    }

    /// Calculate amount available for release based on verified milestones
    pub fn amount_to_release(&self) -> i128 {
        let mut verified_amount: i128 = 0;
        for i in 0..self.milestones.len() {
            if let Some(m) = self.milestones.get(i) {
                if matches!(
                    m.status,
                    FundingMilestoneStatus::Verified | FundingMilestoneStatus::Released
                ) {
                    verified_amount = verified_amount.saturating_add(m.amount);
                }
            }
        }
        verified_amount - self.released_amount
    }

    /// Check if all milestones are verified
    pub fn all_milestones_verified(&self) -> bool {
        for i in 0..self.milestones.len() {
            if let Some(m) = self.milestones.get(i) {
                if !matches!(
                    m.status,
                    FundingMilestoneStatus::Verified | FundingMilestoneStatus::Released
                ) {
                    return false;
                }
            }
        }
        true
    }
}

/// Configuration for funding rounds system
#[contracttype]
#[derive(Clone, Debug)]
pub struct FundingRoundConfig {
    /// Whether funding rounds are enabled
    pub enabled: bool,
    /// Minimum number of milestones per round
    pub min_milestones: u32,
    /// Maximum number of milestones per round
    pub max_milestones: u32,
    /// Minimum amount per milestone
    pub min_milestone_amount: i128,
    /// Maximum rounds per proposal
    pub max_rounds_per_proposal: u32,
}

/// A single operation within a batch transaction
/// Fee tier based on transaction volume
#[contracttype]
#[derive(Clone, Debug)]
pub struct FeeTier {
    /// Cumulative volume threshold to qualify for this tier (in stroops)
    pub volume_threshold: i128,
    /// Fee rate in basis points (e.g., 100 = 1%); minimum 1, maximum 10_000
    pub fee_bps: u32,
}

/// Dynamic fee structure configuration
#[contracttype]
#[derive(Clone, Debug)]
pub struct FeeStructure {
    /// Volume-based fee tiers (sorted by min_volume ascending)
    pub tiers: Vec<FeeTier>,
    /// Base fee rate in basis points (used if no tiers match)
    pub base_fee_bps: u32,
    /// Reputation score threshold for discount eligibility
    pub reputation_discount_threshold: u32,
    /// Discount percentage for high-reputation users (0-100)
    pub reputation_discount_percentage: u32,
    /// Treasury address for fee distribution
    pub treasury: Address,
    /// Whether fee collection is enabled
    pub enabled: bool,
}

/// A single fee tier within a [`VaultTemplate`]. The volume threshold is
/// expressed as a percentage of the per-proposal spending limit rather than
/// an absolute amount, so the tier ladder scales with the target vault's size.
#[contracttype]
#[derive(Clone, Debug)]
pub struct TemplateFeeTier {
    /// Cumulative volume threshold, as a percentage of the per-proposal spending limit
    pub volume_threshold_ratio_percent: u32,
    /// Fee rate in basis points (e.g., 100 = 1%)
    pub fee_bps: u32,
}

/// Sanitized, serializable snapshot of a vault's configuration shape, suitable
/// for cloning into a freshly-deployed vault via `initialize_from_template`.
///
/// Signer/veto/hook/treasury addresses and absolute amounts are never
/// included — only ratios (relative to the per-proposal spending limit or
/// signer count), structural settings, and a feature-enablement bitmask.
/// Private configuration (e.g. oracle keys, recovery guardians) is excluded.
#[contracttype]
#[derive(Clone, Debug)]
pub struct VaultTemplate {
    /// Template format version, for forward compatibility as the shape evolves
    pub version: u32,
    /// Required approvals as a percentage of signer count (1-100, ceil-rounded)
    pub threshold_ratio_percent: u32,
    /// Quorum requirement as a percentage of signer count (0 = disabled)
    pub quorum_percentage: u32,
    /// Delay in ledgers for timelocked proposals
    pub timelock_delay_ledgers: u64,
    /// Timelock trigger threshold, as a percentage of the per-proposal spending limit (0 = disabled)
    pub timelock_threshold_pct: u32,
    /// Veto window in ledgers after proposal creation (0 = veto disabled)
    pub veto_window_ledgers: u64,
    /// Daily spending limit, as a percentage of the per-proposal spending limit
    pub daily_limit_ratio_percent: u32,
    /// Weekly spending limit, as a percentage of the per-proposal spending limit
    pub weekly_limit_ratio_percent: u32,
    /// Dynamic fee tier ladder (volume thresholds are relative, not absolute)
    pub fee_tiers: Vec<TemplateFeeTier>,
    /// Base fee rate in basis points (used if no tier matches)
    pub base_fee_bps: u32,
    /// Bitmask of enabled optional features — see `VaultTemplate::FEATURE_*` constants
    pub enabled_features: u32,
    /// Grace period in ledgers after voting deadline before auto-expiry
    pub grace_period_ledgers: u64,
    /// Vote weight model
    pub vote_weight: VoteWeight,
    /// High impact score threshold (0-100)
    pub high_impact_threshold: u32,
    /// Minimum delay in ledgers before admin role can be rotated
    pub admin_rotation_delay: u64,
}

impl VaultTemplate {
    /// Template format version produced by the current contract build.
    pub const CURRENT_VERSION: u32 = 1;

    pub const FEATURE_WHITELIST_MODE: u32 = 1 << 0;
    pub const FEATURE_RETRY: u32 = 1 << 1;
    pub const FEATURE_STAKING: u32 = 1 << 2;
    pub const FEATURE_FEE_COLLECTION: u32 = 1 << 3;
}

impl FeeStructure {
    pub fn default(env: &Env) -> Self {
        // Use contract's own address as default treasury
        // Admin should set a proper treasury address before enabling fees
        let treasury = env.current_contract_address();

        FeeStructure {
            tiers: Vec::new(env),
            base_fee_bps: 50, // 0.5% default
            reputation_discount_threshold: 750,
            reputation_discount_percentage: 50, // 50% discount
            treasury,
            enabled: false,
        }
    }
}

/// Fee calculation result
#[contracttype]
#[derive(Clone, Debug)]
pub struct FeeCalculation {
    /// Base fee before discounts
    pub base_fee: i128,
    /// Discount amount applied
    pub discount: i128,
    /// Final fee to collect
    pub final_fee: i128,
    /// Fee rate used (in basis points)
    pub fee_bps: u32,
    /// Whether reputation discount was applied
    pub reputation_discount_applied: bool,
}

// ============================================================================
// Tiered Recurring-Payment Fee System
// ============================================================================

/// Tracks a payer's cumulative payment volume within the current fee window.
/// Stored in Temporary storage; absence means the window has expired and volume is 0.
#[contracttype]
#[derive(Clone, Debug)]
pub struct CumulativeVolume {
    /// Total payment volume processed during the current window (in stroops)
    pub volume: i128,
    /// Ledger sequence at which the current window started
    pub window_start: u64,
}

/// Admin-configurable settings for the tiered recurring-payment fee system.
/// Stored as instance storage under FeatureKey::TierFeeConfig.
#[contracttype]
#[derive(Clone, Debug)]
pub struct TierFeeConfig {
    /// Fee tiers sorted ascending by volume_threshold (max 5)
    pub tiers: Vec<FeeTier>,
    /// Volume window length in ledgers; 0 means use the 30-day default
    pub volume_window: u64,
}

// ============================================================================
// Execution Snapshot (for rollback support)
// ============================================================================

/// Snapshot of proposal state before execution
#[contracttype]
#[derive(Clone, Debug)]
pub struct ExecutionSnapshot {
    /// The proposal at time of execution
    pub proposal: Proposal,
    /// Whether it was in priority queue
    pub was_in_priority_queue: bool,
}

/// Details of a transfer
#[contracttype]
#[derive(Clone, Debug)]
pub struct TransferDetails {
    /// Recipient address
    pub recipient: Address,
    /// Token contract address
    pub token: Address,
    /// Amount to transfer
    pub amount: i128,
}

// ============================================================================
// Issue #1094: On-Chain Recipient Whitelist
// ============================================================================

/// Entry in the on-chain recipient whitelist
#[contracttype]
#[derive(Clone, Debug)]
pub struct WhitelistEntry {
    /// Human-readable label for this entry
    pub label: Symbol,
    /// Maximum amount allowed per proposal to this recipient (0 = no limit)
    pub max_amount: i128,
    /// Ledger after which this entry expires (0 = never expires)
    pub expiry_ledger: u32,
    /// Signers who approved adding this entry
    pub approved_by: Vec<Address>,
}

// ============================================================================
// Issue #1095: Voting Power Snapshot
// ============================================================================
// (Fields are added to Proposal: signer_snapshot: Map<Address, i128>)
// No separate type needed — Map is used inline.

// ============================================================================
// Issue #1096: Multi-Phase Proposal Execution
// ============================================================================

/// Which direction a list-membership change applies.
///
/// Used by [`ProposalOperation::UpdateWhitelist`] so one operation variant
/// covers both additions and removals.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum ListAction {
    /// Add the address to the list.
    Add = 0,
    /// Remove the address from the list.
    Remove = 1,
}

/// Operation that can be performed in a proposal phase
#[contracttype]
#[derive(Clone, Debug)]
pub enum ProposalOperation {
    /// Transfer tokens: (recipient, token, amount, memo)
    Transfer(Address, Address, i128, Symbol),
    /// Remove a signer from the vault's signer set (Issue #1526). Requires
    /// multisig approval via the proposal workflow rather than a direct
    /// Admin call, so a single compromised Admin key cannot gut the signer set.
    RemoveSigner(Address),
    /// Add or remove a whitelist address.
    ///
    /// Routed through the proposal workflow so a high-value vault can require
    /// M-of-N approval for whitelist changes instead of trusting a single
    /// Admin key. The whitelist governs who may receive funds, so unilateral
    /// edits amount to unilateral spending authority.
    UpdateWhitelist(Address, ListAction),
    /// Create a vesting schedule: (beneficiary, token, total, cliff_ledger,
    /// start_ledger, end_ledger). Only reachable through an approved proposal,
    /// so a single Admin cannot commit treasury funds to vesting on their own.
    CreateVesting(Address, Address, i128, u32, u32, u32),
}

/// Optional ProposalOperation wrapper (Soroban contracttype limitation)
#[contracttype]
#[derive(Clone, Debug)]
pub enum OptionalProposalOperation {
    None,
    Some(ProposalOperation),
}

/// Status of a single proposal phase
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum ProposalPhaseStatus {
    Pending = 0,
    Executed = 1,
    RolledBack = 2,
    Failed = 3,
}

/// A single phase in a multi-phase proposal
#[contracttype]
#[derive(Clone, Debug)]
pub struct ProposalPhase {
    /// The operation to execute in this phase
    pub operation: ProposalOperation,
    /// Optional rollback operation to run if a later phase fails
    pub rollback_operation: OptionalProposalOperation,
    /// Execution status
    pub status: ProposalPhaseStatus,
}

/// Outcome of executing a multi-phase proposal.
///
/// Returned instead of an `Err` on phase failure so the attempt is persisted:
/// each phase status is written back and the base proposal is marked
/// `Rejected` (`success == false`) or `Executed` (`success == true`).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PhaseExecutionOutcome {
    /// ID of the base proposal that was executed.
    pub proposal_id: u64,
    /// Number of phases that executed successfully.
    pub executed_count: u32,
    /// Index of the phase that failed, if any.
    pub failed_phase: Option<u32>,
    /// True when every phase executed successfully.
    pub success: bool,
}

/// Multi-phase proposal stored alongside the base Proposal
#[contracttype]
#[derive(Clone, Debug)]
pub struct MultiPhaseProposal {
    /// Base proposal ID
    pub proposal_id: u64,
    /// Ordered list of phases (max 5)
    pub phases: Vec<ProposalPhase>,
    /// Index of last successfully executed phase (-1 if none)
    pub last_executed_phase: i32,
    /// Sum of the amounts across all phases, cached at creation time so
    /// approval-time spending-limit, timelock, and impact-scoring checks can
    /// see the total committed value without re-walking the phase list.
    pub total_amount: i128,
}

// ============================================================================
// Issue #2224: Phased disbursement schedules with dependency gates
// ============================================================================

/// Status of a single disbursement tranche.
#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum TrancheStatus {
    Pending = 0,
    Executed = 1,
    Blocked = 2,
    Failed = 3,
    Cancelled = 4,
}

/// What to do when a tranche fails and later tranches remain.
#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum PartialFailPolicy {
    /// Abort the remaining schedule and release its reservation.
    Abort = 0,
    /// Mark the failed tranche and let independent tranches continue.
    Continue = 1,
}

/// One tranche of a phased disbursement schedule.
#[contracttype]
#[derive(Clone, Debug)]
pub struct DisbursementTranche {
    pub id: u32,
    pub amount: i128,
    pub unlock_ledger: u64,
    /// Proposal that must be `Executed` before this tranche can pay.
    pub depends_on_proposal: Option<u64>,
    /// Escrow that must be `Released` before this tranche can pay.
    pub depends_on_escrow: Option<u64>,
    pub status: TrancheStatus,
}

/// A budgeted, dependency-gated disbursement schedule.
#[contracttype]
#[derive(Clone, Debug)]
pub struct DisbursementSchedule {
    pub id: u64,
    pub proposer: Address,
    pub recipient: Address,
    pub token: Address,
    pub tranches: Vec<DisbursementTranche>,
    pub policy: PartialFailPolicy,
    /// Total amount reserved at creation; released exactly once on
    /// completion, abort, or cancellation.
    pub reserved_amount: i128,
    pub reservation_released: bool,
    pub cancelled: bool,
}

/// Structured failure emitted when a tranche cannot execute.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DisbursementFailure {
    pub schedule_id: u64,
    pub tranche_id: u32,
    pub code: u32,
    pub reason: Symbol,
}

// ============================================================================
// Issue #1097: Cross-Contract Capability Tokens
// ============================================================================

// ============================================================================
// Issue #1100: Vault Merge Protocol
// ============================================================================

/// Lifecycle states of a vault merge operation.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum MergeStatus {
    /// Merge has been initiated; source vault is locked (paused).
    Initiated = 0,
    /// All assets transferred; awaiting `complete_merge()`.
    Transferring = 1,
    /// Merge completed; source vault permanently deactivated.
    Completed = 2,
    /// Merge aborted; source vault unpaused.
    Aborted = 3,
}

/// Record tracking an in-progress or completed vault merge.
#[contracttype]
#[derive(Clone, Debug)]
pub struct MergeRecord {
    /// Unique merge ID
    pub id: u64,
    /// Source vault contract address (will be deactivated on completion)
    pub source_vault: Address,
    /// Target vault contract address (receives all assets)
    pub target_vault: Address,
    /// Admin address of the source vault that approved the merge
    pub source_admin: Address,
    /// Admin address of the target vault that approved the merge
    pub target_admin: Address,
    /// Current merge lifecycle status
    pub status: MergeStatus,
    /// Ledger at which the merge was initiated
    pub initiated_at: u64,
    /// Ledger at which the merge was completed or aborted (0 if in progress)
    pub finalized_at: u64,
    /// Number of proposals transferred (capped at MAX_PROPOSALS_PER_MERGE)
    pub proposals_transferred: u32,
    /// Number of recurring payments transferred
    pub recurring_transferred: u32,
}

/// Scoped capability granted to an external address
#[contracttype]
#[derive(Clone, Debug)]
pub enum Capability {
    /// Allow initiating a stream up to max_amount
    InitiateStream(i128),
    /// Allow creating a proposal up to max_amount
    CreateProposal(i128),
    /// Allow executing a specific recurring payment
    ExecuteRecurring(u64),
}

/// Runtime scope of a capability token (Issue #2052).
///
/// Kept beside the `CapabilityToken` record so tokens granted before this
/// runtime existed still decode; such legacy tokens behave as root tokens with
/// no ceiling, issued in epoch 0.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CapabilityScope {
    /// Vault the token is valid for (must be this contract)
    pub vault: Address,
    /// Cumulative amount ceiling across all uses (0 = no ceiling)
    pub amount_ceiling: i128,
    /// Cumulative amount spent through this token and its delegates
    pub spent: i128,
    /// Parent token for delegated capabilities
    pub parent: Option<BytesN<32>>,
    /// Delegation depth (root = 0)
    pub depth: u32,
    /// Capability epoch at issuance; tokens from older epochs are invalid
    pub epoch: u64,
    /// Admin (root) or delegating holder that issued the token
    pub issuer: Address,
}

/// Capability token granting scoped permissions to an external address
#[contracttype]
#[derive(Clone, Debug)]
pub struct CapabilityToken {
    /// Unique token ID (32 bytes)
    pub id: soroban_sdk::BytesN<32>,
    /// Address the token is granted to
    pub granted_to: Address,
    /// List of capabilities this token grants
    pub capabilities: Vec<Capability>,
    /// Ledger after which this token expires
    pub expires_at: u32,
    /// Maximum number of times this token can be used (0 = unlimited)
    pub max_uses: u32,
    /// Number of times this token has been used
    pub uses_count: u32,
    /// Whether this token has been revoked
    pub revoked: bool,
}

// ============================================================================
// Issue #1077: Hierarchical Tag Taxonomy
// ============================================================================

/// A hierarchical tag node with optional parent linkage (max depth 3).
#[contracttype]
#[derive(Clone, Debug)]
pub struct Tag {
    /// Unique tag ID
    pub id: u64,
    /// Human-readable tag name (unique within same parent scope)
    pub name: Symbol,
    /// Parent tag ID (None = root tag)
    pub parent_id: Option<u64>,
    /// Hierarchy depth: 0 = root, 1 = child, 2 = grandchild (max)
    pub level: u32,
}

// ============================================================================
// Issue #1085: Gas Cost Estimation Oracle
// ============================================================================

/// Which price source was used when producing a fee estimate.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum GasPriceSource {
    /// Live price fetched from the configured gas-price oracle.
    Oracle,
    /// Static `stroops_per_10k_compute_units` value from the local CostModel
    /// (used when no oracle is configured, or on oracle failure).
    LocalFallback,
}

/// Configuration for the gas-price oracle integration (Issue #1367).
///
/// Stored in instance storage and set by an admin via `set_gas_price_oracle`.
/// When present, `estimate_proposal_cost` queries this oracle for a live
/// stroops-per-10k-compute-units price instead of relying solely on the
/// static `CostModel.stroops_per_10k_compute_units` constant.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct GasPriceOracleConfig {
    /// Address of the gas-price oracle contract.
    /// The oracle must expose `lastprice(asset: Address) -> Option<VaultPriceData>`.
    pub address: Address,
    /// Maximum age in seconds since the oracle's recorded timestamp before
    /// the price is treated as stale and the local fallback is used.
    pub max_staleness: u32,
}

/// Estimated compute cost breakdown for a proposal's execution.
#[contracttype]
#[derive(Clone, Debug)]
pub struct CostEstimate {
    /// Estimated Soroban compute units (with 10% buffer applied)
    pub compute_units: u64,
    /// Estimated ledger entry reads
    pub ledger_reads: u32,
    /// Estimated ledger entry writes
    pub ledger_writes: u32,
    /// Fee estimate in stroops (XLM * 10^7)
    pub fee_estimate_xlm: i128,
    /// Stroops-per-10k-compute-units price actually used for the estimate.
    pub price_used: i128,
    /// Whether the price came from the oracle or the local CostModel fallback.
    pub price_source: GasPriceSource,
}

/// Per-operation cost weights stored on-chain and updatable by admin.
#[contracttype]
#[derive(Clone, Debug)]
pub struct CostModel {
    /// Base compute units for any proposal execution
    pub base_compute_units: u64,
    /// Additional compute units per execution condition
    pub per_condition_compute_units: u64,
    /// Additional compute units per attachment reference
    pub per_attachment_compute_units: u64,
    /// Additional compute units per phase (for multi-phase proposals)
    pub per_phase_compute_units: u64,
    /// Base number of ledger reads per execution
    pub base_ledger_reads: u32,
    /// Base number of ledger writes per execution
    pub base_ledger_writes: u32,
    /// Cost in stroops per 10 000 compute units
    pub stroops_per_10k_compute_units: i128,
}

impl Default for CostModel {
    fn default() -> Self {
        CostModel {
            base_compute_units: 500_000,
            per_condition_compute_units: 50_000,
            per_attachment_compute_units: 10_000,
            per_phase_compute_units: 100_000,
            base_ledger_reads: 5,
            base_ledger_writes: 3,
            stroops_per_10k_compute_units: 100,
        }
    }
}

// ============================================================================
// Issue #1083: Proposal Template System with Variable Substitution
// ============================================================================

/// A variable-substitution proposal template.
///
/// Stores the description as raw bytes with `{{variable_name}}` placeholders.
/// Actual substitution is performed off-chain; the on-chain record stores
/// the template reference and the provided variable map.
#[contracttype]
#[derive(Clone, Debug)]
pub struct VarTemplate {
    /// Unique template ID
    pub id: u64,
    /// Human-readable template name (unique per vault)
    pub name: Symbol,
    /// Description bytes containing `{{variable_name}}` placeholders
    pub description_template: soroban_sdk::Bytes,
    /// Ordered list of variable names recognised in the template (max 10)
    pub variables: Vec<Symbol>,
    /// Subset of `variables` that must be supplied by the caller
    pub required_fields: Vec<Symbol>,
    /// Address that created the template
    pub creator: soroban_sdk::Address,
    /// Monotonically increasing version counter (starts at 1)
    pub version: u32,
    /// Whether the template is active and may be used for new proposals
    pub is_active: bool,
    /// Ledger when the template was created
    pub created_at: u64,
    /// Ledger when the template was last updated
    pub updated_at: u64,
}

/// Linkage stored with a proposal created from a VarTemplate.
/// The caller supplies the resolved variable values; the on-chain record
/// preserves the template ID, version, and the raw value map.
#[contracttype]
#[derive(Clone, Debug)]
pub struct TemplateVarRef {
    /// ID of the VarTemplate used
    pub template_id: u64,
    /// Version of the template at the time the proposal was created
    pub template_version: u32,
    /// Variable map supplied by the caller (variable_name -> value bytes)
    pub values: soroban_sdk::Map<Symbol, soroban_sdk::Bytes>,
}

// ============================================================================
// Issue #1086: Threshold Signature Scheme for Cold Storage
// ============================================================================

/// A single cold-storage Ed25519 signature over a proposal hash.
#[contracttype]
#[derive(Clone, Debug)]
pub struct ColdSignatureRecord {
    /// Proposal this signature covers
    pub proposal_id: u64,
    /// On-chain address of the cold signer (for bookkeeping / quorum checks)
    pub signer: soroban_sdk::Address,
    /// Raw Ed25519 signature bytes (64 bytes)
    pub signature: BytesN<64>,
    /// Ledger sequence at which the signature was submitted
    pub signed_at_ledger: u32,
}

/// Admin-configurable cold-signer policy stored separately from Config.
#[contracttype]
#[derive(Clone, Debug)]
pub struct ColdSignerConfig {
    /// Registered cold signer public keys (Ed25519, 32 bytes each; max 5)
    pub cold_signers: Vec<BytesN<32>>,
    /// Corresponding on-chain addresses for each cold signer (same order)
    pub cold_signer_addresses: Vec<soroban_sdk::Address>,
    /// Number of cold signatures required to count toward quorum
    pub cold_sig_threshold: u32,
    /// Ledgers after submission before a cold signature expires
    pub cold_sig_expiry: u32,
    /// Maximum age, in ledgers, a cold signature may have when it is
    /// submitted.
    ///
    /// `cold_sig_expiry` only bounds a signature's life *after* submission.
    /// Without this bound a signature produced offline years ago and never
    /// submitted stays valid forever, so a leaked or stale cold-storage
    /// signature could approve a proposal that did not exist when it was
    /// signed. A value of `0` disables the check, preserving the previous
    /// behaviour for vaults that have not opted in.
    pub max_cold_sig_age_ledgers: u64,
    /// Minimum age, in ledgers, a cold signature must have when the proposal
    /// it approves moves an amount at or above
    /// `cold_min_age_amount_threshold` (#2226).
    ///
    /// Large outflows mix hot approvals with cold storage; a too-fresh cold
    /// signature on a large transfer suggests the offline device was used in
    /// the same session the outflow was prepared, which is exactly the
    /// pattern an age window exists to break. `0` disables the minimum-age
    /// gate, preserving the previous behaviour for vaults that have not
    /// opted in.
    pub min_cold_sig_age_ledgers: u64,
    /// Amount (in the proposal's token, smallest unit) at or above which the
    /// minimum cold-signature age gate applies. `0` disables the gate.
    pub cold_min_age_amount_threshold: i128,
}

impl ColdSignerConfig {
    pub fn default(env: &soroban_sdk::Env) -> Self {
        ColdSignerConfig {
            cold_signers: Vec::new(env),
            cold_signer_addresses: Vec::new(env),
            cold_sig_threshold: 0,
            cold_sig_expiry: 17280,            // ~1 day at 5 s/ledger
            max_cold_sig_age_ledgers: 120_960, // ~7 days at 5 s/ledger
            // Opt-in: below-threshold (default) vaults keep the exact
            // previous approval path until an admin configures the gate.
            min_cold_sig_age_ledgers: 0,
            cold_min_age_amount_threshold: 0,
        }
    }
}

// ============================================================================
// Issue #1064: Streaming Rate Limiter
// ============================================================================

/// Rolling-window tracker for cumulative stream outflow.
#[contracttype]
#[derive(Clone, Debug)]
pub struct StreamRateWindow {
    pub total_streamed_in_window: i128,
    pub window_start_ledger: u32,
}

// ============================================================================
// Issue #1075: Insurance Pool Governance — Claim Voting
// ============================================================================

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum InsuranceClaimStatus {
    Pending = 0,
    Approved = 1,
    Rejected = 2,
    Expired = 3,
    /// Approved payout reversed by multisig during the clawback window (Issue #2054)
    ClawedBack = 4,
}

/// How a claim's quorum is sized (Issue #2054).
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum ClaimQuorumMode {
    /// Eligible voters frozen at submission (legacy behaviour, #1355/#1983)
    Snapshot = 0,
    /// Eligible voters are the signers at vote close (claimant excluded);
    /// only votes from voters still eligible at close are counted
    Live = 1,
}

/// Vault-wide insurance claim pipeline policy (Issue #2054).
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct InsuranceClaimPolicy {
    /// Quorum mode applied to claims submitted under this policy
    pub quorum_mode: ClaimQuorumMode,
    /// Optional oracle consulted before any payout. Must expose
    /// `attest_claim(claim_id: u64, claimant: Address, token: Address, amount: i128, evidence_hash: BytesN<32>) -> ClaimAttestation`.
    pub oracle: Option<Address>,
    /// Maximum attestation age in ledgers (0 = no age limit)
    pub oracle_max_age_ledgers: u64,
    /// Ledgers an approved payout is held (and clawback-able) before release.
    /// 0 pays out immediately on approval.
    pub clawback_window_ledgers: u64,
}

impl Default for InsuranceClaimPolicy {
    fn default() -> Self {
        Self {
            quorum_mode: ClaimQuorumMode::Snapshot,
            oracle: None,
            oracle_max_age_ledgers: 0,
            clawback_window_ledgers: 0,
        }
    }
}

/// Oracle verdict on an insurance claim (Issue #2054).
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ClaimAttestation {
    /// Whether the oracle's evidence supports the claim
    pub valid: bool,
    /// Upper bound on the payout (0 = no extra cap)
    pub max_payout: i128,
    /// Ledger the attestation was produced at
    pub attested_at: u64,
}

/// Lifecycle of an approved claim's payout (Issue #2054).
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum ClaimPayoutState {
    /// No payout (not approved yet, rejected, or zero payout)
    None = 0,
    /// Payout moved out of the pool into the claim payout reserve
    Held = 1,
    /// Payout transferred to the claimant
    Released = 2,
    /// Payout returned to the insurance pool by multisig clawback
    ClawedBack = 3,
}

/// Per-claim pipeline state, stored beside `InsuranceClaim` (Issue #2054).
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ClaimSettlement {
    /// Quorum mode snapshotted from the policy at submission
    pub quorum_mode: ClaimQuorumMode,
    /// Clawback window snapshotted from the policy at submission
    pub clawback_window_ledgers: u64,
    /// Amount debited from the insurance pool for this claim
    pub payout: i128,
    /// Ledger after which a held payout may be released
    pub release_after: u64,
    pub state: ClaimPayoutState,
    /// Signers that approved clawing back the held payout
    pub clawback_approvals: Vec<Address>,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct InsuranceClaim {
    pub id: u64,
    pub claimant: soroban_sdk::Address,
    pub amount: i128,
    pub evidence_hash: soroban_sdk::BytesN<32>,
    pub vote_deadline: u64,
    pub approve_weight: i128,
    pub reject_weight: i128,
    pub token: soroban_sdk::Address,
    pub bond_amount: i128,
    pub bond_settled: bool,
    pub status: InsuranceClaimStatus,
    pub created_at: u64,
    /// Issue #1355: per-claim voting rules, snapshotted at submission so a later
    /// config change cannot move the goalposts on an in-flight claim.
    /// Share of *cast* weight that must approve, in basis points (5000 = >50%).
    pub approval_threshold_bps: u32,
    /// Share of eligible voters that must participate, in basis points.
    pub quorum_bps: u32,
    /// Minimum length of the voting window in ledgers.
    pub voting_window: u64,
    /// Number of signers eligible to vote, snapshotted at submission.
    pub eligible_voters: u32,
    /// Signer list snapshotted at submission (claimant excluded). Voters are
    /// validated against this snapshot so later membership changes cannot
    /// move the goalposts on an in-flight claim.
    pub eligible_signers: soroban_sdk::Vec<soroban_sdk::Address>,
    /// Number of distinct voters that have cast a vote so far.
    pub voter_count: u32,
    /// Set once the voting period has been explicitly closed and tallied.
    pub voting_closed: bool,
}

/// Issue #1355: governance parameters applied to insurance claim voting.
///
/// Claims at or above `large_claim_threshold` are escalated to the `large_claim_*`
/// parameters: a higher approval threshold, a higher participation quorum, and a
/// longer minimum voting window, so a small colluding subset cannot drain the pool.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct InsuranceVotingConfig {
    pub approval_threshold_bps: u32,
    pub quorum_bps: u32,
    pub voting_window: u64,
    /// Claim amount at or above which the escalated parameters apply. 0 disables escalation.
    pub large_claim_threshold: i128,
    pub large_approval_threshold_bps: u32,
    pub large_claim_quorum_bps: u32,
    pub large_claim_voting_window: u64,
}

impl Default for InsuranceVotingConfig {
    fn default() -> Self {
        Self {
            // Simple majority of cast weight, half of the signers must show up.
            approval_threshold_bps: 5_000,
            quorum_bps: 5_000,
            voting_window: 720, // ~1 hour at 5s/ledger
            large_claim_threshold: 0,
            large_approval_threshold_bps: 6_667, // ~2/3
            large_claim_quorum_bps: 7_500,       // 75% of signers
            large_claim_voting_window: 17_280,   // ~1 day at 5s/ledger
        }
    }
}

// ============================================================================
// Issue #1081: Multi-Token Vault Support
// ============================================================================

#[contracttype]
#[derive(Clone, Debug)]
pub struct TokenSpendingConfig {
    pub token: soroban_sdk::Address,
    pub daily_limit: i128,
    pub weekly_limit: i128,
    pub is_default: bool,
}

// ============================================================================
// Emergency Pause / Circuit Breaker (#1084)
// ============================================================================

/// Pause state for the vault
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PauseState {
    pub is_paused: bool,
    pub paused_by: Option<soroban_sdk::Address>,
    pub paused_at_ledger: u32,
    pub cause: soroban_sdk::Symbol,
}

// ============================================================================
// Issue #1350: Pause Circuit Breaker Cooldown
// ============================================================================

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PauseCooldownConfig {
    /// Cooldown period in ledgers (minimum 1 day = 17,280 ledgers at 5s/ledger)
    pub cooldown_ledgers: u64,
    /// Ledger when the last pause/unpause action occurred
    pub last_action_ledger: u64,
}

// ============================================================================
// Compliance Scoring (#1103)
// ============================================================================

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum RuleEvaluator {
    TimelockAdherence,
    SpendingLimitCompliance,
    VotingParticipation,
    AuditTrailCompleteness,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct ComplianceRule {
    pub rule_id: u32,
    pub description: soroban_sdk::Symbol,
    pub weight: u32,
    pub evaluator: RuleEvaluator,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct ComplianceReport {
    pub score: u32,
    pub failed_rules: soroban_sdk::Vec<u32>,
    pub generated_at: u32,
}

// ============================================================================
// Scoped Delegation (#1082)
// ============================================================================

#[contracttype]
#[derive(Clone, Debug)]
pub struct ScopedDelegation {
    pub id: u64,
    pub delegator: soroban_sdk::Address,
    pub delegate: soroban_sdk::Address,
    pub max_amount: i128,
    pub expires_at_ledger: u32,
    pub proposal_ids: soroban_sdk::Vec<u64>,
    pub is_active: bool,
    pub created_at: u64,
}

// ============================================================================
// Governance Parameter Change (#1068)
// ============================================================================

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum ConfigParam {
    Threshold = 0,
    SpendingLimit = 1,
    DailyLimit = 2,
    WeeklyLimit = 3,
    TimelockDelay = 4,
    Quorum = 5,
    /// Full-quorum threshold — amounts at or above this value require every
    /// signer to approve. Must be routed through the governance proposal
    /// workflow; direct admin updates via `set_full_quorum_threshold` are
    /// rejected (issue #1634).
    FullQuorumThreshold = 6,
    /// Reputation decay half-life in ledgers (Issue #2145). 0 disables decay.
    /// Changes must go through governance; `set_reputation_config` is rejected.
    ReputationHalfLife = 7,
    /// Reputation decay floor score, 0..=1000 (Issue #2145).
    /// Changes must go through governance; `set_reputation_config` is rejected.
    ReputationDecayFloor = 8,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct GovernanceProposal {
    pub id: u64,
    pub proposer: soroban_sdk::Address,
    pub param: ConfigParam,
    pub new_value: i128,
    pub approvals: soroban_sdk::Vec<soroban_sdk::Address>,
    pub status: ProposalStatus,
    pub created_at: u64,
    pub expires_at: u64,
}

// ============================================================================
// Issue #1091: Proposal Lifecycle Hooks for Keeper Network Integration
// ============================================================================

/// Events that keeper contracts can subscribe to via hook registration.
///
/// Each variant corresponds to a distinct lifecycle moment when a keeper bot
/// should take action (e.g., execute a ready proposal, trigger a payment).
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum HookEventType {
    /// A proposal has gathered enough approvals and is ready to be executed.
    ProposalReadyToExecute = 0,
    /// A streaming payment window is due for the next withdrawal.
    StreamDue = 1,
    /// A recurring/scheduled payment interval has elapsed.
    RecurringDue = 2,
    /// An escrow agreement has reached its release condition.
    EscrowReady = 3,
}

/// Registration record for a keeper-network callback hook.
///
/// Stored per-event-type. On the corresponding lifecycle event the vault will
/// invoke `keeper_callback(payload: u64)` on `callback_contract` and, on
/// success, transfer `max_fee` stroops to `keeper` from vault funds.
#[contracttype]
#[derive(Clone, Debug)]
pub struct HookRegistration {
    /// Address that receives the fee payment when the callback succeeds.
    pub keeper: Address,
    /// The lifecycle event this hook subscribes to.
    pub event_type: HookEventType,
    /// Contract to invoke when the event fires.
    /// Must expose `fn keeper_callback(payload: u64)`.
    pub callback_contract: Address,
    /// Maximum fee in stroops the vault will pay the keeper per successful call.
    /// Set to 0 to disable fee payment.
    pub max_fee: i128,
}

// ============================================================================
// Pagination
// ============================================================================

/// Maximum number of items returned by a single paginated query.
pub const MAX_PAGE_LIMIT: u32 = 50;

/// Cursor-based pagination parameters for list queries.
///
/// `start_after_id` is exclusive: results begin at the first item whose ID is
/// strictly greater than this value. Use `0` to start from the beginning.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PaginationCursor {
    /// Return items with an ID strictly greater than this value (0 = from start).
    pub start_after_id: u64,
    /// Maximum number of items to return (capped at `MAX_PAGE_LIMIT`).
    pub limit: u32,
}

// ============================================================================
// Pending Reservation Exposure
// ============================================================================

/// Snapshot of spending that has been reserved by pending proposals but not
/// yet executed, broken down by time bucket and token.
///
/// Reservations are recorded when a proposal is created (see `spend_day` /
/// `spend_week` on [`Proposal`]) so that the daily/weekly limits account for
/// in-flight proposals. This struct exposes those reservations so callers can
/// see how much of each limit is already committed.
#[contracttype]
#[derive(Clone, Debug)]
pub struct PendingReserved {
    /// Total amount reserved against the daily limit across all tokens.
    pub daily: i128,
    /// Total amount reserved against the weekly limit across all tokens.
    pub weekly: i128,
    /// Per-token reserved amounts, keyed by token address.
    pub per_token: Map<Address, i128>,
    /// Per-proposer reserved amounts, keyed by proposer address.
    pub per_proposer: Map<Address, i128>,
}

/// A post- or pre-execution hook call that failed for a proposal (#1892).
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct HookFailure {
    /// Proposal whose execution invoked the hook
    pub proposal_id: u64,
    /// Hook contract that failed
    pub hook: Address,
    /// True for a pre-execution hook, false for a post-execution hook
    pub is_pre: bool,
}

// ============================================================================
// Issue #1724: Stream Clawback
// ============================================================================

#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum ClawbackStatus {
    Pending = 0,
    Approved = 1,
    Rejected = 2,
    Executed = 3,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ClawbackRequest {
    pub id: u64,
    pub stream_id: u64,
    pub requester: Address,
    pub amount: i128,
    pub reason: Symbol,
    pub status: ClawbackStatus,
    /// Number of approve votes cast so far (Issue #1911)
    pub approvals: u32,
    /// Number of votes (approve or reject) cast so far (Issue #1911)
    pub votes: u32,
}

// ============================================================================
// Issue #2055: Streaming pause TTL policy
// ============================================================================

/// What happens to a stream that stays paused longer than
/// `StreamPausePolicy::max_pause_secs`.
#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum PauseExpiryAction {
    /// The stream is cancelled: accrued tokens go to the recipient and the
    /// unearned remainder is refunded to the sender.
    AutoCancel = 0,
    /// The stream is treated as resumed at `pause_start + max_pause_secs`.
    /// The schedule is extended by at most `max_pause_secs`.
    AutoResume = 1,
}

/// Vault-wide bound on how long a stream may stay paused.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct StreamPausePolicy {
    /// Maximum pause length in seconds. `0` disables the policy.
    pub max_pause_secs: u64,
    /// Action applied once a pause outlives `max_pause_secs`.
    pub action: PauseExpiryAction,
}

// ============================================================================
// Issue #2057: TWAP-guarded multi-hop swaps
// ============================================================================

/// Time-weighted average price guard applied to swap execution.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TwapGuardConfig {
    /// Look-back window in seconds over which the TWAP is computed. Must be > 0.
    pub window_secs: u64,
    /// Maximum allowed deviation of the spot price from the TWAP, in basis points.
    pub max_deviation_bps: u32,
    /// Minimum number of observations inside the window. Fewer fails closed.
    pub min_observations: u32,
}

/// A recorded oracle price sample used to build the TWAP.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PriceObservation {
    pub price: i128,
    /// Oracle-reported price timestamp (seconds)
    pub timestamp: u64,
}

/// Arguments of a guarded, optionally multi-hop swap.
///
/// `path[0]` is sold and `path[len - 1]` is bought. Every intermediate token
/// must net to zero: whatever a leg produces is consumed in full by the next.
#[contracttype]
#[derive(Clone, Debug)]
pub struct RoutedSwapArgs {
    pub dex: Address,
    /// Token route, 2..=4 entries, no repeats
    pub path: Vec<Address>,
    pub amount_in: i128,
    /// Minimum amount of the final token. Must be > 0.
    pub min_amount_out: i128,
    /// Maximum slippage of the final output against the oracle-implied output,
    /// in basis points. Capped by `DexConfig::max_slippage_bps`.
    pub max_slippage_bps: u32,
}

/// One settled leg of a routed swap.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SwapLeg {
    pub token_in: Address,
    pub token_out: Address,
    pub amount_in: i128,
    pub amount_out: i128,
}

// ============================================================================
// Issue #2059: Recovery ceremony policy
// ============================================================================

/// How `initiate_recovery` treats an already-open recovery.
#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum RecoveryCompetitionPolicy {
    /// A second recovery is refused while one is open (default).
    Reject = 0,
    /// A new recovery cancels an open `Pending` one. An `Approved` recovery
    /// is never superseded: it can only be cancelled by a guardian quorum.
    Supersede = 1,
}

// ============================================================================
// Issue #2062: Audit log compaction
// ============================================================================

/// Retention policy for hot (individually stored) audit entries.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AuditRetentionPolicy {
    /// Number of most recent entries that are never compacted.
    pub hot_window_entries: u64,
    /// Number of entries folded into one compaction epoch (1..=200).
    pub batch_size: u32,
}

// ============================================================================
// Issue #2056: Escrow multisig arbitration
// ============================================================================

/// M-of-N arbitration panel for one escrow.
///
/// Both the funder and the recipient must agree to the panel. Once configured,
/// a dispute is resolved when `threshold` panelists vote for the same outcome.
/// If the panel does not reach a decision within the vault's
/// `arbitration_timeout_ledgers`, the timeout fallback in `auto_resolve_escrow`
/// settles the escrow instead.
#[contracttype]
#[derive(Clone, Debug)]
pub struct EscrowArbitrationPanel {
    pub arbitrators: Vec<Address>,
    pub threshold: u32,
    /// Panelists that voted to release the remaining funds to the recipient
    pub release_votes: Vec<Address>,
    /// Panelists that voted to refund the remaining funds to the funder
    pub refund_votes: Vec<Address>,
}

/// Breakdown of where an escrow's funds stand (Issue #2056).
///
/// Invariant: `paid_to_recipient + refunded_to_funder + locked == total_amount`.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct EscrowAccounting {
    pub total_amount: i128,
    /// Amount owed to the recipient for completed milestones (paid or not)
    pub earned_by_recipient: i128,
    pub paid_to_recipient: i128,
    pub refunded_to_funder: i128,
    /// Amount still held by the vault for this escrow
    pub locked: i128,
    /// Earned but not yet paid; what `release_escrow_milestones` would pay now
    pub releasable_now: i128,
}

// ============================================================================
// Issue #2058: Supersession vote migration
// ============================================================================

/// What happens to the votes of a proposal when it is superseded.
#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum VoteMigrationPolicy {
    /// The superseding proposal starts with no votes (default).
    Reset = 0,
    /// Every eligible approval and abstention is carried over, but only when
    /// recipient and token are unchanged and the amount does not increase.
    /// Any other change falls back to `Reset`.
    Carry = 1,
    /// Like `Carry`, but an amount increase keeps a share of the approvals
    /// proportional to `old_amount / new_amount` (rounded down, earliest
    /// approvals first). Recipient or token changes fall back to `Reset`.
    Weighted = 2,
}

// ============================================================================
// Issue #2060: Governance config change preview and dual control
// ============================================================================

/// Result of `simulate_config_change`: the configuration that executing the
/// change would produce, and the controls that apply to it.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ConfigChangePreview {
    pub param: ConfigParam,
    pub old_value: i128,
    pub new_value: i128,
    /// True when the change loosens a control (lower threshold or quorum,
    /// higher limits, shorter timelock, weaker full-quorum rule)
    pub risk_increasing: bool,
    /// Ledgers between approval and the earliest possible execution
    pub timelock_ledgers: u64,
    /// Whether a second acknowledgment is required before execution
    pub requires_ack: bool,
    pub threshold: u32,
    pub quorum: u32,
    pub spending_limit: i128,
    pub daily_limit: i128,
    pub weekly_limit: i128,
    pub timelock_delay: u64,
    pub full_quorum_threshold: i128,
    pub reputation_half_life: u64,
    pub reputation_decay_floor: u32,
}

/// Execution gate recorded when a governance config change is approved.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ConfigChangeGate {
    pub approved_at: u64,
    /// Earliest ledger at which `execute_config_change` may apply the change
    pub unlock_ledger: u64,
    pub risk_increasing: bool,
    pub requires_ack: bool,
    pub acknowledged_by: Option<Address>,
}

/// Dual-control policy for risk-increasing governance config changes.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ConfigDualControl {
    pub enabled: bool,
    /// Role whose holder must acknowledge a risk-increasing change
    pub ack_role: Role,
}

// ============================================================================
// Issue #2061: Treasury risk engine
// ============================================================================

/// Persistent state of one token's outflow circuit breaker.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TokenBreakerState {
    pub tripped: bool,
    pub tripped_at: u64,
    /// Outflow recorded in the window that tripped the breaker
    pub outflow_at_trip: i128,
    /// Amount of the outflow that was refused
    pub refused_amount: i128,
}

/// Per-token treasury breakdown (Issue #2061).
///
/// Invariant: `spendable = max(0, balance - earmarked - pending - locked)`.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TreasuryRiskSnapshot {
    pub token: Address,
    pub balance: i128,
    /// Escrows, streams, vesting, subscriptions, funding rounds and pools
    pub earmarked: i128,
    /// Reservations held by approved but unexecuted proposals
    pub pending: i128,
    /// Tokens held in time-weighted voting locks
    pub locked: i128,
    pub spendable: i128,
    pub breaker_tripped: bool,
}

// ============================================================================
// Issue #2230: Vault factory + template registry provenance
// ============================================================================

/// On-chain provenance recorded on a vault deployed via `VaultFactory`.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FactoryProvenance {
    /// Address of the factory contract that deployed this vault
    pub factory: Address,
    /// Registered template identifier (e.g. "treasury-standard")
    pub template_id: String,
    /// Pinned template version number
    pub template_version: u32,
    /// WASM hash of the deployed vault template
    pub wasm_hash: BytesN<32>,
    /// License URI recorded in the template registry
    pub license_uri: String,
    /// SHA-256 hash of the canonical license text
    pub license_hash: BytesN<32>,
    /// Whether the template carried a valid maintainer attestation at deploy time
    pub attested: bool,
    /// Ledger sequence when the vault was initialized via the factory
    pub deployed_at_ledger: u64,
}
