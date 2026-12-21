#![cfg(test)]

use soroban_sdk::{
    testutils::{Address as _, Ledger},
    Address, Env, String, Vec,
};

use crate::{
    errors::VaultError,
    types::{InitConfig, ProposalStatus},
    VaultContract, VaultContractClient,
};

fn setup(env: &Env) -> (VaultContractClient<'_>, Address, Address, Address) {
    env.mock_all_auths();

    let admin = Address::generate(env);
    let proposer = Address::generate(env);
    let voter = Address::generate(env);

    let contract_id = env.register_contract(None, VaultContract);
    let client = VaultContractClient::new(env, &contract_id);

    let config = InitConfig {
        admin: admin.clone(),
        threshold: 2,
        voting_period: 100,
        timelock: 0,
        min_amount: 0,
        max_amount: 1_000_000,
        proposers: Vec::from_array(env, [proposer.clone()]),
        voters: Vec::from_array(env, [voter.clone()]),
    };

    client.initialize(&config);

    (client, admin, proposer, voter)
}

fn make_proposal(
    env: &Env,
    client: &VaultContractClient<'_>,
    proposer: &Address,
    recipient: &Address,
    amount: i128,
    memo: &str,
) -> u64 {
    client.propose(
        proposer,
        recipient,
        &amount,
        &String::from_str(env, memo),
    )
}

fn approve(
    env: &Env,
    client: &VaultContractClient<'_>,
    voter: &Address,
    proposal_id: u64,
) {
    client.approve(voter, &proposal_id);
}

#[test]
fn test_only_proposer_can_amend() {
    let env = Env::default();
    let (client, _admin, proposer, voter) = setup(&env);

    let recipient = Address::generate(&env);
    let new_recipient = Address::generate(&env);

    let proposal_id = make_proposal(&env, &client, &proposer, &recipient, 100, "initial");

    // Non-proposer attempt must fail with Unauthorized.
    let result = client.try_amend_proposal(
        &voter,
        &proposal_id,
        &new_recipient,
        &200,
        &String::from_str(&env, "amended"),
        &String::from_str(&env, "not the proposer"),
    );

    assert_eq!(result, Err(Ok(VaultError::Unauthorized)));

    // Proposal must remain unchanged.
    let proposal = client.get_proposal(&proposal_id);
    assert_eq!(proposal.recipient, recipient);
    assert_eq!(proposal.amount, 100);

    // Proposer can amend.
    client.amend_proposal(
        &proposer,
        &proposal_id,
        &new_recipient,
        &200,
        &String::from_str(&env, "amended"),
        &String::from_str(&env, "proposer amendment"),
    );

    let proposal = client.get_proposal(&proposal_id);
    assert_eq!(proposal.recipient, new_recipient);
    assert_eq!(proposal.amount, 200);
}

#[test]
fn test_amendment_resets_existing_approvals() {
    let env = Env::default();
    let (client, _admin, proposer, voter) = setup(&env);

    let recipient = Address::generate(&env);
    let new_recipient = Address::generate(&env);

    let proposal_id = make_proposal(&env, &client, &proposer, &recipient, 100, "initial");

    // Record an approval before amending.
    approve(&env, &client, &voter, proposal_id);
    assert_eq!(client.get_approval_count(&proposal_id), 1);

    // Amend the proposal.
    client.amend_proposal(
        &proposer,
        &proposal_id,
        &new_recipient,
        &250,
        &String::from_str(&env, "amended"),
        &String::from_str(&env, "reset approvals"),
    );

    // Approvals must be cleared after the amendment.
    assert_eq!(client.get_approval_count(&proposal_id), 0);

    // Proposal must still be pending and threshold must be re-reached.
    let proposal = client.get_proposal(&proposal_id);
    assert_eq!(proposal.status, ProposalStatus::Pending);

    // Re-approval is required to reach threshold again.
    approve(&env, &client, &voter, proposal_id);
    assert_eq!(client.get_approval_count(&proposal_id), 1);
}

#[test]
fn test_amendment_invalidates_votes_and_requires_reapproval() {
    let env = Env::default();
    let (client, _admin, proposer, voter) = setup(&env);

    let recipient = Address::generate(&env);
    let new_recipient = Address::generate(&env);

    let proposal_id = make_proposal(&env, &client, &proposer, &recipient, 100, "initial");

    approve(&env, &client, &voter, proposal_id);
    assert!(client.has_approved(&proposal_id, &voter));

    client.amend_proposal(
        &proposer,
        &proposal_id,
        &new_recipient,
        &300,
        &String::from_str(&env, "amended"),
        &String::from_str(&env, "invalidate votes"),
    );

    // Previous vote must no longer count.
    assert!(!client.has_approved(&proposal_id, &voter));
    assert_eq!(client.get_approval_count(&proposal_id), 0);

    // Threshold must be re-reached before execution is possible.
    let exec_result = client.try_execute(&proposer, &proposal_id);
    assert!(exec_result.is_err());
}

#[test]
fn test_cannot_amend_executed_proposal() {
    let env = Env::default();
    let (client, _admin, proposer, voter) = setup(&env);

    let recipient = Address::generate(&env);
    let new_recipient = Address::generate(&env);

    let proposal_id = make_proposal(&env, &client, &proposer, &recipient, 100, "initial");

    approve(&env, &client, &voter, proposal_id);
    client.execute(&proposer, &proposal_id);

    let proposal = client.get_proposal(&proposal_id);
    assert_eq!(proposal.status, ProposalStatus::Executed);

    let result = client.try_amend_proposal(
        &proposer,
        &proposal_id,
        &new_recipient,
        &200,
        &String::from_str(&env, "amended"),
        &String::from_str(&env, "too late"),
    );

    assert!(result.is_err());
}

#[test]
fn test_cannot_amend_expired_proposal() {
    let env = Env::default();
    let (client, _admin, proposer, _voter) = setup(&env);

    let recipient = Address::generate(&env);
    let new_recipient = Address::generate(&env);

    let proposal_id = make_proposal(&env, &client, &proposer, &recipient, 100, "initial");

    // Advance ledger past the voting period so the proposal expires.
    env.ledger().with_mut(|li| {
        li.sequence_number += 1_000;
    });

    let result = client.try_amend_proposal(
        &proposer,
        &proposal_id,
        &new_recipient,
        &200,
        &String::from_str(&env, "amended"),
        &String::from_str(&env, "expired"),
    );

    assert!(result.is_err());
}

#[test]
fn test_amendment_audit_trail_records_before_and_after() {
    let env = Env::default();
    let (client, _admin, proposer, _voter) = setup(&env);

    let recipient = Address::generate(&env);
    let new_recipient = Address::generate(&env);

    let proposal_id = make_proposal(&env, &client, &proposer, &recipient, 100, "initial");

    client.amend_proposal(
        &proposer,
        &proposal_id,
        &new_recipient,
        &500,
        &String::from_str(&env, "amended"),
        &String::from_str(&env, "audit trail"),
    );

    let trail = client.get_amendment_history(&proposal_id);
    assert_eq!(trail.len(), 1);

    let record = trail.get(0).unwrap();
    assert_eq!(record.proposal_id, proposal_id);
    assert_eq!(record.amended_by, proposer);
    assert_eq!(record.old_recipient, recipient);
    assert_eq!(record.new_recipient, new_recipient);
    assert_eq!(record.old_amount, 100);
    assert_eq!(record.new_amount, 500);
    assert_eq!(record.reason, String::from_str(&env, "audit trail"));
}