import assert from 'node:assert/strict';
import test from 'node:test';
import type { Firestore } from 'firebase-admin/firestore';
import { buildDealerDirectory, createDealerCache, dealerForCode, normalizeDealerCode } from '../src/dealers.js';

// Mocked DEALERS records only; no live Firebase.
const dealer = (overrides: Record<string, unknown> = {}) => ({ dealerName: 'Test Dealer', mobile: '+91 90000 00000', dealerCode: 'SENBIZ',
  isActive: true, isDeleted: false, gst: 'GST-SECRET', userProfileId: 'profile-secret', outletId: 'outlet-secret', id: 'doc-secret', ...overrides });

// A read-only fake: it has no set/update/delete/add, so any write attempt throws.
function fakeDb(records: Record<string, unknown>[], options: { fail?: boolean } = {}) {
  const calls = { collection: [] as string[], select: [] as string[][], get: 0 };
  const get = async () => {
    calls.get++;
    if (options.fail) throw new Error('unavailable');
    return { docs: records.map(data => ({ data: () => data })) };
  };
  const select = (...fields: string[]) => { calls.select.push(fields); return { get }; };
  const collection = (name: string) => { calls.collection.push(name); return { select }; };
  const db = { collection } as unknown as Firestore;
  return { db, calls };
}

test('matches outlet dealer codes ignoring spaces and letter case, returning only name, mobile and code', () => {
  const directory = buildDealerDirectory([dealer({ dealerCode: ' SenBiz ', dealerName: ' Test Dealer ' })]);
  assert.equal(normalizeDealerCode('  senbiz '), 'SENBIZ');
  assert.deepEqual(dealerForCode(directory, 'senbiz'), { name: 'Test Dealer', mobile: '+91 90000 00000', code: 'SenBiz' });
  assert.deepEqual(dealerForCode(directory, ' SENBIZ '), dealerForCode(directory, 'senbiz'));
  assert.deepEqual(Object.keys(dealerForCode(directory, 'SENBIZ')!).sort(), ['code', 'mobile', 'name'], 'gst, userProfileId, outletId and id are never exposed');
});
test('missing dealer records, empty codes and non-text codes return null', () => {
  const directory = buildDealerDirectory([dealer()]);
  for (const code of ['UNKNOWN', '', '   ', null, undefined, 42]) assert.equal(dealerForCode(directory, code), null, String(code));
});
test('inactive and deleted dealers are not used; an active duplicate is preferred', () => {
  assert.equal(dealerForCode(buildDealerDirectory([dealer({ isActive: false })]), 'SENBIZ'), null);
  assert.equal(dealerForCode(buildDealerDirectory([dealer({ isDeleted: true })]), 'SENBIZ'), null);
  const directory = buildDealerDirectory([dealer({ isActive: false, dealerName: 'Old' }), dealer({ isDeleted: true, dealerName: 'Deleted' }),
    dealer({ dealerName: 'Current', dealerCode: 'senbiz' })]);
  assert.equal(dealerForCode(directory, 'SENBIZ')!.name, 'Current');
  const twoActive = buildDealerDirectory([dealer({ dealerName: 'First' }), dealer({ dealerName: 'Second' })]);
  assert.equal(dealerForCode(twoActive, 'SENBIZ')!.name, 'First', 'Two active duplicates resolve deterministically');
});
test('the cache reads DEALERS once per interval, shares concurrent reads and selects only display fields', async () => {
  let clock = 1_000; const { db, calls } = fakeDb([dealer()]);
  const cache = createDealerCache(10 * 60 * 1000, 60 * 1000, () => clock);
  const [first, second] = await Promise.all([cache.read(db), cache.read(db)]);
  assert.equal(calls.get, 1, 'Concurrent callers share one read'); assert.equal(first, second);
  assert.deepEqual(calls.collection, ['DEALERS']);
  assert.deepEqual(calls.select[0], ['dealerName', 'mobile', 'dealerCode', 'isActive', 'isDeleted']);
  clock += 9 * 60 * 1000; await cache.read(db); assert.equal(calls.get, 1, 'Served from memory within 10 minutes');
  clock += 2 * 60 * 1000; await cache.read(db); assert.equal(calls.get, 2, 'Refreshed after about 10 minutes');
});
test('a failed read never throws: it returns the last good copy (or an empty one) and retries later', async () => {
  let clock = 0; const records = [dealer()]; let fail = false;
  const db = { collection: () => ({ select: () => ({ get: async () => { if (fail) throw new Error('unavailable'); return { docs: records.map(data => ({ data: () => data })) }; } }) }) } as unknown as Firestore;
  const cache = createDealerCache(1000, 100, () => clock);
  assert.equal(dealerForCode(await cache.read(db), 'SENBIZ')!.name, 'Test Dealer');
  fail = true; clock += 2000;
  assert.equal(dealerForCode(await cache.read(db), 'SENBIZ')!.name, 'Test Dealer', 'Stale copy is kept when a refresh fails');
  const empty = createDealerCache(1000, 100, () => clock);
  assert.equal((await empty.read(fakeDb([], { fail: true }).db)).size, 0, 'First-load failure yields an empty directory, not an error');
});
