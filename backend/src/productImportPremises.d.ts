import type { ImportDocument } from './productImportValidation.js';
export declare function planImportPremises(outletId: string, profileId: string, names: string[], existing: {
    id: string;
    fields: Record<string, unknown>;
}[], documents: ImportDocument[]): {
    id: string;
    fields: Record<string, unknown>;
}[];
export declare function withStoredPremisesNames(names: string[], existing: {
    fields: Record<string, unknown>;
}[], documents: ImportDocument[]): ImportDocument[] | {
    fields: {
        priceTable: string;
    };
    rowNumber: number;
    sourceIdentity?: string;
}[];
//# sourceMappingURL=productImportPremises.d.ts.map