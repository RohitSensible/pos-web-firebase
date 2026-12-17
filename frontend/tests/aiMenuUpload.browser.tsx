// AI Menu Upload screen with a scripted OCR stand-in (run with AI_MENU_FAKE_OCR=1).
// Checks the workflow, the exact import requests, and that OCR sends nothing to the server.
import { createRoot, type Root } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { UploadExcelPage } from '../src/pages/UploadExcelPage.tsx';
import { PRODUCT_COLUMNS } from '../src/pages/productCsvPreview.ts';
import { defaultProductShortName } from '../../shared/productShortName.ts';
import '../src/index.css';
import '../src/App.css';
import '../src/Theme.css';

const checks: string[] = [];
const results = document.getElementById('test-results')!;
const assert = (ok: unknown, message: string) => { if (!ok) throw new Error(message); checks.push(message); };
const pause = (ms = 20) => new Promise(done => setTimeout(done, ms));
async function until(check: () => unknown, message: string) { for (let i = 0; i < 250; i++) { if (check()) return; await pause(); } throw new Error(`Timed out: ${message}`); }

// ---- Scripted OCR ----
type Script = { fail?: 'download' | 'recognize'; paragraphs?: [string, number][][]; text?: string };
let script: Script = {};
const ocrCalls: { langs: string[]; image?: Blob }[] = [];
let terminated = 0;
(window as unknown as { __fakeTesseract: unknown }).__fakeTesseract = {
  async createWorker(langs: string[], _oem: number, options: { logger: (message: { status: string; progress: number }) => void }) {
    const call: { langs: string[]; image?: Blob } = { langs }; ocrCalls.push(call);
    options.logger({ status: 'loading tesseract core', progress: 0.5 });
    await pause();
    if (script.fail === 'download') throw new Error('network');
    options.logger({ status: 'loading language traineddata', progress: 1 });
    return {
      async recognize(image: Blob) {
        call.image ??= image;
        options.logger({ status: 'recognizing text', progress: 0.5 });
        await pause(60);
        if (script.fail === 'recognize') throw new Error('engine');
        const paragraphs = script.paragraphs ?? [];
        return { data: { text: script.text ?? paragraphs.map(lines => lines.map(([text]) => text).join('\n')).join('\n\n'), confidence: 87,
          blocks: [{ paragraphs: paragraphs.map(lines => ({ lines: lines.map(([text, confidence]) => ({ text, confidence })) })) }] } };
      },
      async setParameters() {},
      async terminate() { terminated++; },
    };
  },
};

// ---- Server mock: only the existing categories and products (read), quota, validate and import endpoints exist ----
type Call = { method: string; path: string; body?: { source?: string; mode?: string; codes?: unknown[] } };
const calls: Call[] = [];
let validateReply: (body: { source: string }) => Response = () => Response.json({});
let importReply: (body: { source: string; codes: unknown[] }) => Response | Promise<Response> = () => Response.json({});
const EXISTING_CATEGORIES = [{ id: 'c1', name: 'Starters' }, { id: 'c2', name: 'Beverages' }, { id: 'c3', name: 'Desserts' }];
let categoriesReply: () => Response = () => Response.json({ success: true, data: EXISTING_CATEGORIES });
// The outlet's products as the existing GET /products returns them (documentId + fields).
type StoredProduct = { documentId: string; fields: { name: string; regionalName: string; category: string } };
let storedProducts: StoredProduct[] = [];
let productsReply: () => Response = () => Response.json({ success: true, data: storedProducts });
window.fetch = async (input, init) => {
  const path = String(input), method = init?.method ?? 'GET';
  const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
  assert(init?.body === undefined || typeof init.body === 'string', 'Requests carry JSON text only, never image data');
  calls.push({ method, path, body });
  if (method === 'GET' && path === '/api/outlets/shop/categories') {
    assert((init?.headers as Record<string, string> | undefined)?.['X-Category-Counts'] === 'omit', 'Categories are read without product counts');
    return categoriesReply();
  }
  if (method === 'GET' && path === '/api/outlets/shop/products') return productsReply();
  if (method === 'GET' && path === '/api/outlets/shop/products/import/quota') return Response.json({ success: true, remainingAttempts: 2 });
  if (method === 'POST' && path === '/api/outlets/shop/products/import/validate') return validateReply(body);
  if (method === 'POST' && path === '/api/outlets/shop/products/import') return importReply(body);
  throw new Error(`Unexpected request ${method} ${path}`);
};

// ---- Helpers ----
const all = <T extends Element>(selector: string, scope: ParentNode = document) => [...scope.querySelectorAll<T>(selector)];
const footerText = () => document.querySelector('.ai-menu-footer-status')?.textContent ?? '';
const buttonIn = (scope: ParentNode, label: string) => all<HTMLButtonElement>('button', scope).find(node => node.textContent?.trim() === label || node.getAttribute('aria-label') === label);
const button = (label: string) => buttonIn(document, label)!;
const screen = () => document.querySelector<HTMLElement>('.ai-menu-upload')!;
const rows = () => all<HTMLTableRowElement>('.ai-menu-row');
const field = (row: number, label: string) => document.querySelector<HTMLInputElement & HTMLSelectElement>(`[aria-label="${label}, row ${row}"]`)!;
const taxSelect = () => document.querySelector<HTMLSelectElement>('[aria-label="Tax for All Products"]')!;
async function taxForIncluded(tax: string) {
  setValue(taxSelect(), tax);
  await pause();
}
const catStatusOf = (index: number) => rows()[index]!.querySelector('.ai-menu-category-status')?.textContent ?? '';
const include = (row: number) => document.querySelector<HTMLInputElement>(`[aria-label="Include row ${row}"]`)!;
function setValue(element: HTMLInputElement | HTMLSelectElement, value: string) {
  const prototype = element instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(element, value);
  element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
}
const click = (element: HTMLElement | undefined, label: string) => { assert(element && !(element as HTMLButtonElement).disabled, `${label} is available`); element!.click(); };
async function menuPhoto(width = 400, height = 300) {
  const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
  const context = canvas.getContext('2d')!; context.fillStyle = '#fff'; context.fillRect(0, 0, width, height);
  context.fillStyle = '#000'; context.font = '24px sans-serif'; context.fillText('MENU', 20, 40);
  const blob = await new Promise<Blob>(done => canvas.toBlob(value => done(value!), 'image/png'));
  return new File([blob], 'menu.png', { type: 'image/png' });
}
async function choosePhoto(file: File) {
  const input = document.querySelector<HTMLInputElement>('#ai-menu-image-file')!;
  const transfer = new DataTransfer(); transfer.items.add(file);
  input.files = transfer.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
  await until(() => !button('Extract Menu')?.disabled, 'photo selected');
}
let root: Root;
async function openScreen() {
  root?.unmount();
  document.getElementById('root')!.replaceChildren();
  root = createRoot(document.getElementById('root')!);
  flushSync(() => root.render(<div className="retail-dashboard-shell"><aside className="dashboard-sidebar" /><div className="dashboard-stage"><header className="retail-header">Inventory workspace</header>
    <main className="dashboard-workspace"><UploadExcelPage outletId="shop" token="token" onSessionExpired={() => { throw new Error('Session must not expire'); }} /></main></div></div>));
  const option = all<HTMLButtonElement>('.upload-excel-option').find(node => node.querySelector('strong')?.textContent === 'AI Menu Upload');
  click(option, 'AI Menu Upload option');
  await until(() => screen(), 'AI Menu Upload screen opens');
}
const MENU: [string, number][][] = [
  [['STARTERS', 95], ['Paneer Tikka ..... 220', 93], ['Veg Spring Roll ₹180', 91], ['Chicken Tikka (Half) 150', 90]],
  [['BEVERAGES', 96], ['Masala Tea 20', 94], ['Masala Tea 20', 94], ['Cold Coffee 90 120', 92], ['Lime Soda 4O', 45]],
  [['Served with love and fresh ingredients every day', 90]],
];
async function extract() {
  script = { paragraphs: MENU };
  click(button('Extract Menu') ?? button('Extract Again'), 'Extract Menu');
  await until(() => rows().length && !document.querySelector('.ai-menu-progress'), 'OCR finishes');
}
const validSuccess = (source: string, toCreate = 0) => {
  const products = source.trimEnd().split('\r\n').length - 1;
  return Response.json({ success: true, data: { canUpload: true, headerErrors: [], rows: [], duplicates: [{ rowNumber: 5, duplicateOf: 4 }], categorySummary: { reused: 2, toCreate },
    documents: Array.from({ length: products }, (_, index) => ({ rowNumber: index + 2, fields: { code: 11 + index } })) } });
};

async function run() {
  // Entry on the existing page: the four existing options are unchanged and first.
  await openScreen();
  const titles = all('.upload-excel-option strong').map(node => node.textContent);
  assert(titles.join('|') === 'Upload Excel|Upload Recipes|Upload with Premises|Excel Sheet Instructions|AI Menu Upload', 'Existing options keep their order; AI Menu Upload is added last');
  assert(getComputedStyle(document.querySelector('.ai-menu-picker .local-image-help')!).display === 'none', 'The shared picker’s “uploaded when you save the form” text is hidden only here');
  assert(screen().textContent!.includes('never uploaded or saved'), 'The screen says the photo is never uploaded');
  assert(button('Extract Menu').disabled, 'Extract waits for a photo');
  assert(calls.length === 0, 'Opening the screen makes no server request');

  // Photo, rotation and OCR failures: understandable messages and a retry.
  await choosePhoto(await menuPhoto());
  click(button('Rotate right'), 'Rotate right');
  await until(() => screen().textContent!.includes('Rotate photo · 90°'), 'Manual rotation is shown');
  script = { fail: 'download' };
  click(button('Extract Menu'), 'Extract Menu');
  await until(() => screen().querySelector('.ai-menu-alert.is-error'), 'download failure shown');
  assert(screen().querySelector('.ai-menu-alert.is-error')!.textContent!.includes('could not be downloaded'), 'A CDN or network failure is explained');
  script = { fail: 'recognize' };
  click(button('Try Again'), 'Try Again after a failure');
  await until(() => screen().querySelector('.ai-menu-alert.is-error')?.textContent?.includes('could not be read'), 'OCR failure shown');
  assert(terminated >= 1, 'The OCR worker is terminated after a failure');
  assert(calls.length <= 2 && calls.every(call => call.method === 'GET' && /^\/api\/outlets\/shop\/(categories|products)$/.test(call.path)),
    'Failed OCR attempts send nothing to the server except the read-only existing categories and products requests (started with the extraction so the menu can be compared)');
  script = { paragraphs: [], text: '  ' };
  click(button('Try Again'), 'Try Again');
  await until(() => screen().textContent!.includes('No text was found'), 'empty OCR result explained');
  await until(() => calls.length === 2, 'categories and products read after a completed extraction');
  assert(calls.every(call => call.method === 'GET') && calls.map(call => call.path).sort().join('|') === '/api/outlets/shop/categories|/api/outlets/shop/products', 'Extraction only reads the existing categories and products, once each');

  // Languages: English (default), Marathi and English + Marathi; anything else is blocked with a message.
  const languageSelect = () => document.querySelector<HTMLSelectElement>('.ai-menu-options select')!;
  const supported = all<HTMLOptionElement>('option', languageSelect()).filter(option => !option.closest('optgroup')).map(option => option.textContent);
  assert(supported.join('|') === 'English|Marathi|English + Marathi' && languageSelect().value === 'eng', 'English, Marathi and English + Marathi are offered as supported; English is the default');
  setValue(languageSelect(), 'mar');
  await until(() => screen().textContent!.includes('Marathi names go to Product Name'), 'Marathi explained');
  assert(!screen().querySelector('.ai-menu-language-blocked') && !button('Extract Menu')?.disabled, 'Marathi menus are not rejected: “Language Not Supported” is not shown');
  for (const unsupported of ['hin', 'eng+hin', 'other']) {
    setValue(languageSelect(), unsupported);
    await until(() => screen().querySelector('.ai-menu-language-blocked'), `${unsupported} blocked`);
    assert(screen().querySelector('.ai-menu-language-blocked')!.textContent!.includes('Language Not Supported') && button('Extract Again')?.disabled !== false && button('Extract Menu')?.disabled !== false,
      `${languageSelect().selectedOptions[0]!.textContent}: “Language Not Supported” is shown and extraction cannot run`);
  }
  const callsBefore = ocrCalls.length;
  click(button('Use English'), 'Use English');
  await until(() => languageSelect().value === 'eng' && !screen().querySelector('.ai-menu-language-blocked'), 'back to English');
  assert(ocrCalls.length === callsBefore, 'An unsupported language never starts OCR');

  // Successful extraction with English + Marathi.
  setValue(languageSelect(), 'eng+mar');
  await pause();
  assert(screen().textContent!.includes('Marathi names to Regional Name'), 'English + Marathi explains where each name goes');
  click(button('Extract Menu'), 'Extract after an empty result');
  script = { paragraphs: MENU };
  await until(() => rows().length && !document.querySelector('.ai-menu-progress'), 'OCR finishes');
  const last = ocrCalls.at(-1)!;
  assert(last.langs.join('+') === 'eng', 'English names are read with English language data; Marathi is read separately (covered by the real-OCR test)');
  assert(ocrCalls.slice(0, -1).every(call => call.langs.join('+') === 'eng'), 'English is the default language');
  const bitmap = await createImageBitmap(last.image!);
  assert(last.image!.type === 'image/png' && bitmap.width === 600 && bitmap.height === 800, 'OCR gets the whole photo, rotated 90° and enlarged for small text');
  await until(() => field(1, 'Category').options.length > 1, 'existing categories loaded');
  assert(calls.length === 2 && calls.every(call => call.method === 'GET') && calls.map(call => call.path).sort().join('|') === '/api/outlets/shop/categories|/api/outlets/shop/products',
    'Extraction writes nothing: only the outlet’s existing categories and products are read once (no image upload)');
  assert(terminated === ocrCalls.length - 1, 'Every started OCR worker is terminated');

  // Review: candidates, headings matched to existing categories, nothing invented.
  const names = rows().map((_, index) => field(index + 1, 'Product name').value);
  assert(names.join('|') === 'Paneer Tikka|Veg Spring Roll|Chicken Tikka (Half)|Masala Tea|Masala Tea|Cold Coffee|Lime Soda 4O', 'Products are read in menu order; headings and descriptions are not products');
  assert(field(1, 'Category').value === 'Starters' && field(4, 'Category').value === 'Beverages', 'Menu headings select the matching existing category');
  assert([...field(1, 'Category').options].map(option => option.value).join('|') === '|Starters|Beverages|Desserts', 'Each row offers only the outlet’s existing categories');
  assert(field(1, 'Category').tagName === 'SELECT', 'Categories cannot be typed, so no new category can be entered');
  const bulkItems = all('.ai-menu-bulk-item');
  assert(bulkItems.length === 2 && !button('Apply category') && !button('Apply tax') && !button('Apply Tax') && !document.querySelector('.ai-menu-bulk input')
    && all('.ai-menu-bulk select').length === 2 && bulkItems[0]!.querySelector('span')!.textContent === 'Tax for All Products (required)'
    && bulkItems[1]!.querySelector('span')!.textContent === 'Unit Type for included rows'
    && !!button('Apply Unit'),
    'Bulk controls retain Tax for All Products and Unit Type, with no bulk Category');
  assert([...taxSelect().options].map(option => option.value).join('|') === '|0|3|5|12|18|28' && taxSelect().value === '' && taxSelect().getAttribute('aria-invalid') === 'true',
    'The bulk Tax selector offers the GST rates, starts blank (no default) and is required');
  assert(!all('.ai-menu-table th').some(th => th.textContent === 'Tax')
    && !document.querySelector('[aria-label^="Tax, row"]'), 'There is no per-product Tax column or selector');
  assert(rows().every((_, index) => field(index + 1, 'Unit').tagName === 'SELECT'), 'Every row keeps its own Unit selection');
  assert(all('.ai-menu-table th').map(th => th.textContent).join('|') === 'Include|#|Product name|Regional name|Short name|Price|Category|Unit|Checks|Remove',
    'Table columns omit per-product Tax and retain Unit');
  assert(rows().every((_, index) => { const output = document.querySelector(`[aria-label="Short name, row ${index + 1}"]`)!;
    return output.tagName === 'OUTPUT' && output.textContent === (defaultProductShortName(field(index + 1, 'Product name').value.trim()) || '—'); }),
    'Each row shows, read-only, the Short Name the server creates (the shared defaultProductShortName of the Product Name)');
  assert(document.querySelector('[aria-label="Short name, row 1"]')!.textContent === 'PT', 'Paneer Tikka → PT, from the Product Name');
  const bulk = document.querySelector<HTMLElement>('.ai-menu-bulk')!.getBoundingClientRect();
  const lastItem = bulkItems.at(-1)!.getBoundingClientRect();
  assert(bulk.right - lastItem.right < 40, `No empty space is left where the removed controls were (${Math.round(bulk.right - lastItem.right)}px)`);
  assert(field(7, 'Price').value === '' && !include(7).checked, 'An unclear price (4O) is left blank and the row starts excluded');
  assert(field(6, 'Price').value === '' && !include(6).checked && rows()[5]!.textContent!.includes('Several prices were found (90, 120)'), 'Several prices are offered as a possible variant, not chosen');
  assert(rows()[6]!.textContent!.includes('unsure about this line (45% confidence)'), 'Low-confidence OCR is flagged');
  assert(taxSelect().value === '', 'Tax is never assigned automatically');
  assert(rows().every((_, index) => field(index + 1, 'Unit').value === 'Number'), 'Unit defaults to Number, a unit the existing import accepts');
  assert(rows()[4]!.textContent!.includes('Possible duplicate of row 4'), 'A repeated product is flagged as a possible duplicate');
  assert(rows()[2]!.textContent!.includes('"(" ")"'), 'Unsupported characters are flagged without being changed');
  assert(field(3, 'Product name').value === 'Chicken Tikka (Half)', 'The OCR name is not corrected automatically');
  assert(screen().querySelector('.ai-menu-ocr-text pre')!.textContent!.includes('Lime Soda 4O'), 'The original OCR text can be reviewed');
  assert(screen().querySelector('.ai-menu-ocr-text')!.textContent!.includes('Served with love'), 'Lines not used as products are listed');
  assert(button('Validate Products').disabled, 'Validation waits until tax is chosen');

  // Editing: remove symbols on request, tax for all products, bulk unit, choose a variant price, add and remove rows.
  click(buttonIn(rows()[2]!, 'Remove unsupported characters'), 'Remove unsupported characters');
  await until(() => field(3, 'Product name').value === 'Chicken Tikka Half', 'symbols removed on request');
  const bulkUnit = all<HTMLSelectElement>('.ai-menu-bulk-item:not(.ai-menu-tax-item) select')[0]!;
  const otherUnit = [...bulkUnit.options].map(option => option.value).find(value => value && value !== 'Number')!;
  setValue(bulkUnit, otherUnit); await pause();
  click(button('Apply Unit'), 'Apply Unit');
  await until(() => field(1, 'Unit').value === otherUnit, 'unit applied');
  assert(field(6, 'Unit').value === 'Number', 'Bulk unit changes included rows only');
  setValue(bulkUnit, 'Number'); await pause();
  click(button('Apply Unit'), 'Apply Unit (back to Number)');
  await until(() => field(1, 'Unit').value === 'Number', 'unit restored');
  await taxForIncluded('5');
  await until(() => taxSelect().value === '5' && taxSelect().getAttribute('aria-invalid') === null, 'tax chosen');
  click(include(6), 'Include the variant row');
  await taxForIncluded('5');
  click(buttonIn(rows()[5]!, '120'), 'Choose the 120 price');
  await until(() => field(6, 'Price').value === '120', 'variant price chosen');
  click(button('Add Product'), 'Add Product');
  await until(() => rows().length === 8, 'manual row added');
  assert(include(8).checked && field(8, 'Category').value === 'Beverages' && rows()[7]!.textContent!.includes('Added by hand'), 'A manual row is included, empty, and takes the last existing category');
  assert(button('Validate Products').disabled, 'A blank manual row blocks validation');
  setValue(field(8, 'Product name'), 'Water Bottle'); setValue(field(8, 'Price'), '20'); setValue(field(8, 'Unit'), 'Bottle');
  await until(() => document.querySelector('[aria-label="Short name, row 8"]')!.textContent === 'WB', 'Short Name preview follows the edited Product Name');
  click(button('Add Product'), 'Add another product');
  await until(() => rows().length === 9, 'second manual row added');
  click(button('Remove row 9'), 'Remove row 9');
  await until(() => rows().length === 8, 'row removed');
  click(include(2), 'Exclude row 2');
  await until(() => !include(2).checked, 'row 2 excluded');
  await until(() => !button('Validate Products').disabled, 'Validate enabled once included rows are complete');
  setValue(taxSelect(), ''); await pause();
  assert(button('Validate Products').disabled && taxSelect().getAttribute('aria-invalid') === 'true'
    && screen().textContent!.includes('Select the Tax for All Products to validate.'), 'Missing bulk Tax is flagged and blocks validation');
  await taxForIncluded('5');
  await until(() => !button('Validate Products').disabled, 'Validate enabled again when included rows have tax');
  assert(calls.length === 2, 'Reviewing sends nothing more to the server');

  // Validation 1: the server reports a problem on one row; it is shown on that row.
  validateReply = () => Response.json({ success: true, data: { canUpload: false, headerErrors: [], documents: [],
    rows: [{ rowNumber: 2, errors: [] }, { rowNumber: 3, errors: [{ column: 'Tax', message: 'Tax must identify exactly one GST percentage in the existing TAX_MASTER.' }] }] } });
  click(button('Validate Products'), 'Validate Products');
  await until(() => rows()[2]!.textContent!.includes('Tax: Tax must identify'), 'server error shown on its row');
  const sent = calls.at(-1)!;
  assert(sent.method === 'POST' && sent.path.endsWith('/products/import/validate') && sent.body!.mode === 'standard', 'Validation uses the existing validate endpoint in standard mode');
  const lines = sent.body!.source!.trimEnd().split('\r\n');
  assert(lines[0] === PRODUCT_COLUMNS.join(','), 'The CSV header is the exact 14-column Excel template');
  // English + Marathi names from a menu that prints no Marathi: each Regional Name is the automatic translation.
  assert(lines.slice(1).join('\n') === ['Paneer Tikka,पनीर टिक्का,220,220,0,0,Starters,,5,,Number,0,no,', 'Chicken Tikka Half,चिकन टिक्का हाफ,150,150,0,0,Starters,,5,,Number,0,no,',
    'Masala Tea,मसाला चहा,20,20,0,0,Beverages,,5,,Number,0,no,', 'Masala Tea,मसाला चहा,20,20,0,0,Beverages,,5,,Number,0,no,', 'Cold Coffee,कोल्ड कॉफी,120,120,0,0,Beverages,,5,,Number,0,no,',
    'Water Bottle,,20,20,0,0,Beverages,,5,,Bottle,0,no,'].join('\n'), 'The selected Tax (5) is in every row of the existing 14-column CSV. Included rows only, existing category names, MRP 0, Purchase 0, Stock 0, Weightable no and Price 1 = price');
  assert(!calls.some(call => call.path.endsWith('/products/import')), 'Validation never calls the import endpoint');

  // The import would create a category this review does not show (the outlet changed): AI Menu Upload stops.
  await taxForIncluded('12');
  validateReply = body => validSuccess(body.source, 1);
  click(button('Validate Products'), 'Validate with an unexpected new category reported');
  await until(() => screen().textContent!.includes('would create 1 new category, but this review shows 0'), 'unexpected new category refused');
  assert(button('Import Products').disabled, 'Import stays disabled when the import would create a category the review does not show');
  await until(() => field(1, 'Category').value === 'Starters', 'categories read again');
  await taxForIncluded('5');

  // An edit clears the server result; validation 2 succeeds.
  await taxForIncluded('12');
  await until(() => !rows()[2]!.textContent!.includes('Tax: Tax must identify'), 'editing clears the old server result');
  validateReply = body => validSuccess(body.source);
  click(button('Validate Products'), 'Validate again');
  await until(() => screen().querySelector('.ai-menu-alert.is-success')?.textContent?.includes('Import attempts left'), 'validated, with attempts left');
  const summary = screen().querySelector('.ai-menu-alert.is-success')!.textContent!;
  assert(summary.includes('5 products are ready') && summary.includes('1 identical copy will be skipped') && summary.includes('Import attempts left: 2'), `Validation shows the import count, skipped copies and attempts left (${summary})`);
  assert(!button('Import Products').disabled && button('Validate Products').disabled, 'Import is enabled only after validation');

  // Any edit after validation requires validation again.
  setValue(field(1, 'Price'), '230');
  await until(() => button('Import Products').disabled && !screen().querySelector('.ai-menu-alert.is-success'), 'edit invalidates validation');
  assert(!button('Validate Products').disabled, 'Validate is required again after an edit');
  click(button('Validate Products'), 'Validate after the edit');
  await until(() => !button('Import Products').disabled, 'validated again');

  // Import: explicit confirmation, cancel sends nothing, confirm sends the validated CSV and codes once.
  const validated = calls.at(-2)!;
  click(button('Import Products'), 'Import Products');
  await until(() => document.querySelector('.action-confirmation'), 'confirmation shown');
  const confirmText = document.querySelector('.action-confirmation')!.textContent!;
  assert(confirmText.includes('Import 5 products?') && confirmText.includes('2 excluded rows are not imported') && confirmText.includes('uses one import attempt'), 'Confirmation shows the count, excluded rows and the attempt it uses');
  click(button('Cancel'), 'Cancel the import');
  await until(() => !document.querySelector('.action-confirmation'), 'confirmation closed');
  assert(!calls.some(call => call.path.endsWith('/products/import')), 'Cancel sends nothing');
  let importCalls = 0;
  importReply = () => { importCalls++; return Response.json({ success: true, data: { success: true, created: 5, existing: 0, confirmedRows: [], unconfirmedRows: [], message: 'ok' } }); };
  click(button('Import Products'), 'Import Products again');
  await until(() => document.querySelector('.action-confirmation'), 'confirmation shown again');
  click(document.querySelector<HTMLButtonElement>('.action-confirm-button')!, 'Confirm import');
  await until(() => document.body.textContent!.includes('Products imported.'), 'import success shown');
  const imported = calls.find(call => call.path.endsWith('/products/import'))!;
  assert(importCalls === 1 && imported.method === 'POST' && imported.body!.source === validated.body!.source && JSON.stringify(imported.body!.codes) === '[11,12,13,14,15,16]', 'Import sends the validated CSV and codes to the existing endpoint exactly once');
  const importedRows = imported.body!.source!.trimEnd().split('\r\n').slice(1).map(line => line.split(','));
  assert(importedRows.length === 6 && importedRows.every(cells => cells.length === 14 && cells[8] === '12'), 'The import request carries the selected Tax (12) in the Tax column of every row, in the unchanged 14-column format');
  assert(document.body.textContent!.includes('5 products were added'), 'Success reports the created products');
  assert(field(1, 'Product name').disabled, 'Rows lock after the import');
  assert(calls.every(call => /\/api\/outlets\/shop\/(products(\/import(\/validate|\/quota)?)?|categories)$/.test(call.path))
    && calls.filter(call => /\/(categories|products)$/.test(call.path)).every(call => call.method === 'GET'), 'Only the existing categories and products (read), quota, validate and import endpoints were called');

  // Categories that cannot be loaded block validation until loaded again.
  await openScreen();
  await choosePhoto(await menuPhoto());
  categoriesReply = () => Response.json({ success: false, message: 'Unable to load categories right now.' }, { status: 503 });
  await extract();
  await until(() => button('Load Categories Again'), 'categories error shown');
  assert(field(1, 'Category').disabled && screen().textContent!.includes('Categories are needed to validate'), 'Without categories, no category can be chosen and validation waits');
  categoriesReply = () => Response.json({ success: true, data: EXISTING_CATEGORIES });
  click(button('Load Categories Again'), 'Load Categories Again');
  await until(() => field(1, 'Category').value === 'Starters', 'categories loaded on retry');

  // A failed import is never retried automatically and keeps the rows.
  await taxForIncluded('5');
  click(buttonIn(rows()[2]!, 'Remove unsupported characters'), 'Remove unsupported characters');
  await until(() => !button('Validate Products').disabled, 'ready');
  validateReply = body => validSuccess(body.source);
  click(button('Validate Products'), 'Validate');
  await until(() => !button('Import Products').disabled, 'validated');
  importCalls = 0;
  importReply = () => { importCalls++; throw new TypeError('Failed to fetch'); };
  click(button('Import Products'), 'Import');
  await until(() => document.querySelector('.action-confirmation'), 'confirmation');
  click(document.querySelector<HTMLButtonElement>('.action-confirm-button')!, 'Confirm');
  await until(() => screen().textContent!.includes('No automatic retry was made'), 'import failure explained');
  await pause(200);
  assert(importCalls === 1, 'A failed import is not retried automatically');
  assert(rows().length === 7 && field(1, 'Product name').value === 'Paneer Tikka', 'The review rows are kept after a failed import');
  assert(button('Import Products').disabled && !button('Validate Products').disabled, 'Importing again needs a new validation');

  // An outlet without categories: products cannot be validated; nothing is created.
  await openScreen();
  await choosePhoto(await menuPhoto());
  categoriesReply = () => Response.json({ success: true, data: [] });
  await extract();
  await until(() => screen().textContent!.includes('This outlet has no categories yet'), 'no categories explained');
  assert(field(1, 'Category').value === 'Starters' && catStatusOf(0) === 'New',
    'Without existing categories, the menu headings become new categories, to be created on import');
  categoriesReply = () => Response.json({ success: true, data: EXISTING_CATEGORIES });

  // Menu headings → categories, and the outlet's existing products. Starters and Beverages exist;
  // SOUPS is new. Paneer Tikka is already in Starters; Cold Coffee exists in Desserts.
  const categoryStore = [...EXISTING_CATEGORIES];
  categoriesReply = () => Response.json({ success: true, data: categoryStore });
  storedProducts = [{ documentId: 'p1', fields: { name: 'Paneer Tikka', regionalName: '', category: 'c1' } },
    { documentId: 'p2', fields: { name: 'Cold Coffee', regionalName: '', category: 'c3' } }];
  await openScreen();
  await choosePhoto(await menuPhoto());
  script = { paragraphs: [[['STARTERS', 95], ['Paneer Tikka 220', 93], ['Veg Spring Roll 180', 91]], [['SOUPS', 96], ['Tomato Soup 90', 94], ['Sweet Corn Soup 95', 94]],
    [['BEVERAGES', 96], ['Cold Coffee 120', 92], ['Masala Chai 30', 94]]] };
  click(button('Extract Menu'), 'Extract a menu with existing and new categories');
  await until(() => rows().length === 6 && !document.querySelector('.ai-menu-progress') && rows()[0]!.textContent!.includes('Already Exists'), 'catalogue checked');
  assert(['Starters', 'Starters', 'Soups', 'Soups', 'Beverages', 'Beverages'].every((name, index) => field(index + 1, 'Category').value === name),
    'Each heading sets the category of the products under it: existing ones reused, SOUPS as a new category');
  assert(catStatusOf(0) === 'Existing' && catStatusOf(2) === 'New', 'Category status is shown per row');
  assert([...field(3, 'Category').querySelectorAll('optgroup')].map(group => group.label).join('|') === 'Existing categories|New categories from this menu'
    && [...field(3, 'Category').options].some(option => option.value === 'Soups' && option.textContent === 'Soups (new)'), 'New categories are listed apart from the existing ones');
  const catalog = screen().querySelector('.ai-menu-catalog')!.textContent!;
  assert(catalog.includes('2 reused') && catalog.includes('1 new: Soups') && catalog.includes('4 new') && catalog.includes('1 already exists') && catalog.includes('1 possible duplicate'),
    `The review summarises reused and new categories, and new, existing and possible duplicate products (${catalog})`);
  assert(!include(1).checked && rows()[0]!.textContent!.includes('already exists in Starters'), 'A product already in the same category is shown with its category and starts excluded');
  assert(!include(5).checked && rows()[4]!.textContent!.includes('Possible Duplicate') && rows()[4]!.textContent!.includes('another category (Desserts)'),
    'The same product in another category is a possible duplicate and starts excluded');
  assert([2, 3, 4, 6].every(row => include(row).checked) && rows()[1]!.textContent!.includes('New Product'), 'New products start included');
  click(include(1), 'Include the existing product');
  await until(() => rows()[0]!.textContent!.includes('Already exists:'), 'existing product blocked');
  await taxForIncluded('5');
  assert(button('Validate Products').disabled, 'A product that already exists cannot be validated for import');
  click(include(1), 'Exclude the existing product again');
  click(buttonIn(rows()[4]!, 'Different product — include it'), 'Confirm Cold Coffee is a different product');
  await until(() => include(5).checked && rows()[4]!.textContent!.includes('New Product — Confirmed'), 'possible duplicate confirmed');
  await taxForIncluded('5');
  // Another device adds Masala Chai before validation: the check is repeated and it is caught.
  storedProducts = [...storedProducts, { documentId: 'p3', fields: { name: 'Masala Chai', regionalName: '', category: 'c2' } }];
  await until(() => !button('Validate Products').disabled, 'ready to validate');
  let validateCalls = 0;
  validateReply = () => { validateCalls++; return Response.json({}); };
  click(button('Validate Products'), 'Validate after the outlet changed');
  await until(() => screen().textContent!.includes('products changed since they were read'), 'outlet change caught');
  assert(validateCalls === 0 && rows()[5]!.textContent!.includes('Already exists:'), 'A product added since the review is caught before validation');
  click(include(6), 'Exclude Masala Chai');
  const created: string[] = [];
  validateReply = body => {
    validateCalls++;
    const products = body.source.trimEnd().split('\r\n').slice(1);
    return Response.json({ success: true, data: { canUpload: true, headerErrors: [], rows: [], duplicates: [], categorySummary: { reused: 2, toCreate: 1 },
      documents: products.map((_, index) => ({ rowNumber: index + 2, fields: { code: 31 + index } })) } });
  };
  importReply = body => {
    // As the existing import does: create the missing category, then the products in it.
    for (const line of body.source.trimEnd().split('\r\n').slice(1)) {
      const [name, regionalName, , , , , category] = line.split(',');
      let stored = categoryStore.find(item => item.name.toLowerCase() === category!.toLowerCase());
      if (!stored) { stored = { id: `c${categoryStore.length + 1}`, name: category! }; categoryStore.push(stored); created.push(category!); }
      storedProducts = [...storedProducts, { documentId: `new-${storedProducts.length}`, fields: { name: name!, regionalName: regionalName!, category: stored.id } }];
    }
    return Response.json({ success: true, data: { success: true, created: 4, existing: 0, categoriesCreated: created.length, categoriesReused: 2, confirmedRows: [], unconfirmedRows: [], message: 'ok' } });
  };
  click(button('Validate Products'), 'Validate the reviewed products');
  await until(() => !button('Import Products').disabled, 'validated with one new category');
  const sentSource = calls.filter(call => call.path.endsWith('/import/validate')).at(-1)!.body!.source!;
  assert(sentSource.includes('Tomato Soup,,90,90,0,0,Soups,') && !sentSource.includes('Paneer Tikka') && !sentSource.includes('Masala Chai') && sentSource.includes('Cold Coffee,,120,120,0,0,Beverages,'),
    'The import receives only the new products, with existing category names reused and the new category by name');
  click(button('Import Products'), 'Import');
  await until(() => document.querySelector('.action-confirmation'), 'confirmation');
  const summaryText = document.querySelector('.action-confirmation')!.textContent!;
  assert(summaryText.includes('4 new products will be added') && summaryText.includes('1 new category is created: Soups') && summaryText.includes('1 product already exists and is skipped'),
    `The final summary lists new categories, new products and existing products skipped (${summaryText})`);
  assert(created.length === 0 && !calls.some(call => call.method !== 'GET' && !call.path.includes('/products/import')), 'Nothing is created before the import is confirmed');
  click(document.querySelector<HTMLButtonElement>('.action-confirm-button')!, 'Confirm import');
  await until(() => document.body.textContent!.includes('Products imported.'), 'import done');
  assert(created.join('|') === 'Soups' && categoryStore.filter(item => item.name === 'Soups').length === 1, 'Only the missing category was created, once');
  const detail = document.body.textContent!;
  assert(detail.includes('1 new category was created') && detail.includes('Read back from the outlet: 4 of 4 products found in their categories'),
    'After the import the outlet is read again and every imported product is found in its category');
  assert(storedProducts.filter(product => product.fields.name === 'Paneer Tikka').length === 1, 'The existing product was not imported again');
  storedProducts = [];
  categoriesReply = () => Response.json({ success: true, data: EXISTING_CATEGORIES });

  // A Marathi menu: read with the Marathi model; Marathi names go to Product Name, Regional Name stays blank.
  await openScreen();
  await choosePhoto(await menuPhoto());
  setValue(languageSelect(), 'mar'); await pause();
  script = { paragraphs: [[['व्हेज स्पेशल', 92], ['दाल फ्राय ९०', 95], ['पनीर टिक्का मसाला 150', 94]]] };
  click(button('Extract Menu'), 'Extract the Marathi menu');
  await until(() => rows().length === 2 && !document.querySelector('.ai-menu-progress'), 'Marathi OCR finishes');
  assert(ocrCalls.at(-1)!.langs.join('+') === 'mar', 'Marathi menus are read with the Marathi language model, never English');
  assert(field(1, 'Product name').value === 'दाल फ्राय' && field(1, 'Price').value === '90' && field(2, 'Product name').value === 'पनीर टिक्का मसाला' && field(2, 'Price').value === '150',
    'Marathi names (with matras and conjuncts) go to Product Name; Devanagari and Arabic digits are read as prices');
  assert(field(1, 'Regional name').value === '' && field(2, 'Regional name').value === '', 'Regional Name is left blank for a Marathi menu');
  assert(field(1, 'Category').value === 'व्हेज स्पेशल' && catStatusOf(0) === 'New',
    'A Marathi heading with no matching existing category becomes a new category in Marathi');

  // Menu printed in Marathi, Names in English: product names and category headings found in the
  // built-in menu dictionary are translated and marked Auto-translated – verify (rows wait for the
  // user); the printed Marathi becomes the Regional Name. A name or heading outside it is marked
  // Needs Translation. A translated category can be corrected once for all its products.
  await openScreen();
  await choosePhoto(await menuPhoto());
  setValue(languageSelect(), 'mar'); await pause();
  const namesSelect = () => all<HTMLSelectElement>('.ai-menu-options select')[1]!;
  assert(namesSelect().value === 'mar' && [...namesSelect().options].map(option => option.value).join('|') === 'eng|mar|eng+mar', 'Names in offers English, Marathi and English + Marathi, and follows Menu printed in until changed');
  setValue(namesSelect(), 'eng'); await pause();
  assert(screen().textContent!.includes('This menu does not print English: product names and categories found in the built-in menu dictionary are translated automatically'), 'The Names in hint says names and categories are translated');
  script = { paragraphs: [[['व्हेज स्पेशल', 92], ['दाल फ्राय ९०', 95], ['पनीर टिक्का मसाला 150', 94]], [['मिठाई', 93], ['गुलाब जामुन 60', 95], ['कचोरी २५', 94]]] };
  click(button('Extract Menu'), 'Extract the Marathi menu with English names');
  await until(() => rows().length === 4 && !document.querySelector('.ai-menu-progress') && field(1, 'Category').options.length > 1, 'Marathi OCR finishes (English names)');
  assert(ocrCalls.at(-1)!.langs.join('+') === 'mar', 'The menu is still read as printed, in Marathi');
  assert(rows().map((_, index) => field(index + 1, 'Product name').value).join('|') === 'Dal Fry|Paneer Tikka Masala|Gulab Jamun|',
    'Names in the built-in dictionary are translated to English; a name outside it is left blank');
  assert(rows().map((_, index) => field(index + 1, 'Regional name').value).join('|') === 'दाल फ्राय|पनीर टिक्का मसाला|गुलाब जामुन|कचोरी', 'The printed Marathi names are the Regional Names');
  assert(rows().map((_, index) => field(index + 1, 'Category').value).join('|') === 'Veg Special|Veg Special||', 'The translated heading is the category of every product under it; the untranslated one is blank');
  // Automatic selection: translated rows are selected by the same checks as printed ones; the row
  // with no English name waits.
  assert(rows().map((_, index) => include(index + 1).checked).join() === 'true,true,true,false', 'Rows with a clear translated name and a price start selected; the row without a name waits');
  const selectionBar = () => document.querySelector<HTMLElement>('[aria-label="Select products"]')!;
  assert(selectionBar().textContent!.startsWith('3 of 4 selected · 1 excluded') && footerText().includes('3 of 4'), `The selection counts are shown (${selectionBar().textContent})`);
  assert(rows()[0]!.textContent!.includes('Auto-translated – verify') && rows()[0]!.textContent!.includes('Printed: दाल फ्राय') && rows()[0]!.textContent!.includes('Printed: व्हेज स्पेशल')
    && catStatusOf(0) === 'New' && rows()[0]!.textContent!.includes('व्हेज स्पेशल'),
    'An auto-translated name and category are marked, with the printed Marathi as references and as the regional category');
  assert(rows()[3]!.textContent!.includes('Needs Translation') && rows()[3]!.textContent!.includes('Printed: कचोरी') && rows()[3]!.textContent!.includes('Printed: मिठाई'),
    'A name and heading outside the dictionary are marked Needs Translation');
  assert(screen().textContent!.includes('Auto-translated with the built-in menu dictionary and phonetic spelling: 3 product names, 1 category.'), 'The notice counts the auto-translated names and categories');
  assert(rows().every((_, index) => ![...field(index + 1, 'Category').options].some(option => /\p{Script=Devanagari}/u.test(option.value))), 'The Marathi headings are not offered as English categories');
  const headingPanel = () => document.querySelector<HTMLElement>('[aria-label="Category translation"]')!;
  const headingEntry = (index: number) => all<HTMLElement>('.ai-menu-heading-name')[index]!;
  assert(all('.ai-menu-heading-name').length === 2 && document.querySelector<HTMLInputElement>('[aria-label="Category name for व्हेज स्पेशल"]')!.value === 'Veg Special'
    && document.querySelector<HTMLInputElement>('[aria-label="Category name for मिठाई"]')!.value === ''
    && headingEntry(0).textContent!.includes('Auto-translated – verify') && headingEntry(1).textContent!.includes('Needs Translation') && !headingEntry(0).textContent!.includes('Needs Translation'),
    'Each heading is listed once: the translated one with its category, the other needing a name');
  // Manual correction: the translated category is changed once for every product under it (existing category reused).
  setValue(document.querySelector<HTMLInputElement>('[aria-label="Category name for व्हेज स्पेशल"]')!, 'starters'); await pause();
  click(buttonIn(headingEntry(0), 'Apply Category'), 'Apply Category (corrected translation)');
  setValue(document.querySelector<HTMLInputElement>('[aria-label="Category name for मिठाई"]')!, 'dessert'); await pause();
  click(buttonIn(headingEntry(1), 'Apply Category'), 'Apply Category (entered)');
  await until(() => field(3, 'Category').value === 'Desserts' && field(1, 'Category').value === 'Starters', 'categories applied');
  assert(field(2, 'Category').value === 'Starters' && catStatusOf(0) === 'Existing' && !rows()[0]!.textContent!.includes('Auto-translated – verify Printed: व्हेज'),
    'The corrected category ("starters" → Starters) reuses the existing category for every product of that heading');
  assert(catStatusOf(2) === 'Existing' && !headingPanel().querySelector('.ai-menu-translate, .ai-menu-auto'), 'An entered category name matching an existing category ("dessert" → Desserts) reuses it');
  assert(document.querySelector('[aria-label="Short name, row 1"]')!.textContent === 'DF', 'The Short Name comes from the English Product Name');
  // A manual choice is kept while fields are edited.
  click(include(2), 'Exclude row 2 by hand');
  await until(() => !include(2).checked, 'row 2 excluded');
  setValue(field(2, 'Regional name'), 'पनीर टिक्का मसाला खास'); setValue(field(2, 'Price'), '155'); setValue(field(2, 'Category'), 'Desserts');
  setValue(field(2, 'Product name'), 'Paneer Tikka Masala Special');
  await pause();
  assert(!include(2).checked && selectionBar().textContent!.startsWith('2 of 4 selected · 2 excluded'), 'Editing the name, regional name, price and category never changes a manual selection');
  setValue(field(2, 'Product name'), 'Paneer Tikka Masala'); setValue(field(2, 'Regional name'), 'पनीर टिक्का मसाला'); setValue(field(2, 'Price'), '150'); setValue(field(2, 'Category'), 'Starters');
  click(include(2), 'Include row 2 again');
  // Deselect All / Select All.
  click(buttonIn(selectionBar(), 'Deselect All'), 'Deselect All');
  await until(() => rows().every((_, index) => !include(index + 1).checked), 'all deselected');
  assert(selectionBar().textContent!.startsWith('0 of 4 selected · 4 excluded') && buttonIn(selectionBar(), 'Deselect All')!.disabled, 'Deselect All excludes every row');
  // A row the user unticked is not selected again by typing its missing name.
  setValue(field(4, 'Product name'), 'Kachori');
  await pause();
  assert(!include(4).checked, 'Entering a missing name does not override the user’s Deselect All');
  click(buttonIn(selectionBar(), 'Select All'), 'Select All');
  await until(() => rows().every((_, index) => include(index + 1).checked), 'all selected');
  assert(selectionBar().textContent!.startsWith('4 of 4 selected · 0 excluded') && buttonIn(selectionBar(), 'Select All')!.disabled && footerText().includes('4 of 4'),
    'Select All selects every row; the counts follow');
  setValue(field(3, 'Product name'), 'Gulab Jamun Bowl');
  await until(() => !rows()[2]!.querySelector('.ai-menu-auto'), 'an edited name is no longer marked as automatic');
  await taxForIncluded('5');
  validateReply = body => validSuccess(body.source);
  await until(() => !button('Validate Products').disabled, 'ready to validate (translated names)');
  const callsBeforeValidate = calls.length;
  click(button('Validate Products'), 'Validate the translated names (mocked server)');
  await until(() => calls.slice(callsBeforeValidate).some(call => call.path.endsWith('/import/validate')), 'validation sent');
  assert(calls.slice(callsBeforeValidate).find(call => call.path.endsWith('/import/validate'))!.body!.source!.trimEnd().split('\r\n').slice(1).join('\n') === ['Dal Fry,दाल फ्राय,90,90,0,0,Starters,,5,,Number,0,no,', 'Paneer Tikka Masala,पनीर टिक्का मसाला,150,150,0,0,Starters,,5,,Number,0,no,',
    'Gulab Jamun Bowl,गुलाब जामुन,60,60,0,0,Desserts,,5,,Number,0,no,', 'Kachori,कचोरी,25,25,0,0,Desserts,,5,,Number,0,no,'].join('\n'), 'The existing 14-column CSV carries the English names, the printed Marathi Regional Names and the categories; no regional category');

  // Menu printed in English, Names in English + Marathi (the reported case): every Regional Name and
  // regional category is translated automatically, marked Auto-translated – verify; rows stay included.
  categoriesReply = () => Response.json({ success: true, data: [...EXISTING_CATEGORIES, { id: 'c4', name: 'Soups' }, { id: 'c5', name: 'Veg Starters' }] });
  await openScreen();
  await choosePhoto(await menuPhoto());
  setValue(languageSelect(), 'eng'); await pause();
  setValue(namesSelect(), 'eng+mar'); await pause();
  assert(screen().textContent!.includes('This menu does not print Marathi: Regional Names and regional categories are translated automatically with the built-in menu dictionary'), 'The hint says Marathi names are translated');
  script = { paragraphs: [[['SOUPS', 95], ['Tomato soup 120', 94], ['Veg Manchow soup 120', 93]], [['VEG STARTERS', 95], ['Paneer Chilly 210', 94]]] };
  click(button('Extract Menu'), 'Extract the English menu with English + Marathi names');
  await until(() => rows().length === 3 && !document.querySelector('.ai-menu-progress') && field(1, 'Category').options.length > 1, 'English OCR finishes (English + Marathi names)');
  assert(rows().map((_, index) => `${field(index + 1, 'Product name').value}|${field(index + 1, 'Regional name').value}`).join(';')
    === 'Tomato soup|टोमॅटो सूप;Veg Manchow soup|व्हेज मंचाऊ सूप;Paneer Chilly|पनीर चिली', 'Every Regional Name is translated from the English name');
  const regionalCategoryOf = (row: number) => rows()[row - 1]!.querySelector('.ai-menu-regional-category')?.textContent ?? '';
  assert(regionalCategoryOf(1) === 'सूपAuto-translated – verify' && regionalCategoryOf(3) === 'व्हेज स्टार्टर्सAuto-translated – verify',
    'The regional category is translated and labelled Not imported');
  assert(rows().every(row => row.textContent!.includes('Auto-translated – verify') && !row.textContent!.includes('Needs Translation')), 'Nothing is left as Needs Translation');
  assert(field(1, 'Category').value === 'Soups' && field(3, 'Category').value === 'Veg Starters', 'The English headings still select the existing categories');
  assert(screen().textContent!.includes('Auto-translated with the built-in menu dictionary and phonetic spelling: 3 Regional Names, 2 regional categories (not imported).'), 'The notice counts the translations');
  setValue(field(2, 'Regional name'), 'व्हेज मनचाव सूप');
  await until(() => !rows()[1]!.querySelector('.ai-menu-printed'), 'an edited Regional Name is no longer marked as automatic');
  await taxForIncluded('5');
  validateReply = body => validSuccess(body.source);
  await until(() => !button('Validate Products').disabled, 'ready to validate (auto-translated Regional Names)');
  const callsBeforeRegional = calls.length;
  click(button('Validate Products'), 'Validate the auto-translated Regional Names');
  await until(() => calls.slice(callsBeforeRegional).some(call => call.path.endsWith('/import/validate')), 'validation sent (regional)');
  const regionalCsv = calls.slice(callsBeforeRegional).find(call => call.path.endsWith('/import/validate'))!.body!.source!;
  assert(regionalCsv.includes('Tomato soup,टोमॅटो सूप,') && regionalCsv.includes('Veg Manchow soup,व्हेज मनचाव सूप,') && !regionalCsv.includes('स्टार्टर्स'),
    `The Regional Names (as checked by the user) go in the existing CSV; the regional category does not (${regionalCsv})`);
  categoriesReply = () => Response.json({ success: true, data: EXISTING_CATEGORIES });

  // Automatic selection with an existing product and a missing price; Select All never selects a
  // product the outlet already has. Close, then open the screen again: it starts empty.
  storedProducts = [{ documentId: 'p-tea', fields: { name: 'Masala Tea', regionalName: '', category: 'c2' } }];
  await openScreen();
  await choosePhoto(await menuPhoto());
  script = { paragraphs: [[['BEVERAGES', 96], ['Masala Tea 20', 94], ['Cold Coffee 90', 94], ['Lassi 50', 93], ['Kulfi', 92]]] };
  click(button('Extract Menu'), 'Extract a menu with an existing product and a missing price');
  await until(() => rows().length === 4 && !document.querySelector('.ai-menu-progress') && !!rows()[0]!.querySelector('.ai-menu-product-status'), 'OCR finishes (selection)');
  const bar = () => document.querySelector<HTMLElement>('[aria-label="Select products"]')!;
  assert(rows().map((_, index) => include(index + 1).checked).join() === 'false,true,true,false' && rows()[0]!.textContent!.includes('Already Exists'),
    'Only eligible products start selected: not the existing product, not the product without a price');
  assert(bar().textContent!.startsWith('2 of 4 selected · 2 excluded') && bar().textContent!.includes('1 already in this outlet stay excluded'), `Counts (${bar().textContent})`);
  const card = (label: string) => all<HTMLElement>('.ai-menu-summary > div').find(node => node.textContent!.includes(label))?.querySelector('strong')?.textContent;
  assert(card('Extracted') === '4' && card('Included') === '2' && card('Excluded') === '2' && card('Ready to Import') === '2' && card('To Check') === '1',
    `Summary: 4 extracted, 2 included, 2 excluded, 2 ready, 1 to check (Kulfi; not the existing product) (${all<HTMLElement>('.ai-menu-summary > div').map(node => node.textContent).join(' | ')})`);
  const reasonsOf = (index: number) => all<HTMLElement>('.ai-menu-reasons li', rows()[index]!).map(node => node.textContent).join(' | ');
  assert(reasonsOf(0) === 'Already in this outlet – not imported again' && reasonsOf(3) === 'No price found – enter a price to include' && reasonsOf(1) === '',
    `Each excluded row says why (${reasonsOf(0)} / ${reasonsOf(3)})`);
  const headerBox = () => document.querySelector<HTMLInputElement>('.ai-menu-table th input[type="checkbox"]')!;
  assert(headerBox().indeterminate && !headerBox().checked, 'The header checkbox shows a partial selection');
  click(headerBox(), 'Header checkbox: Select All');
  await until(() => bar().textContent!.startsWith('3 of 4 selected'), 'header selected all');
  assert(headerBox().checked && !include(1).checked && card('To Check') === '1', 'The header checkbox selects every eligible row (not the existing one); Kulfi now counts once, as an included row with an error');
  click(headerBox(), 'Header checkbox: Deselect All');
  await until(() => bar().textContent!.startsWith('0 of 4 selected'), 'header deselected all');
  assert(!headerBox().checked && !headerBox().indeterminate && card('To Check') === '0' && reasonsOf(1) === 'Excluded by you', 'Deselected by the user: Excluded by you, not counted To Check');
  click(headerBox(), 'Header checkbox: Select All again');
  await until(() => bar().textContent!.startsWith('3 of 4 selected'), 'header selected all again');
  click(buttonIn(bar(), 'Deselect All'), 'Deselect All');
  await until(() => bar().textContent!.startsWith('0 of 4 selected · 4 excluded'), 'deselected');
  click(buttonIn(bar(), 'Select All'), 'Select All');
  await until(() => bar().textContent!.startsWith('3 of 4 selected · 1 excluded'), 'selected');
  assert(!include(1).checked && include(4).checked && rows()[3]!.textContent!.includes('No price was found on the menu. Enter the price.'),
    'Select All leaves the existing product excluded; a selected row without a price shows what to enter');
  assert(buttonIn(bar(), 'Select All')!.disabled, 'Select All is done when every eligible row is selected');
  // The review was changed: the dialog's X button and Escape ask first too.
  click(document.querySelector<HTMLElement>('.upload-excel-close-icon')!, 'The dialog X button');
  await until(() => !!document.querySelector('.ai-menu-close-confirm'), 'close confirmation shown for the X button');
  click(buttonIn(document.querySelector<HTMLElement>('.ai-menu-close-confirm')!, 'Continue Reviewing'), 'Continue Reviewing (X)');
  await until(() => !document.querySelector('.ai-menu-close-confirm'), 'confirmation closed (X)');
  const escape = new Event('cancel', { cancelable: true });
  document.querySelector<HTMLDialogElement>('.upload-excel-dialog')!.dispatchEvent(escape);
  await until(() => !!document.querySelector('.ai-menu-close-confirm'), 'close confirmation shown for Escape');
  assert(escape.defaultPrevented && !!screen(), 'Escape does not close the changed review');
  click(buttonIn(document.querySelector<HTMLElement>('.ai-menu-close-confirm')!, 'Continue Reviewing'), 'Continue Reviewing (Escape)');
  await until(() => !document.querySelector('.ai-menu-close-confirm'), 'confirmation closed (Escape)');
  // The review was changed: Close asks first. Continue Reviewing keeps every row; Discard Review closes.
  click(button('Close'), 'Close the review');
  await until(() => !!document.querySelector('.ai-menu-close-confirm'), 'close confirmation shown');
  const closeDialog = () => document.querySelector<HTMLElement>('.ai-menu-close-confirm')!;
  assert(closeDialog().textContent!.includes('Close without importing?') && closeDialog().textContent!.includes('Your reviewed product list will be discarded. Are you sure you want to close?'),
    'The close confirmation explains that the review is discarded');
  click(buttonIn(closeDialog(), 'Continue Reviewing'), 'Continue Reviewing');
  await until(() => !document.querySelector('.ai-menu-close-confirm'), 'confirmation closed');
  assert(!!screen() && rows().length === 4, 'Continue Reviewing keeps the review open with every row');
  click(button('Close'), 'Close the review again');
  await until(() => !!document.querySelector('.ai-menu-close-confirm'), 'close confirmation shown again');
  click(buttonIn(closeDialog(), 'Discard Review'), 'Discard Review');
  await until(() => !screen(), 'screen closed');
  click(all<HTMLButtonElement>('.upload-excel-option').find(node => node.querySelector('strong')?.textContent === 'AI Menu Upload'), 'Open AI Menu Upload again');
  await until(() => screen(), 'screen open again');
  assert(rows().length === 0 && !document.querySelector('[aria-label="Select products"]') && button('Extract Menu')!.disabled,
    'Closing discards the review (nothing is kept or saved); the screen opens empty');
  // Nothing changed after extracting: Close closes at once, without asking.
  await choosePhoto(await menuPhoto());
  script = { paragraphs: [[['BEVERAGES', 96], ['Masala Tea 20', 94]]] };
  click(button('Extract Menu'), 'Extract a menu, then close without changes');
  await until(() => rows().length === 1 && !document.querySelector('.ai-menu-progress'), 'OCR finishes (unchanged close)');
  click(button('Close'), 'Close an unchanged review');
  await until(() => !screen(), 'unchanged review closed');
  assert(!document.querySelector('.ai-menu-close-confirm'), 'No confirmation when nothing was changed');
  storedProducts = [];

  // Final state for screenshots: an English + Marathi review.
  await openScreen();
  await choosePhoto(await menuPhoto());
  setValue(languageSelect(), 'eng+mar'); await pause();
  script = { paragraphs: [[['STARTERS स्टार्टर्स', 95], ['Paneer Tikka पनीर टिक्का 220', 92], ['Veg Spring Roll व्हेज स्प्रिंग रोल 180', 90], ['Hara Bhara Kabab 160', 91]],
    [['BEVERAGES', 96], ['पेये', 93], ['Masala Tea 20', 94], ['मसाला चहा', 90], ['Cold Coffee कोल्ड कॉफी 90', 92]]] };
  click(button('Extract Menu'), 'Extract the English + Marathi menu');
  await until(() => rows().length && !document.querySelector('.ai-menu-progress') && field(1, 'Category').value === 'Starters', 'bilingual OCR finishes');
  assert(rows().map((_, index) => `${field(index + 1, 'Product name').value}|${field(index + 1, 'Regional name').value}`).join(';')
    === 'Paneer Tikka|पनीर टिक्का;Veg Spring Roll|व्हेज स्प्रिंग रोल;Hara Bhara Kabab|हरा भरा कबाब;Masala Tea|मसाला चहा;Cold Coffee|कोल्ड कॉफी', 'English names fill Product Name and Marathi names fill Regional Name (same row and the line below)');
  assert(field(3, 'Regional name').value === 'हरा भरा कबाब' && rows()[2]!.textContent!.includes('Auto-translated – verify') && include(3).checked,
    'A Marathi name not printed on a bilingual menu is translated, marked Auto-translated – verify; the product stays included');
  setValue(field(2, 'Regional name'), 'व्हेज रोल');
  await until(() => field(2, 'Regional name').value === 'व्हेज रोल', 'Marathi edited');
  assert(field(2, 'Regional name').value === 'व्हेज रोल', 'Marathi text can be edited and displays correctly');
  const regionalCategory = (row: number) => rows()[row - 1]!.querySelector('.ai-menu-regional-category')?.textContent ?? '';
  assert(regionalCategory(1) === 'स्टार्टर्स' && regionalCategory(4) === 'पेये'
    && field(1, 'Category').value === 'Starters' && field(4, 'Category').value === 'Beverages',
    'The printed Marathi heading is shown as the Regional Category, labelled Not imported; the English heading selects the category');
  assert(document.querySelector('[aria-label="Short name, row 2"]')!.textContent === 'VSR', 'The Short Name comes from the English Product Name, not the Regional Name');
  await taxForIncluded('5');
  validateReply = body => validSuccess(body.source);
  document.querySelector('.ai-menu-step:nth-of-type(2)')?.scrollIntoView();
  const dialog = document.querySelector<HTMLDialogElement>('.upload-excel-dialog')!;
  const edge = dialog.getBoundingClientRect().right;
  const wide = all<HTMLElement>('*', dialog).filter(node => node.getBoundingClientRect().right > edge + 1).slice(0, 5)
    .map(node => `${node.tagName.toLowerCase()}.${node.className}`);
  assert(dialog.scrollWidth <= dialog.clientWidth, `The dialog has no horizontal overflow (${dialog.scrollWidth} vs ${dialog.clientWidth}: ${wide.join(', ')})`);
}

run().then(() => { results.textContent = JSON.stringify({ passed: checks, failed: 0 }); },
  (error: Error) => { results.textContent = JSON.stringify({ passed: checks, failed: `${error.message}` }); });
