import type { Firestore } from 'firebase-admin/firestore';

// Some SHIFT records are saved without startBillNo. For those shifts only, the start bill is
// worked out from the outlet's own BILL_SALE_SUMMARY records (read-only; nothing is written):
//   same day + same device + created between the shift's start and its end (or last-bill time).
// The earliest such bill is the start bill. As a safety check, the latest bill in that window
// must be the shift's recorded lastBillNo; otherwise the start is left blank rather than guessed.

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

const same = (left: string, right: string) => left.trim().toLowerCase() === right.trim().toLowerCase();

export function derivedStartBillNo(shift: ShiftBillWindow, bills: WindowBill[]): string {
  if (shift.startBillNo.trim() || !shift.lastBillNo.trim() || !shift.deviceId.trim() || shift.startTime <= 0) return shift.startBillNo;
  const end = shift.endTime > 0 ? shift.endTime : shift.lastBillTime > 0 ? shift.lastBillTime : Number.POSITIVE_INFINITY;
  const inWindow = bills
    .filter(bill => bill.billNo && bill.dayId === shift.dayId && same(bill.deviceId, shift.deviceId)
      && bill.createdDate >= shift.startTime && bill.createdDate <= end)
    .sort((left, right) => left.createdDate - right.createdDate);
  if (!inWindow.length || !same(inWindow[inWindow.length - 1]!.billNo, shift.lastBillNo)) return shift.startBillNo;
  return inWindow[0]!.billNo;
}

const text = (value: unknown) => typeof value === 'string' ? value : typeof value === 'number' && Number.isFinite(value) ? String(value) : '';

// Reads bills only for days that have a shift missing its start bill. Returns the shifts with
// startBillNo filled where it could be confirmed. Any read failure leaves the shifts unchanged.
export async function fillMissingStartBills<T extends ShiftBillWindow>(db: Firestore, outletId: string, shifts: T[]): Promise<T[]> {
  const days = [...new Set(shifts.filter(shift => !shift.startBillNo.trim() && shift.lastBillNo.trim()).map(shift => shift.dayId).filter(Boolean))];
  if (!days.length) return shifts;
  try {
    const snapshots = await Promise.all(days.map(dayId => db.collection('OUTLET').doc(outletId).collection('BILL_SALE_SUMMARY')
      .where('dayId', '==', dayId).select('billNo', 'serialNo', 'dayId', 'deviceId', 'createdDate').get()));
    const bills: WindowBill[] = snapshots.flatMap(snapshot => snapshot.docs).map(document => {
      const bill = document.data();
      return { billNo: text(bill.billNo) || text(bill.serialNo), dayId: text(bill.dayId), deviceId: text(bill.deviceId),
        createdDate: typeof bill.createdDate === 'number' && Number.isFinite(bill.createdDate) ? bill.createdDate : 0 };
    });
    return shifts.map(shift => {
      const startBillNo = derivedStartBillNo(shift, bills);
      return startBillNo === shift.startBillNo ? shift : { ...shift, startBillNo };
    });
  } catch (error) {
    console.warn('Shift start bill lookup failed; showing recorded values.', error instanceof Error ? error.name : 'unknown error');
    return shifts;
  }
}
