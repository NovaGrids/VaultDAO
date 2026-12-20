#![cfg(test)]

use crate::{
    recurring::{RecurringPayment, RecurringPaymentStatus},
    storage::{DataKey, RecurringPayment as StoredRecurringPayment},
    test_utils::{create_token_contract, setup_test_env},
    VaultContract, VaultContractClient,
};
use soroban_sdk::{testutils::Address as _, Address, Env, Vec};

#[test]
fn test_treasurer_pause_recurring_payment() {
    let env = Env::default();
    env.mock_all_auths();

    let (client, admin, treasurer, _, _) = setup_test_env(&env);
    let token = create_token_contract(&env, &admin);

    let recipient = Address::generate(&env);
    let amount = 1_000_000i128;

    // Fund the vault
    client.deposit(&admin, &token.address, &amount);

    // Create a recurring payment
    let payment_id = client.create_recurring_payment(
        &treasurer,
        &recipient,
        &token.address,
        &100_000i128,
        &10u64,
        &100u64,
    );

    // Verify payment is active
    let payment = client.get_recurring_payment(&payment_id);
    assert_eq!(payment.status, RecurringPaymentStatus::Active);

    // Treasurer pauses the recurring payment
    client.pause_recurring_payment(&treasurer, &payment_id);

    // Verify payment is paused
    let payment = client.get_recurring_payment(&payment_id);
    assert_eq!(payment.status, RecurringPaymentStatus::Paused);

    // Attempting to execute while paused should fail
    let result = client.try_execute_recurring_payment(&payment_id);
    assert!(result.is_err());

    // Treasurer resumes the recurring payment
    client.resume_recurring_payment(&treasurer, &payment_id);

    // Verify payment is active again
    let payment = client.get_recurring_payment(&payment_id);
    assert_eq!(payment.status, RecurringPaymentStatus::Active);
}

#[test]
fn test_treasurer_pause_all_recurring_payments() {
    let env = Env::default();
    env.mock_all_auths();

    let (client, admin, treasurer, _, _) = setup_test_env(&env);
    let token = create_token_contract(&env, &admin);

    let recipient_a = Address::generate(&env);
    let recipient_b = Address::generate(&env);
    let amount = 1_000_000i128;

    client.deposit(&admin, &token.address, &amount);

    let payment_a = client.create_recurring_payment(
        &treasurer,
        &recipient_a,
        &token.address,
        &100_000i128,
        &10u64,
        &100u64,
    );
    let payment_b = client.create_recurring_payment(
        &treasurer,
        &recipient_b,
        &token.address,
        &50_000i128,
        &10u64,
        &100u64,
    );

    // Pause all recurring payments
    client.pause_all_recurring_payments(&treasurer);

    let payment = client.get_recurring_payment(&payment_a);
    assert_eq!(payment.status, RecurringPaymentStatus::Paused);

    let payment = client.get_recurring_payment(&payment_b);
    assert_eq!(payment.status, RecurringPaymentStatus::Paused);

    // Resume all recurring payments
    client.resume_all_recurring_payments(&treasurer);

    let payment = client.get_recurring_payment(&payment_a);
    assert_eq!(payment.status, RecurringPaymentStatus::Active);

    let payment = client.get_recurring_payment(&payment_b);
    assert_eq!(payment.status, RecurringPaymentStatus::Active);
}

#[test]
fn test_non_treasurer_cannot_pause_recurring_payment() {
    let env = Env::default();
    env.mock_all_auths();

    let (client, admin, treasurer, _, _) = setup_test_env(&env);
    let token = create_token_contract(&env, &admin);

    let recipient = Address::generate(&env);
    let unauthorized = Address::generate(&env);
    let amount = 1_000_000i128;

    client.deposit(&admin, &token.address, &amount);

    let payment_id = client.create_recurring_payment(
        &treasurer,
        &recipient,
        &token.address,
        &100_000i128,
        &10u64,
        &100u64,
    );

    // Unauthorized user cannot pause
    let result = client.try_pause_recurring_payment(&unauthorized, &payment_id);
    assert!(result.is_err());

    // Payment remains active
    let payment = client.get_recurring_payment(&payment_id);
    assert_eq!(payment.status, RecurringPaymentStatus::Active);
}

#[test]
fn test_pause_nonexistent_recurring_payment_fails() {
    let env = Env::default();
    env.mock_all_auths();

    let (client, _, treasurer, _, _) = setup_test_env(&env);

    let result = client.try_pause_recurring_payment(&treasurer, &999u64);
    assert!(result.is_err());
}

#[test]
fn test_pause_already_paused_recurring_payment() {
    let env = Env::default();
    env.mock_all_auths();

    let (client, admin, treasurer, _, _) = setup_test_env(&env);
    let token = create_token_contract(&env, &admin);

    let recipient = Address::generate(&env);
    let amount = 1_000_000i128;

    client.deposit(&admin, &token.address, &amount);

    let payment_id = client.create_recurring_payment(
        &treasurer,
        &recipient,
        &token.address,
        &100_000i128,
        &10u64,
        &100u64,
    );

    client.pause_recurring_payment(&treasurer, &payment_id);

    // Pausing again should fail
    let result = client.try_pause_recurring_payment(&treasurer, &payment_id);
    assert!(result.is_err());
}

#[test]
fn test_resume_non_paused_recurring_payment_fails() {
    let env = Env::default();
    env.mock_all_auths();

    let (client, admin, treasurer, _, _) = setup_test_env(&env);
    let token = create_token_contract(&env, &admin);

    let recipient = Address::generate(&env);
    let amount = 1_000_000i128;

    client.deposit(&admin, &token.address, &amount);

    let payment_id = client.create_recurring_payment(
        &treasurer,
        &recipient,
        &token.address,
        &100_000i128,
        &10u64,
        &100u64,
    );

    // Resuming an active payment should fail
    let result = client.try_resume_recurring_payment(&treasurer, &payment_id);
    assert!(result.is_err());
}

#[test]
fn test_paused_payment_does_not_transfer_on_execution() {
    let env = Env::default();
    env.mock_all_auths();

    let (client, admin, treasurer, _, _) = setup_test_env(&env);
    let token = create_token_contract(&env, &admin);

    let recipient = Address::generate(&env);
    let amount = 1_000_000i128;
    let payment_amount = 100_000i128;

    client.deposit(&admin, &token.address, &amount);

    let payment_id = client.create_recurring_payment(
        &treasurer,
        &recipient,
        &token.address,
        &payment_amount,
        &10u64,
        &100u64,
    );

    client.pause_recurring_payment(&treasurer, &payment_id);

    // Advance ledger past the next payment time
    env.ledger().with_mut(|li| {
        li.timestamp = 200;
    });

    // Execution should fail while paused
    let result = client.try_execute_recurring_payment(&payment_id);
    assert!(result.is_err());

    // Recipient balance should be unchanged
    let recipient_balance = token.balance(&recipient);
    assert_eq!(recipient_balance, 0);
}

#[test]
fn test_cancelled_payment_cannot_be_paused() {
    let env = Env::default();
    env.mock_all_auths();

    let (client, admin, treasurer, _, _) = setup_test_env(&env);
    let token = create_token_contract(&env, &admin);

    let recipient = Address::generate(&env);
    let amount = 1_000_000i128;

    client.deposit(&admin, &token.address, &amount);

    let payment_id = client.create_recurring_payment(
        &treasurer,
        &recipient,
        &token.address,
        &100_000i128,
        &10u64,
        &100u64,
    );

    client.cancel_recurring_payment(&treasurer, &payment_id);

    let result = client.try_pause_recurring_payment(&treasurer, &payment_id);
    assert!(result.is_err());
}