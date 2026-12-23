/**
 * Redact wallet addresses, secret keys and signed transaction XDR from free
 * text (error messages, stacks, component stacks, URLs) before it is shown in
 * the UI or sent anywhere.
 */

// Base64 XDR blobs (transaction envelopes, signed payloads) start with "AAAA"
// because of their zero-padded leading type discriminant.
const XDR_PATTERN = /\bAAAA[A-Za-z0-9+/]{40,}={0,2}/g;
const SECRET_KEY_PATTERN = /\bS[A-Z2-7]{55}\b/g;
const MUXED_ADDRESS_PATTERN = /\bM[A-Z2-7]{68}\b/g;
const ACCOUNT_PATTERN = /\bG[A-Z2-7]{55}\b/g;
const CONTRACT_PATTERN = /\bC[A-Z2-7]{55}\b/g;
const EVM_ADDRESS_PATTERN = /\b0x[a-fA-F0-9]{40}\b/g;

export function redactSensitive(text: string): string {
  return text
    .replace(XDR_PATTERN, 'XDR***REDACTED***')
    .replace(SECRET_KEY_PATTERN, 'S***REDACTED***')
    .replace(MUXED_ADDRESS_PATTERN, 'M***REDACTED***')
    .replace(ACCOUNT_PATTERN, 'G***REDACTED***')
    .replace(CONTRACT_PATTERN, 'C***REDACTED***')
    .replace(EVM_ADDRESS_PATTERN, '0x***REDACTED***');
}

export function redactOptional(text: string | undefined): string | undefined {
  return text === undefined ? undefined : redactSensitive(text);
}
