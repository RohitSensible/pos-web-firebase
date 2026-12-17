import type { Firestore, QueryDocumentSnapshot } from 'firebase-admin/firestore';
export declare const AUTHENTICATOR_EMAIL = "datta@sensible.biz";
export declare const normalizeLoginEmail: (value: unknown) => string;
export declare const isAuthenticatorEmail: (value: unknown) => boolean;
export declare const authenticatorLoginEnabled: (env?: NodeJS.ProcessEnv) => boolean;
export declare class AuthenticatorLoginError extends Error {
    readonly status: number;
    readonly code: string | undefined;
    constructor(status: number, message: string, code?: string);
}
export declare function canonicalBase32Secret(value: string | undefined): string | null;
export declare function decodeBase32Secret(value: string | undefined): Buffer | null;
export declare function totpCode(key: Buffer, counter: number): string;
export declare function verifyTotp(key: Buffer, code: string, now?: number): number | null;
export declare function resetAuthenticatorMemory(): void;
export interface AuthenticatorLoginResult {
    document: QueryDocumentSnapshot;
    email: string;
    terminal: string;
}
export declare function authenticateWithAuthenticator(db: () => Firestore, raw: unknown, assigned: (profile: Record<string, unknown>) => string[], options?: {
    env?: NodeJS.ProcessEnv;
    now?: number;
    ensureFirebase?: () => void;
}): Promise<AuthenticatorLoginResult>;
//# sourceMappingURL=authenticatorLogin.d.ts.map