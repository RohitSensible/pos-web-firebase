import type { Request, RequestHandler } from 'express';
import type { Firestore } from 'firebase-admin/firestore';
export declare function createMasterSyncHandler(deps: {
    db: () => Firestore;
    authorize: (req: Request) => Promise<void>;
}): RequestHandler;
//# sourceMappingURL=masterSync.d.ts.map