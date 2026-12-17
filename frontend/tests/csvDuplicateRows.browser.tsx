import { createRoot } from 'react-dom/client';
import { UploadExcelPage } from '../src/pages/UploadExcelPage.tsx';
import { PRODUCT_COLUMNS, parseProductCsv } from '../src/pages/productCsvPreview.ts';
import '../src/index.css';
import '../src/App.css';

// Repeated rows are skipped (first copy kept) instead of blocking the upload; the same
// name with a different price stays a separate product. Network calls are mocked.
const passed: string[] = [];
const assert = (value: unknown, message: string) => { if (!value) throw new Error(message); };
const product = (name: string, price: string) => [name, name, price, price, '0', '0', 'Food', '', '0', '', 'number', '0', 'no', ''].join(',');
const source = [PRODUCT_COLUMNS.join(','), product('PEN', '20'), product('PEN', '20'), product('PEN', '25'), product('PEN', '20'), product('BUDS', '20'), product('=CHAI', '30')].join('\n');
const calls: { path: string; body: Record<string, unknown> }[] = [];
window.fetch = async (url, init) => {
  const path = String(url);
  if (path.endsWith('/quota')) return Response.json({ success: true, remainingAttempts: 2 });
  calls.push({ path, body: JSON.parse(String(init?.body)) });
  if (path.endsWith('/validate')) {
    return Response.json({ success: true, data: { canUpload: true, headerErrors: [], categorySummary: { reused: 1, toCreate: 0 },
      duplicates: [{ rowNumber: 3, duplicateOf: 2 }, { rowNumber: 5, duplicateOf: 2 }],
      documents: [{ rowNumber: 2, fields: { code: 11 } }, { rowNumber: 4, fields: { code: 12 } }, { rowNumber: 6, fields: { code: 13 } }, { rowNumber: 7, fields: { code: 14 } }],
      rows: [2, 3, 4, 5, 6, 7].map(rowNumber => ({ rowNumber, errors: [] })) } });
  }
  return Response.json({ success: true, data: { success: true, categoriesCreated: 0, categoriesReused: 1, created: 4, existing: 0, failedRows: 0,
    confirmedRows: [2, 4, 6, 7], unconfirmedRows: [], message: '4 products imported.' } });
};
const NativeURL = URL;
window.URL = class extends NativeURL { constructor(input: string | URL, base: string | URL = location.href) { super(input, base); } };
window.Worker = class {
  onmessage: ((event: { data: unknown }) => void) | null = null;
  async postMessage(file: File) { const text = await file.text(); this.onmessage?.({ data: { source: text, preview: parseProductCsv(text) } }); }
  terminate() {}
} as unknown as typeof Worker;
createRoot(document.getElementById('root')!).render(<UploadExcelPage outletId="outlet" token="token" onSessionExpired={() => { throw new Error('Unexpected expiry'); }} />);
const pause = () => new Promise(resolve => setTimeout(resolve, 20));
async function until(check: () => unknown, message: string) { for (let i = 0; i < 200; i++) { if (check()) return; await pause(); } throw new Error(`Timeout: ${message}`); }
const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('button')].find(node => node.textContent?.trim() === label)!;
const row = (rowNumber: number) => [...document.querySelectorAll<HTMLTableRowElement>('.csv-upload-table-scroll tbody tr')].find(tr => tr.cells[0]?.title === `Excel row ${rowNumber}`)!;
const status = (rowNumber: number) => row(rowNumber).querySelector('.csv-upload-row-status strong')?.textContent;
const code = (rowNumber: number) => row(rowNumber).cells[2 + 13]?.textContent;

void (async () => {
  try {
    await until(() => document.querySelector('.upload-excel-options'), 'page');
    [...document.querySelectorAll<HTMLButtonElement>('.upload-excel-option')].find(node => node.querySelector('strong')?.textContent === 'Upload Excel')!.click();
    await until(() => document.querySelector('input[type=file]'), 'upload dialog');
    const input = document.querySelector<HTMLInputElement>('input[type=file]')!, transfer = new DataTransfer();
    transfer.items.add(new File([source], 'products.csv')); input.files = transfer.files; input.dispatchEvent(new Event('change', { bubbles: true }));
    await until(() => document.querySelectorAll('.csv-upload-table-scroll tbody tr').length === 6, 'local preview');

    const notice = document.querySelector('.csv-upload-duplicates')?.textContent ?? '';
    assert(notice.includes('2 duplicate rows will be skipped') && notice.includes('rows 2, 4'), `preview announces the skipped rows: ${notice}`);
    assert([2, 4, 6].every(n => status(n) === 'Valid'), `first copy, the different-price PEN and BUDS are plain Valid: ${[2, 4, 6].map(status).join()}`);
    const table = document.querySelector('.csv-upload-table-scroll')?.textContent ?? '';
    assert(!table.includes('Blank Category No') && !table.includes('Possible duplicate'), 'auto-resolved notes are not shown on rows');
    assert(status(7) === 'Valid with warnings' && row(7).textContent?.includes('Formula-like content'), 'a warning that needs attention is still shown');
    const summary = Object.fromEntries([...document.querySelectorAll('.csv-upload-summary > div')].map(item => [item.querySelector('dt')?.textContent, item.querySelector('dd')?.textContent]));
    assert(summary['Rows with warnings'] === '1' && summary['Parsed rows'] === '6' && summary['Rows with errors'] === '0', `warning count covers only rows needing attention: ${JSON.stringify(summary)}`);
    passed.push('Blank Category No and possible-duplicate notes are hidden; only the formula-like row counts as a warning (1 of 6)');
    assert(status(3) === 'Duplicate (skipped)' && status(5) === 'Duplicate (skipped)', 'repeated rows are marked as skipped, not errors');
    assert(row(3).textContent?.includes('Same product as row 1') && !document.querySelector('.csv-upload-table-scroll .csv-upload-error'), 'skip reason names the kept row; no error rows');
    assert(!button('Upload').disabled, 'duplicates no longer block the upload');
    assert([...document.querySelectorAll('.csv-upload-table-scroll tbody tr')].map(tr => (tr as HTMLTableRowElement).cells[0]!.textContent).join() === '1,2,3,4,5,6', 'rows are numbered from 1 for the first product');
    assert(!document.querySelector('.csv-upload-table-scroll')?.textContent?.includes('· Row '), 'row lines do not repeat a second row number');
    passed.push('Rows are numbered 1-6 (Excel row on hover); preview marks Excel rows 3 and 5 as skipped duplicates of row 2, keeps PEN at 25 as its own product, and upload stays enabled');

    button('Upload').click(); await until(() => document.querySelector('.action-confirm-button'), 'confirmation');
    assert(document.querySelector('dialog[open]')?.textContent?.includes('4 products'), 'confirmation counts only the products that will be uploaded');
    document.querySelector<HTMLButtonElement>('.action-confirm-button')!.click();
    await until(() => document.querySelector('.action-success[open]'), 'success');
    assert(calls.map(call => call.path.split('/products/')[1]).join() === 'import/validate,import', 'existing validate then import endpoints only');
    assert(calls[0]!.body.source === source && calls[1]!.body.source === source, 'the original file is sent unchanged');
    assert(JSON.stringify(calls[1]!.body.codes) === '[11,12,13,14]', 'codes for the kept rows only');
    assert(document.querySelector('.success-message')?.textContent === 'Uploaded successfully.' && document.querySelector('.success-detail')?.textContent === '2 duplicate rows were skipped; one copy of each product was uploaded.', 'result reports the skipped count');
    assert(code(2) === '11' && code(3) === 'Skipped' && code(4) === '12' && code(5) === 'Skipped' && code(6) === '13' && code(7) === '14', `search codes stay on their rows: ${[2, 3, 4, 5, 6, 7].map(code).join()}`);
    passed.push('Confirmation says 4 products, validate+import send the unchanged file with codes [11,12,13,14], codes align by row and success reports 2 skipped');
    document.getElementById('test-results')!.textContent = JSON.stringify({ passed });
  } catch (error) {
    document.getElementById('test-results')!.textContent = JSON.stringify({ failed: String(error), passed });
  }
})();
