import type { Firestore } from 'firebase-admin/firestore';
export declare function readComboDetails(db: Firestore, outletId: string, productId: string, profileId: string | null, assigned: (profile: Record<string, unknown>) => string[]): Promise<{
    documentId: string;
    name: string;
    recipeId: string;
    revision: string;
    items: {
        productId: string;
        name: string;
        available: boolean;
        quantity: number;
        price: number;
        unitId: number;
        unitName: string;
    }[];
}>;
export declare function updateComboDetails(db: Firestore, outletId: string, productId: string, profileId: string | null, assigned: (profile: Record<string, unknown>) => string[], input: unknown): Promise<{
    revision: string;
}>;
//# sourceMappingURL=comboDetails.d.ts.map