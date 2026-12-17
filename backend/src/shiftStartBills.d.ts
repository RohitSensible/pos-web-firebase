import type { Firestore } from 'firebase-admin/firestore';
export interface ShiftBillWindow {
    dayId: string;
    deviceId: string;
    startTime: number;
    endTime: number;
    lastBillTime: number;
    startBillNo: string;
    lastBillNo: string;
}
export interface WindowBill {
    billNo: string;
    dayId: string;
    deviceId: string;
    createdDate: number;
}
export declare function derivedStartBillNo(shift: ShiftBillWindow, bills: WindowBill[]): string;
export declare function fillMissingStartBills<T extends ShiftBillWindow>(db: Firestore, outletId: string, shifts: T[]): Promise<T[]>;
//# sourceMappingURL=shiftStartBills.d.ts.map