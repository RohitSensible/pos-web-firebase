// Outlet Access page (UI redesign): runs the real page in headless Chrome with every API request mocked.
// Verifies lookups, selection, collapsible users, client-side filters, Remove/Take/Give requests and layout overflow.
// Usage: BROWSER_TEST_REALTIME=1 node tests/runProductFormBrowser.mjs outletAccess.browser.tsx 390,844 shot.png <mobile|dark|device|device-dark|popup>
import { createRoot } from 'react-dom/client';
import { OutletAccessAdminDialog } from '../src/pages/OutletAccessAdminDialog.tsx';
import '../src/index.css';
import '../src/App.css';
import '../src/Theme.css';
import '../src/pages/CategoryPage.css';
import '../src/pages/OutletSelectionPage.css';

const scenario = decodeURIComponent(location.hash.slice(1)) || 'mobile';
// The app always sets data-theme (App.tsx); light keeps native controls in the light color scheme.
document.documentElement.dataset.theme = scenario.includes('dark') ? 'dark' : 'light';
const checks: string[] = [];
function assert(ok: unknown, message: string) { if (!ok) throw new Error(message); checks.push(message); }
const pause = () => new Promise(resolve => setTimeout(resolve, 15));
async function until(check: () => unknown, message: string) {
  for (let i = 0; i < 300; i++) { if (check()) return; await pause(); }
  throw new Error('Timeout: ' + message);
}
const user = (id: string, name: string, extra: Partial<{ mobile: string; email: string; role: string; active: boolean }> = {}) =>
  ({ profileDocId: id, name, mobile: '98200' + id.padStart(5, '0'), email: `${name.split(' ')[0]!.toLowerCase()}@example.com`, role: 'Cashier', active: true, ...extra });
const outlets = () => [
  { id: 'OUT-1001', name: 'Sensible Cafe MG Road', branch: 'MG Road', country: 'India', address: '', phone: '', gstNo: '27AAACS1234F1Z5', fssaiNo: '11521999000123',
    businessId: 'BIZ-77821', dealerCode: 'DL-204', active: true, renewalDate: Date.UTC(2027, 2, 31), selfHasAccess: true,
    users: [user('1', 'Asha Patil', { role: 'Owner' }), user('2', 'Rohan Mehta', { role: 'Manager' }), user('3', 'Priya Nair'),
      user('4', 'Imran Shaikh', { active: false }), user('5', 'Kavya Iyer', { email: '' }), user('6', 'Daniel Fernandes-Rodrigues', { email: 'daniel.fernandes.rodrigues@longdomain-example.com' })] },
  { id: 'OUT-1002', name: 'Bistro Hub Andheri', branch: '', country: 'India', address: '', phone: '', gstNo: '', fssaiNo: '', businessId: '', dealerCode: '',
    active: false, renewalDate: null, selfHasAccess: false, users: [] },
  { id: 'OUT-0999', name: 'Aroma Bakery', branch: 'Baner', country: 'India', address: 'Shop 4, Lane 7, Baner Road, Pune 411045', phone: '020 2729 1100',
    gstNo: '27AAFCA9876K1Z2', fssaiNo: '11519000000456', businessId: 'BIZ-11002', dealerCode: 'DL-118', active: true, renewalDate: Date.UTC(2026, 11, 20), selfHasAccess: false,
    users: [user('1', 'Asha Patil', { role: 'Owner' }), user('7', 'Neha Joshi')] },
];
const account = { profileDocId: '1', name: 'Asha Patil', mobile: '9820000001', email: 'asha@example.com', role: 'Owner', active: true, outletIds: ['OUT-1001', 'OUT-1002', 'OUT-0999'] };
type Call = { path: string; method: string; body: Record<string, unknown>; auth: string | null };
const calls: Call[] = [];
let failNext: { status: number; message: string } | null = null;
window.fetch = async (input, init) => {
  const path = String(input);
  const body = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
  calls.push({ path, method: init?.method || 'GET', body, auth: new Headers(init?.headers).get('Authorization') });
  await new Promise(resolve => setTimeout(resolve, 20));
  const respond = (status: number, payload: unknown) => new Response(JSON.stringify(payload), { status, headers: { 'Content-Type': 'application/json' } });
  if (failNext) { const fail = failNext; failNext = null; return respond(fail.status, { success: false, message: fail.message }); }
  if (path === '/api/auth/outlet-access/lookup-mobile') {
    if (body.accountsOnly) return respond(200, { success: true, data: { accounts: [{ ...user('8', 'Vikram Rao', { role: 'Manager' }), outletIds: ['OUT-5'], outlets: [{ id: 'OUT-5', name: 'Rao Foods', branch: 'Kothrud', active: true }] }], outlets: [], truncated: false } });
    return respond(200, { success: true, data: { accounts: [account], outlets: outlets(), truncated: false } });
  }
  if (path === '/api/auth/outlet-access/lookup') return respond(200, { success: true, data: { outlets: [
    { id: 'OUT-1001', name: 'Sensible Cafe MG Road', branch: 'MG Road', active: true, selfHasAccess: true },
    { id: 'OUT-1002', name: 'Bistro Hub Andheri', branch: '', active: false, selfHasAccess: false }] } });
  if (path === '/api/auth/outlet-access/grant') return respond(200, { success: true, data: { alreadyHadAccess: false } });
  if (path === '/api/auth/outlet-access/remove') return respond(200, { success: true, data: { alreadyRemoved: false, profileDocId: body.target } });
  return respond(404, { success: false, message: 'unexpected' });
};

const $ = <T extends Element = HTMLElement>(selector: string, scope: ParentNode = document) => scope.querySelector<T>(selector);
const $$ = <T extends Element = HTMLElement>(selector: string, scope: ParentNode = document) => [...scope.querySelectorAll<T>(selector)];
const buttonByText = (text: string, scope: ParentNode = document) => $$<HTMLButtonElement>('button', scope).find(item => item.textContent?.trim() === text);
function type(input: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}
function choose(select: HTMLSelectElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, value);
  select.dispatchEvent(new Event('change', { bubbles: true }));
}
const cards = () => $$('.outlet-access-mobile-outlets > .outlet-access-outlet-card');
const cardNames = () => cards().map(card => $('.outlet-access-outlet-name', card)!.textContent);
const noOverflow = (label: string) => {
  const root = document.documentElement;
  assert(root.scrollWidth <= root.clientWidth + 1, `${label}: no horizontal page overflow at ${innerWidth}px (scrollWidth ${root.scrollWidth}, clientWidth ${root.clientWidth})`);
  const overflowing = $$('.outlet-access-admin *').filter(element => {
    const rect = element.getBoundingClientRect();
    return rect.width > 0 && !element.closest('.outlet-access-sr') && rect.right > root.clientWidth + 1;
  });
  assert(overflowing.length === 0, `${label}: no element extends past the viewport (${overflowing.slice(0, 3).map(element => element.className || element.tagName).join(', ')})`);
};

document.getElementById('test-results')!.style.display = 'none';
const host = document.getElementById('root')!;
const popup = scenario === 'popup';
host.innerHTML = popup ? '<div id="mount"></div>'
  : '<div class="retail-dashboard-shell"><aside class="dashboard-sidebar" style="flex:0 0 var(--sidebar-width);width:var(--sidebar-width);background:var(--card);border-right:1px solid var(--line)"></aside><div style="flex:1;min-width:0"><main class="dashboard-workspace" id="mount"></main></div></div>';
const root = createRoot(document.getElementById('mount')!);
let changed = 0;
let expired = 0;

(async () => {
  const mode = scenario.startsWith('device') ? 'device' : 'mobile';
  root.render(popup
    ? <OutletAccessAdminDialog token="test-token" initialMode="mobile" onClose={() => undefined} onChanged={() => { changed++; }} onSessionExpired={() => { expired++; }} />
    : <OutletAccessAdminDialog asPage token="test-token" initialMode={mode} onChanged={() => { changed++; }} onSessionExpired={() => { expired++; }} />);
  await until(() => $('.outlet-access-admin'), 'page renders');

  if (!popup) {
    assert($('.outlet-access-page-heading h1')?.textContent?.includes('Outlet Access'), 'Header title is Outlet Access');
    assert($('.outlet-access-page-heading p')?.textContent === 'Manage outlet access and account permissions.', 'Header subtitle is shown');
  }
  const modeButtons = $$<HTMLButtonElement>('.outlet-access-mode button');
  assert(modeButtons.length === 2 && modeButtons[0]!.textContent === 'By Device' && modeButtons[1]!.textContent === 'By Mobile Number', 'Both lookup modes are present');
  assert(modeButtons[mode === 'device' ? 0 : 1]!.getAttribute('aria-pressed') === 'true', 'Initial mode is selected in the segmented control');

  if (mode === 'device') {
    // ---- By Device ----
    const input = $<HTMLInputElement>('#outlet-access-manual-device-id')!;
    const lookupButton = buttonByText('Look up')!;
    assert(lookupButton.disabled && !$('.outlet-access-clear'), 'Look up is disabled and no clear control is shown while the device ID is empty');
    assert(!$('.outlet-access-qr-panel.has-file') && getComputedStyle($('.outlet-access-qr-panel')!).display === 'none', 'QR preview stays hidden until an image is chosen');
    let fileClicks = 0;
    const fileInput = $<HTMLInputElement>('#outlet-access-device-qr')!;
    fileInput.click = () => { fileClicks++; };
    buttonByText('Device QR')!.click();
    assert(fileClicks === 1 && calls.length === 0, 'Device QR opens the same hidden file picker and makes no request');
    type(input, 'DEV-123');
    await until(() => $('.outlet-access-clear'), 'clear control');
    $<HTMLButtonElement>('.outlet-access-clear')!.click();
    await until(() => input.value === '' && document.activeElement === input, 'cleared');
    assert(calls.length === 0, 'Clearing the device ID makes no request');
    type(input, '  DEV-123 ');
    await until(() => !buttonByText('Look up')!.disabled, 'enabled');
    buttonByText('Look up')!.click();
    await until(() => $$('.outlet-access-accounts > label').length === 2, 'device lookup results');
    assert(calls.length === 1 && calls[0]!.path === '/api/auth/outlet-access/lookup' && calls[0]!.method === 'POST'
      && JSON.stringify(calls[0]!.body) === '{"deviceId":"DEV-123"}' && calls[0]!.auth === 'Bearer test-token', 'By Device lookup sends the unchanged request');
    assert($('.outlet-access-device-id output')?.textContent === 'DEV-123', 'Looked-up device ID is shown');
    const options = $$('.outlet-access-accounts > label');
    assert($('.outlet-access-badge.active', options[0]) && $('.outlet-access-badge.inactive', options[1]), 'Active and Inactive outlets show status badges');
    assert(options[0]!.textContent!.includes('Already in your outlets') && !options[1]!.textContent!.includes('Already in your outlets'), 'Already-in-your-outlets indicator is preserved');
    assert(options[1]!.textContent!.includes('Branch—'), 'Empty branch keeps the dash placeholder');
    $<HTMLInputElement>('input[type=radio]', options[0])!.click();
    await until(() => options[0]!.classList.contains('selected'), 'select own outlet');
    assert($('.outlet-access-accounts p[role=status]')?.textContent === 'Your account already has access to this outlet.' && !buttonByText('Take Access'), 'Outlet already in your account shows the existing notice and no Take Access');
    $<HTMLInputElement>('input[type=radio]', options[1])!.click();
    await until(() => buttonByText('Take Access'), 'take access button');
    assert($('.outlet-access-give'), 'Give access form is shown for the selected device outlet');
    buttonByText('Take Access')!.click();
    await until(() => $('.outlet-access-done'), 'grant done');
    const grant = calls.at(-1)!;
    assert(grant.path === '/api/auth/outlet-access/grant' && JSON.stringify(grant.body) === '{"outletId":"OUT-1002","target":"self"}', 'Take Access sends the unchanged grant request');
    assert($('.outlet-access-done')!.textContent === 'Bistro Hub Andheri was added to your outlets.' && changed === 1, 'Take Access success message and onChanged are preserved');
    // Lookup error
    type(input, 'BAD');
    failNext = { status: 404, message: 'No outlet is registered for this device.' };
    await until(() => !buttonByText('Look up')!.disabled, 'enabled again');
    buttonByText('Look up')!.click();
    await until(() => $('.category-form-error'), 'lookup error');
    assert($('.category-form-error')!.textContent === 'No outlet is registered for this device.' && !$('.outlet-access-accounts'), 'Device lookup errors are shown and no stale outlets remain');
    // Leave a populated state for the screenshot.
    type(input, 'DEV-123');
    await until(() => !buttonByText('Look up')!.disabled, 'enabled for final');
    buttonByText('Look up')!.click();
    await until(() => $$('.outlet-access-accounts > label').length === 2, 'final device results');
    $<HTMLInputElement>('input[type=radio]', $$('.outlet-access-accounts > label')[1])!.click();
    await until(() => buttonByText('Take Access'), 'final selection');
    noOverflow('By Device results');
  } else {
    // ---- By Mobile Number ----
    const input = $<HTMLInputElement>('#outlet-access-mobile-number')!;
    assert(buttonByText('Look up')!.disabled, 'Look up is disabled while the mobile number is empty');
    let fileClicks = 0;
    const fileInput = $<HTMLInputElement>('input[type=file][aria-label="Device QR image"]')!;
    fileInput.click = () => { fileClicks++; };
    buttonByText('Device QR')!.click();
    assert(fileClicks === 1 && calls.length === 0, 'Device QR opens the same hidden file picker and makes no request');
    // Lookup failure first
    type(input, '000');
    await until(() => !buttonByText('Look up')!.disabled, 'enabled');
    failNext = { status: 404, message: 'No account uses this mobile number.' };
    buttonByText('Look up')!.click();
    await until(() => $('.category-form-error'), 'not found');
    assert($('.category-form-error')!.textContent === 'No account uses this mobile number.' && !$('.outlet-access-account-card'), 'Account not found shows the server message without results');
    // Clear control
    $<HTMLButtonElement>('.outlet-access-clear')!.click();
    await until(() => input.value === '' && !$('.category-form-error'), 'cleared mobile');
    assert(document.activeElement === input, 'Clearing returns focus to the mobile input and clears the previous error');
    type(input, ' 9820000001 ');
    await until(() => !buttonByText('Look up')!.disabled, 'enabled');
    buttonByText('Look up')!.click();
    await until(() => cards().length === 3, 'mobile lookup results');
    const lookupCall = calls.at(-1)!;
    assert(lookupCall.path === '/api/auth/outlet-access/lookup-mobile' && lookupCall.method === 'POST' && JSON.stringify(lookupCall.body) === '{"mobile":"9820000001"}'
      && lookupCall.auth === 'Bearer test-token', 'By Mobile lookup sends the unchanged request');
    // Account summary
    const accountCard = $('.outlet-access-account-card')!;
    assert($('.outlet-access-account-name', accountCard)!.textContent === 'Asha Patil' && accountCard.textContent!.includes('9820000001') && accountCard.textContent!.includes('asha@example.com')
      && $('.outlet-access-badge.role', accountCard)!.textContent === 'Role Owner' && $('.outlet-access-badge.active', accountCard)
      && $('.outlet-access-stat strong', accountCard)!.textContent === '3' && $('.outlet-access-avatar', accountCard)!.textContent === 'AP', 'Account summary shows name, mobile, email, role, status and outlet count');
    assert($$('.outlet-access-section-head h4')[1]!.textContent === 'Outlets 3', 'Outlets heading shows the total count');
    // Outlet cards
    const [first, second, third] = cards();
    assert(cardNames().join('|') === 'Sensible Cafe MG Road|Bistro Hub Andheri|Aroma Bakery', 'Outlets keep the server order by default');
    const meta = (card: HTMLElement) => Object.fromEntries($$('.outlet-access-detail', card).map(detail => [$('small', detail)!.textContent, $('strong', detail)!.textContent]));
    const m1 = meta(first!);
    assert(m1['Outlet ID'] === 'OUT-1001' && m1.Branch === 'MG Road' && m1.Country === 'India' && m1.Renewal === '31 Mar 2027' && m1['GST No'] === '27AAACS1234F1Z5'
      && m1['FSSAI No'] === '11521999000123' && m1['Business ID'] === 'BIZ-77821' && m1['Dealer code'] === 'DL-204' && !('Phone' in m1), 'All outlet metadata is shown from the lookup data');
    const m2 = meta(second!);
    assert(m2.Branch === '—' && m2.Renewal === '—' && m2['GST No'] === '—' && m2['Dealer code'] === '—', 'Empty outlet fields show the existing dash');
    const m3 = meta(third!);
    assert(m3.Phone === '020 2729 1100' && m3.Address === 'Shop 4, Lane 7, Baner Road, Pune 411045', 'Optional phone and address appear only when present');
    assert($('.outlet-access-badge.active', first) && $('.outlet-access-badge.inactive', second), 'Active and Inactive outlet badges are shown');
    assert(first!.textContent!.includes('Already in your outlets') && !third!.textContent!.includes('Already in your outlets'), 'Already-in-your-outlets indicator is preserved');
    assert($('.outlet-access-user-count', first)!.textContent === '6 users' && $('.outlet-access-user-count', second)!.textContent === '0 users', 'Card header shows the number of users');
    // Collapsed by default, expand/collapse per outlet
    assert(cards().every(card => $('.outlet-access-users-toggle', card)!.getAttribute('aria-expanded') === 'false' && $<HTMLElement>('.outlet-access-users-list', card)!.hidden), 'User lists are collapsed by default');
    const toggle = (card: HTMLElement) => $<HTMLButtonElement>('.outlet-access-users-toggle', card)!;
    toggle(first!).click();
    await until(() => toggle(first!).getAttribute('aria-expanded') === 'true', 'expand first');
    assert(!$<HTMLElement>('.outlet-access-users-list', first)!.hidden && $<HTMLElement>('.outlet-access-users-list', third)!.hidden, 'Expanding one outlet leaves the others collapsed');
    assert($('#' + CSS.escape(toggle(first!).getAttribute('aria-controls')!)) === $('.outlet-access-users-list', first), 'Toggle is linked to its list with aria-controls');
    const rows = $$('.outlet-access-user-row', first);
    assert(rows.length === 6 && rows[0]!.textContent!.includes('Asha Patil') && rows[0]!.textContent!.includes('Owner') && $('.outlet-access-badge.inactive', rows[3]) && rows[4]!.textContent!.includes('—'), 'Users show name, mobile, email, role and status');
    assert(calls.filter(call => call.path.endsWith('/remove')).length === 0, 'Expanding makes no request');
    toggle(second!).click();
    await until(() => !$<HTMLElement>('.outlet-access-users-list', second)!.hidden, 'expand second');
    assert($('.outlet-access-users-list', second)!.textContent === 'None found.', 'Outlet without users keeps the None found message');
    toggle(second!).click();
    await until(() => $<HTMLElement>('.outlet-access-users-list', second)!.hidden, 'collapse second');
    // Selection
    const before = calls.length;
    $<HTMLInputElement>('input[type=radio]', third)!.click();
    await until(() => third!.classList.contains('selected') && $('.outlet-access-mobile-actions'), 'select outlet');
    assert($('.outlet-access-mobile-actions h4')!.textContent === 'Access to Aroma Bakery' && buttonByText('Take Outlet Access') && calls.length === before, 'Selecting an outlet shows its access actions without a request');
    toggle(third!).click();
    await until(() => !$<HTMLElement>('.outlet-access-users-list', third)!.hidden, 'expand third');
    assert(third!.classList.contains('selected'), 'Expanding the user list does not change the selected outlet');
    // Toolbar: filter/search/sort over loaded data only
    const callsBeforeFilters = calls.length;
    const [statusSelect, sortSelect] = $$<HTMLSelectElement>('.outlet-access-toolbar select');
    choose(statusSelect!, 'inactive');
    await until(() => cards().length === 1, 'filter inactive');
    assert(cardNames()[0] === 'Bistro Hub Andheri', 'Inactive filter shows only inactive outlets');
    choose(statusSelect!, 'active');
    await until(() => cards().length === 2, 'filter active');
    const search = $<HTMLInputElement>('.outlet-access-toolbar input')!;
    type(search, 'aroma');
    await until(() => cards().length === 1, 'search');
    assert(cardNames()[0] === 'Aroma Bakery', 'Outlet search filters by name');
    type(search, 'zzz');
    await until(() => $('.outlet-access-empty[role=status]'), 'empty filter');
    assert(buttonByText('Clear filters') && $('.outlet-access-mobile-actions'), 'No-match state offers Clear filters and keeps the selected outlet actions');
    buttonByText('Clear filters')!.click();
    await until(() => cards().length === 3, 'cleared filters');
    assert(statusSelect!.value === 'all' && search.value === '', 'Clear filters resets search and status');
    choose(sortSelect!, 'name');
    await until(() => cardNames()[0] === 'Aroma Bakery', 'sort name');
    assert(cardNames().join('|') === 'Aroma Bakery|Bistro Hub Andheri|Sensible Cafe MG Road', 'Sort by name orders outlets alphabetically');
    choose(sortSelect!, 'renewal');
    await until(() => cardNames()[0] === 'Aroma Bakery' && cardNames()[1] === 'Sensible Cafe MG Road', 'sort renewal');
    assert(cardNames()[2] === 'Bistro Hub Andheri', 'Sort by renewal puts the earliest first and missing dates last');
    choose(sortSelect!, 'default');
    await until(() => cardNames()[0] === 'Sensible Cafe MG Road', 'default order');
    assert(calls.length === callsBeforeFilters, 'Search, filter and sort make no API requests');
    // Remove: failure then success
    const firstCard = () => cards()[0]!;
    const removeButton = (name: string) => $$<HTMLButtonElement>('.outlet-access-user-row', firstCard()).find(row => row.textContent!.includes(name))!.querySelector('button')!;
    removeButton('Priya Nair').click();
    await until(() => $('.outlet-access-confirm.danger', firstCard()), 'confirm in card');
    assert($('.outlet-access-confirm.danger', firstCard())!.textContent!.startsWith('Remove Sensible Cafe MG Road from Priya Nair (9820000003)?')
      && calls.length === callsBeforeFilters && third!.classList.contains('selected'), 'Remove asks for the same confirmation inside its outlet card, without a request or selection change');
    buttonByText('Cancel', firstCard())!.click();
    await until(() => !$('.outlet-access-confirm.danger'), 'cancel');
    assert(calls.length === callsBeforeFilters, 'Cancelling Remove makes no request');
    removeButton('Priya Nair').click();
    await until(() => $('.outlet-access-confirm.danger'), 'confirm again');
    failNext = { status: 400, message: 'An account must keep at least one outlet. Nothing was changed.' };
    buttonByText('OK, Remove')!.click();
    await until(() => $('.outlet-access-mobile > .category-form-error'), 'remove failure');
    const failedRemove = calls.at(-1)!;
    assert(failedRemove.path === '/api/auth/outlet-access/remove' && JSON.stringify(failedRemove.body) === '{"outletId":"OUT-1001","target":"3"}', 'Remove sends the unchanged request');
    assert($('.outlet-access-mobile > .category-form-error')!.textContent === 'An account must keep at least one outlet. Nothing was changed.' && $$('.outlet-access-user-row', firstCard()).length === 6, 'Remove failure shows the error and keeps the user');
    removeButton('Priya Nair').click();
    await until(() => $('.outlet-access-confirm.danger'), 'confirm third');
    buttonByText('OK, Remove')!.click();
    await until(() => $('.outlet-access-mobile > .outlet-access-done'), 'remove success');
    assert($('.outlet-access-mobile > .outlet-access-done')!.textContent === 'Sensible Cafe MG Road was removed from Priya Nair.' && $$('.outlet-access-user-row', firstCard()).length === 5
      && $('.outlet-access-users-toggle .outlet-access-count', firstCard())!.textContent === '5' && changed === 1, 'Remove success message, list update and onChanged are preserved');
    // Take access + give access (selected: Aroma Bakery)
    buttonByText('Take Outlet Access')!.click();
    await until(() => buttonByText('Already in your outlets'), 'take done');
    assert(JSON.stringify(calls.at(-1)!.body) === '{"outletId":"OUT-0999","target":"self"}' && cards()[2]!.textContent!.includes('Already in your outlets'), 'Take Outlet Access sends the unchanged grant and updates the indicator');
    const target = $<HTMLInputElement>('.outlet-access-give input[type=tel]')!;
    type(target, '9820000008');
    await until(() => !buttonByText('Find')!.disabled, 'find enabled');
    buttonByText('Find')!.click();
    await until(() => $('.outlet-access-give .outlet-access-account-card'), 'target profiles');
    assert(JSON.stringify(calls.at(-1)!.body) === '{"mobile":"9820000008","accountsOnly":true}' && $('.outlet-access-give .outlet-access-account-card')!.textContent!.includes('Rao Foods'), 'Give access lookup is unchanged and shows the target profile');
    buttonByText('Give Access')!.click();
    await until(() => buttonByText('OK'), 'give confirm');
    buttonByText('OK')!.click();
    await until(() => $('.outlet-access-give .outlet-access-done'), 'given');
    assert(JSON.stringify(calls.at(-1)!.body) === '{"outletId":"OUT-0999","target":"8"}' && $('.outlet-access-give .outlet-access-done')!.textContent === 'Aroma Bakery was given to Vikram Rao.', 'Give Access sends the unchanged grant request');
    // Mode switch keeps working
    assert(calls.every(call => call.method === 'POST' && call.path.startsWith('/api/auth/outlet-access/')), 'Only the existing outlet-access endpoints are called');
    assert(expired === 0, 'Session stays valid');
    // Screenshot state: first outlet selected with users open.
    $<HTMLInputElement>('input[type=radio]', firstCard())!.click();
    toggle(cards()[2]!).click();
    await until(() => $<HTMLElement>('.outlet-access-users-list', cards()[2]!)!.hidden && firstCard().classList.contains('selected'), 'final state');
    noOverflow('By Mobile results');
  }
  document.getElementById('test-results')!.textContent = JSON.stringify({ passed: checks.length, checks });
})().catch(error => { document.getElementById('test-results')!.textContent = JSON.stringify({ failed: String(error), checks }); });
