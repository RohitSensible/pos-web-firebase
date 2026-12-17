// TEMPORARY PhonePe payment-flow TEST routes.
//
// PHONEPE_TEST_MODE selects the behaviour (any other value is refused):
//   simulate (default) - never calls PhonePe, makes no external requests, fake intent string and status.
//   live               - calls the existing Sensible PhonePe Cloud Functions (Phonepe-PayAPI):
//                          POST {base}/offline/paymentLink         -> generates the payment link / UPI intent
//                          POST {base}/offline/paymentLink/status  -> payment status (and, per the API flow,
//                                                                     the Cloud Function updates the subscription
//                                                                     after a successful payment)
//                        This server never writes to Firestore itself in either mode.
// - Firestore access here is read-only: USER_PROFILE (outlet authorization, mobile, user ID) and,
//   in live mode, the outlet's DEVICE records (first device ID is sent as `serial`).
// - Mounted under /api/phonepe-test (not /api/outlets/) so the web-usage middleware,
//   whose read-write check can update usage records on POST, is not involved.
// - Plans are a fixture of the supplied plan data. The real Firestore structure of
//   /SUBSCRIPTION/annual_subscription is not yet verified, so it is not read.
// - Live request values (confirmed): `amount` is sent to PhonePe in PAISE (plan rupees × 100, so ₹3,000 -> 300000);
//   plans, attempt claims and every response to the client stay in rupees,
//   `duration` is the plan's no_of_days, `serial` is the outlet's first device ID.
import { randomInt, randomUUID } from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import type { Firestore } from 'firebase-admin/firestore';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { ProductCreationError, requireProductOutlet } from './productCreation.js';

interface SimulatedPlan {
  id: string; amount: number; heading: string; isActive: boolean; message: string[]; no_of_days: number; plan: string;
}

// Supplied plan data (field names as supplied: amount, heading, isActive, message, no_of_days, plan).
const SIMULATED_PLANS: readonly SimulatedPlan[] = [
  { id: 'silver', amount: 3000, heading: 'Silver Subscription 6 Month ₹ :', isActive: true, no_of_days: 180, plan: '6 Month Subscription',
    message: ['In this package you will get a 6 Month subscription for mobile app & Point of Sale device', 'On-site service not included in this offer'] },
  { id: 'gold', amount: 5800, heading: 'Gold Subscription 1 Year ₹ :', isActive: true, no_of_days: 365, plan: 'Subscription & Service',
    message: ['In this package you will get a 1 year subscription as well as service', 'On-site service subject to availability in your city'] },
];

// LOCAL TESTING ONLY: with PHONEPE_LOCAL_SILVER_RUPEES=1 in the git-ignored backend/.env, the 180-day plan is shown and
// requested at ₹1 (amounts are rupees, as above). Never applies on Vercel (VERCEL / VERCEL_ENV set) or with
// NODE_ENV=production, and only the exact value "1" is accepted. SIMULATED_PLANS itself is never changed.
export function activePlans(env: NodeJS.ProcessEnv = process.env): SimulatedPlan[] {
  const active = SIMULATED_PLANS.filter(plan => plan.isActive === true);
  const deployed = Boolean(env.VERCEL || env.VERCEL_ENV) || env.NODE_ENV === 'production';
  if (deployed || env.PHONEPE_LOCAL_SILVER_RUPEES?.trim() !== '1') return active;
  return active.map(plan => plan.no_of_days === 180 ? { ...plan, amount: 1 } : plan);
}

// PhonePe takes amounts in paise; plans and the client use rupees. Converted only when calling the provider.
export const toPaise = (rupees: number) => Math.round(rupees * 100);

const OUTCOMES = ['success', 'failed', 'unknown', 'timeout'] as const;
type SimulatedOutcome = typeof OUTCOMES[number];
const PENDING_CHECKS = 2;
const ATTEMPT_LIFETIME_SECONDS = 30 * 60;
const INTENT_EXPIRY_SECONDS = 1800;
const PROVIDER_TIMEOUT_MS = 15000;

const linkSchema = z.object({ planId: z.string().trim().min(1).max(40), outcome: z.enum(OUTCOMES).optional() }).strict();
const statusSchema = z.object({ attempt: z.string().min(1).max(4000) }).strict();

interface AttemptClaims {
  kind: 'phonepe-simulation'; transactionId: string; merchantOrderId: string; planId: string; amount: number;
  duration: number; outletId: string; profileDocId: string; outcome: SimulatedOutcome;
}
interface LiveAttemptClaims {
  kind: 'phonepe-live'; transactionId: string; merchantOrderId: string; planId: string; amount: number;
  duration: number; outletId: string; profileDocId: string; userId: string; serial: string;
}

// Status-check counts per simulated transaction (memory only; never persisted).
const statusChecks = new Map<string, { count: number; expires: number }>();
function nextCheck(transactionId: string): number {
  const now = Date.now();
  for (const [key, entry] of statusChecks) if (entry.expires < now) statusChecks.delete(key);
  const entry = statusChecks.get(transactionId) ?? { count: 0, expires: now + ATTEMPT_LIFETIME_SECONDS * 1000 };
  entry.count += 1;
  statusChecks.set(transactionId, entry);
  return entry.count;
}

export function phonePeTestMode(env: NodeJS.ProcessEnv = process.env): string {
  return env.PHONEPE_TEST_MODE?.trim().toLowerCase() || 'simulate';
}

// Live settings. Defaults are the UAT values from the supplied API document.
export function phonePeLiveConfig(env: NodeJS.ProcessEnv = process.env) {
  return {
    baseUrl: (env.PHONEPE_PAY_API_BASE?.trim() || 'https://asia-south1-sconnect-pos.cloudfunctions.net/Phonepe-PayAPI').replace(/\/+$/, ''),
    merchantId: env.PHONEPE_MERCHANT_ID?.trim() || 'SENSIBLECONNECTUATV1',
    storeId: env.PHONEPE_STORE_ID?.trim() || 'TESTSTORE1',
    terminalId: env.PHONEPE_TERMINAL_ID?.trim() || 'testterminal1',
  };
}

// Unique per attempt, digits only (same shape as the documented example, e.g. 1796296988977).
export function newTransactionId(now = Date.now()): string {
  return `${now}${String(randomInt(0, 1000)).padStart(3, '0')}`;
}

// No default app: whatever intent the provider returns is turned into a generic `upi://pay?...` URI with
// no target app. Opening that URI makes Android show every installed UPI app so the user chooses one.
// App-bound forms are converted, keeping the payment parameters unchanged (same query string):
//   intent://pay?...#Intent;scheme=upi;package=com.phonepe.app;end  -> upi://pay?...
//   phonepe://pay?... / ppe://pay?... / tez://upi/pay?... (any non-web scheme with pa=) -> upi://pay?...
// Returns null when the value is not a UPI payment request (no payee address `pa`).
export function genericUpiIntent(raw: string): string | null {
  const value = raw.trim();
  let query: string;
  if (/^intent:\/\//i.test(value)) {
    const [target = '', fragment = ''] = value.slice('intent://'.length).split('#Intent;');
    const scheme = /(?:^|;)scheme=([^;]+)/i.exec(fragment)?.[1]?.toLowerCase();
    if (scheme && scheme !== 'upi' && !/[?&]pa=/i.test(target)) return null;
    const start = target.indexOf('?');
    query = start >= 0 ? target.slice(start + 1) : '';
  } else {
    const match = /^([a-z][a-z0-9+.-]*):\/\/[^?#]*\?([^#]*)/i.exec(value);
    if (!match || /^(https?|ftp|file|data|javascript)$/i.test(match[1]!)) return null;
    query = match[2]!;
  }
  const payee = new URLSearchParams(query).get('pa');
  return payee && payee.trim() ? `upi://pay?${query}` : null;
}

// The provider response shape is not documented: find the UPI intent anywhere in it (converted to the
// generic chooser form above), and an https payment link under a link/url/intent-like key as a fallback.
export function findIntent(value: unknown, depth = 0): { intentString: string | null; paymentLink: string | null } {
  let intentString: string | null = null;
  let paymentLink: string | null = null;
  const visit = (node: unknown, key: string, level: number) => {
    if (level > 6 || (intentString && paymentLink)) return;
    if (typeof node === 'string') {
      const text = node.trim();
      if (/^https:\/\//i.test(text)) { if (!paymentLink && /link|url|intent|redirect/i.test(key)) paymentLink = text; }
      else if (!intentString) intentString = genericUpiIntent(text);
      return;
    }
    if (Array.isArray(node)) { node.forEach(item => visit(item, key, level + 1)); return; }
    if (node && typeof node === 'object') for (const [childKey, child] of Object.entries(node)) visit(child, childKey, level + 1);
  };
  visit(value, '', depth);
  return { intentString, paymentLink };
}

const text = (value: unknown) => typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : '';

// Maps the provider's status response to COMPLETED / FAILED / PENDING. Only an explicit payment
// success counts as success; a bare API-level "SUCCESS" code does not. Anything unrecognised stays
// PENDING so checking continues (the client stops after its own time limit).
export function liveState(body: unknown): { paymentState: 'COMPLETED' | 'FAILED' | 'PENDING'; providerCode: string; providerMessage: string } {
  const root = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const data = (root.data && typeof root.data === 'object' ? root.data : {}) as Record<string, unknown>;
  const state = (text(data.paymentState) || text(data.state) || text(data.status) || text(root.paymentState) || text(root.state)).toUpperCase();
  const code = (text(root.code) || text(data.code) || text(data.responseCode) || text(data.payResponseCode)).toUpperCase();
  const providerMessage = text(root.message) || text(data.message);
  const success = new Set(['COMPLETED', 'PAYMENT_SUCCESS']);
  const failed = new Set(['FAILED', 'FAILURE', 'PAYMENT_ERROR', 'PAYMENT_FAILED', 'PAYMENT_DECLINED', 'DECLINED', 'CANCELLED', 'PAYMENT_CANCELLED',
    'EXPIRED', 'TIMED_OUT', 'TRANSACTION_EXPIRED']);
  let paymentState: 'COMPLETED' | 'FAILED' | 'PENDING' = 'PENDING';
  if (state) paymentState = success.has(state) ? 'COMPLETED' : failed.has(state) ? 'FAILED' : 'PENDING';
  else if (success.has(code)) paymentState = 'COMPLETED';
  else if (failed.has(code)) paymentState = 'FAILED';
  return { paymentState, providerCode: state || code, providerMessage };
}

async function callProvider(url: string, payload: Record<string, unknown>): Promise<{ status: number; body: unknown }> {
  const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(payload), signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS) });
  const raw = await response.text();
  let body: unknown = null;
  try { body = raw ? JSON.parse(raw) : null; } catch { body = { message: raw.slice(0, 300) }; }
  return { status: response.status, body };
}

export function createPhonePeTestRouter(deps: {
  readToken: (req: Request) => { profileDocId: string } | null;
  db: () => Firestore;
  assigned: (profile: Record<string, unknown>) => string[];
  secret: string;
}): Router {
  const router = Router();

  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    const mode = phonePeTestMode();
    if (mode !== 'simulate' && mode !== 'live') {
      res.status(503).json({ success: false, simulated: true, message: 'PhonePe testing is not configured on this server.' });
      return;
    }
    next();
  });

  // Read-only authorization: the signed session must be assigned to the requested outlet.
  async function authorize(req: Request): Promise<{ outletId: string; profileDocId: string; profile: Record<string, unknown> }> {
    const token = deps.readToken(req);
    if (!token) throw new ProductCreationError(401, 'Your session has expired. Please sign in again.');
    const parameter = req.params.outletId;
    const outletId = String(Array.isArray(parameter) ? parameter[0] ?? '' : parameter ?? '');
    if (!outletId || outletId.length > 200) throw new ProductCreationError(400, 'A valid outlet is required.');
    const profile = (await deps.db().collection('USER_PROFILE').doc(token.profileDocId).get()).data();
    requireProductOutlet(token.profileDocId, outletId, profile, deps.assigned);
    return { outletId, profileDocId: token.profileDocId, profile: profile ?? {} };
  }

  // Read-only: an outlet under a dealer (any non-empty OUTLET.dealerCode) renews through its dealer, so online
  // renewal (plans and new payment links) is refused. Status checks of an existing attempt are not blocked.
  async function requireSelfRenewal(outletId: string): Promise<void> {
    const outlet = (await deps.db().collection('OUTLET').doc(outletId).get()).data();
    if (text(outlet?.dealerCode)) throw new ProductCreationError(403, 'This outlet\'s subscription is renewed through your dealer. Please contact your dealer.');
  }

  // Read-only: the outlet's first device ID (active devices first, then by device ID), sent as `serial`.
  async function firstDeviceId(outletId: string): Promise<string> {
    const snapshot = await deps.db().collection('DEVICE').where('outletId', '==', outletId).select('deviceId', 'active', 'outletId').get();
    const devices = snapshot.docs.filter(doc => doc.data().outletId === outletId).map(doc => {
      const fields = doc.data();
      return { id: typeof fields.deviceId === 'string' && fields.deviceId.trim() ? fields.deviceId.trim() : doc.id, active: fields.active === true };
    }).sort((a, b) => Number(b.active) - Number(a.active) || a.id.localeCompare(b.id));
    return devices[0]?.id ?? '';
  }

  const live = () => phonePeTestMode() === 'live';
  const fail = (res: Response, error: unknown) => {
    res.status(error instanceof ProductCreationError ? error.status : 503).json({ success: false, simulated: !live(),
      message: error instanceof ProductCreationError ? error.message : live()
        ? 'Could not reach the payment service. Please try again.' : 'Simulation request failed. Nothing was changed.' });
  };

  router.get('/:outletId/plans', async (req, res) => {
    try {
      const { outletId } = await authorize(req);
      await requireSelfRenewal(outletId);
      res.json({ success: true, simulated: !live(), source: 'plan-fixture', data: activePlans() });
    } catch (error) { fail(res, error); }
  });

  // "Generate Payment Link". IDs are generated once per attempt, here, on the server.
  router.post('/:outletId/payment-link', async (req, res) => {
    try {
      const { outletId, profileDocId, profile } = await authorize(req);
      await requireSelfRenewal(outletId);
      const parsed = linkSchema.safeParse(req.body);
      if (!parsed.success) throw new ProductCreationError(400, 'Select a valid plan.');
      const plan = activePlans().find(candidate => candidate.id === parsed.data.planId);
      if (!plan) throw new ProductCreationError(400, 'Select an active plan.');

      if (live()) {
        const config = phonePeLiveConfig();
        const phone = text(profile.mobile).replace(/\D/g, '').slice(-10);
        if (phone.length !== 10) throw new ProductCreationError(400, 'Your account has no valid mobile number. Add one to pay online.');
        const serial = await firstDeviceId(outletId);
        const userId = text(profile.id) || profileDocId;
        const transactionId = newTransactionId();
        const merchantOrderId = transactionId;
        const provider = await callProvider(`${config.baseUrl}/offline/paymentLink`, {
          merchantId: config.merchantId, transactionId, merchantOrderId, amount: toPaise(plan.amount), storeId: config.storeId,
          terminalId: config.terminalId, intentExpiryInSeconds: INTENT_EXPIRY_SECONDS, solutionType: 'PAY_LINK', customerPhoneNumber: phone,
        });
        const body = (provider.body && typeof provider.body === 'object' ? provider.body : {}) as Record<string, unknown>;
        const { intentString, paymentLink } = findIntent(body);
        if (provider.status >= 400 || body.success === false || (!intentString && !paymentLink)) {
          res.status(502).json({ success: false, simulated: false, code: text(body.code),
            message: text(body.message) || 'The payment service did not return a payment link. Please try again.' });
          return;
        }
        const claims: LiveAttemptClaims = { kind: 'phonepe-live', transactionId, merchantOrderId, planId: plan.id, amount: plan.amount,
          duration: plan.no_of_days, outletId, profileDocId, userId, serial };
        const attempt = jwt.sign(claims, deps.secret, { expiresIn: ATTEMPT_LIFETIME_SECONDS });
        res.json({ success: true, simulated: false, code: text(body.code) || 'SUCCESS', message: text(body.message) || 'Payment request created.',
          data: { transactionId, merchantOrderId, amount: plan.amount, intentString, paymentLink }, attempt });
        return;
      }

      const transactionId = `SIMTXN${randomUUID().replace(/-/g, '').slice(0, 24).toUpperCase()}`;
      const merchantOrderId = `SIMORD${randomUUID().replace(/-/g, '').slice(0, 24).toUpperCase()}`;
      const claims: AttemptClaims = { kind: 'phonepe-simulation', transactionId, merchantOrderId, planId: plan.id, amount: plan.amount,
        duration: plan.no_of_days, outletId, profileDocId, outcome: parsed.data.outcome ?? 'success' };
      const attempt = jwt.sign(claims, deps.secret, { expiresIn: ATTEMPT_LIFETIME_SECONDS });
      // intentString-shaped value only; the payee address is deliberately invalid and the UI never launches it.
      const intentString = `upi://pay?pa=simulation.only@invalid&pn=SIMULATION&am=${plan.amount}&tr=${transactionId}&cu=INR`;
      res.json({ success: true, simulated: true, code: 'SUCCESS', message: 'Simulated payment request created.',
        data: { transactionId, merchantOrderId, amount: plan.amount, intentString, paymentLink: null }, attempt });
    } catch (error) { fail(res, error); }
  });

  // "Payment Status": always for the transaction signed into the attempt token.
  router.post('/:outletId/payment-status', async (req, res) => {
    try {
      const { outletId, profileDocId } = await authorize(req);
      const parsed = statusSchema.safeParse(req.body);
      if (!parsed.success) throw new ProductCreationError(400, 'A payment attempt is required.');
      let decoded: Record<string, unknown>;
      try {
        const value = jwt.verify(parsed.data.attempt, deps.secret);
        if (typeof value === 'string') throw new Error('invalid');
        decoded = value as Record<string, unknown>;
      } catch { throw new ProductCreationError(400, 'This payment attempt has expired. Start again.'); }
      if (decoded.outletId !== outletId || decoded.profileDocId !== profileDocId) throw new ProductCreationError(403, 'This payment attempt belongs to another session.');

      if (decoded.kind === 'phonepe-live') {
        if (!live()) throw new ProductCreationError(400, 'Live payments are not enabled on this server.');
        const claims = decoded as unknown as LiveAttemptClaims;
        const config = phonePeLiveConfig();
        let provider: { status: number; body: unknown };
        try {
          provider = await callProvider(`${config.baseUrl}/offline/paymentLink/status`, {
            merchantId: config.merchantId, transactionId: claims.transactionId, amount: toPaise(claims.amount), outletId: claims.outletId,
            userId: claims.userId, serial: claims.serial, duration: String(claims.duration),
          });
        } catch {
          res.status(502).json({ success: false, simulated: false, message: 'Could not reach the payment service. Still checking.' });
          return;
        }
        // Provider outage: temporary for the client (it retries the same transaction with backoff).
        if (provider.status >= 500 || provider.status === 429) {
          res.status(502).json({ success: false, simulated: false, message: 'The payment service is busy. Still checking.' });
          return;
        }
        const { paymentState, providerCode, providerMessage } = liveState(provider.body);
        res.json({ success: true, simulated: false, code: providerCode, message: providerMessage,
          data: { transactionId: claims.transactionId, amount: claims.amount, paymentState } });
        return;
      }

      if (decoded.kind !== 'phonepe-simulation') throw new ProductCreationError(400, 'This payment attempt has expired. Start again.');
      const claims = decoded as unknown as AttemptClaims;
      const check = nextCheck(claims.transactionId);
      const base = { transactionId: claims.transactionId, amount: claims.amount };
      if (check <= PENDING_CHECKS || claims.outcome === 'timeout') {
        res.json({ success: true, simulated: true, code: 'PAYMENT_PENDING', message: 'Simulated: your request is in pending state.',
          data: { ...base, paymentState: 'PENDING', payResponseCode: 'SUCCESS' } });
      } else if (claims.outcome === 'success') {
        res.json({ success: true, simulated: true, code: 'PAYMENT_SUCCESS', message: 'Simulated: your payment is successful.',
          data: { ...base, paymentState: 'COMPLETED', payResponseCode: 'SUCCESS' } });
      } else if (claims.outcome === 'failed') {
        res.json({ success: true, simulated: true, code: 'SIMULATED_FAILURE', message: 'Simulated: payment failed.',
          data: { ...base, paymentState: 'SIMULATED_FAILED', payResponseCode: 'SIMULATED_FAILED' } });
      } else {
        res.json({ success: true, simulated: true, code: 'SIMULATED_UNKNOWN', message: 'Simulated: unrecognised payment state.',
          data: { ...base, paymentState: 'SIMULATED_UNKNOWN_STATE', payResponseCode: 'SIMULATED_UNKNOWN' } });
      }
    } catch (error) { fail(res, error); }
  });

  return router;
}
