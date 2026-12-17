import { PageHeading } from '../components/PageHeading.tsx';
import { useScopedReportRead, useScopedReportExport } from '../utils/useScopedReportRead.ts';
import { useDataLoading } from '../utils/useDataLoading.ts';
import { gstDayRowsWithBills, type GstExportBill } from '../utils/gstExcel.ts';
import { downloadReportExcel, gstSummary, billRange } from '../utils/reportExcel.ts';
import { reportDateError } from './reportDates.ts';
import { ReportDateInput } from './ReportDateInput.tsx';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BadgeIndianRupee, ChevronDown, ChevronRight, Download, FileText,
  Percent, Printer, ReceiptText, RefreshCw,
} from 'lucide-react';
import type { OutletSummary } from './OutletSelectionPage.tsx';
import './BillWiseReportPage.css';
import './GstReportPage.css';
import './GstDaywiseReportPage.css';

interface GstTotals {
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  gst: number;
  gross: number;
}

interface GstDayBill extends GstExportBill, Omit<GstTotals, 'gross'> {
  documentId: string;
  finalTotal?: number;
}

interface GstReportResponse {
  summary: GstTotals & { totalBills: number; gstBills: number };
  rates: { rate: number; taxable: number; gst: number }[];
  bills: GstDayBill[];
}

interface GstDaywiseReportPageProps {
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

function billTime(value: number): string {
  if (!value) return '—';
  return new Intl.DateTimeFormat('en-IN', { hour: '2-digit', minute: '2-digit' }).format(new Date(value));
}

export const GstDaywiseReportPage = ({ outlet, token, onSessionExpired, reportName = 'GST Report Day Wise' }: GstDaywiseReportPageProps) => {
  const [dayId, setDayId] = useState(todayId);
  const [reloadKey, setReloadKey] = useState(0);

  const scopeKey = JSON.stringify([outlet.id, token, dayId, reloadKey]);
  const { data, loading, error } = useScopedReportRead<GstReportResponse>(scopeKey, token, onSessionExpired, async request => {
    const dateError = reportDateError(dayId, dayId);
    if (dateError) throw new Error(dateError);
    const params = new URLSearchParams({ startDate: dayId, endDate: dayId });
    return (await request<GstReportResponse>(`/api/outlets/${encodeURIComponent(outlet.id)}/reports/gst?${params}`))!;
  });
  const report = data ?? null;
  useDataLoading(loading, 'GST Daywise Report');
  const { runExport, exporting, exportError } = useScopedReportExport(JSON.stringify([scopeKey, dayId]));
  const [expanded, setExpanded] = useState(false);
  const billsRef = useRef<HTMLDivElement>(null);
  // A new day or reload collapses the bill breakdown.
  // eslint-disable-next-line react/set-state-in-effect
  useEffect(() => { setExpanded(false); }, [scopeKey]);
  useEffect(() => {
    if (expanded) billsRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  }, [expanded]);
  const dayBills = useMemo(() => [...(report?.bills ?? [])].sort((a, b) => a.createdDate - b.createdDate), [report]);
  const toggleBills = () => setExpanded(value => !value);


  const canOutput = !loading && !error && (!!report?.bills.length);

  const exportExcel = async () => {
    if (!canOutput || !report) return;
    await runExport(async signal => {
      const rows = gstDayRowsWithBills(report.bills);
      await downloadReportExcel({
        signal,
        name: reportName, outlet, startDate: dayId, endDate: dayId,
        summary: { ...gstSummary(report), 'Bill No Range': billRange(report.bills) }, rows,
      });
    });
  };

  const hasData = !!report && report.summary.totalBills > 0;

  return (
    <section className="bill-report-page gst-report-page gst-daywise-report-page">
      <div className="bill-report-heading">
        <div><strong className="report-print-shop-name">{outlet.name}</strong><span>REPORTS</span><PageHeading>GST Report Day Wise</PageHeading><p>Review daily GST totals.</p><p className="report-gst-number">GST No.: <strong>{outlet.gstNo?.trim() || 'Not added'}</strong></p></div>
        <div className="bill-report-actions">
          <button type="button" onClick={exportExcel} disabled={!canOutput || exporting}><Download /> Export Excel</button>
          <button type="button" disabled={!canOutput} onClick={() => { if (canOutput) window.print(); }}><Printer /> Print / PDF</button>
        </div>
      </div>

      <div className="bill-report-filters">
        <label><span>Report date</span><ReportDateInput aria-label="Report date" value={dayId} onChange={value => { if (value) setDayId(value); }} /></label>
        <div className="bill-filter-buttons"><button type="button" className="apply" disabled={loading} onClick={() => setReloadKey(value => value + 1)}><RefreshCw /> Refresh</button><button type="button" onClick={() => setDayId(todayId())}>Today</button></div>
      </div>

      {exportError && <div role="alert">Export failed: {exportError} Use Export Excel to try again.</div>}

      <div className="bill-summary-grid">
        <article><span><FileText /></span><div><small>Taxable Value</small><strong>{money(report?.summary.taxable)}</strong></div></article>
        <article><span><Percent /></span><div><small>Total GST</small><strong>{money(report?.summary.gst)}</strong></div></article>
        <article><span><BadgeIndianRupee /></span><div><small>Amount incl. GST</small><strong>{money(report?.summary.gross)}</strong></div></article>
        <article><span><ReceiptText /></span><div><small>GST Bills · All Bills</small><strong>{report?.summary.gstBills ?? 0} · {report?.summary.totalBills ?? 0}</strong></div></article>
      </div>

      <div className="bill-table-card">
        {loading && <div className="bill-report-state" data-inline-loading><RefreshCw className="bill-report-spinner" /><strong>Loading GST report…</strong></div>}
        {!loading && error && <div className="bill-report-state error" role="alert"><strong>{error}</strong><button type="button" onClick={() => setReloadKey(value => value + 1)}><RefreshCw /> Retry</button></div>}
        {!loading && !error && report && !hasData && <div className="bill-report-state"><Percent /><strong>No bills found for this date.</strong><p>Choose another date or refresh to load recorded bills.</p></div>}
        {!loading && !error && report && hasData && <div className="bill-table-scroll"><table className="mobile-report-table">
          <thead><tr><th>Day ID</th><th>All Bills</th><th>GST Bills</th><th className="amount">Taxable Value</th><th className="amount">CGST</th><th className="amount">SGST</th><th className="amount">IGST</th><th className="amount">Total GST</th><th className="amount">Amount incl. GST</th></tr></thead>
          <tbody><tr className="gst-day-row" tabIndex={0} aria-expanded={expanded} title="Show bills for this day" onClick={toggleBills} onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); toggleBills(); } }}><td data-label="Day ID" data-mobile-primary="true" className="gst-plain-cell"><strong className="gst-day-toggle">{expanded ? <ChevronDown /> : <ChevronRight />}{dayId}</strong></td><td data-label="All Bills">{report.summary.totalBills}</td><td data-label="GST Bills">{report.summary.gstBills}</td><td data-label="Taxable Value" className="amount">{money(report.summary.taxable)}</td><td data-label="CGST" className="amount">{money(report.summary.cgst)}</td><td data-label="SGST" className="amount">{money(report.summary.sgst)}</td><td data-label="IGST" className="amount">{money(report.summary.igst)}</td><td data-label="Total GST" className="amount"><strong>{money(report.summary.gst)}</strong></td><td data-label="Amount incl. GST" className="amount"><strong>{money(report.summary.gross)}</strong></td></tr></tbody>
        </table></div>}
        {!loading && !error && report && hasData && expanded && <div className="gst-day-bills" ref={billsRef}>
          <div className="gst-day-bills-head"><strong>Bills on {dayId}</strong><span>{dayBills.length} bills</span></div>
          <div className="gst-day-bills-scroll"><table className="mobile-report-table">
            <thead><tr><th>Bill No.</th><th>Time</th><th>Items</th><th className="amount">Taxable Value</th><th className="amount">CGST</th><th className="amount">SGST</th><th className="amount">IGST</th><th className="amount">Total GST</th><th className="amount">Amount incl. GST</th></tr></thead>
            <tbody>{dayBills.map(bill => <tr key={bill.documentId || bill.billNo}><td data-label="Bill No." data-mobile-primary="true"><strong>{bill.billNo}</strong></td><td data-label="Time">{billTime(bill.createdDate)}</td><td data-label="Items">{bill.items.reduce((sum, item) => sum + item.quantity, 0)}</td><td data-label="Taxable Value" className="amount">{money(bill.taxable)}</td><td data-label="CGST" className="amount">{money(bill.cgst)}</td><td data-label="SGST" className="amount">{money(bill.sgst)}</td><td data-label="IGST" className="amount">{money(bill.igst)}</td><td data-label="Total GST" className="amount">{money(bill.gst)}</td><td data-label="Amount incl. GST" className="amount"><strong>{money(bill.gross)}</strong></td></tr>)}</tbody>
          </table></div>
        </div>}
      </div>
    </section>
  );
};
