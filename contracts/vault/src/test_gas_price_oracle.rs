#![cfg(test)]

use crate::{
    errors::VaultError,
    types::{GasPriceOracleConfig, VaultPriceData},
    VaultContract, VaultContractClient,
};
use soroban_sdk::{
    contract, contractimpl,
    testutils::{Address as _, Ledger},
    Address, Env, Symbol,
};

/// Mock gas price oracle contract used by the tests.
///
/// Implements `lastprice(asset) -> Option<VaultPriceData>` as expected by the
/// vault's gas price oracle integration.
#[contract]
pub struct MockGasPriceOracle;

#[contractimpl]
impl MockGasPriceOracle {
    pub fn lastprice(env: Env, _asset: Address) -> Option<VaultPriceData> {
        env.storage().instance().get(&Symbol::new(&env, "price"))
    }

    pub fn set_price(env: Env, price: VaultPriceData) {
        env.storage()
            .instance()
            .set(&Symbol::new(&env, "price"), &price);
    }

    pub fn clear_price(env: Env) {
        env.storage()
            .instance()
            .remove(&Symbol::new(&env, "price"));
    }
}

fn setup() -> (Env, VaultContractClient<'static>, Address, Address) {
    let env = Env::default();
    env.mock_all_auths();

    let admin = Address::generate(&env);
    let vault_id = env.register_contract(None, VaultContract);
    let client = VaultContractClient::new(&env, &vault_id);

    client.initialize(&admin);

    (env, client, admin, vault_id)
}

fn register_oracle(env: &Env) -> Address {
    env.register_contract(None, MockGasPriceOracle)
}

#[test]
fn test_get_gas_price_oracle_before_set_is_none() {
    let (_env, client, _admin, _vault_id) = setup();

    assert!(client.get_gas_price_oracle().is_none());
}

#[test]
fn test_set_gas_price_oracle_admin_only() {
    let (env, client, admin, _vault_id) = setup();
    let oracle = register_oracle(&env);
    let non_admin = Address::generate(&env);

    // Non-admin cannot set the oracle.
    let result = client
        .mock_auths(&[])
        .try_set_gas_price_oracle(&non_admin, &oracle, &60);
    assert_eq!(result, Err(Ok(VaultError::Unauthorized)));

    // Admin can set the oracle.
    client.set_gas_price_oracle(&admin, &oracle, &60);

    let config = client.get_gas_price_oracle().unwrap();
    assert_eq!(config.oracle, oracle);
    assert_eq!(config.max_staleness, 60);
}

#[test]
fn test_set_gas_price_oracle_rejects_zero_max_staleness() {
    let (env, client, admin, _vault_id) = setup();
    let oracle = register_oracle(&env);

    let result = client.try_set_gas_price_oracle(&admin, &oracle, &0);
    assert_eq!(result, Err(Ok(VaultError::InvalidMaxStaleness)));

    // Nothing should have been stored.
    assert!(client.get_gas_price_oracle().is_none());
}

#[test]
fn test_clear_gas_price_oracle_admin_only() {
    let (env, client, admin, _vault_id) = setup();
    let oracle = register_oracle(&env);
    let non_admin = Address::generate(&env);

    client.set_gas_price_oracle(&admin, &oracle, &60);

    // Non-admin cannot clear the oracle.
    let result = client
        .mock_auths(&[])
        .try_clear_gas_price_oracle(&non_admin);
    assert_eq!(result, Err(Ok(VaultError::Unauthorized)));

    // Config is still present.
    assert!(client.get_gas_price_oracle().is_some());

    // Admin can clear the oracle.
    client.clear_gas_price_oracle(&admin);
    assert!(client.get_gas_price_oracle().is_none());
}

#[test]
fn test_clear_gas_price_oracle_reverts_to_local_fallback() {
    let (env, client, admin, _vault_id) = setup();
    let oracle = register_oracle(&env);

    client.set_gas_price_oracle(&admin, &oracle, &60);
    client.clear_gas_price_oracle(&admin);

    assert!(client.get_gas_price_oracle().is_none());

    // With no oracle configured, the vault falls back to its local price source.
    let fee = client.estimate_fee(&1_000);
    assert_eq!(fee, client.estimate_fee_local(&1_000));
}

#[test]
fn test_healthy_oracle_price_used_in_fee_formula() {
    let (env, client, admin, _vault_id) = setup();
    let oracle = register_oracle(&env);
    let oracle_client = MockGasPriceOracleClient::new(&env, &oracle);

    env.ledger().set_timestamp(1_000);
    oracle_client.set_price(&VaultPriceData {
        price: 250,
        timestamp: 1_000,
    });

    client.set_gas_price_oracle(&admin, &oracle, &60);

    let amount = 1_000;
    let fee = client.estimate_fee(&amount);

    // Fee formula: amount * oracle_price / FEE_DENOMINATOR (oracle price 250).
    let expected = client.estimate_fee_with_price(&amount, &250);
    assert_eq!(fee, expected);
}

#[test]
fn test_stale_oracle_price_falls_back_to_local() {
    let (env, client, admin, _vault_id) = setup();
    let oracle = register_oracle(&env);
    let oracle_client = MockGasPriceOracleClient::new(&env, &oracle);

    // Oracle price is recorded at t = 1_000.
    env.ledger().set_timestamp(1_000);
    oracle_client.set_price(&VaultPriceData {
        price: 250,
        timestamp: 1_000,
    });

    client.set_gas_price_oracle(&admin, &oracle, &60);

    // Advance ledger beyond max_staleness so the oracle price is stale.
    env.ledger().set_timestamp(1_000 + 61);

    let amount = 1_000;
    let fee = client.estimate_fee(&amount);

    // Stale oracle price must be rejected in favor of the local fallback.
    assert_eq!(fee, client.estimate_fee_local(&amount));
}

#[test]
fn test_oracle_with_no_price_falls_back_to_local() {
    let (env, client, admin, _vault_id) = setup();
    let oracle = register_oracle(&env);

    // Oracle configured but returns None for lastprice.
    client.set_gas_price_oracle(&admin, &oracle, &60);

    let amount = 1_000;
    let fee = client.estimate_fee(&amount);

    assert_eq!(fee, client.estimate_fee_local(&amount));
}

#[test]
fn test_gas_price_oracle_config_roundtrip() {
    let (env, client, admin, _vault_id) = setup();
    let oracle = register_oracle(&env);

    client.set_gas_price_oracle(&admin, &oracle, &120);

    let config: GasPriceOracleConfig = client.get_gas_price_oracle().unwrap();
    assert_eq!(config.oracle, oracle);
    assert_eq!(config.max_staleness, 120);

    // Updating the config replaces the previous one.
    let oracle2 = register_oracle(&env);
    client.set_gas_price_oracle(&admin, &oracle2, &30);

    let config = client.get_gas_price_oracle().unwrap();
    assert_eq!(config.oracle, oracle2);
    assert_eq!(config.max_staleness, 30);
}