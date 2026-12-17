import { namedPremisesHeaders, productUnitId, PRODUCT_COLUMNS, type CsvPreview, type ProductUploadMode } from './productCsvPreview.ts';

export interface DuplicateRow { rowNumber: number; duplicateOf: number }

export const duplicateRowMessage = (duplicateOf: number) =>
  `Same product as row ${duplicateOf}; this copy will be skipped and only one product is uploaded.`;

// Preview-only mirror of the server's product identity (name, regional name, prices,
// category, tax, barcode, unit, weightable and premises prices). The server makes the final
// decision; rows that differ in any of these values, such as another price, are kept.
function rowKey(cells: string[], premisesColumns: number) {
  const c = cells.map(cell => cell.trim());
  const premises = Array.from({ length: premisesColumns }, (_, index) => Number(c[PRODUCT_COLUMNS.length + index]));
  return JSON.stringify([c[0], c[1], Number(c[2]), Number(c[4]), Number(c[5]), (c[6] ?? '').toLowerCase(), Number(c[8]),
    c[9], productUnitId(c[10]), (c[12] ?? '').toLowerCase() === 'yes', premises]);
}

export function findDuplicateRows(preview: CsvPreview, mode: ProductUploadMode = 'standard'): DuplicateRow[] {
  if (preview.headerErrors.length) return [];
  const premisesColumns = mode === 'premises' ? namedPremisesHeaders(preview.headers).length : 0;
  const first = new Map<string, number>();
  const duplicates: DuplicateRow[] = [];
  for (const row of preview.rows) {
    if (row.errors.length) continue;
    const key = rowKey(row.cells, premisesColumns);
    const original = first.get(key);
    if (original === undefined) first.set(key, row.rowNumber);
    else duplicates.push({ rowNumber: row.rowNumber, duplicateOf: original });
  }
  return duplicates;
}
