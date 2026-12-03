import { type Firestore } from 'firebase-admin/firestore';
export declare const INTERNAL_ACCESS_EMAIL = "ssensibleconnect@gmail.com";
export declare function isOutletAccessAdmin(profile: Record<string, unknown> | undefined): boolean;
export declare function mobileVariants(input: string): string[];
export declare function lookupOutletAccess(db: Firestore, profileId: string | null, assigned: (profile: Record<string, unknown>) => string[], raw: unknown): Promise<{
    outlets: {
        id: string;
        name: string;
        branch: string;
        active: boolean;
        selfHasAccess: boolean;
    }[];
    accounts: {
        profileDocId: string;
        name: string;
        role: string;
        active: boolean;
        outletCount: number;
        hasAccessTo: string[];
    }[];
}>;
export declare function grantOutletAccess(db: Firestore, profileId: string | null, assigned: (profile: Record<string, unknown>) => string[], raw: unknown, log?: (entry: Record<string, unknown>) => void): Promise<{
    outletId: string;
    profileDocId: string;
    self: boolean;
    alreadyHadAccess: boolean;
}>;
export declare function removeOutletAccess(db: Firestore, profileId: string | null, assigned: (profile: Record<string, unknown>) => string[], raw: unknown, log?: (entry: Record<string, unknown>) => void): Promise<{
    outletId: string;
    alreadyRemoved: boolean;
}>;
//# sourceMappingURL=outletAccessAdmin.d.ts.map