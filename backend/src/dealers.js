const text = (value) => typeof value === 'string' ? value.trim() : '';
// Matching ignores surrounding spaces and letter case; stored codes are never rewritten.
export const normalizeDealerCode = (value) => text(value).toUpperCase();
// Only active, not-deleted dealers are usable. When several records share a code,
// the first active one wins, so inactive/deleted duplicates never shadow it.
export function buildDealerDirectory(records) {
    const directory = new Map();
    for (const record of records) {
        if (record.isActive !== true || record.isDeleted === true)
            continue;
        const key = normalizeDealerCode(record.dealerCode);
        if (!key || directory.has(key))
            continue;
        // Only these three fields ever leave the server.
        directory.set(key, { name: text(record.dealerName), mobile: text(record.mobile), code: text(record.dealerCode) });
    }
    return directory;
}
export function dealerForCode(directory, dealerCode) {
    const key = normalizeDealerCode(dealerCode);
    return key ? directory.get(key) ?? null : null;
}
const DEALER_FIELDS = ['dealerName', 'mobile', 'dealerCode', 'isActive', 'isDeleted'];
// About 10 minutes between reads of the ~small DEALERS collection; concurrent callers
// share one read. A failed read never throws: it keeps the last good copy (or an empty
// one) and retries after a short delay, so outlet listing always continues to work.
export function createDealerCache(ttlMs = 10 * 60 * 1000, retryMs = 60 * 1000, now = () => Date.now()) {
    let cached = null;
    let pending = null;
    return {
        async read(db) {
            if (cached && cached.expiresAt > now())
                return cached.directory;
            if (pending)
                return pending;
            pending = (async () => {
                try {
                    const snapshot = await db.collection('DEALERS').select(...DEALER_FIELDS).get();
                    const directory = buildDealerDirectory(snapshot.docs.map(doc => doc.data()));
                    cached = { directory, expiresAt: now() + ttlMs };
                    return directory;
                }
                catch (error) {
                    console.error('Loading dealer details failed; outlets are listed without them.', error instanceof Error ? error.message : error);
                    const directory = cached?.directory ?? new Map();
                    cached = { directory, expiresAt: now() + retryMs };
                    return directory;
                }
                finally {
                    pending = null;
                }
            })();
            return pending;
        },
    };
}
//# sourceMappingURL=dealers.js.map