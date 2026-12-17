const same = (left, right) => left.trim().toLowerCase() === right.trim().toLowerCase();
export function derivedStartBillNo(shift, bills) {
    if (shift.startBillNo.trim() || !shift.lastBillNo.trim() || !shift.deviceId.trim() || shift.startTime <= 0)
        return shift.startBillNo;
    const end = shift.endTime > 0 ? shift.endTime : shift.lastBillTime > 0 ? shift.lastBillTime : Number.POSITIVE_INFINITY;
    const inWindow = bills
        .filter(bill => bill.billNo && bill.dayId === shift.dayId && same(bill.deviceId, shift.deviceId)
        && bill.createdDate >= shift.startTime && bill.createdDate <= end)
        .sort((left, right) => left.createdDate - right.createdDate);
    if (!inWindow.length || !same(inWindow[inWindow.length - 1].billNo, shift.lastBillNo))
        return shift.startBillNo;
    return inWindow[0].billNo;
}
const text = (value) => typeof value === 'string' ? value : typeof value === 'number' && Number.isFinite(value) ? String(value) : '';
// Reads bills only for days that have a shift missing its start bill. Returns the shifts with
// startBillNo filled where it could be confirmed. Any read failure leaves the shifts unchanged.
export async function fillMissingStartBills(db, outletId, shifts) {
    const days = [...new Set(shifts.filter(shift => !shift.startBillNo.trim() && shift.lastBillNo.trim()).map(shift => shift.dayId).filter(Boolean))];
    if (!days.length)
        return shifts;
    try {
        const snapshots = await Promise.all(days.map(dayId => db.collection('OUTLET').doc(outletId).collection('BILL_SALE_SUMMARY')
            .where('dayId', '==', dayId).select('billNo', 'serialNo', 'dayId', 'deviceId', 'createdDate').get()));
        const bills = snapshots.flatMap(snapshot => snapshot.docs).map(document => {
            const bill = document.data();
            return { billNo: text(bill.billNo) || text(bill.serialNo), dayId: text(bill.dayId), deviceId: text(bill.deviceId),
                createdDate: typeof bill.createdDate === 'number' && Number.isFinite(bill.createdDate) ? bill.createdDate : 0 };
        });
        return shifts.map(shift => {
            const startBillNo = derivedStartBillNo(shift, bills);
            return startBillNo === shift.startBillNo ? shift : { ...shift, startBillNo };
        });
    }
    catch (error) {
        console.warn('Shift start bill lookup failed; showing recorded values.', error instanceof Error ? error.name : 'unknown error');
        return shifts;
    }
}
//# sourceMappingURL=shiftStartBills.js.map