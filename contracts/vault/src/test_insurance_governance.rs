#![cfg(test)]

use soroban_sdk::{testutils::Address as _, Address, Env, Vec};

use crate::insurance::{
    ClaimStatus, InsuranceConfig, InsuranceError, InsurancePool, InsurancePoolClient,
};

fn setup(env: &Env) -> (InsurancePoolClient<'_>, Address, Address, Address) {
    env.mock_all_auths();

    let admin = Address::generate(env);
    let proposer = Address::generate(env);
    let voter = Address::generate(env);

    let contract_id = env.register(InsurancePool, ());
    let client = InsurancePoolClient::new(env, &contract_id);

    let config = InsuranceConfig {
        admin: admin.clone(),
        min_claim_amount: 100,
        max_claim_amount: 10_000,
        voting_period: 1_000,
        min_voting_period: 100,
        approval_threshold: 5_000, // 50%
        bond_amount: 500,
        slash_bps: 10_000,
    };

    client.initialize(&config);

    (client, admin, proposer, voter)
}

#[test]
fn test_claim_submission() {
    let env = Env::default();
    let (client, _admin, proposer, _voter) = setup(&env);

    let claim_id = client.submit_claim(&proposer, &1_000, &500);

    let claim = client.get_claim(&claim_id);
    assert_eq!(claim.proposer, proposer);
    assert_eq!(claim.amount, 1_000);
    assert_eq!(claim.bond, 500);
    assert_eq!(claim.status, ClaimStatus::Voting);
}

#[test]
fn test_claim_deadline_too_short_rejected() {
    let env = Env::default();
    let (client, _admin, proposer, _voter) = setup(&env);

    // Voting period below the configured minimum must be rejected.
    let result = client.try_submit_claim_with_deadline(&proposer, &1_000, &500, &50);
    assert_eq!(result, Err(Ok(InsuranceError::VotingPeriodTooShort)));
}

#[test]
fn test_self_vote_blocked() {
    let env = Env::default();
    let (client, _admin, proposer, _voter) = setup(&env);

    let claim_id = client.submit_claim(&proposer, &1_000, &500);

    // The proposer must not be able to vote on their own claim.
    let result = client.try_vote(&proposer, &claim_id, &true);
    assert_eq!(result, Err(Ok(InsuranceError::SelfVoteNotAllowed)));
}

#[test]
fn test_majority_approval_requires_explicit_close() {
    let env = Env::default();
    let (client, _admin, proposer, voter) = setup(&env);

    let claim_id = client.submit_claim(&proposer, &1_000, &500);

    client.vote(&voter, &claim_id, &true);

    // Voting has not been closed yet, so the claim is still in Voting status.
    let claim = client.get_claim(&claim_id);
    assert_eq!(claim.status, ClaimStatus::Voting);

    // Explicitly close the voting period.
    client.close_insurance_claim_voting(&claim_id);

    let claim = client.get_claim(&claim_id);
    assert_eq!(claim.status, ClaimStatus::Approved);
}

#[test]
fn test_majority_rejection_slashes_bond() {
    let env = Env::default();
    let (client, _admin, proposer, voter) = setup(&env);

    let claim_id = client.submit_claim(&proposer, &1_000, &500);

    client.vote(&voter, &claim_id, &false);
    client.close_insurance_claim_voting(&claim_id);

    let claim = client.get_claim(&claim_id);
    assert_eq!(claim.status, ClaimStatus::Rejected);
    // Bond is slashed on rejection.
    assert_eq!(claim.bond, 0);
}

#[test]
fn test_double_vote_blocked() {
    let env = Env::default();
    let (client, _admin, proposer, voter) = setup(&env);

    let claim_id = client.submit_claim(&proposer, &1_000, &500);

    client.vote(&voter, &claim_id, &true);

    // A second vote from the same address must be rejected.
    let result = client.try_vote(&voter, &claim_id, &true);
    assert_eq!(result, Err(Ok(InsuranceError::AlreadyVoted)));
}

#[test]
fn test_proposer_self_claim_denied() {
    let env = Env::default();
    let (client, _admin, proposer, voter) = setup(&env);

    let claim_id = client.submit_claim(&proposer, &1_000, &500);

    client.vote(&voter, &claim_id, &true);
    client.close_insurance_claim_voting(&claim_id);

    // The proposer cannot claim insurance on their own proposal.
    let result = client.try_claim_insurance(&proposer, &claim_id);
    assert_eq!(result, Err(Ok(InsuranceError::ClaimSelfFiled)));
}