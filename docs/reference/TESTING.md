# Testing Guide

VaultDAO is tested across three layers: a Soroban smart contract (Rust), a React frontend (Vitest), and a Node.js backend (native `node:test`). This guide covers all three, what to mock, what kind of test to reach for, and how it all runs in CI.

As of this writing the project has **749 contract tests** (across 39 `test_*.rs` files), **571 frontend tests** (across 47 files), and **464 backend tests** (across 60 files). That's a real, substantial suite — the goal of this guide is to help you write tests that fit the existing patterns, not invent new ones.

---

## Table of Contents

1. [Philosophy & Testing Pyramid](#1-philosophy--testing-pyramid)
2. [Smart Contract Testing (Rust)](#2-smart-contract-testing-rust)
3. [Frontend Testing (Vitest)](#3-frontend-testing-vitest)
4. [Backend Testing (Node.js)](#4-backend-testing-nodejs)
5. [CI Pipeline](#5-ci-pipeline)
6. [Best Practices](#6-best-practices)
7. [Troubleshooting](#7-troubleshooting)
8. [Property-Based Invariant Tests (Proptest)](#8-property-based-invariant-tests-proptest)

---

## 1. Philosophy & Testing Pyramid

- **Test behavior, not implementation.** Assert on what a function returns or what a user sees, not on internal call order.
- **Every PR keeps tests green.** CI blocks merges on any failure (see [§5](#5-ci-pipeline)).
- **Test happy paths and failure cases.** This matters most for the contract — once deployed, on-chain logic can't be silently patched.

### Recommended split

VaultDAO has a small Playwright end-to-end suite in `frontend/e2e/` (run with `npm run test:e2e`; it is excluded from Vitest). The realistic, evidence-based pyramid for this project is:

| Layer | Style | Approximate share | Why |
|---|---|---|---|
| Contract unit tests | Unit | ~55% of all tests | Cheapest to run (no network), and the place where bugs are most expensive (can't patch on-chain logic post-deploy) |
| Frontend component/hook tests | Unit + light integration | ~30% of all tests | `@testing-library/react` tests render real components with mocked wallet/SDK boundaries — closer to integration than pure unit, but still fast and isolated |
| Backend unit + property tests | Unit + property-based | ~10% of all tests | Pure functions (normalizers, calculators) are perfect property-test candidates |
| Backend integration tests (`supertest`) | Integration | ~5% of all tests | Spin up an in-memory Express app per test — no real server, no real network |
| End-to-end (Playwright, `frontend/e2e/`) | E2E | smallest slice | Keep it the smallest slice; e2e is the slowest and flakiest layer by nature |

This roughly mirrors the actual test counts in the repo today (749 contract / 571 frontend / 464 backend). If you're adding a new feature, default to a contract or backend **unit** test first; reach for an integration-style test only when you need to verify how multiple pieces interact (an HTTP route end-to-end, a component plus real DOM events).

---

## 2. Smart Contract Testing (Rust)

Tests live in `contracts/vault/src/test.rs` plus 38 feature-specific files (`test_attachments.rs`, `test_disputes.rs`, `test_staking.rs`, etc.) — split out so each file stays focused on one feature area.

### 2.1 Running Tests

```bash
cd contracts/vault

# Run everything
cargo test

# Run one test by name
cargo test test_multisig_approval

# Show println! output (useful for debugging)
cargo test -- --nocapture

# Run only one file's tests
cargo test --test test_disputes
```

### 2.2 Test File Structure

```rust
use super::*;
use crate::{InitConfig, VaultDAO, VaultDAOClient};
use soroban_sdk::{testutils::Address as _, Address, Env, Symbol, Vec};
```

`#[cfg(test)]` on the containing module keeps test code out of the compiled WASM binary.

### 2.3 The Test Environment

```rust
let env = Env::default();
env.mock_all_auths(); // skip cryptographic signature checks in unit tests
```

Each test gets a fresh, isolated `Env` — there's no shared state between tests, even within the same file.

### 2.4 Mocking Addresses

```rust
let admin    = Address::generate(&env);
let signer   = Address::generate(&env);
let token    = Address::generate(&env); // stand-in for a token contract address
```

### 2.5 Setup Helper — Building a Valid `InitConfig`

`InitConfig` (in `contracts/vault/src/types.rs`) has grown to 24 fields as the contract has added features (quorum, velocity limits, retry config, staking, etc.). Most test files define their own local `setup()` helper. Here's a minimal, current, compiling one:

```rust
use crate::types::{
    InitConfig, RecoveryConfig, RetryConfig, StakingConfig, ThresholdStrategy, VelocityConfig,
};

fn setup(env: &Env) -> (VaultDAOClient<'_>, Address, Address) {
    let admin  = Address::generate(env);
    let signer = Address::generate(env);

    let contract_id = env.register(VaultDAO, ());
    let client = VaultDAOClient::new(env, &contract_id);

    let mut signers = Vec::new(env);
    signers.push_back(admin.clone());
    signers.push_back(signer.clone());

    let config = InitConfig {
        signers,
        threshold: 1,
        quorum: 0,
        quorum_percentage: 0,
        spending_limit: 1_000_000,
        daily_limit: 5_000_000,
        weekly_limit: 10_000_000,
        timelock_threshold: 999_999,
        timelock_delay: 0,
        velocity_limit: VelocityConfig { limit: 100, window: 3600, per_token_limit: 0 },
        threshold_strategy: ThresholdStrategy::Fixed,
        default_voting_deadline: 0,
        veto_addresses: Vec::new(env),
        veto_window_ledgers: 0,
        retry_config: RetryConfig { enabled: false, max_retries: 0, initial_backoff_ledgers: 0 },
        recovery_config: RecoveryConfig::default(env),
        staking_config: StakingConfig::default(),
        pre_execution_hooks: Vec::new(env),
        post_execution_hooks: Vec::new(env),
        proposal_id_prefix: 0,
        whitelist_mode: false,
        grace_period_ledgers: 100,
        vote_weight: crate::types::VoteWeight::Flat,
        high_impact_threshold: 80,
    };
    client.initialize(&admin, &config);

    (client, admin, signer)
}
```

> **Note on `propose_transfer`'s signature:** it currently takes 9 arguments (`proposer, recipient, token_addr, amount, memo, priority, conditions, condition_logic, insurance_amount`) plus `env`. If you're writing a new test and your call doesn't compile, check the current signature in `lib.rs` rather than copying an older example — this function has changed shape several times as features were added.

### 2.6 Testing Multi-Sig Approval

```rust
#[test]
fn test_multisig_approval() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, signer) = setup(&env);
    let token = Address::generate(&env);

    let proposal_id = client.propose_transfer(
        &admin,
        &signer,
        &token,
        &100i128,
        &Symbol::new(&env, "pay"),
        &Priority::Normal,
        &Vec::new(&env),
        &ConditionLogic::And,
        &0i128,
    );

    client.approve_proposal(&admin, &proposal_id);
    let proposal = client.get_proposal(&proposal_id);
    assert_eq!(proposal.status, ProposalStatus::Approved); // threshold is 1, so one approval is enough here
}
```

### 2.7 Testing RBAC and Error Cases

Use the `try_*` variant of any contract method to capture a `Result` instead of panicking:

```rust
#[test]
fn test_unauthorized_role_change() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _admin, _signer) = setup(&env);

    let stranger = Address::generate(&env);
    let target   = Address::generate(&env);

    let result = client.try_set_role(&stranger, &target, &Role::Treasurer);
    assert_eq!(result, Err(Ok(VaultError::InsufficientRole)));
}
```

### 2.8 Testing Storage Patterns

Contract state lives behind the `storage` module (see `contracts/vault/src/storage.rs`), not as raw `env.storage()` calls scattered through `lib.rs`. When you write a test that should change persisted state, assert on the **getter**, not on internal storage keys:

```rust
#[test]
fn test_role_assignment_persists() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, signer) = setup(&env);

    client.set_role(&admin, &signer, &Role::Treasurer);

    // Re-fetch through the public getter — this is what storage.rs wraps
    assert_eq!(client.get_role(&signer), Role::Treasurer);
}
```

### 2.9 Testing Events

Soroban's test `Env` records every event a contract emits. Use `env.events().all()` to assert on them:

```rust
#[test]
fn test_role_change_emits_event() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, signer) = setup(&env);

    client.set_role(&admin, &signer, &Role::Treasurer);

    let events = env.events().all();
    assert!(!events.is_empty(), "expected at least one event to be emitted");
    // events.last() gives you (contract_id, topics, data) — inspect topics/data
    // for the specific event shape your function emits (see events.rs for emit_* helpers)
}
```

For finer-grained assertions, match on the specific topic `Symbol` your function emits — check the relevant `emit_*` function in `contracts/vault/src/events.rs` for the exact topic name and data shape before asserting on it, since these are easy to get subtly wrong from memory.

### 2.10 Budget Assertions

Soroban tracks CPU instructions and memory as a "budget" per invocation — this matters because contracts that exceed network limits fail at runtime even if the logic is correct. **This pattern isn't used anywhere in VaultDAO's test suite yet** (the only existing budget-related call is `env.budget().reset_unlimited()` in `test_balance_snapshot.rs`, which *disables* the limit for a stress test rather than asserting on it) — but it's worth adopting for functions that loop over unbounded collections (attachments, approvals, signer lists):

```rust
#[test]
fn test_propose_transfer_stays_within_budget() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, signer) = setup(&env);
    let token = Address::generate(&env);

    env.budget().reset_default(); // start measuring from a clean slate

    client.propose_transfer(
        &admin, &signer, &token, &100i128, &Symbol::new(&env, "pay"),
        &Priority::Normal, &Vec::new(&env), &ConditionLogic::And, &0i128,
    );

    // Print actual CPU instruction / memory usage to stdout (run with --nocapture to see it)
    env.budget().print();

    // Or assert a hard ceiling so a future change can't silently regress performance:
    assert!(
        env.budget().cpu_instruction_cost() < 10_000_000,
        "propose_transfer exceeded expected CPU budget"
    );
}
```

This codebase's only existing budget-related call, `env.budget().reset_unlimited()` in `test_balance_snapshot.rs`, uses the *opposite* of this pattern — it lifts the limit entirely so a stress test with many iterations doesn't fail on resource exhaustion. Use `reset_unlimited()` when you're deliberately testing a large loop and don't care about cost; use `reset_default()` + an assertion when you want to guard against a future regression.

If you add this pattern to a new test file, mention it in your PR description — it's new to the project, so reviewers should know to expect it.

### 2.11 Test Suite Status and Quarantine

The contract test suite did not compile for a long time, so many modules were commented out of `lib.rs` or never declared at all, and their coverage was silently lost. The suite now compiles and `cargo test` is green; what could not be repaired yet is tracked here so it cannot rot unnoticed again.

Rules:

- Every `src/test*.rs` file must be declared in `lib.rs` under `#[cfg(test)]`. CI runs `scripts/check_test_modules.sh`, which fails on undeclared files.
- A module that no longer compiles against the current API is moved to `src/quarantine/` (not compiled) and listed below. Move it back and declare it once fixed.
- A test that compiles but fails is marked `#[ignore = "quarantined: <reason> (docs/reference/TESTING.md)"]`. Run them with `cargo test -- --ignored`.
- Tests for features that are no longer in the contract are deleted, not kept around.

#### Declaring modules in `lib.rs`

The long block of `// mod test_*;` lines that used to sit near the top of `lib.rs` has been removed. It had drifted badly: several modules were commented out there *and* declared further down, and the conflicting comments made it impossible to tell which modules were actually disabled.

The convention now is:

- A module that is compiled is declared exactly once, under `#[cfg(test)]`, in the `#[cfg(test)] mod ...` block of `lib.rs`. No commented-out duplicate.
- A module that is genuinely disabled (quarantined or awaiting repair) gets **one** comment line in that block pointing here, e.g. `// mod test_foo; // disabled — see docs/reference/TESTING.md`. Do not leave a second, contradictory comment elsewhere in the file.
- `scripts/check_test_modules.sh` enforces that every `src/test*.rs` file is either declared or quarantined, and that every `mod test*;` declaration is guarded by a `cfg` attribute that includes `test`.

#### Orphaned test files (audit)

Files that existed under `src/` without a `mod` declaration, and what happened to each:

| File | Status |
| --- | --- |
| `test_cleanup_expired_capabilities.rs` | Re-enabled, all tests pass |
| `test_cold_signature_replay.rs` | Re-enabled; 9 test(s) ignored |
| `test_comment_threading.rs` | Re-enabled; 1 test(s) ignored |
| `test_commit_reveal.rs` | Deleted (obsolete, see below) |
| `test_compliance.rs` | Deleted (obsolete, see below) |
| `test_delegation_depth.rs` | Re-enabled, all tests pass |
| `test_escrow_expiration.rs` | Fixed on main, re-enabled; all tests pass |
| `test_escrow_milestone_partial_release.rs` | Fixed on main, re-enabled; all tests pass |
| `test_escrow_multisig.rs` | Deleted (obsolete, see below) |
| `test_escrow_multisig_arbitration.rs` | Fixed on main, re-enabled; all tests pass |
| `test_escrow_oracle.rs` | Deleted (obsolete, see below) |
| `test_escrow_timeout.rs` | Fixed on main, re-enabled; all tests pass |
| `test_escrow_voting.rs` | Fixed on main, re-enabled; all tests pass |
| `test_escrows_by_recipient.rs` | Fixed on main, re-enabled; all tests pass |
| `test_fan_out_streams.rs` | Fixed on main, re-enabled; all tests pass |
| `test_fee_cache.rs` | Re-enabled, all tests pass |
| `test_fingerprint.rs` | Re-enabled; 5 test(s) ignored |
| `test_gas_price_oracle.rs` | Re-enabled, all tests pass |
| `test_governance_config_e2e.rs` | Re-enabled, all tests pass |
| `test_insurance_governance.rs` | Re-enabled, all tests pass |
| `test_insurance_premium.rs` | Re-enabled, all tests pass |
| `test_insurance_self_claim.rs` | Re-enabled, all tests pass |
| `test_metrics_buckets.rs` | Re-enabled; 4 test(s) ignored |
| `test_multitoken_insurance.rs` | Deleted (obsolete, see below) |
| `test_multitoken_limits.rs` | Deleted (obsolete, see below) |
| `test_multitoken_swap.rs` | Re-enabled, all tests pass |
| `test_overflow_checks.rs` | Re-enabled, all tests pass |
| `test_pause_circuit_breaker.rs` | Re-enabled; 6 test(s) ignored |
| `test_rbac_consistency.rs` | Re-enabled, all tests pass |
| `test_recurring.rs` | Fixed on main, re-enabled; all tests pass |
| `test_recurring_alerts.rs` | Deleted (obsolete, see below) |
| `test_recurring_conditions.rs` | Deleted (obsolete, see below) |
| `test_recurring_dryrun.rs` | Deleted (obsolete, see below) |
| `test_reentrancy.rs` | Re-enabled, all tests pass |
| `test_rejection_slashing.rs` | Re-enabled, all tests pass |
| `test_retry.rs` | Re-enabled, all tests pass |
| `test_staking_lockup.rs` | Deleted (obsolete, see below) |
| `test_staking_rewards.rs` | Deleted (obsolete, see below) |
| `test_staking_slash_appeals_window.rs` | Re-enabled, all tests pass |
| `test_staking_tier_progression.rs` | Deleted (obsolete, see below) |
| `test_stream_autocomplete.rs` | Re-enabled; 4 test(s) ignored |
| `test_stream_burst_config.rs` | Re-enabled, all tests pass |
| `test_stream_clawback.rs` | Fixed on main, re-enabled; all tests pass |
| `test_storage_entry_count.rs` | Re-enabled, all tests pass |
| `test_stream_pause_ttl.rs` | Fixed on main, re-enabled; all tests pass |
| `test_subscription_auto_topup.rs` | Re-enabled, all tests pass |
| `test_subscription_downgrade_grace.rs` | Re-enabled; 1 test(s) ignored |
| `test_subscription_tier_usage.rs` | Deleted (obsolete, see below) |
| `test_token_allowlist.rs` | Deleted (obsolete, see below) |
| `test_token_limits.rs` | Re-enabled, all tests pass |
| `test_treasurer_pause_recurring.rs` | Re-enabled, all tests pass |
| `test_velocity_warning.rs` | Re-enabled; 2 test(s) ignored |
| `test_voting_deadline.rs` | Re-enabled, all tests pass |

#### Quarantined modules (`src/quarantine/`)

Do not compile against the current contract API. Fix, move back to `src/`, declare in `lib.rs`, then tick the box.

- [x] `test_escrow_dispute_filing_deadline.rs`: Re-enabled, all tests pass
- [x] `test_escrow_milestone_verification_event.rs`: Re-enabled, all tests pass
- [x] `test_fee_cache.rs`: Re-enabled, all tests pass
- [x] `test_gas_price_oracle.rs`: ported to the current oracle config API (`set_gas_price_oracle`, `clear_gas_price_oracle`, `get_gas_price_oracle`); covers admin-only setting, rejection of `max_staleness = 0`, clearing, and stale-price fallback
- [x] `test_insurance_governance.rs`: ported to the current insurance API; obsolete cases deleted (see below)
- [x] `test_insurance_premium.rs`: ported to the current `InsuranceConfig` and insurance client methods; obsolete cases deleted (see below)
- [x] `test_insurance_self_claim.rs`: ported to the current `InsuranceClaim` fields and `submit_insurance_claim`; includes a proposer-cannot-claim-own-proposal case; obsolete cases deleted (see below)
- [x] `test_multitoken_swap.rs`: 26 compile errors; propose_token_swap is now propose_swap; swap types changed
- [ ] `test_proposal_expiration.rs`: delimiters repaired (#2270) and boundary-expiry / post-expiry-vote / expired-execute cases added; 17 compile errors remain against the current API (`get_spending_reservation` and `set_proposal_expiry_ledgers` no longer exist, `vote` takes `VoteChoice`, `Events::all`)
- [ ] `test_proposal_amendment.rs`: 10 compile errors; amend_proposal takes an extra argument (5 to 6)
- [x] `test_recovery_security_1702.rs`: 45 compile errors; uses types that are not imported or no longer exist (39 unresolved names)
- [x] `test_staking_slash_appeals_window.rs`: 13 compile errors; staking types changed; helper constructors removed
- [x] `test_token_limits.rs`: 11 compile errors; set_token_limits argument types changed
- [x] `test_treasurer_pause_recurring.rs`: 12 compile errors; RecurringPayment.is_active replaced by status; schedule_payment arity changed (8 to 9)

#### Deleted as obsolete

These tested entry points or fields that do not exist anywhere in the contract (features removed or never merged):

- `test_commit_reveal.rs`
- `test_compliance.rs`
- `test_escrow_counterparty_acknowledgment.rs`
- `test_escrow_multisig.rs`
- `test_escrow_oracle.rs`
- `test_max_concurrent_streams_per_recipient.rs`
- `test_multitoken_insurance.rs`
- `test_multitoken_limits.rs`
- `test_recurring_alerts.rs`
- `test_recurring_conditions.rs`
- `test_recurring_dryrun.rs`
- `test_recurring_payment_max_total_amount.rs`
- `test_staking_lockup.rs`
- `test_staking_rewards.rs`
- `test_staking_tier_progression.rs`
- `test_stream_rate_window_clawback.rs`
- `test_subscription_tier_usage.rs`
- `test_token_allowlist.rs`
- `test_velocity_history_authorization.rs`
- Obsolete insurance cases removed while porting `test_insurance_governance.rs`, `test_insurance_premium.rs` and `test_insurance_self_claim.rs` (they referenced removed insurance entry points/fields)

#### Ignored tests

137 tests compile but fail against the current contract and are `#[ignore]`d. Most are fixtures written before the minimum threshold became 2 (#1523). Fix a module, remove its `#[ignore]` attributes, then tick the box.

- [ ] `test.rs` (12): 8 × assertion does not hold against the current contract; 2 × fails with VaultError::DuplicateProposal against the current contract; 1 × unknown; 1 × flow approves once; needs a second approval now that threshold is at least 2 (ProposalNotApproved)
- [ ] `test_circular_dependency.rs` (9): 9 × unwrap on HostError(Value, InvalidInput) against the current contract
- [ ] `test_cold_signature_replay.rs` (9): 7 × unwrap on HostError(Value, InvalidInput) against the current contract; 2 × fixture initialises with threshold 1; minimum is 2 since #1523
- [ ] `test_cross_vault.rs` (9): 9 × fixture initialises with threshold 1; minimum is 2 since #1523
- [ ] `test_batch_dependencies.rs` (8): 6 × flow approves once; needs a second approval now that threshold is at least 2 (ProposalNotApproved); 2 × assertion does not hold against the current contract
- [ ] `test_regressions.rs` (8): 1 × host storage error: Storage InternalError; 2 × fixture has fewer signers than its threshold (ThresholdTooHigh); 3 × assertion does not hold against the current contract; 1 × fails with VaultError::NotInitialized against the current contract; 1 × flow approves once; needs a second approval now that threshold is at least 2 (ProposalNotApproved)
- [ ] `test_trigger_stream_payment_accrual.rs` (8): 8 × fixture has fewer signers than its threshold (ThresholdTooHigh)
- [ ] `test_cold_signature_age.rs` (6): 6 × fails with VaultError::Unauthorized against the current contract
- [ ] `test_pause_circuit_breaker.rs` (6): 1 × proposal should succeed after unpause; 1 × assertion does not hold against the current contract; 4 × host storage error: Storage MissingValue
- [ ] `test_update_config_signers.rs` (6): 4 × fixture initialises with threshold 1; minimum is 2 since #1523; 2 × auth mock conflict (Auth, ExistingValue)
- [ ] `test_fingerprint.rs` (5): 1 × first proposal should succeed; 2 × assertion does not hold against the current contract; 2 × called `Result::unwrap()` on an `Err` value: Err(Abort)
- [ ] `test_proposal_ttl_extension_on_read.rs` (5): 5 × unwrap on HostError(Value, InvalidInput) against the current contract
- [ ] `test_threshold_unilateral_reduction.rs` (5): 3 × auth mock conflict (Auth, ExistingValue); 1 × first reduction must succeed in creating a proposal; 1 × a valid reduction after a rejected one must still be allowed
- [ ] `test_metrics_buckets.rs` (4): 3 × flow approves once; needs a second approval now that threshold is at least 2 (ProposalNotApproved); 1 × this function is not accessible outside of a contract, wrap the call with `env.as_contract()` to access it from a partic
- [ ] `test_proposal_management.rs` (4): 1 × unwrap on HostError(Value, InvalidInput) against the current contract; 1 × fails with VaultError::InsufficientRole against the current contract; 2 × fails with VaultError::Unauthorized against the current contract
- [ ] `test_stream_autocomplete.rs` (4): 4 × fixture has fewer signers than its threshold (ThresholdTooHigh)
- [ ] `test_threshold_reduction.rs` (3): 3 × fails with VaultError::DuplicateProposal against the current contract
- [ ] `test_staking.rs` (2): 2 × flow approves once; needs a second approval now that threshold is at least 2 (ProposalNotApproved)
- [ ] `test_velocity_warning.rs` (2): 2 × assertion does not hold against the current contract
- [ ] `test_comment_threading.rs` (1): 1 × assertion does not hold against the current contract
- [ ] `test_hooks.rs` (1): 1 × fixture has fewer signers than its threshold (ThresholdTooHigh)
- [ ] `test_participation_scoring.rs` (1): 1 × host storage error: Storage InternalError
- [ ] `test_signers_with_roles.rs` (1): 1 × assertion does not hold against the current contract
- [ ] `test_spending_limit_invariants_proptest.rs` (1): 1 × this function is not accessible outside of a contract, wrap the call with `env.as_contract()` to access it from a partic
- [ ] `test_staking_slashing.rs` (1): 1 × flow approves once; needs a second approval now that threshold is at least 2 (ProposalNotApproved)
- [ ] `test_subscription_downgrade_grace.rs` (1): 1 × assertion does not hold against the current contract
- [ ] `test_swap_multi_token.rs` (1): 1 × flow approves once; needs a second approval now that threshold is at least 2 (ProposalNotApproved)
- [ ] `test_whitelist_proposal.rs` (1): 1 × fails with VaultError::ProposalNotFound against the current contract

## 3. Frontend Testing (Vitest)

The frontend has 47 existing test files (571 tests) using Vitest + `@testing-library/react`. Test files live next to what they test, inside a `__tests__/` folder: `src/components/__tests__/ProposalCard.test.tsx`, `src/hooks/__tests__/useVaultContract.test.ts`.

### 3.1 Configuration (already set up)

`frontend/vitest.config.ts`:

```ts
/// <reference types="vitest" />
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { resolve } from 'path';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: { '@': resolve(__dirname, 'src') },
  },
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    css: false,
    execArgv: ['--experimental-require-module'],
  },
});
```

The `execArgv` flag is there because the setup file uses `require()` inside an async `vi.mock` factory (see below) — without it, Node throws on the `require` call inside that ESM context.

### 3.2 The Setup File (already set up)

`frontend/src/test/setup.ts` does three things for every test in the suite, automatically:

```ts
import '@testing-library/jest-dom';
import { vi } from 'vitest';

// 1. Mock env config so tests don't need real VITE_ env vars
vi.mock('../config/env', () => ({
  env: {
    contractId: 'CTEST000000000000000000000000000000000000000000000000000000000',
    sorobanRpcUrl: 'https://soroban-testnet.stellar.org',
    networkPassphrase: 'Test SDF Network ; September 2015',
    horizonUrl: 'https://horizon-testnet.stellar.org',
    stellarNetwork: 'TESTNET',
    explorerUrl: 'https://stellar.expert/explorer/testnet',
  },
}));

// 2. Stub i18next so components calling useTranslation() don't throw
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { changeLanguage: vi.fn() } }),
  Trans: ({ children }: { children: React.ReactNode }) => children,
  initReactI18next: { type: '3rdParty', init: vi.fn() },
}));

// 3. Stub react-router-dom Link / useNavigate used in dashboard pages
vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router-dom')>();
  return {
    ...actual,
    Link: ({ children, to }: { children: React.ReactNode; to: string }) => {
      const React = require('react');
      return React.createElement('a', { href: to }, children);
    },
    useNavigate: () => vi.fn(),
  };
});
```

Because these mocks are global, **you usually don't need to mock env config, i18n, or routing yourself** — they're already handled. Only add a `vi.mock(...)` in your own test file for something specific to that test (the wallet, the contract SDK, `fetch`).

### 3.3 Basic Component Test

```tsx
import { render, screen } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import ProposalCard from '../ProposalCard';
import type { Proposal } from '../type';

describe('ProposalCard', () => {
  const mockProposal: Proposal = {
    id: 123,
    proposer: 'GABCDEFGHIJKLMNOPQRSTUVWXYZ234567890ABCDEFGHIJKLMNOPQR',
    recipient: 'GXYZABCDEFGHIJKLMNOPQRSTUVWXYZ234567890ABCDEFGHIJKLMNO',
    amount: '1000000000',
    status: 'Pending',
    description: 'This is a test proposal for funding development',
    createdAt: 1234567890,
    unlockTime: 1234567900,
  };

  it('renders proposal content correctly', () => {
    render(<ProposalCard proposal={mockProposal} />);
    expect(screen.getByText('Proposal #123')).toBeInTheDocument();
  });

  it('has an accessible aria-label with id and status', () => {
    render(<ProposalCard proposal={mockProposal} />);
    const article = screen.getByRole('article');
    expect(article).toHaveAttribute('aria-label', 'Proposal #123, status: Pending');
  });
});
```

Prefer `getByRole` / `getByText` over `getByTestId` where possible — querying by role mirrors how a screen reader or real user finds the element, and catches accessibility regressions for free.

### 3.4 What to Mock: Wallet and Contract Calls

Never let a test touch a real wallet extension or a real Soroban RPC endpoint. The established pattern (see `useVaultContract.test.ts`) mocks both `useWallet` and the `stellar-sdk` package at the top of the file:

```ts
import { renderHook } from '@testing-library/react';
import { vi, describe, it, expect, beforeEach, type Mock } from 'vitest';
import { useVaultContract } from '../useVaultContract';
import { useWallet } from '../useWallet';
import { SorobanRpc, nativeToScVal } from 'stellar-sdk';

vi.mock('../useWallet', () => ({ useWallet: vi.fn() }));

vi.mock('stellar-sdk', async (importOriginal) => {
  const actual = await importOriginal<typeof import('stellar-sdk')>();
  const mockServerInstance = {
    getAccount: vi.fn(),
    simulateTransaction: vi.fn(),
    sendTransaction: vi.fn(),
  };
  return {
    ...actual,
    SorobanRpc: {
      ...actual.SorobanRpc,
      Server: vi.fn().mockImplementation(() => mockServerInstance),
    },
  };
});

global.fetch = vi.fn();

describe('useVaultContract', () => {
  const mockAddressStr = 'GABC1234567890ABCDEF1234567890ABCDEF1234567890ABCDEF1234567890AB';

  beforeEach(() => {
    vi.clearAllMocks();
    (useWallet as Mock).mockReturnValue({
      isConnected: true,
      address: mockAddressStr,
      network: 'TESTNET',
      signTransaction: vi.fn(),
    });
  });

  it('fetches and formats dashboard stats correctly', async () => {
    const MockServer = vi.mocked(SorobanRpc.Server);
    const { result } = renderHook(() => useVaultContract());
    const serverMock = MockServer.mock.results[0].value;

    serverMock.getAccount.mockResolvedValue({
      balances: [{ asset_type: 'native', balance: '1234.5678' }],
    });
    serverMock.simulateTransaction.mockResolvedValue({
      result: { retval: nativeToScVal({ signers: [mockAddressStr], threshold: 2 }) },
    });

    const stats = await result.current.getDashboardStats();
    expect(stats.totalBalance).toBe('1,234.568');
    expect(stats.threshold).toBe('2/1');
  });
});
```

Key things to notice: the mock factory rebuilds `SorobanRpc.Server` as a `vi.fn()` so each call to `new SorobanRpc.Server(...)` returns the same controllable mock instance, and `global.fetch` is stubbed at module scope so no test makes a real network call.

### 3.5 Snapshot Testing — Avoid It Here

There are currently **zero snapshot tests** in this codebase, and that's intentional — keep it that way. `toMatchSnapshot()` feels convenient but causes real problems on a project like this:

- A snapshot of a `ProposalCard` will change every time you tweak a class name or add a `data-` attribute, even when behavior hasn't changed — so snapshots get reflexively re-approved (`--update`) without anyone actually reading the diff.
- They don't express *intent*. A test asserting `expect(article).toHaveAttribute('aria-label', 'Proposal #123, status: Pending')` tells you what should be true. A snapshot tells you what *was* true at commit time, with no signal about why.
- For a contract-heavy app like this one, the values that actually matter (formatted balances, role checks, proposal status transitions) are exactly the kind of thing `toHaveTextContent` / `toHaveAttribute` express far more precisely than a full-tree snapshot.

If you're tempted to reach for a snapshot because asserting on every field individually feels tedious, that's usually a sign the component needs a smaller, more focused test rather than a snapshot of everything at once.

### 3.6 Test Naming Conventions

```tsx
describe('useVaultContract', () => {
  describe('getDashboardStats', () => {
    it('fetches and formats dashboard stats correctly', () => {});
    it('returns zero balance when account has no funded trustlines', () => {});
  });
});
```

Nest `describe` blocks by component/hook, then by method/behavior. Each `it(...)` description should read as a complete sentence when appended to "it" — `it('disables submit when amount is zero')`, not `it('amount zero test')`.

### 3.7 Running Tests

```bash
cd frontend

# Single run (this is what `npm test` does — it does NOT watch)
npm test

# Watch mode, for active development
npm run test:watch

# Single run with coverage
npm run test:coverage
```
## 4. Backend Testing (Node.js)

The backend has 60 test files (464 tests). It uses Node's **native test runner** (`node --test`), not Jest or Mocha — there's no test framework dependency to install. Assertions use `node:assert/strict`.

### 4.1 Running Tests

```bash
cd backend
npm test
```

This runs `node --import tsx --test --test-timeout=30000` against every `*.test.ts` file found under `src/`. `tsx` lets Node run TypeScript directly, no separate build step needed.

To run a single file:

```bash
node --import tsx --test src/modules/jobs/jobs.routes.test.ts
```

CI copies `backend/.env.example` to `backend/.env` before running tests — if a test reads `process.env.SOMETHING` and fails locally, check that variable is defined in `.env.example` first.

### 4.2 Anatomy of a Backend Unit Test

```ts
import assert from 'node:assert/strict';
import { test, describe } from 'node:test';
import { JobManager } from './job.manager.js';

describe('JobManager', () => {
  test('registers a job and lists it', () => {
    const manager = new JobManager();
    manager.registerJob({
      name: 'my-job',
      start: async () => {},
      stop: async () => {},
      isRunning: () => false,
    });

    const jobs = manager.listJobs();
    assert.ok(jobs.some((j) => j.name === 'my-job'));
  });
});
```

Note the `.js` extension on a relative import to a `.ts` file (`./job.manager.js`) — this project's `tsconfig` uses ESM-style imports, where the import specifier matches the *compiled output* extension, not the source extension. This trips people up coming from CommonJS or other TS setups.

### 4.3 Property-Based Testing with `fast-check`

Property-based tests don't assert on one example — they assert an invariant holds across hundreds of randomly generated inputs, which catches edge cases example-based tests miss entirely. The project's real, working example is `backend/src/modules/events/normalizers/normalizer.property.test.ts`, which tests `EventNormalizer.normalize()`. Here's a trimmed but complete, runnable version of its approach:

```ts
import assert from 'node:assert/strict';
import { test, describe } from 'node:test';
import * as fc from 'fast-check';
import type { ContractEvent } from '../events.types.js';
import { EventNormalizer } from './index.js';
import { EventType, CONTRACT_EVENT_MAP } from '../types.js';

describe('EventNormalizer Property-Based Tests', () => {
  const idArb = fc.string({ minLength: 1 });
  const ledgerClosedAtArb = fc
    .integer({ min: 946684800000, max: 1893456000000 }) // 2000-01-01 .. 2030-01-01
    .map((t) => new Date(t).toISOString());

  // Any structurally valid event, with a fully random topic/value shape
  const universalEventArb: fc.Arbitrary<ContractEvent> = fc.record({
    id: idArb,
    contractId: fc.string({ minLength: 1 }),
    topic: fc.array(fc.string(), { minLength: 0, maxLength: 5 }),
    value: fc.anything(),
    ledger: fc.nat(),
    ledgerClosedAt: ledgerClosedAtArb,
  });

  const knownTopicsList = Object.keys(CONTRACT_EVENT_MAP);

  // An event whose topic is guaranteed to be one the normalizer recognizes
  const knownTopicEventArb: fc.Arbitrary<ContractEvent> = fc.record({
    id: idArb,
    contractId: fc.string({ minLength: 1 }),
    topic: fc.tuple(fc.constantFrom(...knownTopicsList), fc.string({ minLength: 1 })),
    value: fc.array(fc.string({ minLength: 1 }), { minLength: 10, maxLength: 15 }),
    ledger: fc.nat(),
    ledgerClosedAt: ledgerClosedAtArb,
  });

  // PROPERTY: normalize() must never throw, for any structurally valid input
  test('Property: No-Throw Guarantee', () => {
    fc.assert(
      fc.property(universalEventArb, (event) => {
        assert.doesNotThrow(() => EventNormalizer.normalize(event));
      }),
      { numRuns: 100 },
    );
  });

  // PROPERTY: a known topic must never classify as UNKNOWN
  test('Property: Deterministic Classification (Known Topics)', () => {
    fc.assert(
      fc.property(knownTopicEventArb, (event) => {
        const res = EventNormalizer.normalize(event);
        assert.notStrictEqual(res.type, EventType.UNKNOWN);
        assert.ok(Object.values(EventType).includes(res.type));
      }),
      { numRuns: 100 },
    );
  });

  // PROPERTY: the normalized output must always preserve the original event's identity
  test('Property: Identity Integrity', () => {
    fc.assert(
      fc.property(universalEventArb, (event) => {
        const res = EventNormalizer.normalize(event);
        assert.strictEqual(res.metadata.id, event.id);
      }),
      { numRuns: 100 },
    );
  });
});
```

A few things worth calling out about why this is a *good* property test, not just "generate a random number":

- `fc.constantFrom(...knownTopicsList)` constrains the generator to only pick topics the system actually recognizes, so the "known topic" property is tested against real, valid inputs rather than mostly-garbage data that would trivially satisfy the property by accident.
- `fc.anything()` for the `value` field deliberately throws unstructured, adversarial data at the normalizer — strings, numbers, nested objects, `null`, `undefined` — to assert the no-throw guarantee under genuinely hostile input, not just "happy path" objects.
- The real file also silences `console.error`/`console.warn` around each `fc.assert` call (with restore in a `finally`), since `fast-check` deliberately generates malformed input that's *expected* to log parsing warnings — without silencing, 100 runs × several properties produces enormous, useless test output.

Start by writing 1-2 properties for any pure function that transforms data (parsers, normalizers, calculators) — anything where you can state an invariant ("the output always has field X", "this never throws", "round-tripping A→B→A returns the original").

### 4.4 Integration Testing with `supertest`

For testing HTTP routes, build the Express app in-memory per test — no real server, no real port, no real network call. The project's real pattern, from `backend/src/modules/jobs/jobs.routes.test.ts`:

```ts
import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import request from 'supertest';
import { JobManager } from './job.manager.js';
import { createJobsRouter } from './jobs.routes.js';

function makeApp(jobManager: JobManager) {
  const app = express();
  app.use(express.json());
  const noAuth = (_req: any, _res: any, next: any) => next(); // skip auth in tests
  app.use('/api/v1/jobs', createJobsRouter(jobManager, noAuth));
  return app;
}

test('GET /api/v1/jobs: lists registered jobs', async () => {
  const manager = new JobManager();
  manager.registerJob({
    name: 'my-job',
    start: async () => {},
    stop: async () => {},
    isRunning: () => false,
  });

  const app = makeApp(manager);
  const res = await request(app).get('/api/v1/jobs').expect(200);

  const names = res.body.data.map((j: any) => j.name);
  assert.ok(names.includes('my-job'));
});

test('POST /api/v1/jobs/:name/trigger: returns 404 for unknown job', async () => {
  const app = makeApp(new JobManager());
  await request(app).post('/api/v1/jobs/nonexistent/trigger').expect(404);
});
```

Building the app fresh in each test (rather than a shared module-level instance) keeps tests isolated — one test's registered job can't leak into another's assertions.

### 4.5 Mocking the Stellar SDK

The backend depends on `stellar-sdk` for RPC/horizon access. Don't let backend tests hit a real Soroban RPC or Horizon endpoint — mock at the module boundary the same way the frontend does:

```ts
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';

// Stub the specific client method your code under test calls
const mockServer = {
  getLatestLedger: async () => ({ sequence: 100 }),
  getTransaction: mock.fn(async () => ({ status: 'SUCCESS' })),
};

test('processes a transaction once it succeeds', async () => {
  const result = await mockServer.getTransaction('some-hash');
  assert.equal(result.status, 'SUCCESS');
  assert.equal(mockServer.getTransaction.mock.calls.length, 1);
});
```

Node's built-in `mock` module (`node:test`'s `mock.fn()`) is usually enough — reach for a separate mocking library only if you need something it doesn't support (partial module mocking is more limited than Vitest's `vi.mock`).
## 5. CI Pipeline

Every push and PR to `main` runs `.github/workflows/ci.yml` with these jobs:

| Job | What it does |
| --- | --- |
| **Frontend** | `npm ci --legacy-peer-deps` + `npm run typecheck` + `npm test` (Vitest) in `frontend/` |
| **Frontend E2E (Playwright)** | Installs Chromium and runs `npm run test:e2e -- --project=chromium` against the dev server in demo mode |
| **Contract** | In `contracts/vault/`: `scripts/check_test_modules.sh` (every `src/test*.rs` declared), `cargo fmt --check`, `cargo clippy`, `cargo test --no-run`, `cargo test`, release WASM build |

### Running the same checks locally

```bash
# Frontend
cd frontend
npm install --legacy-peer-deps
npm run typecheck
npm test
npx playwright install chromium   # first time only
npm run test:e2e -- --project=chromium

# Contract
cd contracts/vault
bash scripts/check_test_modules.sh
cargo test
```

---

## 6. Best Practices

### Naming Conventions

```rust
// Rust: test_<what>_<condition>_<expected>
#[test] fn test_approve_proposal_below_threshold_stays_pending() {}
#[test] fn test_approve_proposal_meets_threshold_becomes_approved() {}
```

```ts
// TypeScript: describe/it should read as a sentence
describe('approveProposal', () => {
  it('keeps status Pending when below threshold', () => {});
  it('changes status to Approved when threshold is met', () => {});
});
```

### Arrange-Act-Assert

```rust
#[test]
fn test_unauthorized_role_change() {
    // Arrange
    let env = Env::default();
    env.mock_all_auths();
    let (client, _admin, _signer) = setup(&env);
    let stranger = Address::generate(&env);
    let target = Address::generate(&env);

    // Act
    let result = client.try_set_role(&stranger, &target, &Role::Treasurer);

    // Assert
    assert_eq!(result, Err(Ok(VaultError::InsufficientRole)));
}
```

### DRY Setup

Extract shared initialization into a `setup()` helper (§2.5) rather than copy-pasting `InitConfig` construction into every test — with 24 fields, a copy-paste error is easy to introduce and hard to spot in review.

### Test Edge Cases

- Zero amounts, and values exactly at a threshold (not one above or below it)
- Empty signers list, empty attachments list
- Calling a function before `initialize`
- Duplicate approvals from the same signer
- For property tests: deliberately adversarial input (`fc.anything()`, malformed strings) — not just well-formed examples

### Avoid Flaky Tests

- Rust: never rely on wall-clock time — use `env.ledger().set_sequence_number(...)` to control ledger progression deterministically.
- Frontend: mock the wallet and `stellar-sdk` in every test that touches `useVaultContract` or similar hooks — never let a test attempt a real RPC call.
- Backend: build a fresh `JobManager`/Express app per test rather than sharing one across tests in a file — shared mutable state between tests is the single most common source of "passes alone, fails in the full suite."

---

## 7. Troubleshooting

### `cargo test` fails with a duplicate-field or "not enough fields" error on `InitConfig`

`InitConfig` (in `types.rs`) has 24 fields and has changed shape multiple times as features were added. If you're copying an `InitConfig` literal from an older test or an older version of this doc, check the current struct definition in `types.rs` rather than trusting an existing example — field sets here have drifted in the past.

### `env.mock_all_auths()` still requires auth

For nested authorization calls, you may need:

```rust
env.mock_all_auths_allowing_non_root_auth();
```

### Vitest — "Cannot find module '@testing-library/jest-dom'"

```bash
cd frontend
npm install -D @testing-library/jest-dom
```

Confirm `setupFiles: ['./src/test/setup.ts']` is present in `vitest.config.ts` and that the setup file imports it.

### Vitest — `require is not defined` or similar inside a `vi.mock` factory

Check that `execArgv: ['--experimental-require-module']` is still present in `vitest.config.ts` — the `react-router-dom` mock in `setup.ts` uses `require('react')` inside an async factory, which needs this flag.

### `npm test` in frontend doesn't watch for changes

That's expected — `npm test` runs `vitest --run` (single pass, CI-style). Use `npm run test:watch` for interactive development.

### Backend — `Cannot find module './foo.js'` for a file that's actually `foo.ts`

This project uses ESM-style imports where the specifier matches the compiled `.js` output extension, not the TypeScript source extension. Import `'./foo.js'` even though the file on disk is `foo.ts` — `tsx` resolves this correctly at runtime.

### Backend — a test passes alone but fails in the full suite run

Almost always shared mutable state — a module-level singleton, a shared `JobManager`, or a registered job that never got `.stop()`'d in a previous test. Build fresh instances inside each `test(...)` block, and call any `.stop()`/cleanup methods at the end of tests that start background timers.

### Tests pass locally but fail in CI

For the backend, confirm the variable you're relying on actually exists in `backend/.env.example` — CI copies that file to `.env` and nothing else. For the frontend, remember CI doesn't currently run frontend tests at all (§5), so a frontend-only failure won't show up in CI either way — catch it locally before merging.

---

## 8. Property-Based Invariant Tests (Proptest)

VaultDAO uses [`proptest`](https://proptest-rs.github.io/proptest/) for contract-level invariant testing. Unlike example-based tests that check a fixed scenario, proptest generates hundreds of random inputs per property and automatically shrinks any failure to the smallest counterexample that still reproduces it.

### 8.1 Invariant Modules

Three modules live in `contracts/vault/src/`:

| Module | Invariants covered |
|---|---|
| `test_prop_spending_limits` | Bucket monotonicity, proposal/daily/weekly limit gates, cancel-refund identity, bucket isolation, overflow safety, accumulation exactness |
| `test_prop_streaming` | Accrual bound (`claimed ≤ total`), rate × elapsed = accrued, pause stops accrual, resume excludes paused time, no over-claim, completed state terminal, invalid rate rejected |
| `test_prop_reentrancy` | Terminal status permanent, no double-execution, successful execute → `Executed` status, approve idempotence, execution precondition, concurrent proposal independence, guard cleared after execution |

The older `test_spending_limit_invariants_proptest` module continues to run alongside these; it exercises action-sequence interleaving (propose → cancel → advance time) with reputation-adjusted limits.

### 8.2 Running Locally

```bash
cd contracts/vault

# All proptest suites at the CI default of 256 cases per property (~30 s)
cargo test test_prop_ -- --nocapture

# Extended run matching the nightly workflow (4 096 cases, ~8 min)
PROPTEST_CASES=4096 cargo test test_prop_ -- --nocapture

# A single invariant module
cargo test test_prop_spending -- --nocapture

# Original interleaving suite
cargo test spending_limit_invariants_proptest -- --nocapture
```

The `--nocapture` flag is important: proptest prints the minimized counterexample to stdout, not stderr, so it is suppressed by default.

### 8.3 CI vs Nightly

| Workflow | Trigger | Cases per property | Purpose |
|---|---|---|---|
| `test.yml` (`contract-tests` job) | Every push / PR | 256 | Fast feedback — catches obvious regressions |
| `nightly-proptest.yml` | 02:00 UTC daily + manual dispatch | 4 096 (configurable) | Deep search — finds rare boundary violations |

Both workflows run all four proptest modules. The nightly workflow also uploads the proptest regression corpus (`.proptest-regressions/`) as a 90-day artifact, so a counterexample found on night N is automatically replayed on night N+1 even after the fix is applied — confirming the fix holds.

### 8.4 Reproducing a Minimized Counterexample

When proptest finds a failure it prints output like this (look in the downloaded `proptest-logs-<run-id>` artifact or in your terminal when running locally):

```
thread 'test_prop_spending_cancel_fully_refunds_daily_bucket' panicked at
  'cancel must credit the creation-day bucket'
  src/test_prop_spending_limits.rs:198

minimal reproduction (copy this into a proptest! block to replay):
  amount = 73
  days_before_cancel = 2
```

**Step 1 — Confirm the reproduction locally.**

Add a focused test that hard-codes the minimized values:

```rust
// In contracts/vault/src/test_prop_spending_limits.rs (or any test file)
#[test]
fn regression_cancel_refund_day_boundary() {
    // Values copied verbatim from "minimal reproduction" in the failure output.
    let amount: i128 = 73;
    let days_before_cancel: u64 = 2;

    let env = make_env();
    env.ledger().set_timestamp(DAY_SECS * 50);
    let (client, admin, token) = setup(&env);

    let creation_day = env.ledger().timestamp() / DAY_SECS;
    let id = propose(&client, &admin, &token, amount).expect("propose should succeed");

    env.ledger().set_timestamp(DAY_SECS * (50 + days_before_cancel));
    client.try_cancel_proposal(&admin, &id, &Symbol::new(&env, "refund"))
        .expect("cancel should succeed")
        .expect("contract panicked");

    assert_eq!(client.get_daily_spent(&creation_day), 0,
        "cancellation must refund the creation-day bucket");
}
```

Run it:

```bash
cd contracts/vault
cargo test regression_cancel_refund_day_boundary -- --nocapture
```

**Step 2 — Locate the bug.**

With the reproduction pinned, you can now add `println!` statements, inspect the storage layer, and bisect through `lib.rs`/`storage.rs` without proptest's random input masking the signal.

**Step 3 — Fix and verify.**

After the fix, run the full property suite to confirm no regression and that the original minimized input is now handled correctly:

```bash
PROPTEST_CASES=4096 cargo test test_prop_ -- --nocapture
```

**Step 4 — Preserve the regression.**

Proptest automatically writes minimized inputs to `.proptest-regressions/` and replays them on every future run. Commit that directory entry alongside your fix so the regression is locked in permanently:

```bash
git add contracts/vault/.proptest-regressions/
git commit -m "test: add proptest regression for cancel-refund day-boundary bug"
```

### 8.5 Configuring Case Counts

`proptest_config` is set per module with a sensible default:

```rust
proptest! {
    #![proptest_config(ProptestConfig {
        cases: 256,           // overridden to 4096 by PROPTEST_CASES env var
        max_shrink_iters: 2_048,
        ..Default::default()
    })]
    // ...
}
```

The `PROPTEST_CASES` environment variable overrides the `cases` field at runtime — you do not need to edit source code to run a deeper search.

To run a one-off investigation with an extreme case count:

```bash
PROPTEST_CASES=16384 PROPTEST_MAX_SHRINK_ITERS=131072 \
  cargo test test_prop_reentrancy_arbitrary_sequence_no_panic -- --nocapture
```

### 8.6 Adding a New Invariant

1. Identify the mathematical property you want to hold — write it as a sentence first ("for any valid stream, `claimed_amount` can never exceed `total_amount`").
2. Pick the right module or create a new `test_prop_<domain>.rs` if the domain is new.
3. Write a `proptest!` block with generators that cover the full valid input space, not just happy-path values. Use `prop_assume!` to discard structurally invalid combinations rather than coding around them.
4. Add the module to `lib.rs` with `#[cfg(test)] mod test_prop_<domain>;`.
5. Run locally at the nightly case count before opening a PR: `PROPTEST_CASES=4096 cargo test test_prop_<domain> -- --nocapture`.

---

## Additional Resources

- [Soroban Testing Docs](https://developers.stellar.org/docs/build/smart-contracts/getting-started/setup)
- [soroban-sdk testutils](https://docs.rs/soroban-sdk/latest/soroban_sdk/testutils/index.html)
- [Vitest Documentation](https://vitest.dev/)
- [Testing Library](https://testing-library.com/docs/react-testing-library/intro/)
- [fast-check Documentation](https://fast-check.dev/)
- [supertest](https://github.com/ladjs/supertest)
- [Node.js test runner docs](https://nodejs.org/api/test.html)
- [proptest Book](https://proptest-rs.github.io/proptest/intro.html)
- [proptest crate docs](https://docs.rs/proptest/latest/proptest/)
