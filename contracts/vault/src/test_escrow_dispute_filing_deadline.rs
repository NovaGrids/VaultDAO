#![cfg(test)]

use soroban_sdk::{
    testutils::{Address as _, Ledger},
    token, vec, Address, Env, Vec,
};

use crate::{
    types::{InitConfig, Milestone, MilestoneStatus, VaultError},
    VaultContract, VaultContractClient,
};

fn create_token<'a>(env: &Env, admin: &Address) -> token::StellarAssetClient<'a> {
    let token_id = env.register_stellar_asset_contract_v2(admin.clone());
    token::StellarAssetClient::new(env, &token_id.address())
}

fn setup<'a>(
    env: &Env,
    dispute_deadline: u64,
) -> (VaultContractClient<'a>, Address, Address, Address, Address) {
    env.mock_all_auths();

    let admin = Address::generate(env);
    let depositor = Address::generate(env);
    let recipient = Address::generate(env);
    let arbiter = Address::generate(env);

    let token_admin = Address::generate(env);
    let token = create_token(env, &token_admin);
    token.mint(&depositor, &1_000_000);

    let contract_id = env.register(VaultContract, ());
    let client = VaultContractClient::new(env, &contract_id);

    let milestones: Vec<Milestone> = vec![
        env,
        Milestone {
            title: soroban_sdk::String::from_str(env, "Milestone 1"),
            description: soroban_sdk::String::from_str(env, "First milestone"),
            amount: 500_000,
            status: MilestoneStatus::Pending,
            deadline: env.ledger().timestamp() + 10_000,
            dispute_deadline,
        },
    ];

    let config = InitConfig {
        admin: admin.clone(),
        depositor: depositor.clone(),
        recipient: recipient.clone(),
        arbiter: arbiter.clone(),
        token: token.address.clone(),
        milestones,
        dispute_deadline,
    };

    client.initialize(&config);

    (client, admin, depositor, recipient, arbiter)
}

#[test]
fn test_dispute_filing_before_deadline_succeeds() {
    let env = Env::default();
    env.ledger().set_timestamp(1_000);

    let (client, _admin, _depositor, _recipient, arbiter) = setup(&env, 5_000);

    let milestone_id = 0u32;
    client.file_dispute(&arbiter, &milestone_id);

    let dispute = client.get_dispute(&milestone_id);
    assert!(dispute.is_some());
}

#[test]
fn test_dispute_filing_after_deadline_rejected() {
    let env = Env::default();
    env.ledger().set_timestamp(1_000);

    let (client, _admin, _depositor, _recipient, arbiter) = setup(&env, 5_000);

    // Advance past the dispute deadline.
    env.ledger().set_timestamp(5_001);

    let milestone_id = 0u32;
    let result = client.try_file_dispute(&arbiter, &milestone_id);

    assert_eq!(result, Err(Ok(VaultError::DisputeDeadlinePassed)));
}

#[test]
fn test_dispute_filing_at_exact_deadline_boundary() {
    let env = Env::default();
    env.ledger().set_timestamp(1_000);

    let (client, _admin, _depositor, _recipient, arbiter) = setup(&env, 5_000);

    // Exactly at the deadline should still be allowed.
    env.ledger().set_timestamp(5_000);

    let milestone_id = 0u32;
    let result = client.try_file_dispute(&arbiter, &milestone_id);

    assert!(result.is_ok());
}

#[test]
fn test_dispute_filing_one_second_past_deadline_rejected() {
    let env = Env::default();
    env.ledger().set_timestamp(1_000);

    let (client, _admin, _depositor, _recipient, arbiter) = setup(&env, 5_000);

    env.ledger().set_timestamp(5_001);

    let milestone_id = 0u32;
    let result = client.try_file_dispute(&arbiter, &milestone_id);

    assert_eq!(result, Err(Ok(VaultError::DisputeDeadlinePassed)));
}

#[test]
fn test_escrow_info_exposes_dispute_deadline() {
    let env = Env::default();
    env.ledger().set_timestamp(1_000);

    let (client, _admin, _depositor, _recipient, _arbiter) = setup(&env, 5_000);

    let info = client.get_escrow_info();
    assert_eq!(info.dispute_deadline, 5_000);
}

#[test]
fn test_dispute_deadline_zero_disables_filing() {
    let env = Env::default();
    env.ledger().set_timestamp(1_000);

    let (client, _admin, _depositor, _recipient, arbiter) = setup(&env, 0);

    let milestone_id = 0u32;
    let result = client.try_file_dispute(&arbiter, &milestone_id);

    assert_eq!(result, Err(Ok(VaultError::DisputeDeadlinePassed)));
}