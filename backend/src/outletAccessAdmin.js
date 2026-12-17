import { FieldValue } from 'firebase-admin/firestore';
import { z } from 'zod';
import { ProductCreationError } from './productCreation.js';
import { verifyProfileQuickPin } from './quickPin.js';
// Internal-team tool to add or remove an existing outlet from the signed-in account,
// or add one to another account. No outlet or device records are changed.
//
// Allowed only for an ACTIVE profile whose stored email is the internal address AND
// whose role is admin. This is re-checked from Firestore on every request, so the
// browser can never enable it for anyone else.
export const INTERNAL_ACCESS_EMAIL = 'datta@sensible.biz';
const text = (value) => typeof value === 'string' ? value.trim() : '';
export function isOutletAccessAdmin(profile) {
    return !!profile && profile.active === true && text(profile.email).toLowerCase() === INTERNAL_ACCESS_EMAIL
        && text(profile.roll).toLowerCase() === 'admin';
}
const documentId = z.string().trim().min(1).max(200).refine(value => !value.includes('/') && value !== '.' && value !== '..');
const lookupSchema = z.object({ deviceId: documentId, mobile: z.string().trim().max(30).optional() }).strict();
const grantSchema = z.object({ outletId: documentId, target: z.union([z.literal('self'), documentId]), quickPin: z.string().regex(/^\d{4,6}$/).optional() }).strict();
const removeSchema = z.object({ outletId: documentId, target: documentId.optional() }).strict();
// Numbers are stored as "+91XXXXXXXXXX" or as 10 digits; match either spelling.
export function mobileVariants(input) {
    const digits = input.replace(/\D/g, '');
    if (digits.length < 8 || digits.length > 15)
        throw new ProductCreationError(400, 'Enter a valid mobile number.');
    const local = digits.length === 12 && digits.startsWith('91') ? digits.slice(2) : digits.length === 11 && digits.startsWith('0') ? digits.slice(1) : digits;
    return local.length === 10 ? [`+91${local}`, local, `91${local}`] : [`+${digits}`, digits];
}
const denied = () => new ProductCreationError(403, 'This option is not available for your account.');
const assignedTo = (profile, assigned, outletId) => assigned(profile).includes(outletId);
// Read-only: finds the outlet(s) a device is registered to (existing root DEVICE collection,
// matched on its deviceId field or document ID) and the accounts registered with a mobile
// number. Only the device's outletId is read; emails and PINs are never returned.
export async function lookupOutletAccess(db, profileId, assigned, raw) {
    if (!profileId)
        throw new ProductCreationError(401, 'Your session has expired. Please sign in again.');
    const parsed = lookupSchema.safeParse(raw);
    if (!parsed.success)
        throw new ProductCreationError(400, 'Enter a valid device ID.');
    const caller = (await db.collection('USER_PROFILE').doc(profileId).get()).data();
    if (!isOutletAccessAdmin(caller))
        throw denied();
    const outletIds = await deviceOutletIds(db, parsed.data.deviceId);
    if (outletIds.length === 0)
        throw new ProductCreationError(404, 'No outlet is registered with this device ID.');
    const own = new Set(assigned(caller));
    const outlets = (await db.getAll(...outletIds.map(id => db.collection('OUTLET').doc(id)))).filter(outlet => outlet.exists).map(outlet => ({
        id: outlet.id, name: text(outlet.get('name')) || 'Unnamed outlet', branch: text(outlet.get('branch')), active: outlet.get('active') === true, selfHasAccess: own.has(outlet.id)
    }));
    if (outlets.length === 0)
        throw new ProductCreationError(404, 'The outlet for this device no longer exists.');
    const shownIds = new Set(outlets.map(outlet => outlet.id));
    const accounts = parsed.data.mobile ? (await db.collection('USER_PROFILE').where('mobile', 'in', mobileVariants(parsed.data.mobile)).get())
        .docs.map(document => {
        const profile = document.data(), assignedIds = assigned(profile);
        return { profileDocId: document.id, name: text(profile.name) || 'Unnamed account', role: text(profile.roll) || 'user', active: profile.active === true,
            outletCount: assignedIds.length, hasAccessTo: assignedIds.filter(id => shownIds.has(id)) };
    }) : [];
    return { outlets, accounts };
}
// Read-only: outlet IDs a device is registered to (root DEVICE collection, by deviceId field or document ID).
async function deviceOutletIds(db, typed) {
    const spellings = [...new Set([typed, typed.toLowerCase()])];
    const [byField, ...byDocument] = await Promise.all([
        db.collection('DEVICE').where('deviceId', 'in', spellings).select('outletId').get(),
        ...spellings.map(id => db.collection('DEVICE').doc(id).get()),
    ]);
    return [...new Set([...byField.docs, ...byDocument.filter(document => document.exists)]
            .map(document => text(document.get('outletId'))).filter(id => id && !id.includes('/')))];
}
// Adds one outlet ID to one account's `outlets` list.
export async function grantOutletAccess(db, profileId, assigned, raw, log = entry => console.info('Outlet access granted', JSON.stringify(entry))) {
    if (!profileId)
        throw new ProductCreationError(401, 'Your session has expired. Please sign in again.');
    const parsed = grantSchema.safeParse(raw);
    if (!parsed.success)
        throw new ProductCreationError(400, 'Enter a valid outlet and account.');
    const { outletId, quickPin } = parsed.data;
    const targetId = parsed.data.target === 'self' ? profileId : parsed.data.target;
    const callerRef = db.collection('USER_PROFILE').doc(profileId), targetRef = db.collection('USER_PROFILE').doc(targetId);
    const result = await db.runTransaction(async (transaction) => {
        const self = targetId === profileId;
        const snapshots = await transaction.getAll(callerRef, db.collection('OUTLET').doc(outletId), ...(self ? [] : [targetRef]));
        const callerSnapshot = snapshots[0], outletSnapshot = snapshots[1], targetSnapshot = self ? snapshots[0] : snapshots[2];
        const caller = callerSnapshot.data();
        if (!isOutletAccessAdmin(caller))
            throw denied();
        if (quickPin)
            verifyProfileQuickPin(profileId, caller, quickPin);
        if (!outletSnapshot.exists)
            throw new ProductCreationError(404, 'No outlet exists with this ID.');
        const target = targetSnapshot.data();
        if (!targetSnapshot.exists || !target)
            throw new ProductCreationError(404, 'This account no longer exists.');
        if (target.active !== true)
            throw new ProductCreationError(409, 'This account is inactive. Access was not given.');
        if (assignedTo(target, assigned, outletId))
            return { changed: false };
        // Existing lists get the ID appended; a missing/null list becomes a one-item list.
        transaction.update(targetRef, { outlets: Array.isArray(target.outlets) ? FieldValue.arrayUnion(outletId) : [outletId] });
        return { changed: true };
    });
    if (result.changed)
        log({ action: targetId === profileId ? 'take' : 'give', byProfile: profileId, toProfile: targetId, outletId, at: new Date().toISOString() });
    return { outletId, profileDocId: targetId, self: targetId === profileId, alreadyHadAccess: !result.changed };
}
export async function removeOutletAccess(db, profileId, assigned, raw, log = entry => console.info('Outlet access removed', JSON.stringify(entry))) {
    if (!profileId)
        throw new ProductCreationError(401, 'Your session has expired. Please sign in again.');
    const parsed = removeSchema.safeParse(raw);
    if (!parsed.success)
        throw new ProductCreationError(400, 'Enter a valid outlet ID.');
    const { outletId } = parsed.data;
    // Without a target the signed-in admin's own account is changed (original behaviour).
    const targetId = parsed.data.target ?? profileId, self = targetId === profileId;
    const callerRef = db.collection('USER_PROFILE').doc(profileId);
    const targetRef = db.collection('USER_PROFILE').doc(targetId);
    const outletRef = db.collection('OUTLET').doc(outletId);
    const result = await db.runTransaction(async (transaction) => {
        const snapshots = await transaction.getAll(callerRef, outletRef, ...(self ? [] : [targetRef]));
        const callerSnapshot = snapshots[0], outletSnapshot = snapshots[1], targetSnapshot = self ? snapshots[0] : snapshots[2];
        const caller = callerSnapshot.data();
        if (!isOutletAccessAdmin(caller))
            throw denied();
        if (!outletSnapshot.exists)
            throw new ProductCreationError(404, 'No outlet exists with this ID.');
        const target = targetSnapshot.data();
        if (!targetSnapshot.exists || !target)
            throw new ProductCreationError(404, 'This account no longer exists.');
        const assignedIds = [...new Set(assigned(target))];
        if (!assignedIds.includes(outletId))
            return { changed: false };
        const remainingIds = assignedIds.filter(id => id !== outletId && !id.includes('/') && id !== '.' && id !== '..');
        const remainingOutlets = remainingIds.length
            ? await transaction.getAll(...remainingIds.map(id => db.collection('OUTLET').doc(id)))
            : [];
        if (!remainingOutlets.some(outlet => outlet.exists)) {
            throw new ProductCreationError(409, 'At least one outlet must remain assigned so this account can sign in.');
        }
        const updates = {};
        for (const field of ['outlets', 'outletList']) {
            const value = target[field];
            if (Array.isArray(value) && value.includes(outletId))
                updates[field] = value.filter(id => id !== outletId);
        }
        if (target.outletId === outletId)
            updates.outletId = FieldValue.delete();
        if (Object.keys(updates).length)
            transaction.update(targetRef, updates);
        return { changed: true };
    });
    if (result.changed)
        log({ action: 'remove', byProfile: profileId, ...(self ? {} : { fromProfile: targetId }), outletId, at: new Date().toISOString() });
    return self ? { outletId, alreadyRemoved: !result.changed } : { outletId, profileDocId: targetId, alreadyRemoved: !result.changed };
}
const mobileLookupSchema = z.union([
    z.object({ mobile: z.string().trim().min(1).max(30), accountsOnly: z.boolean().optional() }).strict(),
    z.object({ deviceId: documentId }).strict(),
]);
const MAX_LOOKUP_OUTLETS = 25;
const dateValue = (value) => typeof value === 'number' && Number.isFinite(value) ? value : null;
const accountSummary = (id, profile) => ({ profileDocId: id, name: text(profile.name) || 'Unnamed account',
    mobile: text(profile.mobile), email: text(profile.email), role: text(profile.roll) || 'user', active: profile.active === true });
// Read-only: the accounts registered with a mobile number, every outlet those accounts can open
// (full outlet details) and the other accounts that use each outlet. PINs and passwords are never read out.
export async function lookupMobileAccess(db, profileId, assigned, raw) {
    if (!profileId)
        throw new ProductCreationError(401, 'Your session has expired. Please sign in again.');
    const parsed = mobileLookupSchema.safeParse(raw);
    if (!parsed.success)
        throw new ProductCreationError(400, 'Enter a valid mobile number or device ID.');
    const request = parsed.data;
    const variants = 'mobile' in request ? mobileVariants(request.mobile) : [];
    const caller = (await db.collection('USER_PROFILE').doc(profileId).get()).data();
    if (!isOutletAccessAdmin(caller))
        throw denied();
    let accounts = [];
    let allIds;
    if ('mobile' in request) {
        const profiles = (await db.collection('USER_PROFILE').where('mobile', 'in', variants).get()).docs;
        if (profiles.length === 0)
            throw new ProductCreationError(404, 'No account is registered with this mobile number.');
        accounts = profiles.map(document => {
            const profile = document.data();
            return { ...accountSummary(document.id, profile), outletIds: assigned(profile).filter(id => !id.includes('/') && id !== '.' && id !== '..') };
        });
        if (request.accountsOnly) {
            // Profile preview before giving access: the names of the outlets each account already has.
            const ids = [...new Set(accounts.flatMap(account => account.outletIds))].slice(0, 50);
            const names = new Map((ids.length ? await db.getAll(...ids.map(id => db.collection('OUTLET').doc(id))) : [])
                .filter(outlet => outlet.exists).map(outlet => [outlet.id, { id: outlet.id, name: text(outlet.get('name')) || 'Unnamed outlet',
                    branch: text(outlet.get('branch')), active: outlet.get('active') === true }]));
            return { accounts: accounts.map(account => ({ ...account, outlets: account.outletIds.flatMap(id => names.get(id) ?? []) })), outlets: [], truncated: false };
        }
        allIds = [...new Set(accounts.flatMap(account => account.outletIds))];
    }
    else {
        // Device QR / ID: the outlet(s) that device is registered to; the outlet users are listed below.
        allIds = await deviceOutletIds(db, request.deviceId);
        if (allIds.length === 0)
            throw new ProductCreationError(404, 'No outlet is registered with this device ID.');
    }
    const ids = allIds.slice(0, MAX_LOOKUP_OUTLETS);
    const own = new Set(assigned(caller));
    const snapshots = ids.length ? await db.getAll(...ids.map(id => db.collection('OUTLET').doc(id))) : [];
    const outlets = await Promise.all(snapshots.filter(snapshot => snapshot.exists).map(async (snapshot) => {
        const outlet = snapshot.data() ?? {};
        const userFields = ['name', 'mobile', 'email', 'roll', 'active'];
        const [byOutlets, byList, byPrimary] = await Promise.all([
            db.collection('USER_PROFILE').where('outlets', 'array-contains', snapshot.id).select(...userFields).get(),
            db.collection('USER_PROFILE').where('outletList', 'array-contains', snapshot.id).select(...userFields).get(),
            db.collection('USER_PROFILE').where('outletId', '==', snapshot.id).select(...userFields).get(),
        ]);
        const users = new Map();
        for (const document of [...byOutlets.docs, ...byList.docs, ...byPrimary.docs])
            users.set(document.id, accountSummary(document.id, document.data()));
        return { id: snapshot.id, name: text(outlet.name) || 'Unnamed outlet', branch: text(outlet.branch), country: text(outlet.country),
            address: text(outlet.address), phone: text(outlet.phone) || text(outlet.mobile), gstNo: text(outlet.gstNo), fssaiNo: text(outlet.fssaiNo),
            businessId: text(outlet.businessId), dealerCode: text(outlet.dealerCode), active: outlet.active === true,
            renewalDate: dateValue(outlet.renewalDate), selfHasAccess: own.has(snapshot.id), users: [...users.values()] };
    }));
    return { accounts, outlets, truncated: allIds.length > ids.length };
}
//# sourceMappingURL=outletAccessAdmin.js.map