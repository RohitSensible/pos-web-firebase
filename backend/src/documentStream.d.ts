import type { Request, Response } from 'express';
import type { Query, QueryDocumentSnapshot } from 'firebase-admin/firestore';
export declare const LIST_STREAM_TYPE = "application/x-ndjson";
export declare const wantsListStream: (req: Request) => boolean;
export declare function streamDocuments<T>(req: Request, res: Response, query: Query, toItem: (document: QueryDocumentSnapshot) => T, failureMessage: string): Promise<void>;
//# sourceMappingURL=documentStream.d.ts.map