import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, beforeEach, afterEach, vi, type MockInstance } from 'vitest';
import ExportModal, { type ExportDatasets, type ExportModalProps } from '../ExportModal';
import { downloadCsv, downloadJson, generatePdf } from '../../../utils/vaultDataExport';

vi.mock('../../../utils/vaultDataExport', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../utils/vaultDataExport')>();
  return {
    ...actual,
    downloadCsv: vi.fn(),
    downloadJson: vi.fn(),
    generatePdf: vi.fn(),
  };
});

const VAULT_ADDRESS = 'CABCDE234567ABCDE234567ABCDE234567ABCDE234567ABCDE234567';

const datasets: ExportDatasets = {
  proposals: [
    { id: 'p1', title: 'Pay team', createdAt: '2026-01-10T12:00:00Z' },
    { id: 'p2', title: 'Buy servers', createdAt: '2026-01-20T12:00:00Z' },
    { id: 'p3', title: 'Out of range', createdAt: '2026-03-01T12:00:00Z' },
  ],
  activity: [{ id: 'a1', action: 'approve', timestamp: '2026-01-15T12:00:00Z' }],
  transactions: [
    { id: 't1', amount: 100, token: 'XLM', timestamp: '2026-01-05T12:00:00Z' },
    { id: 't2', amount: 50, token: 'XLM', timestamp: '2026-01-25T12:00:00Z' },
  ],
};

function renderModal(props: Partial<ExportModalProps> = {}) {
  const onClose = vi.fn();
  const onExported = vi.fn();
  const utils = render(
    <ExportModal
      isOpen
      onClose={onClose}
      onExported={onExported}
      vaultName="Main Vault"
      vaultAddress={VAULT_ADDRESS}
      datasets={datasets}
      {...props}
    />
  );
  return { ...utils, onClose, onExported };
}

function setRange(start: string, end: string) {
  fireEvent.change(screen.getByLabelText('Start date'), { target: { value: start } });
  fireEvent.change(screen.getByLabelText('End date'), { target: { value: end } });
}

function setFormat(format: 'csv' | 'json' | 'pdf') {
  fireEvent.change(screen.getByLabelText('Format'), { target: { value: format } });
}

function exportButton() {
  return screen.getByRole('button', { name: 'Export' });
}

describe('ExportModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders nothing when closed', () => {
    const { container } = renderModal({ isOpen: false });
    expect(container).toBeEmptyDOMElement();
  });

  it('lists every data type and format option', () => {
    renderModal();
    const dataTypes = Array.from(
      (screen.getByLabelText('Data type') as HTMLSelectElement).options
    ).map((o) => o.value);
    const formats = Array.from((screen.getByLabelText('Format') as HTMLSelectElement).options).map(
      (o) => o.value
    );
    expect(dataTypes).toEqual(['proposals', 'activity', 'transactions', 'financial summary']);
    expect(formats).toEqual(['csv', 'json', 'pdf']);
  });

  describe('export formats', () => {
    it('CSV export downloads the filtered rows and reports CSV metadata', () => {
      const { onExported, onClose } = renderModal();
      setRange('2026-01-01', '2026-01-31');
      setFormat('csv');
      fireEvent.click(exportButton());

      expect(downloadCsv).toHaveBeenCalledTimes(1);
      const [headers, rows, filename] = vi.mocked(downloadCsv).mock.calls[0];
      expect(headers).toEqual(['id', 'title', 'createdAt']);
      expect(rows.map((r) => r.id)).toEqual(['p1', 'p2']);
      expect(filename).toMatch(/^main_vault_proposals_\d{8}_\d{6}\.csv$/);

      expect(downloadJson).not.toHaveBeenCalled();
      expect(generatePdf).not.toHaveBeenCalled();

      expect(onExported).toHaveBeenCalledWith(
        expect.objectContaining({
          vaultName: 'Main Vault',
          vaultAddress: VAULT_ADDRESS,
          dataType: 'proposals',
          format: 'csv',
          filename,
          rowCount: 2,
          mimeType: 'text/csv;charset=utf-8',
        })
      );
      const meta = onExported.mock.calls[0][0];
      expect(atob(meta.storedContent)).toContain('p1,Pay team');
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('JSON export downloads JSON and reports JSON metadata', () => {
      const { onExported } = renderModal();
      setRange('2026-01-01', '2026-01-31');
      setFormat('json');
      fireEvent.click(exportButton());

      expect(downloadJson).toHaveBeenCalledTimes(1);
      const [headers, rows, filename] = vi.mocked(downloadJson).mock.calls[0];
      expect(headers).toEqual(['id', 'title', 'createdAt']);
      expect(rows).toHaveLength(2);
      expect(filename).toMatch(/\.json$/);
      expect(downloadCsv).not.toHaveBeenCalled();
      expect(generatePdf).not.toHaveBeenCalled();

      const meta = onExported.mock.calls[0][0];
      expect(meta.format).toBe('json');
      expect(meta.mimeType).toBe('application/json;charset=utf-8');
      expect(JSON.parse(atob(meta.storedContent))).toHaveLength(2);
    });

    it('PDF export generates a PDF with the vault and period in the subtitle', () => {
      const { onExported } = renderModal();
      setRange('2026-01-01', '2026-01-31');
      setFormat('pdf');
      fireEvent.click(exportButton());

      expect(generatePdf).toHaveBeenCalledTimes(1);
      const options = vi.mocked(generatePdf).mock.calls[0][0];
      expect(options.title).toBe('Main Vault');
      expect(options.subtitle).toBe(`Vault: ${VAULT_ADDRESS} | Period: 2026-01-01 – 2026-01-31`);
      expect(options.headers).toEqual(['id', 'title', 'createdAt']);
      expect(options.rows).toHaveLength(2);
      expect(options.summary).toBeUndefined();
      expect(options.filename).toMatch(/\.pdf$/);
      expect(downloadCsv).not.toHaveBeenCalled();
      expect(downloadJson).not.toHaveBeenCalled();

      const meta = onExported.mock.calls[0][0];
      expect(meta.format).toBe('pdf');
      expect(meta.storedContent).toBeUndefined();
      expect(meta.mimeType).toBeUndefined();
    });

    it('PDF export of transactions includes a financial summary', () => {
      renderModal({ initialDataType: 'transactions' });
      setRange('2026-01-01', '2026-01-31');
      setFormat('pdf');
      fireEvent.click(exportButton());

      const options = vi.mocked(generatePdf).mock.calls[0][0];
      expect(options.summary).toEqual(
        expect.arrayContaining([
          { label: 'Total rows', value: '2' },
          { label: 'Total amount', value: (150).toLocaleString() },
        ])
      );
    });

    it('financial summary exports label/value rows instead of raw transactions', () => {
      const { onExported } = renderModal();
      fireEvent.change(screen.getByLabelText('Data type'), {
        target: { value: 'financial summary' },
      });
      setRange('2026-01-01', '2026-01-31');
      setFormat('csv');
      fireEvent.click(exportButton());

      const [headers, rows] = vi.mocked(downloadCsv).mock.calls[0];
      expect(headers).toEqual(['label', 'value']);
      expect(rows).toContainEqual({ label: 'Total rows', value: '2' });
      expect(onExported.mock.calls[0][0].dataType).toBe('financial summary');
    });

    it('uses the selected data type dataset', () => {
      renderModal();
      fireEvent.change(screen.getByLabelText('Data type'), { target: { value: 'activity' } });
      setRange('2026-01-01', '2026-01-31');
      fireEvent.click(exportButton());

      const [headers, rows, filename] = vi.mocked(downloadCsv).mock.calls[0];
      expect(headers).toEqual(['id', 'action', 'timestamp']);
      expect(rows).toHaveLength(1);
      expect(filename).toMatch(/^main_vault_activity_/);
    });
  });

  describe('date range', () => {
    it('filters the preview to rows inside the range', () => {
      renderModal();
      setRange('2026-01-01', '2026-01-31');
      expect(screen.getByText('Pay team')).toBeInTheDocument();
      expect(screen.getByText('Buy servers')).toBeInTheDocument();
      expect(screen.queryByText('Out of range')).not.toBeInTheDocument();
      expect(screen.getByText('Showing 2 of 2 rows')).toBeInTheDocument();
    });

    it('shows no data and disables export when the end date is before the start date', () => {
      renderModal();
      setRange('2026-01-31', '2026-01-01');

      expect(screen.getByText('No data in selected range.')).toBeInTheDocument();
      expect(exportButton()).toBeDisabled();

      fireEvent.click(exportButton());
      expect(downloadCsv).not.toHaveBeenCalled();
    });

    it('shows no data and disables export when no rows fall inside the range', () => {
      const { onExported, onClose } = renderModal();
      setRange('2025-06-01', '2025-06-30');

      expect(screen.getByText('No data in selected range.')).toBeInTheDocument();
      expect(exportButton()).toBeDisabled();
      fireEvent.click(exportButton());
      expect(onExported).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
    });

    it('exports every row when both dates are cleared', () => {
      renderModal();
      setRange('', '');
      expect(screen.getByText('Showing 3 of 3 rows')).toBeInTheDocument();

      fireEvent.click(exportButton());
      const [, rows] = vi.mocked(downloadCsv).mock.calls[0];
      expect(rows).toHaveLength(3);
    });

    it('treats a missing start date as open-ended', () => {
      renderModal();
      setRange('', '2026-01-15');
      expect(screen.getByText('Showing 1 of 1 rows')).toBeInTheDocument();
    });

    it('disables export when the dataset is empty', () => {
      renderModal({ datasets: { proposals: [], activity: [], transactions: [] } });
      expect(screen.getByText('No data in selected range.')).toBeInTheDocument();
      expect(exportButton()).toBeDisabled();
    });
  });

  describe('closing and errors', () => {
    let errorSpy: MockInstance<typeof console.error>;

    beforeEach(() => {
      errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    });

    afterEach(() => {
      errorSpy.mockRestore();
    });

    it('closes from the Cancel button without exporting', () => {
      const { onClose, onExported } = renderModal();
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(onExported).not.toHaveBeenCalled();
    });

    it('closes on Escape', () => {
      const { onClose } = renderModal();
      fireEvent.keyDown(window, { key: 'Escape' });
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('closes on a backdrop click but not on a click inside the dialog', () => {
      const { onClose } = renderModal();
      fireEvent.click(screen.getByRole('dialog'));
      expect(onClose).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('dialog').parentElement as HTMLElement);
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('stays open, does not report success and logs the error when the export fails', () => {
      vi.mocked(downloadCsv).mockImplementationOnce(() => {
        throw new Error('disk full');
      });
      const { onClose, onExported } = renderModal();
      setRange('2026-01-01', '2026-01-31');
      fireEvent.click(exportButton());

      expect(errorSpy).toHaveBeenCalledWith('Export failed:', expect.any(Error));
      expect(onExported).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
      expect(screen.getByRole('dialog')).toBeInTheDocument();
      // The button is usable again after the failure.
      expect(exportButton()).toBeEnabled();
    });

    it('can retry after a failed export', () => {
      vi.mocked(generatePdf).mockImplementationOnce(() => {
        throw new Error('pdf failed');
      });
      const { onClose, onExported } = renderModal();
      setRange('2026-01-01', '2026-01-31');
      setFormat('pdf');
      fireEvent.click(exportButton());
      expect(onExported).not.toHaveBeenCalled();

      fireEvent.click(exportButton());
      expect(generatePdf).toHaveBeenCalledTimes(2);
      expect(onExported).toHaveBeenCalledTimes(1);
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });
});
