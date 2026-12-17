import { PageHeading } from '../components/PageHeading.tsx';
import { useMobileSearch, rankSearchResults } from '../utils/useMobileSearch.ts';
import { useDataLoading } from '../utils/useDataLoading.ts';
import { printDocument } from '../utils/printDocument.ts';
import { gstDetailRows, loadGstExportBills, gstBillSummary } from '../utils/gstExcel.ts';
import { downloadReportExcel, billRange, sumPayments } from '../utils/reportExcel.ts';
import { useReportSearch } from './useReportSearch.ts';
import { useAutoApplyFilters } from './useAutoApplyFilters.ts';
import { ReportDateInput } from './ReportDateInput.tsx';
import { isProvided, tableLabel } from './billReceipt.ts';
import { reportDateError } from './reportDates.ts';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Banknote, ChevronLeft, ChevronRight, CreditCard, Download,
  FileText, Filter, Printer, ReceiptText, RefreshCw, Search, X,
} from 'lucide-react';
import type { OutletSummary } from './OutletSelectionPage.tsx';
import './BillWiseReportPage.css';

interface BillItem {
  name: string;
  quantity: number;
  price: number;
  total: number;
  taxPercentage: number;
  remark: unknown;
}

interface BillRecord {
  documentId: string;
  billNo: string;
  serialNo: string;
  billType: string;
  dayId: string;
  createdDate: number;
  finalTotal: number;
  taxAmount: number;
  discount: number;
  serviceChargeAmount: number;
  roundOff: number;
  shiftId: string;
  deviceId: string;
  table: string;
  vehicleNo: string;
  remark: unknown;
  customerDetails: unknown;
  employee: unknown;
  payments: Record<string, number>;
  paymentModes: string[];
  items: BillItem[];
}

interface ReportResponse {
  bills: BillRecord[];
  summary: { totalBills: number; totalAmount: number; cashTotal: number; digitalTotal: number };
  pagination: { page: number; pageSize: number; totalItems: number; totalPages: number };
}

interface ReportFilters {
  startDate: string;
  endDate: string;
  paymentType: string;
  search: string;
}

interface BillWiseReportPageProps {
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

function labelPayment(mode: string): string {
  const labels: Record<string, string> = {
    cash: 'Cash', card: 'Card', digital: 'Digital', googlepay: 'Google Pay',
    phonepe: 'PhonePe', paytm: 'Paytm', upi: 'UPI', credit: 'Credit',
    cheque_payment_mode: 'Cheque', other: 'Other',
  };
  return labels[mode.toLowerCase()] || mode;
}

function entityLabel(value: unknown): string {
  if (value === null || value === undefined || value === '') return 'Not provided';
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const parts = [record.name, record.customerName, record.employeeName, record.mobile, record.phone]
      .filter(item => typeof item === 'string' && item);
    return parts.length ? parts.join(' · ') : 'Available';
  }
  return 'Not provided';
}

export const BillWiseReportPage = ({ outlet, token, onSessionExpired, reportName = 'Bill Wise Sale Report' }: BillWiseReportPageProps) => {
  const initialFilters = useMemo<ReportFilters>(() => ({
    startDate: todayId(), endDate: todayId(), paymentType: '', search: '',
  }), []);
  const [filters, setFilters] = useState(initialFilters);
  const [appliedFilters, setAppliedFilters] = useState(initialFilters);
  const [page, setPage] = useState(1);
  const [reloadKey, setReloadKey] = useState(0);
  const scope = useMemo(() => ({ outletId: outlet.id, token, filters: appliedFilters, revision: reloadKey }), [outlet.id, token, appliedFilters, reloadKey]);
  const listScope = useMemo(() => ({ scope, page }), [scope, page]);
  const [listState, setListState] = useState<{ scope: typeof listScope; report?: ReportResponse; error?: string } | null>(null);
  const report = listState?.scope === listScope ? listState.report : undefined;
  const error = listState?.scope === listScope ? listState.error : '';
  const loading = listState?.scope !== listScope;
  const [selection, setSelection] = useState<{ scope: typeof listScope; bill: BillRecord } | null>(null);
  const selectedBill = selection?.scope === listScope ? selection.bill : null;
  const setSelectedBill = (bill: BillRecord | null) => { setSelection(bill ? { scope: listScope, bill } : null); setPrintError(''); };
  const [validationError, setValidationError] = useState('');
  const [exportFailure, setExportFailure] = useState<{ scope: typeof scope; message: string } | null>(null);
  const exportJob = useRef<{ scope: typeof scope; controller: AbortController } | null>(null);
  const [exportScope, setExportScope] = useState<typeof scope | null>(null);
  const exporting = exportScope === scope;
  useLayoutEffect(() => {
    return () => {
      exportJob.current?.controller.abort();
      exportJob.current = null;
    };
  }, [scope]);
  const billDetail = useRef<HTMLElement | null>(null);
  const billDialog = useRef<HTMLDialogElement | null>(null);
  const selectedBillId = selectedBill?.documentId;
  useEffect(() => {
    const dialog = billDialog.current;
    if (!selectedBillId || !dialog) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!dialog.open) dialog.showModal();
    dialog.querySelector<HTMLButtonElement>('[aria-label="Close bill details"]')?.focus();
    return () => {
      dialog.close();
      if (opener?.isConnected) opener.focus();
    };
  }, [selectedBillId]);
  const [printing, setPrinting] = useState(false);
  const [printError, setPrintError] = useState('');
  useDataLoading(loading, 'Sales Report');
  useDataLoading(exporting, 'Sales Export');

  const mobileSearch = useMobileSearch();
  useReportSearch(filters.search, appliedFilters.search, setAppliedFilters, setPage);

  const buildQuery = (targetPage: number, limit = 50) => {
    const params = new URLSearchParams({
      startDate: appliedFilters.startDate,
      endDate: appliedFilters.endDate,
      page: String(targetPage),
      limit: String(limit),
    });
    if (appliedFilters.paymentType) params.set('paymentType', appliedFilters.paymentType);
    if (appliedFilters.search) params.set('search', appliedFilters.search);
    return params;
  };

  const requestReport = async (targetPage: number, signal?: AbortSignal): Promise<ReportResponse> => {
    signal?.throwIfAborted();
    const response = await fetch(`/api/outlets/${encodeURIComponent(outlet.id)}/reports/bills?${buildQuery(targetPage)}`, {
      headers: { Authorization: `Bearer ${token}` }, signal,
    });
    signal?.throwIfAborted();
    const result = await response.json() as { success: boolean; message?: string; data?: ReportResponse };
    signal?.throwIfAborted();
    if (response.status === 401) {
      onSessionExpired();
      throw new Error('Your session has expired.');
    }
    if (!response.ok || !result.data) throw new Error(result.message || 'Unable to load bills.');
    return result.data;
  };

  useLayoutEffect(() => {
    const controller = new AbortController();
    requestReport(page, controller.signal)
      .then(result => { if (!controller.signal.aborted) setListState({ scope: listScope, report: result }); })
      .catch(requestError => {
        if (!controller.signal.aborted) setListState({ scope: listScope, error: (requestError as Error).message });
      });
    return () => controller.abort();
  // requestReport is intentionally derived from the filter state listed below.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listScope]);

  const printBill = async () => {
    if (!billDetail.current || !selectedBill || printing) return;
    setPrinting(true); setPrintError('');
    try {
      await printDocument(billDetail.current, `${outlet.name} - Bill ${selectedBill.billNo}`);
    } catch (failure) {
      setPrintError((failure as Error).message);
    } finally {
      setPrinting(false);
    }
  };

  const applyFilters = () => {
    const dateError = reportDateError(filters.startDate, filters.endDate);
    if (dateError) {
      setValidationError(dateError);
      return;
    }
    setValidationError('');
    setPage(1);
    setAppliedFilters({ ...filters, search: filters.search.trim() });
  };

  useAutoApplyFilters(`${filters.startDate}|${filters.endDate}|${filters.paymentType}`, `${appliedFilters.startDate}|${appliedFilters.endDate}|${appliedFilters.paymentType}`, applyFilters);

  const resetFilters = () => {
    const reset = { ...initialFilters, startDate: todayId(), endDate: todayId() };
    setFilters(reset);
    setValidationError('');
    setPage(1);
    setAppliedFilters(reset);
  };

  const exportExcel = async () => {
    if (exportJob.current || loading || !report) return;
    const controller = new AbortController();
    const job = { scope, controller };
    exportJob.current = job;
    setExportScope(scope);
    setExportFailure(null);
    const snapshotOutlet = { ...outlet };
    const snapshotFilters = { ...appliedFilters };
    const { signal } = controller;
    try {
      const first = await requestReport(1, signal);
      signal.throwIfAborted();
      const pages: ReportResponse[] = [];
      let nextPage = 2;
      // Four workers bound outstanding GETs and preserve page order in the workbook.
      await Promise.all(Array.from({ length: Math.min(4, Math.max(0, first.pagination.totalPages - 1)) }, async () => {
        while (nextPage <= first.pagination.totalPages) {
          signal.throwIfAborted();
          const targetPage = nextPage++;
          pages[targetPage - 2] = await requestReport(targetPage, signal);
          signal.throwIfAborted();
        }
      }));
      signal.throwIfAborted();
      const bills = [first, ...pages].flatMap(result => result.bills);
      const gstBills = await loadGstExportBills(
        snapshotOutlet.id, token, bills, snapshotFilters.startDate, snapshotFilters.endDate, onSessionExpired, signal,
      );
      signal.throwIfAborted();
      const rows = gstDetailRows(gstBills, 'bill');
      await downloadReportExcel({
        name: reportName, outlet: snapshotOutlet, startDate: snapshotFilters.startDate, endDate: snapshotFilters.endDate, signal,
        summary: {
          ...sumPayments(bills),
          ...gstBillSummary(gstBills),
          'Bill No Range': billRange(bills),
          'TOTAL SALE': first.summary.totalAmount,
          'TOTAL TAX': bills.reduce((sum, bill) => sum + bill.taxAmount, 0),
          Cash: first.summary.cashTotal,
          Digital: first.summary.digitalTotal,
        },
        rows,
      });
    } catch (exportError) {
      if (!signal.aborted && exportJob.current === job) {
        setExportFailure({ scope, message: (exportError as Error).message });
      }
      controller.abort();
    } finally {
      if (exportJob.current === job) {
        exportJob.current = null;
        setExportScope(null);
      }
    }
  };

  // The API paginates bills; ranking is limited to this already-loaded page.
  const displayedBills = useMemo(() => mobileSearch ? rankSearchResults(report?.bills ?? [], appliedFilters.search, bill => ({ identifiers: [bill.billNo, bill.serialNo, bill.vehicleNo] })) : report?.bills ?? [], [report, appliedFilters.search, mobileSearch]);

  return (
    <section className="bill-report-page bill-sales-report-page">
      <div className="bill-report-heading">
        <div><strong className="report-print-shop-name">{outlet.name}</strong><span>REPORTS</span><PageHeading>Bill Wise Sale Report</PageHeading><p>Review completed sales bills.</p></div>
        <div className="bill-report-actions">
          <button type="button" onClick={exportExcel} disabled={exporting || loading || !report}><Download /> {exporting ? 'Exporting…' : 'Export Excel'}</button>
          <button type="button" disabled={loading || !report} onClick={() => window.print()}><Printer /> Print / PDF</button>
        </div>
      </div>

      <div className="bill-report-filters">
        <label><span>From date</span><ReportDateInput aria-label="From date" value={filters.startDate} onChange={value => setFilters(current => ({ ...current, startDate: value }))} /></label>
        <label><span>To date</span><ReportDateInput aria-label="To date" value={filters.endDate} onChange={value => setFilters(current => ({ ...current, endDate: value }))} /></label>
        <label><span>Payment</span><select value={filters.paymentType} onChange={event => setFilters(current => ({ ...current, paymentType: event.target.value }))}><option value="">All payments</option><option value="cash">Cash</option><option value="card">Card</option><option value="googlepay">Google Pay</option><option value="phonepe">PhonePe</option><option value="paytm">Paytm</option><option value="credit">Credit</option><option value="cheque_payment_mode">Cheque</option></select></label>
        <label className="bill-search-filter"><span>Bill / vehicle search</span><div><Search /><input value={filters.search} onChange={event => setFilters(current => ({ ...current, search: event.target.value }))} onKeyDown={event => { if (event.key === 'Enter') applyFilters(); }} placeholder="Bill no. or vehicle no." /></div></label>
        <div className="bill-filter-buttons"><button type="button" className="apply" onClick={applyFilters}><Filter /> Apply</button><button type="button" onClick={resetFilters}><X /> Reset</button></div>
      </div>

      {validationError && <p role="alert">{validationError}</p>}
      {exportFailure?.scope === scope && <p role="alert">Export failed: {exportFailure.message} <button type="button" disabled={exporting || loading || !report} onClick={exportExcel}>Retry export</button></p>}
      <div className="bill-summary-grid">
        <article><span><ReceiptText /></span><div><small>Total Bills</small><strong>{report?.summary.totalBills ?? 0}</strong></div></article>
        <article><span><FileText /></span><div><small>Total Amount</small><strong>{money(report?.summary.totalAmount)}</strong></div></article>
        <article><span><Banknote /></span><div><small>Cash Total</small><strong>{money(report?.summary.cashTotal)}</strong></div></article>
        <article><span><CreditCard /></span><div><small>Digital Total</small><strong>{money(report?.summary.digitalTotal)}</strong></div></article>
      </div>

      <div className="bill-table-card">
        {loading && <div className="bill-report-state" data-inline-loading><RefreshCw className="bill-report-spinner" /><strong>Loading bills…</strong></div>}
        {!loading && error && <div className="bill-report-state error"><strong>{error}</strong><button type="button" onClick={() => setReloadKey(value => value + 1)}><RefreshCw /> Retry</button></div>}
        {!loading && !error && report?.bills.length === 0 && <div className="bill-report-state"><ReceiptText /><strong>No bills found for these filters.</strong><p>Choose another date or clear some filters.</p></div>}
        {!loading && !error && report && report.bills.length > 0 && (
          <div className="bill-table-scroll"><table className="mobile-report-table"><thead><tr><th className="report-serial-number" scope="col">Sr. No.</th><th>Bill No.</th><th>Date / Time</th><th>Payment Mode</th><th>Bill Type</th><th>Shift</th><th className="amount">Amount</th></tr></thead><tbody>{displayedBills.map((bill, index) => <tr key={bill.documentId} onClick={event => { event.currentTarget.focus(); setSelectedBill(bill); }} tabIndex={0} onKeyDown={event => { if (event.key === 'Enter') setSelectedBill(bill); }}><td data-label="Sr. No." className="report-serial-number">{(report.pagination.page - 1) * report.pagination.pageSize + index + 1}</td><td data-label="Bill No." data-mobile-primary="true" data-date={dateTime(bill.createdDate)}><strong>{bill.billNo}</strong></td><td data-label="Date / Time">{dateTime(bill.createdDate)}</td><td data-label="Payment Mode" data-bill-type={bill.billType}><div className="payment-tags">{bill.paymentModes.length ? bill.paymentModes.map(mode => <span key={mode}>{labelPayment(mode)}</span>) : <span>Unspecified</span>}</div></td><td data-label="Bill Type">{bill.billType}</td><td data-label="Shift">{bill.shiftId || '—'}</td><td data-label="Amount" className="amount"><strong>{money(bill.finalTotal)}</strong></td></tr>)}</tbody></table></div>
        )}
        {!loading && !error && report && report.pagination.totalItems > 0 && <div className="bill-pagination"><span>Showing {(report.pagination.page - 1) * report.pagination.pageSize + 1}–{Math.min(report.pagination.page * report.pagination.pageSize, report.pagination.totalItems)} of {report.pagination.totalItems}</span><div><button type="button" disabled={page <= 1} onClick={() => setPage(value => value - 1)}><ChevronLeft /></button><strong>Page {page} of {report.pagination.totalPages}</strong><button type="button" disabled={page >= report.pagination.totalPages} onClick={() => setPage(value => value + 1)}><ChevronRight /></button></div></div>}
      </div>

      {selectedBill && <dialog ref={billDialog} className="bill-detail-backdrop" aria-label={`Bill ${selectedBill.billNo}`} onCancel={event => { event.preventDefault(); setSelectedBill(null); }} onMouseDown={event => { if (event.target === event.currentTarget) setSelectedBill(null); }}><article ref={billDetail} className="bill-detail-modal bill-sales-detail"><header><div><strong className="bill-print-outlet">{outlet.name}</strong><span>BILL DETAILS</span><h2>{selectedBill.billNo}</h2><p>{dateTime(selectedBill.createdDate)}</p></div><button type="button" onClick={() => setSelectedBill(null)} aria-label="Close bill details"><X /></button></header><div className="bill-detail-body"><div className="bill-detail-meta">{[['Bill type', selectedBill.billType], ['Table', tableLabel(selectedBill.table)], ['Customer', entityLabel(selectedBill.customerDetails)], ['Employee', entityLabel(selectedBill.employee)], ['Vehicle', selectedBill.vehicleNo], ['Remark', entityLabel(selectedBill.remark)]].filter(([, value]) => isProvided(value)).map(([label, value]) => <div key={label}><span>{label}</span><strong>{value}</strong></div>)}</div><h3>Items</h3><div className="bill-items-table"><table className="mobile-report-table"><thead><tr><th className="report-serial-number" scope="col">Sr. No.</th><th>Item</th><th>Qty</th><th>Rate</th><th>Total</th></tr></thead><tbody>{selectedBill.items.length ? selectedBill.items.map((item, index) => <tr key={`${item.name}-${index}`}><td data-label="Sr. No." className="report-serial-number">{index + 1}</td><td data-label="Item" data-mobile-primary="true">{item.name}</td><td data-label="Qty">{item.quantity}</td><td data-label="Rate">{money(item.price)}</td><td data-label="Total">{money(item.total)}</td></tr>) : <tr><td colSpan={5}>No item details available</td></tr>}</tbody></table></div><div className="bill-payment-detail"><h3>Payments</h3>{Object.entries(selectedBill.payments).filter(([, amount]) => amount > 0).map(([mode, amount]) => <div key={mode}><span>{labelPayment(mode)}</span><strong>{money(amount)}</strong></div>)}</div><div className="bill-total-detail">{([['Discount', selectedBill.discount], ['Tax', selectedBill.taxAmount], ['Service charge', selectedBill.serviceChargeAmount], ['Round off', selectedBill.roundOff]] as const).filter(([, amount]) => amount !== 0).map(([label, amount]) => <div key={label}><span>{label}</span><strong>{money(amount)}</strong></div>)}<div className="grand-total"><span>Grand Total</span><strong>{money(selectedBill.finalTotal)}</strong></div></div></div><footer>{printError && <p className="bill-print-error" role="alert">{printError}</p>}<button type="button" disabled={printing} onClick={() => void printBill()}><Printer />{printing ? 'Preparing…' : 'Print / Save PDF'}</button></footer></article></dialog>}
    </section>
  );
};
