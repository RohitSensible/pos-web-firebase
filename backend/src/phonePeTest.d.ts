import { Router, type Request } from 'express';
import type { Firestore } from 'firebase-admin/firestore';
interface SimulatedPlan {
    id: string;
    amount: number;
    heading: string;
    isActive: boolean;
    message: string[];
    no_of_days: number;
    plan: string;
}
export declare function activePlans(env?: NodeJS.ProcessEnv): SimulatedPlan[];
export declare const toPaise: (rupees: number) => number;
export declare function phonePeTestMode(env?: NodeJS.ProcessEnv): string;
export declare function phonePeLiveConfig(env?: NodeJS.ProcessEnv): {
    baseUrl: string;
    merchantId: string;
    storeId: string;
    terminalId: string;
};
export declare function newTransactionId(now?: number): string;
export declare function genericUpiIntent(raw: string): string | null;
export declare function findIntent(value: unknown, depth?: number): {
    intentString: string | null;
    paymentLink: string | null;
};
export declare function liveState(body: unknown): {
    paymentState: 'COMPLETED' | 'FAILED' | 'PENDING';
    providerCode: string;
    providerMessage: string;
};
export declare function createPhonePeTestRouter(deps: {
    readToken: (req: Request) => {
        profileDocId: string;
    } | null;
    db: () => Firestore;
    assigned: (profile: Record<string, unknown>) => string[];
    secret: string;
}): Router;
export {};
//# sourceMappingURL=phonePeTest.d.ts.map