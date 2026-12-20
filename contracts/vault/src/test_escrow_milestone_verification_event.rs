#![cfg(test)]

use soroban_sdk::{
    testutils::{Address as _, Events},
    Address, BytesN, Env, IntoVal, Symbol, TryFromVal, Val, Vec,
};

use crate::{
    escrow::{Escrow, EscrowClient, EscrowStatus, Milestone, MilestoneStatus},
    types::Error,
};

fn setup() -> (Env, EscrowClient<'static>, Address, Address, Address) {
    let env = Env::default();
    env.mock_all_auths();

    let contract_id = env.register(Escrow, ());
    let client = EscrowClient::new(&env, &contract_id);

    let depositor = Address::generate(&env);
    let recipient = Address::generate(&env);
    let verifier = Address::generate(&env);

    (env, client, depositor, recipient, verifier)
}

fn create_escrow_with_milestones(
    env: &Env,
    client: &EscrowClient,
    depositor: &Address,
    recipient: &Address,
    verifier: &Address,
    count: u32,
) -> u64 {
    let mut milestones = Vec::new(env);
    for i in 0..count {
        milestones.push_back(Milestone {
            id: i,
            title: Symbol::new(env, "milestone"),
            description: Symbol::new(env, "desc"),
            amount: 100,
            status: MilestoneStatus::Pending,
            evidence: BytesN::from_array(env, &[0u8; 32]),
        });
    }

    let escrow_id = client.create_escrow(
        depositor,
        recipient,
        verifier,
        &1000,
        &milestones,
        &EscrowStatus::Active,
    );

    escrow_id
}

fn find_milestone_verified_event(
    env: &Env,
    contract_id: &Address,
    escrow_id: u64,
    milestone_id: u32,
) -> Option<(Vec<Val>, Val)> {
    let events = env.events().all();
    let expected_topic0: Val = Symbol::new(env, "milestone_verified").into_val(env);
    let expected_topic1: Val = escrow_id.into_val(env);
    let expected_topic2: Val = milestone_id.into_val(env);

    for event in events.iter() {
        let (emitter, topics, data) = event;
        if emitter != *contract_id {
            continue;
        }
        if topics.len() != 3 {
            continue;
        }
        if topics.get(0).unwrap() == expected_topic0
            && topics.get(1).unwrap() == expected_topic1
            && topics.get(2).unwrap() == expected_topic2
        {
            return Some((topics, data));
        }
    }
    None
}

#[test]
fn test_milestone_verification_event_topics_and_data() {
    let (env, client, depositor, recipient, verifier) = setup();
    let contract_id = client.address.clone();

    let escrow_id = create_escrow_with_milestones(
        &env, &client, &depositor, &recipient, &verifier, 1,
    );

    let ledger_before = env.ledger().sequence();
    client.verify_milestone(&escrow_id, &0, &verifier);
    let ledger_after = env.ledger().sequence();

    let (topics, data) = find_milestone_verified_event(&env, &contract_id, escrow_id, 0)
        .expect("milestone_verified event should be emitted");

    // Topics: ["milestone_verified", escrow_id, milestone_id]
    assert_eq!(
        topics.get(0).unwrap(),
        Symbol::new(&env, "milestone_verified").into_val(&env)
    );
    assert_eq!(topics.get(1).unwrap(), escrow_id.into_val(&env));
    assert_eq!(topics.get(2).unwrap(), 0u32.into_val(&env));

    // Data: (verifier, completion_ledger)
    let data_vec: Vec<Val> = Vec::try_from_val(&env, &data)
        .expect("event data should be a Vec<Val>");
    assert_eq!(data_vec.len(), 2);
    assert_eq!(data_vec.get(0).unwrap(), verifier.into_val(&env));

    let completion_ledger: u32 = u32::try_from_val(&env, &data_vec.get(1).unwrap())
        .expect("completion ledger should be u32");
    assert!(
        completion_ledger >= ledger_before && completion_ledger <= ledger_after,
        "completion ledger should be within the verification ledger range"
    );
}

#[test]
fn test_multiple_milestones_emit_distinct_events() {
    let (env, client, depositor, recipient, verifier) = setup();
    let contract_id = client.address.clone();

    let escrow_id = create_escrow_with_milestones(
        &env, &client, &depositor, &recipient, &verifier, 3,
    );

    client.verify_milestone(&escrow_id, &0, &verifier);
    client.verify_milestone(&escrow_id, &1, &verifier);
    client.verify_milestone(&escrow_id, &2, &verifier);

    for milestone_id in 0u32..3u32 {
        let (topics, data) =
            find_milestone_verified_event(&env, &contract_id, escrow_id, milestone_id)
                .unwrap_or_else(|| {
                    panic!("event for milestone {} should be emitted", milestone_id)
                });

        assert_eq!(
            topics.get(0).unwrap(),
            Symbol::new(&env, "milestone_verified").into_val(&env)
        );
        assert_eq!(topics.get(1).unwrap(), escrow_id.into_val(&env));
        assert_eq!(topics.get(2).unwrap(), milestone_id.into_val(&env));

        let data_vec: Vec<Val> = Vec::try_from_val(&env, &data).unwrap();
        assert_eq!(data_vec.get(0).unwrap(), verifier.into_val(&env));
        let _completion_ledger: u32 =
            u32::try_from_val(&env, &data_vec.get(1).unwrap()).unwrap();
    }
}

#[test]
fn test_non_verifier_cannot_verify_milestone() {
    let (env, client, depositor, recipient, verifier) = setup();
    let contract_id = client.address.clone();

    let escrow_id = create_escrow_with_milestones(
        &env, &client, &depositor, &recipient, &verifier, 1,
    );

    let attacker = Address::generate(&env);
    let result = client.try_verify_milestone(&escrow_id, &0, &attacker);

    assert_eq!(result, Err(Ok(Error::Unauthorized)));

    // No milestone_verified event should be emitted for the rejected call.
    assert!(
        find_milestone_verified_event(&env, &contract_id, escrow_id, 0).is_none(),
        "rejected verification must not emit a milestone_verified event"
    );
}