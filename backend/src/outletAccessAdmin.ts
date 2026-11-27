import { FieldValue, type Firestore } from 'firebase-admin/firestore';
import { z } from 'zod';
import { ProductCreationError } from './productCreation.js';
import { verifyProfileQuickPin } from './quickPin.js';

// Internal-team tool to add or remove an existing outlet from the signed-in account,
// or add one to another account. No outlet or device records are changed.
//
// Allowed only for an ACTIVE profile whose stored email is the internal address AND
// whose role is admin. This is re-checked from Firestore on every request, so the
// browser can never enable it for anyone else.
export const INTERNAL_ACCESS_EMAIL = 'ssensibleconnect@gmail.com';

const text = (value: unknown) => typeof value === 'string' ? value.trim() : '';
export function isOutletAccessAdmin(profile: Record<string, unknown> | undefined): boolean {
  return !!profile && profile.active === true && text(profile.email).toLowerCase() === INTERNAL_ACCESS_EMAIL
    && text(profile.roll).toLowerCase() === 'admin';
}

const documentId = z.string().trim().min(1).max(200).refine(value => !value.includes('/') && value !== '.' && value !== '..');
const lookupSchema = z.object({ deviceId: documentId, mobile: z.string().trim().max(30).optional() }).strict();
const grantSchema = z.object({ outletId: documentId, target: z.union([z.literal('self'), documentId]), quickPin: z.string().regex(/^\d{4,6}$/).optional() }).strict();
const removeSchema = z.object({ outletId: documentId }).strict();

// Numbers are stored as "+91XXXXXXXXXX" or as 10 digits; match either spelling.
export function mobileVariants(input: string): string[] {
  const digits = input.replace(/\D/g, '');
  if (digits.length < 8 || digits.length > 15) throw new ProductCreationError(400, 'Enter a valid mobile number.');
  const local = digits.length === 12 && digits.startsWith('91') ? digits.slice(2) : digits.length === 11 && digits.startsWith('0') ? digits.slice(1) : digits;
  return local.length === 10 ? [`+91${local}`, local, `91${local}`] : [`+${digits}`, digits];
}

const denied = () => new ProductCreationError(403, 'This option is not available for your account.');
const assignedTo = (profile: Record<string, unknown>, assigned: (profile: Record<string, unknown>) => string[], outletId: string) => assigned(profile).includes(outletId);

// Read-only: finds the outlet(s) a device is registered to (existing root DEVICE collection,
// matched on its deviceId field or document ID) and the accounts registered with a mobile
// number. Only the device's outletId is read; emails and PINs are never returned.
export async function lookupOutletAccess(db: Firestore, profileId: string | null,
  assigned: (profile: Record<string, unknown>) => string[], raw: unknown) {
  if (!profileId) throw new ProductCreationError(401, 'Your session has expired. Please sign in again.');
  const parsed = lookupSchema.safeParse(raw);
  if (!parsed.success) throw new ProductCreationError(400, 'Enter a valid device ID.');
  const caller = (await db.collection('USER_PROFILE').doc(profileId).get()).data();
  if (!isOutletAccessAdmin(caller)) throw denied();
  const typed = parsed.data.deviceId, spellings = [...new Set([typed, typed.toLowerCase()])];
  const [byField, ...byDocument] = await Promise.all([
    db.collection('DEVICE').where('deviceId', 'in', spellings).select('outletId').get(),
    ...spellings.map(id => db.collection('DEVICE').doc(id).get()),
  ]);
  const outletIds = [...new Set([...byField.docs, ...byDocument.filter(document => document.exists)]
    .map(document => text(document.get('outletId'))).filter(id => id && !id.includes('/')))];
  if (outletIds.length === 0) throw new ProductCreationError(404, 'No outlet is registered with this device ID.');
  const own = new Set(assigned(caller!));
  const outlets = (await db.getAll(...outletIds.map(id => db.collection('OUTLET').doc(id)))).filter(outlet => outlet.exists).map(outlet => ({
    id: outlet.id, name: text(outlet.get('name')) || 'Unnamed outlet', branch: text(outlet.get('branch')), active: outlet.get('active') === true, selfHasAccess: own.has(outlet.id) }));
  if (outlets.length === 0) throw new ProductCreationError(404, 'The outlet for this device no longer exists.');
  const shownIds = new Set(outlets.map(outlet => outlet.id));
  const accounts = parsed.data.mobile ? (await db.collection('USER_PROFILE').where('mobile', 'in', mobileVariants(parsed.data.mobile)).get())
    .docs.map(document => {
      const profile = document.data(), assignedIds = assigned(profile);
      return { profileDocId: document.id, name: text(profile.name) || 'Unnamed account', role: text(profile.roll) || 'user', active: profile.active === true,
        outletCount: assignedIds.length, hasAccessTo: assignedIds.filter(id => shownIds.has(id)) };
    }) : [];
  return { outlets, accounts };
}

// Adds one outlet ID to one account's `outlets` list.
export async function grantOutletAccess(db: Firestore, profileId: string | null,
  assigned: (profile: Record<string, unknown>) => string[], raw: unknown, log: (entry: Record<string, unknown>) => void = entry => console.info('Outlet access granted', JSON.stringify(entry))) {
  if (!profileId) throw new ProductCreationError(401, 'Your session has expired. Please sign in again.');
  const parsed = grantSchema.safeParse(raw);
  if (!parsed.success) throw new ProductCreationError(400, 'Enter a valid outlet and account.');
  const { outletId, quickPin } = parsed.data;
  const targetId = parsed.data.target === 'self' ? profileId : parsed.data.target;
  const callerRef = db.collection('USER_PROFILE').doc(profileId), targetRef = db.collection('USER_PROFILE').doc(targetId);
  const result = await db.runTransaction(async transaction => {
    const self = targetId === profileId;
    const snapshots = await transaction.getAll(callerRef, db.collection('OUTLET').doc(outletId), ...(self ? [] : [targetRef]));
    const callerSnapshot = snapshots[0], outletSnapshot = snapshots[1], targetSnapshot = self ? snapshots[0] : snapshots[2];
    const caller = callerSnapshot!.data();
    if (!isOutletAccessAdmin(caller)) throw denied();
    if (quickPin) verifyProfileQuickPin(profileId, caller!, quickPin);
    if (!outletSnapshot!.exists) throw new ProductCreationError(404, 'No outlet exists with this ID.');
    const target = targetSnapshot!.data();
    if (!targetSnapshot!.exists || !target) throw new ProductCreationError(404, 'This account no longer exists.');
    if (target.active !== true) throw new ProductCreationError(409, 'This account is inactive. Access was not given.');
    if (assignedTo(target, assigned, outletId)) return { changed: false };
    // Existing lists get the ID appended; a missing/null list becomes a one-item list.
    transaction.update(targetRef, { outlets: Array.isArray(target.outlets) ? FieldValue.arrayUnion(outletId) : [outletId] });
    return { changed: true };
  });
  if (result.changed) log({ action: targetId === profileId ? 'take' : 'give', byProfile: profileId, toProfile: targetId, outletId, at: new Date().toISOString() });
  return { outletId, profileDocId: targetId, self: targetId === profileId, alreadyHadAccess: !result.changed };
}

export async function removeOutletAccess(db: Firestore, profileId: string | null,
  assigned: (profile: Record<string, unknown>) => string[], raw: unknown,
  log: (entry: Record<string, unknown>) => void = entry => console.info('Outlet access removed', JSON.stringify(entry))) {
  if (!profileId) throw new ProductCreationError(401, 'Your session has expired. Please sign in again.');
  const parsed = removeSchema.safeParse(raw);
  if (!parsed.success) throw new ProductCreationError(400, 'Enter a valid outlet ID.');
  const { outletId } = parsed.data;
  const callerRef = db.collection('USER_PROFILE').doc(profileId);
  const outletRef = db.collection('OUTLET').doc(outletId);
  const result = await db.runTransaction(async transaction => {
    const [callerSnapshot, outletSnapshot] = await transaction.getAll(callerRef, outletRef);
    const caller = callerSnapshot!.data();
    if (!isOutletAccessAdmin(caller)) throw denied();
    if (!outletSnapshot!.exists) throw new ProductCreationError(404, 'No outlet exists with this ID.');

    const assignedIds = [...new Set(assigned(caller!))];
    if (!assignedIds.includes(outletId)) return { changed: false };

    const remainingIds = assignedIds.filter(id => id !== outletId && !id.includes('/') && id !== '.' && id !== '..');
    const remainingOutlets = remainingIds.length
      ? await transaction.getAll(...remainingIds.map(id => db.collection('OUTLET').doc(id)))
      : [];
    if (!remainingOutlets.some(outlet => outlet.exists)) {
      throw new ProductCreationError(409, 'At least one outlet must remain assigned so this account can sign in.');
    }

    const updates: Record<string, unknown> = {};
    for (const field of ['outlets', 'outletList'] as const) {
      const value = caller![field];
      if (Array.isArray(value) && value.includes(outletId)) updates[field] = value.filter(id => id !== outletId);
    }
    if (caller!.outletId === outletId) updates.outletId = FieldValue.delete();
    if (Object.keys(updates).length) transaction.update(callerRef, updates);
    return { changed: true };
  });
  if (result.changed) log({ action: 'remove', byProfile: profileId, outletId, at: new Date().toISOString() });
  return { outletId, alreadyRemoved: !result.changed };
}
