import type { Firestore } from 'firebase-admin/firestore';
export interface DealerInfo {
    name: string;
    mobile: string;
    code: string;
}
export type DealerDirectory = Map<string, DealerInfo>;
export declare const normalizeDealerCode: (value: unknown) => string;
export declare function buildDealerDirectory(records: Record<string, unknown>[]): DealerDirectory;
export declare function dealerForCode(directory: DealerDirectory, dealerCode: unknown): DealerInfo | null;
export declare function createDealerCache(ttlMs?: number, retryMs?: number, now?: () => number): {
    read(db: Firestore): Promise<DealerDirectory>;
};
//# sourceMappingURL=dealers.d.ts.map