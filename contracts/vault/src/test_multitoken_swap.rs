#![cfg(test)]

use soroban_sdk::{testutils::Address as _, Address, Env, Vec};

use crate::{
    error::ContractError,
    storage::{Asset, SwapDirection},
    tests::{create_vault_contract, setup_token, setup_vault},
    vault::VaultContractClient,
};

/// Helper: build a two-asset swap path for the given tokens.
fn swap_path(env: &Env, from: &Address, to: &Address) -> Vec<Address> {
    let mut path = Vec::new(env);
    path.push_back(from.clone());
    path.push_back(to.clone());
    path
}

#[test]
fn test_multitoken_swap_success() {
    let env = Env::default();
    env.mock_all_auths();

    let (vault_id, client) = setup_vault(&env);
    let user = Address::generate(&env);

    let token_a = setup_token(&env, &user, 1_000_000);
    let token_b = setup_token(&env, &user, 1_000_000);
    let token_c = setup_token(&env, &user, 1_000_000);

    // Register all three assets with the vault.
    client.add_asset(&token_a);
    client.add_asset(&token_b);
    client.add_asset(&token_c);

    // Deposit token A.
    client.deposit(&user, &token_a, &100_000);

    // Swap A -> B -> C along a multi-hop path.
    let path = {
        let mut p = Vec::new(&env);
        p.push_back(token_a.clone());
        p.push_back(token_b.clone());
        p.push_back(token_c.clone());
        p
    };

    let amount_in = 10_000;
    let min_amount_out = 9_000;

    let out = client.swap(
        &user,
        &SwapDirection::ExactIn,
        &path,
        &amount_in,
        &min_amount_out,
    );

    assert!(out >= min_amount_out, "output below slippage bound");
    assert_eq!(client.balance_of(&user, &token_c), out);
    assert_eq!(client.balance_of(&user, &token_a), 100_000 - amount_in);
}

#[test]
fn test_multitoken_swap_exact_out() {
    let env = Env::default();
    env.mock_all_auths();

    let (_vault_id, client) = setup_vault(&env);
    let user = Address::generate(&env);

    let token_a = setup_token(&env, &user, 1_000_000);
    let token_b = setup_token(&env, &user, 1_000_000);
    let token_c = setup_token(&env, &user, 1_000_000);

    client.add_asset(&token_a);
    client.add_asset(&token_b);
    client.add_asset(&token_c);

    client.deposit(&user, &token_a, &100_000);

    let path = {
        let mut p = Vec::new(&env);
        p.push_back(token_a.clone());
        p.push_back(token_b.clone());
        p.push_back(token_c.clone());
        p
    };

    let amount_out = 5_000;
    let max_amount_in = 6_000;

    let spent = client.swap(
        &user,
        &SwapDirection::ExactOut,
        &path,
        &amount_out,
        &max_amount_in,
    );

    assert!(spent <= max_amount_in, "input exceeded slippage bound");
    assert_eq!(client.balance_of(&user, &token_c), amount_out);
}

#[test]
fn test_multitoken_swap_slippage_bound_exceeded() {
    let env = Env::default();
    env.mock_all_auths();

    let (_vault_id, client) = setup_vault(&env);
    let user = Address::generate(&env);

    let token_a = setup_token(&env, &user, 1_000_000);
    let token_b = setup_token(&env, &user, 1_000_000);
    let token_c = setup_token(&env, &user, 1_000_000);

    client.add_asset(&token_a);
    client.add_asset(&token_b);
    client.add_asset(&token_c);

    client.deposit(&user, &token_a, &100_000);

    let path = {
        let mut p = Vec::new(&env);
        p.push_back(token_a.clone());
        p.push_back(token_b.clone());
        p.push_back(token_c.clone());
        p
    };

    // Demand an output far larger than the pool can provide.
    let amount_in = 1_000;
    let min_amount_out = 1_000_000_000;

    let result = client.try_swap(
        &user,
        &SwapDirection::ExactIn,
        &path,
        &amount_in,
        &min_amount_out,
    );

    assert_eq!(
        result,
        Err(Ok(ContractError::SlippageExceeded)),
        "expected slippage bound to be enforced"
    );
}

#[test]
fn test_multitoken_swap_exact_out_slippage_bound_exceeded() {
    let env = Env::default();
    env.mock_all_auths();

    let (_vault_id, client) = setup_vault(&env);
    let user = Address::generate(&env);

    let token_a = setup_token(&env, &user, 1_000_000);
    let token_b = setup_token(&env, &user, 1_000_000);
    let token_c = setup_token(&env, &user, 1_000_000);

    client.add_asset(&token_a);
    client.add_asset(&token_b);
    client.add_asset(&token_c);

    client.deposit(&user, &token_a, &100_000);

    let path = {
        let mut p = Vec::new(&env);
        p.push_back(token_a.clone());
        p.push_back(token_b.clone());
        p.push_back(token_c.clone());
        p
    };

    // Allow only a tiny input for a large requested output.
    let amount_out = 50_000;
    let max_amount_in = 1;

    let result = client.try_swap(
        &user,
        &SwapDirection::ExactOut,
        &path,
        &amount_out,
        &max_amount_in,
    );

    assert_eq!(
        result,
        Err(Ok(ContractError::SlippageExceeded)),
        "expected exact-out slippage bound to be enforced"
    );
}

#[test]
fn test_multitoken_swap_unsupported_token_pair() {
    let env = Env::default();
    env.mock_all_auths();

    let (_vault_id, client) = setup_vault(&env);
    let user = Address::generate(&env);

    let token_a = setup_token(&env, &user, 1_000_000);
    let token_b = setup_token(&env, &user, 1_000_000);
    let unsupported = setup_token(&env, &user, 1_000_000);

    // Only token_a and token_b are registered; `unsupported` is not.
    client.add_asset(&token_a);
    client.add_asset(&token_b);

    client.deposit(&user, &token_a, &100_000);

    let path = swap_path(&env, &token_a, &unsupported);

    let result = client.try_swap(
        &user,
        &SwapDirection::ExactIn,
        &path,
        &1_000,
        &900,
    );

    assert_eq!(
        result,
        Err(Ok(ContractError::UnsupportedToken)),
        "expected unsupported token to be rejected"
    );
}

#[test]
fn test_multitoken_swap_unsupported_intermediate_token() {
    let env = Env::default();
    env.mock_all_auths();

    let (_vault_id, client) = setup_vault(&env);
    let user = Address::generate(&env);

    let token_a = setup_token(&env, &user, 1_000_000);
    let token_b = setup_token(&env, &user, 1_000_000);
    let unsupported = setup_token(&env, &user, 1_000_000);

    client.add_asset(&token_a);
    client.add_asset(&token_b);

    client.deposit(&user, &token_a, &100_000);

    // Path includes an unregistered intermediate asset.
    let path = {
        let mut p = Vec::new(&env);
        p.push_back(token_a.clone());
        p.push_back(unsupported.clone());
        p.push_back(token_b.clone());
        p
    };

    let result = client.try_swap(
        &user,
        &SwapDirection::ExactIn,
        &path,
        &1_000,
        &900,
    );

    assert_eq!(
        result,
        Err(Ok(ContractError::UnsupportedToken)),
        "expected unsupported intermediate token to be rejected"
    );
}

#[test]
fn test_multitoken_swap_empty_path_rejected() {
    let env = Env::default();
    env.mock_all_auths();

    let (_vault_id, client) = setup_vault(&env);
    let user = Address::generate(&env);

    let token_a = setup_token(&env, &user, 1_000_000);
    client.add_asset(&token_a);
    client.deposit(&user, &token_a, &100_000);

    let path: Vec<Address> = Vec::new(&env);

    let result = client.try_swap(
        &user,
        &SwapDirection::ExactIn,
        &path,
        &1_000,
        &900,
    );

    assert_eq!(
        result,
        Err(Ok(ContractError::InvalidSwapPath)),
        "expected empty swap path to be rejected"
    );
}

#[test]
fn test_multitoken_swap_single_hop_path_rejected() {
    let env = Env::default();
    env.mock_all_auths();

    let (_vault_id, client) = setup_vault(&env);
    let user = Address::generate(&env);

    let token_a = setup_token(&env, &user, 1_000_000);
    client.add_asset(&token_a);
    client.deposit(&user, &token_a, &100_000);

    // A path must contain at least two distinct assets.
    let mut path = Vec::new(&env);
    path.push_back(token_a.clone());

    let result = client.try_swap(
        &user,
        &SwapDirection::ExactIn,
        &path,
        &1_000,
        &900,
    );

    assert_eq!(
        result,
        Err(Ok(ContractError::InvalidSwapPath)),
        "expected single-asset path to be rejected"
    );
}

#[test]
fn test_multitoken_swap_zero_amount_rejected() {
    let env = Env::default();
    env.mock_all_auths();

    let (_vault_id, client) = setup_vault(&env);
    let user = Address::generate(&env);

    let token_a = setup_token(&env, &user, 1_000_000);
    let token_b = setup_token(&env, &user, 1_000_000);

    client.add_asset(&token_a);
    client.add_asset(&token_b);
    client.deposit(&user, &token_a, &100_000);

    let path = swap_path(&env, &token_a, &token_b);

    let result = client.try_swap(
        &user,
        &SwapDirection::ExactIn,
        &path,
        &0,
        &0,
    );

    assert_eq!(
        result,
        Err(Ok(ContractError::InvalidAmount)),
        "expected zero swap amount to be rejected"
    );
}

#[test]
fn test_multitoken_swap_insufficient_balance() {
    let env = Env::default();
    env.mock_all_auths();

    let (_vault_id, client) = setup_vault(&env);
    let user = Address::generate(&env);

    let token_a = setup_token(&env, &user, 1_000_000);
    let token_b = setup_token(&env, &user, 1_000_000);

    client.add_asset(&token_a);
    client.add_asset(&token_b);
    client.deposit(&user, &token_a, &1_000);

    let path = swap_path(&env, &token_a, &token_b);

    // Attempt to swap more than the deposited balance.
    let result = client.try_swap(
        &user,
        &SwapDirection::ExactIn,
        &path,
        &10_000,
        &9_000,
    );

    assert_eq!(
        result,
        Err(Ok(ContractError::InsufficientBalance)),
        "expected insufficient balance to be rejected"
    );
}

#[test]
fn test_multitoken_swap_asset_registration() {
    let env = Env::default();
    env.mock_all_auths();

    let (_vault_id, client) = setup_vault(&env);
    let user = Address::generate(&env);

    let token_a = setup_token(&env, &user, 1_000_000);
    let token_b = setup_token(&env, &user, 1_000_000);

    client.add_asset(&token_a);
    client.add_asset(&token_b);

    let assets: Vec<Asset> = client.list_assets();
    assert_eq!(assets.len(), 2);
    assert!(assets.iter().any(|a| a.address == token_a));
    assert!(assets.iter().any(|a| a.address == token_b));
}

#[test]
fn test_multitoken_swap_duplicate_asset_registration_rejected() {
    let env = Env::default();
    env.mock_all_auths();

    let (_vault_id, client) = setup_vault(&env);
    let user = Address::generate(&env);

    let token_a = setup_token(&env, &user, 1_000_000);
    client.add_asset(&token_a);

    let result = client.try_add_asset(&token_a);
    assert_eq!(
        result,
        Err(Ok(ContractError::AssetAlreadyRegistered)),
        "expected duplicate asset registration to be rejected"
    );
}

#[test]
fn test_multitoken_swap_three_hop_path() {
    let env = Env::default();
    env.mock_all_auths();

    let (_vault_id, client) = setup_vault(&env);
    let user = Address::generate(&env);

    let token_a = setup_token(&env, &user, 1_000_000);
    let token_b = setup_token(&env, &user, 1_000_000);
    let token_c = setup_token(&env, &user, 1_000_000);
    let token_d = setup_token(&env, &user, 1_000_000);

    client.add_asset(&token_a);
    client.add_asset(&token_b);
    client.add_asset(&token_c);
    client.add_asset(&token_d);

    client.deposit(&user, &token_a, &100_000);

    let path = {
        let mut p = Vec::new(&env);
        p.push_back(token_a.clone());
        p.push_back(token_b.clone());
        p.push_back(token_c.clone());
        p.push_back(token_d.clone());
        p
    };

    let amount_in = 10_000;
    let min_amount_out = 1;

    let out = client.swap(
        &user,
        &SwapDirection::ExactIn,
        &path,
        &amount_in,
        &min_amount_out,
    );

    assert!(out >= min_amount_out);
    assert_eq!(client.balance_of(&user, &token_d), out);
    assert_eq!(client.balance_of(&user, &token_a), 100_000 - amount_in);
}

#[test]
fn test_multitoken_swap_contract_initialization() {
    let env = Env::default();
    env.mock_all_auths();

    let vault_id = create_vault_contract(&env);
    let client = VaultContractClient::new(&env, &vault_id);

    // Freshly initialized vault has no registered assets.
    let assets = client.list_assets();
    assert_eq!(assets.len(), 0);
}