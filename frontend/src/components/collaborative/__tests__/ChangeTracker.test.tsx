import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import ChangeTracker from '../ChangeTracker';
import { useChangeTracking } from '../../../hooks/useChangeTracking';

vi.mock('../../../hooks/useChangeTracking');

const mockedUseChangeTracking = vi.mocked(useChangeTracking);

describe('ChangeTracker', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('attributes changes from multiple authors correctly', () => {
    const changes = [
      {
        id: 'c1',
        draftId: 'draft-1',
        userId: 'u1',
        userName: 'Alice',
        field: 'amount' as const,
        oldValue: '100',
        newValue: '150',
        timestamp: 1000,
      },
      {
        id: 'c2',
        draftId: 'draft-1',
        userId: 'u2',
        userName: 'Bob',
        field: 'memo' as const,
        oldValue: 'old memo',
        newValue: 'new memo',
        timestamp: 2000,
      },
      {
        id: 'c3',
        draftId: 'draft-1',
        userId: 'u1',
        userName: 'Alice',
        field: 'recipient' as const,
        oldValue: 'GOLD',
        newValue: 'GNEW',
        timestamp: 3000,
      },
    ];

    mockedUseChangeTracking.mockReturnValue({
      changes,
      trackChange: vi.fn(),
      getChanges: vi.fn(() => []),
      getChangesByUser: (userId: string) => changes.filter((c) => c.userId === userId),
      getChangesByField: (field: string) => changes.filter((c) => c.field === field),
      clearChanges: vi.fn(),
    });

    render(<ChangeTracker draftId="draft-1" />);

    expect(screen.getByText('Alice')).toBeInTheDocument();
    expect(screen.getByText('Bob')).toBeInTheDocument();
    expect(screen.getByText('(2 changes)')).toBeInTheDocument();
    expect(screen.getByText('(1 change)')).toBeInTheDocument();
    expect(screen.getByText('amount')).toBeInTheDocument();
    expect(screen.getByText('memo')).toBeInTheDocument();
    expect(screen.getByText('recipient')).toBeInTheDocument();
    expect(screen.getByText('100')).toBeInTheDocument();
    expect(screen.getByText('150')).toBeInTheDocument();
    expect(screen.getByText('old memo')).toBeInTheDocument();
    expect(screen.getByText('new memo')).toBeInTheDocument();
  });

  it('shows changes in the order provided (supports out-of-order arrivals sorted by hook)', () => {
    // Hook is responsible for ordering; component should render the list it receives.
    // This simulates changes arriving out of order but hook returning newest-first.
    const changes = [
      {
        id: 'c-late',
        draftId: 'draft-1',
        userId: 'u1',
        userName: 'Alice',
        field: 'amount' as const,
        oldValue: '300-old',
        newValue: '300-new',
        timestamp: 3000,
      },
      {
        id: 'c-early',
        draftId: 'draft-1',
        userId: 'u1',
        userName: 'Alice',
        field: 'amount' as const,
        oldValue: '100-old',
        newValue: '100-new',
        timestamp: 1000,
      },
      {
        id: 'c-mid',
        draftId: 'draft-1',
        userId: 'u1',
        userName: 'Alice',
        field: 'amount' as const,
        oldValue: '200-old',
        newValue: '200-new',
        timestamp: 2000,
      },
    ];

    mockedUseChangeTracking.mockReturnValue({
      changes,
      trackChange: vi.fn(),
      getChanges: vi.fn(() => []),
      getChangesByUser: (userId: string) => changes.filter((c) => c.userId === userId),
      getChangesByField: (field: string) => changes.filter((c) => c.field === field),
      clearChanges: vi.fn(),
    });

    render(<ChangeTracker draftId="draft-1" />);

    const oldValues = screen.getAllByText(/-old$/);
    // Rendered in the same order as provided (newest-first from hook).
    expect(oldValues.map((n) => n.textContent)).toEqual(['300-old', '100-old', '200-old']);
  });

  it('filters by user so reviewing/accepting decisions can be scoped per author', () => {
    const changes = [
      {
        id: 'c1',
        draftId: 'draft-1',
        userId: 'u1',
        userName: 'Alice',
        field: 'amount' as const,
        oldValue: '100',
        newValue: '150',
        timestamp: 1000,
      },
      {
        id: 'c2',
        draftId: 'draft-1',
        userId: 'u2',
        userName: 'Bob',
        field: 'memo' as const,
        oldValue: 'old',
        newValue: 'new',
        timestamp: 2000,
      },
    ];

    mockedUseChangeTracking.mockReturnValue({
      changes,
      trackChange: vi.fn(),
      getChanges: vi.fn(() => []),
      getChangesByUser: (userId: string) => changes.filter((c) => c.userId === userId),
      getChangesByField: (field: string) => changes.filter((c) => c.field === field),
      clearChanges: vi.fn(),
    });

    render(<ChangeTracker draftId="draft-1" />);

    // Initially both authors visible
    expect(screen.getByText('Alice')).toBeInTheDocument();
    expect(screen.getByText('Bob')).toBeInTheDocument();

    // Filter to Alice only
    const [userSelect] = screen.getAllByRole('combobox');
    fireEvent.change(userSelect, { target: { value: 'u1' } });

    expect(screen.getByText('Alice')).toBeInTheDocument();
    expect(screen.queryByText('Bob')).not.toBeInTheDocument();
    expect(screen.getByText('100')).toBeInTheDocument();
    expect(screen.queryByText('old memo')).not.toBeInTheDocument();
  });
});
