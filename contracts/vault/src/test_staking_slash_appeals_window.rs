#![cfg(test)]

use soroban_sdk::{
    testutils::{Address as _, Ledger},
    Address, Env, Vec,
};

use crate::{
    staking::{StakingContract, StakingContractClient, SlashAppeal},
    storage::{DataKey, SlashRecord},
};

fn setup(env: &Env) -> (StakingContractClient<'_>, Address, Address, Address) {
    env.mock_all_auths();

    let contract_id = env.register_contract(None, StakingContract);
    let client = StakingContractClient::new(env, &contract_id);

    let admin = Address::generate(env);
    let staker = Address::generate(env);
    let validator = Address::generate(env);

    client.initialize(&admin);

    (client, admin, staker, validator)
}

fn stake_and_slash(
    env: &Env,
    client: &StakingContractClient<'_>,
    staker: &Address,
    validator: &Address,
    amount: i128,
    slash_amount: i128,
    appeal_window: u64,
) -> u64 {
    client.stake(staker, validator, &amount);

    let slash_id = client.slash(validator, &slash_amount, &appeal_window);

    // Advance the ledger so the slash is recorded and the appeal window opens.
    env.ledger().with_mut(|l| {
        l.timestamp += 1;
    });

    slash_id
}

#[test]
fn test_appeal_filed_before_window_closes_succeeds() {
    let env = Env::default();
    let (client, _admin, staker, validator) = setup(&env);

    let appeal_window = 1_000u64;
    let slash_id = stake_and_slash(&env, &client, &staker, &validator, 10_000, 1_000, appeal_window);

    // File the appeal strictly before the window closes.
    env.ledger().with_mut(|l| {
        l.timestamp += appeal_window - 1;
    });

    let reason = soroban_sdk::String::from_str(&env, "slash was incorrect");
    let appeal_id = client.appeal_slash(&staker, &slash_id, &reason);

    let appeal: SlashAppeal = client.get_slash_appeal(&appeal_id);
    assert_eq!(appeal.slash_id, slash_id);
    assert_eq!(appeal.appellant, staker);
    assert_eq!(appeal.reason, reason);
    assert!(!appeal.resolved);
}

#[test]
fn test_appeal_filed_at_window_close_succeeds() {
    let env = Env::default();
    let (client, _admin, staker, validator) = setup(&env);

    let appeal_window = 1_000u64;
    let slash_id = stake_and_slash(&env, &client, &staker, &validator, 10_000, 1_000, appeal_window);

    // File the appeal exactly at the moment the window closes.
    env.ledger().with_mut(|l| {
        l.timestamp += appeal_window;
    });

    let reason = soroban_sdk::String::from_str(&env, "boundary appeal");
    let appeal_id = client.appeal_slash(&staker, &slash_id, &reason);

    let appeal: SlashAppeal = client.get_slash_appeal(&appeal_id);
    assert_eq!(appeal.slash_id, slash_id);
    assert_eq!(appeal.appellant, staker);
    assert!(!appeal.resolved);
}

#[test]
#[should_panic]
fn test_appeal_filed_after_window_closes_panics() {
    let env = Env::default();
    let (client, _admin, staker, validator) = setup(&env);

    let appeal_window = 1_000u64;
    let slash_id = stake_and_slash(&env, &client, &staker, &validator, 10_000, 1_000, appeal_window);

    // Move past the appeal window.
    env.ledger().with_mut(|l| {
        l.timestamp += appeal_window + 1;
    });

    let reason = soroban_sdk::String::from_str(&env, "too late");
    client.appeal_slash(&staker, &slash_id, &reason);
}

#[test]
fn test_appeal_window_zero_disallows_appeals() {
    let env = Env::default();
    let (client, _admin, staker, validator) = setup(&env);

    let slash_id = stake_and_slash(&env, &client, &staker, &validator, 10_000, 1_000, 0);

    // With a zero-length window, any appeal after the slash is too late.
    env.ledger().with_mut(|l| {
        l.timestamp += 1;
    });

    let reason = soroban_sdk::String::from_str(&env, "no window");
    let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        client.appeal_slash(&staker, &slash_id, &reason);
    }));
    assert!(result.is_err());
}

#[test]
fn test_only_slashed_staker_can_appeal() {
    let env = Env::default();
    let (client, _admin, staker, validator) = setup(&env);

    let appeal_window = 1_000u64;
    let slash_id = stake_and_slash(&env, &client, &staker, &validator, 10_000, 1_000, appeal_window);

    let other = Address::generate(&env);
    let reason = soroban_sdk::String::from_str(&env, "not my slash");

    let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        client.appeal_slash(&other, &slash_id, &reason);
    }));
    assert!(result.is_err());
}

#[test]
fn test_appeal_cannot_be_filed_twice() {
    let env = Env::default();
    let (client, _admin, staker, validator) = setup(&env);

    let appeal_window = 1_000u64;
    let slash_id = stake_and_slash(&env, &client, &staker, &validator, 10_000, 1_000, appeal_window);

    let reason = soroban_sdk::String::from_str(&env, "first appeal");
    client.appeal_slash(&staker, &slash_id, &reason);

    let second_reason = soroban_sdk::String::from_str(&env, "second appeal");
    let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        client.appeal_slash(&staker, &slash_id, &second_reason);
    }));
    assert!(result.is_err());
}

#[test]
fn test_appeal_resolution_restores_slashed_stake() {
    let env = Env::default();
    let (client, admin, staker, validator) = setup(&env);

    let appeal_window = 1_000u64;
    let stake_amount = 10_000i128;
    let slash_amount = 1_000i128;
    let slash_id = stake_and_slash(
        &env,
        &client,
        &staker,
        &validator,
        stake_amount,
        slash_amount,
        appeal_window,
    );

    let reason = soroban_sdk::String::from_str(&env, "wrongful slash");
    let appeal_id = client.appeal_slash(&staker, &slash_id, &reason);

    // Admin upholds the appeal within the window.
    env.ledger().with_mut(|l| {
        l.timestamp += appeal_window / 2;
    });
    client.resolve_slash_appeal(&admin, &appeal_id, &true);

    let appeal: SlashAppeal = client.get_slash_appeal(&appeal_id);
    assert!(appeal.resolved);

    let record: SlashRecord = client.get_slash(&slash_id);
    assert!(!record.applied);

    let balance = client.get_stake(&staker, &validator);
    assert_eq!(balance, stake_amount);
}

#[test]
fn test_appeal_rejection_keeps_slash_applied() {
    let env = Env::default();
    let (client, admin, staker, validator) = setup(&env);

    let appeal_window = 1_000u64;
    let stake_amount = 10_000i128;
    let slash_amount = 1_000i128;
    let slash_id = stake_and_slash(
        &env,
        &client,
        &staker,
        &validator,
        stake_amount,
        slash_amount,
        appeal_window,
    );

    let reason = soroban_sdk::String::from_str(&env, "unjustified");
    let appeal_id = client.appeal_slash(&staker, &slash_id, &reason);

    client.resolve_slash_appeal(&admin, &appeal_id, &false);

    let appeal: SlashAppeal = client.get_slash_appeal(&appeal_id);
    assert!(appeal.resolved);

    let record: SlashRecord = client.get_slash(&slash_id);
    assert!(record.applied);

    let balance = client.get_stake(&staker, &validator);
    assert_eq!(balance, stake_amount - slash_amount);
}

#[test]
fn test_multiple_appeals_within_window_are_independent() {
    let env = Env::default();
    let (client, _admin, staker, validator) = setup(&env);

    let appeal_window = 1_000u64;
    let slash_id_a = stake_and_slash(&env, &client, &staker, &validator, 10_000, 1_000, appeal_window);
    let slash_id_b = client.slash(&validator, &500, &appeal_window);

    let reason_a = soroban_sdk::String::from_str(&env, "appeal a");
    let reason_b = soroban_sdk::String::from_str(&env, "appeal b");

    let appeal_a = client.appeal_slash(&staker, &slash_id_a, &reason_a);
    let appeal_b = client.appeal_slash(&staker, &slash_id_b, &reason_b);

    assert_ne!(appeal_a, appeal_b);

    let stored_a: SlashAppeal = client.get_slash_appeal(&appeal_a);
    let stored_b: SlashAppeal = client.get_slash_appeal(&appeal_b);

    assert_eq!(stored_a.slash_id, slash_id_a);
    assert_eq!(stored_b.slash_id, slash_id_b);
}

#[test]
fn test_appeals_list_tracks_filed_appeals() {
    let env = Env::default();
    let (client, _admin, staker, validator) = setup(&env);

    let appeal_window = 1_000u64;
    let slash_id = stake_and_slash(&env, &client, &staker, &validator, 10_000, 1_000, appeal_window);

    let reason = soroban_sdk::String::from_str(&env, "listed appeal");
    let appeal_id = client.appeal_slash(&staker, &slash_id, &reason);

    let appeals: Vec<u64> = client.get_slash_appeals(&slash_id);
    assert_eq!(appeals.len(), 1);
    assert_eq!(appeals.get(0).unwrap(), appeal_id);
}