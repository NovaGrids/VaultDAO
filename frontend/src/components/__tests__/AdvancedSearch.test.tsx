import { useMemo, useState } from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MemoryRouter, useLocation } from 'react-router-dom';
import AdvancedSearch from '../AdvancedSearch';
import type { FilterFieldConfig, FilterValue } from '../SearchFilters';
import { applyFilters } from '../../utils/search';

// ── Fixtures ───────────────────────────────────────────────────────────────────

type Row = {
  id: string;
  title: string;
  status: string;
  amount: number;
  createdAt: string;
  category: string;
};

const ROWS: Row[] = [
  { id: '1', title: 'Pay Alice', status: 'pending', amount: 100, createdAt: '2026-01-05', category: 'payroll' },
  { id: '2', title: 'Pay Bob', status: 'executed', amount: 500, createdAt: '2026-02-10', category: 'payroll' },
  { id: '3', title: 'Grant <b>bold</b>', status: 'rejected', amount: 1500, createdAt: '2026-03-15', category: 'grant' },
  { id: '4', title: 'Refund (a+b)*', status: 'executed', amount: 50, createdAt: '2026-03-20', category: 'refund' },
];
const ALL_TITLES = ROWS.map((r) => r.title);

const FIELDS: FilterFieldConfig[] = [
  { key: 'title', label: 'Title', type: 'text' },
  { key: 'amount', label: 'Amount', type: 'number_range' },
  { key: 'createdAt', label: 'Created', type: 'date_range' },
  {
    key: 'status',
    label: 'Status',
    type: 'select',
    options: [
      { value: 'pending', label: 'Pending' },
      { value: 'executed', label: 'Executed' },
      { value: 'rejected', label: 'Rejected' },
    ],
  },
  {
    key: 'category',
    label: 'Category',
    type: 'multi_select',
    options: [
      { value: 'payroll', label: 'Payroll' },
      { value: 'grant', label: 'Grant' },
      { value: 'refund', label: 'Refund' },
    ],
  },
];
const FIELD_KEYS = new Set(FIELDS.map((f) => f.key));

// ── Harness ────────────────────────────────────────────────────────────────────

/** A page that owns query + filter state and filters ROWS the way real pages do. */
function Harness({ onSearch, onQueryChange }: { onSearch?: (q: string) => void; onQueryChange?: (q: string) => void }) {
  const [query, setQuery] = useState('');
  const [filters, setFilters] = useState<FilterValue[]>([]);
  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matched = q ? ROWS.filter((r) => r.title.toLowerCase().includes(q)) : ROWS;
    return applyFilters(matched, filters, FIELD_KEYS);
  }, [query, filters]);

  return (
    <>
      <AdvancedSearch
        value={query}
        onChange={(q) => {
          onQueryChange?.(q);
          setQuery(q);
        }}
        filterFields={FIELDS}
        filterValues={filters}
        onFilterChange={setFilters}
        onSearch={onSearch}
        results={results}
        showSavedSearches={false}
        voiceSearchEnabled={false}
        persistenceKey="s"
      />
      <ul data-testid="results">
        {results.map((r) => (
          <li key={r.id}>{r.title}</li>
        ))}
      </ul>
    </>
  );
}

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{location.search}</output>;
}

function renderSearch(props: Parameters<typeof Harness>[0] = {}, initialEntry = '/') {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <Harness {...props} />
      <LocationProbe />
    </MemoryRouter>,
  );
}

function resultTitles(): string[] {
  return within(screen.getByTestId('results'))
    .queryAllByRole('listitem')
    .map((li) => li.textContent ?? '');
}

function urlParams(): URLSearchParams {
  return new URLSearchParams(screen.getByTestId('location').textContent ?? '');
}

function searchInput(): HTMLInputElement {
  return screen.getByRole('searchbox') as HTMLInputElement;
}

function typeQuery(value: string) {
  fireEvent.change(searchInput(), { target: { value } });
}

function openFilters() {
  fireEvent.click(screen.getByRole('button', { name: /^Filters/ }));
}

// ── Tests ──────────────────────────────────────────────────────────────────────

describe('AdvancedSearch', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('shows every row when there is no query or filter', () => {
    renderSearch();
    expect(resultTitles()).toEqual(ALL_TITLES);
    expect(screen.getByRole('button', { name: /Export \(4\)/ })).toBeEnabled();
  });

  describe('query', () => {
    it('updates the query (debounced), the results and the URL', async () => {
      const onQueryChange = vi.fn();
      renderSearch({ onQueryChange });

      typeQuery('pay');
      expect(onQueryChange).not.toHaveBeenCalled();

      await waitFor(() => expect(resultTitles()).toEqual(['Pay Alice', 'Pay Bob']));
      expect(onQueryChange).toHaveBeenLastCalledWith('pay');
      expect(screen.getByText('2 results')).toBeInTheDocument();
      expect(urlParams().get('s.q')).toBe('pay');
    });

    it('only forwards the final value when typing quickly', async () => {
      const onQueryChange = vi.fn();
      renderSearch({ onQueryChange });

      typeQuery('p');
      typeQuery('pa');
      typeQuery('pay b');

      await waitFor(() => expect(resultTitles()).toEqual(['Pay Bob']));
      expect(onQueryChange).toHaveBeenCalledTimes(1);
      expect(onQueryChange).toHaveBeenCalledWith('pay b');
      expect(screen.getByText('1 result')).toBeInTheDocument();
    });

    it('submits the trimmed query on Enter and records it in history', async () => {
      const onSearch = vi.fn();
      renderSearch({ onSearch });

      typeQuery('  pay  ');
      await waitFor(() => expect(urlParams().get('s.q')).toBe('  pay  '));
      fireEvent.keyDown(searchInput(), { key: 'Enter' });

      expect(onSearch).toHaveBeenCalledWith('pay');
      expect(JSON.parse(localStorage.getItem('vaultdao_search_history') ?? '[]')).toEqual(['pay']);
    });

    it('restores the full list when the query is cleared', async () => {
      renderSearch();
      typeQuery('bob');
      await waitFor(() => expect(resultTitles()).toEqual(['Pay Bob']));

      typeQuery('');

      await waitFor(() => expect(resultTitles()).toEqual(ALL_TITLES));
      expect(urlParams().has('s.q')).toBe(false);
    });

    it('restores the query from the URL on load', async () => {
      renderSearch({}, '/?s.q=refund');
      await waitFor(() => expect(searchInput()).toHaveValue('refund'));
      expect(resultTitles()).toEqual(['Refund (a+b)*']);
    });
  });

  describe('filters', () => {
    it('applies a text filter', () => {
      renderSearch();
      openFilters();
      fireEvent.change(screen.getByPlaceholderText('Search Title'), { target: { value: 'alice' } });
      expect(resultTitles()).toEqual(['Pay Alice']);
      expect(urlParams().get('s.f.title')).toBe('alice');
    });

    it('applies a number range filter', () => {
      renderSearch();
      openFilters();
      fireEvent.change(screen.getByPlaceholderText('Min'), { target: { value: '100' } });
      expect(resultTitles()).toEqual(['Pay Alice', 'Pay Bob', 'Grant <b>bold</b>']);
      fireEvent.change(screen.getByPlaceholderText('Max'), { target: { value: '600' } });
      expect(resultTitles()).toEqual(['Pay Alice', 'Pay Bob']);
      expect(urlParams().get('s.f.amount.min')).toBe('100');
      expect(urlParams().get('s.f.amount.max')).toBe('600');
    });

    it('applies a date range filter', () => {
      const { container } = renderSearch();
      openFilters();
      const [from, to] = Array.from(container.querySelectorAll<HTMLInputElement>('input[type="date"]'));
      fireEvent.change(from, { target: { value: '2026-02-01' } });
      expect(resultTitles()).toEqual(['Pay Bob', 'Grant <b>bold</b>', 'Refund (a+b)*']);
      fireEvent.change(to, { target: { value: '2026-03-16' } });
      expect(resultTitles()).toEqual(['Pay Bob', 'Grant <b>bold</b>']);
    });

    it('applies a select filter', () => {
      renderSearch();
      openFilters();
      fireEvent.change(screen.getByRole('combobox'), { target: { value: 'executed' } });
      expect(resultTitles()).toEqual(['Pay Bob', 'Refund (a+b)*']);
      expect(urlParams().get('s.f.status')).toBe('executed');
    });

    it('applies a multi-select filter', () => {
      renderSearch();
      openFilters();
      fireEvent.click(screen.getByRole('button', { name: 'Grant' }));
      expect(resultTitles()).toEqual(['Grant <b>bold</b>']);
      fireEvent.click(screen.getByRole('button', { name: 'Refund' }));
      expect(resultTitles()).toEqual(['Grant <b>bold</b>', 'Refund (a+b)*']);
      expect(urlParams().getAll('s.f.category')).toEqual(['grant', 'refund']);
    });

    it('combines the query with filters', async () => {
      renderSearch();
      typeQuery('pay');
      await waitFor(() => expect(resultTitles()).toEqual(['Pay Alice', 'Pay Bob']));

      openFilters();
      fireEvent.change(screen.getByRole('combobox'), { target: { value: 'pending' } });

      expect(resultTitles()).toEqual(['Pay Alice']);
      expect(screen.getByText('1 result')).toBeInTheDocument();
    });

    it('restores the full list and URL when "Clear all" is clicked', () => {
      renderSearch();
      openFilters();
      fireEvent.change(screen.getByRole('combobox'), { target: { value: 'executed' } });
      fireEvent.change(screen.getByPlaceholderText('Min'), { target: { value: '100' } });
      expect(resultTitles()).toEqual(['Pay Bob']);

      fireEvent.click(screen.getByRole('button', { name: 'Clear all' }));

      expect(resultTitles()).toEqual(ALL_TITLES);
      expect([...urlParams().keys()].filter((k) => k.startsWith('s.f.'))).toEqual([]);
      expect(screen.getByRole('button', { name: /^Filters/ })).toHaveTextContent(/^Filters$/);
    });

    it('restores the rows hidden by a single filter when it is removed', () => {
      renderSearch();
      openFilters();
      fireEvent.change(screen.getByRole('combobox'), { target: { value: 'rejected' } });
      fireEvent.change(screen.getByPlaceholderText('Search Title'), { target: { value: 'grant' } });
      expect(resultTitles()).toEqual(['Grant <b>bold</b>']);

      fireEvent.click(screen.getByRole('button', { name: 'Remove Status' }));
      expect(resultTitles()).toEqual(['Grant <b>bold</b>']);
      fireEvent.click(screen.getByRole('button', { name: 'Remove Title' }));
      expect(resultTitles()).toEqual(ALL_TITLES);
    });

    it('restores filters from the URL on load', async () => {
      renderSearch({}, '/?s.f.status=executed&s.f.amount.min=100');
      await waitFor(() => expect(resultTitles()).toEqual(['Pay Bob']));
    });
  });

  describe('special characters', () => {
    it('treats HTML in the query as plain text', async () => {
      const onQueryChange = vi.fn();
      renderSearch({ onQueryChange });
      const payload = '<img src=x onerror="window.__xss=1">';

      typeQuery(payload);

      await waitFor(() => expect(onQueryChange).toHaveBeenCalledWith(payload));
      expect(searchInput()).toHaveValue(payload);
      expect(document.querySelector('img')).toBeNull();
      expect((window as unknown as { __xss?: number }).__xss).toBeUndefined();
      expect(resultTitles()).toEqual([]);
      expect(screen.getByText('0 results')).toBeInTheDocument();
    });

    it('matches rows whose text contains regex metacharacters', async () => {
      renderSearch();
      typeQuery('(a+b)*');
      await waitFor(() => expect(resultTitles()).toEqual(['Refund (a+b)*']));
    });

    it('renders stored rows with markup as text, not HTML', async () => {
      renderSearch();
      typeQuery('<b>');
      await waitFor(() => expect(resultTitles()).toEqual(['Grant <b>bold</b>']));
      expect(within(screen.getByTestId('results')).queryByText('bold', { selector: 'b' })).toBeNull();
    });

    it('round-trips URL-reserved characters through the URL', async () => {
      const query = 'a&b=c?d#e %';
      renderSearch();
      typeQuery(query);
      await waitFor(() => expect(urlParams().get('s.q')).toBe(query));
      // Only one query param: "&" and "=" did not split it into extra params.
      expect([...urlParams().keys()]).toEqual(['s.q']);
    });

    it('decodes encoded special characters from the URL', async () => {
      renderSearch({}, `/?s.q=${encodeURIComponent('<script>alert(1)</script>')}`);
      await waitFor(() => expect(searchInput()).toHaveValue('<script>alert(1)</script>'));
      expect(document.querySelectorAll('script')).toHaveLength(0);
    });

    it('shows history suggestions containing markup as plain text', () => {
      localStorage.setItem('vaultdao_search_history', JSON.stringify(['<i>italic</i> & co']));
      renderSearch();

      fireEvent.focus(searchInput());

      const listbox = screen.getByRole('listbox');
      expect(within(listbox).getByText('<i>italic</i> & co')).toBeInTheDocument();
      expect(listbox.querySelector('i')).toBeNull();
    });
  });
});
