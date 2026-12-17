import assert from 'node:assert/strict';
import test from 'node:test';
import type { Firestore } from 'firebase-admin/firestore';
import { grantOutletAccess, isOutletAccessAdmin, lookupOutletAccess, mobileVariants, removeOutletAccess, INTERNAL_ACCESS_EMAIL } from '../src/outletAccessAdmin.js';

// Mocked records only; no live Firebase. The fake records every write so tests can
// prove that only the target account's `outlets` list is ever touched.
const assigned = (profile: Record<string, unknown>) => [
  ...(Array.isArray(profile.outlets) ? profile.outlets : []),
  ...(Array.isArray(profile.outletList) ? profile.outletList : []),
  profile.outletId,
]
  .filter((value): value is string => typeof value === 'string' && value.length > 0);
function fixture() {
  const profiles = new Map<string, Record<string, unknown>>([
    ['admin', { active: true, email: INTERNAL_ACCESS_EMAIL, roll: 'admin', quickPin: '4321', outlets: ['home'], mobile: '+919000000001', name: 'Internal Admin' }],
    ['staff', { active: true, email: INTERNAL_ACCESS_EMAIL, roll: 'user', quickPin: '4321', outlets: ['home'] }],
    ['customer-admin', { active: true, email: 'owner@example.com', roll: 'admin', quickPin: '4321', outlets: ['home'] }],
    ['plus', { active: true, email: 'a@example.com', roll: 'admin', quickPin: '1111', outlets: ['other'], mobile: '+919000000002', name: 'Plus Format' }],
    ['plain', { active: true, email: '', roll: 'user', quickPin: '1111', outlets: null, outletId: '', mobile: '9000000002', name: 'Plain Format' }],
    ['inactive', { active: false, email: '', roll: 'user', quickPin: '1111', outlets: [], mobile: '9000000003', name: 'Inactive' }],
  ]);
  const outlets = new Map<string, Record<string, unknown>>([['home', { name: 'Home', branch: 'Pune', active: true }], ['target', { name: 'Target', branch: 'Mumbai', active: true }],
    ['target-2', { name: 'Target Snacks Center', branch: 'Pune', active: false }]]);
  // Device records also hold a PIN and location; the lookup may only read outletId.
  const devices = new Map<string, Record<string, unknown>>([['doc-1', { deviceId: 'abc123', outletId: 'target', quickPin: '9999' }],
    ['doc-2', { deviceId: 'abc123', outletId: 'target-2', quickPin: '9999' }], ['rawdevice', { outletId: 'home', quickPin: '9999' }], ['orphan', { deviceId: 'orphan', outletId: 'deleted-outlet' }]]);
  const writes: { path: string; data: Record<string, unknown> }[] = [];
  const snapshot = (collection: string, id: string) => { const data = (collection === 'OUTLET' ? outlets : collection === 'DEVICE' ? devices : profiles).get(id);
    return { id, exists: !!data, data: () => data, get: (field: string) => data?.[field] }; };
  const ref = (collection: string, id: string) => ({ collection, id, get: async () => snapshot(collection, id) });
  const db = {
    collection: (name: string) => ({ doc: (id: string) => ref(name, id),
      where: (field: string, op: string, values: string[]) => { assert.equal(op, 'in');
        if (name === 'DEVICE') { assert.equal(field, 'deviceId');
          return { select: (...fields: string[]) => { assert.deepEqual(fields, ['outletId']);
            return { get: async () => ({ docs: [...devices].filter(([, device]) => values.includes(String(device.deviceId))).map(([id]) => snapshot('DEVICE', id)) }) }; } }; }
        assert.equal(name, 'USER_PROFILE'); assert.equal(field, 'mobile');
        return { get: async () => ({ docs: [...profiles].filter(([, profile]) => values.includes(String(profile.mobile))).map(([id]) => snapshot('USER_PROFILE', id)) }) }; } }),
    getAll: async (...refs: { collection: string; id: string }[]) => refs.map(item => snapshot(item.collection, item.id)),
    runTransaction: async (run: (transaction: unknown) => unknown) => run({
      getAll: async (...refs: { collection: string; id: string }[]) => refs.map(item => snapshot(item.collection, item.id)),
      update: (item: { collection: string; id: string }, data: Record<string, unknown>) => { writes.push({ path: `${item.collection}/${item.id}`, data }); },
    }),
  } as unknown as Firestore;
  return { db, profiles, writes, log: [] as Record<string, unknown>[] };
}
const status = async (work: Promise<unknown>) => work.then(() => 200, error => (error as { status?: number }).status ?? 500);

test('only an active admin profile with the internal email qualifies', () => {
  assert.equal(isOutletAccessAdmin({ active: true, email: ' Datta@Sensible.biz ', roll: 'Admin' }), true);
  for (const profile of [undefined, { active: false, email: INTERNAL_ACCESS_EMAIL, roll: 'admin' }, { active: true, email: INTERNAL_ACCESS_EMAIL, roll: 'user' },
    { active: true, email: 'owner@example.com', roll: 'admin' }, { active: true, email: 'ssensibleconnect@gmail.com', roll: 'admin' }, { active: true, email: '', roll: 'admin' }]) assert.equal(isOutletAccessAdmin(profile), false);
});
test('every other account is refused for lookup and grant, and nothing is written', async () => {
  for (const caller of ['staff', 'customer-admin', 'plus', 'missing']) {
    const f = fixture();
    assert.equal(await status(lookupOutletAccess(f.db, caller, assigned, { deviceId: 'abc123', mobile: '9000000002' })), 403);
    assert.equal(await status(grantOutletAccess(f.db, caller, assigned, { outletId: 'target', target: 'self' })), 403);
    assert.equal(await status(removeOutletAccess(f.db, caller, assigned, { outletId: 'home' })), 403);
    assert.deepEqual(f.writes, []);
  }
  assert.equal(await status(lookupOutletAccess(fixture().db, null, assigned, { deviceId: 'abc123' })), 401);
});
test('lookup finds the outlet(s) of a device ID, is read-only, and never returns emails or PINs', async () => {
  const f = fixture();
  assert.deepEqual(mobileVariants('+91 90000 00002'), ['+919000000002', '9000000002', '919000000002']);
  const found = await lookupOutletAccess(f.db, 'admin', assigned, { deviceId: ' ABC123 ', mobile: '90000 00002' });
  assert.deepEqual(found.outlets, [{ id: 'target', name: 'Target', branch: 'Mumbai', active: true, selfHasAccess: false },
    { id: 'target-2', name: 'Target Snacks Center', branch: 'Pune', active: false, selfHasAccess: false }], 'Every outlet registered for the device is listed');
  assert.deepEqual(found.accounts.map(account => account.profileDocId).sort(), ['plain', 'plus']);
  assert.ok(found.accounts.every(account => account.hasAccessTo.length === 0));
  for (const secret of ['example.com', '1111', '9999', 'quickPin']) assert.ok(!JSON.stringify(found).includes(secret));
  const byDocument = await lookupOutletAccess(f.db, 'admin', assigned, { deviceId: 'rawdevice' });
  assert.deepEqual(byDocument.outlets.map(outlet => [outlet.id, outlet.selfHasAccess]), [['home', true]], 'A device document ID also matches');
  assert.deepEqual(f.writes, []);
  assert.equal(await status(lookupOutletAccess(f.db, 'admin', assigned, { deviceId: 'unknown-device' })), 404);
  assert.equal(await status(lookupOutletAccess(f.db, 'admin', assigned, { deviceId: 'orphan' })), 404);
  assert.equal(await status(lookupOutletAccess(f.db, 'admin', assigned, { deviceId: '' })), 400);
  assert.equal(await status(lookupOutletAccess(f.db, 'admin', assigned, { deviceId: 'abc123', mobile: '12' })), 400);
});
test('take adds the outlet only to the signed-in account without requiring a Quick PIN', async () => {
  const f = fixture();
  assert.equal(await status(grantOutletAccess(f.db, 'admin', assigned, { outletId: 'target', target: 'self', quickPin: '0000' }, entry => f.log.push(entry))), 422);
  assert.deepEqual(f.writes, []);
  const result = await grantOutletAccess(f.db, 'admin', assigned, { outletId: 'target', target: 'self' }, entry => f.log.push(entry));
  assert.equal(result.self, true); assert.equal(result.alreadyHadAccess, false);
  const written = [...f.writes] as { path: string; data: Record<string, unknown> }[];
  assert.equal(written.length, 1); assert.equal(written[0]!.path, 'USER_PROFILE/admin'); assert.deepEqual(Object.keys(written[0]!.data), ['outlets']);
  assert.equal(f.log.length, 1); assert.equal(f.log[0]!.action, 'take'); assert.ok(!JSON.stringify(f.log).includes('4321'));
});
test('give adds the outlet only to the chosen account; null lists, inactive accounts, repeats and unknown IDs are safe', async () => {
  const f = fixture();
  const given = await grantOutletAccess(f.db, 'admin', assigned, { outletId: 'target', target: 'plain' }, entry => f.log.push(entry));
  assert.equal(given.alreadyHadAccess, false);
  assert.deepEqual(f.writes, [{ path: 'USER_PROFILE/plain', data: { outlets: ['target'] } }]);
  assert.equal(f.log[0]!.action, 'give');
  f.profiles.get('plus')!.outlets = ['other', 'target'];
  assert.equal((await grantOutletAccess(f.db, 'admin', assigned, { outletId: 'target', target: 'plus' })).alreadyHadAccess, true);
  assert.equal(await status(grantOutletAccess(f.db, 'admin', assigned, { outletId: 'target', target: 'inactive' })), 409);
  assert.equal(await status(grantOutletAccess(f.db, 'admin', assigned, { outletId: 'no-such-outlet', target: 'plus' })), 404);
  assert.equal(await status(grantOutletAccess(f.db, 'admin', assigned, { outletId: 'target', target: 'no-such-account' })), 404);
  assert.equal(await status(grantOutletAccess(f.db, 'admin', assigned, { outletId: 'target', target: 'plus', extra: true })), 400);
  assert.equal(f.writes.length, 1, 'Only the one successful grant wrote anything');
});

test('remove only clears the selected outlet from the signed-in internal account', async () => {
  const f = fixture();
  const admin = f.profiles.get('admin')!;
  admin.outlets = ['home', 'target', 'target'];
  admin.outletList = ['target', 'home'];
  admin.outletId = 'target';

  const result = await removeOutletAccess(f.db, 'admin', assigned, { outletId: 'target' }, entry => f.log.push(entry));
  assert.deepEqual(result, { outletId: 'target', alreadyRemoved: false });
  assert.equal(f.writes.length, 1);
  assert.equal(f.writes[0]!.path, 'USER_PROFILE/admin');
  assert.deepEqual(f.writes[0]!.data.outlets, ['home']);
  assert.deepEqual(f.writes[0]!.data.outletList, ['home']);
  assert.notEqual(f.writes[0]!.data.outletId, 'target');
  assert.deepEqual(f.log.map(entry => entry.action), ['remove']);
});

test('remove is idempotent and refuses removing the last existing outlet', async () => {
  const f = fixture();
  assert.deepEqual(await removeOutletAccess(f.db, 'admin', assigned, { outletId: 'target' }), { outletId: 'target', alreadyRemoved: true });
  assert.equal(await status(removeOutletAccess(f.db, 'admin', assigned, { outletId: 'home' })), 409);
  assert.equal(f.writes.length, 0);
});
