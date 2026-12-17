// AI Menu Upload regression: the real 3C's menu (tests/fixtures/menu-3cs.jpg). The OCR lines in
// tests/fixtures/menu-3cs-ocr-lines.json were read from that photo by the app's own pipeline before
// the fixes, so these tests check the parser and review rules on real OCR output, without network,
// database or import calls. The OCR improvements (second price reading, wider heading reading) need
// the real OCR and are checked by tests/aiMenuOcr3cs.browser.tsx.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { importSafeName, linesFromOcrWords, menuRowExclusionReasons, menuRowIssues, namesInLanguage, parseMenuText, rowsFromCandidates,
  type MenuRow, type OcrLine, type OcrWord } from '../src/pages/menuTextParser.ts';
import { matchExistingProduct, menuNewCategories, withMenuCategories } from '../src/pages/menuCatalogMatch.ts';
import { headingBoxesToReread, headingRereadBox, nameStartBox, unpricedPriceBoxes } from '../src/pages/menuOcr.ts';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/menu-3cs-ocr-lines.json', import.meta.url), 'utf8')) as { paragraphs: OcrLine[][] };

// The menu as printed (ground truth): 27 products in 7 sections, and one add-on.
const MENU: [string, string, string][] = [
  ['Chai', "3C'S SPECIAL CHAI", '20'], ['Chai', 'GINGER TEA', '20'], ['Chai', 'CHAI WITH BUN MASKA', '49'],
  ['Coffee', "3C'S SPECIAL COFFEE", '20'], ['Coffee', 'HOT COFFEE', '20'], ['Coffee', 'COFFEE WITH BUN MASKA', '49'],
  ['Cold Coffee', 'CC KULHAD SHOT', '20'], ['Cold Coffee', 'COLD COFFEE', '49'], ['Cold Coffee', 'BUBBLEGUM COFFEE', '59'],
  ['Cold Coffee', 'BUTTER SCOTCH COFFEE', '59'], ['Cold Coffee', 'CARAMEL COFFEE', '59'],
  ['Shakes', 'VANILLA', '49'], ['Shakes', 'STRAWBERRY', '59'], ['Shakes', 'BANANA', '59'], ['Shakes', 'CHOCOLATE', '69'], ['Shakes', 'OREO', '69'], ['Shakes', 'BLUEBERRY', '69'],
  ['Maggi', 'PLAIN MAGGI', '49'], ['Maggi', 'VEG MAGGI', '59'], ['Maggi', 'CHEESE MAGGI', '69'],
  ['Ice-Cream', 'VANILLA', '25'], ['Ice-Cream', 'STRAWBERRY', '25'], ['Ice-Cream', 'CHOCOLATE', '30'], ['Ice-Cream', 'BUTTERSCOTCH', '30'], ['Ice-Cream', 'BLUEBERRY', '30'],
  ['Sandwich', 'CLASSIC AMERICAN', '49'], ['Sandwich', 'GRILL CHEESE', '59'],
];
const DECORATIVE = ['Have a', 'CHASKA', 'positiv', 'FOOD MENU', 'taste', 'Thank You', 'Once you try'];

// The rows the review screen starts with, for an outlet with these categories (none: a new outlet).
function review(existing: string[] = []) {
  const parsed = parseMenuText(fixture.paragraphs, {});
  const rows = withMenuCategories(rowsFromCandidates(namesInLanguage(parsed.candidates, 'eng', 'eng'), existing), existing);
  const newCategories = menuNewCategories(rows.map(row => row.heading), rows.map(row => row.category), existing);
  return { parsed, rows, newCategories };
}
const taxed = (rows: MenuRow[]) => rows.map(row => ({ ...row, tax: '5' }));
const find = (rows: MenuRow[], name: string, price?: string) => rows.filter(row => row.name === name && (price === undefined || row.price === price));

test('3C menu: every printed product is a row, with no logo, slogan, decorative or footer rows', () => {
  const { parsed, rows } = review();
  // 27 products and the add-on: 28 rows (34 before the fixes).
  assert.equal(rows.length, 28);
  for (const text of DECORATIVE) assert.ok(!rows.some(row => row.name.includes(text) || row.heading.includes(text)), `no row or category from "${text}"`);
  for (const junk of ['CHAI', 'COFFEE', 'ap', 'correc', 'CREAM']) assert.ok(!rows.some(row => row.name === junk && !row.flags.includes('add-on')), `no row named "${junk}"`);
  // Kept, not deleted: every line left out is listed with the lines not used.
  for (const text of ['Have a aup of positiv', 'CHAI', 'COFFEE', 'CHASKA', 'ap', 'correc', 'Thank You, Please Visit Again. a', 'Once you try it, you will love it”'])
    assert.ok(parsed.unused.includes(text), `"${text}" is listed under the lines not used`);
});

test('3C menu: names and prices from the recorded OCR, and no price from another column or section', () => {
  const { rows } = review();
  const products = rows.filter(row => !row.flags.includes('add-on'));
  const exact = MENU.filter(([, name, price]) => find(products, name, price).length === 1);
  // Before the OCR fixes, two prices were not read on this photo (see the browser test for the
  // second, closer reading): 3C'S SPECIAL CHAI (20, beside a tea glass) and CLASSIC AMERICAN (49).
  assert.equal(exact.length, 25);
  assert.deepEqual(MENU.filter(item => !exact.includes(item)).map(([, name]) => name), ["3C'S SPECIAL CHAI", 'CLASSIC AMERICAN']);
  // No wrong price anywhere: every price read is the printed one.
  for (const row of products.filter(row => row.price)) {
    assert.ok(MENU.some(([, name, price]) => name === row.name && price === row.price), `${row.name} ${row.price} is printed on the menu`);
  }
  // Missing prices are left blank for the user and the rows are not selected.
  for (const row of products.filter(row => !row.price)) { assert.equal(row.include, false); assert.ok(row.flags.includes('missing-price')); }
});

test('3C menu: categories from the section headings; an unread heading never guesses one', () => {
  const { rows } = review();
  const expected = new Map([['Chai', 'Chai'], ['Coffee', 'Coffee'], ['Shakes', 'Shakes'], ['Maggi', 'Maggi'], ['Ice-Cream', 'Ice-Cream'], ['Sandwich', 'Sandwich']]);
  let correct = 0;
  for (const [section, name, price] of MENU) {
    const row = find(rows.filter(row => !row.flags.includes('add-on')), name).find(row => !row.price || row.price === price)
      ?? rows.find(row => row.name.startsWith(name));
    assert.ok(row, `${name} is a row`);
    if (section === 'Cold Coffee') {
      // The COLD COFFEE ribbon was read as "correc": no category is guessed, and the row says why.
      assert.equal(row.category, '', `${name}: no guessed category`);
      assert.ok(row.flags.includes('heading-unread'));
      assert.equal(row.unreadHeading, 'correc');
      continue;
    }
    if (row.category === expected.get(section)) correct++;
  }
  assert.equal(correct, 22);
  const issues = menuRowIssues(taxed(rows), [], { newCategories: ['Chai'], products: new Map() });
  const coldCoffee = find(rows, 'COLD COFFEE', '49')[0]!;
  assert.match(issues.get(coldCoffee.id)!.find(issue => issue.field === 'category')!.message, /heading above this product could not be read \(OCR read "correc"\)/);
});

test('3C menu: same name in two sections (Shakes and Ice-Cream) is not a duplicate; the same section still is', () => {
  const { rows, newCategories } = review();
  const included = taxed(rows).map(row => ({ ...row, include: true }));
  const issues = menuRowIssues(included, [], { newCategories, products: new Map() });
  for (const name of ['VANILLA', 'STRAWBERRY', 'CHOCOLATE', 'BLUEBERRY']) {
    const pair = included.filter(row => row.name === name);
    assert.equal(pair.length, 2, `${name} appears in two sections`);
    assert.notEqual(pair[0]!.category, pair[1]!.category);
    for (const row of pair) assert.ok(!(issues.get(row.id) ?? []).some(issue => /Possible (variant|duplicate) of row|same name as row/.test(issue.message)), `${name} (${row.category}) is not flagged`);
  }
  // A real repeat in one section is still an error (would create two products of that name there).
  const shakesVanilla = included.find(row => row.name === 'VANILLA' && row.category === 'Shakes')!;
  const repeat = { ...shakesVanilla, id: 'repeat', price: '59' };
  const again = menuRowIssues([...included, repeat], [], { newCategories, products: new Map() });
  assert.ok(again.get('repeat')!.some(issue => issue.level === 'error' && /same name as row/.test(issue.message)));
  // A row without a category is still compared by name with every row.
  const blank = { ...repeat, id: 'blank', category: '' };
  assert.ok(menuRowIssues([...included, blank], [], { newCategories, products: new Map() }).get('blank')!.some(issue => /same name as row/.test(issue.message)));
  // The outlet check is unchanged: an existing VANILLA in Shakes makes the Ice-Cream VANILLA a possible duplicate.
  const iceVanilla = included.find(row => row.name === 'VANILLA' && row.category === 'Ice-Cream')!;
  const match = matchExistingProduct(iceVanilla, [{ id: 'p1', name: 'Vanilla', regionalName: '', categoryId: 'c1' }], [{ id: 'c1', name: 'Shakes' }, { id: 'c2', name: 'Ice-Cream' }]);
  assert.equal(match.status, 'possible');
});

test('3C menu: ADD ON – ICE CREAM – 10 is a separate add-on, never selected automatically', () => {
  const { rows } = review();
  const addOns = rows.filter(row => row.flags.includes('add-on'));
  assert.equal(addOns.length, 1);
  const addOn = addOns[0]!;
  assert.equal(addOn.price, '10');
  assert.equal(addOn.heading, 'ADD ON');
  assert.equal(addOn.include, false);
  // "ICE" of "ICE CREAM" was not read on this photo: the name is left for the user to correct.
  assert.equal(addOn.name, 'CREAM');
  assert.match(addOn.source, /^ADD O · CREAM 10\/-$/);
  assert.ok(menuRowExclusionReasons(addOn, []).some(reason => reason.kind === 'addon'));
  const issues = menuRowIssues(taxed([{ ...addOn, include: true }]), [], { newCategories: ['Add On'], products: new Map() });
  assert.ok(issues.get(addOn.id)!.some(issue => issue.level === 'warning' && /add-on/.test(issue.message)));
  // Not counted in the Ice-Cream section.
  assert.ok(!rows.some(row => row.category === 'Ice-Cream' && row.price === '10'));
});

test("3C menu: 3C'S keeps its printed apostrophe; the import-safe name is only offered", () => {
  const { rows } = review();
  const row = find(rows, "3C'S SPECIAL COFFEE", '20')[0]!;
  assert.equal(row.name, "3C'S SPECIAL COFFEE");
  const issues = menuRowIssues(taxed([row]), [], { newCategories: ['Coffee'], products: new Map() });
  assert.ok(issues.get(row.id)!.some(issue => issue.level === 'error' && issue.field === 'name' && /"'"/.test(issue.message)), 'the import rule is unchanged');
  assert.equal(importSafeName("3C'S SPECIAL COFFEE"), '3CS SPECIAL COFFEE');
  assert.equal(importSafeName("Chef's Special (Large)"), 'Chefs Special Large');
  assert.equal(importSafeName('Hot & Sour Soup'), 'Hot Sour Soup');
});

test('3C menu: categories with one matching outlet category, several similar ones, and none', () => {
  // One match for each heading: reused.
  const one = review(['Chai', 'Coffee', 'Cold Coffee', 'Shakes', 'Maggi', 'Ice Cream', 'Sandwich']).rows;
  assert.equal(find(one, 'BUTTERSCOTCH', '30')[0]!.category, 'Ice Cream');
  assert.equal(find(one, 'GINGER TEA', '20')[0]!.category, 'Chai');
  // The unread COLD COFFEE heading never takes the existing "Cold Coffee" category.
  assert.equal(find(one, 'BUBBLEGUM COFFEE', '59')[0]!.category, '');
  // Several similar categories ("Ice Cream", "Icecream"): never guessed; the user chooses.
  const several = review(['Ice Cream', 'Icecream', 'Shakes']);
  const butterscotch = find(several.rows, 'BUTTERSCOTCH', '30')[0]!;
  assert.equal(butterscotch.category, '');
  const issues = menuRowIssues(taxed(several.rows), ['Ice Cream', 'Icecream', 'Shakes'], { newCategories: several.newCategories, products: new Map() });
  assert.match(issues.get(butterscotch.id)!.find(issue => issue.field === 'category')!.message, /matches more than one existing category \(Ice Cream, Icecream\)/);
  assert.ok(!several.newCategories.some(name => /ice/i.test(name)), 'no new Ice-Cream category is offered beside the two existing ones');
  // No match: a new category named after the heading, created only by the import.
  const none = review([]);
  assert.equal(find(none.rows, 'BUTTERSCOTCH', '30')[0]!.category, 'Ice-Cream');
  // Seven sections and the add-on; COLD COFFEE was not read on this photo, so it is not offered.
  assert.deepEqual([...none.newCategories].sort(), ['Add On', 'Chai', 'Coffee', 'Ice-Cream', 'Maggi', 'Sandwich', 'Shakes']);
  assert.ok(!none.newCategories.some(name => /Food Menu|Thank You|taste/i.test(name)), 'no category from the logo, slogan or footer');
});

test('3C menu: manual corrections survive category matching again', () => {
  const { rows } = review(['Cold Coffee']);
  const edited = rows.map(row => row.name === 'CC KULHAD SHOT' ? { ...row, name: 'CC Kulhad Shot', price: '25', category: 'Cold Coffee', include: false, selectionByUser: true } : row);
  // Categories are matched again when the outlet's categories load: a category already on a row is kept.
  const again = withMenuCategories(edited, ['Cold Coffee', 'Chai']);
  const row = again.find(item => item.name === 'CC Kulhad Shot')!;
  assert.deepEqual([row.name, row.price, row.category, row.include, row.selectionByUser], ['CC Kulhad Shot', '25', 'Cold Coffee', false, true]);
});

// ---- OCR helpers, on words placed as on the 3C photo (positions from the recorded reading) ----
const word = (text: string, x0: number, y0: number, x1: number, y1: number, confidence = 90): OcrWord => ({ text, confidence, x0, y0, x1, y1 });

test('3C menu OCR: a tall mark from the tea glass is not joined to the name', () => {
  const words = [word("3C'S", 62, 366, 100, 379), word('SPECIAL', 106, 366, 170, 379), word('CHAI', 176, 366, 214, 379), word('Ww', 236, 321, 283, 378, 62),
    word('GINGER', 62, 395, 120, 408), word('TEA', 126, 395, 158, 408), word('20/-', 306, 395, 336, 408),
    word('CHAI', 62, 425, 100, 438), word('WITH', 106, 425, 150, 438), word('20/-', 306, 366, 336, 379)];
  const lines = linesFromOcrWords(words).flat();
  const chai = lines.find(line => line.text.startsWith("3C'S"))!;
  assert.equal(chai.name, "3C'S SPECIAL CHAI");
  assert.equal(chai.price, '20/-');
});

test('3C menu OCR: the price spot of an unpriced line in a priced list is read again; titles above the list are not', () => {
  const priced = (name: string, y: number, price = '59/-') => [word(name, 64, y, 64 + name.length * 9, y + 13), word(price, 300, y, 330, y + 13)];
  const words = [...priced('PLAIN MAGGI', 763), ...priced('VEG MAGGI', 793), ...priced('CHEESE MAGGI', 822),
    word('CLASSIC', 64, 920, 140, 931), word('AMERICAN', 146, 920, 217, 931), ...priced('GRILL CHEESE', 949),
    word('Have', 54, 202, 100, 233), word('cup', 110, 202, 150, 233)];
  const lines = linesFromOcrWords(words).flat();
  const boxes = unpricedPriceBoxes(lines, words, 736);
  assert.deepEqual(boxes.map(entry => entry.line.text), ['CLASSIC AMERICAN']);
  const box = boxes[0]!.box;
  assert.ok(box.x0 > 217 && box.x0 <= 300 && box.x1 >= 330 && box.y0 < 920 && box.y1 > 931, JSON.stringify(box));
  // A price found this way holds the row back for the user.
  const reread = linesFromOcrWords([...words, { ...box, text: '49/-', confidence: 80, secondLook: true }]).flat().find(line => line.text.startsWith('CLASSIC'))!;
  assert.equal(reread.price, '49/-');
  assert.equal(reread.priceSecondLook, true);
  const candidate = parseMenuText([[{ text: 'SANDWICH', confidence: 95, heading: true }, reread]]).candidates[0]!;
  assert.ok(candidate.flags.includes('price-reread'));
  assert.equal(rowsFromCandidates([candidate])[0]!.include, false);
});

test('3C menu OCR: the COLD COFFEE ribbon is read again from the left edge of its list', () => {
  const ribbon = word('correc', 137, 465, 214, 535, 70);
  const words = [ribbon, word('CC', 64, 537, 84, 550), word('KULHAD', 90, 537, 150, 550), word('SHOT', 156, 537, 196, 550), word('20/-', 306, 537, 337, 550),
    word('COLD', 64, 566, 104, 580), word('COFFEE', 110, 566, 170, 580), word('49/-', 306, 566, 336, 580)];
  const box = headingRereadBox(ribbon, words);
  assert.ok(box.x0 < 70 && box.x1 === 214, JSON.stringify(box));
  // Square on its own, it was not read again before; widened, it is.
  assert.ok(headingBoxesToReread(words).some(entry => entry.word === ribbon && entry.box.x0 === box.x0));
});

test('3C menu OCR: the second reading of a late-starting name begins after the label on its row', () => {
  const words = [word('ADD', 397, 940, 440, 982, 84), word('O', 444, 940, 474, 982, 84), word('CREAM', 540, 955, 600, 968), word('10/-', 640, 955, 670, 968)];
  const box = nameStartBox({ x0: 540, y0: 955, x1: 600, y1: 968 }, words);
  assert.equal(box.x0, 476);
});
