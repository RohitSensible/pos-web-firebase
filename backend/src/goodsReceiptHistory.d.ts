import { type Firestore } from 'firebase-admin/firestore';
export declare function loadGoodsReceiptHistory(db: Firestore, outletId: string, profileId: string | null, assigned: (profile: Record<string, unknown>) => string[], input: {
    from?: unknown;
    to?: unknown;
    cursor?: unknown;
    limit?: unknown;
}): Promise<{
    receipts: {
        documentId: string;
        fields: FirebaseFirestore.DocumentData;
    }[];
    nextCursor: string | null;
}>;
//# sourceMappingURL=goodsReceiptHistory.d.ts.map