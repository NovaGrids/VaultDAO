#![cfg(test)]

use crate::test_utils::{
    create_token_contract, create_vault_contract, deposit_tokens, initialize_vault,
    setup_token_contracts,
};
use crate::types::{TokenLimit, VaultError};
use soroban_sdk::testutils::Address as _;
use soroban_sdk::{Address, Env, Vec};

#[test]
fn test_set_token_limit_success() {
    let env = Env::default();
    env.mock_all_auths();

    let (vault, _) = create_vault_contract(&env);
    let (token, _) = create_token_contract(&env);
    let admin = Address::generate(&env);

    initialize_vault(&env, &vault, &admin);

    let limit = TokenLimit {
        token: token.clone(),
        max_amount: 1_000_000,
        period: 86_400,
    };

    vault.set_token_limit(&admin, &limit);

    let stored = vault.get_token_limit(&token);
    assert_eq!(stored, Some(limit));
}

#[test]
fn test_set_token_limit_requires_admin() {
    let env = Env::default();
    env.mock_all_auths();

    let (vault, _) = create_vault_contract(&env);
    let (token, _) = create_token_contract(&env);
    let admin = Address::generate(&env);
    let non_admin = Address::generate(&env);

    initialize_vault(&env, &vault, &admin);

    let limit = TokenLimit {
        token: token.clone(),
        max_amount: 1_000_000,
        period: 86_400,
    };

    let result = vault.try_set_token_limit(&non_admin, &limit);
    assert_eq!(result, Err(Ok(VaultError::Unauthorized)));
}

#[test]
fn test_set_token_limit_rejects_zero_amount() {
    let env = Env::default();
    env.mock_all_auths();

    let (vault, _) = create_vault_contract(&env);
    let (token, _) = create_token_contract(&env);
    let admin = Address::generate(&env);

    initialize_vault(&env, &vault, &admin);

    let limit = TokenLimit {
        token: token.clone(),
        max_amount: 0,
        period: 86_400,
    };

    let result = vault.try_set_token_limit(&admin, &limit);
    assert_eq!(result, Err(Ok(VaultError::InvalidAmount)));
}

#[test]
fn test_set_token_limit_rejects_zero_period() {
    let env = Env::default();
    env.mock_all_auths();

    let (vault, _) = create_vault_contract(&env);
    let (token, _) = create_token_contract(&env);
    let admin = Address::generate(&env);

    initialize_vault(&env, &vault, &admin);

    let limit = TokenLimit {
        token: token.clone(),
        max_amount: 1_000_000,
        period: 0,
    };

    let result = vault.try_set_token_limit(&admin, &limit);
    assert_eq!(result, Err(Ok(VaultError::InvalidPeriod)));
}

#[test]
fn test_remove_token_limit() {
    let env = Env::default();
    env.mock_all_auths();

    let (vault, _) = create_vault_contract(&env);
    let (token, _) = create_token_contract(&env);
    let admin = Address::generate(&env);

    initialize_vault(&env, &vault, &admin);

    let limit = TokenLimit {
        token: token.clone(),
        max_amount: 1_000_000,
        period: 86_400,
    };

    vault.set_token_limit(&admin, &limit);
    assert!(vault.get_token_limit(&token).is_some());

    vault.remove_token_limit(&admin, &token);
    assert!(vault.get_token_limit(&token).is_none());
}

#[test]
fn test_remove_token_limit_requires_admin() {
    let env = Env::default();
    env.mock_all_auths();

    let (vault, _) = create_vault_contract(&env);
    let (token, _) = create_token_contract(&env);
    let admin = Address::generate(&env);
    let non_admin = Address::generate(&env);

    initialize_vault(&env, &vault, &admin);

    let limit = TokenLimit {
        token: token.clone(),
        max_amount: 1_000_000,
        period: 86_400,
    };

    vault.set_token_limit(&admin, &limit);

    let result = vault.try_remove_token_limit(&non_admin, &token);
    assert_eq!(result, Err(Ok(VaultError::Unauthorized)));
}

#[test]
fn test_deposit_within_token_limit() {
    let env = Env::default();
    env.mock_all_auths();

    let (vault, _) = create_vault_contract(&env);
    let (token, _) = create_token_contract(&env);
    let admin = Address::generate(&env);
    let user = Address::generate(&env);

    initialize_vault(&env, &vault, &admin);

    let limit = TokenLimit {
        token: token.clone(),
        max_amount: 1_000_000,
        period: 86_400,
    };
    vault.set_token_limit(&admin, &limit);

    deposit_tokens(&env, &token, &user, &vault, 500_000);

    let spent = vault.get_token_spent(&token);
    assert_eq!(spent, 500_000);
}

#[test]
fn test_deposit_exceeding_token_limit_fails() {
    let env = Env::default();
    env.mock_all_auths();

    let (vault, _) = create_vault_contract(&env);
    let (token, _) = create_token_contract(&env);
    let admin = Address::generate(&env);
    let user = Address::generate(&env);

    initialize_vault(&env, &vault, &admin);

    let limit = TokenLimit {
        token: token.clone(),
        max_amount: 1_000_000,
        period: 86_400,
    };
    vault.set_token_limit(&admin, &limit);

    let result = vault.try_deposit(&user, &token, &1_500_000);
    assert_eq!(result, Err(Ok(VaultError::TokenLimitExceeded)));
}

#[test]
fn test_multiple_deposits_accumulate_against_limit() {
    let env = Env::default();
    env.mock_all_auths();

    let (vault, _) = create_vault_contract(&env);
    let (token, _) = create_token_contract(&env);
    let admin = Address::generate(&env);
    let user = Address::generate(&env);

    initialize_vault(&env, &vault, &admin);

    let limit = TokenLimit {
        token: token.clone(),
        max_amount: 1_000_000,
        period: 86_400,
    };
    vault.set_token_limit(&admin, &limit);

    deposit_tokens(&env, &token, &user, &vault, 600_000);
    deposit_tokens(&env, &token, &user, &vault, 300_000);

    let spent = vault.get_token_spent(&token);
    assert_eq!(spent, 900_000);

    let result = vault.try_deposit(&user, &token, &200_000);
    assert_eq!(result, Err(Ok(VaultError::TokenLimitExceeded)));
}

#[test]
fn test_token_limit_resets_after_period() {
    let env = Env::default();
    env.mock_all_auths();

    let (vault, _) = create_vault_contract(&env);
    let (token, _) = create_token_contract(&env);
    let admin = Address::generate(&env);
    let user = Address::generate(&env);

    initialize_vault(&env, &vault, &admin);

    let limit = TokenLimit {
        token: token.clone(),
        max_amount: 1_000_000,
        period: 86_400,
    };
    vault.set_token_limit(&admin, &limit);

    deposit_tokens(&env, &token, &user, &vault, 1_000_000);

    let result = vault.try_deposit(&user, &token, &1);
    assert_eq!(result, Err(Ok(VaultError::TokenLimitExceeded)));

    env.ledger().with_mut(|li| {
        li.timestamp += 86_401;
    });

    deposit_tokens(&env, &token, &user, &vault, 1_000_000);

    let spent = vault.get_token_spent(&token);
    assert_eq!(spent, 1_000_000);
}

#[test]
fn test_token_limits_are_independent_per_token() {
    let env = Env::default();
    env.mock_all_auths();

    let (vault, _) = create_vault_contract(&env);
    let (token_a, token_b) = setup_token_contracts(&env);
    let admin = Address::generate(&env);
    let user = Address::generate(&env);

    initialize_vault(&env, &vault, &admin);

    vault.set_token_limit(
        &admin,
        &TokenLimit {
            token: token_a.clone(),
            max_amount: 1_000_000,
            period: 86_400,
        },
    );
    vault.set_token_limit(
        &admin,
        &TokenLimit {
            token: token_b.clone(),
            max_amount: 500_000,
            period: 86_400,
        },
    );

    deposit_tokens(&env, &token_a, &user, &vault, 1_000_000);

    let result = vault.try_deposit(&user, &token_a, &1);
    assert_eq!(result, Err(Ok(VaultError::TokenLimitExceeded)));

    deposit_tokens(&env, &token_b, &user, &vault, 500_000);

    assert_eq!(vault.get_token_spent(&token_a), 1_000_000);
    assert_eq!(vault.get_token_spent(&token_b), 500_000);
}

#[test]
fn test_deposit_without_limit_is_unrestricted() {
    let env = Env::default();
    env.mock_all_auths();

    let (vault, _) = create_vault_contract(&env);
    let (token, _) = create_token_contract(&env);
    let admin = Address::generate(&env);
    let user = Address::generate(&env);

    initialize_vault(&env, &vault, &admin);

    deposit_tokens(&env, &token, &user, &vault, 10_000_000);

    assert!(vault.get_token_limit(&token).is_none());
    assert_eq!(vault.get_token_spent(&token), 0);
}

#[test]
fn test_get_all_token_limits() {
    let env = Env::default();
    env.mock_all_auths();

    let (vault, _) = create_vault_contract(&env);
    let (token_a, token_b) = setup_token_contracts(&env);
    let admin = Address::generate(&env);

    initialize_vault(&env, &vault, &admin);

    vault.set_token_limit(
        &admin,
        &TokenLimit {
            token: token_a.clone(),
            max_amount: 1_000_000,
            period: 86_400,
        },
    );
    vault.set_token_limit(
        &admin,
        &TokenLimit {
            token: token_b.clone(),
            max_amount: 2_000_000,
            period: 43_200,
        },
    );

    let limits: Vec<TokenLimit> = vault.get_all_token_limits();
    assert_eq!(limits.len(), 2);
}