// TEMPORARY PhonePe payment-flow test dialog, mobile view only.
// App.tsx renders this only while `phoneDrawer` (max-width: 600px) is true; leaving mobile view
// unmounts it, which aborts requests and clears every timer and listener below.
// All requests go to the backend /api/phonepe-test routes; this dialog never calls PhonePe directly.
// - Simulation (server default): no UPI URI is launched; a simulated app list and outcome are shown.
// - Live (server PHONEPE_TEST_MODE=live): the plan tap creates a real payment request. Android opens the UPI app
//   straight from the plan tap; iPhone uses "Pay Now" and its in-dialog app list. The launch opens the
//   returned upi:// intent so the phone shows its UPI payment apps, and status checks start at the same time
//   and continue (same transaction) until the payment succeeds or fails.
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { CalendarDays, Check, CheckCircle2, ChevronDown, Copy, Crown, Loader2, Lock, RefreshCw, ShieldCheck, XCircle, HelpCircle } from 'lucide-react';
import { ActionPopup } from './ActionPopup.tsx';
import { PaymentAppIcon } from './paymentAppIcons.tsx';
import './PhonePeTestDialog.css';

interface Plan { id: string; amount: number; heading: string; isActive: boolean; message: string[] | string; no_of_days: number; plan: string }
interface Attempt { transactionId: string; merchantOrderId: string; amount: number; intentString: string; paymentLink: string; attempt: string; plan: Plan }
type Outcome = 'success' | 'failed' | 'unknown' | 'timeout';
type Phase = 'plans' | 'generating' | 'ready' | 'chooser' | 'processing' | 'pending' | 'success' | 'failed' | 'unknown';

const POLL_INTERVAL_MS = 4000;
const FIRST_CHECK_MS = 2000;
const MAX_BACKOFF_MS = 30000;
const TEST_TIMEOUT_MS = 90000;
// Live: the payment link stays valid for 30 minutes; stop checking after 10 minutes without a final status.
const LIVE_TIMEOUT_MS = 10 * 60 * 1000;
const SIMULATED_APPS = ['PhonePe', 'Google Pay', 'Paytm', 'Other UPI app'];
// iPhone/iPad: iOS has no app chooser for upi:// links; it opens whichever app registered the scheme
// (for example WhatsApp). So on iOS the dialog lists UPI apps itself and opens the chosen app through its
// own URL scheme, with exactly the same payment parameters. A web page cannot detect which apps are
// installed: if the chosen app is missing, iOS reports an invalid address and the user picks another.
// Android keeps the generic upi:// link, for which the phone shows its own list of installed UPI apps.
const IOS_UPI_APPS: readonly { name: string; prefix: string }[] = [
  { name: 'PhonePe', prefix: 'phonepe://pay?' },
  { name: 'Google Pay', prefix: 'gpay://upi/pay?' },
  { name: 'Paytm', prefix: 'paytmmp://upi/pay?' },
  { name: 'BHIM', prefix: 'bhim://upi/pay?' },
  { name: 'CRED', prefix: 'credpay://upi/pay?' },
];
// Only Android gets the system app list (generic upi:// link). Every other device (iPhone, iPad, Safari's
// desktop mode, in-app browsers, anything unrecognised) gets the in-dialog app list, so a failed iPhone
// detection can never fall back to the iOS default handler (for example WhatsApp).
const isIos = () => !/Android/i.test(navigator.userAgent);
const appIntent = (intentString: string, prefix: string) => prefix + intentString.replace(/^upi:\/\/pay\?/i, '');
const OUTCOME_LABELS: Record<Outcome, string> = { success: 'Success', failed: 'Failure', unknown: 'Unknown status', timeout: 'Timeout (stays pending)' };

// Latest /payment-status result (kept by the status checks; not shown directly).
interface StatusResponse { httpStatus: number | null; at: number; text: string; state: string }
const rupees = (amount: number) => `₹${new Intl.NumberFormat('en-IN').format(amount)}`;
const messageLines = (message: Plan['message']) => (Array.isArray(message) ? message : String(message ?? '').split(/\r?\n/))
  .map(line => String(line).trim()).filter(Boolean);
// Display only. The plan heading from the backend ends with "₹ :"; the price is shown on its own.
const planTitle = (heading: string) => heading.replace(/\s*\u20b9?\s*:?\s*$/, '').trim() || heading;
// Display only: the status shown on the card and in Payment Details. It follows the dialog's phase, which changes only
// from the backend-verified payment status: SUCCESS only after COMPLETED; an unconfirmed result stays PENDING.
type ShownStatus = 'PENDING' | 'SUCCESS' | 'FAILED';
const shownStatus = (phase: Phase): ShownStatus => phase === 'success' ? 'SUCCESS' : phase === 'failed' ? 'FAILED' : 'PENDING';
const daysLabel = (days: number) => `${days} ${days === 1 ? 'day' : 'days'}`;

export function PhonePeTestDialog({ outletId, token, onClose }: { outletId: string; token: string; onClose: () => void }) {
  const base = `/api/phonepe-test/${encodeURIComponent(outletId)}`;
  const [plans, setPlans] = useState<Plan[] | null>(null);
  const [plansError, setPlansError] = useState('');
  const [live, setLive] = useState(false);
  const [ios] = useState(isIos);
  const liveRef = useRef(false);
  const [phase, setPhase] = useState<Phase>('plans');
  const [outcome, setOutcome] = useState<Outcome>('success');
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const [app, setApp] = useState('');
  const [notice, setNotice] = useState('');
  const [resultMessage, setResultMessage] = useState('');
  const [networkIssue, setNetworkIssue] = useState(false);
  const [, setStatusChecks] = useState(0); // counted by the status checks; no longer displayed
  const [lastResponse, setLastResponse] = useState<StatusResponse | null>(null);
  const [, setCheckingNow] = useState(false); // set by the status checks; no longer displayed
  // Display-only state: which plan card was tapped (a tap starts that plan's payment through selectPlan), and which
  // sections are expanded.
  const [selectedPlan, setSelectedPlan] = useState('');
  const [appsOpen, setAppsOpen] = useState(false);
  const appsId = useId();
  // Which ID was just copied (shows a short "Copied" confirmation).
  const [copied, setCopied] = useState<'' | 'transaction' | 'order'>('');

  const attemptRef = useRef<Attempt | null>(null);
  const timer = useRef<number | null>(null);
  const inFlight = useRef<AbortController | null>(null);
  const generateRequest = useRef<AbortController | null>(null);
  const polling = useRef(false);
  const deadline = useRef(0);
  const backoff = useRef(POLL_INTERVAL_MS);
  const pollRef = useRef<(manual?: boolean) => Promise<void>>(async () => {});

  const clearTimer = () => { if (timer.current !== null) { window.clearTimeout(timer.current); timer.current = null; } };
  const stopPolling = useCallback(() => {
    polling.current = false; clearTimer();
    inFlight.current?.abort(); inFlight.current = null;
  }, []);
  const schedule = (delay: number) => {
    clearTimer();
    if (polling.current) timer.current = window.setTimeout(() => pollRef.current(), delay);
  };
  const finish = (next: Phase, message: string) => { stopPolling(); setNetworkIssue(false); setResultMessage(message); setPhase(next); };

  // One status request at a time, always for the same transaction. Automatic checks run while `polling` is on.
  // manual = "Check Status Now": the same request, allowed even when automatic checking is not running; it never
  // turns automatic checking on, and when checking has already stopped it only records the response.
  useEffect(() => { pollRef.current = async (manual = false) => {
    const current = attemptRef.current;
    if (!current || inFlight.current || (!manual && !polling.current)) return;
    const auto = polling.current;
    if (!manual && document.visibilityState === 'hidden') { clearTimer(); return; } // resumes on visibilitychange/pageshow
    if (auto) {
      if (!deadline.current) deadline.current = Date.now() + (liveRef.current ? LIVE_TIMEOUT_MS : TEST_TIMEOUT_MS); // timeout starts at the first check
      if (Date.now() > deadline.current) { finish('unknown', 'Payment status could not be confirmed. Checking timed out.'); return; }
      clearTimer();
    }
    const controller = new AbortController();
    inFlight.current = controller;
    if (manual) setCheckingNow(true);
    setStatusChecks(count => count + 1);
    // Still running with the same transaction (and, for automatic checks, automatic checking still on)?
    const stillValid = () => !controller.signal.aborted && attemptRef.current === current && (!auto || polling.current);
    try {
      const response = await fetch(`${base}/payment-status`, { method: 'POST', cache: 'no-store', signal: controller.signal,
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ attempt: current.attempt }) });
      const raw = await response.text().catch(() => '');
      let body: { message?: string; data?: { paymentState?: string; transactionId?: string } } | null = null;
      try { body = raw ? JSON.parse(raw) : null; } catch { body = null; }
      if (!stillValid()) return;
      const reported = response.ok && typeof body?.data?.paymentState === 'string' ? body.data.paymentState : response.ok ? 'UNKNOWN' : 'API ERROR';
      setLastResponse({ httpStatus: response.status, at: Date.now(), text: raw, state: reported });
      if (!auto) return; // checking had already stopped (or not started): show the response, change nothing else
      if (response.status >= 500 || response.status === 429) throw new Error('temporary');
      if (!response.ok) { finish('unknown', body?.message || 'Payment status could not be confirmed.'); return; }
      if (body?.data?.transactionId && body.data.transactionId !== current.transactionId) { finish('unknown', 'Payment status could not be confirmed.'); return; }
      const state = body?.data?.paymentState;
      setNetworkIssue(false);
      if (state === 'PENDING') { backoff.current = POLL_INTERVAL_MS; setPhase('pending'); schedule(POLL_INTERVAL_MS); }
      else if (state === 'COMPLETED') finish('success', 'Your payment is successful.');
      else if (state === 'SIMULATED_FAILED' || (liveRef.current && state === 'FAILED')) finish('failed', body?.message || 'Payment failed.');
      else finish('unknown', 'Payment status could not be confirmed.');
    } catch (error) {
      if (!stillValid()) return;
      if (!(error instanceof Error && error.message === 'temporary'))
        setLastResponse({ httpStatus: null, at: Date.now(), text: '', state: 'API ERROR' });
      if (!auto) return;
      // A network error is never a payment failure: keep the same transaction and retry with backoff.
      setNetworkIssue(true);
      backoff.current = Math.min(backoff.current * 2, MAX_BACKOFF_MS);
      schedule(backoff.current);
    } finally {
      if (inFlight.current === controller) inFlight.current = null;
      if (manual) setCheckingNow(false);
    }
  }; });

  useEffect(() => {
    const controller = new AbortController();
    fetch(`${base}/plans`, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', signal: controller.signal })
      .then(async response => {
        const body = await response.json().catch(() => null) as { data?: Plan[]; message?: string; simulated?: boolean } | null;
        if (!response.ok || !Array.isArray(body?.data)) throw new Error(body?.message || 'Unable to load subscription plans.');
        liveRef.current = body.simulated === false; setLive(body.simulated === false);
        setPlans(body.data.filter(plan => plan.isActive === true));
      })
      .catch(error => { if (!controller.signal.aborted) setPlansError(error instanceof Error ? error.message : 'Unable to load subscription plans.'); });
    return () => controller.abort();
  }, [base, token]);

  // Pause while hidden; check immediately on return. Everything is removed on unmount (dialog closed or left mobile view).
  useEffect(() => {
    const resume = () => { if (document.visibilityState === 'visible' && polling.current && !inFlight.current) pollRef.current(); };
    const pause = () => { if (document.visibilityState === 'hidden') clearTimer(); };
    const visibility = () => { pause(); resume(); };
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('pageshow', resume);
    return () => {
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pageshow', resume);
      stopPolling();
      generateRequest.current?.abort();
      attemptRef.current = null;
    };
  }, [stopPolling]);

  const resetAttempt = (message = '') => {
    stopPolling(); generateRequest.current?.abort(); generateRequest.current = null;
    attemptRef.current = null; setAttempt(null); setApp(''); setResultMessage(''); setNetworkIssue(false);
    setStatusChecks(0); setLastResponse(null); setCheckingNow(false);
    setNotice(message); setPhase('plans');
  };

  // Plan tap: generate immediately (no confirmation before generation). One attempt = one transaction.
  const selectPlan = async (plan: Plan) => {
    if (phase !== 'plans' || generateRequest.current) return;
    setNotice(''); setPhase('generating');
    const controller = new AbortController();
    generateRequest.current = controller;
    try {
      const response = await fetch(`${base}/payment-link`, { method: 'POST', cache: 'no-store', signal: controller.signal,
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ planId: plan.id, outcome }) });
      const body = await response.json().catch(() => null) as { success?: boolean; message?: string; attempt?: string;
        data?: { transactionId?: string; merchantOrderId?: string; amount?: number; intentString?: string | null; paymentLink?: string | null } } | null;
      if (controller.signal.aborted) return;
      const data = body?.data;
      const intentString = typeof data?.intentString === 'string' && /^upi:\/\//i.test(data.intentString) ? data.intentString : '';
      const paymentLink = typeof data?.paymentLink === 'string' && /^https:\/\//i.test(data.paymentLink) ? data.paymentLink : '';
      if (!response.ok || body?.success !== true || !body.attempt || !data?.transactionId || !data.merchantOrderId
        || !(intentString || (liveRef.current && paymentLink))) {
        resetAttempt(body?.message || 'Unable to create the payment request.');
        return;
      }
      const next: Attempt = { transactionId: data.transactionId, merchantOrderId: data.merchantOrderId,
        amount: typeof data.amount === 'number' ? data.amount : plan.amount, intentString, paymentLink, attempt: body.attempt, plan };
      attemptRef.current = next; setAttempt(next);
      // Live on Android: open the UPI payment app straight from the plan tap (no Pay Now step) and start checking
      // the same transaction. Still inside the tap's user activation, so Chrome allows the upi:// launch; if the phone
      // blocks it, the processing screen keeps "Show payment apps again".
      if (liveRef.current && !ios && intentString) {
        setPhase('processing');
        startChecking();
        window.location.assign(intentString);
        return;
      }
      setPhase('ready');
    } catch {
      if (!controller.signal.aborted) resetAttempt('Unable to create the payment request. Check your connection and try again.');
    } finally {
      if (generateRequest.current === controller) generateRequest.current = null;
    }
  };

  // Simulation: no UPI URI is launched; the user picks a simulated app, then status checking starts.
  const chooseApp = (name: string) => {
    if (phase !== 'chooser' || !attemptRef.current) return;
    setApp(name); setPhase('processing');
    polling.current = true; backoff.current = POLL_INTERVAL_MS; deadline.current = 0;
    schedule(FIRST_CHECK_MS);
  };

  // Live: opens the payment request. No app is chosen here: the backend sends a generic upi://pay URI (any
  // app-specific package or scheme removed), so the phone shows its installed UPI apps and the user picks one.
  // Only if no UPI intent was returned does the https payment link open in a new tab. Must run inside the tap handler.
  const openPayment = (current: Attempt) => {
    if (current.intentString) window.location.assign(current.intentString);
    else if (current.paymentLink) window.open(current.paymentLink, '_blank', 'noopener');
  };
  const startChecking = () => {
    if (polling.current) return; // already checking this transaction
    polling.current = true; backoff.current = POLL_INTERVAL_MS; deadline.current = 0;
    schedule(FIRST_CHECK_MS);
  };
  // Live "Pay Now". Android: open the generic upi:// link (the phone lists its UPI apps) and start checking.
  // iPhone: show the in-dialog UPI app list first; checking starts when the user taps an app.
  const payNow = () => {
    const current = attemptRef.current;
    if (phase !== 'ready' || !current) return;
    if (ios && current.intentString) { setPhase('chooser'); return; }
    setPhase('processing');
    startChecking();
    openPayment(current);
  };
  // iPhone: open the app the user chose, with the same payment request; status checks use the same transaction.
  const openIosApp = (name: string, prefix: string | null) => {
    const current = attemptRef.current;
    if (!current?.intentString) return;
    setApp(name);
    if (phase === 'chooser') setPhase('processing');
    startChecking();
    window.location.assign(prefix ? appIntent(current.intentString, prefix) : current.intentString);
  };
  const iosAppButtons = (_current: Attempt, hidden = false) => <div className="phonepe-test-apps" role="group" aria-label="UPI payment apps" hidden={hidden}>
    {IOS_UPI_APPS.map((item, index) => <button key={item.name} type="button" className={index === 0 ? 'phonepe-test-app-preferred' : undefined}
      onClick={() => openIosApp(item.name, item.prefix)}><PaymentAppIcon name={item.name} />{item.name}</button>)}
    <button type="button" className="phonepe-test-app-other" data-mark="+" onClick={() => openIosApp('Other UPI app', null)}>Other UPI app</button>
  </div>;



  const busy = phase === 'generating';
  const checking = phase === 'processing' || phase === 'pending';
  const final = phase === 'success' || phase === 'failed' || phase === 'unknown';

  // ---- Display only below: layout and wording. Every button calls the same handler as before. ----
  const status = shownStatus(phase);
  const statusTone = status.toLowerCase();
  useEffect(() => {
    if (!copied) return;
    const timeout = window.setTimeout(() => setCopied(''), 1600);
    return () => window.clearTimeout(timeout);
  }, [copied]);
  const copy = (which: 'transaction' | 'order', text: string) => {
    const done = () => setCopied(which);
    if (navigator.clipboard?.writeText) { navigator.clipboard.writeText(text).then(done, () => undefined); return; }
    const area = document.createElement('textarea');
    area.value = text; area.setAttribute('readonly', ''); area.style.position = 'fixed'; area.style.opacity = '0';
    document.body.append(area); area.select();
    try { if (document.execCommand('copy')) done(); } finally { area.remove(); }
  };
  const idRow = (which: 'transaction' | 'order', label: string, value: string) => <div className="phonepe-test-id-row phonepe-test-id-stacked">
    <dt>{label}</dt>
    <dd><span className="phonepe-test-id-value">{value}</span>
      <button type="button" className={`phonepe-test-copy${copied === which ? ' is-copied' : ''}`} aria-label={`Copy ${label}`} onClick={() => copy(which, value)}>
        {copied === which ? <><Check aria-hidden="true" /><span role="status">Copied</span></> : <Copy aria-hidden="true" />}
      </button></dd>
  </div>;
  // Footer Pay Now (iPhone "payment ready" step only); the amount is on the button.
  const payLabel = (amount: number) => <><Lock aria-hidden="true" />{`Pay Now ${rupees(amount)}`}</>;
  const choosing = phase === 'plans' || phase === 'generating' || (phase === 'ready' && !live);
  const liveReady = live && phase === 'ready' && attempt;
  const summary = (current: Attempt, compact = false) => <div className={`phonepe-test-summary${compact ? ' phonepe-test-summary-compact' : ''}`}>
    <div className="phonepe-test-summary-plan">
      <strong>{planTitle(current.plan.heading)}</strong>
      <span className="phonepe-test-meta">{current.plan.plan}</span>
    </div>
    <div className="phonepe-test-summary-amount"><strong>{rupees(current.amount)}</strong>
      <span className="phonepe-test-plan-duration"><CalendarDays aria-hidden="true" />{daysLabel(current.plan.no_of_days)}</span></div>
  </div>;

  return <>
    <ActionPopup title={<><span className="phonepe-test-title-icon" aria-hidden="true"><Crown /></span>{live ? 'Renew Subscription' : 'Renew Subscription (Test)'}</>} onCancel={onClose} className={`phonepe-test-dialog${checking || final ? ' phonepe-test-no-footer' : ''}`}
      footer={checking || final
        ? null
        : choosing
          ? <button type="button" className="btn-secondary" data-initial-focus onClick={onClose}>Close</button>
          : liveReady
            ? <><button type="button" className="btn-secondary" data-initial-focus onClick={() => resetAttempt('Payment cancelled. No payment was started.')}>Cancel</button>
              <button type="button" className="btn-primary-add phonepe-test-primary phonepe-test-pay-now" onClick={payNow}>{payLabel(attempt.amount)}</button></>
            : <button type="button" className="btn-secondary" data-initial-focus onClick={onClose}>Close</button>}>
      {final ? null : live
        ? <p className="phonepe-test-banner" role="note"><ShieldCheck aria-hidden="true" /><span>{ios ? 'Tap a plan, then Pay Now, and pick your UPI app.' : 'Tap a plan: your UPI payment app opens straight away.'} Keep this window open until the payment status is shown.</span></p>
        : <p className="phonepe-test-banner phonepe-test-banner-sim" role="note"><strong>Simulation only.</strong> No real payment is made, no payment app is opened and your subscription is not changed.</p>}

      {(phase === 'plans' || phase === 'generating' || (phase === 'ready' && !live)) && <>
        {notice && <p className="phonepe-test-notice" role="status">{notice}</p>}
        {!plans && !plansError && <p className="phonepe-test-state"><Loader2 className="phonepe-test-spin" aria-hidden="true" />Loading plans…</p>}
        {plansError && <p className="category-form-error" role="alert">{plansError}</p>}
        {plans && plans.length === 0 && <p className="phonepe-test-state">No active plans are available.</p>}
        {plans && plans.length > 0 && <>
          <ul className="phonepe-test-plans" role="radiogroup" aria-label="Subscription plans">
            {plans.map(plan => {
              // Highlighted only while its payment request is being prepared (the tap starts the payment straight away).
              const isSelected = phase !== 'plans' && selectedPlan === plan.id;
              const features = messageLines(plan.message);
              return <li key={plan.id}>
                <button type="button" role="radio" aria-checked={isSelected} className={`phonepe-test-plan${isSelected ? ' is-selected' : ''}`}
                  disabled={phase !== 'plans'} aria-busy={isSelected && busy}
                  onClick={() => { if (phase !== 'plans') return; setSelectedPlan(plan.id); setAppsOpen(false); void selectPlan(plan); }}>
                  <span className="phonepe-test-plan-top">
                    <span className="phonepe-test-plan-check" aria-hidden="true"><Check /></span>
                    <span className="phonepe-test-plan-heading">
                      <span className="phonepe-test-plan-title">{planTitle(plan.heading)}</span>
                      <span className="phonepe-test-plan-name">{plan.plan}</span>
                    </span>
                    <span className="phonepe-test-plan-pricing">
                      <span className="phonepe-test-plan-price">{rupees(plan.amount)}</span>
                      <span className="phonepe-test-plan-duration"><CalendarDays aria-hidden="true" />{daysLabel(plan.no_of_days)}</span>
                    </span>
                  </span>
                  {features.length > 0 && <span className="phonepe-test-plan-message">{features.map(line => <span key={line}><Check aria-hidden="true" />{line}</span>)}</span>}
                  {isSelected && busy && <span className="phonepe-test-plan-busy" role="status"><Loader2 className="phonepe-test-spin" aria-hidden="true" />Generating payment request…</span>}
                </button>
              </li>;
            })}
          </ul>
          {!live && <label className="phonepe-test-outcome"><span>Simulated result</span>
            <select value={outcome} disabled={busy} onChange={event => setOutcome(event.target.value as Outcome)}>
              {(Object.keys(OUTCOME_LABELS) as Outcome[]).map(key => <option key={key} value={key}>{OUTCOME_LABELS[key]}</option>)}
            </select></label>}
        </>}
      </>}

      {/* Pay Now and Cancel for this step sit in the footer (same payNow and cancel handlers). */}
      {live && phase === 'ready' && attempt && <div className="phonepe-test-section">
        {summary(attempt)}
        <p className="phonepe-test-hint">Payment request is ready. Tap Pay Now to choose your UPI app.</p>
      </div>}

      {live && phase === 'chooser' && attempt && <div className="phonepe-test-section">
        {summary(attempt, true)}
        <div className="phonepe-test-section-head">
          <h4>Choose your payment app</h4>
        </div>
        {iosAppButtons(attempt)}
        <button type="button" className="phonepe-test-link" onClick={() => resetAttempt('Payment cancelled. No payment app was opened.')}>Cancel payment</button>
      </div>}

      {!live && phase === 'chooser' && attempt && <div className="phonepe-test-section">
        {summary(attempt, true)}
        <div className="phonepe-test-section-head"><h4>Choose payment app</h4></div>
        <div className="phonepe-test-apps" role="group" aria-label="Simulated payment apps">
          {SIMULATED_APPS.map(name => <button key={name} type="button" data-mark={name === 'Other UPI app' ? '+' : undefined} onClick={() => chooseApp(name)}><PaymentAppIcon name={name} />{name}</button>)}
        </div>
        <button type="button" className="phonepe-test-link" onClick={() => resetAttempt('Payment cancelled. No payment app was opened.')}>Cancel payment</button>
      </div>}

      {checking && attempt && <div className="phonepe-test-section">
        <div className="phonepe-test-status-card phonepe-test-status-pending" role="status" aria-live="polite">
          <div className="phonepe-test-status-top">
            <span className="phonepe-test-ring" aria-hidden="true"><span className="phonepe-test-ring-spin" /></span>
            <div className="phonepe-test-status-heading">
              <strong>Payment Pending</strong>
              <span>{planTitle(attempt.plan.heading)}</span>
            </div>
            <span className="phonepe-test-badge phonepe-test-badge-pending">PENDING</span>
          </div>
          <p className="phonepe-test-status-amount">{rupees(attempt.amount)}</p>
          <p className="phonepe-test-status-message">Complete the payment in your UPI app. We are waiting for confirmation.</p>
          {(app || !live) && <p className="phonepe-test-status-app">{!live ? `Paying with ${app} (simulated)` : `Paying with ${app}`}</p>}
          <p className="phonepe-test-auto"><span className="phonepe-test-pulse" aria-hidden="true" />Checking payment status automatically</p>
          {networkIssue && <p className="phonepe-test-notice phonepe-test-notice-warn">Connection problem. Still checking the same payment…</p>}
        </div>
        {live && !ios && <button type="button" className="phonepe-test-disclosure-row" onClick={() => openPayment(attempt)}>
          <span>Show payment apps again</span><RefreshCw aria-hidden="true" /></button>}
        {live && ios && attempt.intentString && <div className={`phonepe-test-fallback${appsOpen ? ' is-open' : ''}`}>
          <button type="button" className="phonepe-test-disclosure-row" aria-expanded={appsOpen} aria-controls={appsId} onClick={() => setAppsOpen(open => !open)}>
            <span>App did not open? Choose another app</span><ChevronDown aria-hidden="true" /></button>
          <div id={appsId}>{iosAppButtons(attempt, !appsOpen)}</div>
        </div>}
      </div>}

      {final && attempt && <div className={`phonepe-test-status-card phonepe-test-status-${phase === 'unknown' ? 'pending' : statusTone}`} role="status">
        <div className="phonepe-test-status-top">
          <span className="phonepe-test-ring" aria-hidden="true">{phase === 'success' ? <CheckCircle2 /> : phase === 'failed' ? <XCircle /> : <HelpCircle />}</span>
          <div className="phonepe-test-status-heading">
            <strong>{phase === 'success' ? `Payment Successful${live ? '' : ' (simulated)'}` : phase === 'failed' ? `Payment Failed${live ? '' : ' (simulated)'}` : 'Payment status could not be confirmed'}</strong>
            <span>{planTitle(attempt.plan.heading)}</span>
          </div>
          <span className={`phonepe-test-badge phonepe-test-badge-${statusTone}`}>{status}</span>
        </div>
        <p className="phonepe-test-status-amount">{rupees(attempt.amount)}</p>
        {resultMessage && <p className="phonepe-test-status-message">{resultMessage}</p>}
        {phase !== 'success' && <button type="button" className="phonepe-test-link phonepe-test-retry" onClick={() => { setSelectedPlan(''); resetAttempt(); }}>Choose another plan</button>}
      </div>}

      {/* Payment Details: status, transaction ID and merchant order ID only. */}
      {attempt && phase !== 'plans' && phase !== 'generating' && <section className="phonepe-test-debug" aria-label="Payment Details" hidden={!lastResponse && !checking && !final}>
        <h4>Payment Details</h4>
        <dl className="phonepe-test-debug-grid">
          <div className="phonepe-test-id-row"><dt>Payment Status</dt><dd><span className={`phonepe-test-badge phonepe-test-badge-${statusTone}`}>{status}</span></dd></div>
          {idRow('transaction', 'Transaction ID', attempt.transactionId)}
          {idRow('order', 'Merchant Order ID', attempt.merchantOrderId)}
        </dl>
      </section>}
    </ActionPopup>

    {!live && phase === 'ready' && attempt && <ActionPopup title="Payment request ready" className="phonepe-test-confirm"
      onCancel={() => resetAttempt('Payment cancelled. No payment app was opened.')}
      footer={<><button type="button" className="btn-secondary" data-initial-focus onClick={() => resetAttempt('Payment cancelled. No payment app was opened.')}>Cancel</button>
        <button type="button" className="btn-primary-add phonepe-test-primary" onClick={() => setPhase('chooser')}>OK</button></>}>
      <p className="action-popup-question">Payment request is ready. Continue to choose your payment app?</p>
    </ActionPopup>}
  </>;
}
