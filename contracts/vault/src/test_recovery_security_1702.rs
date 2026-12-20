#![cfg(test)]

use soroban_sdk::{
    testutils::{Address as _, Ledger},
    Address, BytesN, Env, Vec,
};

use crate::{
    errors::VaultError,
    types::{RecoveryConfig, RecoveryRequest, RecoveryStatus},
    VaultContract, VaultContractClient,
};

fn setup_env() -> (Env, VaultContractClient<'static>, Address, Address) {
    let env = Env::default();
    env.mock_all_auths();

    let contract_id = env.register_contract(None, VaultContract);
    let client = VaultContractClient::new(&env, &contract_id);

    let owner = Address::generate(&env);
    let guardian = Address::generate(&env);

    (env, client, owner, guardian)
}

fn init_vault(
    env: &Env,
    client: &VaultContractClient,
    owner: &Address,
    guardians: &Vec<Address>,
    threshold: u32,
) {
    client.initialize(owner, guardians, &threshold);
    env.ledger().with_mut(|l| {
        l.timestamp = 1_000;
    });
}

/// Issue 1702: recovery configuration changes must be gated behind multisig
/// approval. A single guardian (or the owner alone) must not be able to
/// silently rewrite the guardian set or the quorum threshold.
#[test]
fn test_recovery_config_change_requires_multisig() {
    let (env, client, owner, guardian_a) = setup_env();
    let guardian_b = Address::generate(&env);
    let guardian_c = Address::generate(&env);

    let mut guardians = Vec::new(&env);
    guardians.push_back(guardian_a.clone());
    guardians.push_back(guardian_b.clone());
    guardians.push_back(guardian_c.clone());

    init_vault(&env, &client, &owner, &guardians, 2);

    // A single guardian attempting to change the recovery config must fail.
    let mut new_guardians = Vec::new(&env);
    new_guardians.push_back(guardian_a.clone());

    let result = client.try_update_recovery_config(
        &guardian_a,
        &RecoveryConfig {
            guardians: new_guardians.clone(),
            threshold: 1,
            recovery_delay: 0,
        },
    );
    assert_eq!(result, Err(Ok(VaultError::Unauthorized)));

    // The owner alone must also be unable to bypass the multisig gate.
    let result = client.try_update_recovery_config(
        &owner,
        &RecoveryConfig {
            guardians: new_guardians,
            threshold: 1,
            recovery_delay: 0,
        },
    );
    assert_eq!(result, Err(Ok(VaultError::Unauthorized)));

    // The stored configuration must be unchanged after the rejected attempts.
    let config = client.get_recovery_config();
    assert_eq!(config.guardians.len(), 3);
    assert_eq!(config.threshold, 2);
}

/// Issue 1702: a recovery configuration change that has collected the required
/// guardian quorum must be applied.
#[test]
fn test_recovery_config_change_succeeds_with_quorum() {
    let (env, client, owner, guardian_a) = setup_env();
    let guardian_b = Address::generate(&env);
    let guardian_c = Address::generate(&env);

    let mut guardians = Vec::new(&env);
    guardians.push_back(guardian_a.clone());
    guardians.push_back(guardian_b.clone());
    guardians.push_back(guardian_c.clone());

    init_vault(&env, &client, &owner, &guardians, 2);

    let mut new_guardians = Vec::new(&env);
    new_guardians.push_back(guardian_a.clone());
    new_guardians.push_back(guardian_b.clone());

    let new_config = RecoveryConfig {
        guardians: new_guardians.clone(),
        threshold: 2,
        recovery_delay: 60,
    };

    // First approval registers the pending change but does not apply it.
    client.approve_recovery_config_change(&guardian_a, &new_config);
    let config = client.get_recovery_config();
    assert_eq!(config.guardians.len(), 3);
    assert_eq!(config.recovery_delay, 0);

    // Second approval reaches the quorum and applies the change.
    client.approve_recovery_config_change(&guardian_b, &new_config);
    let config = client.get_recovery_config();
    assert_eq!(config.guardians.len(), 2);
    assert_eq!(config.threshold, 2);
    assert_eq!(config.recovery_delay, 60);
}

/// Issue 1702: cancelling a pending recovery request must require the guardian
/// quorum, not a single guardian or the owner.
#[test]
fn test_cancel_recovery_requires_guardian_quorum() {
    let (env, client, owner, guardian_a) = setup_env();
    let guardian_b = Address::generate(&env);
    let guardian_c = Address::generate(&env);

    let mut guardians = Vec::new(&env);
    guardians.push_back(guardian_a.clone());
    guardians.push_back(guardian_b.clone());
    guardians.push_back(guardian_c.clone());

    init_vault(&env, &client, &owner, &guardians, 2);

    let new_owner = Address::generate(&env);
    client.initiate_recovery(&guardian_a, &new_owner);

    let request: RecoveryRequest = client.get_recovery_request();
    assert_eq!(request.status, RecoveryStatus::Pending);

    // A single guardian cannot cancel the request.
    let result = client.try_cancel_recovery(&guardian_a);
    assert_eq!(result, Err(Ok(VaultError::Unauthorized)));

    // The owner cannot cancel the request either.
    let result = client.try_cancel_recovery(&owner);
    assert_eq!(result, Err(Ok(VaultError::Unauthorized)));

    // The request must still be pending after the rejected cancellations.
    let request: RecoveryRequest = client.get_recovery_request();
    assert_eq!(request.status, RecoveryStatus::Pending);

    // A second guardian approval reaches the quorum and cancels the request.
    client.approve_cancel_recovery(&guardian_b);
    let request: RecoveryRequest = client.get_recovery_request();
    assert_eq!(request.status, RecoveryStatus::Cancelled);
}

/// Issue 1702: once cancelled, a recovery request must not be executable even
/// after the recovery delay has elapsed.
#[test]
fn test_cancelled_recovery_cannot_be_executed() {
    let (env, client, owner, guardian_a) = setup_env();
    let guardian_b = Address::generate(&env);
    let guardian_c = Address::generate(&env);

    let mut guardians = Vec::new(&env);
    guardians.push_back(guardian_a.clone());
    guardians.push_back(guardian_b.clone());
    guardians.push_back(guardian_c.clone());

    init_vault(&env, &client, &owner, &guardians, 2);

    let new_owner = Address::generate(&env);
    client.initiate_recovery(&guardian_a, &new_owner);

    // Reach the guardian quorum to cancel.
    client.approve_cancel_recovery(&guardian_b);
    let request: RecoveryRequest = client.get_recovery_request();
    assert_eq!(request.status, RecoveryStatus::Cancelled);

    // Advance the ledger past the recovery delay.
    env.ledger().with_mut(|l| {
        l.timestamp = 1_000_000;
    });

    // Executing a cancelled recovery must fail.
    let result = client.try_execute_recovery(&guardian_a);
    assert_eq!(result, Err(Ok(VaultError::RecoveryNotPending)));

    // Ownership must remain with the original owner.
    assert_eq!(client.get_owner(), owner);
}

/// Issue 1702: a recovery request that has not reached the guardian quorum
/// must not be executable, even after the delay.
#[test]
fn test_recovery_execution_requires_quorum() {
    let (env, client, owner, guardian_a) = setup_env();
    let guardian_b = Address::generate(&env);
    let guardian_c = Address::generate(&env);

    let mut guardians = Vec::new(&env);
    guardians.push_back(guardian_a.clone());
    guardians.push_back(guardian_b.clone());
    guardians.push_back(guardian_c.clone());

    init_vault(&env, &client, &owner, &guardians, 2);

    let new_owner = Address::generate(&env);
    client.initiate_recovery(&guardian_a, &new_owner);

    // Advance past the recovery delay without collecting the quorum.
    env.ledger().with_mut(|l| {
        l.timestamp = 1_000_000;
    });

    let result = client.try_execute_recovery(&guardian_a);
    assert_eq!(result, Err(Ok(VaultError::InsufficientApprovals)));

    // Ownership must remain with the original owner.
    assert_eq!(client.get_owner(), owner);
}

/// Issue 1702: recovery execution must succeed once the guardian quorum is
/// reached and the recovery delay has elapsed.
#[test]
fn test_recovery_execution_succeeds_with_quorum_and_delay() {
    let (env, client, owner, guardian_a) = setup_env();
    let guardian_b = Address::generate(&env);
    let guardian_c = Address::generate(&env);

    let mut guardians = Vec::new(&env);
    guardians.push_back(guardian_a.clone());
    guardians.push_back(guardian_b.clone());
    guardians.push_back(guardian_c.clone());

    init_vault(&env, &client, &owner, &guardians, 2);

    let new_owner = Address::generate(&env);
    client.initiate_recovery(&guardian_a, &new_owner);
    client.approve_recovery(&guardian_b);

    // Advance past the recovery delay.
    env.ledger().with_mut(|l| {
        l.timestamp = 1_000_000;
    });

    client.execute_recovery(&guardian_a);

    assert_eq!(client.get_owner(), new_owner);
    let request: RecoveryRequest = client.get_recovery_request();
    assert_eq!(request.status, RecoveryStatus::Executed);
}

/// Issue 1702: recovery requests must not be executable before the recovery
/// delay has elapsed, even with a full guardian quorum.
#[test]
fn test_recovery_execution_blocked_before_delay() {
    let (env, client, owner, guardian_a) = setup_env();
    let guardian_b = Address::generate(&env);
    let guardian_c = Address::generate(&env);

    let mut guardians = Vec::new(&env);
    guardians.push_back(guardian_a.clone());
    guardians.push_back(guardian_b.clone());
    guardians.push_back(guardian_c.clone());

    init_vault(&env, &client, &owner, &guardians, 2);

    let new_owner = Address::generate(&env);
    client.initiate_recovery(&guardian_a, &new_owner);
    client.approve_recovery(&guardian_b);

    // Do not advance the ledger; the delay has not elapsed.
    let result = client.try_execute_recovery(&guardian_a);
    assert_eq!(result, Err(Ok(VaultError::RecoveryDelayNotElapsed)));

    assert_eq!(client.get_owner(), owner);
}

/// Issue 1702: a guardian removed from the guardian set must no longer be able
/// to approve or cancel recovery requests.
#[test]
fn test_removed_guardian_cannot_act() {
    let (env, client, owner, guardian_a) = setup_env();
    let guardian_b = Address::generate(&env);
    let guardian_c = Address::generate(&env);

    let mut guardians = Vec::new(&env);
    guardians.push_back(guardian_a.clone());
    guardians.push_back(guardian_b.clone());
    guardians.push_back(guardian_c.clone());

    init_vault(&env, &client, &owner, &guardians, 2);

    // Rotate the guardian set through the multisig-gated config change.
    let mut new_guardians = Vec::new(&env);
    new_guardians.push_back(guardian_a.clone());
    new_guardians.push_back(guardian_b.clone());

    let new_config = RecoveryConfig {
        guardians: new_guardians,
        threshold: 2,
        recovery_delay: 0,
    };

    client.approve_recovery_config_change(&guardian_a, &new_config);
    client.approve_recovery_config_change(&guardian_b, &new_config);

    // The removed guardian must no longer be able to initiate recovery.
    let new_owner = Address::generate(&env);
    let result = client.try_initiate_recovery(&guardian_c, &new_owner);
    assert_eq!(result, Err(Ok(VaultError::Unauthorized)));
}

/// Issue 1702: duplicate approvals from the same guardian must not count
/// towards the quorum.
#[test]
fn test_duplicate_guardian_approvals_do_not_count() {
    let (env, client, owner, guardian_a) = setup_env();
    let guardian_b = Address::generate(&env);
    let guardian_c = Address::generate(&env);

    let mut guardians = Vec::new(&env);
    guardians.push_back(guardian_a.clone());
    guardians.push_back(guardian_b.clone());
    guardians.push_back(guardian_c.clone());

    init_vault(&env, &client, &owner, &guardians, 2);

    let new_owner = Address::generate(&env);
    client.initiate_recovery(&guardian_a, &new_owner);

    // The same guardian approving twice must not satisfy a threshold of 2.
    let result = client.try_approve_recovery(&guardian_a);
    assert_eq!(result, Err(Ok(VaultError::AlreadyApproved)));

    // The request must still be pending with only a single approval.
    let request: RecoveryRequest = client.get_recovery_request();
    assert_eq!(request.status, RecoveryStatus::Pending);
    assert_eq!(request.approvals.len(), 1);
}

/// Issue 1702: a recovery request must not be re-initiating while one is
/// already pending.
#[test]
fn test_cannot_initiate_recovery_while_pending() {
    let (env, client, owner, guardian_a) = setup_env();
    let guardian_b = Address::generate(&env);
    let guardian_c = Address::generate(&env);

    let mut guardians = Vec::new(&env);
    guardians.push_back(guardian_a.clone());
    guardians.push_back(guardian_b.clone());
    guardians.push_back(guardian_c.clone());

    init_vault(&env, &client, &owner, &guardians, 2);

    let new_owner = Address::generate(&env);
    client.initiate_recovery(&guardian_a, &new_owner);

    let other_owner = Address::generate(&env);
    let result = client.try_initiate_recovery(&guardian_b, &other_owner);
    assert_eq!(result, Err(Ok(VaultError::RecoveryAlreadyPending)));
}

/// Issue 1702: the recovery delay must be enforced against the ledger
/// timestamp recorded when the request was initiated.
#[test]
fn test_recovery_delay_uses_initiation_timestamp() {
    let (env, client, owner, guardian_a) = setup_env();
    let guardian_b = Address::generate(&env);
    let guardian_c = Address::generate(&env);

    let mut guardians = Vec::new(&env);
    guardians.push_back(guardian_a.clone());
    guardians.push_back(guardian_b.clone());
    guardians.push_back(guardian_c.clone());

    init_vault(&env, &client, &owner, &guardians, 2);

    // Configure a non-zero recovery delay through the multisig gate.
    let new_config = RecoveryConfig {
        guardians: guardians.clone(),
        threshold: 2,
        recovery_delay: 3_600,
    };
    client.approve_recovery_config_change(&guardian_a, &new_config);
    client.approve_recovery_config_change(&guardian_b, &new_config);

    let new_owner = Address::generate(&env);
    client.initiate_recovery(&guardian_a, &new_owner);
    client.approve_recovery(&guardian_b);

    // Just before the delay elapses, execution must fail.
    env.ledger().with_mut(|l| {
        l.timestamp = 1_000 + 3_599;
    });
    let result = client.try_execute_recovery(&guardian_a);
    assert_eq!(result, Err(Ok(VaultError::RecoveryDelayNotElapsed)));

    // At the delay boundary, execution must succeed.
    env.ledger().with_mut(|l| {
        l.timestamp = 1_000 + 3_600;
    });
    client.execute_recovery(&guardian_a);
    assert_eq!(client.get_owner(), new_owner);
}

/// Issue 1702: the recovery config change must not be applied when the
/// proposed guardian set is empty or the threshold is invalid.
#[test]
fn test_recovery_config_change_validates_input() {
    let (env, client, owner, guardian_a) = setup_env();
    let guardian_b = Address::generate(&env);
    let guardian_c = Address::generate(&env);

    let mut guardians = Vec::new(&env);
    guardians.push_back(guardian_a.clone());
    guardians.push_back(guardian_b.clone());
    guardians.push_back(guardian_c.clone());

    init_vault(&env, &client, &owner, &guardians, 2);

    // Empty guardian set must be rejected.
    let empty_config = RecoveryConfig {
        guardians: Vec::new(&env),
        threshold: 1,
        recovery_delay: 0,
    };
    let result = client.try_approve_recovery_config_change(&guardian_a, &empty_config);
    assert_eq!(result, Err(Ok(VaultError::InvalidRecoveryConfig)));

    // Threshold greater than the guardian count must be rejected.
    let mut small_guardians = Vec::new(&env);
    small_guardians.push_back(guardian_a.clone());
    let bad_threshold_config = RecoveryConfig {
        guardians: small_guardians,
        threshold: 2,
        recovery_delay: 0,
    };
    let result = client.try_approve_recovery_config_change(&guardian_a, &bad_threshold_config);
    assert_eq!(result, Err(Ok(VaultError::InvalidRecoveryConfig)));

    // The stored configuration must be unchanged.
    let config = client.get_recovery_config();
    assert_eq!(config.guardians.len(), 3);
    assert_eq!(config.threshold, 2);
}

/// Issue 1702: a pending recovery config change must not be applied by a
/// guardian who is not part of the current guardian set.
#[test]
fn test_non_guardian_cannot_approve_config_change() {
    let (env, client, owner, guardian_a) = setup_env();
    let guardian_b = Address::generate(&env);
    let guardian_c = Address::generate(&env);
    let outsider = Address::generate(&env);

    let mut guardians = Vec::new(&env);
    guardians.push_back(guardian_a.clone());
    guardians.push_back(guardian_b.clone());
    guardians.push_back(guardian_c.clone());

    init_vault(&env, &client, &owner, &guardians, 2);

    let new_config = RecoveryConfig {
        guardians: guardians.clone(),
        threshold: 2,
        recovery_delay: 60,
    };

    let result = client.try_approve_recovery_config_change(&outsider, &new_config);
    assert_eq!(result, Err(Ok(VaultError::Unauthorized)));

    let config = client.get_recovery_config();
    assert_eq!(config.recovery_delay, 0);
}

/// Issue 1702: the recovery config change quorum must be evaluated against the
/// current threshold, not the proposed one.
#[test]
fn test_config_change_quorum_uses_current_threshold() {
    let (env, client, owner, guardian_a) = setup_env();
    let guardian_b = Address::generate(&env);
    let guardian_c = Address::generate(&env);

    let mut guardians = Vec::new(&env);
    guardians.push_back(guardian_a.clone());
    guardians.push_back(guardian_b.clone());
    guardians.push_back(guardian_c.clone());

    init_vault(&env, &client, &owner, &guardians, 3);

    // Propose a config with a lower threshold of 1.
    let new_config = RecoveryConfig {
        guardians: guardians.clone(),
        threshold: 1,
        recovery_delay: 0,
    };

    // A single approval must not be enough because the current threshold is 3.
    client.approve_recovery_config_change(&guardian_a, &new_config);
    let config = client.get_recovery_config();
    assert_eq!(config.threshold, 3);

    // A second approval is still not enough.
    client.approve_recovery_config_change(&guardian_b, &new_config);
    let config = client.get_recovery_config();
    assert_eq!(config.threshold, 3);

    // The third approval reaches the current quorum and applies the change.
    client.approve_recovery_config_change(&guardian_c, &new_config);
    let config = client.get_recovery_config();
    assert_eq!(config.threshold, 1);
}

/// Issue 1702: cancelling a recovery request must clear the pending state so
/// that a new recovery can be initiated afterwards.
#[test]
fn test_cancelled_recovery_allows_new_request() {
    let (env, client, owner, guardian_a) = setup_env();
    let guardian_b = Address::generate(&env);
    let guardian_c = Address::generate(&env);

    let mut guardians = Vec::new(&env);
    guardians.push_back(guardian_a.clone());
    guardians.push_back(guardian_b.clone());
    guardians.push_back(guardian_c.clone());

    init_vault(&env, &client, &owner, &guardians, 2);

    let first_new_owner = Address::generate(&env);
    client.initiate_recovery(&guardian_a, &first_new_owner);
    client.approve_cancel_recovery(&guardian_b);

    let request: RecoveryRequest = client.get_recovery_request();
    assert_eq!(request.status, RecoveryStatus::Cancelled);

    // A new recovery request must be accepted after cancellation.
    let second_new_owner = Address::generate(&env);
    client.initiate_recovery(&guardian_a, &second_new_owner);

    let request: RecoveryRequest = client.get_recovery_request();
    assert_eq!(request.status, RecoveryStatus::Pending);
    assert_eq!(request.new_owner, second_new_owner);
}

/// Issue 1702: the recovery request must record the initiating guardian and
/// the target owner so that execution can be audited.
#[test]
fn test_recovery_request_records_initiator_and_target() {
    let (env, client, owner, guardian_a) = setup_env();
    let guardian_b = Address::generate(&env);
    let guardian_c = Address::generate(&env);

    let mut guardians = Vec::new(&env);
    guardians.push_back(guardian_a.clone());
    guardians.push_back(guardian_b.clone());
    guardians.push_back(guardian_c.clone());

    init_vault(&env, &client, &owner, &guardians, 2);

    let new_owner = Address::generate(&env);
    client.initiate_recovery(&guardian_a, &new_owner);

    let request: RecoveryRequest = client.get_recovery_request();
    assert_eq!(request.initiator, guardian_a);
    assert_eq!(request.new_owner, new_owner);
    assert_eq!(request.status, RecoveryStatus::Pending);
    assert_eq!(request.approvals.len(), 1);
    assert_eq!(request.approvals.get(0).unwrap(), guardian_a);
}

/// Issue 1702: the recovery config change must not be applied if the pending
/// change is superseded by a different proposal.
#[test]
fn test_config_change_superseded_by_new_proposal() {
    let (env, client, owner, guardian_a) = setup_env();
    let guardian_b = Address::generate(&env);
    let guardian_c = Address::generate(&env);

    let mut guardians = Vec::new(&env);
    guardians.push_back(guardian_a.clone());
    guardians.push_back(guardian_b.clone());
    guardians.push_back(guardian_c.clone());

    init_vault(&env, &client, &owner, &guardians, 2);

    let config_a = RecoveryConfig {
        guardians: guardians.clone(),
        threshold: 2,
        recovery_delay: 60,
    };
    let config_b = RecoveryConfig {
        guardians: guardians.clone(),
        threshold: 2,
        recovery_delay: 120,
    };

    // First proposal gets one approval.
    client.approve_recovery_config_change(&guardian_a, &config_a);

    // A different proposal from another guardian supersedes it.
    client.approve_recovery_config_change(&guardian_b, &config_b);

    // The superseded proposal's approval must not carry over.
    let config = client.get_recovery_config();
    assert_eq!(config.recovery_delay, 0);

    // Completing the new proposal applies it.
    client.approve_recovery_config_change(&guardian_c, &config_b);
    let config = client.get_recovery_config();
    assert_eq!(config.recovery_delay, 120);
}

/// Issue 1702: the recovery delay must be read from the current config at
/// execution time, not from the config at initiation time.
#[test]
fn test_recovery_delay_reads_current_config() {
    let (env, client, owner, guardian_a) = setup_env();
    let guardian_b = Address::generate(&env);
    let guardian_c = Address::generate(&env);

    let mut guardians = Vec::new(&env);
    guardians.push_back(guardian_a.clone());
    guardians.push_back(guardian_b.clone());
    guardians.push_back(guardian_c.clone());

    init_vault(&env, &client, &owner, &guardians, 2);

    let new_owner = Address::generate(&env);
    client.initiate_recovery(&guardian_a, &new_owner);
    client.approve_recovery(&guardian_b);

    // Increase the recovery delay through the multisig gate.
    let new_config = RecoveryConfig {
        guardians: guardians.clone(),
        threshold: 2,
        recovery_delay: 10_000,
    };
    client.approve_recovery_config_change(&guardian_a, &new_config);
    client.approve_recovery_config_change(&guardian_b, &new_config);

    // The new delay must be enforced.
    env.ledger().with_mut(|l| {
        l.timestamp = 1_000 + 5_000;
    });
    let result = client.try_execute_recovery(&guardian_a);
    assert_eq!(result, Err(Ok(VaultError::RecoveryDelayNotElapsed)));

    env.ledger().with_mut(|l| {
        l.timestamp = 1_000 + 10_000;
    });
    client.execute_recovery(&guardian_a);
    assert_eq!(client.get_owner(), new_owner);
}

/// Issue 1702: a recovery request must not be cancellable after it has been
/// executed.
#[test]
fn test_cannot_cancel_executed_recovery() {
    let (env, client, owner, guardian_a) = setup_env();
    let guardian_b = Address::generate(&env);
    let guardian_c = Address::generate(&env);

    let mut guardians = Vec::new(&env);
    guardians.push_back(guardian_a.clone());
    guardians.push_back(guardian_b.clone());
    guardians.push_back(guardian_c.clone());

    init_vault(&env, &client, &owner, &guardians, 2);

    let new_owner = Address::generate(&env);
    client.initiate_recovery(&guardian_a, &new_owner);
    client.approve_recovery(&guardian_b);

    env.ledger().with_mut(|l| {
        l.timestamp = 1_000_000;
    });
    client.execute_recovery(&guardian_a);

    let result = client.try_cancel_recovery(&guardian_a);
    assert_eq!(result, Err(Ok(VaultError::RecoveryNotPending)));

    let request: RecoveryRequest = client.get_recovery_request();
    assert_eq!(request.status, RecoveryStatus::Executed);
}

/// Issue 1702: the recovery config change must not be applied when the
/// proposed guardian set contains duplicate addresses.
#[test]
fn test_recovery_config_rejects_duplicate_guardians() {
    let (env, client, owner, guardian_a) = setup_env();
    let guardian_b = Address::generate(&env);
    let guardian_c = Address::generate(&env);

    let mut guardians = Vec::new(&env);
    guardians.push_back(guardian_a.clone());
    guardians.push_back(guardian_b.clone());
    guardians.push_back(guardian_c.clone());

    init_vault(&env, &client, &owner, &guardians, 2);

    let mut duplicate_guardians = Vec::new(&env);
    duplicate_guardians.push_back(guardian_a.clone());
    duplicate_guardians.push_back(guardian_a.clone());

    let bad_config = RecoveryConfig {
        guardians: duplicate_guardians,
        threshold: 2,
        recovery_delay: 0,
    };

    let result = client.try_approve_recovery_config_change(&guardian_a, &bad_config);
    assert_eq!(result, Err(Ok(VaultError::InvalidRecoveryConfig)));

    let config = client.get_recovery_config();
    assert_eq!(config.guardians.len(), 3);
}

/// Issue 1702: the recovery config change must not be applied when the
/// proposed threshold is zero.
#[test]
fn test_recovery_config_rejects_zero_threshold() {
    let (env, client, owner, guardian_a) = setup_env();
    let guardian_b = Address::generate(&env);
    let guardian_c = Address::generate(&env);

    let mut guardians = Vec::new(&env);
    guardians.push_back(guardian_a.clone());
    guardians.push_back(guardian_b.clone());
    guardians.push_back(guardian_c.clone());

    init_vault(&env, &client, &owner, &guardians, 2);

    let bad_config = RecoveryConfig {
        guardians: guardians.clone(),
        threshold: 0,
        recovery_delay: 0,
    };

    let result = client.try_approve_recovery_config_change(&guardian_a, &bad_config);
    assert_eq!(result, Err(Ok(VaultError::InvalidRecoveryConfig)));

    let config = client.get_recovery_config();
    assert_eq!(config.threshold, 2);
}

/// Issue 1702: the recovery request must not be executable by a guardian who
/// has not approved it.
#[test]
fn test_execution_requires_approving_guardian() {
    let (env, client, owner, guardian_a) = setup_env();
    let guardian_b = Address::generate(&env);
    let guardian_c = Address::generate(&env);

    let mut guardians = Vec::new(&env);
    guardians.push_back(guardian_a.clone());
    guardians.push_back(guardian_b.clone());
    guardians.push_back(guardian_c.clone());

    init_vault(&env, &client, &owner, &guardians, 2);

    let new_owner = Address::generate(&env);
    client.initiate_recovery(&guardian_a, &new_owner);
    client.approve_recovery(&guardian_b);

    env.ledger().with_mut(|l| {
        l.timestamp = 1_000_000;
    });

    // The third guardian, who did not approve, must not be able to execute.
    let result = client.try_execute_recovery(&guardian_c);
    assert_eq!(result, Err(Ok(VaultError::Unauthorized)));

    assert_eq!(client.get_owner(), owner);
}

/// Issue 1702: the recovery config change must not be applied when the
/// proposed guardian set is identical to the current one and the threshold is
/// unchanged, to prevent no-op churn.
#[test]
fn test_recovery_config_noop_change_rejected() {
    let (env, client, owner, guardian_a) = setup_env();
    let guardian_b = Address::generate(&env);
    let guardian_c = Address::generate(&env);

    let mut guardians = Vec::new(&env);
    guardians.push_back(guardian_a.clone());
    guardians.push_back(guardian_b.clone());
    guardians.push_back(guardian_c.clone());

    init_vault(&env, &client, &owner, &guardians, 2);

    let same_config = RecoveryConfig {
        guardians: guardians.clone(),
        threshold: 2,
        recovery_delay: 0,
    };

    let result = client.try_approve_recovery_config_change(&guardian_a, &same_config);
    assert_eq!(result, Err(Ok(VaultError::InvalidRecoveryConfig)));
}

/// Issue 1702: the recovery request must not be cancellable by a guardian who
/// is not part of the current guardian set.
#[test]
fn test_non_guardian_cannot_cancel_recovery() {
    let (env, client, owner, guardian_a) = setup_env();
    let guardian_b = Address::generate(&env);
    let guardian_c = Address::generate(&env);
    let outsider = Address::generate(&env);

    let mut guardians = Vec::new(&env);
    guardians.push_back(guardian_a.clone());
    guardians.push_back(guardian_b.clone());
    guardians.push_back(guardian_c.clone());

    init_vault(&env, &client, &owner, &guardians, 2);

    let new_owner = Address::generate(&env);
    client.initiate_recovery(&guardian_a, &new_owner);

    let result = client.try_cancel_recovery(&outsider);
    assert_eq!(result, Err(Ok(VaultError::Unauthorized)));

    let request: RecoveryRequest = client.get_recovery_request();
    assert_eq!(request.status, RecoveryStatus::Pending);
}

/// Issue 1702: the recovery config change must not be applied when the
/// proposed recovery delay exceeds the maximum allowed value.
#[test]
fn test_recovery_config_rejects_excessive_delay() {
    let (env, client, owner, guardian_a) = setup_env();
    let guardian_b = Address::generate(&env);
    let guardian_c = Address::generate(&env);

    let mut guardians = Vec::new(&env);
    guardians.push_back(guardian_a.clone());
    guardians.push_back(guardian_b.clone());
    guardians.push_back(guardian_c.clone());

    init_vault(&env, &client, &owner, &guardians, 2);

    let bad_config = RecoveryConfig {
        guardians: guardians.clone(),
        threshold: 2,
        recovery_delay: u64::MAX,
    };

    let result = client.try_approve_recovery_config_change(&guardian_a, &bad_config);
    assert_eq!(result, Err(Ok(VaultError::InvalidRecoveryConfig)));

    let config = client.get_recovery_config();
    assert_eq!(config.recovery_delay, 0);
}

/// Issue 1702: the recovery request must not be executable if the target
/// owner is the zero address.
#[test]
fn test_recovery_rejects_zero_address_target() {
    let (env, client, owner, guardian_a) = setup_env();
    let guardian_b = Address::generate(&env);
    let guardian_c = Address::generate(&env);

    let mut guardians = Vec::new(&env);
    guardians.push_back(guardian_a.clone());
    guardians.push_back(guardian_b.clone());
    guardians.push_back(guardian_c.clone());

    init_vault(&env, &client, &owner, &guardians, 2);

    let zero = Address::from_str(&env, "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF");
    let result = client.try_initiate_recovery(&guardian_a, &zero);
    assert_eq!(result, Err(Ok(VaultError::InvalidRecoveryTarget)));
}

/// Issue 1702: the recovery request must not be executable if the target
/// owner is the current owner.
#[test]
fn test_recovery_rejects_current_owner_target() {
    let (env, client, owner, guardian_a) = setup_env();
    let guardian_b = Address::generate(&env);
    let guardian_c = Address::generate(&env);

    let mut guardians = Vec::new(&env);
    guardians.push_back(guardian_a.clone());
    guardians.push_back(guardian_b.clone());
    guardians.push_back(guardian_c.clone());

    init_vault(&env, &client, &owner, &guardians, 2);

    let result = client.try_initiate_recovery(&guardian_a, &owner);
    assert_eq!(result, Err(Ok(VaultError::InvalidRecoveryTarget)));
}

/// Issue 1702: the recovery config change must not be applied when the
/// proposed guardian set contains the zero address.
#[test]
fn test_recovery_config_rejects_zero_address_guardian()