import assert from 'node:assert/strict';
import test from 'node:test';
import { derivedStartBillNo, type ShiftBillWindow, type WindowBill } from '../src/shiftStartBills.js';

const shift: ShiftBillWindow = { dayId: '2026-11-16', deviceId: 'POS-1', startTime: 1000, endTime: 5000, lastBillTime: 4500,
  startBillNo: '', lastBillNo: '26111679' };
const bill = (billNo: string, createdDate: number, extra: Partial<WindowBill> = {}): WindowBill =>
  ({ billNo, dayId: '2026-11-16', deviceId: 'pos-1', createdDate, ...extra });

test('a missing start bill is the earliest bill of the same day, device and shift window', () => {
  const bills = [bill('26111679', 4500), bill('26111646', 1200), bill('26111645', 1100),
    bill('26111644', 900), bill('99', 1150, { deviceId: 'POS-2' }), bill('98', 1050, { dayId: '2026-11-15' })];
  assert.equal(derivedStartBillNo(shift, bills), '26111645');
});

test('an open shift uses its last-bill time, or no end at all', () => {
  assert.equal(derivedStartBillNo({ ...shift, endTime: 0 }, [bill('26111645', 1100), bill('26111679', 4500)]), '26111645');
  assert.equal(derivedStartBillNo({ ...shift, endTime: 0, lastBillTime: 0 }, [bill('26111645', 1100), bill('26111679', 9000)]), '26111645');
});

test('the start stays blank when the window cannot be confirmed', () => {
  // Latest bill in the window is not the recorded last bill.
  assert.equal(derivedStartBillNo(shift, [bill('26111645', 1100), bill('26111650', 4000)]), '');
  // No bills, no device, no start time, or no recorded last bill to check against.
  assert.equal(derivedStartBillNo(shift, []), '');
  assert.equal(derivedStartBillNo({ ...shift, deviceId: '' }, [bill('26111645', 1100), bill('26111679', 4500)]), '');
  assert.equal(derivedStartBillNo({ ...shift, startTime: 0 }, [bill('26111645', 1100), bill('26111679', 4500)]), '');
  assert.equal(derivedStartBillNo({ ...shift, lastBillNo: '' }, [bill('26111645', 1100), bill('26111679', 4500)]), '');
});

test('a recorded start bill is never replaced', () => {
  assert.equal(derivedStartBillNo({ ...shift, startBillNo: '26111600' }, [bill('26111645', 1100), bill('26111679', 4500)]), '26111600');
});
