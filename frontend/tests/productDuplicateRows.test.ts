import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseProductCsv, PRODUCT_COLUMNS } from '../src/pages/productCsvPreview.ts';
import { findDuplicateRows } from '../src/pages/productDuplicateRows.ts';
import { validateProductImport } from '../../backend/src/productImportValidation.ts';

const base = ['PEN', 'Pen', '10', '10', '12', '8', 'Stationery', '', '0', '', 'number', '0', 'no', ''];
const csv = (rows: string[][], headers: readonly string[] = PRODUCT_COLUMNS) => [headers.join(','), ...rows.map(row => row.join(','))].join('\n');
const change = (index: number, value: string, row = base) => row.map((cell, i) => i === index ? value : cell);
const categories = [{ id: 'c1', name: 'Stationery', categoryNo: 1 }];
const taxes = [{ percent: 0, index: 1, type: 0 }, { percent: 5, index: 2, type: 0 }];

test('exact repeats are reported once each against the first row; Search Code and Category No are ignored', () => {
  const rows = [base, change(13, '77'), base, change(7, '1')];
  assert.deepEqual(findDuplicateRows(parseProductCsv(csv(rows))), [
    { rowNumber: 3, duplicateOf: 2 }, { rowNumber: 4, duplicateOf: 2 }, { rowNumber: 5, duplicateOf: 2 }]);
});

test('same name with another price, MRP, purchase price, tax, unit, barcode or regional name is not a duplicate', () => {
  const variants = [change(2, '15', change(3, '15')), change(4, '20'), change(5, '9'), change(8, '5'), change(10, 'pcs'), change(9, '890100'), change(1, 'Pen Blue'), change(12, 'yes')];
  assert.deepEqual(findDuplicateRows(parseProductCsv(csv([base, ...variants]))), []);
});

test('letter case of category, unit and weightable and number formatting do not hide a repeat', () => {
  const same = change(6, 'STATIONERY', change(10, 'NUMBER', change(12, 'NO', change(2, '10.00', change(3, '10.0')))));
  assert.deepEqual(findDuplicateRows(parseProductCsv(csv([base, same]))), [{ rowNumber: 3, duplicateOf: 2 }]);
});

test('rows with errors are never counted as duplicates', () => {
  const broken = change(2, 'abc');
  assert.deepEqual(findDuplicateRows(parseProductCsv(csv([broken, broken]))), []);
});

test('premises prices are part of the product: different premises prices are kept, equal ones are skipped', () => {
  const headers = [...PRODUCT_COLUMNS, 'AC Table'];
  const rows = [[...base, '20'], [...base, '25'], [...base, '20']];
  assert.deepEqual(findDuplicateRows(parseProductCsv(csv(rows, headers), 'premises'), 'premises'), [{ rowNumber: 4, duplicateOf: 2 }]);
});

test('the preview finds exactly the rows the server skips', () => {
  const rows = [base, change(2, '15', change(3, '15')), base, change(6, 'stationery'), change(2, '15', change(3, '15')), change(8, '5'), change(13, '9'), change(0, 'PENCIL')];
  const source = csv(rows);
  const server = validateProductImport(source, categories, taxes);
  assert.equal(server.canUpload, true);
  assert.deepEqual(findDuplicateRows(parseProductCsv(source)), server.duplicates);
  assert.equal(server.documents.length, rows.length - server.duplicates!.length);
});
