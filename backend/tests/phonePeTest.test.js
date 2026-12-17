import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import { activePlans, createPhonePeTestRouter, findIntent, genericUpiIntent, liveState, newTransactionId } from '../src/phonePeTest.js';
// Mocked records and a mocked PhonePe Cloud Function only; no live Firebase, no external requests.
const PROVIDER = 'https://provider.test/Phonepe-PayAPI';
const profiles = {
    owner: { active: true, outlets: ['shop'], mobile: '+91 98200 00001', id: 'firebase-uid-1' },
    nomobile: { active: true, outlets: ['shop'], mobile: '' },
};
const devices = [
    { id: 'doc-b', data: { deviceId: 'zz-inactive', active: false, outletId: 'shop' } },
    { id: 'doc-a', data: { deviceId: 'bb-active', active: true, outletId: 'shop' } },
    { id: 'doc-c', data: { deviceId: 'aa-active', active: true, outletId: 'shop' } },
];
// OUTLET records by ID (read-only); tests set a dealerCode here.
const outletRecords = {};
const writes = [];
const db = {
    collection(name) {
        return {
            doc: (id) => ({ get: async () => ({ data: () => (name === 'USER_PROFILE' ? profiles[id] : name === 'OUTLET' ? outletRecords[id] : undefined) }), set: async () => { writes.push(name); }, update: async () => { writes.push(name); } }),
            where: (_field, _op, value) => ({ select: () => ({ get: async () => ({
                        docs: (name === 'DEVICE' ? devices : []).filter(device => device.data.outletId === value).map(device => ({ id: device.id, data: () => device.data }))
                    }) }) }),
        };
    },
};
const providerCalls = [];
let statusReplies = [];
let linkReply = { status: 200, body: {} };
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input, init) => {
    const url = String(input);
    if (!url.startsWith(PROVIDER))
        return realFetch(input, init);
    providerCalls.push({ url, body: JSON.parse(String(init?.body)) });
    const reply = url.endsWith('/status') ? statusReplies.shift() ?? { status: 200, body: {} } : linkReply;
    return new Response(JSON.stringify(reply.body), { status: reply.status, headers: { 'Content-Type': 'application/json' } });
});
async function server() {
    const app = express();
    app.use(express.json());
    const tokens = { 'token-owner': 'owner', 'token-nomobile': 'nomobile' };
    app.use('/api/phonepe-test', createPhonePeTestRouter({
        readToken: req => { const id = tokens[String(req.headers.authorization).replace('Bearer ', '')]; return id ? { profileDocId: id } : null; },
        db: () => db, assigned: profile => (Array.isArray(profile.outlets) ? profile.outlets : []), secret: 'test-secret'
    }));
    const listener = app.listen(0);
    await new Promise(resolve => listener.once('listening', resolve));
    const base = `http://127.0.0.1:${listener.address().port}/api/phonepe-test/shop`;
    const call = (path, body, token = 'token-owner') => realFetch(`${base}${path}`, { method: body ? 'POST' : 'GET',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : null })
        .then(async (response) => ({ status: response.status, body: await response.json() }));
    return { call, close: () => new Promise(resolve => listener.close(resolve)) };
}
test('live mode sends the documented requests and maps payment states', async () => {
    process.env.PHONEPE_TEST_MODE = 'live';
    process.env.PHONEPE_PAY_API_BASE = PROVIDER;
    const { call, close } = await server();
    try {
        const plans = await call('/plans');
        assert.equal(plans.body.simulated, false);
        linkReply = { status: 200, body: { success: true, code: 'SUCCESS', data: { transactionId: 'x', intentUrl: 'intent://pay?pa=merchant@ybl&am=3000&tr=x#Intent;scheme=upi;package=com.phonepe.app;end' } } };
        const link = await call('/payment-link', { planId: 'silver' });
        assert.equal(link.status, 200);
        assert.equal(link.body.data.intentString, 'upi://pay?pa=merchant@ybl&am=3000&tr=x');
        const sent = providerCalls.at(-1);
        assert.equal(sent.url, `${PROVIDER}/offline/paymentLink`);
        const transactionId = sent.body.transactionId;
        assert.match(transactionId, /^\d{16}$/);
        assert.deepEqual(sent.body, { merchantId: 'SENSIBLECONNECTUATV1', transactionId, merchantOrderId: transactionId, amount: 300000,
            storeId: 'TESTSTORE1', terminalId: 'testterminal1', intentExpiryInSeconds: 1800, solutionType: 'PAY_LINK', customerPhoneNumber: '9820000001' });
        assert.equal(link.body.data.transactionId, transactionId);
        statusReplies = [
            { status: 200, body: { success: true, code: 'PAYMENT_PENDING', data: { paymentState: 'PENDING' } } },
            { status: 500, body: { message: 'boom' } },
            { status: 200, body: { success: true, code: 'PAYMENT_SUCCESS', message: 'Your payment is successful.', data: { paymentState: 'COMPLETED' } } },
        ];
        const pending = await call('/payment-status', { attempt: link.body.attempt });
        assert.equal(pending.body.data.paymentState, 'PENDING');
        assert.deepEqual(providerCalls.at(-1), { url: `${PROVIDER}/offline/paymentLink/status`, body: { merchantId: 'SENSIBLECONNECTUATV1', transactionId,
                amount: 300000, outletId: 'shop', userId: 'firebase-uid-1', serial: 'aa-active', duration: '180' } });
        const outage = await call('/payment-status', { attempt: link.body.attempt });
        assert.equal(outage.status, 502, 'provider outage is temporary for the client');
        const done = await call('/payment-status', { attempt: link.body.attempt });
        assert.equal(done.body.data.paymentState, 'COMPLETED');
        assert.equal(done.body.data.transactionId, transactionId);
        // Gold plan: amount in paise (₹5,800 -> 580000), duration in days.
        const goldLink = await call('/payment-link', { planId: 'gold' });
        assert.equal(providerCalls.at(-1).body.amount, 580000);
        assert.equal(goldLink.body.data.amount, 5800, 'client still gets rupees');
        // Provider error or missing link: no attempt is returned.
        linkReply = { status: 200, body: { success: false, code: 'BAD_REQUEST', message: 'Invalid merchant' } };
        const bad = await call('/payment-link', { planId: 'silver' });
        assert.equal(bad.status, 502);
        assert.equal(bad.body.message, 'Invalid merchant');
        assert.equal(bad.body.attempt, undefined);
        linkReply = { status: 200, body: { success: true, data: {} } };
        assert.equal((await call('/payment-link', { planId: 'silver' })).status, 502);
        const before = providerCalls.length;
        const noMobile = await call('/payment-link', { planId: 'silver' }, 'token-nomobile');
        assert.equal(noMobile.status, 400);
        assert.equal(providerCalls.length, before, 'no provider call without a mobile number');
        const forged = await call('/payment-status', { attempt: 'not-a-token' });
        assert.equal(forged.status, 400);
        assert.deepEqual(writes, [], 'this server never writes to Firestore');
    }
    finally {
        await close();
        delete process.env.PHONEPE_TEST_MODE;
        delete process.env.PHONEPE_PAY_API_BASE;
    }
});
test('simulation mode stays offline', async () => {
    const { call, close } = await server();
    try {
        const before = providerCalls.length;
        const link = await call('/payment-link', { planId: 'silver', outcome: 'success' });
        assert.equal(link.body.simulated, true);
        for (let i = 0; i < 3; i++)
            await call('/payment-status', { attempt: link.body.attempt });
        assert.equal(providerCalls.length, before);
    }
    finally {
        await close();
    }
});
test('status mapping only treats explicit payment success as success', () => {
    assert.equal(liveState({ code: 'PAYMENT_SUCCESS', data: { paymentState: 'COMPLETED' } }).paymentState, 'COMPLETED');
    assert.equal(liveState({ code: 'SUCCESS' }).paymentState, 'PENDING');
    assert.equal(liveState({ code: 'PAYMENT_ERROR', data: { paymentState: 'FAILED' } }).paymentState, 'FAILED');
    assert.equal(liveState({ code: 'PAYMENT_PENDING' }).paymentState, 'PENDING');
    assert.equal(liveState({ code: 'PAYMENT_DECLINED' }).paymentState, 'FAILED');
    assert.equal(liveState(null).paymentState, 'PENDING');
    assert.deepEqual(findIntent({ data: { paymentLink: 'https://pay.example/x', nested: [{ intent: 'upi://pay?pa=a@b' }] } }), { intentString: 'upi://pay?pa=a@b', paymentLink: 'https://pay.example/x' });
    assert.notEqual(newTransactionId(), newTransactionId(1));
    // No default app: every app-bound intent becomes a generic upi://pay URI (Android shows all UPI apps).
    const q = 'pa=merchant@ybl&pn=Sensible&am=3000&tr=1796296988977123&cu=INR';
    assert.equal(genericUpiIntent(`upi://pay?${q}`), `upi://pay?${q}`);
    assert.equal(genericUpiIntent(`intent://pay?${q}#Intent;scheme=upi;package=com.phonepe.app;end`), `upi://pay?${q}`);
    assert.equal(genericUpiIntent(`phonepe://pay?${q}`), `upi://pay?${q}`);
    assert.equal(genericUpiIntent(`ppe://pay?${q}`), `upi://pay?${q}`);
    assert.equal(genericUpiIntent(`tez://upi/pay?${q}`), `upi://pay?${q}`);
    assert.equal(genericUpiIntent('upi://pay?pn=NoPayee'), null);
    assert.equal(genericUpiIntent(`https://pay.example/?${q}`), null);
    assert.equal(genericUpiIntent('intent://scan#Intent;scheme=zxing;package=com.google.zxing;end'), null);
    assert.deepEqual(findIntent({ data: { intentUrl: `intent://pay?${q}#Intent;scheme=upi;package=com.phonepe.app;end` } }), { intentString: `upi://pay?${q}`, paymentLink: null });
});
test('local-only ₹1 override applies only to the 180-day plan, only locally, and never changes the configured amount', async () => {
    const amounts = (env) => activePlans(env).map(plan => `${plan.id}:${plan.no_of_days}:${plan.amount}`).join('|');
    assert.equal(amounts({}), 'silver:180:3000|gold:365:5800', 'no override: configured amounts');
    assert.equal(amounts({ PHONEPE_LOCAL_SILVER_RUPEES: '1' }), 'silver:180:1|gold:365:5800', 'local override: only the 180-day plan is ₹1');
    assert.equal(amounts({ PHONEPE_LOCAL_SILVER_RUPEES: '1', VERCEL: '1' }), 'silver:180:3000|gold:365:5800', 'ignored on Vercel');
    assert.equal(amounts({ PHONEPE_LOCAL_SILVER_RUPEES: '1', VERCEL_ENV: 'preview' }), 'silver:180:3000|gold:365:5800', 'ignored on Vercel preview');
    assert.equal(amounts({ PHONEPE_LOCAL_SILVER_RUPEES: '1', NODE_ENV: 'production' }), 'silver:180:3000|gold:365:5800', 'ignored in production mode');
    for (const value of ['100', '0', 'true', ''])
        assert.equal(amounts({ PHONEPE_LOCAL_SILVER_RUPEES: value }), 'silver:180:3000|gold:365:5800', `ignored for "${value}"`);
    assert.equal(amounts({}), 'silver:180:3000|gold:365:5800', 'configured amount unchanged after overrides');
    // UI list and payment-link request use the same ₹1 (rupees, shown to the client; sent to PhonePe as 100 paise). Mocked provider only.
    process.env.PHONEPE_LOCAL_SILVER_RUPEES = '1';
    const { call, close } = await server();
    try {
        const plans = await call('/plans');
        assert.deepEqual(plans.body.data.map((plan) => [plan.id, plan.amount]), [['silver', 1], ['gold', 5800]]);
        const simulated = await call('/payment-link', { planId: 'silver', outcome: 'success' });
        assert.equal(simulated.body.data.amount, 1);
        assert.match(simulated.body.data.intentString, /[?&]am=1&/);
        process.env.PHONEPE_TEST_MODE = 'live';
        process.env.PHONEPE_PAY_API_BASE = PROVIDER;
        linkReply = { status: 200, body: { success: true, data: { intentUrl: 'upi://pay?pa=merchant@ybl&am=1&tr=x' } } };
        const before = providerCalls.length;
        const silver = await call('/payment-link', { planId: 'silver' });
        const gold = await call('/payment-link', { planId: 'gold' });
        assert.equal(silver.body.data.amount, 1);
        assert.equal(providerCalls[before].body.amount, 100, 'mocked payment-link request sends 100 paise (₹1) for the 180-day plan');
        assert.equal(providerCalls[before + 1].body.amount, 580000, '1-year plan unchanged (₹5,800 in paise)');
        assert.equal(gold.body.data.amount, 5800);
        assert.deepEqual(writes, [], 'no Firestore writes');
    }
    finally {
        await close();
        delete process.env.PHONEPE_LOCAL_SILVER_RUPEES;
        delete process.env.PHONEPE_TEST_MODE;
        delete process.env.PHONEPE_PAY_API_BASE;
    }
});
test('outlets under a dealer (any dealerCode) get no plans and no payment link; others are unaffected', async () => {
    const { call, close } = await server();
    try {
        outletRecords.shop = { dealerCode: '  SENBIZ ' };
        const before = providerCalls.length;
        const plans = await call('/plans');
        assert.equal(plans.status, 403);
        assert.match(plans.body.message, /dealer/i);
        const link = await call('/payment-link', { planId: 'silver', outcome: 'success' });
        assert.equal(link.status, 403);
        assert.equal(providerCalls.length, before, 'no provider call for a dealer outlet');
        outletRecords.shop = { dealerCode: '   ' };
        assert.equal((await call('/plans')).status, 200, 'blank dealer code is not a dealer');
        delete outletRecords.shop;
        assert.equal((await call('/plans')).status, 200, 'no dealer code: plans as before');
        assert.deepEqual(writes, [], 'no Firestore writes');
    }
    finally {
        delete outletRecords.shop;
        await close();
    }
});
//# sourceMappingURL=phonePeTest.test.js.map