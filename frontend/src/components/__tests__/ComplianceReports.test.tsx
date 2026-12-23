import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, beforeAll } from 'vitest';
import ComplianceReports from '../ComplianceReports';
import type { AuditEntry } from '../../utils/auditVerification';
import { env } from '../../config/env';

// ── Mocks ──────────────────────────────────────────────────────────────────────

const mockNotify = vi.fn();
const mockGetAllVaultEventsForAudit = vi.fn();

vi.mock('../../hooks/useVaultContract', () => ({
  useVaultContract: () => ({ getAllVaultEventsForAudit: mockGetAllVaultEventsForAudit }),
}));

vi.mock('../../hooks/useToast', () => ({
  useToast: () => ({ notify: mockNotify }),
}));

// The fixtures below are already AuditEntry-shaped, so chaining is a pass-through.
vi.mock('../../utils/auditVerification', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../utils/auditVerification')>();
  return {
    ...actual,
    prepareChainedAuditLog: (activities: unknown[]) => activities,
  };
});

const mockGenerateSOC2Report = vi.fn();
const mockGenerateISO27001Report = vi.fn();
vi.mock('../../utils/reportGenerator', () => ({
  generateSOC2Report: (...args: unknown[]) => mockGenerateSOC2Report(...args),
  generateISO27001Report: (...args: unknown[]) => mockGenerateISO27001Report(...args),
}));

const mockExportCompliancePDF = vi.fn();
const mockExportComplianceCSV = vi.fn();
vi.mock('../../utils/reportExport', () => ({
  exportCompliancePDF: (...args: unknown[]) => mockExportCompliancePDF(...args),
  exportComplianceCSV: (...args: unknown[]) => mockExportComplianceCSV(...args),
}));

// ── Fixtures ───────────────────────────────────────────────────────────────────

function entry(id: string, timestamp: string, user: string, action: string): AuditEntry {
  return {
    id,
    sourceEventId: id,
    timestamp,
    ledger: '1',
    contractId: env.contractId,
    user,
    action,
    details: {},
    transactionHash: `tx-${id}`,
    topicFingerprint: action,
    payloadDigest: '',
  };
}

/** ISO timestamp for local noon on the given day, so fixtures match the picker's local days in any timezone. */
function localNoon(year: number, month: number, day: number): string {
  return new Date(year, month - 1, day, 12, 0, 0).toISOString();
}

/** ISO timestamp one second before local midnight. */
function localEndOfDay(year: number, month: number, day: number): string {
  return new Date(year, month - 1, day, 23, 59, 59).toISOString();
}

const ENTRIES: AuditEntry[] = [
  entry('e1', localNoon(2026, 3, 5), 'GALICE', 'proposal_created'),
  entry('e2', localEndOfDay(2026, 3, 10), 'GBOB', 'proposal_approved'),
  entry('e3', localNoon(2026, 3, 20), 'GALICE', 'proposal_approved'),
  entry('e4', localNoon(2026, 5, 1), 'GCAROL', 'proposal_executed'),
];

function statValue(label: string): string {
  return screen.getByText(label).nextElementSibling?.textContent ?? '';
}

function dateInputs(container: HTMLElement): [HTMLInputElement, HTMLInputElement] {
  const [start, end] = Array.from(container.querySelectorAll<HTMLInputElement>('input[type="date"]'));
  return [start, end];
}

function setRange(container: HTMLElement, start: string, end: string) {
  const [startInput, endInput] = dateInputs(container);
  fireEvent.change(startInput, { target: { value: start } });
  fireEvent.change(endInput, { target: { value: end } });
}

async function renderLoaded(entries: AuditEntry[] = ENTRIES) {
  mockGetAllVaultEventsForAudit.mockResolvedValue({ activities: entries, latestLedger: '1', hasMore: false });
  const utils = render(<ComplianceReports />);
  await waitFor(() => expect(statValue('Available Data')).toBe(`${entries.length} entries`));
  return utils;
}

// ── Tests ──────────────────────────────────────────────────────────────────────

describe('ComplianceReports', () => {
  beforeAll(() => {
    if (!URL.createObjectURL) {
      Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: () => 'blob:mock' });
    }
    if (!URL.revokeObjectURL) {
      Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: () => {} });
    }
  });

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    mockGenerateSOC2Report.mockResolvedValue(new Blob(['pdf']));
    mockGenerateISO27001Report.mockResolvedValue(new Blob(['pdf']));
    mockExportCompliancePDF.mockReturnValue(new Blob(['pdf']));
    mockExportComplianceCSV.mockReturnValue(new Blob(['csv']));
  });

  describe('date range filter', () => {
    it('loads every audit entry for the vault', async () => {
      await renderLoaded();
      expect(mockGetAllVaultEventsForAudit).toHaveBeenCalledWith(2000);
      expect(statValue('Available Data')).toBe('4 entries');
    });

    it('counts only entries inside the selected period', async () => {
      const { container } = await renderLoaded();

      setRange(container, '2026-03-01', '2026-03-31');
      expect(statValue('Selected Period')).toBe('3 entries');

      setRange(container, '2026-03-01', '2026-03-12');
      expect(statValue('Selected Period')).toBe('2 entries');

      setRange(container, '2026-04-01', '2026-05-31');
      expect(statValue('Selected Period')).toBe('1 entries');

      // Total available data is unaffected by the filter.
      expect(statValue('Available Data')).toBe('4 entries');
    });

    it('includes entries late on the end date and excludes the next day', async () => {
      const { container } = await renderLoaded();

      setRange(container, '2026-03-10', '2026-03-10');
      expect(statValue('Selected Period')).toBe('1 entries');

      setRange(container, '2026-03-11', '2026-03-19');
      expect(statValue('Selected Period')).toBe('0 entries');
    });

    it('re-renders the preview for the new range', async () => {
      const { container } = await renderLoaded();

      setRange(container, '2026-03-01', '2026-03-31');
      fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
      expect(await screen.findByText('Total Audit Entries: 3')).toBeInTheDocument();

      setRange(container, '2026-05-01', '2026-05-31');
      fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
      expect(await screen.findByText('Total Audit Entries: 1')).toBeInTheDocument();
      expect(screen.queryByText('Total Audit Entries: 3')).not.toBeInTheDocument();
    });
  });

  describe('totals', () => {
    it('preview summary matches the filtered transactions', async () => {
      const { container } = await renderLoaded();
      setRange(container, '2026-03-01', '2026-03-31');

      fireEvent.click(screen.getByRole('button', { name: 'Preview' }));

      expect(await screen.findByText('Total Audit Entries: 3')).toBeInTheDocument();
      // e1..e3: users GALICE, GBOB → 2; actions proposal_created, proposal_approved → 2
      expect(screen.getByText('Unique Users: 2')).toBeInTheDocument();
      expect(screen.getByText('Action Types: 2')).toBeInTheDocument();
      expect(mockNotify).toHaveBeenCalledWith('preview_ready', 'Report preview generated', 'success');
    });

    it('CSV export receives exactly the entries in the period, for the configured vault', async () => {
      const { container } = await renderLoaded();
      setRange(container, '2026-03-01', '2026-03-12');

      fireEvent.click(screen.getByRole('button', { name: 'Export CSV' }));
      expect(await screen.findByText('CSV Export Preview')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Download CSV' }));

      expect(mockExportComplianceCSV).toHaveBeenCalledTimes(1);
      const data = mockExportComplianceCSV.mock.calls[0][0];
      expect(data.entries.map((e: AuditEntry) => e.id)).toEqual(['e1', 'e2']);
      expect(data.vaultAddress).toBe(env.contractId);
      expect(data.reportPeriod).toEqual({ start: '2026-03-01', end: '2026-03-12' });
      expect(data.reportType).toBe('SOC2');
      expect(mockNotify).toHaveBeenCalledWith('csv_exported', 'SOC2 CSV exported successfully', 'success');
    });

    it('PDF export receives exactly the entries in the period', async () => {
      const { container } = await renderLoaded();
      setRange(container, '2026-04-01', '2026-05-31');

      fireEvent.click(screen.getByRole('button', { name: 'Export PDF' }));
      expect(await screen.findByText('PDF Export Preview')).toBeInTheDocument();
      // The modal's button comes after the main "Download PDF" button in the DOM.
      fireEvent.click(screen.getAllByRole('button', { name: 'Download PDF' })[1]);

      await waitFor(() => expect(mockExportCompliancePDF).toHaveBeenCalledTimes(1));
      const data = mockExportCompliancePDF.mock.calls[0][0];
      expect(data.entries.map((e: AuditEntry) => e.id)).toEqual(['e4']);
    });

    it('report download uses the filtered entries and the selected report type', async () => {
      const { container } = await renderLoaded();
      setRange(container, '2026-03-01', '2026-03-31');
      fireEvent.click(screen.getByRole('button', { name: 'ISO27001' }));

      fireEvent.click(screen.getByRole('button', { name: 'Download PDF' }));

      await waitFor(() => expect(mockGenerateISO27001Report).toHaveBeenCalledTimes(1));
      const reportData = mockGenerateISO27001Report.mock.calls[0][0];
      expect(reportData.entries.map((e: AuditEntry) => e.id)).toEqual(['e1', 'e2', 'e3']);
      expect(reportData.dateRange).toEqual({ start: '2026-03-01', end: '2026-03-31' });
      expect(mockGenerateSOC2Report).not.toHaveBeenCalled();
      expect(mockNotify).toHaveBeenCalledWith('report_downloaded', 'ISO27001 report downloaded successfully', 'success');
    });

    it('report sections count follows the selected sections', async () => {
      await renderLoaded();
      expect(statValue('Report Sections')).toBe('5');

      fireEvent.click(screen.getByRole('button', { name: 'Privacy' }));
      expect(statValue('Report Sections')).toBe('4');

      fireEvent.click(screen.getByRole('button', { name: 'ISO27001' }));
      expect(statValue('Report Sections')).toBe('7');
    });
  });

  describe('empty state', () => {
    it('shows zero totals when the vault has no audit data', async () => {
      await renderLoaded([]);
      expect(statValue('Selected Period')).toBe('0 entries');
      expect(screen.getByText('Configure your report and click Preview to see a sample')).toBeInTheDocument();
    });

    it('does not build a preview when the period has no entries', async () => {
      const { container } = await renderLoaded();
      setRange(container, '2025-01-01', '2025-01-31');

      fireEvent.click(screen.getByRole('button', { name: 'Preview' }));

      await waitFor(() =>
        expect(mockNotify).toHaveBeenCalledWith('no_data', 'No audit data found in selected date range', 'info'),
      );
      expect(screen.queryByText(/Total Audit Entries/)).not.toBeInTheDocument();
      expect(screen.getByText('Configure your report and click Preview to see a sample')).toBeInTheDocument();
    });

    it('does not download or export when the period has no entries', async () => {
      const { container } = await renderLoaded();
      setRange(container, '2025-01-01', '2025-01-31');

      fireEvent.click(screen.getByRole('button', { name: 'Download PDF' }));
      fireEvent.click(screen.getByRole('button', { name: 'Export CSV' }));
      fireEvent.click(screen.getByRole('button', { name: 'Export PDF' }));

      await waitFor(() =>
        expect(mockNotify.mock.calls.filter(([key]) => key === 'no_data')).toHaveLength(3),
      );
      expect(mockGenerateSOC2Report).not.toHaveBeenCalled();
      expect(screen.queryByText('CSV Export Preview')).not.toBeInTheDocument();
      expect(screen.queryByText('PDF Export Preview')).not.toBeInTheDocument();
    });

    it('disables report actions when no sections are selected', async () => {
      await renderLoaded();
      fireEvent.click(screen.getByRole('button', { name: 'Custom' }));

      expect(screen.getByRole('button', { name: 'Preview' })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Download PDF' })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Export CSV' })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Export PDF' })).toBeDisabled();
    });
  });

  describe('error state', () => {
    it('reports a failed audit data load and shows no data', async () => {
      mockGetAllVaultEventsForAudit.mockRejectedValue(new Error('RPC down'));
      render(<ComplianceReports />);

      await waitFor(() =>
        expect(mockNotify).toHaveBeenCalledWith('audit_fetch_error', 'Failed to load audit data', 'error'),
      );
      expect(statValue('Available Data')).toBe('0 entries');
      expect(statValue('Selected Period')).toBe('0 entries');
      await waitFor(() => expect(screen.getByRole('button', { name: 'Preview' })).toBeEnabled());
    });

    it('reports a failed report generation', async () => {
      const { container } = await renderLoaded();
      setRange(container, '2026-03-01', '2026-03-31');
      mockGenerateSOC2Report.mockRejectedValueOnce(new Error('jsPDF failed'));

      fireEvent.click(screen.getByRole('button', { name: 'Download PDF' }));

      await waitFor(() =>
        expect(mockNotify).toHaveBeenCalledWith('report_error', 'Failed to generate report', 'error'),
      );
      expect(screen.getByRole('button', { name: 'Download PDF' })).toBeEnabled();
    });

    it('reports a failed PDF export and keeps the preview open', async () => {
      const { container } = await renderLoaded();
      setRange(container, '2026-03-01', '2026-03-31');
      mockExportCompliancePDF.mockImplementationOnce(() => {
        throw new Error('export failed');
      });

      fireEvent.click(screen.getByRole('button', { name: 'Export PDF' }));
      await screen.findByText('PDF Export Preview');
      fireEvent.click(screen.getAllByRole('button', { name: 'Download PDF' })[1]);

      await waitFor(() => expect(mockNotify).toHaveBeenCalledWith('pdf_error', 'Failed to export PDF', 'error'));
      expect(screen.getByText('PDF Export Preview')).toBeInTheDocument();
    });
  });
});
