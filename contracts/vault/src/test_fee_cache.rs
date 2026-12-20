//! Tests for the vault fee cache.
//!
//! These tests exercise the fee cache lifecycle: initialization, population
//! after a fee estimation, stability across repeated calls, independence
//! between proposals, and error handling for unknown proposals.

use cosmwasm_std::testing::{mock_dependencies, mock_env, mock_info};
use cosmwasm_std::{coins, Addr, Uint128};

use crate::contract::{execute, instantiate, query};
use crate::error::ContractError;
use crate::msg::{ExecuteMsg, FeeCacheResponse, InitConfig, InstantiateMsg, QueryMsg};
use crate::state::{FeeCache, FEE_CACHE};

const DENOM: &str = "uatom";

fn init_config() -> InitConfig {
    InitConfig {
        fee_collector: None,
        fee_cache_ttl: Some(60),
        max_fee_cache_entries: Some(128),
    }
}

fn instantiate_contract(deps: &mut cosmwasm_std::DepsMut) -> Addr {
    let info = mock_info("creator", &coins(1_000_000, DENOM));
    let msg = InstantiateMsg {
        config: init_config(),
        ..Default::default()
    };
    instantiate(deps.branch(), mock_env(), info, msg).unwrap();
    Addr::unchecked("creator")
}

#[test]
fn fee_cache_is_initialized_empty() {
    let mut deps = mock_dependencies();
    instantiate_contract(&mut deps);

    let res = query(
        deps.as_ref(),
        mock_env(),
        QueryMsg::FeeCache {
            proposal_id: 1,
        },
    )
    .unwrap();

    let cache: FeeCacheResponse = cosmwasm_std::from_json(&res).unwrap();
    assert!(cache.entry.is_none(), "cache should start empty");
    assert_eq!(cache.entries, 0, "cache entry count should start at zero");
}

#[test]
fn fee_cache_populated_after_estimation() {
    let mut deps = mock_dependencies();
    instantiate_contract(&mut deps);

    let info = mock_info("creator", &coins(1_000_000, DENOM));
    execute(
        deps.as_mut(),
        mock_env(),
        info,
        ExecuteMsg::EstimateFee {
            proposal_id: 1,
            amount: Uint128::new(500),
        },
    )
    .unwrap();

    let res = query(
        deps.as_ref(),
        mock_env(),
        QueryMsg::FeeCache {
            proposal_id: 1,
        },
    )
    .unwrap();

    let cache: FeeCacheResponse = cosmwasm_std::from_json(&res).unwrap();
    let entry = cache.entry.expect("cache entry should be populated");
    assert_eq!(entry.proposal_id, 1);
    assert!(entry.fee.amount > Uint128::zero(), "fee should be non-zero");
    assert_eq!(cache.entries, 1);
}

#[test]
fn fee_cache_repeat_calls_are_stable() {
    let mut deps = mock_dependencies();
    instantiate_contract(&mut deps);

    let info = mock_info("creator", &coins(1_000_000, DENOM));
    let msg = ExecuteMsg::EstimateFee {
        proposal_id: 7,
        amount: Uint128::new(1_000),
    };

    execute(deps.as_mut(), mock_env(), info.clone(), msg.clone()).unwrap();
    let first = query(
        deps.as_ref(),
        mock_env(),
        QueryMsg::FeeCache {
            proposal_id: 7,
        },
    )
    .unwrap();
    let first_cache: FeeCacheResponse = cosmwasm_std::from_json(&first).unwrap();

    execute(deps.as_mut(), mock_env(), info, msg).unwrap();
    let second = query(
        deps.as_ref(),
        mock_env(),
        QueryMsg::FeeCache {
            proposal_id: 7,
        },
    )
    .unwrap();
    let second_cache: FeeCacheResponse = cosmwasm_std::from_json(&second).unwrap();

    assert_eq!(
        first_cache.entry, second_cache.entry,
        "repeated estimation should return the cached fee"
    );
    assert_eq!(second_cache.entries, 1, "no duplicate cache entries");
}

#[test]
fn fee_cache_is_independent_per_proposal() {
    let mut deps = mock_dependencies();
    instantiate_contract(&mut deps);

    let info = mock_info("creator", &coins(1_000_000, DENOM));
    execute(
        deps.as_mut(),
        mock_env(),
        info.clone(),
        ExecuteMsg::EstimateFee {
            proposal_id: 1,
            amount: Uint128::new(100),
        },
    )
    .unwrap();
    execute(
        deps.as_mut(),
        mock_env(),
        info,
        ExecuteMsg::EstimateFee {
            proposal_id: 2,
            amount: Uint128::new(200),
        },
    )
    .unwrap();

    let res1 = query(
        deps.as_ref(),
        mock_env(),
        QueryMsg::FeeCache {
            proposal_id: 1,
        },
    )
    .unwrap();
    let cache1: FeeCacheResponse = cosmwasm_std::from_json(&res1).unwrap();

    let res2 = query(
        deps.as_ref(),
        mock_env(),
        QueryMsg::FeeCache {
            proposal_id: 2,
        },
    )
    .unwrap();
    let cache2: FeeCacheResponse = cosmwasm_std::from_json(&res2).unwrap();

    assert_eq!(cache1.entry.as_ref().unwrap().proposal_id, 1);
    assert_eq!(cache2.entry.as_ref().unwrap().proposal_id, 2);
    assert_ne!(
        cache1.entry.as_ref().unwrap().fee,
        cache2.entry.as_ref().unwrap().fee,
        "different proposals should have independent cached fees"
    );
    assert_eq!(cache1.entries, 2);
    assert_eq!(cache2.entries, 2);
}

#[test]
fn fee_cache_not_found_returns_error() {
    let mut deps = mock_dependencies();
    instantiate_contract(&mut deps);

    let err = query(
        deps.as_ref(),
        mock_env(),
        QueryMsg::FeeCache {
            proposal_id: 999,
        },
    )
    .unwrap_err();

    assert!(
        matches!(err, ContractError::FeeCacheNotFound { .. }),
        "expected FeeCacheNotFound, got: {err:?}"
    );
}

#[test]
fn fee_cache_state_is_cleared_on_reset() {
    let mut deps = mock_dependencies();
    instantiate_contract(&mut deps);

    let info = mock_info("creator", &coins(1_000_000, DENOM));
    execute(
        deps.as_mut(),
        mock_env(),
        info.clone(),
        ExecuteMsg::EstimateFee {
            proposal_id: 3,
            amount: Uint128::new(300),
        },
    )
    .unwrap();

    assert!(
        FEE_CACHE
            .may_load(deps.as_ref().storage, 3)
            .unwrap()
            .is_some(),
        "cache entry should exist before reset"
    );

    execute(deps.as_mut(), mock_env(), info, ExecuteMsg::ClearFeeCache {}).unwrap();

    assert!(
        FEE_CACHE
            .may_load(deps.as_ref().storage, 3)
            .unwrap()
            .is_none(),
        "cache entry should be removed after reset"
    );

    let res = query(
        deps.as_ref(),
        mock_env(),
        QueryMsg::FeeCache {
            proposal_id: 3,
        },
    )
    .unwrap();
    let cache: FeeCacheResponse = cosmwasm_std::from_json(&res).unwrap();
    assert!(cache.entry.is_none());
    assert_eq!(cache.entries, 0);
}

#[test]
fn fee_cache_entry_round_trips() {
    let entry = FeeCache {
        proposal_id: 42,
        fee: coins(250, DENOM),
        computed_at: mock_env().block.height,
    };

    let serialized = cosmwasm_std::to_json_vec(&entry).unwrap();
    let deserialized: FeeCache = cosmwasm_std::from_json(&serialized).unwrap();

    assert_eq!(entry, deserialized);
}