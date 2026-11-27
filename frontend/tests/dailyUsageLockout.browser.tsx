import { createRoot } from 'react-dom/client';
import App from '../src/App.tsx';
import '../src/index.css';

const passed: string[] = [];
const assert = (ok: unknown, message: string) => { if (!ok) throw new Error(message); passed.push(message); };
const pause = () => new Promise(resolve => setTimeout(resolve, 20));
async function until(check: () => unknown, label: string) { for (let i = 0; i < 150; i++) { if (check()) return; await pause(); } throw new Error(`Timeout: ${label}`); }
const outlet = { id: 'outlet', name: 'OTP', branch: 'Vivek Vihar', active: true, country: '' };
const user = { id: 'u', name: 'Software Team', email: 'test@example.com', role: 'Admin', terminal: 'POS', token: 'token' };
let denied = false;
// Subscription-expiry scenarios (off by default, so the existing flow is unchanged).
let expiry: '' | 'page' | 'usage' = '', exempt = false;
const expiryMessage = 'Your outlet subscription has expired. Your subscription was valid until 26 Oct 2027. You can no longer access this outlet until the subscription is renewed. Please contact your administrator to renew your subscription.';
const expiredResponse = () => Response.json({ success: false, code: 'OUTLET_SUBSCRIPTION_EXPIRED', message: expiryMessage }, { status: 403 });
const calls: string[] = [];
window.fetch = async (input, init) => {
  const path = String(input); calls.push(path);
  if (path === '/api/auth/outlets') return Response.json({ success: true, data: { outlets: [outlet] } });
  if (path.includes('/usage/') && expiry === 'usage' && !path.endsWith('/usage/stop')) return expiredResponse();
  if (path.includes('/usage/')) return Response.json({ success: true, data: {
    outletId: 'outlet', sessionId: 'session', generation: 'generation', sequence: init?.body ? JSON.parse(String(init.body)).sequence ?? 0 : 0,
    dailyLimitApplies: !exempt, usedSeconds: 120, remainingSeconds: 1680, date: '2026-10-28', timeZone: 'Asia/Kolkata',
  } });
  if (expiry === 'page') return expiredResponse();
  if (denied) return Response.json({ success: false, code: 'USAGE_SESSION_EXPIRED', message: 'Web POS usage paused. Continue when you are ready.' }, { status: 428 });
  return Response.json({ success: true, data: path.includes('/dashboard?') ? { payments: {}, shifts: [] } : [] });
};
localStorage.clear(); sessionStorage.clear();
localStorage.setItem('pos_user_session', JSON.stringify(user)); localStorage.setItem('pos_selected_outlet', JSON.stringify(outlet));
const root = createRoot(document.getElementById('root')!);
document.getElementById('test-results')!.style.display = 'none';
const overlay = () => document.querySelector<HTMLDialogElement>('.outlet-lockout[open]');
const lock = async () => { denied = true; await fetch('/api/outlets/outlet/products'); await until(overlay, 'full-screen lockout'); };
void (async () => {
  root.render(<App />); await until(() => document.querySelector('.dashboard-columns') && !overlay(), 'authorized dashboard');
  const workspace = document.querySelector<HTMLElement>('.retail-dashboard-shell')!;
  const editor = document.createElement('dialog'); editor.textContent = 'Sensitive POS editor'; workspace.append(editor); editor.showModal();
  await lock();
  const bounds = overlay()!.getBoundingClientRect(), card = document.querySelector('.outlet-lockout-card')!.getBoundingClientRect();
  assert(bounds.left === 0 && bounds.top === 0 && bounds.width >= document.documentElement.clientWidth && bounds.height >= innerHeight, 'Lockout covers the entire viewport');
  const lockout = overlay()!, style = getComputedStyle(lockout);
  assert(Math.abs(card.left + card.width / 2 - lockout.clientWidth / 2) < 3, 'Pause card is horizontally centered, excluding its scrollbar');
  if (card.height <= lockout.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom)) {
    assert(Math.abs(card.top + card.height / 2 - bounds.height / 2) < 3, 'Pause card is vertically centered when it fits');
  } else {
    lockout.scrollTop = 0;
    assert(document.querySelector('.outlet-lockout-card')!.getBoundingClientRect().top >= bounds.top && style.overflowY === 'auto', 'Short-screen pause card keeps its heading reachable with vertical scrolling');
    lockout.scrollTop = lockout.scrollHeight;
    const signOut = lockout.querySelector('.outlet-lockout-signout')!.getBoundingClientRect();
    assert(lockout.scrollTop > 0 && signOut.top >= bounds.top && signOut.bottom <= bounds.bottom, 'Short-screen pause actions remain reachable by scrolling');
    lockout.scrollTop = 0;
  }
  assert(workspace.inert && workspace.getAttribute('aria-hidden') === 'true' && getComputedStyle(workspace).visibility === 'hidden', 'POS workspace is hidden, inert and removed from accessibility navigation');
  assert(document.body.style.overflow === 'hidden' && document.documentElement.style.overflow === 'hidden', 'Underlying workspace scrollbars and scrolling are locked');
  assert(getComputedStyle(editor).visibility === 'hidden', 'An already open POS dialog is also obscured');
  const completedSave = document.createElement('dialog'); completedSave.textContent = 'Sensitive save result'; workspace.append(completedSave); completedSave.showModal(); await pause();
  assert(getComputedStyle(completedSave).visibility === 'hidden' && overlay()!.contains(document.activeElement), 'A save completing during pause cannot cover the lockout or reveal its result');
  assert(overlay()!.contains(document.activeElement), 'Focus is inside the lockout dialog');
  const escape = new Event('cancel', { cancelable: true }); overlay()!.dispatchEvent(escape);
  assert(escape.defaultPrevented && overlay()!.open, 'Escape cannot bypass lockout');
  assert(overlay()!.textContent!.includes('OTP') && overlay()!.textContent!.includes('Vivek Vihar') && overlay()!.textContent!.includes('Software Team'), 'Card displays outlet, location and user context');
  assert(overlay()!.querySelectorAll('button').length === 3, 'Card provides Resume, Change Outlet and Sign Out');
  if (location.hash === '#preview') { document.getElementById('test-results')!.textContent = JSON.stringify({ passed }); return; }
  denied = false; document.querySelector<HTMLButtonElement>('.outlet-lockout-resume')!.click(); await until(() => !overlay(), 'resume');
  assert(editor.open && getComputedStyle(editor).visibility === 'visible' && !workspace.inert, 'Resume restores the original mounted editor after backend admission');
  assert(document.body.style.overflow !== 'hidden' && document.documentElement.style.overflow !== 'hidden', 'Resume restores the original page scrolling');
  completedSave.close(); completedSave.remove(); editor.close(); editor.remove();
  await lock(); document.querySelector<HTMLButtonElement>('.outlet-lockout-change')!.click();
  await until(() => document.querySelector('.outlet-card button'), 'authorized outlet picker');
  assert(!!localStorage.getItem('pos_user_session') && !localStorage.getItem('pos_selected_outlet'), 'Change Outlet releases the selection and preserves authentication');
  denied = false; document.querySelector<HTMLButtonElement>('.outlet-card button')!.click(); await until(() => !overlay() && document.querySelector('.dashboard-columns'), 'outlet re-admitted');
  localStorage.setItem('pos_selected_outlet', JSON.stringify({ ...outlet, id: 'other-outlet' }));
  window.dispatchEvent(new StorageEvent('storage', { key: 'pos_selected_outlet', storageArea: localStorage }));
  await until(() => overlay()?.textContent?.includes('Your outlet changed'), 'cross-tab outlet change');
  assert(document.querySelector('.retail-dashboard-shell')!.getAttribute('aria-hidden') === 'true', 'Changing outlets elsewhere obscures the old outlet immediately');
  document.querySelector<HTMLButtonElement>('.outlet-lockout-change')!.click();
  await until(() => document.querySelector('.outlet-card button'), 'picker after external outlet change');
  assert(JSON.parse(localStorage.getItem('pos_selected_outlet')!).id === 'other-outlet' && !!localStorage.getItem('pos_user_session'), 'Recovery preserves the other tab’s selection and the valid account');
  document.querySelector<HTMLButtonElement>('.outlet-card button')!.click(); await until(() => !overlay() && document.querySelector('.dashboard-columns'), 'selected outlet re-admitted');
  const stops = calls.filter(path => path.endsWith('/usage/stop')).length;
  localStorage.removeItem('pos_user_session');
  window.dispatchEvent(new StorageEvent('storage', { key: 'pos_user_session', newValue: null, storageArea: localStorage }));
  await until(() => overlay()?.textContent?.includes('another tab'), 'cross-tab logout lockout');
  await until(() => calls.filter(path => path.endsWith('/usage/stop')).length > stops, 'invalidated lease release');
  const response = await fetch('/api/outlets/outlet/products');
  assert(response.status === 428, 'Cross-tab invalidation prevents protected requests');
  document.querySelector<HTMLButtonElement>('.outlet-lockout-resume')!.click(); await until(() => document.getElementById('crm-email'), 'sign-in after external logout');
  assert(!localStorage.getItem('pos_user_session'), 'Resume cannot reuse authentication removed by another tab');
  root.unmount();

  // Subscription expiry reuses the existing access notice (no new UI) for every outlet type.
  const remount = async (exemptOutlet: boolean, selectedOutlet: Record<string, unknown> = outlet) => {
    expiry = ''; exempt = exemptOutlet; localStorage.clear(); sessionStorage.clear();
    localStorage.setItem('pos_user_session', JSON.stringify(user)); localStorage.setItem('pos_selected_outlet', JSON.stringify(selectedOutlet));
    const app = createRoot(document.getElementById('root')!); app.render(<App />);
    await until(() => document.querySelector('.dashboard-columns') && !overlay(), 'authorized dashboard before expiry');
    return app;
  };
  // The dedicated expiry screen: heading, contact (tel: link), no Continue/Resume, Change Outlet and Sign Out kept.
  const expiredNotice = () => overlay()?.querySelector('h1')?.textContent === 'Subscription Expired';
  const supportContact = () => overlay()!.textContent!.includes('Please contact Sensible Software Support to renew your subscription.')
    && overlay()!.textContent!.includes('Software Support:') && overlay()!.querySelector('a[href="tel:+918669695333"]')?.textContent === '+91 86696 95333';
  const expiryActions = () => !overlay()!.querySelector('.outlet-lockout-resume') && !overlay()!.textContent!.includes('Continue / Resume')
    && !!overlay()!.querySelector('.outlet-lockout-change') && !!overlay()!.querySelector('.outlet-lockout-signout');
  // 1. Daily-limited outlet: a page request returns the expiry code.
  const limitedApp = await remount(false);
  let expiryStops = calls.filter(path => path.endsWith('/usage/stop')).length;
  expiry = 'page'; await fetch('/api/outlets/outlet/products');
  await until(expiredNotice, 'expiry notice after a page request');
  assert(expiredNotice(), 'Page-request expiry shows the Subscription Expired screen');
  assert(supportContact(), 'An outlet without a dealer shows the Sensible Software Support number as a tel: link');
  assert(expiryActions(), 'Expiry hides Continue/Resume and keeps Change Outlet and Sign Out');
  assert(!overlay()!.textContent!.includes(expiryMessage), 'The expiry screen uses the contact message, not the generic server text');
  assert(document.querySelector('.retail-dashboard-shell')!.getAttribute('aria-hidden') === 'true', 'The expired outlet workspace is hidden');
  await until(() => calls.filter(path => path.endsWith('/usage/stop')).length > expiryStops, 'expired lease release');
  assert(calls.filter(path => path.endsWith('/usage/stop')).length > expiryStops, 'The expired session is released with the existing stop request');
  assert(!!localStorage.getItem('pos_selected_outlet'), 'The message stays visible: no silent redirect');
  document.querySelector<HTMLButtonElement>('.outlet-lockout-change')!.click();
  await until(() => document.querySelector('.outlet-card button'), 'outlet picker after expiry');
  assert(!!localStorage.getItem('pos_user_session') && !localStorage.getItem('pos_selected_outlet'), 'Change Outlet uses the existing flow and keeps the user signed in');
  limitedApp.unmount();
  // 2. Exempt outlet (previously redirected silently on 403): page request and session start.
  const exemptApp = await remount(true);
  expiry = 'page'; await fetch('/api/outlets/outlet/products');
  await until(expiredNotice, 'exempt outlet expiry notice');
  assert(expiredNotice() && supportContact() && !!localStorage.getItem('pos_selected_outlet'), 'Exempt outlets also show the expiry screen instead of a silent redirect');
  document.querySelector<HTMLButtonElement>('.outlet-lockout-change')!.click();
  await until(() => document.querySelector('.outlet-card button'), 'outlet picker after exempt expiry');
  expiry = 'usage'; expiryStops = calls.filter(path => path.endsWith('/usage/stop')).length;
  document.querySelector<HTMLButtonElement>('.outlet-card button')!.click();
  await until(expiredNotice, 'expiry on session start');
  assert(expiredNotice() && supportContact() && expiryActions(), 'Session-request expiry (start) shows the same expiry screen');
  document.querySelector<HTMLButtonElement>('.outlet-lockout-signout')!.click();
  await until(() => document.getElementById('crm-email'), 'sign-in after expiry sign out');
  assert(!localStorage.getItem('pos_user_session') && !localStorage.getItem('pos_selected_outlet'), 'Sign out still works after expiry');
  exemptApp.unmount();
  // 3. Dealer outlet: the dealer's mobile (from the existing outlet data) is the contact.
  const dealerApp = await remount(false, { ...outlet, dealerCode: 'D001', dealer: { name: 'Test Dealer', mobile: '+91 90000 00000', code: 'D001' } });
  expiry = 'page'; await fetch('/api/outlets/outlet/products');
  await until(expiredNotice, 'dealer outlet expiry screen');
  assert(overlay()!.textContent!.includes('Please contact your dealer to renew your subscription.') && overlay()!.textContent!.includes('Dealer Contact:')
    && overlay()!.querySelector('a[href="tel:+919000000000"]')?.textContent === '+91 90000 00000', 'A dealer outlet shows the dealer mobile as a tel: link');
  assert(!overlay()!.textContent!.includes('86696 95333') && expiryActions(), 'Dealer outlets do not show the support number; actions match the expiry screen');
  document.querySelector<HTMLButtonElement>('.outlet-lockout-change')!.click();
  await until(() => document.querySelector('.outlet-card button'), 'outlet picker after dealer expiry');
  assert(!localStorage.getItem('pos_selected_outlet') && !!localStorage.getItem('pos_user_session'), 'Change Outlet still works from the expiry screen');
  dealerApp.unmount(); expiry = '';
  document.getElementById('test-results')!.textContent = JSON.stringify({ passed });
})().catch(error => { document.getElementById('test-results')!.textContent = JSON.stringify({ passed, failed: String(error) }); });
