import { createRoot } from 'react-dom/client';
import { OutletSelectionPage } from '../src/pages/OutletSelectionPage.tsx';
import type { OutletSummary } from '../src/pages/OutletSelectionPage.tsx';
import { getDataLoadingSnapshot } from '../src/utils/dataLoading.ts';
import '../src/index.css';

const checks: string[] = [];
const assert = (ok: unknown, message: string) => { if (!ok) throw new Error(message); checks.push(message); };
const pause = () => new Promise(resolve => setTimeout(resolve, 25));
async function until(check: () => unknown, label: string) {
  for (let i = 0; i < 200; i++) { if (check()) return; await pause(); }
  throw new Error(label);
}
const session = { token: 'mock-token', id: 'user', name: 'Test User', email: 'user@example.com', role: 'Admin', terminal: 'POS' };
const outlets: OutletSummary[] = [true, false].map((active, index) => ({
  id: `outlet-${index}`, name: 'A long outlet name for checking narrow screen readability',
  branch: 'Market Road', country: 'India', dealerCode: 'DEALER123456789012345678901234567890',
  fssaiNo: '12345678901234', businessId: 'business', restaurantId: 'restaurant', active,
  renewalDate: null, isPrimary: active,
}));
let respond: ((response: Response) => void) | undefined;
let selected: OutletSummary | undefined;
let logoutCount = 0;
let requestCount = 0;
window.fetch = async (input, init) => {
  assert(String(input) === '/api/auth/outlets' && (!init?.method || init.method === 'GET'), 'Only the existing outlets read endpoint is used');
  assert(new Headers(init?.headers).get('Authorization') === 'Bearer mock-token' && !!init?.signal, 'Reads preserve authorization and cancellation');
  requestCount++;
  return new Promise<Response>(resolve => { respond = resolve; });
};
const root = createRoot(document.getElementById('root')!);
const onLogout = () => { logoutCount++; };
const render = (key: string) => root.render(<OutletSelectionPage key={key} session={session} onSelect={outlet => { selected = outlet; }} onLogout={onLogout} />);
const search = () => document.querySelector<HTMLInputElement>('input[type="search"]')!;
const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>('button')].find(node => node.textContent?.trim() === text)!;
function searchFor(value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search(), value);
  search().dispatchEvent(new Event('input', { bubbles: true }));
}
void (async () => {
  render('initial');
  await until(() => respond && getDataLoadingSnapshot().tasks.length, 'Initial read did not start');
  assert(document.querySelector('[data-inline-loading]')?.getAttribute('role') === 'status' && document.querySelector('section')?.getAttribute('aria-busy') === 'true', 'Pending reads expose a loading status and busy region');
  respond!(Response.json({ message: 'Service temporarily unavailable. Please retry.' }, { status: 503 }));
  await until(() => document.querySelector('[role="alert"]'), 'Read failure did not display');
  assert(document.querySelector('[role="alert"]')?.textContent?.includes('Service temporarily unavailable'), 'Read errors retain the useful server message');
  assert(getDataLoadingSnapshot().tasks.length === 0, 'Failed reads release the existing loading service');
  button('Retry').focus();
  assert(document.activeElement === button('Retry'), 'Retry is a focusable native button');
  respond = undefined;
  button('Retry').click();
  await until(() => respond && requestCount === 2, 'Retry did not issue another read');
  assert(!document.querySelector('[role="alert"]') && !!document.querySelector('[data-inline-loading]'), 'Retry replaces the error with loading feedback');
  respond!(Response.json({ success: true, data: { outlets } }));
  await until(() => search() && document.querySelectorAll('.outlet-card').length === 2, 'Retry did not restore outlets');
  assert(search().getAttribute('aria-describedby') === 'outlet-search-count', 'Search describes its result count');
  searchFor('no-such-outlet');
  await until(() => button('Clear search'), 'No-results recovery action missing');
  assert(document.getElementById('outlet-search-count')?.textContent === '0 of 2 outlets' && document.getElementById('outlet-search-count')?.getAttribute('role') === 'status', 'Filtering updates the announced result count');
  button('Clear search').click();
  await until(() => document.querySelectorAll('.outlet-card').length === 2, 'Clear search did not restore outlets');
  assert(document.activeElement === search() && search().value === '', 'Clearing no-results returns focus to the empty search input');
  searchFor('DEALER123');
  await until(() => document.querySelector('[aria-label="Clear outlet search"]'), 'Search clear button missing');
  document.querySelector<HTMLButtonElement>('[aria-label="Clear outlet search"]')!.click();
  await pause();
  assert(document.activeElement === search() && search().value === '', 'Inline clear also preserves search focus');
  assert(getComputedStyle(document.getElementById('outlet-search-count')!).display !== 'none', 'Result count remains visible at this viewport width');
  assert(document.querySelector('.outlet-selection-page')!.scrollWidth <= window.innerWidth, 'Outlet picker fits the viewport without horizontal overflow');
  const openButtons = [...document.querySelectorAll<HTMLButtonElement>('.outlet-card-footer button')];
  assert(openButtons.every(node => node.tagName === 'BUTTON' && node.type === 'button' && node.getAttribute('aria-label')?.includes('outlet-')), 'Outlet actions retain native keyboard behavior and distinct accessible names');
  openButtons[1].click();
  assert(openButtons[1].disabled && !selected, 'Inactive outlets cannot be selected');
  openButtons[0].focus();
  assert(document.activeElement === openButtons[0], 'Active outlet action accepts keyboard focus');
  openButtons[0].click();
  assert(selected === outlets[0] || JSON.stringify(selected) === JSON.stringify(outlets[0]), 'Opening an outlet passes its exact existing data to the callback');
  button('Sign out').click();
  assert(logoutCount === 1, 'Sign out preserves its callback');
  respond = undefined;
  render('empty');
  await until(() => respond, 'Empty-account read missing');
  respond!(Response.json({ success: true, data: { outlets: [] } }));
  await until(() => document.querySelector('.outlet-state-card')?.textContent?.includes('No outlets are assigned'), 'Empty account feedback missing');
  assert(!search() && !button('Clear search'), 'Unassigned accounts do not show search recovery actions');
  respond = undefined;
  render('unauthorized');
  await until(() => respond, 'Unauthorized read missing');
  respond!(Response.json({ message: 'Session expired' }, { status: 401 }));
  await until(() => logoutCount === 2, 'Unauthorized read did not sign out');
  assert(logoutCount === 2, 'Unauthorized reads preserve session expiry handling');

  // Dealer information (display only, mocked data).
  const base = { branch: 'Pune', country: 'India', businessId: '', restaurantId: '', active: true, renewalDate: null, isPrimary: false };
  const dealerOutlets: OutletSummary[] = [
    { ...base, id: 'with-dealer', name: 'Dealer outlet', dealerCode: ' senbiz ', fssaiNo: '11223344556677', dealer: { name: 'Test Dealer', mobile: '+91 90000 00000', code: 'SENBIZ' } },
    { ...base, id: 'code-only', name: 'Code only outlet', dealerCode: 'UNKNOWN1', fssaiNo: '', dealer: null },
    { ...base, id: 'no-dealer', name: 'Direct outlet', dealerCode: '', fssaiNo: '', dealer: null },
  ];
  respond = undefined; selected = undefined;
  render('dealers');
  await until(() => respond, 'Dealer read missing');
  respond!(Response.json({ success: true, data: { outlets: dealerOutlets } }));
  await until(() => document.querySelectorAll('.outlet-card').length === 3, 'Dealer outlets did not render');
  const card = (id: string) => document.querySelector<HTMLButtonElement>(`button[aria-label*="(${id})"]`)!.closest('.outlet-card')!;
  const withDealer = card('with-dealer'), codeOnly = card('code-only'), noDealer = card('no-dealer');
  const info = withDealer.querySelector<HTMLElement>('.outlet-dealer-info')!;
  assert(info && getComputedStyle(info).display !== 'none' && info.textContent!.includes('Dealer Information'), 'Matched dealer shows a visible Dealer Information panel');
  assert(info.textContent!.includes('Dealer Name') && info.textContent!.includes('Test Dealer') && info.textContent!.includes('Dealer Code') && info.textContent!.includes('SENBIZ'), 'Dealer name and code are displayed');
  const phone = info.querySelector<HTMLAnchorElement>('a[href^="tel:"]')!;
  assert(phone && phone.getAttribute('href') === 'tel:+919000000000' && phone.textContent === '+91 90000 00000' && info.textContent!.includes('Dealer No.'), 'Dealer number is a readable tel: link');
  assert((withDealer.textContent!.match(/SENBIZ/g) ?? []).length === 1 && !withDealer.textContent!.includes('senbiz'), 'Dealer code is shown once (no duplicate row)');
  assert(withDealer.textContent!.includes('11223344556677'), 'A non-empty FSSAI number is still shown');
  const codeInfo = codeOnly.querySelector('.outlet-dealer-info')!;
  assert(codeInfo && codeInfo.textContent!.includes('UNKNOWN1') && !codeInfo.textContent!.includes('Dealer Name') && !codeInfo.querySelector('a'), 'Without a matching dealer only the dealer code is shown');
  assert(!noDealer.querySelector('.outlet-dealer-info') && !noDealer.querySelector('dl')!.textContent!.includes('—') && !noDealer.textContent!.includes('FSSAI'), 'No dealer section and no empty placeholder rows for outlets without a dealer');
  assert([withDealer, codeOnly, noDealer].every(node => node.querySelectorAll('button').length === 1 && node.querySelector('button')!.textContent!.trim() === 'Open outlet'), 'Open outlet remains the only button in each card');
  assert(withDealer.classList.contains('has-dealer') && codeOnly.classList.contains('has-dealer') && !noDealer.classList.contains('has-dealer'), 'Only outlets with a dealer code use the dealer panel layout');
  const details = withDealer.querySelector('dl')!.getBoundingClientRect(), panel = info.getBoundingClientRect(), whole = withDealer.getBoundingClientRect();
  if (window.innerWidth > 600 && window.innerHeight > 500) {
    assert(panel.left >= details.right && panel.width <= whole.width * 0.36 && getComputedStyle(info).borderLeftStyle === 'solid', 'Desktop: narrow dealer panel sits on the right behind a divider');
    assert(Math.abs(codeOnly.querySelector('.outlet-dealer-info')!.getBoundingClientRect().width - panel.width) < 1, 'Dealer panels share a consistent width');
  } else {
    assert(panel.top >= details.bottom && panel.right <= whole.right + 1, 'Phone: dealer panel is shown below the details, inside the card');
  }
  assert(document.querySelector('.outlet-selection-page')!.scrollWidth <= window.innerWidth, 'Dealer details fit without horizontal overflow');
  (withDealer.querySelector('.outlet-card-footer button') as HTMLButtonElement).click();
  assert(selected?.id === 'with-dealer', 'Opening an outlet with dealer details still works');
  root.unmount();
  assert(getDataLoadingSnapshot().tasks.length === 0, 'Unmount leaves no loading tasks');
  document.getElementById('test-results')!.textContent = JSON.stringify({ passed: checks.length, checks });
})().catch(error => { root.unmount(); document.getElementById('test-results')!.textContent = JSON.stringify({ failed: String(error), checks }); });
