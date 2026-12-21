import { describe, expect, it } from "vitest";
import { ERROR_REGISTRY } from "./errors";
import {
  AuthorizationError,
  BatchError,
  CapabilityError,
  ConfigurationError,
  DelegationError,
  InitializationError,
  InsuranceError,
  PauseError,
  ProposalError,
  SpendingLimitError,
  StakingError,
  StreamingError,
  SwapError,
  TokenError,
  TypedVaultError,
  UpgradeError,
  WhitelistError,
  ContractErrorCode,
  contractErrorFamily,
  createContractError,
  isKnownContractErrorCode,
  toTypedVaultError,
  type ContractErrorFamily,
} from "./typed-errors";
import { VaultError, VaultErrorCode } from "./types";

type ErrorClass = new (code: number, message?: string) => TypedVaultError;

// Literal codes on purpose: renumbering the enum must fail this table.
const ON_CHAIN: [number, string, ContractErrorFamily, ErrorClass][] = [
  // Initialization
  [1, "AlreadyInitialized", "Initialization", InitializationError],
  [2, "NotInitialized", "Initialization", InitializationError],
  [3, "NoSigners", "Initialization", InitializationError],
  // Configuration
  [4, "ThresholdTooLow", "Configuration", ConfigurationError],
  [5, "ThresholdTooHigh", "Configuration", ConfigurationError],
  [6, "QuorumTooHigh", "Configuration", ConfigurationError],
  [80, "SignerAlreadyExists", "Configuration", ConfigurationError],
  [81, "SignerNotFound", "Configuration", ConfigurationError],
  [82, "CannotAssignHigherRole", "Configuration", ConfigurationError],
  [85, "CannotRemoveSigner", "Configuration", ConfigurationError],
  [1221, "ConfigChangeTimelocked", "Configuration", ConfigurationError],
  [1222, "ConfigChangeAckRequired", "Configuration", ConfigurationError],
  [1223, "SafetyFloorViolation", "Configuration", ConfigurationError],
  // Proposal
  [7, "QuorumNotReached", "Proposal", ProposalError],
  [20, "ProposalNotFound", "Proposal", ProposalError],
  [21, "ProposalNotPending", "Proposal", ProposalError],
  [22, "ProposalNotApproved", "Proposal", ProposalError],
  [23, "ProposalAlreadyExecuted", "Proposal", ProposalError],
  [24, "ProposalExpired", "Proposal", ProposalError],
  [25, "ProposalAlreadyCancelled", "Proposal", ProposalError],
  [26, "DuplicateProposal", "Proposal", ProposalError],
  [27, "ExecutionWindowExpired", "Proposal", ProposalError],
  [28, "ProposalExecutionWindowExpired", "Proposal", ProposalError],
  [30, "AlreadyApproved", "Proposal", ProposalError],
  [910, "AlreadyAbstained", "Proposal", ProposalError],
  [930, "VetoWindowClosed", "Proposal", ProposalError],
  [940, "InvalidStatusTransition", "Proposal", ProposalError],
  [1125, "AmendmentLimitExceeded", "Proposal", ProposalError],
  // Authorization
  [10, "Unauthorized", "Authorization", AuthorizationError],
  [11, "NotASigner", "Authorization", AuthorizationError],
  [12, "InsufficientRole", "Authorization", AuthorizationError],
  [13, "VoterNotInSnapshot", "Authorization", AuthorizationError],
  [1110, "ColdSignatureTooOld", "Authorization", AuthorizationError],
  // SpendingLimits
  [40, "InvalidAmount", "SpendingLimits", SpendingLimitError],
  [41, "ExceedsProposalLimit", "SpendingLimits", SpendingLimitError],
  [42, "ExceedsDailyLimit", "SpendingLimits", SpendingLimitError],
  [43, "ExceedsWeeklyLimit", "SpendingLimits", SpendingLimitError],
  [44, "InvalidDeadline", "SpendingLimits", SpendingLimitError],
  [45, "InvalidLedgerRange", "SpendingLimits", SpendingLimitError],
  [50, "VelocityLimitExceeded", "SpendingLimits", SpendingLimitError],
  [60, "TimelockNotExpired", "SpendingLimits", SpendingLimitError],
  // Token
  [70, "InsufficientBalance", "Token", TokenError],
  [250, "TokenAlreadySupported", "Token", TokenError],
  [251, "TokenNotSupported", "Token", TokenError],
  [255, "ExceedsTokenDailyLimit", "Token", TokenError],
  [256, "ExceedsTokenWeeklyLimit", "Token", TokenError],
  // Whitelist
  [90, "RecipientNotWhitelisted", "Whitelist", WhitelistError],
  [91, "RecipientBlacklisted", "Whitelist", WhitelistError],
  [92, "AddressAlreadyOnList", "Whitelist", WhitelistError],
  [93, "AddressNotOnList", "Whitelist", WhitelistError],
  [600, "WhitelistEntryExpired", "Whitelist", WhitelistError],
  // Insurance
  [110, "InsuranceInsufficient", "Insurance", InsuranceError],
  [111, "InsurancePoolInsufficient", "Insurance", InsuranceError],
  [240, "ClaimNotFound", "Insurance", InsuranceError],
  [241, "ClaimNotPending", "Insurance", InsuranceError],
  [242, "ClaimAlreadyVoted", "Insurance", InsuranceError],
  [243, "ClaimSelfVote", "Insurance", InsuranceError],
  [246, "ClaimVotingWindowClosed", "Insurance", InsuranceError],
  [247, "ClaimVotingStillOpen", "Insurance", InsuranceError],
  [248, "ClaimQuorumNotMet", "Insurance", InsuranceError],
  [249, "ClaimAlreadyClosed", "Insurance", InsuranceError],
  // Swap
  [160, "DexError", "Swap", SwapError],
  [161, "GasLimitExceeded", "Swap", SwapError],
  [1210, "TwapUnavailable", "Swap", SwapError],
  [1211, "TwapDeviationExceeded", "Swap", SwapError],
  [1212, "SwapSlippageExceeded", "Swap", SwapError],
  [1213, "SwapPathInvalid", "Swap", SwapError],
  // Delegation
  [330, "CircularDelegation", "Delegation", DelegationError],
  [331, "DelegationChainTooLong", "Delegation", DelegationError],
  // Capability
  [630, "CapabilityNotFound", "Capability", CapabilityError],
  [631, "CapabilityExpired", "Capability", CapabilityError],
  [632, "CapabilityRevoked", "Capability", CapabilityError],
  [633, "CapabilityMaxUsesReached", "Capability", CapabilityError],
  [634, "CapabilityNotGranted", "Capability", CapabilityError],
  [635, "CapabilityAlreadyExists", "Capability", CapabilityError],
  [636, "CapabilityInvalid", "Capability", CapabilityError],
  // Pause
  [1020, "VaultPaused", "Pause", PauseError],
  [1021, "VaultNotPaused", "Pause", PauseError],
  [1127, "PauseCooldownActive", "Pause", PauseError],
  [1128, "NotEmergencySigner", "Pause", PauseError],
  [1224, "TokenCircuitBreakerTripped", "Pause", PauseError],
  // Upgrade
  [920, "UpgradeUnauthorized", "Upgrade", UpgradeError],
  [921, "UpgradeTimelockActive", "Upgrade", UpgradeError],
  [922, "UpgradeTimelockTooShort", "Upgrade", UpgradeError],
  [923, "UpgradeNotFound", "Upgrade", UpgradeError],
  [924, "UpgradeHashMismatch", "Upgrade", UpgradeError],
  // Batch
  [1120, "BatchCommitFailed", "Batch", BatchError],
  [1126, "BatchDependencyMissing", "Batch", BatchError],
  [1216, "BatchApproveTooLarge", "Batch", BatchError],
  // Streaming
  [1160, "StreamNotActive", "Streaming", StreamingError],
  [1161, "VestingNotFound", "Streaming", StreamingError],
  [1162, "LockAlreadyActive", "Streaming", StreamingError],
  [1163, "VestingCapReached", "Streaming", StreamingError],
  // Other
  [168, "RetryError", "Other", TypedVaultError],
  [170, "BridgeError", "Other", TypedVaultError],
  [180, "DisputeNotFound", "Other", TypedVaultError],
  [190, "SubscriptionNotActive", "Other", TypedVaultError],
  [210, "TemplateNotFound", "Other", TypedVaultError],
];

const LEGACY: [VaultErrorCode, ContractErrorFamily, ErrorClass][] = [
  [VaultErrorCode.AlreadyInitialized, "Initialization", InitializationError],
  [VaultErrorCode.Unauthorized, "Authorization", AuthorizationError],
  [VaultErrorCode.ProposalNotFound, "Proposal", ProposalError],
  [VaultErrorCode.ExceedsDailyLimit, "SpendingLimits", SpendingLimitError],
  [VaultErrorCode.IntervalTooShort, "Streaming", StreamingError],
  [VaultErrorCode.ThresholdTooLow, "Configuration", ConfigurationError],
  [VaultErrorCode.InsufficientBalance, "Token", TokenError],
];

const FAMILY_CLASSES: ErrorClass[] = [
  InitializationError,
  AuthorizationError,
  ProposalError,
  SpendingLimitError,
  ConfigurationError,
  TokenError,
  WhitelistError,
  InsuranceError,
  StakingError,
  DelegationError,
  CapabilityError,
  PauseError,
  UpgradeError,
  BatchError,
  SwapError,
  StreamingError,
];

describe("on-chain contract error mapping", () => {
  it("covers every ContractErrorCode exactly once", () => {
    const enumCodes = Object.values(ContractErrorCode).filter((v) => typeof v === "number");
    const byCode = (a: unknown, b: unknown) => Number(a) - Number(b);
    expect(ON_CHAIN.map(([code]) => code).sort(byCode)).toEqual(enumCodes.sort(byCode));
  });

  it.each(ON_CHAIN)("maps %i (%s) to %s", (code, name, family, ErrorClass) => {
    expect(ContractErrorCode[code]).toBe(name);
    expect(isKnownContractErrorCode(code)).toBe(true);
    expect(contractErrorFamily(code)).toBe(family);

    const err = toTypedVaultError(new Error(`HostError: Error(Contract, ${code})`));
    expect(err).toBeInstanceOf(ErrorClass);
    expect(err).toMatchObject({ code, family, name: ErrorClass.name });
    expect(err.message).not.toBe("");
  });
});

describe("legacy SDK code mapping", () => {
  it.each(LEGACY)("maps %i to %s", (code, family, ErrorClass) => {
    const err = createContractError(code);
    expect(contractErrorFamily(code)).toBe(family);
    expect(err).toBeInstanceOf(ErrorClass);
    expect(err.message).toBe(ERROR_REGISTRY[code].description);
  });

  it("uses the on-chain meaning when a code exists in both spaces", () => {
    const err = createContractError(600);
    expect(err).toBeInstanceOf(WhitelistError);
    expect(err.message).toBe("Whitelist Entry Expired");
  });

  it("prefers an explicit message", () => {
    expect(createContractError(10, "custom").message).toBe("custom");
  });
});

describe("unknown codes", () => {
  it.each([0, -1, 999999, Number.NaN])("falls back to the base class for %s", (code) => {
    expect(isKnownContractErrorCode(code)).toBe(false);
    expect(contractErrorFamily(code)).toBe("Other");
    const err = createContractError(code);
    expect(err.constructor).toBe(TypedVaultError);
    expect(err.message).toBe(`VaultDAO contract error ${code}`);
  });

  it("returns errors with an unknown or missing code unchanged", () => {
    const unknown = new Error("Error(Contract, 999999)");
    const network = new Error("socket hang up");
    expect(toTypedVaultError(unknown)).toBe(unknown);
    expect(toTypedVaultError(network)).toBe(network);
  });

  it("wraps non-Error values", () => {
    const err = toTypedVaultError("boom");
    expect(err).toBeInstanceOf(Error);
    expect(err.message).toBe("boom");
    expect(toTypedVaultError("Error(Contract, 10)")).toBeInstanceOf(AuthorizationError);
  });

  it("preserves the identity of existing vault errors", () => {
    const err = new VaultError(VaultErrorCode.Unauthorized);
    expect(toTypedVaultError(err)).toBe(err);
  });
});

describe("instanceof hierarchy", () => {
  it.each(FAMILY_CLASSES.map((C) => [C.name, C] as const))("%s", (name, ErrorClass) => {
    const err = new ErrorClass(10);
    expect(err.name).toBe(name);
    for (const Base of [ErrorClass, TypedVaultError, VaultError, Error]) {
      expect(err).toBeInstanceOf(Base);
    }
    for (const Sibling of FAMILY_CLASSES.filter((C) => C !== ErrorClass)) {
      expect(err).not.toBeInstanceOf(Sibling);
    }
  });
});
