import { type Firestore } from 'firebase-admin/firestore';
export declare const INTERNAL_ACCESS_EMAIL = "datta@sensible.biz";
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
    profileDocId?: never;
} | {
    outletId: string;
    profileDocId: string;
    alreadyRemoved: boolean;
}>;
export declare function lookupMobileAccess(db: Firestore, profileId: string | null, assigned: (profile: Record<string, unknown>) => string[], raw: unknown): Promise<{
    accounts: ({
        profileDocId: string;
        name: string;
        mobile: string;
        email: string;
        role: string;
        active: boolean;
    } & {
        outletIds: string[];
    })[];
    outlets: {
        id: string;
        name: string;
        branch: string;
        country: string;
        address: string;
        phone: string;
        gstNo: string;
        fssaiNo: string;
        businessId: string;
        dealerCode: string;
        active: boolean;
        renewalDate: number | null;
        selfHasAccess: boolean;
        users: {
            profileDocId: string;
            name: string;
            mobile: string;
            email: string;
            role: string;
            active: boolean;
        }[];
    }[];
    truncated: boolean;
}>;
//# sourceMappingURL=outletAccessAdmin.d.ts.map