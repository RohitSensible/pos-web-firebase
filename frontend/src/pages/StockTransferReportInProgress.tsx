import { Construction } from 'lucide-react';
import { PageHeading } from '../components/PageHeading.tsx';
import './BillWiseReportPage.css';

// While true, Reports → Stock Transfer Report shows this notice instead of the report.
// The full report (StockTransferReportPage) is unchanged; set false to show it again.
export const STOCK_TRANSFER_REPORT_IN_PROGRESS = true;

// Display only: no data is loaded and nothing is saved.
export const StockTransferReportInProgress = () => (
  <section className="bill-report-page stock-transfer-report-page" data-work-in-progress>
    <div className="bill-report-heading">
      <div><span>REPORTS</span><PageHeading>Stock Transfer Report</PageHeading><p>Review transfers and previews.</p></div>
    </div>
    <div className="bill-report-state" role="status">
      <Construction aria-hidden="true" />
      <strong>Work in progress</strong>
      <p>The Stock Transfer Report is currently being developed and will be available soon.</p>
    </div>
  </section>
);
