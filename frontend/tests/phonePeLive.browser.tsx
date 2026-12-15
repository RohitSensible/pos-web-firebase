// PhonePe renewal dialog in live mode (backend mocked): Android plan tap -> UPI app; iPhone plan tap -> Pay Now -> app list; status checks until success.
// Usage: BROWSER_TEST_REALTIME=1 node tests/runProductFormBrowser.mjs phonePeLive.browser.tsx 390,844
import { createRoot } from 'react-dom/client';
import { PhonePeTestDialog } from '../src/pages/PhonePeTestDialog.tsx';
import '../src/index.css';
import '../src/App.css';
import '../src/Theme.css';
import '../src/pages/CategoryPage.css';

document.documentElement.dataset.theme = 'light';
// #ios runs the iPhone flow (in-dialog UPI app list); default is Android (system app list).
const ios = location.hash === '#ios';
Object.defineProperty(navigator, 'userAgent', { get: () => ios
  ? 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1'
  : 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36' });
document.getElementById('test-results')!.style.display = 'none';
const checks: string[] = [];
function assert(ok: unknown, message: string) { if (!ok) throw new Error(message); checks.push(message); }
const pause = () => new Promise(resolve => setTimeout(resolve, 20));
async function until(check: () => unknown, message: string, tries = 400) {
  for (let i = 0; i < tries; i++) { if (check()) return; await pause(); }
  throw new Error('Timeout: ' + message);
}
const plans = [
  { id: 'silver', amount: 3000, heading: 'Silver Subscription 6 Month ₹ :', isActive: true, message: ['6 Month'], no_of_days: 180, plan: '6 Month Subscription' },
  { id: 'gold', amount: 5800, heading: 'Gold Subscription 1 Year ₹ :', isActive: true, message: ['1 Year'], no_of_days: 365, plan: 'Subscription & Service' },
];
const calls: { path: string; body: Record<string, unknown> }[] = [];
const statusQueue = ['PENDING', 'TEMP_ERROR', 'PENDING', 'COMPLETED'];
window.fetch = async (input, init) => {
  const path = String(input);
  const body = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
  calls.push({ path, body });
  const json = (status: number, payload: unknown) => new Response(JSON.stringify(payload), { status, headers: { 'Content-Type': 'application/json' } });
  if (path.endsWith('/plans')) return json(200, { success: true, simulated: false, data: plans });
  if (path.endsWith('/payment-link')) return json(200, { success: true, simulated: false, attempt: 'signed-attempt',
    data: { transactionId: '1796296988977123', merchantOrderId: '1796296988977123', amount: 3000, intentString: 'upi://pay?pa=merchant@ybl&am=3000', paymentLink: null } });
  if (path.endsWith('/payment-status')) {
    const next = statusQueue.shift() ?? 'COMPLETED';
    if (next === 'TEMP_ERROR') return json(502, { success: false, message: 'busy' });
    return json(200, { success: true, simulated: false, message: next === 'COMPLETED' ? 'Your payment is successful.' : 'Pending',
      data: { transactionId: '1796296988977123', amount: 3000, paymentState: next } });
  }
  return json(404, {});
};
const buttonByText = (text: string) => [...document.querySelectorAll<HTMLButtonElement>('button')].find(item => item.textContent?.trim().startsWith(text));
const panel = () => document.querySelector('.phonepe-test-debug');
const panelRow = (label: string) => [...document.querySelectorAll('.phonepe-test-debug-grid > div')].find(item => item.querySelector('dt')?.textContent === label);
const panelField = (label: string) => { const row = panelRow(label); return (row?.querySelector('.phonepe-test-id-value') ?? row?.querySelector('dd'))?.textContent; };
const dialogText = () => document.querySelector('.phonepe-test-dialog')?.textContent ?? '';

const root = createRoot(document.getElementById('root')!);

(async () => {
  root.render(<PhonePeTestDialog outletId="shop" token="tok" onClose={() => undefined} />);
  await until(() => document.querySelectorAll('.phonepe-test-plan').length === 2, 'plans');
  assert(!document.querySelector('.phonepe-test-outcome') && !dialogText().includes('Simulation only'), 'Live mode hides the simulated-result selector and simulation banner');
  assert(document.querySelector('.phonepe-test-dialog h3')?.textContent === 'Renew Subscription', 'Live title has no (Test) suffix');
  // Record UPI launches instead of navigating (where the browser lets the test replace location.assign).
  const launches: string[] = [];
  let launchRecorded = false;
  try { Object.defineProperty(window.location, 'assign', { configurable: true, value: (url: string) => { launches.push(url); } }); launchRecorded = window.location.assign.length === 1; } catch { launchRecorded = false; }
  // No plan is preselected and the plan screen has no Pay Now: tapping a plan starts its payment.
  assert(!document.querySelector('.phonepe-test-plan[aria-checked="true"]') && !document.querySelector('.phonepe-test-pay-now')
    && [...document.querySelectorAll('.phonepe-test-dialog > .modal-footer button')].map(button => button.textContent).join('|') === 'Close',
    'Plan screen: no plan preselected; the footer has only Close (no Pay Now)');
  const cards = [...document.querySelectorAll('.phonepe-test-plan')].map(card => card.textContent ?? '');
  assert(cards[0]!.includes('Silver Subscription 6 Month') && cards[0]!.includes('₹3,000') && cards[0]!.includes('180 days')
    && cards[1]!.includes('Gold Subscription 1 Year') && cards[1]!.includes('₹5,800') && cards[1]!.includes('365 days'), 'Cards show the loaded plan names, prices and durations');
  document.querySelector<HTMLButtonElement>('.phonepe-test-plan')!.click();
  if (ios) {
    await until(() => buttonByText('Pay Now'), 'pay now');
    const link = calls.find(call => call.path.endsWith('/payment-link'))!;
    assert(link.path === '/api/phonepe-test/shop/payment-link' && JSON.stringify(link.body) === '{"planId":"silver","outcome":"success"}', 'Plan tap requests the payment link for that plan');
    assert(buttonByText('Pay Now')!.textContent === 'Pay Now ₹3,000' && !document.querySelector('.phonepe-test-confirm') && !document.querySelector('.phonepe-test-apps'),
      'iPhone: the payment request is ready; Pay Now is shown with the amount; no simulated confirm or app list');
    assert(!calls.some(call => call.path.endsWith('/payment-status')), 'No status check before Pay Now');
    assert(panel()?.querySelector('h4')?.textContent === 'Payment Details' && panelField('Transaction ID') === '1796296988977123' && panelField('Merchant Order ID') === '1796296988977123',
      'Payment Details holds the transaction and merchant order IDs before any check');
    buttonByText('Pay Now')!.click();
    await until(() => document.querySelector('.phonepe-test-apps'), 'iPhone app list');
    const apps = [...document.querySelectorAll('.phonepe-test-apps button')].map(button => button.textContent);
    assert(apps.join('|') === 'PhonePe|Google Pay|Paytm|BHIM|CRED|Other UPI app', 'iPhone: Pay Now shows the UPI app list in the dialog instead of opening a default app');
    await pause(); await pause();
    assert(!calls.some(call => call.path.endsWith('/payment-status')), 'iPhone: no status check until an app is chosen');
    buttonByText('Google Pay')!.click();
    await until(() => calls.some(call => call.path.endsWith('/payment-status')), 'first status check');
    assert(dialogText().includes('Paying with Google Pay') && document.querySelector('.phonepe-test-apps') && dialogText().includes('App did not open? Choose another'),
      'iPhone: while checking, the chosen app is named and another app can be chosen');
    buttonByText('PhonePe')!.click();
    await pause();
    assert(dialogText().includes('Paying with PhonePe'), 'iPhone: choosing another app keeps the same payment and checks');
  } else {
    await until(() => calls.some(call => call.path.endsWith('/payment-status')), 'first status check');
    const link = calls.find(call => call.path.endsWith('/payment-link'))!;
    assert(link.path === '/api/phonepe-test/shop/payment-link' && JSON.stringify(link.body) === '{"planId":"silver","outcome":"success"}', 'Plan tap requests the payment link for that plan');
    assert(!buttonByText('Pay Now') && !document.querySelector('.phonepe-test-confirm'), 'Android: no Pay Now step; the plan tap goes straight to payment');
    if (launchRecorded) assert(launches.join('|') === 'upi://pay?pa=merchant@ybl&am=3000', 'Android: the plan tap opens the UPI payment app with the returned intent');
    assert(buttonByText('Show payment apps again') && !document.querySelector('.phonepe-test-apps') && dialogText().includes('Complete the payment in your UPI app')
      && dialogText().includes('Tap a plan: your UPI payment app opens straight away'),
    'Android: status checking started; the user can reopen the phone\'s payment app list');
  }
  await until(() => document.querySelector('.phonepe-test-status-pending .phonepe-test-auto'), 'pending card');
  assert(document.querySelector('.phonepe-test-status-pending strong')?.textContent === 'Payment Pending' && document.querySelector('.phonepe-test-status-pending .phonepe-test-badge')?.textContent === 'PENDING'
    && dialogText().includes('Complete the payment in your UPI app. We are waiting for confirmation.') && dialogText().includes('Checking payment status automatically')
    && document.querySelector('.phonepe-test-status-amount')?.textContent === '₹3,000' && panelField('Payment Status') === 'PENDING',
    'Pending card: heading, amount, message, automatic-check indicator and PENDING badge; Payment Details status PENDING');
  const removed = () => !buttonByText('Stop') && !buttonByText('Check Status') && !buttonByText('Check Payment Status') && !dialogText().includes('Status checks') && !dialogText().includes('Last checked')
    && !document.querySelector('.phonepe-test-dialog > .modal-footer button');
  assert(removed() && [...document.querySelectorAll('.phonepe-test-debug-grid dt')].map(item => item.textContent).join('|') === 'Payment Status|Transaction ID|Merchant Order ID',
    'Pending: no footer, Stop, Check Status Now, Last checked or Status checks; Payment Details has only status, transaction ID and merchant order ID');
  await until(() => document.querySelector('.phonepe-test-status-success'), 'success', 1500);
  const statusCalls = calls.filter(call => call.path.endsWith('/payment-status'));
  assert(statusCalls.length === 4 && statusCalls.every(call => call.body.attempt === 'signed-attempt'), 'Status is polled automatically for the same transaction through pending and a temporary error until success');
  assert(dialogText().includes('Payment Successful') && !dialogText().includes('(simulated)') && panelField('Payment Status') === 'SUCCESS'
    && document.querySelector('.phonepe-test-status-success .phonepe-test-badge')?.textContent === 'SUCCESS' && removed() && !dialogText().includes('signed-attempt'),
    'Success (backend COMPLETED) updates the card and Payment Details to SUCCESS without user action; no attempt token shown');
  let clipboard = '';
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => { clipboard = text; } } });
  panelRow('Merchant Order ID')!.querySelector<HTMLButtonElement>('.phonepe-test-copy')!.click();
  await until(() => panelRow('Merchant Order ID')!.querySelector('.phonepe-test-copy.is-copied')?.textContent === 'Copied', 'copied');
  assert(clipboard === '1796296988977123' && !panelRow('Transaction ID')!.querySelector('.is-copied'), 'Copy icon copies the full merchant order ID and shows Copied');
  const after = calls.length;
  await new Promise(resolve => setTimeout(resolve, 5000));
  assert(calls.length === after && !panelRow('Merchant Order ID')!.querySelector('.is-copied'), 'Polling stops after the final status; the Copied confirmation clears');
  const page = document.documentElement;
  assert(page.scrollWidth <= page.clientWidth, 'No horizontal page overflow with the Payment Details panel');
  root.unmount();
  document.getElementById('test-results')!.textContent = JSON.stringify({ passed: checks.length, checks });
})().catch(error => { document.getElementById('test-results')!.textContent = JSON.stringify({ failed: String(error), checks }); });
