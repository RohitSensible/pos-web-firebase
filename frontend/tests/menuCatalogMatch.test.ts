// AI Menu Upload: menu headings → categories, and menu products compared with the outlet's products.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { categoryForHeading, categoryStatus, existingProductsFrom, matchExistingProduct, menuNewCategories, newCategoryName, withMenuCategories,
  type ExistingCategory, type ExistingProduct } from '../src/pages/menuCatalogMatch.ts';
import { emptyMenuRow, menuRowIssues, menuRowsReady, type MenuRow } from '../src/pages/menuTextParser.ts';

const CATEGORIES: ExistingCategory[] = [{ id: 'c1', name: 'Soups' }, { id: 'c2', name: 'Veg Starters' }, { id: 'c3', name: 'Beverages' }];
const NAMES = CATEGORIES.map(category => category.name);
const headed = (heading: string, extra: Partial<MenuRow> = {}): MenuRow => ({ ...emptyMenuRow(), heading, name: 'Item', price: '100', tax: '5', ...extra });

test('a heading reuses the matching existing category (case, punctuation, plural, spacing)', () => {
  assert.equal(categoryForHeading('SOUP', NAMES, []), 'Soups');
  assert.equal(categoryForHeading('VEG STARTERS:', NAMES, []), 'Veg Starters');
  assert.equal(categoryForHeading('Veg-Starters', NAMES, []), 'Veg Starters');
  assert.equal(categoryForHeading('BEVERAGE', NAMES, []), 'Beverages');
});

test('menu with all categories existing: no new category', () => {
  const rows = withMenuCategories([headed('SOUP'), headed('VEG STARTERS'), headed('BEVERAGES')], NAMES);
  assert.deepEqual(rows.map(row => row.category), ['Soups', 'Veg Starters', 'Beverages']);
  assert.deepEqual(menuNewCategories(rows.map(row => row.heading), rows.map(row => row.category), NAMES), []);
  assert.ok(rows.every(row => categoryStatus(row.category, NAMES, []) === 'existing'));
});

test('menu with all categories new: each heading becomes one new category, in title case', () => {
  const rows = withMenuCategories([headed('SOUTH INDIAN'), headed('DESSERTS'), headed('NON VEG STARTERS')], []);
  assert.deepEqual(rows.map(row => row.category), ['South Indian', 'Desserts', 'Non Veg Starters']);
  const created = menuNewCategories(rows.map(row => row.heading), rows.map(row => row.category), []);
  assert.deepEqual(created, ['South Indian', 'Desserts', 'Non Veg Starters']);
  assert.ok(rows.every(row => categoryStatus(row.category, [], created) === 'new'));
});

test('mixed menu: existing categories reused, the others new', () => {
  const rows = withMenuCategories([headed('SOUP'), headed('SOUTH INDIAN'), headed('BEVERAGES'), headed('DESSERTS')], NAMES);
  assert.deepEqual(rows.map(row => row.category), ['Soups', 'South Indian', 'Beverages', 'Desserts']);
  const created = menuNewCategories(rows.map(row => row.heading), rows.map(row => row.category), NAMES);
  assert.deepEqual(created, ['South Indian', 'Desserts']);
  assert.deepEqual(rows.map(row => categoryStatus(row.category, NAMES, created)), ['existing', 'new', 'existing', 'new']);
});

test('equivalent headings share one new category; similar but different headings stay separate', () => {
  const rows = withMenuCategories([headed('DESSERT'), headed('Desserts'), headed('STARTERS'), headed('NON VEG STARTERS')], NAMES);
  // "STARTERS" and "NON VEG STARTERS" share a word with "Veg Starters" but are not the same category.
  assert.deepEqual(rows.map(row => row.category), ['Dessert', 'Dessert', 'Starters', 'Non Veg Starters']);
  assert.deepEqual(menuNewCategories(rows.map(row => row.heading), rows.map(row => row.category), NAMES), ['Dessert', 'Starters', 'Non Veg Starters']);
});

test('a heading matching two existing categories is not chosen: the user picks one', () => {
  const two = ['Soup', 'Soups'];
  const [row] = withMenuCategories([headed('SOUP')], two);
  assert.equal(row!.category, '');
  assert.equal(categoryStatus(row!.category, two, []), 'review');
  assert.deepEqual(menuNewCategories(['SOUP'], [''], two), [], 'No new category is offered when existing ones match');
  assert.match(menuRowIssues([row!], two, { newCategories: [] }).get(row!.id)!.map(issue => issue.message).join(' '), /matches more than one existing category/);
});

test('two existing categories with the same name cannot be told apart by the import', () => {
  const duplicateNames = ['Desserts', 'Desserts', 'Soups'];
  const row = headed('', { category: 'Desserts' });
  assert.match(menuRowIssues([row], duplicateNames, { newCategories: [] }).get(row.id)!.map(issue => issue.message).join(' '), /2 categories named "Desserts"/);
});

test('a heading read with doubt does not choose a category but is offered as a new one', () => {
  const [row] = withMenuCategories([headed('SPECIALS', { headingUnclear: true })], NAMES);
  assert.equal(row!.category, '');
  assert.deepEqual(menuNewCategories(['SPECIALS'], [''], NAMES), ['Specials']);
});

test('new category names drop characters the import rejects', () => {
  assert.equal(newCategoryName('SOUPS & SALADS'), 'Soups and Salads');
  assert.equal(newCategoryName('CHEF\'S SPECIAL'), 'Chef S Special');
  assert.equal(newCategoryName('मिठाई'), 'मिठाई');
  assert.equal(newCategoryName('Rolls & Wraps:'), 'Rolls and Wraps');
});

test('rows may use a new category; any other unknown category is an error', () => {
  const created = ['South Indian'];
  const ok = headed('', { category: 'South Indian' });
  const unknown = headed('', { category: 'Chinese' });
  const issues = menuRowIssues([ok, unknown], NAMES, { newCategories: created });
  assert.ok(!issues.get(ok.id)!.some(issue => issue.level === 'error'));
  assert.match(issues.get(unknown.id)!.map(issue => issue.message).join(' '), /does not exist in this outlet/);
});

const PRODUCTS: ExistingProduct[] = [
  { id: 'p1', name: 'Tomato Soup', regionalName: 'टोमॅटो सूप', categoryId: 'c1' },
  { id: 'p2', name: 'Paneer Tikka', regionalName: '', categoryId: 'c2' },
  { id: 'p3', name: 'Veg Roll', regionalName: '', categoryId: 'c2' },
  { id: 'p4', name: 'Cold Coffee', regionalName: '', categoryId: 'c3' },
];
const match = (name: string, category: string, regionalName = '') => matchExistingProduct({ name, regionalName, category }, PRODUCTS, CATEGORIES);

test('a product already in the same category exists (case, spacing and punctuation ignored)', () => {
  assert.equal(match('Tomato Soup', 'Soups').status, 'exists');
  assert.equal(match('  TOMATO   soup. ', 'Soups').status, 'exists');
  assert.match(match('Tomato Soup', 'Soups').reason, /already exists in Soups/);
});

test('the same product in another category is a possible duplicate', () => {
  const result = match('Cold Coffee', 'Veg Starters');
  assert.equal(result.status, 'possible');
  assert.match(result.reason, /another category \(Beverages\)/);
  assert.equal(match('Paneer Tikka', 'Grills').status, 'possible', 'A new category cannot hold an existing product, so it is a possible duplicate');
});

test('obvious spelling variations are possible duplicates', () => {
  assert.equal(match('Paneer Tika', 'Veg Starters').status, 'possible');
  assert.equal(match('Veg Rolls', 'Veg Starters').status, 'possible');
  assert.equal(match('Coldcoffee', 'Beverages').status, 'possible');
});

test('genuinely different products sharing a word are new', () => {
  for (const name of ['Egg Roll', 'Paneer Butter Masala', 'Tomato Rice', 'Hot Coffee', 'Veg Soup', 'Masala Tea']) {
    assert.equal(match(name, 'Veg Starters').status, 'new', name);
  }
});

test('regional names: same Marathi name, or a Marathi-only product name matching it, is a possible duplicate', () => {
  assert.equal(match('Tomato Shorba', 'Soups', 'टोमॅटो सूप').status, 'possible');
  assert.equal(match('टोमॅटो सूप', 'Soups').status, 'possible', 'Marathi menu: the Marathi Product Name is compared with Regional Names');
  assert.equal(match('पनीर टिक्का', 'Veg Starters').status, 'new');
});

test('existing and unconfirmed possible duplicates block validation; a confirmed different product does not', () => {
  const exists = headed('', { name: 'Tomato Soup', category: 'Soups' });
  const possible = headed('', { name: 'Cold Coffee', category: 'Veg Starters' });
  const fresh = headed('', { name: 'Masala Dosa', category: 'Veg Starters' });
  const rows = [exists, possible, fresh];
  const products = new Map(rows.map(row => [row.id, matchExistingProduct(row, PRODUCTS, CATEGORIES)]));
  let issues = menuRowIssues(rows, NAMES, { newCategories: [], products });
  assert.match(issues.get(exists.id)!.map(issue => issue.message).join(' '), /Already exists/);
  assert.match(issues.get(possible.id)!.map(issue => issue.message).join(' '), /Possible duplicate/);
  assert.ok(!issues.get(fresh.id)!.some(issue => issue.level === 'error'));
  assert.equal(menuRowsReady(rows, issues), false);
  const reviewed = [{ ...exists, include: false }, { ...possible, confirmedNew: true }, fresh];
  issues = menuRowIssues(reviewed, NAMES, { newCategories: [], products });
  assert.equal(menuRowsReady(reviewed, issues), true);
});

test('products that cannot be read block validation', () => {
  const row = headed('', { category: 'Soups' });
  assert.match(menuRowIssues([row], NAMES, { newCategories: [], products: null }).get(row.id)!.map(issue => issue.message).join(' '), /could not be checked/);
});

test('duplicates within the menu: exact copies are skipped by the import; same name with other details is an error', () => {
  const a = headed('', { name: 'Masala Tea', price: '20', category: 'Beverages' });
  const copy = { ...headed('', { name: 'Masala Tea', price: '20', category: 'Beverages' }) };
  const variant = headed('', { name: 'masala tea', price: '30', category: 'Beverages' });
  const issues = menuRowIssues([a, copy, variant], NAMES, { newCategories: [] });
  assert.equal(issues.get(copy.id)![0]!.level, 'warning');
  const variantIssue = issues.get(variant.id)!.find(issue => /Possible variant/.test(issue.message))!;
  assert.equal(variantIssue.level, 'error');
  assert.match(variantIssue.message, /two products with this name/);
});

test('the product list response is read as the existing GET /products returns it', () => {
  assert.deepEqual(existingProductsFrom([{ documentId: 'd1', fields: { name: 'Tea', regionalName: 'चहा', category: 'c3' } }, { documentId: 'd2', fields: {} }]),
    [{ id: 'd1', name: 'Tea', regionalName: 'चहा', categoryId: 'c3' }]);
  assert.equal(existingProductsFrom({}), null);
});
