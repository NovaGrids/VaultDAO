import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import SearchFilters, { type FilterFieldConfig, type FilterValue } from '../SearchFilters';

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
    ],
  },
  {
    key: 'category',
    label: 'Category',
    type: 'multi_select',
    options: [
      { value: 'payroll', label: 'Payroll' },
      { value: 'grant', label: 'Grant' },
    ],
  },
];

function renderFilters(values: FilterValue[] = []) {
  const onChange = vi.fn();
  const utils = render(<SearchFilters fields={FIELDS} values={values} onChange={onChange} />);
  fireEvent.click(screen.getByRole('button', { name: /^Filters/ }));
  return { ...utils, onChange };
}

function dateInputs(container: HTMLElement) {
  return container.querySelectorAll<HTMLInputElement>('input[type="date"]');
}

describe('SearchFilters', () => {
  it('is collapsed until the Filters button is clicked', () => {
    render(<SearchFilters fields={FIELDS} values={[]} onChange={vi.fn()} />);
    const toggle = screen.getByRole('button', { name: /^Filters/ });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByPlaceholderText('Search Title')).not.toBeInTheDocument();

    fireEvent.click(toggle);

    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByPlaceholderText('Search Title')).toBeInTheDocument();
  });

  it('emits a text filter', () => {
    const { onChange } = renderFilters();
    fireEvent.change(screen.getByPlaceholderText('Search Title'), { target: { value: 'pay' } });
    expect(onChange).toHaveBeenCalledWith([{ field: 'title', type: 'text', text: 'pay' }]);
  });

  it('updates an existing filter in place instead of appending', () => {
    const existing: FilterValue[] = [
      { field: 'title', type: 'text', text: 'pa' },
      { field: 'status', type: 'select', select: 'pending' },
    ];
    const { onChange } = renderFilters(existing);
    fireEvent.change(screen.getByPlaceholderText('Search Title'), { target: { value: 'pay' } });
    expect(onChange).toHaveBeenCalledWith([
      { field: 'title', type: 'text', text: 'pay' },
      { field: 'status', type: 'select', select: 'pending' },
    ]);
  });

  it('emits number range bounds and clears an emptied bound', () => {
    const { onChange, rerender } = renderFilters();
    fireEvent.change(screen.getByPlaceholderText('Min'), { target: { value: '100' } });
    expect(onChange).toHaveBeenLastCalledWith([
      { field: 'amount', type: 'number_range', numberMin: 100, numberMax: undefined },
    ]);

    const withRange: FilterValue[] = [{ field: 'amount', type: 'number_range', numberMin: 100, numberMax: 500 }];
    rerender(<SearchFilters fields={FIELDS} values={withRange} onChange={onChange} />);
    fireEvent.change(screen.getByPlaceholderText('Max'), { target: { value: '' } });
    expect(onChange).toHaveBeenLastCalledWith([
      { field: 'amount', type: 'number_range', numberMin: 100, numberMax: undefined },
    ]);
  });

  it('emits date range bounds', () => {
    const { onChange, container } = renderFilters();
    fireEvent.change(dateInputs(container)[0], { target: { value: '2026-03-01' } });
    expect(onChange).toHaveBeenLastCalledWith([
      { field: 'createdAt', type: 'date_range', dateFrom: '2026-03-01', dateTo: undefined },
    ]);
  });

  it('emits a select filter and clears it when "Any" is chosen', () => {
    const { onChange, rerender } = renderFilters();
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'executed' } });
    expect(onChange).toHaveBeenLastCalledWith([{ field: 'status', type: 'select', select: 'executed' }]);

    rerender(
      <SearchFilters
        fields={FIELDS}
        values={[{ field: 'status', type: 'select', select: 'executed' }]}
        onChange={onChange}
      />,
    );
    fireEvent.change(screen.getByRole('combobox'), { target: { value: '' } });
    expect(onChange).toHaveBeenLastCalledWith([{ field: 'status', type: 'select', select: undefined }]);
  });

  it('toggles multi-select options on and off', () => {
    const { onChange, rerender } = renderFilters();
    fireEvent.click(screen.getByRole('button', { name: 'Payroll' }));
    expect(onChange).toHaveBeenLastCalledWith([
      { field: 'category', type: 'multi_select', multiSelect: ['payroll'] },
    ]);

    rerender(
      <SearchFilters
        fields={FIELDS}
        values={[{ field: 'category', type: 'multi_select', multiSelect: ['payroll', 'grant'] }]}
        onChange={onChange}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Payroll' }));
    expect(onChange).toHaveBeenLastCalledWith([
      { field: 'category', type: 'multi_select', multiSelect: ['grant'] },
    ]);
  });

  it('removes a single filter', () => {
    const values: FilterValue[] = [
      { field: 'title', type: 'text', text: 'pay' },
      { field: 'status', type: 'select', select: 'pending' },
    ];
    const { onChange } = renderFilters(values);
    fireEvent.click(screen.getByRole('button', { name: 'Remove Title' }));
    expect(onChange).toHaveBeenCalledWith([{ field: 'status', type: 'select', select: 'pending' }]);
  });

  it('clears every filter', () => {
    const values: FilterValue[] = [
      { field: 'title', type: 'text', text: 'pay' },
      { field: 'amount', type: 'number_range', numberMin: 1 },
    ];
    const { onChange } = renderFilters(values);
    fireEvent.click(screen.getByRole('button', { name: 'Clear all' }));
    expect(onChange).toHaveBeenCalledWith([]);
  });

  it('hides "Clear all" when there are no filters', () => {
    renderFilters();
    expect(screen.queryByRole('button', { name: 'Clear all' })).not.toBeInTheDocument();
  });

  it('counts only filters that actually constrain results', () => {
    const values: FilterValue[] = [
      { field: 'title', type: 'text', text: '   ' },
      { field: 'amount', type: 'number_range', numberMin: 5 },
      { field: 'status', type: 'select', select: 'pending' },
      { field: 'category', type: 'multi_select', multiSelect: [] },
    ];
    render(<SearchFilters fields={FIELDS} values={values} onChange={vi.fn()} />);
    expect(screen.getByRole('button', { name: /^Filters/ })).toHaveTextContent(/^Filters2$/);
  });

  it('keeps special characters in text filters as literal text', () => {
    const { onChange } = renderFilters();
    const value = '<img src=x onerror=alert(1)> & (a+b)*';
    fireEvent.change(screen.getByPlaceholderText('Search Title'), { target: { value } });
    expect(onChange).toHaveBeenCalledWith([{ field: 'title', type: 'text', text: value }]);
    expect(document.querySelector('img')).toBeNull();
  });
});
