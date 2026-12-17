// Real Tesseract.js OCR on the real 3C's menu photo (tests/fixtures/menu-3cs.jpg), through the app's
// own pipeline. Needs the jsDelivr CDN and about 100 MB of free disk for the test browser. Run with:
//   AI_MENU_TIMEOUT=600 node tests/runAiMenuBrowser.mjs aiMenuOcr3cs.browser.tsx
// No database, import, validation or quota request is made. The measured results are printed; only
// the rules that must always hold are asserted (exact accuracy is reported, never assumed).
import menuImage from './fixtures/menu3csImage.ts';
import { prepareMenuImage } from '../src/pages/menuImageResize.ts';
import { recognizeMenu } from '../src/pages/menuOcr.ts';
import { menuRowIssues, namesInLanguage, parseMenuText, rowsFromCandidates } from '../src/pages/menuTextParser.ts';
import { menuNewCategories, withMenuCategories } from '../src/pages/menuCatalogMatch.ts';

const results = document.getElementById('test-results')!;
const passed: string[] = [];
const assert = (ok: unknown, message: string) => { if (!ok) throw new Error(message); passed.push(message); };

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
const key = (text: string) => text.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
const sectionKey = (text: string) => key(text).replace(/[^a-z]/g, '');

(async () => {
  try {
    const file = new File([await (await fetch(menuImage)).blob()], 'menu-3cs.jpg', { type: 'image/jpeg' });
    const started = performance.now();
    const ocr = await recognizeMenu(await prepareMenuImage(file, 0), 'eng', () => {}, new AbortController().signal);
    const seconds = Math.round((performance.now() - started) / 100) / 10;
    const parsed = parseMenuText(ocr.paragraphs, {});
    const rows = withMenuCategories(rowsFromCandidates(namesInLanguage(parsed.candidates, 'eng', 'eng'), []), []);
    const newCategories = menuNewCategories(rows.map(row => row.heading), rows.map(row => row.category), []);
    const addOns = rows.filter(row => row.flags.includes('add-on'));
    const products = rows.filter(row => !row.flags.includes('add-on'));
    // Each printed product matched to one row (the same name twice: the row in its own section first).
    const used = new Set<string>();
    const matched = MENU.map(([section, name, price]) => {
      const options = products.filter(row => !used.has(row.id) && key(row.name) === key(name));
      const row = options.find(option => sectionKey(option.category) === sectionKey(section)) ?? options.find(option => option.price === price) ?? options[0];
      if (row) used.add(row.id);
      return { section, name, price, row };
    });
    const extra = products.filter(row => !used.has(row.id));
    const issues = menuRowIssues(rows.map(row => ({ ...row, tax: '5', include: true })), [], { newCategories, products: new Map() });
    const crossDuplicates = rows.filter(row => (issues.get(row.id) ?? []).some(issue => /same name as row/.test(issue.message))).length;
    const measured = {
      seconds,
      rows: rows.length, selected: rows.filter(row => row.include).length,
      names: matched.filter(entry => entry.row).length,
      prices: matched.filter(entry => entry.row?.price === entry.price).length,
      wrongPrices: matched.filter(entry => entry.row?.price && entry.row.price !== entry.price).map(entry => `${entry.name}: ${entry.row!.price}`),
      categories: matched.filter(entry => entry.row && sectionKey(entry.row.category) === sectionKey(entry.section)).length,
      guessedCategories: matched.filter(entry => entry.row?.category && sectionKey(entry.row.category) !== sectionKey(entry.section)).map(entry => `${entry.name}: ${entry.row!.category}`),
      sectionsRecognized: [...new Set(rows.map(row => row.heading).filter(Boolean))],
      addOns: addOns.map(row => ({ name: row.name, otherName: row.otherName, price: row.price, category: row.category, include: row.include })),
      extraRows: extra.map(row => row.name), crossDuplicates,
      missing: matched.filter(entry => !entry.row).map(entry => entry.name),
      priceRereads: rows.filter(row => row.flags.includes('price-reread')).map(row => `${row.name} ${row.price}`),
      unused: parsed.unused,
    };
    // Rules that must always hold on this menu.
    assert(!measured.wrongPrices.length, `no product has a price other than the printed one (${measured.wrongPrices.join(', ')})`);
    assert(!measured.guessedCategories.length, `no product is put in another section (${measured.guessedCategories.join(', ')})`);
    assert(!rows.some(row => /positiv|chaska|food menu|thank you|visit again|try it|taste/i.test(`${row.name} ${row.heading}`)), 'no logo, slogan or footer row or category');
    assert(addOns.length === 1 && addOns[0]!.price === '10' && !addOns[0]!.include, 'the add-on is one separate, unselected row priced 10');
    assert(crossDuplicates === 0, 'the same name in Shakes and Ice-Cream is not flagged as a duplicate');
    assert(rows.filter(row => row.flags.includes('price-reread')).every(row => !row.include), 'prices found on a second look are never selected automatically');
    results.textContent = JSON.stringify({ passed, measured }, null, 1);
  } catch (error) {
    results.textContent = JSON.stringify({ failed: true, passed, error: error instanceof Error ? error.message : String(error) });
  }
})();
