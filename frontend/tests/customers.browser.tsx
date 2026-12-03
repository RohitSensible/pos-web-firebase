import { readMasterSnapshot } from '../src/utils/masterSnapshots.ts';
import { createRoot } from 'react-dom/client';
import App from '../src/App.tsx';
import '../src/index.css';
localStorage.clear();
localStorage.setItem('pos_user_session', JSON.stringify({ id: 'signed', name: 'Current User', email: 'user@example.com', role: 'Admin', terminal: 'POS', token: 'mock-token' }));
localStorage.setItem('pos_selected_outlet', JSON.stringify({ id: 'shop', name: 'Existing Shop' }));
const checks: string[] = [];
function assert(ok: unknown, message: string) { if (!ok) throw new Error(message); checks.push(message); }
const pause = () => new Promise(resolve => setTimeout(resolve, 25));
async function until(check: () => unknown, message: string) { for (let i = 0; i < 120; i++) { if (check()) return; await pause(); } throw new Error('Timeout: ' + message); }
interface Customer { documentId: string; name: string; contact: string; altContact: string; email: string; gstNo: string; address: string; creditLimit: number; dayLimit: number; balance: number; birthdayDate: string; anniversaryDate: string; allowedCredit: boolean }
let records: Customer[] = [{ documentId: 'existing', name: 'Database Customer', contact: '9876543210', altContact: '', email: 'database@example.com', gstNo: '', address: '', creditLimit: 100, dayLimit: 10, balance: 75.25, birthdayDate: '', anniversaryDate: '', allowedCredit: true }];
const submissions: Record<string, unknown>[] = [];
const updates: Record<string, unknown>[] = [];
let getStatus = 200, postStatus = 200;
let releaseGet: (() => void) | undefined, releasePost: (() => void) | undefined;
window.fetch = async (input, init) => {
  const path = String(input);
  if (path.includes('/dashboard?')) return Response.json({ data: { payments: {} } });
  assert(path === '/api/outlets/shop/customers' || (init?.method === 'PATCH' && path === '/api/outlets/shop/customers/existing'), 'Customer requests use the selected outlet');
  assert((init?.headers as Record<string, string>).Authorization === 'Bearer mock-token', 'Customer requests include session authentication');
  if (init?.method === 'PATCH') {
    const body = JSON.parse(String(init.body)); updates.push(body);
    records = records.map(record => record.documentId === 'existing' ? { ...record, ...body } : record);
    return Response.json({ success: true, data: records.find(record => record.documentId === 'existing') });
  }
  if (init?.method === 'POST') {
    const body = JSON.parse(String(init.body)); submissions.push(body);
    await new Promise<void>(resolve => { releasePost = resolve; });
    if (postStatus !== 200) return Response.json({ message: 'Unable to confirm customer save. Retry.' }, { status: postStatus });
    const { requestId: _requestId, ...fields } = body;
    const saved = { ...fields, documentId: 'saved-customer' } as Customer;
    records.push(saved); return Response.json({ success: true, data: saved });
  }
  assert(init?.cache === 'no-store', 'Customer lists fetch fresh data');
  await new Promise<void>(resolve => { releaseGet = resolve; });
  return Response.json(getStatus === 200 ? { success: true, data: { customers: records } } : { message: 'Unable to load customers' }, { status: getStatus });
};
const root = createRoot(document.getElementById('root')!); root.render(<App />);
const nav = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('.nav-group-items button')].find(button => button.textContent === label)!;
async function navigate(label: string) {
  if (!nav(label)) {
    const group = label === 'Dashboard' ? 'Home' : 'Masters';
    [...document.querySelectorAll<HTMLButtonElement>('.nav-group-title')].find(button => button.textContent?.trim() === group)!.click();
    await until(() => nav(label), `${label} navigation`);
  }
  nav(label).click();
}
const form = () => document.querySelector<HTMLFormElement>('.customer-form-page form');
const field = (id: string) => document.getElementById(`customer-${id}`) as HTMLInputElement;
function edit(id: string, value: string, textarea = false) {
  Object.getOwnPropertyDescriptor(textarea ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value')!.set!.call(field(id), value);
  field(id).dispatchEvent(new Event('input', { bubbles: true }));
}
const add = () => document.querySelector<HTMLButtonElement>('.category-header-row .btn-primary-add')!;
const save = () => document.querySelector<HTMLButtonElement>('.customer-form-page button[type=submit]')!;
function checkFieldError(id: string) {
  const input = field(id);
  const message = document.getElementById(input.getAttribute('aria-describedby') ?? '');
  assert(input.getAttribute('aria-invalid') === 'true' && !!message?.textContent && message.parentElement === input.parentElement, `${id} error is beside its field and accessibly associated`);
}
async function submitConfirmed() { save().click(); await until(() => document.querySelector('.action-confirm-button'), 'save confirmation'); document.querySelector<HTMLButtonElement>('.action-confirm-button')!.click(); await pause(); }
async function openPage() {
  const cached = readMasterSnapshot('/api/outlets/shop/customers', 'mock-token');
  releaseGet = undefined; await navigate('Customer'); await until(() => releaseGet, 'list request');
  if (cached) assert(!document.querySelector('.customers-page [role=status]')?.textContent?.includes('Loading'), 'Recent customers remain visible while the fresh list loads');
  else assert(document.querySelector('.customers-page [role=status]')?.textContent?.includes('Loading'), 'First customer load shows progress');
  releaseGet!(); await pause();
}
function checkLayout() {
  const bounds = document.querySelector('.customer-form-page')!.getBoundingClientRect();
  const workspace = document.querySelector('.dashboard-workspace')!.getBoundingClientRect();
  const style = getComputedStyle(document.querySelector('.dashboard-workspace')!);
  assert(Math.abs(bounds.width - (workspace.width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight))) < 2, 'Customer form fills the main content width');
  assert(bounds.left >= 0 && bounds.right <= innerWidth && !document.querySelector('.modal-scrim'), 'Form stays inside the main area without an overlay');
  if (innerWidth > 820) {
    const sidebar = document.querySelector('.dashboard-sidebar')!.getBoundingClientRect();
    assert(bounds.left >= sidebar.right && document.elementFromPoint(sidebar.left + 20, sidebar.top + 20)?.closest('.dashboard-sidebar'), 'Sidebar remains visible and interactive');
  } else assert(!!document.querySelector('.mobile-menu'), 'Mobile sidebar control remains accessible');
}
function checkFormSections() {
  const cards = [...document.querySelectorAll<HTMLElement>('.customer-form-section')];
  assert(JSON.stringify(cards.map(card => card.querySelector('h4')?.textContent)) === JSON.stringify([
    'Contact information', 'Business details', 'Credit & balance', 'Important dates',
  ]), 'Customer fields remain grouped in the four numbered sections');
  assert(JSON.stringify(cards.map(card => card.querySelector('.master-form-section-heading > span')?.textContent)) === JSON.stringify(['01', '02', '03', '04']),
    'Customer section headings retain their visible numbering');
  const labels = cards.map(card => [...card.querySelectorAll<HTMLElement>('.form-field > label')].map(label => label.textContent));
  assert(JSON.stringify(labels) === JSON.stringify([
    ['Name', 'Mobile Number', 'Alternate Mobile Number', 'Email ID'],
    ['GST Number', 'Address'],
    ['Credit Limit', 'Day Limit', 'Old Balance', 'Credit Only'],
    ['Birth Date', 'Anniversary Date'],
  ]), 'All existing fields remain in their related sections');
  const business = cards[1]!;
  const address = business.querySelector<HTMLElement>('#customer-address')!.parentElement!.getBoundingClientRect();
  const gst = business.querySelector<HTMLElement>('#customer-gst')!.parentElement!.getBoundingClientRect();
  assert(innerWidth > 680 ? address.width > gst.width : Math.abs(address.width - gst.width) < 2,
    'Customer address spans the full available section width');
  assert(cards.every(card => card.scrollWidth <= card.clientWidth + 1), 'Section cards have no horizontal overflow');
  if (innerWidth > 680) {
    assert(Math.abs(cards[0]!.getBoundingClientRect().left - cards[2]!.getBoundingClientRect().left) < 2
      && Math.abs(cards[1]!.getBoundingClientRect().left - cards[3]!.getBoundingClientRect().left) < 2
      && cards[0]!.getBoundingClientRect().right < cards[1]!.getBoundingClientRect().left
      && Math.abs(cards[0]!.getBoundingClientRect().width - cards[1]!.getBoundingClientRect().width) < 2,
    'Customer cards use two equal-width columns on desktop and tablet');
  } else {
    assert(cards.every((card, index) => !index || card.getBoundingClientRect().top >= cards[index - 1]!.getBoundingClientRect().bottom),
      'Customer cards stack in logical order on mobile');
  }
  const page = document.querySelector<HTMLElement>('.customer-form-page')!;
  assert(page.scrollWidth <= page.clientWidth + 1, 'Customer form has no horizontal overflow');
  const undersized = [...page.querySelectorAll<HTMLElement>('.master-form-header-actions > button, .form-field input:not([type=checkbox]), .form-field select, .report-date-trigger')]
    .filter(control => control.getBoundingClientRect().height < 44);
  assert(!undersized.length, `Customer form controls and actions meet the 44px touch target${undersized.length ? `: ${undersized.map(control => `${control.id || control.getAttribute('aria-label') || control.className}=${control.getBoundingClientRect().height}`).join(', ')}` : ''}`);
}
void (async () => {
  await until(() => nav('Customer'), 'navigation');
  await openPage(); await until(() => document.querySelector('.customers-list'), 'existing customers');
  assert(document.querySelector('.customers-list')?.textContent?.includes('Database Customer') && document.querySelector('.customers-list')?.textContent?.includes('9876543210'), 'Customer menu displays database customer names and mobiles');
  add().click(); await until(form, 'customer form'); checkLayout();
  checkFormSections();
  assert(!field('name').value && !field('contact').value && field('name').required && field('contact').required && !field('alt-contact').required, 'Name and primary mobile are required while alternate mobile stays optional');
  for (const [name, contact, first] of [['', '', 'name'], ['   ', '123', 'name'], ['Valid', '', 'contact'], ['Valid', '   ', 'contact'], ['Valid', '+ ()-', 'contact'], ['Valid', 'letters', 'contact']]) {
    edit('name', name); edit('contact', contact); await pause(); save().click(); await pause();
    checkFieldError(first);
    assert(document.activeElement === field(first) && submissions.length === 0 && !document.querySelector('.action-confirm-button'), 'Invalid required fields block confirmation and saving with first-invalid focus');
    const expectedMessage = first === 'name' ? 'Customer name is required' : !contact.trim() ? 'Mobile number is required' : 'Enter a valid mobile number.';
    assert(document.getElementById(`customer-${first}-error`)?.textContent === expectedMessage, 'Required or invalid mobile message is shown exactly beside the field');
    form()!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await pause();
    assert(submissions.length === 0 && !document.querySelector('.action-confirm-button'), 'Submit handler also rejects required fields when native checks are bypassed');
  }
  edit('name', ' Valid '); edit('contact', '+1 (2)-3'); await pause();
  assert(!document.querySelector('.customer-field-error') && field('name').validity.valid && field('contact').validity.valid && field('alt-contact').value === '' && field('email').value === '', 'Corrected trimmed required values clear errors without requiring optional fields or new phone lengths');
  assert(field('credit-limit').value === '0' && field('day-limit').value === '0' && field('balance').value === '0', 'Numeric inputs use zero defaults');
  const light = getComputedStyle(document.querySelector('.customer-form-page')!).backgroundColor;
  const lightCard = getComputedStyle(document.querySelector('.customer-form-section')!).backgroundColor;
  document.querySelector<HTMLButtonElement>('.theme-button')!.click(); await pause();
  assert(getComputedStyle(document.querySelector('.customer-form-page')!).backgroundColor !== light
    && getComputedStyle(document.querySelector('.customer-form-section')!).backgroundColor !== lightCard, 'Customer form cards follow the existing dark theme');
  document.querySelector<HTMLButtonElement>('.theme-button')!.click(); await pause();
  edit('name', 'New Customer'); edit('contact', '9876543211'); edit('alt-contact', '9876543212'); edit('email', 'new@example.com'); edit('gst', '27ABCDE1234F1Z5');
  edit('address', 'Line one\nLine two', true); edit('credit-limit', '1500.50'); edit('day-limit', '15'); edit('balance', '-25.75'); await pause();
  field('birth-date').click(); await until(() => document.querySelector('.report-date-calendar'), 'birth calendar');
  assert(document.querySelector('.report-date-calendar')?.getAttribute('aria-label') === 'Birth Date calendar', 'Birth Date opens its calendar');
  const today = document.querySelector<HTMLButtonElement>('.report-date-days button[aria-current=date]')!;
  const birthDate = today.dataset.date!; today.click(); await pause();
  assert(!document.querySelector('.report-date-calendar') && !field('birth-date').textContent?.includes('Choose date'), 'Birth date selection populates the field');
  field('anniversary-date').click(); await until(() => document.querySelector('.report-date-calendar'), 'anniversary calendar');
  assert(document.querySelector('.report-date-calendar')?.getAttribute('aria-label') === 'Anniversary Date calendar', 'Anniversary Date opens its own calendar');
  const another = [...document.querySelectorAll<HTMLButtonElement>('.report-date-days button[data-date]')].find(button => button.dataset.date !== birthDate && !button.disabled)!;
  const anniversaryDate = another.dataset.date!; another.click(); await pause();
  field('credit-only').click(); await pause(); assert(field('credit-only').checked, 'Credit Only checkbox can be selected');
  field('credit-only').click(); await pause(); assert(!field('credit-only').checked, 'Credit Only checkbox can be cleared');
  field('credit-only').click(); await pause();
  edit('email', 'invalid'); await pause(); save().click(); await pause();
  assert(submissions.length === 0 && !field('email').validity.valid, 'Invalid emails are blocked before submission');
  checkFieldError('email');
  assert(document.activeElement === field('email'), 'Invalid email receives focus');
  edit('contact', 'letters'); edit('alt-contact', 'letters'); await pause(); save().click(); await pause();
  checkFieldError('contact'); checkFieldError('alt-contact'); checkFieldError('email');
  assert(document.activeElement === field('contact'), 'With multiple invalid fields focus goes to the first in form order');
  edit('contact', '9876543211'); await pause();
  assert(!field('contact').hasAttribute('aria-invalid') && !document.getElementById('customer-contact-error') && field('email').getAttribute('aria-invalid') === 'true', 'Editing a field clears only its own inline error');
  edit('alt-contact', '9876543212');
  edit('email', 'new@example.com'); edit('day-limit', '-1'); await pause(); save().click(); await pause();
  assert(submissions.length === 0 && !field('day-limit').validity.valid, 'Negative day limits are rejected');
  checkFieldError('day-limit');
  assert(document.activeElement === field('day-limit'), 'Negative day limit receives focus');
  edit('day-limit', '1.5'); await pause(); save().click(); await pause();
  checkFieldError('day-limit');
  assert(field('day-limit').validity.stepMismatch && submissions.length === 0, 'Native whole-day constraint is preserved');
  // Exercise the existing submit-handler fallback independently of native validation.
  form()!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await pause();
  checkFieldError('day-limit');
  assert(document.activeElement === field('day-limit') && document.getElementById('customer-day-limit-error')?.textContent === 'Enter a non-negative whole day limit.' && submissions.length === 0 && !document.querySelector('.action-confirm-button'), 'Submit-handler validation focuses and describes the day field without confirming or saving');
  edit('day-limit', '15'); edit('credit-limit', '-1.50'); edit('balance', '-25.75'); await pause();
  assert(field('credit-limit').step === '0.01' && field('balance').step === '0.01' && !field('credit-limit').hasAttribute('min') && !field('balance').hasAttribute('min') && field('credit-limit').validity.valid && field('balance').validity.valid, 'Existing amount constraints and allowance for negative amounts remain unchanged');
  edit('credit-limit', '1500.50'); edit('balance', '-25.75'); await pause();
  assert(!document.querySelector('.customer-field-error') && field('balance').validity.valid, 'Corrections clear inline errors and negative balances remain allowed');
  edit('day-limit', '15'); await pause(); postStatus = 503; releasePost = undefined; await submitConfirmed(); await until(() => releasePost, 'save request');
  assert(field('name').matches(':disabled') && save().disabled, 'Form controls are disabled during saving');
  assert(!!form() && !document.querySelector('.customer-notice') && records.length === 1, 'No success or new row is shown before database confirmation');
  const expected = { name: 'New Customer', contact: '9876543211', altContact: '9876543212', email: 'new@example.com', gstNo: '27ABCDE1234F1Z5', address: 'Line one\nLine two', creditLimit: 1500.50, dayLimit: 15, balance: -25.75, birthdayDate: birthDate, anniversaryDate, allowedCredit: true };
  const { requestId: _requestId, ...submitted } = submissions[0];
  assert(JSON.stringify(submitted) === JSON.stringify(expected), 'All twelve input values are submitted using the existing field names and numeric types');
  releasePost!(); await until(() => document.querySelector('.customer-save-error'), 'save error');
  assert(!!form() && field('contact').value === '9876543211', 'Failed saves keep the entered data and show an error');
  assert(!document.querySelector('.customer-field-error') && !document.querySelector('.customer-form-fields [aria-invalid=true]'), 'Unstructured server save failures remain general errors without blaming a field');
  postStatus = 200; releasePost = undefined; await submitConfirmed(); await until(() => releasePost, 'retry');
  assert(submissions[1].requestId === submissions[0].requestId, 'Retry uses the same request ID to prevent duplicate customers');
  releasePost!(); await until(() => document.querySelector('.action-success[open]'), 'success');
  assert(!form() && records.length === 2 && document.querySelector('.customers-list')?.textContent?.includes('New Customer'), 'Confirmed save returns to the list with the new customer immediately visible');
  assert(records[0].balance === 75.25 && records[1].balance === -25.75 && records[1].anniversaryDate === anniversaryDate && records[1].birthdayDate === birthDate, 'Existing balances remain unchanged and both new dates stay distinct');
  document.querySelector<HTMLButtonElement>('.success-done')!.click(); await pause();
  document.querySelector<HTMLButtonElement>('[aria-label="Edit customer Database Customer"]')!.click(); await until(form, 'edit customer');
  checkFormSections();
  edit('name', ' '); await pause(); save().click(); await pause(); checkFieldError('name');
  assert(updates.length === 0, 'Editing cannot save a blank name');
  edit('name', 'Edited Customer'); edit('contact', ' '); await pause(); save().click(); await pause(); checkFieldError('contact');
  assert(updates.length === 0, 'Editing cannot save a blank mobile');
  edit('contact', '9876543210'); await pause(); await submitConfirmed();
  await until(() => document.querySelector('.action-success[open]'), 'updated customer');
  assert(updates.length === 1 && JSON.stringify(updates[0]) === JSON.stringify({ name: 'Edited Customer' }), 'Valid editing retains partial PATCH payload format and unchanged fields');
  document.querySelector<HTMLButtonElement>('.success-done')!.click(); await pause();
  await navigate('Dashboard'); await pause(); records = []; await openPage(); await until(() => document.querySelector('.customer-state h2'), 'empty state');
  assert(add().textContent?.includes('Add Customer') && document.querySelector('.customer-state')?.textContent?.includes('No customers found'), 'Empty lists clearly offer Add Customer');
  add().click(); await until(form, 'empty add');
  edit('name', 'Optional Fields Customer'); edit('contact', '123'); await pause(); releasePost = undefined; await submitConfirmed(); await until(() => releasePost, 'save with empty optional fields');
  assert(['altContact', 'email', 'gstNo', 'address', 'birthdayDate', 'anniversaryDate'].every(key => submissions[2][key] === ''), 'Valid required fields can be saved with every optional text field empty');
  releasePost!(); await until(() => document.querySelector('.action-success[open]'), 'optional fields saved'); document.querySelector<HTMLButtonElement>('.success-done')!.click(); await pause();
  add().click(); await until(form, 'fresh add'); document.querySelector<HTMLButtonElement>('[aria-label="Close customer form"]')!.click(); await pause();
  assert(!form(), 'Cancel returns to the customer list');
  await navigate('Dashboard'); await pause(); getStatus = 503; await openPage();
  // A temporary server error is retried once automatically before it is reported.
  releaseGet = undefined; await until(() => releaseGet, 'automatic retry'); releaseGet!();
  await until(() => document.querySelector('.customer-state [role=alert]'), 'load failure');
  assert(!document.querySelector('.customers-list') && add().disabled, 'Fetch failure shows an error without stale results');
  getStatus = 200; releaseGet = undefined; document.querySelector<HTMLButtonElement>('.customer-state button')!.click();
  await until(() => releaseGet, 'retry list'); releaseGet!(); await until(() => document.querySelector('.customer-state h2'), 'retry completed');
  assert(submissions.length === 3, 'Fetching and retrying lists never submit customer creates');
  if (location.hash.includes('preview')) { add().click(); await until(form, 'preview form'); } else root.unmount();
  document.getElementById('test-results')!.textContent = JSON.stringify({ passed: checks.length, failed: 0, checks });
})().catch(error => { document.getElementById('test-results')!.textContent = JSON.stringify({ failed: 1, error: String(error), checks }); });
