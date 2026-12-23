import { useState, useEffect } from 'react';
import { StrKey } from '@stellar/stellar-sdk';
import { useVaultContract } from '../hooks/useVaultContract';
import { useToast } from '../hooks/useToast';
import type { ListMode } from '../types';

interface RecipientListManagementProps {
    onClose?: () => void;
}

/**
 * Returns an error message when `address` cannot be used as a recipient, or null when it is valid.
 * Accepts Stellar account keys (G...) and Soroban contract addresses (C...), both checksum-verified.
 */
export function validateRecipientAddress(address: string, existing: string[]): string | null {
    if (!address) return 'Address is required';
    if (address.startsWith('C')) {
        if (!StrKey.isValidContract(address)) return 'Invalid contract address';
    } else if (!StrKey.isValidEd25519PublicKey(address)) {
        return 'Invalid Stellar address';
    }
    if (existing.includes(address)) return 'Address is already in the list';
    return null;
}

export default function RecipientListManagement({ onClose }: RecipientListManagementProps) {
    const { getListMode, setListMode, addToWhitelist, removeFromWhitelist,
        addToBlacklist, removeFromBlacklist, getWhitelistAddresses, getBlacklistAddresses } = useVaultContract();
    const { notify } = useToast();

    const [mode, setModeState] = useState<ListMode>('Disabled');
    const [newAddress, setNewAddress] = useState('');
    const [whitelistAddresses, setWhitelistAddresses] = useState<string[]>([]);
    const [blacklistAddresses, setBlacklistAddresses] = useState<string[]>([]);
    const [searchTerm, setSearchTerm] = useState('');
    const [isLoading, setIsLoading] = useState(false);
    const [csvImportText, setCsvImportText] = useState('');
    const [showImportModal, setShowImportModal] = useState(false);
    const [addError, setAddError] = useState<string | null>(null);
    const [importErrors, setImportErrors] = useState<string[]>([]);
    const [editingAddress, setEditingAddress] = useState<string | null>(null);
    const [editValue, setEditValue] = useState('');
    const [editError, setEditError] = useState<string | null>(null);

    useEffect(() => {
        loadRecipientLists();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const loadRecipientLists = async () => {
        try {
            const [currentMode, whitelist, blacklist] = await Promise.all([
                getListMode(),
                getWhitelistAddresses(),
                getBlacklistAddresses(),
            ]);
            setModeState(currentMode as ListMode);
            setWhitelistAddresses(whitelist);
            setBlacklistAddresses(blacklist);
        } catch (error) {
            console.error('Failed to load recipient lists:', error);
        }
    };

    const handleModeChange = async (newMode: ListMode) => {
        setIsLoading(true);
        try {
            await setListMode(newMode);
            setModeState(newMode);
            notify('config_updated', 'List mode updated successfully', 'success');
        } catch (error: unknown) {
            notify('config_updated', `Failed to update mode: ${error instanceof Error ? error instanceof Error ? error.message : "Failed" : "Failed"}`, 'error');
        } finally {
            setIsLoading(false);
        }
    };

    const handleAddAddress = async () => {
        const nextAddress = newAddress.trim();
        const existing = mode === 'Whitelist' ? whitelistAddresses : blacklistAddresses;
        const validationError = validateRecipientAddress(nextAddress, existing);
        if (validationError) {
            setAddError(validationError);
            notify('config_updated', validationError, 'error');
            return;
        }
        setAddError(null);

        setIsLoading(true);
        try {
            if (mode === 'Whitelist') {
                await addToWhitelist(nextAddress);
                setWhitelistAddresses((prev) => (prev.includes(nextAddress) ? prev : [...prev, nextAddress]));
                notify('config_updated', 'Address added to whitelist', 'success');
            } else if (mode === 'Blacklist') {
                await addToBlacklist(nextAddress);
                setBlacklistAddresses((prev) => (prev.includes(nextAddress) ? prev : [...prev, nextAddress]));
                notify('config_updated', 'Address added to blacklist', 'success');
            }
            setNewAddress('');
        } catch (error: unknown) {
            notify('config_updated', `Failed to add address: ${error instanceof Error ? error instanceof Error ? error.message : "Failed" : "Failed"}`, 'error');
        } finally {
            setIsLoading(false);
        }
    };

    const startEdit = (address: string) => {
        setEditingAddress(address);
        setEditValue(address);
        setEditError(null);
    };

    const cancelEdit = () => {
        setEditingAddress(null);
        setEditValue('');
        setEditError(null);
    };

    const handleSaveEdit = async () => {
        if (!editingAddress) return;
        const nextAddress = editValue.trim();
        if (nextAddress === editingAddress) {
            cancelEdit();
            return;
        }
        const existing = (mode === 'Whitelist' ? whitelistAddresses : blacklistAddresses)
            .filter(a => a !== editingAddress);
        const validationError = validateRecipientAddress(nextAddress, existing);
        if (validationError) {
            setEditError(validationError);
            notify('config_updated', validationError, 'error');
            return;
        }

        const previousAddress = editingAddress;
        setIsLoading(true);
        try {
            if (mode === 'Whitelist') {
                await addToWhitelist(nextAddress);
                await removeFromWhitelist(previousAddress);
                setWhitelistAddresses((prev) => prev.map(a => (a === previousAddress ? nextAddress : a)));
            } else if (mode === 'Blacklist') {
                await addToBlacklist(nextAddress);
                await removeFromBlacklist(previousAddress);
                setBlacklistAddresses((prev) => prev.map(a => (a === previousAddress ? nextAddress : a)));
            }
            notify('config_updated', 'Address updated', 'success');
            cancelEdit();
        } catch (error: unknown) {
            notify('config_updated', `Failed to update address: ${error instanceof Error ? error.message : "Failed"}`, 'error');
        } finally {
            setIsLoading(false);
        }
    };

    const handleRemoveAddress = async (address: string, listType: 'whitelist' | 'blacklist') => {
        setIsLoading(true);
        try {
            if (listType === 'whitelist') {
                await removeFromWhitelist(address);
                setWhitelistAddresses(whitelistAddresses.filter(a => a !== address));
                notify('config_updated', 'Address removed from whitelist', 'success');
            } else {
                await removeFromBlacklist(address);
                setBlacklistAddresses(blacklistAddresses.filter(a => a !== address));
                notify('config_updated', 'Address removed from blacklist', 'success');
            }
        } catch (error: unknown) {
            notify('config_updated', `Failed to remove address: ${error instanceof Error ? error instanceof Error ? error.message : "Failed" : "Failed"}`, 'error');
        } finally {
            setIsLoading(false);
        }
    };

    const handleImportCSV = () => {
        const rows = csvImportText.split('\n');
        const existing = mode === 'Whitelist' ? whitelistAddresses : blacklistAddresses;
        const addresses: string[] = [];
        const errors: string[] = [];

        rows.forEach((line, index) => {
            if (!line.trim()) return;
            const addr = line.trim().split(',')[0].trim();
            const rowError = validateRecipientAddress(addr, [...existing, ...addresses]);
            if (rowError) {
                errors.push(`Row ${index + 1}: ${rowError}${addr ? ` (${addr})` : ''}`);
            } else {
                addresses.push(addr);
            }
        });

        if (errors.length > 0) {
            setImportErrors(errors);
            notify('config_updated', `Import rejected: ${errors.length} invalid row${errors.length === 1 ? '' : 's'}`, 'error');
            return;
        }

        if (addresses.length === 0) {
            setImportErrors(['No valid addresses found in CSV']);
            notify('config_updated', 'No valid addresses found in CSV', 'error');
            return;
        }
        setImportErrors([]);

        Promise.allSettled(
            addresses.map(async (addr) => {
                if (mode === 'Whitelist') {
                    await addToWhitelist(addr);
                } else if (mode === 'Blacklist') {
                    await addToBlacklist(addr);
                }
            }),
        ).then(async () => {
            const [whitelist, blacklist] = await Promise.all([
                getWhitelistAddresses(),
                getBlacklistAddresses(),
            ]);
            setWhitelistAddresses(whitelist);
            setBlacklistAddresses(blacklist);
            notify('config_updated', `Imported ${addresses.length} addresses`, 'success');
            setCsvImportText('');
            setShowImportModal(false);
        });
    };

    const handleExportCSV = () => {
        const addresses = mode === 'Whitelist' ? whitelistAddresses : blacklistAddresses;
        const csv = addresses.map(addr => `${addr}`).join('\n');
        const blob = new Blob([csv], { type: 'text/csv' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${mode.toLowerCase()}_addresses.csv`;
        a.click();
        URL.revokeObjectURL(url);
        notify('config_updated', 'List exported successfully', 'success');
    };

    const currentList = mode === 'Whitelist' ? whitelistAddresses : blacklistAddresses;
    const filteredList = currentList.filter(addr =>
        addr.toLowerCase().includes(searchTerm.toLowerCase())
    );

    return (
        <div className="bg-white rounded-lg shadow-lg p-6 max-w-4xl mx-auto">
            <div className="flex justify-between items-center mb-6">
                <h2 className="text-2xl font-bold text-gray-900">Recipient List Management</h2>
                {onClose && (
                    <button onClick={onClose} className="text-gray-500 hover:text-gray-700">
                        <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                        </svg>
                    </button>
                )}
            </div>

            {/* Mode Selector */}
            <div className="mb-6">
                <label className="block text-sm font-medium text-gray-700 mb-2">List Mode</label>
                <div className="flex flex-wrap gap-2">
                    {(['Disabled', 'Whitelist', 'Blacklist'] as ListMode[]).map((m) => (
                        <button
                            key={m}
                            onClick={() => handleModeChange(m)}
                            disabled={isLoading}
                            className={`px-4 py-2 rounded-lg font-medium transition-colors ${mode === m
                                ? 'bg-blue-600 text-white'
                                : 'bg-gray-200 text-gray-700 hover:bg-gray-300'
                                } disabled:opacity-50`}
                        >
                            {m}
                        </button>
                    ))}
                </div>
                <p className="mt-2 text-sm text-gray-600">
                    {mode === 'Disabled' && 'No restrictions on recipients'}
                    {mode === 'Whitelist' && 'Only approved addresses can receive funds'}
                    {mode === 'Blacklist' && 'Blocked addresses cannot receive funds'}
                </p>
            </div>

            {mode !== 'Disabled' && (
                <>
                    {/* Add Address Form */}
                    <div className="mb-6">
                        <label className="block text-sm font-medium text-gray-700 mb-2">
                            Add Address to {mode}
                        </label>
                        <div className="flex flex-col sm:flex-row gap-2">
                            <input
                                type="text"
                                value={newAddress}
                                onChange={(e) => {
                                    setNewAddress(e.target.value);
                                    setAddError(null);
                                }}
                                placeholder="Enter Stellar address (G...)"
                                aria-label="New recipient address"
                                aria-invalid={addError ? true : undefined}
                                className="flex-1 px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                            />
                            <button
                                onClick={handleAddAddress}
                                disabled={isLoading || !newAddress.trim()}
                                className="px-6 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed"
                            >
                                Add
                            </button>
                        </div>
                        {addError && (
                            <p role="alert" className="mt-2 text-sm text-red-600">{addError}</p>
                        )}
                    </div>

                    {/* Search and Actions */}
                    <div className="mb-4 flex flex-col sm:flex-row gap-2 justify-between">
                        <input
                            type="text"
                            value={searchTerm}
                            onChange={(e) => setSearchTerm(e.target.value)}
                            placeholder="Search addresses..."
                            className="flex-1 px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                        />
                        <div className="flex gap-2">
                            <button
                                onClick={() => setShowImportModal(true)}
                                className="px-4 py-2 bg-green-600 text-white rounded-lg hover:bg-green-700"
                            >
                                Import CSV
                            </button>
                            <button
                                onClick={handleExportCSV}
                                disabled={currentList.length === 0}
                                className="px-4 py-2 bg-gray-600 text-white rounded-lg hover:bg-gray-700 disabled:opacity-50"
                            >
                                Export CSV
                            </button>
                        </div>
                    </div>

                    {/* Address List */}
                    <div className="border border-gray-300 rounded-lg overflow-hidden">
                        <div className="bg-gray-50 px-4 py-3 border-b border-gray-300">
                            <div className="flex justify-between items-center">
                                <span className="font-medium text-gray-700">
                                    {mode} Addresses ({filteredList.length})
                                </span>
                            </div>
                        </div>
                        <div className="max-h-96 overflow-y-auto">
                            {filteredList.length === 0 ? (
                                <div className="p-8 text-center text-gray-500">
                                    No addresses in {mode.toLowerCase()}
                                </div>
                            ) : (
                                <ul className="divide-y divide-gray-200">
                                    {filteredList.map((address) => (
                                        <li key={address} className="px-4 py-3 hover:bg-gray-50 flex justify-between items-center">
                                            {editingAddress === address ? (
                                                <div className="flex-1 flex flex-col gap-1">
                                                    <div className="flex flex-col sm:flex-row gap-2">
                                                        <input
                                                            type="text"
                                                            value={editValue}
                                                            onChange={(e) => {
                                                                setEditValue(e.target.value);
                                                                setEditError(null);
                                                            }}
                                                            aria-label="Edit recipient address"
                                                            aria-invalid={editError ? true : undefined}
                                                            className="flex-1 px-3 py-1 border border-gray-300 rounded font-mono text-sm"
                                                        />
                                                        <div className="flex gap-2">
                                                            <button
                                                                onClick={handleSaveEdit}
                                                                disabled={isLoading || !editValue.trim()}
                                                                className="px-3 py-1 bg-blue-600 text-white text-sm rounded hover:bg-blue-700 disabled:opacity-50"
                                                            >
                                                                Save
                                                            </button>
                                                            <button
                                                                onClick={cancelEdit}
                                                                className="px-3 py-1 bg-gray-300 text-gray-700 text-sm rounded hover:bg-gray-400"
                                                            >
                                                                Cancel
                                                            </button>
                                                        </div>
                                                    </div>
                                                    {editError && (
                                                        <p role="alert" className="text-sm text-red-600">{editError}</p>
                                                    )}
                                                </div>
                                            ) : (
                                                <>
                                                    <span className="font-mono text-sm text-gray-900 break-all">{address}</span>
                                                    <div className="ml-4 flex gap-2 flex-shrink-0">
                                                        <button
                                                            onClick={() => startEdit(address)}
                                                            disabled={isLoading}
                                                            aria-label={`Edit ${address}`}
                                                            className="px-3 py-1 bg-gray-200 text-gray-700 text-sm rounded hover:bg-gray-300 disabled:opacity-50"
                                                        >
                                                            Edit
                                                        </button>
                                                        <button
                                                            onClick={() => handleRemoveAddress(address, mode === 'Whitelist' ? 'whitelist' : 'blacklist')}
                                                            disabled={isLoading}
                                                            aria-label={`Remove ${address}`}
                                                            className="px-3 py-1 bg-red-600 text-white text-sm rounded hover:bg-red-700 disabled:opacity-50"
                                                        >
                                                            Remove
                                                        </button>
                                                    </div>
                                                </>
                                            )}
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </div>
                    </div>

                    {/* Statistics */}
                    <div className="mt-4 p-4 bg-blue-50 rounded-lg">
                        <h3 className="font-medium text-gray-900 mb-2">Statistics</h3>
                        <div className="grid grid-cols-2 gap-4 text-sm">
                            <div>
                                <span className="text-gray-600">Total Addresses:</span>
                                <span className="ml-2 font-semibold">{currentList.length}</span>
                            </div>
                            <div>
                                <span className="text-gray-600">Mode:</span>
                                <span className="ml-2 font-semibold">{mode}</span>
                            </div>
                        </div>
                    </div>
                </>
            )}

            {/* Import Modal */}
            {showImportModal && (
                <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center p-4 z-50">
                    <div className="bg-white rounded-lg p-6 max-w-lg w-full">
                        <h3 className="text-xl font-bold mb-4">Import Addresses from CSV</h3>
                        <p className="text-sm text-gray-600 mb-4">
                            Enter one address per line. Format: address or address,description
                        </p>
                        <textarea
                            value={csvImportText}
                            onChange={(e) => {
                                setCsvImportText(e.target.value);
                                setImportErrors([]);
                            }}
                            aria-label="CSV addresses"
                            placeholder="GXXXXXXX...&#10;GYYYYYYY...&#10;GZZZZZZZ..."
                            className="w-full h-48 px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent font-mono text-sm"
                        />
                        {importErrors.length > 0 && (
                            <ul role="alert" className="mt-3 max-h-32 overflow-y-auto text-sm text-red-600 list-disc pl-5">
                                {importErrors.map((err) => (
                                    <li key={err}>{err}</li>
                                ))}
                            </ul>
                        )}
                        <div className="mt-4 flex gap-2 justify-end">
                            <button
                                onClick={() => {
                                    setShowImportModal(false);
                                    setImportErrors([]);
                                }}
                                className="px-4 py-2 bg-gray-300 text-gray-700 rounded-lg hover:bg-gray-400"
                            >
                                Cancel
                            </button>
                            <button
                                onClick={handleImportCSV}
                                className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700"
                            >
                                Import
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
