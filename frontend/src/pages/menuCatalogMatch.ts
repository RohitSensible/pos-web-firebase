// AI Menu Upload: compares the products read from a menu with the selected outlet's existing
// categories and products. Pure functions over data read with the existing read-only requests;
// nothing here writes. Missing categories are created only by the existing product import, after
// the user confirms it.
import { existingCategoryMatches } from './menuTextParser.ts';

export interface ExistingCategory { id: string; name: string }
export interface ExistingProduct { id: string; name: string; regionalName: string; categoryId: string }

// ---- Categories ----

// The characters the existing upload rejects in text cells (as in menuTextParser.ts).
const UNSUPPORTED = /[!@#$%^&*()/\]'.,]/gu;
const LATIN_LETTERS = /[A-Za-z]/g;

// A menu heading as a new category name: "&" becomes "and", characters the import rejects are
// removed, and a heading printed in capitals is written in title case ("VEG STARTERS" → "Veg Starters").
export function newCategoryName(heading: string): string {
  const cleaned = heading.normalize('NFC').replace(/&/g, ' and ').replace(UNSUPPORTED, ' ').replace(/:$/, '').replace(/\s+/g, ' ').trim();
  const latin = heading.match(LATIN_LETTERS)?.join('') ?? '';
  if (latin.length < 2 || latin !== latin.toUpperCase()) return cleaned;
  return cleaned.toLowerCase().replace(/(^|[\s-])(\p{L})/gu, (_, start: string, letter: string) => start + letter.toUpperCase()).replace(/(?<=.) And(?= )/g, ' and');
}

// How the import refers to a category: trimmed, any case (backend productImportCategories.ts).
export const importCategoryKey = (name: string) => name.trim().toLowerCase();

export type CategoryStatus = 'existing' | 'new' | 'review';

// The new categories this menu offers: one per heading that matches no existing category, with
// equivalent headings ("SOUP", "Soups") sharing one name. Headings matching several existing
// categories are not offered: the user chooses one of those. Categories already on rows that are
// not existing ones are kept, so a choice never disappears from its select.
export function menuNewCategories(headings: string[], rowCategories: string[], existingNames: string[]): string[] {
  const result: string[] = [];
  const add = (name: string) => {
    if (!name || existingCategoryMatches(name, existingNames).length) return;
    if (existingCategoryMatches(name, result).length || result.some(other => importCategoryKey(other) === importCategoryKey(name))) return;
    result.push(name);
  };
  for (const category of rowCategories) if (category && !existingNames.includes(category)) add(category);
  for (const heading of headings) if (heading) add(newCategoryName(heading));
  return result;
}

// The category a menu heading gives a row: the single existing category it matches (reused), else
// a new category named after the heading, else blank (several existing categories match, so the
// user chooses). newCategories is the list from menuNewCategories, so equivalent headings share one.
export function categoryForHeading(heading: string, existingNames: string[], newCategories: string[]): string {
  if (!heading) return '';
  const existing = existingCategoryMatches(heading, existingNames);
  if (existing.length) return existing.length === 1 ? existing[0]! : '';
  const name = newCategoryName(heading);
  return existingCategoryMatches(name, newCategories)[0] ?? newCategories.find(other => importCategoryKey(other) === importCategoryKey(name)) ?? '';
}

export function categoryStatus(category: string, existingNames: string[], newCategories: string[]): CategoryStatus {
  if (!category.trim()) return 'review';
  if (existingNames.includes(category)) return 'existing';
  return newCategories.includes(category) ? 'new' : 'review';
}

// ---- Products ----

// Names compared ignoring case, accents written differently, punctuation and spacing.
export const productNameKey = (name: string) => name.normalize('NFC').toLowerCase().replace(/&/g, ' and ')
  .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
const singular = (word: string) => {
  if (word.length > 4 && word.endsWith('ies')) return `${word.slice(0, -3)}y`;
  if (word.length > 4 && /(?:ch|sh|x|ss|z)es$/.test(word)) return word.slice(0, -2);
  return word.length > 3 && /[^s]s$/.test(word) ? word.slice(0, -1) : word;
};
// Also ignoring plurals and spaces: "Veg Momos" = "Veg Momo", "Pav Bhaji" = "Pavbhaji".
const looseKey = (name: string) => productNameKey(name).split(' ').filter(word => word !== 'and').map(singular).join('');

// Edits (insert, delete, change, swap neighbours) to turn one text into the other, stopping at 2.
function editDistance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 1) return 2;
  const rows = [...Array(a.length + 1)].map((_, i) => [...Array(b.length + 1)].map((__, j) => (i && j ? 0 : i + j)));
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let best = Math.min(rows[i - 1]![j]! + 1, rows[i]![j - 1]! + 1, rows[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) best = Math.min(best, rows[i - 2]![j - 2]! + 1);
      rows[i]![j] = best;
    }
  }
  return Math.min(rows[a.length]![b.length]!, 2);
}

// An obvious spelling variation: one edit in a name of at least 6 letters that starts the same
// ("Paneer Tika" ~ "Paneer Tikka"). Names sharing only a word are not similar ("Veg Roll", "Egg Roll").
function similarName(a: string, b: string): boolean {
  const left = looseKey(a), right = looseKey(b);
  if (!left || !right) return false;
  if (left === right) return true;
  return Math.min(left.length, right.length) >= 6 && left[0] === right[0] && editDistance(left, right) === 1;
}

export type ProductStatus = 'new' | 'exists' | 'possible';
export interface ProductMatch { status: ProductStatus; product?: ExistingProduct; categoryName?: string; reason: string }

// One menu row compared with the outlet's products:
//   exists   — a product with the same name is already in the row's (existing) category;
//   possible — the same name in another category, the same regional name, or a similar name;
//   new      — nothing alike.
// rowCategory is the category name on the row; categories map names to existing category IDs.
export function matchExistingProduct(row: { name: string; regionalName: string; category: string },
  products: ExistingProduct[], categories: ExistingCategory[]): ProductMatch {
  const nameOf = (product: ExistingProduct) => categories.find(category => category.id === product.categoryId)?.name ?? 'another category';
  const rowCategoryIds = new Set(categories.filter(category => category.name === row.category).map(category => category.id));
  const name = productNameKey(row.name), regional = productNameKey(row.regionalName);
  const sameName = name ? products.filter(product => productNameKey(product.name) === name) : [];
  const inCategory = sameName.find(product => rowCategoryIds.has(product.categoryId));
  if (inCategory) return { status: 'exists', product: inCategory, categoryName: nameOf(inCategory),
    reason: `"${inCategory.name}" already exists in ${nameOf(inCategory)}.` };
  if (sameName.length) return { status: 'possible', product: sameName[0], categoryName: nameOf(sameName[0]!),
    reason: `"${sameName[0]!.name}" already exists in another category (${nameOf(sameName[0]!)}).` };
  // A Marathi-only menu puts the Marathi name in Product Name: compare it with Regional Names too.
  const regionalMatch = products.find(product => {
    const existing = productNameKey(product.regionalName);
    return !!existing && (existing === regional || existing === name);
  });
  if (regionalMatch) return { status: 'possible', product: regionalMatch, categoryName: nameOf(regionalMatch),
    reason: `"${regionalMatch.name}" (${nameOf(regionalMatch)}) has the same regional name "${regionalMatch.regionalName}".` };
  const similar = name ? products.find(product => similarName(product.name, row.name)) : undefined;
  if (similar) return { status: 'possible', product: similar, categoryName: nameOf(similar),
    reason: `Similar to the existing product "${similar.name}" (${nameOf(similar)}).` };
  return { status: 'new', reason: 'No matching product in this outlet.' };
}

export function matchMenuProducts(rows: { id: string; name: string; regionalName: string; category: string }[],
  products: ExistingProduct[], categories: ExistingCategory[]): Map<string, ProductMatch> {
  return new Map(rows.map(row => [row.id, matchExistingProduct(row, products, categories)]));
}

// The product list as returned by the existing GET /api/outlets/:outletId/products.
export function existingProductsFrom(data: unknown): ExistingProduct[] | null {
  if (!Array.isArray(data)) return null;
  return data.flatMap(item => {
    const record = item && typeof item === 'object' ? item as { documentId?: unknown; fields?: Record<string, unknown> } : null;
    const fields = record?.fields;
    if (!fields || typeof fields.name !== 'string') return [];
    return [{ id: typeof record.documentId === 'string' ? record.documentId : '', name: fields.name,
      regionalName: typeof fields.regionalName === 'string' ? fields.regionalName : '',
      categoryId: typeof fields.category === 'string' ? fields.category : String(fields.category ?? '') }];
  });
}

// Rows without a category take one from their menu heading: the existing category it matches, or
// the new category named after it. A category already on a row is kept, and a heading read with
// doubt never chooses one (the row then needs category review).
export function withMenuCategories<T extends { category: string; heading: string; headingUnclear?: boolean }>(rows: T[], existingNames: string[]): T[] {
  const newCategories = menuNewCategories(rows.map(row => row.heading), rows.map(row => row.category), existingNames);
  return rows.map(row => row.category || !row.heading || row.headingUnclear ? row
    : { ...row, category: categoryForHeading(row.heading, existingNames, newCategories) });
}
