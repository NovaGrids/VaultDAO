import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { StrKey } from '@stellar/stellar-sdk';
import RecipientListManagement, { validateRecipientAddress } from '../RecipientListManagement';

// ── Mocks ──────────────────────────────────────────────────────────────────────

const mockNotify = vi.fn();
const contract = {
  getListMode: vi.fn(),
  setListMode: vi.fn(),
  addToWhitelist: vi.fn(),
  removeFromWhitelist: vi.fn(),
  addToBlacklist: vi.fn(),
  removeFromBlacklist: vi.fn(),
  getWhitelistAddresses: vi.fn(),
  getBlacklistAddresses: vi.fn(),
};

vi.mock('../../hooks/useVaultContract', () => ({
  useVaultContract: () => contract,
}));

vi.mock('../../hooks/useToast', () => ({
  useToast: () => ({ notify: mockNotify }),
}));

// ── Fixtures ───────────────────────────────────────────────────────────────────

const ACCOUNT_A = StrKey.encodeEd25519PublicKey(Buffer.alloc(32, 1));
const ACCOUNT_B = StrKey.encodeEd25519PublicKey(Buffer.alloc(32, 2));
const ACCOUNT_C = StrKey.encodeEd25519PublicKey(Buffer.alloc(32, 3));
const CONTRACT_ADDR = StrKey.encodeContract(Buffer.alloc(32, 7));

/** Same shape as a real key, but with the checksum broken. */
function corrupt(address: string): string {
  const last = address[address.length - 1];
  return address.slice(0, -1) + (last === 'A' ? 'B' : 'A');
}

function setupContract(whitelist: string[] = [ACCOUNT_A]) {
  let current = [...whitelist];
  contract.getListMode.mockResolvedValue('Whitelist');
  contract.setListMode.mockResolvedValue(undefined);
  contract.getWhitelistAddresses.mockImplementation(async () => [...current]);
  contract.getBlacklistAddresses.mockResolvedValue([]);
  contract.addToWhitelist.mockImplementation(async (addr: string) => {
    if (!current.includes(addr)) current = [...current, addr];
  });
  contract.removeFromWhitelist.mockImplementation(async (addr: string) => {
    current = current.filter((a) => a !== addr);
  });
  contract.addToBlacklist.mockResolvedValue(undefined);
  contract.removeFromBlacklist.mockResolvedValue(undefined);
}

async function renderLoaded(whitelist: string[] = [ACCOUNT_A]) {
  setupContract(whitelist);
  render(<RecipientListManagement />);
  await screen.findByText(`Whitelist Addresses (${whitelist.length})`);
}

function addAddress(value: string) {
  fireEvent.change(screen.getByLabelText('New recipient address'), { target: { value } });
  fireEvent.click(screen.getByRole('button', { name: 'Add' }));
}

function listedAddresses(): string[] {
  const list = screen.queryByRole('list');
  if (!list) return [];
  return within(list)
    .queryAllByRole('listitem')
    .map((li) => li.querySelector('span.font-mono')?.textContent ?? '');
}

// ── Tests ──────────────────────────────────────────────────────────────────────

describe('validateRecipientAddress', () => {
  it('accepts a valid account key and a valid contract address', () => {
    expect(validateRecipientAddress(ACCOUNT_B, [])).toBeNull();
    expect(validateRecipientAddress(CONTRACT_ADDR, [])).toBeNull();
  });

  it('rejects empty, malformed and checksum-broken account keys', () => {
    expect(validateRecipientAddress('', [])).toBe('Address is required');
    expect(validateRecipientAddress('GABC', [])).toBe('Invalid Stellar address');
    expect(validateRecipientAddress('not-an-address', [])).toBe('Invalid Stellar address');
    expect(validateRecipientAddress(ACCOUNT_B.toLowerCase(), [])).toBe('Invalid Stellar address');
    expect(validateRecipientAddress(corrupt(ACCOUNT_B), [])).toBe('Invalid Stellar address');
  });

  it('rejects malformed and checksum-broken contract addresses', () => {
    expect(validateRecipientAddress('CABC', [])).toBe('Invalid contract address');
    expect(validateRecipientAddress(corrupt(CONTRACT_ADDR), [])).toBe('Invalid contract address');
  });

  it('rejects duplicates', () => {
    expect(validateRecipientAddress(ACCOUNT_A, [ACCOUNT_A])).toBe('Address is already in the list');
  });
});

describe('RecipientListManagement', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('address validation on add', () => {
    it.each([
      ['a malformed account key', 'GABC123', 'Invalid Stellar address'],
      ['an account key with a bad checksum', corrupt(ACCOUNT_B), 'Invalid Stellar address'],
      ['a malformed contract address', 'CNOTACONTRACT', 'Invalid contract address'],
      ['a contract address with a bad checksum', corrupt(CONTRACT_ADDR), 'Invalid contract address'],
      ['an address already in the list', ACCOUNT_A, 'Address is already in the list'],
    ])('rejects %s', async (_label, input, message) => {
      await renderLoaded();

      addAddress(input);

      expect(await screen.findByRole('alert')).toHaveTextContent(message);
      expect(mockNotify).toHaveBeenCalledWith('config_updated', message, 'error');
      expect(contract.addToWhitelist).not.toHaveBeenCalled();
      expect(listedAddresses()).toEqual([ACCOUNT_A]);
    });

    it('trims whitespace before checking for duplicates', async () => {
      await renderLoaded();

      addAddress(`  ${ACCOUNT_A}  `);

      expect(await screen.findByRole('alert')).toHaveTextContent('Address is already in the list');
      expect(contract.addToWhitelist).not.toHaveBeenCalled();
    });

    it('clears the inline error once the input changes', async () => {
      await renderLoaded();
      addAddress('GABC');
      await screen.findByRole('alert');

      fireEvent.change(screen.getByLabelText('New recipient address'), { target: { value: 'GAB' } });

      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });
  });

  describe('add, edit and remove flows', () => {
    it('adds a valid account address to the list', async () => {
      await renderLoaded();

      addAddress(ACCOUNT_B);

      await screen.findByText('Whitelist Addresses (2)');
      expect(contract.addToWhitelist).toHaveBeenCalledWith(ACCOUNT_B);
      expect(listedAddresses()).toEqual([ACCOUNT_A, ACCOUNT_B]);
      expect(screen.getByLabelText('New recipient address')).toHaveValue('');
      expect(mockNotify).toHaveBeenCalledWith('config_updated', 'Address added to whitelist', 'success');
    });

    it('adds a valid contract address to the list', async () => {
      await renderLoaded();

      addAddress(CONTRACT_ADDR);

      await screen.findByText('Whitelist Addresses (2)');
      expect(contract.addToWhitelist).toHaveBeenCalledWith(CONTRACT_ADDR);
      expect(listedAddresses()).toContain(CONTRACT_ADDR);
    });

    it('keeps the list unchanged when the contract call fails', async () => {
      await renderLoaded();
      contract.addToWhitelist.mockRejectedValueOnce(new Error('tx failed'));

      addAddress(ACCOUNT_B);

      await waitFor(() =>
        expect(mockNotify).toHaveBeenCalledWith('config_updated', 'Failed to add address: tx failed', 'error'),
      );
      expect(listedAddresses()).toEqual([ACCOUNT_A]);
    });

    it('edits an address in place', async () => {
      await renderLoaded([ACCOUNT_A, ACCOUNT_B]);

      fireEvent.click(screen.getByRole('button', { name: `Edit ${ACCOUNT_A}` }));
      fireEvent.change(screen.getByLabelText('Edit recipient address'), { target: { value: ACCOUNT_C } });
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));

      await waitFor(() => expect(listedAddresses()).toEqual([ACCOUNT_C, ACCOUNT_B]));
      expect(contract.addToWhitelist).toHaveBeenCalledWith(ACCOUNT_C);
      expect(contract.removeFromWhitelist).toHaveBeenCalledWith(ACCOUNT_A);
      expect(mockNotify).toHaveBeenCalledWith('config_updated', 'Address updated', 'success');
    });

    it('rejects an invalid edit and keeps the original address', async () => {
      await renderLoaded([ACCOUNT_A, ACCOUNT_B]);

      fireEvent.click(screen.getByRole('button', { name: `Edit ${ACCOUNT_A}` }));
      fireEvent.change(screen.getByLabelText('Edit recipient address'), { target: { value: corrupt(ACCOUNT_C) } });
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));

      expect(await screen.findByRole('alert')).toHaveTextContent('Invalid Stellar address');
      expect(contract.addToWhitelist).not.toHaveBeenCalled();
      expect(contract.removeFromWhitelist).not.toHaveBeenCalled();

      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(listedAddresses()).toEqual([ACCOUNT_A, ACCOUNT_B]);
    });

    it('rejects an edit that duplicates another entry', async () => {
      await renderLoaded([ACCOUNT_A, ACCOUNT_B]);

      fireEvent.click(screen.getByRole('button', { name: `Edit ${ACCOUNT_A}` }));
      fireEvent.change(screen.getByLabelText('Edit recipient address'), { target: { value: ACCOUNT_B } });
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));

      expect(await screen.findByRole('alert')).toHaveTextContent('Address is already in the list');
      expect(contract.addToWhitelist).not.toHaveBeenCalled();
    });

    it('removes an address from the list', async () => {
      await renderLoaded([ACCOUNT_A, ACCOUNT_B]);

      fireEvent.click(screen.getByRole('button', { name: `Remove ${ACCOUNT_A}` }));

      await screen.findByText('Whitelist Addresses (1)');
      expect(contract.removeFromWhitelist).toHaveBeenCalledWith(ACCOUNT_A);
      expect(listedAddresses()).toEqual([ACCOUNT_B]);
    });
  });

  describe('CSV import', () => {
    async function importCsv(text: string) {
      fireEvent.click(screen.getByRole('button', { name: 'Import CSV' }));
      fireEvent.change(screen.getByLabelText('CSV addresses'), { target: { value: text } });
      fireEvent.click(screen.getByRole('button', { name: 'Import' }));
    }

    it('imports a fully valid list', async () => {
      await renderLoaded();

      await importCsv(`${ACCOUNT_B},Payroll\n\n${CONTRACT_ADDR}\n`);

      await screen.findByText('Whitelist Addresses (3)');
      expect(contract.addToWhitelist).toHaveBeenCalledWith(ACCOUNT_B);
      expect(contract.addToWhitelist).toHaveBeenCalledWith(CONTRACT_ADDR);
      expect(mockNotify).toHaveBeenCalledWith('config_updated', 'Imported 2 addresses', 'success');
      expect(screen.queryByLabelText('CSV addresses')).not.toBeInTheDocument();
    });

    it('validates every row and reports each error with its row number', async () => {
      await renderLoaded();
      const badChecksum = corrupt(ACCOUNT_C);

      await importCsv(
        [
          ACCOUNT_B, // row 1: valid
          'GBADADDRESS', // row 2: malformed
          ACCOUNT_A, // row 3: already in the list
          ACCOUNT_B, // row 4: duplicate of row 1
          'CBADCONTRACT,desc', // row 5: malformed contract
          badChecksum, // row 6: bad checksum
        ].join('\n'),
      );

      const alert = await screen.findByRole('alert');
      const rows = within(alert).getAllByRole('listitem').map((li) => li.textContent);
      expect(rows).toEqual([
        'Row 2: Invalid Stellar address (GBADADDRESS)',
        `Row 3: Address is already in the list (${ACCOUNT_A})`,
        `Row 4: Address is already in the list (${ACCOUNT_B})`,
        'Row 5: Invalid contract address (CBADCONTRACT)',
        `Row 6: Invalid Stellar address (${badChecksum})`,
      ]);
      expect(mockNotify).toHaveBeenCalledWith('config_updated', 'Import rejected: 5 invalid rows', 'error');
    });

    it('imports nothing when any row is invalid', async () => {
      await renderLoaded();

      await importCsv(`${ACCOUNT_B}\nnope`);

      await screen.findByRole('alert');
      expect(contract.addToWhitelist).not.toHaveBeenCalled();
      expect(screen.getByLabelText('CSV addresses')).toBeInTheDocument();
      expect(listedAddresses()).toEqual([ACCOUNT_A]);
    });

    it('rejects an import with no addresses', async () => {
      await renderLoaded();

      await importCsv('   \n\n');

      expect(await screen.findByRole('alert')).toHaveTextContent('No valid addresses found in CSV');
      expect(contract.addToWhitelist).not.toHaveBeenCalled();
    });
  });
});
