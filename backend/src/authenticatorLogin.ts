import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Firestore, QueryDocumentSnapshot } from 'firebase-admin/firestore';
import { z } from 'zod';
import { INTERNAL_ACCESS_EMAIL, isOutletAccessAdmin } from './outletAccessAdmin.js';
import { sameLoginEmail } from './loginEmailMatch.js';

// Microsoft Authenticator (TOTP) sign-in for ONE hardcoded account only. It is not a general
// two-factor system. Every other account keeps the existing Email + Quick PIN login.
//
// Server-only settings (never sent to the browser, never logged):
//   AUTHENTICATOR_LOGIN_ENABLED=true   turns the feature on; any other value leaves it off
//   AUTHENTICATOR_TOTP_SECRET=<Base32> the setup key entered in Microsoft Authenticator
//
// Read-only: profiles and outlets are only read. Nothing is written to Firestore.
export const AUTHENTICATOR_EMAIL = INTERNAL_ACCESS_EMAIL;

export const normalizeLoginEmail = (value: unknown) => typeof value === 'string' ? value.trim().toLowerCase() : '';
export const isAuthenticatorEmail = (value: unknown) => normalizeLoginEmail(value) === AUTHENTICATOR_EMAIL;
export const authenticatorLoginEnabled = (env: NodeJS.ProcessEnv = process.env) => env.AUTHENTICATOR_LOGIN_ENABLED === 'true';

export class AuthenticatorLoginError extends Error {
  readonly status: number;
  readonly code: string | undefined;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const STEP_SECONDS = 30;
const DIGITS = 6;
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

// The one normalized form of the secret, shared by login verification and the setup QR code.
// Returns null for anything that is not a usable Base32 key (at least 80 bits), so callers fail closed.
export function canonicalBase32Secret(value: string | undefined): string | null {
  const cleaned = (value ?? '').replace(/[\s=-]/g, '').toUpperCase();
  return cleaned.length >= 16 && /^[A-Z2-7]+$/.test(cleaned) ? cleaned : null;
}

export function decodeBase32Secret(value: string | undefined): Buffer | null {
  const cleaned = canonicalBase32Secret(value);
  if (!cleaned) return null;
  const bytes: number[] = [];
  let buffer = 0, bits = 0;
  for (const character of cleaned) {
    buffer = (buffer << 5) | BASE32.indexOf(character);
    bits += 5;
    if (bits >= 8) {
      bytes.push((buffer >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

// RFC 4226 HOTP / RFC 6238 TOTP with HMAC-SHA1, six digits.
export function totpCode(key: Buffer, counter: number): string {
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(counter));
  const hmac = createHmac('sha1', key).update(message).digest();
  const offset = hmac[hmac.length - 1]! & 0x0f;
  const value = (hmac.readUInt32BE(offset) & 0x7fffffff) % 10 ** DIGITS;
  return String(value).padStart(DIGITS, '0');
}

// Accepts the previous, current and next 30-second step. Every candidate is compared in
// constant time. Returns the matching step counter, or null.
export function verifyTotp(key: Buffer, code: string, now = Date.now()): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const current = Math.floor(now / 1000 / STEP_SECONDS);
  const submitted = Buffer.from(code);
  let matched: number | null = null;
  for (const counter of [current - 1, current, current + 1]) {
    if (timingSafeEqual(Buffer.from(totpCode(key, counter)), submitted) && matched === null) matched = counter;
  }
  return matched;
}

// In-memory only (per server instance; resets on restart and is not shared between
// serverless instances). Not a global rate limit or global replay protection.
const MAX_FAILURES = 5;
const FAILURE_WINDOW_MS = 5 * 60_000;
let failures: { count: number; expires: number } | null = null;
const usedSteps = new Map<number, number>();

export function resetAuthenticatorMemory() {
  failures = null;
  usedSteps.clear();
}

const requestSchema = z.object({
  email: z.string().trim().max(320),
  code: z.string().trim(),
  terminal: z.string().trim().max(100).optional(),
});

export interface AuthenticatorLoginResult {
  document: QueryDocumentSnapshot;
  email: string;
  terminal: string;
}

// Validates the request and the code, then applies the existing account checks: active
// profile, the existing Outlet Access permission (isOutletAccessAdmin) and outlet eligibility.
export async function authenticateWithAuthenticator(db: () => Firestore, raw: unknown,
  assigned: (profile: Record<string, unknown>) => string[],
  options: { env?: NodeJS.ProcessEnv; now?: number; ensureFirebase?: () => void } = {}): Promise<AuthenticatorLoginResult> {
  const env = options.env ?? process.env;
  const now = options.now ?? Date.now();
  if (!authenticatorLoginEnabled(env)) throw new AuthenticatorLoginError(404, 'Authenticator sign-in is not available.');

  const parsed = requestSchema.safeParse(raw);
  if (!parsed.success) throw new AuthenticatorLoginError(400, 'Enter your email address and the 6-digit authenticator code.');
  if (!isAuthenticatorEmail(parsed.data.email)) {
    throw new AuthenticatorLoginError(403, 'Authenticator sign-in is not available for this account. Sign in with your Quick PIN.');
  }
  const code = parsed.data.code;
  if (!/^\d{6}$/.test(code)) throw new AuthenticatorLoginError(400, 'Enter the 6-digit code from Microsoft Authenticator.');

  const key = decodeBase32Secret(env.AUTHENTICATOR_TOTP_SECRET);
  if (!key) throw new AuthenticatorLoginError(503, 'Authenticator sign-in is not configured on the server. Contact your administrator.');

  if (failures && failures.expires <= now) failures = null;
  for (const [step, expires] of usedSteps) if (expires <= now) usedSteps.delete(step);
  if (failures && failures.count >= MAX_FAILURES) {
    throw new AuthenticatorLoginError(429, 'Too many incorrect codes. Please try again in five minutes.');
  }

  const step = verifyTotp(key, code, now);
  if (step === null || usedSteps.has(step)) {
    failures = { count: (failures?.count ?? 0) + 1, expires: failures?.expires ?? now + FAILURE_WINDOW_MS };
    throw new AuthenticatorLoginError(401, step === null
      ? 'Invalid or expired authenticator code. Enter the current code from Microsoft Authenticator.'
      : 'This authenticator code was already used. Wait for the next code and try again.');
  }
  // A code is single-use on this instance for as long as it could still be accepted.
  usedSteps.set(step, now + 3 * STEP_SECONDS * 1000);
  failures = null;

  options.ensureFirebase?.();
  const firestore = db();
  // Same read-only lookup as the Quick PIN login (Firestore equality is case-sensitive).
  const snapshot = await firestore.collection('USER_PROFILE').get();
  const matches = snapshot.docs.filter(candidate => sameLoginEmail(candidate.data().email, AUTHENTICATOR_EMAIL));
  const active = matches.filter(candidate => candidate.data().active === true);
  if (active.length === 0) throw new AuthenticatorLoginError(403, 'This user account is inactive');

  // The existing Outlet Access rule stays authoritative; it is not changed here.
  const permitted = active.filter(candidate => isOutletAccessAdmin(candidate.data()));
  if (permitted.length === 0) {
    throw new AuthenticatorLoginError(403, 'This account does not have Outlet Access permission.', 'OUTLET_ACCESS_REQUIRED');
  }

  // Same outlet eligibility and ranking as the Quick PIN login: at least one existing
  // outlet, most existing outlets wins. (All candidates here are admins.)
  const ranked = (await Promise.all(permitted.map(async candidate => {
    const outletIds = assigned(candidate.data());
    const outlets = outletIds.length ? await firestore.getAll(...outletIds.map(outletId => firestore.collection('OUTLET').doc(outletId))) : [];
    return { candidate, outlets: outlets.filter(outlet => outlet.exists).length };
  }))).filter(entry => entry.outlets > 0);
  const document = ranked.reduce<(typeof ranked)[number] | undefined>((best, entry) => !best || entry.outlets > best.outlets ? entry : best, undefined)?.candidate;
  if (!document) {
    throw new AuthenticatorLoginError(403, 'No outlet is linked to this email. Sign in with the email registered for your outlet, or contact your administrator.', 'NO_OUTLET_FOR_EMAIL');
  }

  return { document, email: parsed.data.email.trim(), terminal: parsed.data.terminal || 'POS Workspace' };
}
