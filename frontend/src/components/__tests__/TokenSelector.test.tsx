import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import TokenSelector from '../TokenSelector';
import {
  CUSTOM_TOKENS_STORAGE_KEY,
  DEFAULT_TOKENS,
  getAllTrackedTokens,
  loadCustomTokens,
} from '../../constants/tokens';

const WALLET = 'GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H';
const KNOWN_USDC = DEFAULT_TOKENS.find(t => t.symbol === 'USDC')!;
const CUSTOM_ADDRESS = 'CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4';
// Valid base32/length, but differs from the known USDC contract by one character.
const LOOKALIKE_ADDRESS = KNOWN_USDC.address.slice(0, -1) + (KNOWN_USDC.address.endsWith('L') ? 'M' : 'L');

vi.mock('../../hooks/useWallet', () => ({
  useWallet: () => ({ address: WALLET }),
}));

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({
      ok: true,
      json: async () => ({ balances: [{ asset_type: 'native', balance: '12.5' }] }),
    }))
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function openSelector() {
  const user = userEvent.setup({ delay: null });
  const onChange = vi.fn();
  render(<TokenSelector value="NATIVE" onChange={onChange} />);
  await user.click(screen.getByRole('button', { name: /Select Token|XLM/i }));
  await screen.findByRole('button', { name: /XLM/i });
  screen.getByLabelText('Search tokens').focus();
  return { user, onChange };
}

async function addCustomToken(user: ReturnType<typeof userEvent.setup>, address: string) {
  await user.type(screen.getByLabelText('Custom token contract address'), address);
  await user.click(screen.getByRole('button', { name: 'Add custom token' }));
}

describe('TokenSelector custom token validation', () => {
  it.each([
    ['a classic asset code and issuer', `USDC:${WALLET}`],
    ['a classic asset code with a colon', 'USDC:'],
    ['a raw issuer account id', WALLET],
    ['a contract id that is too short', 'CABC123'],
    ['a contract id with lowercase characters', 'c' + CUSTOM_ADDRESS.slice(1)],
    ['a contract id with non-base32 characters', 'C' + '0'.repeat(55)],
    ['a contract id with whitespace', ` ${CUSTOM_ADDRESS}`],
  ])('rejects %s', async (_label, address) => {
    const { user } = await openSelector();
    await addCustomToken(user, address);

    expect(screen.getByRole('alert')).toHaveTextContent('Invalid address');
    expect(loadCustomTokens()).toEqual([]);
    expect(localStorage.getItem(CUSTOM_TOKENS_STORAGE_KEY)).toBeNull();
  });

  it('rejects a duplicate custom token', async () => {
    const { user } = await openSelector();
    await addCustomToken(user, CUSTOM_ADDRESS);
    await waitFor(() => expect(loadCustomTokens()).toHaveLength(1));

    await addCustomToken(user, CUSTOM_ADDRESS);

    expect(screen.getByRole('alert')).toHaveTextContent('Token already exists');
    expect(loadCustomTokens()).toHaveLength(1);
  }, 15000);

  it('rejects a known token address as a custom token', async () => {
    const { user } = await openSelector();
    await addCustomToken(user, KNOWN_USDC.address);

    expect(screen.getByRole('alert')).toHaveTextContent('Token already exists');
    expect(loadCustomTokens()).toEqual([]);
  });
});

describe('TokenSelector look-alike tokens', () => {
  it('adds a look-alike contract as CUSTOM while keeping the known token distinct', async () => {
    const { user, onChange } = await openSelector();
    await addCustomToken(user, LOOKALIKE_ADDRESS);

    await waitFor(() => expect(loadCustomTokens()).toHaveLength(1));
    const custom = loadCustomTokens()[0];
    expect(custom.address).toBe(LOOKALIKE_ADDRESS);
    expect(custom.symbol).toBe('CUSTOM');
    expect(custom.name).toBe('Custom Token');
    expect(custom.address).not.toBe(KNOWN_USDC.address);

    const listbox = screen.getByRole('listbox');
    const options = within(listbox).getAllByRole('option');
    const knownOption = options.find(o => o.textContent?.includes('USD Coin'));
    const customOption = options.find(o => o.id.endsWith(LOOKALIKE_ADDRESS));
    expect(knownOption).toBeDefined();
    expect(knownOption).toHaveTextContent('USDC');
    expect(customOption).toBeDefined();
    expect(customOption).toHaveTextContent('CUSTOM');
    expect(customOption).not.toHaveTextContent('USDC');
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));

    await user.click(customOption!);
    expect(onChange).toHaveBeenCalledWith(LOOKALIKE_ADDRESS);
    expect(getAllTrackedTokens().filter(t => t.symbol === 'USDC')).toHaveLength(1);
  });

  it('does not let a custom token collide with the known token address', async () => {
    const { user, onChange } = await openSelector();
    await addCustomToken(user, CUSTOM_ADDRESS);
    await waitFor(() => expect(loadCustomTokens()).toHaveLength(1));

    await user.type(screen.getByLabelText('Search tokens'), 'USDC');
    const usdcOptions = screen.getAllByRole('option');
    expect(usdcOptions).toHaveLength(1);
    await user.click(usdcOptions[0]);
    expect(onChange).toHaveBeenCalledWith(KNOWN_USDC.address);
  });
});

describe('TokenSelector keyboard and search', () => {
  it('filters tokens by symbol and contract address', async () => {
    const { user } = await openSelector();
    const search = screen.getByLabelText('Search tokens');

    await user.type(search, 'usd');
    expect(screen.getAllByRole('option')).toHaveLength(1);
    expect(screen.getByRole('option')).toHaveTextContent('USDC');

    await user.clear(search);
    await user.type(search, KNOWN_USDC.address.slice(-8));
    expect(screen.getAllByRole('option')).toHaveLength(1);
    expect(screen.getByRole('option')).toHaveTextContent('USDC');

    await user.clear(search);
    await user.type(search, 'no-such-token');
    expect(screen.queryAllByRole('option')).toHaveLength(0);
  });

  it('moves the active option with arrow keys and selects with Enter', async () => {
    const { user, onChange } = await openSelector();
    const search = screen.getByLabelText('Search tokens');
    const options = screen.getAllByRole('option');

    expect(options[0]).toHaveTextContent('XLM');
    expect(search).toHaveAttribute('aria-activedescendant', expect.stringContaining('NATIVE'));

    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('option', { name: /USDC/ })).toHaveAttribute('aria-selected', 'true');

    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('option', { name: /ARST/ })).toHaveAttribute('aria-selected', 'true');

    await user.keyboard('{ArrowUp}');
    await user.keyboard('{Enter}');

    expect(onChange).toHaveBeenCalledWith(KNOWN_USDC.address);
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('selects the first matching token on Enter after searching', async () => {
    const { user, onChange } = await openSelector();
    await user.type(screen.getByLabelText('Search tokens'), 'brl{Enter}');

    expect(onChange).toHaveBeenCalledWith(DEFAULT_TOKENS.find(t => t.symbol === 'BRL')!.address);
  });

  it('closes the dropdown with Escape', async () => {
    const { user } = await openSelector();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });
});
