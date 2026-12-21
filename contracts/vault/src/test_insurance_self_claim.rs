//! Tests for self-claim denial in the insurance module.
//!
//! A proposer must not be able to file an insurance claim on their own
//! proposal. Other signers are allowed to file claims on that proposal, and
//! the self-filed rejection applies only to the original proposer.

use soroban_sdk::{testutils::Address as _, Address, Env, Vec};

use crate::insurance::{
    ClaimStatus, InsuranceConfig, InsuranceError, InsuranceModule, InsurancePool,
};

fn setup(env: &Env) -> (Address, Address, Address, InsuranceConfig) {
    let admin = Address::generate(env);
    let proposer = Address::generate(env);
    let other = Address::generate(env);

    let config = InsuranceConfig {
        admin: admin.clone(),
        min_premium: 100,
        max_coverage: 10_000,
        claim_window: 1_000,
        premium_rate_bps: 500,
        enabled: true,
    };

    (admin, proposer, other, config)
}

#[test]
fn proposer_cannot_file_claim_on_own_proposal() {
    let env = Env::default();
    env.mock_all_auths();

    let (admin, proposer, _other, config) = setup(&env);
    let module = InsuranceModule::new(&env, config);
    let pool = InsurancePool::new(&env, admin.clone());

    let proposal_id = 1u64;
    module.register_proposal(&env, proposal_id, &proposer);

    let result = module.submit_insurance_claim(&env, &pool, proposal_id, &proposer);

    assert_eq!(result, Err(InsuranceError::ClaimSelfFiled));
    assert_eq!(module.claim_status(&env, proposal_id), ClaimStatus::None);
}

#[test]
fn different_signer_can_file_claim_on_proposal() {
    let env = Env::default();
    env.mock_all_auths();

    let (admin, proposer, other, config) = setup(&env);
    let module = InsuranceModule::new(&env, config);
    let pool = InsurancePool::new(&env, admin.clone());

    let proposal_id = 2u64;
    module.register_proposal(&env, proposal_id, &proposer);

    let result = module.submit_insurance_claim(&env, &pool, proposal_id, &other);

    assert!(result.is_ok());
    assert_eq!(module.claim_status(&env, proposal_id), ClaimStatus::Pending);
}

#[test]
fn self_filed_rejection_applies_only_to_original_proposer() {
    let env = Env::default();
    env.mock_all_auths();

    let (admin, proposer, other, config) = setup(&env);
    let module = InsuranceModule::new(&env, config);
    let pool = InsurancePool::new(&env, admin.clone());

    let proposal_id = 3u64;
    module.register_proposal(&env, proposal_id, &proposer);

    // The original proposer is rejected.
    let self_result = module.submit_insurance_claim(&env, &pool, proposal_id, &proposer);
    assert_eq!(self_result, Err(InsuranceError::ClaimSelfFiled));

    // A different signer is still allowed to file the claim.
    let other_result = module.submit_insurance_claim(&env, &pool, proposal_id, &other);
    assert!(other_result.is_ok());
    assert_eq!(module.claim_status(&env, proposal_id), ClaimStatus::Pending);
}

#[test]
fn self_claim_rejection_does_not_affect_unrelated_proposals() {
    let env = Env::default();
    env.mock_all_auths();

    let (admin, proposer, other, config) = setup(&env);
    let module = InsuranceModule::new(&env, config);
    let pool = InsurancePool::new(&env, admin.clone());

    let first = 4u64;
    let second = 5u64;
    module.register_proposal(&env, first, &proposer);
    module.register_proposal(&env, second, &other);

    // Proposer cannot claim on their own proposal.
    assert_eq!(
        module.submit_insurance_claim(&env, &pool, first, &proposer),
        Err(InsuranceError::ClaimSelfFiled)
    );

    // The same signer can claim on a proposal they did not propose.
    assert!(module
        .submit_insurance_claim(&env, &pool, second, &proposer)
        .is_ok());
    assert_eq!(module.claim_status(&env, second), ClaimStatus::Pending);
}

#[test]
fn self_claim_rejection_returns_no_claim_record() {
    let env = Env::default();
    env.mock_all_auths();

    let (admin, proposer, _other, config) = setup(&env);
    let module = InsuranceModule::new(&env, config);
    let pool = InsurancePool::new(&env, admin.clone());

    let proposal_id = 6u64;
    module.register_proposal(&env, proposal_id, &proposer);

    let _ = module.submit_insurance_claim(&env, &pool, proposal_id, &proposer);

    let claims: Vec<u64> = module.claims_for(&env, &proposer);
    assert!(claims.is_empty());
}