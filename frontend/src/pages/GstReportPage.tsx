import { PageHeading } from '../components/PageHeading.tsx';
import { useMobileSearch, rankSearchResults } from '../utils/useMobileSearch.ts';
import { useScopedReportRead, useScopedReportExport } from '../utils/useScopedReportRead.ts';
import { useDataLoading } from '../utils/useDataLoading.ts';
import { gstDetailRows } from '../utils/gstExcel.ts';
import { downloadReportExcel, billRange, gstSummary } from '../utils/reportExcel.ts';
import { useReportSearch } from './useReportSearch.ts';
import { useAutoApplyFilters } from './useAutoApplyFilters.ts';
import { ReportDateInput } from './ReportDateInput.tsx';
import { reportDateError } from './reportDates.ts';
import { useEffect, useMemo, useState } from 'react';
import {
  BadgeIndianRupee, ChevronLeft, ChevronRight, Download, FileText,
  Filter, Percent, Printer, ReceiptText, RefreshCw, Search, X,
} from 'lucide-react';
import type { OutletSummary } from './OutletSelectionPage.tsx';
import './BillWiseReportPage.css';
import './ProductWiseReportPage.css';
import './GstReportPage.css';

interface GstTotals {
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  gst: number;
  gross: number;
}

interface GstRateRow extends GstTotals {
  rate: number;
  itemCount: number;
  billCount: number;
}

interface GstBillItem extends GstTotals {
  name: string;
  code: string;
  quantity: number;
  price: number;
  rate: number;
}

interface GstBillRow extends GstTotals {
  documentId: string;
  billNo: string;
  dayId: string;
  createdDate: number;
  taxType: string;
  shiftId: string;
  rates: number[];
  finalTotal: number;
  items: GstBillItem[];
}

interface GstReportResponse {
  rates: GstRateRow[];
  bills: GstBillRow[];
  summary: GstTotals & { totalBills: number; gstBills: number };
}

interface GstFilters {
  startDate: string;
  endDate: string;
  shiftId: string;
  taxType: string;
  search: string;
}


const PAGE_SIZE = 50;

interface GstReportPageProps {
  outlet: OutletSummary;
  reportName?: string;
  token: string;
  onSessionExpired: () => void;
}

function todayId(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function money(value = 0): string {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(value);
}

function dateTime(value: number): string {
  if (!value) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
  }).format(new Date(value));
}

function rateLabel(rate: number): string {
  return `${Number(rate.toFixed(2))}%`;
}

function taxTypeLabel(taxType: string): string {
  const key = taxType.toLowerCase();
  if (key === 'inclusive') return 'Inclusive';
  if (key === 'exclusive') return 'Exclusive';
  if (key === 'notax') return 'No Tax';
  return taxType || 'No Tax';
}

export const GstReportPage = ({ outlet, token, onSessionExpired, reportName = 'GST Report' }: GstReportPageProps) => {
  const initialFilters = useMemo<GstFilters>(() => ({
    startDate: todayId(), endDate: todayId(), shiftId: '', taxType: '', search: '',
  }), []);
  const [filters, setFilters] = useState(initialFilters);
  const [appliedFilters, setAppliedFilters] = useState(initialFilters);
  const [selectedBill, setSelectedBill] = useState<GstBillRow | null>(null);
  const [page, setPage] = useState(1);
  const [validationError, setValidationError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  const mobileSearch = useMobileSearch();
  useReportSearch(filters.search, appliedFilters.search, setAppliedFilters, setPage);

  const scopeKey = JSON.stringify([outlet.id, token, appliedFilters, reloadKey]);
  const { data, loading, error } = useScopedReportRead<GstReportResponse>(scopeKey, token, onSessionExpired, async request => {
    const params = new URLSearchParams({ startDate: appliedFilters.startDate, endDate: appliedFilters.endDate });
    if (appliedFilters.shiftId) params.set('shiftId', appliedFilters.shiftId);
    if (appliedFilters.search) params.set('search', appliedFilters.search);
    if (appliedFilters.taxType) params.set('taxType', appliedFilters.taxType);
    return (await request<GstReportResponse>(`/api/outlets/${encodeURIComponent(outlet.id)}/reports/gst?${params}`))!;
  });
  const report = data ?? null;
  useDataLoading(loading, 'GST Report');
  const { runExport, exporting, exportError } = useScopedReportExport(JSON.stringify([scopeKey, filters]));
  // The keyed read already hides old details; reset local selection for the next result.
  // eslint-disable-next-line react/set-state-in-effect
  useEffect(() => { setPage(1); setSelectedBill(null); }, [scopeKey]);

  const displayedBills = useMemo(() => mobileSearch ? rankSearchResults(report?.bills ?? [], appliedFilters.search, bill => ({ identifiers: [bill.billNo] })) : report?.bills ?? [], [report, appliedFilters.search, mobileSearch]);

  const totalPages = Math.max(1, Math.ceil((report?.bills.length ?? 0) / PAGE_SIZE));

  const applyFilters = () => {
    const dateError = reportDateError(filters.startDate, filters.endDate);
    if (dateError) {
      setValidationError(dateError);
      return;
    }
    setValidationError('');
    setAppliedFilters({ ...filters, search: filters.search.trim() });
  };

  useAutoApplyFilters(`${filters.startDate}|${filters.endDate}|${filters.taxType}`, `${appliedFilters.startDate}|${appliedFilters.endDate}|${appliedFilters.taxType}`, applyFilters);
  useAutoApplyFilters(filters.shiftId.trim(), appliedFilters.shiftId.trim(), applyFilters, 500);

  const resetFilters = () => {
    setValidationError('');
    const reset = { ...initialFilters, startDate: todayId(), endDate: todayId() };
    setFilters(reset);
    setAppliedFilters(reset);
  };

  const canOutput = !loading && !error && (!!report?.bills.length);

  const exportExcel = async () => {
    if (!canOutput || !report) return;
    await runExport(async signal => {
      const rows = gstDetailRows(report.bills, 'bill');
      await downloadReportExcel({
        signal,
        name: reportName, outlet, startDate: appliedFilters.startDate, endDate: appliedFilters.endDate,
        summary: { ...gstSummary(report), 'Bill No Range': billRange(report.bills) }, rows,
      });
    });
  };

  const hasData = !!report && report.bills.length > 0;

  return (
    <section className="bill-report-page product-report-page gst-report-page">
      <div className="bill-report-heading">
        <div><strong className="report-print-shop-name">{outlet.name}</strong><span>REPORTS</span><PageHeading>GST Report</PageHeading><p>Review tax totals by bill.</p><p className="report-gst-number">GST No.: <strong>{outlet.gstNo?.trim() || 'Not added'}</strong></p></div>
        <div className="bill-report-actions">
          <button type="button" onClick={exportExcel} disabled={!canOutput || exporting}><Download /> Export Excel</button>
          <button type="button" disabled={!canOutput} onClick={() => { if (canOutput) window.print(); }}><Printer /> Print / PDF</button>
        </div>
      </div>

      <div className="bill-report-filters">
        <label><span>From date</span><ReportDateInput aria-label="From date" value={filters.startDate} onChange={value => setFilters(current => ({ ...current, startDate: value }))} /></label>
        <label><span>To date</span><ReportDateInput aria-label="To date" value={filters.endDate} onChange={value => setFilters(current => ({ ...current, endDate: value }))} /></label>
        <label><span>Shift</span><input value={filters.shiftId} onChange={event => setFilters(current => ({ ...current, shiftId: event.target.value }))} onKeyDown={event => { if (event.key === 'Enter') applyFilters(); }} placeholder="All shifts" /></label>
        <label><span>Tax type</span><select value={filters.taxType} onChange={event => setFilters(current => ({ ...current, taxType: event.target.value }))}><option value="">All tax types</option><option value="inclusive">Inclusive</option><option value="exclusive">Exclusive</option><option value="notax">No Tax</option></select></label>
        <label><span>Bill search</span><div><Search /><input value={filters.search} onChange={event => setFilters(current => ({ ...current, search: event.target.value }))} onKeyDown={event => { if (event.key === 'Enter') applyFilters(); }} placeholder="Bill no." /></div></label>
        <div className="bill-filter-buttons"><button type="button" className="apply" onClick={applyFilters}><Filter /> Apply</button><button type="button" onClick={resetFilters}><X /> Reset</button><button type="button" disabled={loading} onClick={() => setReloadKey(value => value + 1)}><RefreshCw /> Refresh</button></div>
      </div>

      {exportError && <div role="alert">Export failed: {exportError} Use Export Excel to try again.</div>}
      {validationError && <div role="alert">{validationError} Correct the dates.</div>}

      <div className="bill-summary-grid">
        <article><span><FileText /></span><div><small>Taxable Value</small><strong>{money(report?.summary.taxable)}</strong></div></article>
        <article><span><Percent /></span><div><small>Total GST</small><strong>{money(report?.summary.gst)}</strong></div></article>
        <article><span><BadgeIndianRupee /></span><div><small>Amount incl. GST</small><strong>{money(report?.summary.gross)}</strong></div></article>
        <article><span><ReceiptText /></span><div><small>GST Bills · All Bills</small><strong>{report?.summary.gstBills ?? 0} · {report?.summary.totalBills ?? 0}</strong></div></article>
      </div>

      <div className="bill-table-card">
        {loading && <div className="bill-report-state" data-inline-loading><RefreshCw className="bill-report-spinner" /><strong>Loading GST report…</strong></div>}
        {!loading && error && <div className="bill-report-state error" role="alert"><strong>{error}</strong><button type="button" onClick={() => setReloadKey(value => value + 1)}><RefreshCw /> Retry</button></div>}
        {!loading && !error && report && !hasData && <div className="bill-report-state"><Percent /><strong>No bills found for these filters.</strong><p>Choose another date or clear some filters.</p></div>}
        {!loading && !error && report && hasData && (
          <>
            <div className="bill-table-scroll"><table className="mobile-report-table">
              <colgroup><col className="gst-col-bill" /><col className="gst-col-date" /><col className="gst-col-products" /><col className="gst-col-type" /><col className="gst-col-rates" /><col className="gst-col-taxable" /><col className="gst-col-tax" /><col className="gst-col-tax" /><col className="gst-col-total" /><col className="gst-col-gross" /></colgroup>
              <thead><tr><th>Bill No.</th><th>Date / Time</th><th>Product Name</th><th>Tax Type</th><th>GST Rates</th><th className="amount">Taxable Value</th><th className="amount">CGST</th><th className="amount">SGST</th><th className="amount">Total GST</th><th className="amount">Amount incl. GST</th></tr></thead><tbody>{displayedBills.map((bill, index) => <tr key={bill.documentId} className={`gst-bill-row${index < (page - 1) * PAGE_SIZE || index >= page * PAGE_SIZE ? ' gst-print-only-row' : ''}`} onClick={() => setSelectedBill(bill)} tabIndex={0} onKeyDown={event => { if (event.key === 'Enter') setSelectedBill(bill); }}><td data-label="Bill No." data-mobile-primary="true"><strong>{bill.billNo}</strong></td><td data-label="Date / Time">{dateTime(bill.createdDate)}</td><td data-label="Product Name" data-mobile-primary="true" className="gst-products-cell">{bill.items.length ? <ul className="gst-product-names">{bill.items.map((item, itemIndex) => <li key={itemIndex}>{item.name}</li>)}</ul> : '—'}</td><td data-label="Tax Type">{taxTypeLabel(bill.taxType)}</td><td data-label="GST Rates"><div className="payment-tags">{bill.rates.length ? bill.rates.map(rate => <span key={rate}>{rateLabel(rate)}</span>) : <span>—</span>}</div></td><td data-label="Taxable Value" className="amount">{money(bill.taxable)}</td><td data-label="CGST" className="amount">{money(bill.cgst)}</td><td data-label="SGST" className="amount">{money(bill.sgst)}</td><td data-label="Total GST" className="amount">{money(bill.gst)}</td><td data-label="Amount incl. GST" className="amount"><strong>{money(bill.gross)}</strong></td></tr>)}</tbody><tfoot><tr><td data-mobile-primary="true" className="gst-plain-cell"><strong>Total</strong></td><td colSpan={4}>{report.summary.totalBills} bills</td><td data-label="Taxable Value" className="amount">{money(report.summary.taxable)}</td><td data-label="CGST" className="amount">{money(report.summary.cgst)}</td><td data-label="SGST" className="amount">{money(report.summary.sgst)}</td><td data-label="Total GST" className="amount">{money(report.summary.gst)}</td><td data-label="Amount incl. GST" className="amount"><strong>{money(report.summary.gross)}</strong></td></tr></tfoot></table></div>
            <div className="bill-pagination"><span>Showing {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, report.bills.length)} of {report.bills.length}</span><div><button type="button" disabled={page <= 1} onClick={() => setPage(value => value - 1)}><ChevronLeft /></button><strong>Page {page} of {totalPages}</strong><button type="button" disabled={page >= totalPages} onClick={() => setPage(value => value + 1)}><ChevronRight /></button></div></div>
          </>
        )}
      </div>

      {report && selectedBill && <div className="bill-detail-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setSelectedBill(null); }}><article className="bill-detail-modal" role="dialog" aria-modal="true" aria-label={`GST details for bill ${selectedBill.billNo}`}><header><div><span>GST BILL DETAILS</span><h2>{selectedBill.billNo}</h2><p>{dateTime(selectedBill.createdDate)}</p></div><button type="button" onClick={() => setSelectedBill(null)} aria-label="Close bill details"><X /></button></header><div className="bill-detail-body"><div className="bill-detail-meta"><div><span>Tax type</span><strong>{taxTypeLabel(selectedBill.taxType)}</strong></div><div><span>GST rates</span><strong>{selectedBill.rates.length ? selectedBill.rates.map(rateLabel).join(' / ') : '—'}</strong></div></div><h3>Items</h3><div className="bill-items-table gst-items-table"><table className="mobile-report-table"><thead><tr><th>Product</th><th>Qty</th><th>GST %</th><th>Taxable</th><th>CGST</th><th>SGST</th><th>GST</th><th>Amount</th></tr></thead><tbody>{selectedBill.items.length ? selectedBill.items.map((item, index) => <tr key={`${item.name}-${index}`}><td data-label="Product" data-mobile-primary="true"><strong>{item.name}</strong></td><td data-label="Qty">{item.quantity} × {money(item.price)}</td><td data-label="GST %"><span className={`gst-rate ${item.rate > 0 ? '' : 'zero'}`}>{rateLabel(item.rate)}</span></td><td data-label="Taxable">{money(item.taxable)}</td><td data-label="CGST">{money(item.cgst)}</td><td data-label="SGST">{money(item.sgst)}</td><td data-label="GST">{money(item.gst)}</td><td data-label="Amount"><strong>{money(item.gross)}</strong></td></tr>) : <tr><td data-mobile-primary="true" colSpan={8}>No item details available</td></tr>}</tbody></table></div><div className="bill-total-detail"><div><span>Taxable value</span><strong>{money(selectedBill.taxable)}</strong></div><div><span>CGST</span><strong>{money(selectedBill.cgst)}</strong></div><div><span>SGST</span><strong>{money(selectedBill.sgst)}</strong></div><div><span>Total GST</span><strong>{money(selectedBill.gst)}</strong></div><div className="grand-total"><span>Amount incl. GST</span><strong>{money(selectedBill.gross)}</strong></div>{Math.abs(selectedBill.finalTotal - selectedBill.gross) >= 0.01 && <div><span>Bill final total (after discount, charges, round-off)</span><strong>{money(selectedBill.finalTotal)}</strong></div>}</div></div><footer><button type="button" disabled={!canOutput} onClick={() => { if (canOutput) window.print(); }}><Printer /> Print / Save PDF</button></footer></article></div>}
    </section>
  );
};
