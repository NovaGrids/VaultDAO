//! Tests for insurance premium collection on proposal execution.
//!
//! These tests exercise the current `InsuranceConfig` and insurance client API,
//! verifying that premiums are collected at the configured basis points when a
//! proposal executes, that no premium is collected when insurance is disabled,
//! that premiums accumulate across multiple executions, and that the
//! premium-collected event is emitted.

use soroban_sdk::{testutils::Address as _, Address, Env, Vec};

use crate::insurance::{InsuranceConfig, InsuranceError};
use crate::test_utils::{create_test_vault, deposit_to_vault, setup_token};
use crate::{VaultContract, VaultContractClient};

/// Helper: configure insurance on the vault with the given premium basis points.
fn configure_insurance(env: &Env, client: &VaultContractClient, premium_bps: u32) {
    let config = InsuranceConfig {
        enabled: true,
        premium_bps,
        max_coverage_bps: 5_000,
        claim_delay: 0,
    };
    client.set_insurance_config(&config);
}

/// Helper: create a proposal and execute it, returning the proposal id.
fn create_and_execute_proposal(
    env: &Env,
    client: &VaultContractClient,
    proposer: &Address,
    amount: i128,
) -> u64 {
    let proposal_id = client.create_proposal(proposer, &amount);
    client.execute_proposal(proposer, &proposal_id);
    proposal_id
}

#[test]
fn test_premium_collected_at_100_bps() {
    let env = Env::default();
    env.mock_all_auths();

    let (vault, client) = create_test_vault(&env);
    let token = setup_token(&env, &vault);
    let proposer = Address::generate(&env);

    deposit_to_vault(&env, &client, &token, &proposer, 10_000);

    configure_insurance(&env, &client, 100);

    let amount = 1_000i128;
    create_and_execute_proposal(&env, &client, &proposer, amount);

    // 100 bps of 1_000 = 10
    let expected_premium = amount * 100 / 10_000;
    assert_eq!(client.get_insurance_premium_collected(), expected_premium);
}

#[test]
fn test_premium_collected_at_250_bps() {
    let env = Env::default();
    env.mock_all_auths();

    let (vault, client) = create_test_vault(&env);
    let token = setup_token(&env, &vault);
    let proposer = Address::generate(&env);

    deposit_to_vault(&env, &client, &token, &proposer, 10_000);

    configure_insurance(&env, &client, 250);

    let amount = 2_000i128;
    create_and_execute_proposal(&env, &client, &proposer, amount);

    // 250 bps of 2_000 = 50
    let expected_premium = amount * 250 / 10_000;
    assert_eq!(client.get_insurance_premium_collected(), expected_premium);
}

#[test]
fn test_zero_premium_when_insurance_disabled() {
    let env = Env::default();
    env.mock_all_auths();

    let (vault, client) = create_test_vault(&env);
    let token = setup_token(&env, &vault);
    let proposer = Address::generate(&env);

    deposit_to_vault(&env, &client, &token, &proposer, 10_000);

    // Insurance disabled by default / explicitly disabled.
    let config = InsuranceConfig {
        enabled: false,
        premium_bps: 250,
        max_coverage_bps: 5_000,
        claim_delay: 0,
    };
    client.set_insurance_config(&config);

    let amount = 1_000i128;
    create_and_execute_proposal(&env, &client, &proposer, amount);

    assert_eq!(client.get_insurance_premium_collected(), 0);
}

#[test]
fn test_premium_accumulates_across_multiple_executions() {
    let env = Env::default();
    env.mock_all_auths();

    let (vault, client) = create_test_vault(&env);
    let token = setup_token(&env, &vault);
    let proposer = Address::generate(&env);

    deposit_to_vault(&env, &client, &token, &proposer, 100_000);

    configure_insurance(&env, &client, 100);

    let amounts: Vec<i128> = Vec::from_array(&env, [1_000, 2_000, 3_000]);
    let mut expected_total = 0i128;

    for amount in amounts.iter() {
        create_and_execute_proposal(&env, &client, &proposer, amount);
        expected_total += amount * 100 / 10_000;
    }

    assert_eq!(client.get_insurance_premium_collected(), expected_total);
}

#[test]
fn test_premium_collected_event_emitted() {
    let env = Env::default();
    env.mock_all_auths();

    let (vault, client) = create_test_vault(&env);
    let token = setup_token(&env, &vault);
    let proposer = Address::generate(&env);

    deposit_to_vault(&env, &client, &token, &proposer, 10_000);

    configure_insurance(&env, &client, 100);

    let amount = 1_000i128;
    let proposal_id = create_and_execute_proposal(&env, &client, &proposer, amount);

    let expected_premium = amount * 100 / 10_000;

    let events = env.events().all();
    let mut found = false;
    for event in events.iter() {
        let (_contract, topics, data) = event;
        // The premium-collected event carries the proposal id and premium amount.
        if topics.len() >= 1 {
            let topic = topics.get(0).unwrap();
            if topic == soroban_sdk::Symbol::new(&env, "premium_collected").into_val(&env) {
                let (event_proposal_id, event_premium): (u64, i128) =
                    soroban_sdk::FromVal::from_val(&env, &data);
                if event_proposal_id == proposal_id && event_premium == expected_premium {
                    found = true;
                    break;
                }
            }
        }
    }
    assert!(found, "premium_collected event was not emitted");
}

#[test]
fn test_premium_not_collected_when_insurance_disabled_after_enable() {
    let env = Env::default();
    env.mock_all_auths();

    let (vault, client) = create_test_vault(&env);
    let token = setup_token(&env, &vault);
    let proposer = Address::generate(&env);

    deposit_to_vault(&env, &client, &token, &proposer, 10_000);

    configure_insurance(&env, &client, 100);
    create_and_execute_proposal(&env, &client, &proposer, 1_000);
    let after_first = client.get_insurance_premium_collected();
    assert_eq!(after_first, 10);

    // Disable insurance; further executions should not add premium.
    let config = InsuranceConfig {
        enabled: false,
        premium_bps: 100,
        max_coverage_bps: 5_000,
        claim_delay: 0,
    };
    client.set_insurance_config(&config);
    create_and_execute_proposal(&env, &client, &proposer, 1_000);

    assert_eq!(client.get_insurance_premium_collected(), after_first);
}

#[test]
fn test_invalid_premium_bps_rejected() {
    let env = Env::default();
    env.mock_all_auths();

    let (_vault, client) = create_test_vault(&env);

    let config = InsuranceConfig {
        enabled: true,
        premium_bps: 10_001,
        max_coverage_bps: 5_000,
        claim_delay: 0,
    };
    let result = client.try_set_insurance_config(&config);
    assert_eq!(result, Err(Ok(InsuranceError::InvalidConfig)));
}