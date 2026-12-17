import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildMenuImportCsv, emptyMenuRow, menuPriceValue, menuRowIdForCsvRow, menuRowIssues, menuRowsReady, normalizeMenuLine,
  fillMenuCategories, linesFromOcrWords, marathiCoverage, matchExistingCategory, mergeMarathiWords, paragraphsFromText, parseMenuText, rowsFromCandidates, splitMenuLine, unsupportedCharacters, withoutUnsupportedCharacters,
  namesInLanguage, onlyNeedsTranslatedName, menuRowExclusionReasons, excludedRowToCheck, type MenuNamesLanguage, type MenuRow, type OcrLine, type OcrWord } from '../src/pages/menuTextParser.ts';
import { PRODUCT_COLUMNS, parseProductCsv } from '../src/pages/productCsvPreview.ts';
import { defaultProductShortName } from '../../shared/productShortName.ts';
import { menuImageSize, nextMenuRotation } from '../src/pages/menuImageResize.ts';

const parse = (text: string) => parseMenuText(paragraphsFromText(text));
const row = (fields: Partial<MenuRow>): MenuRow => ({ ...emptyMenuRow(), tax: '5', category: 'Snacks', ...fields });

test('English menu: names, prices and the heading above them', () => {
  const result = parse('STARTERS\nPaneer Tikka ........ 220\nVeg Spring Roll  ₹180\nChicken Tikka 12 Pcs  Rs. 250/-\n\nBEVERAGES\nMasala Tea 20\n7 Up 30');
  assert.deepEqual(result.headings, ['STARTERS', 'BEVERAGES']);
  assert.deepEqual(result.candidates.map(c => [c.name, c.price, c.category]), [
    ['Paneer Tikka', '220', 'STARTERS'], ['Veg Spring Roll', '180', 'STARTERS'], ['Chicken Tikka 12 Pcs', '250', 'STARTERS'],
    ['Masala Tea', '20', 'BEVERAGES'], ['7 Up', '30', 'BEVERAGES']]);
  assert.ok(result.candidates.every(c => !c.flags.length));
});

test('headings are not products: colon, capitals or the first line before priced lines', () => {
  const result = parse('Soups:\nTomato Soup 90\n\nMain Course\nDal Fry 150\nJeera Rice 120');
  assert.deepEqual(result.headings, ['Soups', 'Main Course']);
  assert.equal(result.candidates.length, 3);
  assert.equal(result.candidates[2]!.category, 'Main Course');
});

test('Hindi and Marathi lines: Devanagari digits read as prices; regional name split when both scripts appear', () => {
  const hindi = parse('नाश्ता\nसमोसा ₹ १५\nकचौरी २०');
  assert.deepEqual(hindi.headings, ['नाश्ता']);
  assert.deepEqual(hindi.candidates.map(c => [c.name, c.regionalName, c.price, c.category]), [['समोसा', '', '15', 'नाश्ता'], ['कचौरी', '', '20', 'नाश्ता']]);
  const marathi = parse('Misal Pav मिसळ पाव 80\nVada Pav वडा पाव 25');
  assert.deepEqual(marathi.candidates.map(c => [c.name, c.regionalName, c.price]), [['Misal Pav', 'मिसळ पाव', '80'], ['Vada Pav', 'वडा पाव', '25']]);
});

test('a Devanagari heading between product lines is a heading; a line right after a heading stays an item', () => {
  const hindi = parse('नाश्ता\nसमोसा १५\nकचौरी २०\nमिठाई\nगुलाब जामुन ४०');
  assert.deepEqual(hindi.headings, ['नाश्ता', 'मिठाई']);
  assert.deepEqual(hindi.candidates.map(c => [c.name, c.category]), [['समोसा', 'नाश्ता'], ['कचौरी', 'नाश्ता'], ['गुलाब जामुन', 'मिठाई']]);
  const smudged = parse('SWEETS\nGulab Jamun md\nRasmalai 60');
  assert.deepEqual(smudged.headings, ['SWEETS']);
  assert.deepEqual(smudged.candidates.map(c => [c.name, c.price, c.flags.join()]), [['Gulab Jamun md', '', 'missing-price'], ['Rasmalai', '60', '']]);
  const english = parse('Paneer Tikka 220\nMasala Dosa\nPlain Dosa 40');
  assert.deepEqual(english.headings, []);
  assert.equal(english.candidates[1]!.name, 'Masala Dosa');
});

test('missing prices are never invented and the row starts excluded', () => {
  const result = parse('SPECIALS\nChef Special Thali\nPaneer Butter Masala 240');
  const [thali, paneer] = result.candidates;
  assert.equal(thali!.price, ''); assert.deepEqual(thali!.flags, ['missing-price']);
  const rows = rowsFromCandidates(result.candidates);
  assert.equal(rows[0]!.include, false); assert.equal(rows[1]!.include, true);
  assert.equal(paneer!.price, '240');
});

test('several prices on a line are offered, not chosen', () => {
  const [candidate] = parse('Paneer Tikka 180 220').candidates;
  assert.equal(candidate!.price, ''); assert.deepEqual(candidate!.prices, ['180', '220']);
  assert.ok(candidate!.flags.includes('several-prices'));
  assert.equal(rowsFromCandidates([candidate!])[0]!.include, false);
});

test('multi-column menus: merged lines split, and a price column pairs by position only when counts match', () => {
  const merged = parse('Tea 10 Coffee 20').candidates;
  assert.deepEqual(merged.map(c => [c.name, c.price]), [['Tea', '10'], ['Coffee', '20']]);
  assert.ok(merged.every(c => c.flags.includes('split-line')));
  const columns = parse('Idli\nDosa\nUttapam\n\n40\n60\n70');
  assert.deepEqual(columns.candidates.map(c => [c.name, c.price]), [['Idli', '40'], ['Dosa', '60'], ['Uttapam', '70']]);
  assert.ok(columns.candidates.every(c => c.flags.includes('matched-by-position') && !c.flags.includes('missing-price')));
  const uneven = parse('Idli\nDosa\n\n40\n60\n70');
  assert.ok(uneven.candidates.every(c => c.price === '' && c.flags.includes('missing-price')));
  assert.deepEqual(uneven.unused, ['40', '60', '70']);
});

test('a price on the next line belongs to the name above it', () => {
  const [candidate] = parse('Paneer Butter Masala\n240').candidates;
  assert.equal(candidate!.price, '240'); assert.ok(candidate!.flags.includes('matched-by-position'));
});

test('low-confidence lines are flagged and descriptions are not products', () => {
  const result = parseMenuText([[{ text: 'Veg Biryani 18O', confidence: 41 }, { text: 'Served with raita and salad on the side', confidence: 90 }, { text: 'Jeera Rice 120', confidence: 52 }]]);
  assert.deepEqual(result.candidates.map(c => [c.name, c.price]), [['Veg Biryani 18O', ''], ['Jeera Rice', '120']]);
  assert.ok(result.candidates[1]!.flags.includes('low-confidence'));
  assert.deepEqual(result.unused, ['Served with raita and salad on the side']);
});

test('empty OCR text gives nothing', () => {
  assert.deepEqual(parseMenuText([]), { candidates: [], headings: [], unused: [] });
  assert.deepEqual(parse('   \n\n  ').candidates, []);
  assert.deepEqual(parse('~~~ ||| ...').candidates, []);
});

test('line clean-up and price tokens', () => {
  assert.equal(normalizeMenuLine('Tea . . . . 10'), 'Tea 10');
  assert.equal(normalizeMenuLine('Tea -------- 10'), 'Tea 10');
  assert.equal(menuPriceValue('₹1,200'), '1200');
  assert.equal(menuPriceValue('120/-'), '120');
  assert.equal(menuPriceValue('Rs.99.50'), '99.50');
  assert.equal(menuPriceValue('12pcs'), null);
  assert.deepEqual(splitMenuLine('Cold Coffee 500 ml 90').segments, [{ name: ['Cold', 'Coffee', '500', 'ml'], prices: ['90'] }]);
});

test('unsupported characters are reported, and removed only when asked', () => {
  const [candidate] = parse('Paneer Tikka (Half) 120').candidates;
  assert.equal(candidate!.name, 'Paneer Tikka (Half)');
  const rows = rowsFromCandidates([candidate!]).map(r => ({ ...r, tax: '5', category: 'Starters' }));
  const issues = menuRowIssues(rows).get(rows[0]!.id)!;
  assert.ok(issues.some(issue => issue.level === 'error' && issue.field === 'name' && /"\(" "\)"/.test(issue.message)));
  assert.deepEqual(unsupportedCharacters('A & B, C.'), ['&', ',', '.']);
  assert.equal(withoutUnsupportedCharacters('Paneer Tikka (Half)'), 'Paneer Tikka Half');
});

test('required fields: price, category, tax and unit must be completed; excluded rows are not checked', () => {
  const blank = row({ name: 'Tea', price: '', category: '', tax: '', unit: '' });
  const errors = menuRowIssues([blank]).get(blank.id)!.filter(issue => issue.level === 'error').map(issue => issue.field);
  assert.deepEqual(errors.sort(), ['category', 'price', 'tax', 'unit']);
  assert.equal(menuRowsReady([blank], menuRowIssues([blank])), false);
  const excluded = { ...blank, include: false };
  assert.deepEqual(menuRowIssues([excluded]).get(excluded.id), []);
  const done = row({ name: 'Tea', price: '10' });
  assert.equal(menuRowsReady([done, excluded], menuRowIssues([done, excluded])), true);
  assert.equal(menuRowsReady([excluded], menuRowIssues([excluded])), false);
  const bad = row({ name: 'Tea', price: '1O' });
  assert.ok(menuRowIssues([bad]).get(bad.id)!.some(issue => issue.field === 'price' && issue.level === 'error'));
});

test('duplicates and variants among included rows are warnings', () => {
  const a = row({ name: 'Masala Tea', price: '20' }), b = row({ name: 'Masala Tea', price: '20' }), c = row({ name: 'Masala Tea', price: '30' });
  const issues = menuRowIssues([a, b, c]);
  assert.match(issues.get(b.id)![0]!.message, /Possible duplicate of row 1/);
  // The import skips only exact copies (it compares exact values), so a copy written differently is a variant.
  const d = row({ name: 'masala  tea', price: '20' });
  assert.match(menuRowIssues([a, d]).get(d.id)![0]!.message, /Possible variant: same name as row 1/);
  assert.match(issues.get(c.id)![0]!.message, /Possible variant: same name as row 1/);
  assert.deepEqual(issues.get(a.id), []);
  assert.equal(menuRowsReady([a, b, c], issues), true);
});

test('import CSV is the exact 14-column Excel format and passes the existing parser', () => {
  const rows = [row({ name: 'Paneer Tikka', regionalName: 'पनीर टिक्का', price: '220', category: 'Starters', tax: '5', unit: 'Number' }),
    row({ name: 'Skip me', price: '10', include: false }), row({ name: 'Lassi', price: '60.50', category: 'Beverages', tax: '12', unit: 'Bottle' })];
  const { csv, rowIds } = buildMenuImportCsv(rows);
  const lines = csv.trimEnd().split('\r\n');
  assert.equal(lines[0], PRODUCT_COLUMNS.join(','));
  assert.equal(lines[1], 'Paneer Tikka,पनीर टिक्का,220,220,0,0,Starters,,5,,Number,0,no,');
  assert.equal(lines[2], 'Lassi,,60.50,60.50,0,0,Beverages,,12,,Bottle,0,no,');
  assert.equal(lines.length, 3);
  assert.deepEqual(rowIds, [rows[0]!.id, rows[2]!.id]);
  assert.equal(menuRowIdForCsvRow(rowIds, 3), rows[2]!.id);
  const preview = parseProductCsv(csv);
  assert.deepEqual(preview.headerErrors, []);
  assert.deepEqual(preview.rows.flatMap(r => r.errors), []);
});

test('image sizing keeps the whole menu: rotation swaps sides, large photos shrink, small ones grow', () => {
  assert.deepEqual(menuImageSize(4000, 3000, 0), { width: 2576, height: 1932, scale: 0.644 });
  assert.deepEqual(menuImageSize(4000, 3000, 90), { width: 1932, height: 2576, scale: 0.644 });
  assert.deepEqual(menuImageSize(800, 600, 0), { width: 1600, height: 1200, scale: 2 });
  assert.deepEqual(menuImageSize(1600, 1200, 180), { width: 1600, height: 1200, scale: 1 });
  assert.equal(nextMenuRotation(0, -90), 270); assert.equal(nextMenuRotation(270, 90), 0);
});

// A word 20 px high, 10 px per character, at (x, y).
const word = (text: string, x: number, y: number, extra: Partial<OcrWord> = {}): OcrWord =>
  ({ text, confidence: 95, x0: x, y0: y, x1: x + text.length * 10, y1: y + 20, ...extra });
const phrase = (text: string, x: number, y: number, extra: Partial<OcrWord> = {}) => {
  let left = x;
  return text.split(' ').map(part => { const entry = word(part, left, y, extra); left = entry.x1 + 8; return entry; });
};

test('word positions: a price far right joins its name; a number inside the name stays in the name', () => {
  const words = [...phrase('STARTERS', 0, 0), ...phrase('Paneer 65', 0, 40), ...phrase('220', 300, 40), ...phrase('Chicken Tikka', 0, 80), ...phrase('300', 300, 82)];
  const result = parseMenuText(linesFromOcrWords(words));
  assert.deepEqual(result.candidates.map(c => [c.name, c.price, c.category, c.flags.length]),
    [['Paneer 65', '220', 'STARTERS', 0], ['Chicken Tikka', '300', 'STARTERS', 0]]);
});

test('word positions: a symbol that was not read does not split the name', () => {
  // "Hot & Sour Soup 120" with the "&" missing: a wider gap after "Hot".
  const words = [...phrase('SOUP', 0, 0), word('Hot', 0, 40), ...phrase('Sour Soup', 60, 40), word('120', 300, 40)];
  assert.deepEqual(parseMenuText(linesFromOcrWords(words)).candidates.map(c => [c.name, c.price]), [['Hot Sour Soup', '120']]);
});

test('word positions: two columns stay apart and keep their own headings', () => {
  const words = [...phrase('TEA', 0, 0), ...phrase('Masala Tea', 0, 40), word('20', 250, 40),
    ...phrase('SNACKS', 500, 0), ...phrase('Veg Puff', 500, 40), word('30', 750, 40)];
  assert.deepEqual(parseMenuText(linesFromOcrWords(words)).candidates.map(c => [c.name, c.price, c.category]),
    [['Masala Tea', '20', 'TEA'], ['Veg Puff', '30', 'SNACKS']]);
});

test('menus printed in capitals: a heading re-read from a ribbon is the category; an item without a price is not a heading', () => {
  const words = [word('SANDWICH', 0, 0, { heading: true }), word('J', 100, 0, { heading: true }),
    ...phrase('CLASSIC AMERICAN', 0, 40), ...phrase('GRILL CHEESE', 0, 80), word('59/-', 300, 80),
    ...phrase('VEG GRILL', 0, 120), word('69/-', 300, 120), ...phrase('CORN CHEESE', 0, 160), word('79/-', 300, 160),
    ...phrase('PANEER GRILL', 0, 200), word('89/-', 300, 200)];
  const result = parseMenuText(linesFromOcrWords(words));
  assert.deepEqual(result.headings, ['SANDWICH']);
  assert.deepEqual(result.candidates.map(c => [c.name, c.price, c.category]), [['CLASSIC AMERICAN', '', 'SANDWICH'],
    ['GRILL CHEESE', '59', 'SANDWICH'], ['VEG GRILL', '69', 'SANDWICH'], ['CORN CHEESE', '79', 'SANDWICH'], ['PANEER GRILL', '89', 'SANDWICH']]);
  assert.ok(result.candidates[0]!.flags.includes('missing-price'));
});

test('a new block of products with no heading read gets no category instead of the previous one', () => {
  const result = parse('CHAI\nGinger Tea 20\nMasala Chai 25\n\nCold Coffee 49\nCaramel Coffee 59');
  assert.deepEqual(result.candidates.map(c => [c.name, c.category]),
    [['Ginger Tea', 'CHAI'], ['Masala Chai', 'CHAI'], ['Cold Coffee', ''], ['Caramel Coffee', '']]);
});

// ---- Existing categories only ----
test('menu headings select an existing category only when exactly one matches; nothing is created', () => {
  const existing = ['Soups', 'Veg Starters', 'Beverages', 'beverages '];
  assert.equal(matchExistingCategory('SOUP', existing), 'Soups');
  assert.equal(matchExistingCategory('VEG STARTERS:', existing), 'Veg Starters');
  assert.equal(matchExistingCategory('Desserts', existing), '');
  assert.equal(matchExistingCategory('Beverages', existing), '', 'two existing categories match: the user chooses');
  const result = parse('SOUP\nTomato Soup 120\n\nDESSERTS\nGulab Jamun 40');
  const rows = rowsFromCandidates(result.candidates, existing);
  assert.deepEqual(rows.map(r => [r.category, r.heading]), [['Soups', 'SOUP'], ['', 'DESSERTS']]);
  const before = rowsFromCandidates(result.candidates);
  assert.deepEqual(fillMenuCategories(before, existing).map(r => r.category), ['Soups', ''], 'categories loaded later fill matching rows');
  const issues = menuRowIssues(rows.map(r => ({ ...r, tax: '5' })), existing);
  assert.match(issues.get(rows[1]!.id)![0]!.message, /Select an existing category\. The menu heading "DESSERTS"/);
  const typed = row({ name: 'Tea', price: '20', category: 'New Category' });
  assert.match(menuRowIssues([typed], existing).get(typed.id)![0]!.message, /does not exist in this outlet/);
  const symbol = row({ name: 'Tea', price: '20', category: 'Tea & Coffee' });
  assert.match(menuRowIssues([symbol], ['Tea & Coffee']).get(symbol.id)![0]!.message, /Select another existing category/);
});

// ---- English + Marathi ----
const bilingual = (text: string) => parseMenuText(paragraphsFromText(text), { bilingual: true });
const names = (result: ReturnType<typeof bilingual>) => result.candidates.map(c => [c.name, c.regionalName, c.price]);

test('English + Marathi on the same row: English is the product name, Marathi the regional name', () => {
  const result = bilingual('SOUTH INDIAN\nMasala Dosa मसाला डोसा 80\nPlain Dosa साधा डोसा ₹60\nIdli इडली Rs. 40');
  assert.deepEqual(names(result), [['Masala Dosa', 'मसाला डोसा', '80'], ['Plain Dosa', 'साधा डोसा', '60'], ['Idli', 'इडली', '40']]);
  assert.ok(result.candidates.every(c => !c.flags.length));
});

test('English + Marathi stacked: the Marathi line below an English product is its regional name, not a product or heading', () => {
  const result = bilingual('MAIN COURSE\nमुख्य जेवण\nPaneer Masala 150\nपनीर मसाला\nVeg Thali\nव्हेज थाळी १२०\nDal Fry 90');
  assert.deepEqual(names(result), [['Paneer Masala', 'पनीर मसाला', '150'], ['Veg Thali', 'व्हेज थाळी', '120'], ['Dal Fry', '', '90']]);
  assert.deepEqual(result.headings, ['MAIN COURSE']);
  assert.ok(result.candidates.every(c => c.category === 'MAIN COURSE'));
  assert.ok(result.candidates[2]!.flags.includes('regional-missing'), 'a product without a Marathi name on a Marathi menu is marked');
  const rows = rowsFromCandidates(result.candidates);
  assert.ok(rows.every(r => r.include), 'a missing regional name does not exclude a product');
  const issues = menuRowIssues(rows.map(r => ({ ...r, tax: '5', category: 'Main' })));
  assert.ok(issues.get(rows[2]!.id)!.every(issue => issue.level === 'warning'), 'Regional Name is optional: only a warning');
});

test('a Marathi line with a different price below a priced English line is not merged into it', () => {
  const result = bilingual('Tea 20\nकॉफी 30');
  assert.deepEqual(names(result), [['Tea', '', '20'], ['', 'कॉफी', '30']]);
  assert.ok(result.candidates[1]!.flags.includes('regional-only'));
  assert.equal(rowsFromCandidates(result.candidates)[1]!.include, false, 'a Marathi-only product starts excluded; Marathi never fills Product Name');
});

test('separate English and Marathi sections: matched in order only when the prices agree', () => {
  const matched = bilingual('SNACKS\nMisal Pav 80\nVada Pav 25\nKanda Poha 35\n\nनाश्ता\nमिसळ पाव 80\nवडा पाव 25\nकांदा पोहे 35');
  assert.deepEqual(names(matched), [['Misal Pav', 'मिसळ पाव', '80'], ['Vada Pav', 'वडा पाव', '25'], ['Kanda Poha', 'कांदा पोहे', '35']]);
  assert.ok(matched.candidates.every(c => c.flags.includes('regional-by-order')), 'order matches are marked for checking');
  assert.ok(rowsFromCandidates(matched.candidates).every(r => r.include));
  const uncertain = bilingual('SNACKS\nMisal Pav 80\nVada Pav 25\n\nनाश्ता\nमिसळ पाव 90\nवडा पाव 25');
  assert.deepEqual(names(uncertain), [['Misal Pav', '', '80'], ['Vada Pav', '', '25'], ['', 'मिसळ पाव', '90'], ['', 'वडा पाव', '25']]);
  assert.ok(uncertain.candidates.slice(0, 2).every(c => c.flags.includes('regional-missing')), 'unmatched English rows are marked');
});

test('English mode leaves Regional Name blank when the menu has no Marathi; no Marathi warnings', () => {
  const result = parse('Masala Dosa 80\nIdli 40');
  assert.ok(result.candidates.every(c => !c.regionalName && !c.flags.length));
  const english = bilingual('Masala Dosa 80\nIdli 40');
  assert.ok(english.candidates.every(c => !c.flags.includes('regional-missing')), 'no warning when the menu shows no Marathi at all');
});

test('English and Marathi sections side by side, read as one line: the same price joins them into one product', () => {
  const result = bilingual('SNACKS नाश्ता\nMasala Dosa 80 मसाला डोसा 80\nIdli 40 इडली 40\nUpma 50 उपमा 55');
  assert.deepEqual(names(result), [['Masala Dosa', 'मसाला डोसा', '80'], ['Idli', 'इडली', '40'], ['Upma', '', '50'], ['', 'उपमा', '55']]);
  assert.ok(result.candidates.every(c => c.category === 'SNACKS'), 'a heading in both scripts keeps the English words');
  assert.ok(result.candidates[0]!.flags.includes('regional-by-order') && !result.candidates[0]!.flags.includes('split-line'));
  assert.ok(result.candidates[2]!.flags.includes('split-line'), 'different prices stay separate and are marked');
});

// ---- Real-menu rules: word positions, second readings, Marathi words ----
test('a number far beyond a row\'s price (a mark on a photo) is not a second price; Half / Full prices side by side are', () => {
  const stray = [...phrase('SOUP', 0, 0), ...phrase('Veg Manchow soup', 0, 40), word('120', 300, 40), word('4', 860, 40)];
  assert.deepEqual(parseMenuText(linesFromOcrWords(stray)).candidates.map(c => [c.name, c.price, c.flags.join()]), [['Veg Manchow soup', '120', '']]);
  const halfFull = [...phrase('BIRYANI', 0, 0), ...phrase('Chicken Biryani', 0, 40), word('180', 300, 40), word('320', 360, 40)];
  const both = parseMenuText(linesFromOcrWords(halfFull)).candidates[0]!;
  assert.deepEqual([both.price, both.prices, both.flags.includes('several-prices')], ['', ['180', '320'], true], 'two prices are offered, not chosen');
});

test('"&" in a name is kept as printed (the import still reports it as unsupported)', () => {
  const words = [...phrase('SOUP', 0, 0), ...phrase('Hot & Sour Veg soup', 0, 40), word('120', 300, 40)];
  const candidate = parseMenuText(linesFromOcrWords(words)).candidates[0]!;
  assert.equal(candidate.name, 'Hot & Sour Veg soup');
  const issues = menuRowIssues(rowsFromCandidates([candidate]).map(r => ({ ...r, tax: '5', category: 'Soup' })));
  assert.match([...issues.values()][0]![0]!.message, /contains "&"/);
});

test('a price read differently a second time: both readings are offered and the row starts excluded', () => {
  const words = [...phrase('SOUTH INDIAN', 0, 0), ...phrase('Mix veg uttappam', 0, 40), word('10', 300, 40, { otherPrice: '110' }),
    ...phrase('Masala Dosa', 0, 80), word('80', 300, 80, { otherPrice: '80' })];
  const candidates = parseMenuText(linesFromOcrWords(words)).candidates;
  assert.deepEqual(candidates.map(c => [c.name, c.price, c.prices.join('/'), c.flags.join()]), [['Mix veg uttappam', '', '10/110', 'price-check'], ['Masala Dosa', '80', '80', '']]);
  const rows = rowsFromCandidates(candidates);
  assert.equal(rows[0]!.include, false);
  assert.match(menuRowIssues(rows).get(rows[0]!.id)![0]!.message, /read two ways \(10, 110\)/);
});

test('Marathi words: only clearly read names or Devanagari prices are kept, and the more confident reading of a spot wins', () => {
  const english = [word('Masala', 0, 40), word('Dosa', 70, 40), word('80', 400, 40), word('SOUP', 0, 0, { confidence: 90 })];
  const marathi = [word('मसाला', 140, 40, { confidence: 88 }), word('डोसा', 200, 40, { confidence: 86 }),
    word('यय', 0, 0, { confidence: 60 }), word('क', 300, 80, { confidence: 95 }), word('सूप', 0, 0, { confidence: 80 }), word('८०', 500, 80, { confidence: 70 })];
  const merged = mergeMarathiWords(english, marathi).map(w => w.text);
  assert.deepEqual(merged, ['Masala', 'Dosa', '80', 'SOUP', 'मसाला', 'डोसा', '८०'],
    'noise (low confidence, one letter, or covering a more confident English word) is dropped');
  const lines = linesFromOcrWords(mergeMarathiWords(english.slice(0, 3), marathi.slice(0, 2)), { bilingual: true });
  assert.deepEqual(parseMenuText(lines, { bilingual: true }).candidates.map(c => [c.name, c.regionalName, c.price]), [['Masala Dosa', 'मसाला डोसा', '80']]);
});

test('English + Marathi: an English name and a priced Marathi name in the column beside it are one product', () => {
  const words = [...phrase('Idli', 0, 40), ...phrase('इडली', 220, 40), word('40', 420, 40), ...phrase('Plain Dosa', 0, 80), ...phrase('साधा डोसा', 220, 80), word('60', 420, 80)];
  const candidates = parseMenuText(linesFromOcrWords(words, { bilingual: true }), { bilingual: true }).candidates;
  assert.deepEqual(candidates.map(c => [c.name, c.regionalName, c.price]), [['Idli', 'इडली', '40'], ['Plain Dosa', 'साधा डोसा', '60']]);
  const english = parseMenuText(linesFromOcrWords(words), {}).candidates;
  assert.ok(english.every(c => !c.regionalName || c.name !== 'Idli'), 'without English + Marathi, the columns are not joined across the wide gap');
});

test('menu headings match existing outlet categories despite case, spacing, punctuation and plurals', () => {
  const existing = ['Soups', 'Veg Starters', 'Non-Veg  Starters', 'South Indian', 'Sandwiches', 'Curries', 'Tea and Coffee', 'Desserts'];
  for (const [heading, category] of [['SOUP', 'Soups'], ['VEG STARTERS', 'Veg Starters'], ['NON VEG STARTERS', 'Non-Veg  Starters'],
    ['Nonveg Starter', 'Non-Veg  Starters'], ['  south   indian ', 'South Indian'], ['SANDWICH', 'Sandwiches'], ['CURRY', 'Curries'],
    ['TEA & COFFEE', 'Tea and Coffee'], ['Coffee & Tea', 'Tea and Coffee'], ['DESSERT:', 'Desserts']] as const) {
    assert.equal(matchExistingCategory(heading, existing), category, heading);
  }
  for (const heading of ['STARTERS', 'MAIN COURSE', 'VEG', '---']) assert.equal(matchExistingCategory(heading, existing), '', heading);
});

test('every product under a heading takes its existing category until the next heading', () => {
  const existing = ['Soups', 'Veg Starters', 'Non Veg Starters', 'South Indian'];
  const result = parse('SOUP\nTomato soup 120\nHot & Sour Veg soup 120\n\nVEG STARTERS\nVeg Manchurian 200\nPaneer Chilly 250\nCrispy Corn 210\n\n'
    + 'NON VEG STARTERS\nChicken Chilly 280\n\nSOUTH INDIAN\nMasala Dosa 120\nMix veg uttappam 110');
  assert.deepEqual(rowsFromCandidates(result.candidates, existing).map(r => [r.name, r.category]), [
    ['Tomato soup', 'Soups'], ['Hot & Sour Veg soup', 'Soups'], ['Veg Manchurian', 'Veg Starters'], ['Paneer Chilly', 'Veg Starters'],
    ['Crispy Corn', 'Veg Starters'], ['Chicken Chilly', 'Non Veg Starters'], ['Masala Dosa', 'South Indian'], ['Mix veg uttappam', 'South Indian']]);
});

test('ambiguous headings, same-named categories and unclear headings are not assigned; the user is told why', () => {
  const result = parse('SOUP\nTomato soup 120');
  const twoMatch = rowsFromCandidates(result.candidates, ['Soup', 'Soups']).map(r => ({ ...r, tax: '5' }));
  assert.equal(twoMatch[0]!.category, '', 'Soup and Soups both match SOUP');
  assert.match(menuRowIssues(twoMatch, ['Soup', 'Soups']).get(twoMatch[0]!.id)![0]!.message, /matches more than one existing category \(Soup, Soups\)/);
  const sameName = rowsFromCandidates(result.candidates, ['Soups', 'Soups']).map(r => ({ ...r, tax: '5' }));
  assert.equal(sameName[0]!.category, '');
  assert.match(menuRowIssues(sameName, ['Soups', 'Soups']).get(sameName[0]!.id)![0]!.message, /2 categories named "Soups"/);
  const unclear = parseMenuText([[{ text: 'SOUP', confidence: 52 }, { text: 'Tomato soup 120', confidence: 95 }]]);
  const rows = rowsFromCandidates(unclear.candidates, ['Soups']).map(r => ({ ...r, tax: '5' }));
  assert.deepEqual(rows.map(r => [r.category, r.heading, r.headingUnclear]), [['', 'SOUP', true]]);
  assert.match(menuRowIssues(rows, ['Soups']).get(rows[0]!.id)![0]!.message, /was not read clearly/);
  assert.equal(fillMenuCategories(rows, ['Soups'])[0]!.category, '', 'an unclear heading is not used later either');
});

test('a category chosen by the user is kept when categories load or reload; Extract Again rebuilds from the new reading', () => {
  const result = parse('SOUP\nTomato soup 120\nVeg Manchow soup 120');
  const rows = rowsFromCandidates(result.candidates);
  const chosen = [{ ...rows[0]!, category: 'Starters' }, rows[1]!];
  assert.deepEqual(fillMenuCategories(chosen, ['Soups', 'Starters']).map(r => r.category), ['Starters', 'Soups']);
  assert.deepEqual(rowsFromCandidates(result.candidates, ['Soups', 'Starters']).map(r => r.category), ['Soups', 'Soups']);
});

// ---- Marathi menus and the separate confidence checks ----
const marathiMenu = (text: string) => parseMenuText(paragraphsFromText(text), { marathi: true });
test('Marathi menu: Marathi names (matras, conjuncts) are Product Names, Regional Name stays blank, Devanagari and Arabic prices', () => {
  const result = marathiMenu('३. व्हेज स्पेशल\nदाल फ्राय ९०\nपनीर टिक्का मसाला 150\nव्हेज कोल्हापुरी ११०\nमिक्स व्हेज हंडी 220');
  assert.deepEqual(result.headings, ['व्हेज स्पेशल'], 'a number or icon mark before the heading is not part of it');
  assert.deepEqual(result.candidates.map(c => [c.name, c.regionalName, c.price, c.category]), [
    ['दाल फ्राय', '', '90', 'व्हेज स्पेशल'], ['पनीर टिक्का मसाला', '', '150', 'व्हेज स्पेशल'], ['व्हेज कोल्हापुरी', '', '110', 'व्हेज स्पेशल'], ['मिक्स व्हेज हंडी', '', '220', 'व्हेज स्पेशल']]);
  assert.equal(matchExistingCategory('व्हेज स्पेशल', ['व्हेज  स्पेशल', 'नॉन व्हेज']), 'व्हेज  स्पेशल', 'Marathi headings match existing Marathi categories');
  const stray = marathiMenu('पालक Ab 90');
  assert.deepEqual(stray.candidates.map(c => [c.name, c.regionalName, c.flags.includes('extra-words')]), [['पालक', '', true]], 'stray Latin letters are left out and flagged');
});

test('logo fragments are not headings; an unreadable heading between sections leaves the next products without a category', () => {
  const result = parseMenuText([[{ text: 'भः', confidence: 46 }, { text: 'न्न', confidence: 57 }, { text: 'SOUP', confidence: 90 }, { text: 'Tomato soup 120', confidence: 95 },
    { text: 'correc', confidence: 70 }, { text: 'Cold Coffee 49', confidence: 90 }]]);
  assert.deepEqual(result.headings, ['SOUP']);
  assert.deepEqual(result.candidates.filter(c => c.price).map(c => [c.name, c.category]), [['Tomato soup', 'SOUP'], ['Cold Coffee', '']]);
});

test('the rupee sign read as "x", "%" or "¥" is the rupee sign, not part of the price', () => {
  assert.equal(normalizeMenuLine('Meatloaf x80'), 'Meatloaf ₹80');
  assert.equal(normalizeMenuLine('Ribs %10/-'), 'Ribs ₹10/-');
  assert.equal(normalizeMenuLine('Pack x 2'), 'Pack x 2', 'a quantity is not changed');
  assert.deepEqual(parse('Barbecue Ribs x10').candidates.map(c => [c.name, c.price]), [['Barbecue Ribs', '10']]);
});

test('separate checks: a doubtful name word or price, a second reading that disagrees, or a name starting late hold the row back', () => {
  const line = (fields: Partial<OcrLine>): OcrLine => ({ text: 'Paneer Tikka 220', confidence: 92, name: 'Paneer Tikka', price: '220', ...fields });
  const read = (fields: Partial<OcrLine>) => rowsFromCandidates(parseMenuText([[line(fields)]]).candidates)[0]!;
  assert.equal(read({ nameConfidence: 90, priceConfidence: 90, otherName: 'Paneer Tikka' }).include, true, 'agreeing, clear readings are included');
  const unclearName = read({ nameConfidence: 45 });
  assert.ok(!unclearName.include && unclearName.flags.includes('name-unclear'));
  const unclearPrice = read({ priceConfidence: 50 });
  assert.ok(!unclearPrice.include && unclearPrice.flags.includes('price-unclear'));
  const twoWays = read({ otherName: 'Paneer Tikks' });
  assert.ok(!twoWays.include && twoWays.flags.includes('name-check') && twoWays.name === 'Paneer Tikka', 'the first reading is kept; the second is only shown');
  assert.match(menuRowIssues([{ ...twoWays, include: true, tax: '5', category: 'Snacks' }]).get(twoWays.id)!.map(i => i.message).join(' '), /read two ways \("Paneer Tikka" and "Paneer Tikks"\)/);
  const late = read({ nameStartsLate: true });
  assert.ok(!late.include && late.flags.includes('name-start'));
});

test('word positions: a name starting right of its column, and a centred heading above its list', () => {
  const w = (text: string, x0: number, y0: number, confidence = 95): OcrWord => ({ text, confidence, x0, y0, x1: x0 + text.length * 12, y1: y0 + 20 });
  const words = [w('Western', 90, 0), w('Dishes', 186, 0),
    ...['Dal Fry', 'Paneer Butter', 'Veg Kolhapuri', 'Mix Veg'].flatMap((name, row) => {
      let x = 20;
      return [...name.split(' ').map(part => { const word = w(part, x, 40 + row * 34); x = word.x1 + 10; return word; }), w('120', 400, 40 + row * 34)];
    }),
    w('Kofta', 110, 40 + 4 * 34), w('130', 400, 40 + 4 * 34)];
  const lines = linesFromOcrWords(words).flat();
  assert.equal(lines[0]!.text, 'Western Dishes', 'the centred heading starts the column of the list below it');
  assert.ok(lines.find(l => l.name === 'Kofta')!.nameStartsLate, 'a name starting where the others have their second word is flagged');
  assert.ok(!lines.find(l => l.name === 'Dal Fry')!.nameStartsLate);
  const result = parseMenuText(linesFromOcrWords(words));
  assert.deepEqual(result.candidates.map(c => [c.name, c.category]), [['Dal Fry', 'Western Dishes'], ['Paneer Butter', 'Western Dishes'], ['Veg Kolhapuri', 'Western Dishes'],
    ['Mix Veg', 'Western Dishes'], ['Kofta', '']], 'the misplaced name gets no category rather than a guessed one');
});

test('a price far from every nearby price in its section is held for checking; cheaper sections are not', () => {
  const result = parse('STARTERS\nChicken Bhuna 260\nChicken Hariyali Kabab 26\nChicken Majestic 260\nChicken Tikka 300\n\nBEVERAGES\nMasala Tea 20\nLime Soda 30');
  const rows = rowsFromCandidates(result.candidates);
  assert.deepEqual(rows.map(r => [r.name, r.include]), [['Chicken Bhuna', true], ['Chicken Hariyali Kabab', false], ['Chicken Majestic', true], ['Chicken Tikka', true], ['Masala Tea', true], ['Lime Soda', true]]);
  assert.match(menuRowIssues([{ ...rows[1]!, include: true, tax: '5', category: 'Snacks' }]).get(rows[1]!.id)!.map(i => i.message).join(' '), /very different from the other prices/);
  const marathi = marathiMenu('दाल फ्राय 90\nदाल तडका 1070\nआलू मटर 90\nशेव भाजी 90');
  assert.ok(marathi.candidates[1]!.flags.includes('price-outlier'), '1070 among 90s');
});

test('English + Marathi on a Marathi-only menu: English "words" under clear Marathi words are misreadings and give way', () => {
  const box = (text: string, x0: number, confidence: number): OcrWord => ({ text, confidence, x0, y0: 0, x1: x0 + 60, y1: 20 });
  const english = [box('Wet', 0, 70), box('Heh!', 70, 65), box('90', 300, 95)];
  const marathi = [box('दाल', 0, 92), box('फ्राय', 70, 90)];
  assert.equal(marathiCoverage(english, marathi), 1);
  assert.deepEqual(mergeMarathiWords(english, marathi).map(w => w.text).sort(), ['90', 'Heh!', 'Wet'], 'normally clear English words are kept');
  assert.deepEqual(mergeMarathiWords(english, marathi, { preferMarathi: true }).map(w => w.text).sort(), ['90', 'दाल', 'फ्राय'].sort());
  const bilingualMenu = [box('Paneer', 0, 92), box('Tikka', 70, 90), box('पनीर', 150, 88)];
  assert.equal(marathiCoverage(bilingualMenu, [box('पनीर', 150, 88)]), 0, 'English names beside Marathi names are not covered');
});


// ---- Real menu photograph (supplied red restaurant menu, 46 products in 4 sections) ----
// The OCR output of that photo exactly as menuOcr.ts produced it (text only; the photo is not
// stored here). Blocks 1 and 5-8 were read from the food photographs printed on the menu.
const ocrLine = (text: string, confidence: number): OcrLine => ({ text, confidence });
const PHOTO_OCR: OcrLine[][] = [[{"text":"ERT","confidence":44},{"text":"Soup","confidence":84},{"text":"Tomato soup 120","confidence":96,"name":"Tomato soup","price":"120","nameConfidence":96,"priceConfidence":96,"otherName":"Tomato soup"},{"text":"Hot & Sour Veg soup 120","confidence":94.8,"name":"Hot & Sour Veg soup","price":"120","nameConfidence":93,"priceConfidence":96,"otherName":"Hot & Sour Veg soup"},{"text":"Veg Manchow soup 120","confidence":95,"name":"Veg Manchow soup","price":"120","nameConfidence":93,"priceConfidence":96,"otherName":"Veg Manchow soup"},{"text":"Chicken manchow soup 150","confidence":94.2,"name":"Chicken manchow soup","price":"150","nameConfidence":92,"priceConfidence":96,"otherName":"Chicken manchow soup"},{"text":"VEG STARTERS","confidence":89.5},{"text":"Veg Manchurian 180","confidence":95.7,"name":"Veg Manchurian","price":"180","nameConfidence":95,"priceConfidence":96,"otherName":"Veg Manchurian"},{"text":"Paneer Chilly 210","confidence":95.3,"name":"Paneer Chilly","price":"210","nameConfidence":94,"priceConfidence":96,"otherName":"Paneer Chilly"},{"text":"Paneer Manchurian 200","confidence":94,"name":"Paneer Manchurian","price":"200","nameConfidence":90,"priceConfidence":96,"otherName":"Paneer Manchurian"},{"text":"Crispy Corn 180","confidence":92.7,"name":"Crispy Corn","price":"180","nameConfidence":87,"priceConfidence":96,"otherName":"Crispy Corn"},{"text":"Mushroom Chilly 200","confidence":94.7,"name":"Mushroom Chilly","price":"200","nameConfidence":94,"priceConfidence":96,"otherName":"Mushroom Chilly"},{"text":"Mushroom Manchurian 200","confidence":96,"name":"Mushroom Manchurian","price":"200","nameConfidence":96,"priceConfidence":96,"otherName":"Mushroom Manchurian"},{"text":"Hara Bhara Kabab 220","confidence":91.8,"name":"Hara Bhara Kabab","price":"220","nameConfidence":89,"priceConfidence":91,"otherName":"Hara Bhara Kabab"},{"text":"Honey Chilly Patato 180","confidence":94.2,"name":"Honey Chilly Patato","price":"180","nameConfidence":92,"priceConfidence":96,"otherName":"Honey Chilly Patato"},{"text":"French Fries 150","confidence":95.7,"name":"French Fries","price":"150","nameConfidence":95,"priceConfidence":96,"otherName":"French Fries"},{"text":"Chana Roast 120","confidence":93,"name":"Chana Roast","price":"120","nameConfidence":89,"priceConfidence":96,"otherName":"Chana Roast"},{"text":"Paneer 65 220","confidence":94.3,"name":"Paneer 65","price":"220","nameConfidence":96,"priceConfidence":91,"otherName":"Paneer 65"},{"text":"Paneer Tikka 260","confidence":94.3,"name":"Paneer Tikka","price":"260","nameConfidence":91,"priceConfidence":96,"otherName":"Paneer Tikka"},{"text":"Paneer Malai tikka 280","confidence":90.8,"name":"Paneer Malai tikka","price":"280","nameConfidence":88,"priceConfidence":88,"otherName":"Paneer Malai tikka"},{"text":"Paneer Pakoda 250","confidence":93,"name":"Paneer Pakoda","price":"250","nameConfidence":90,"priceConfidence":96,"otherName":"Paneer Pakoda"},{"text":"Paneer Majestic 220","confidence":95.3,"name":"Paneer Majestic","price":"220","nameConfidence":95,"priceConfidence":95,"otherName":"Paneer Majestic"},{"text":"Veg Cutlet 220","confidence":92.7,"name":"Veg Cutlet","price":"220","nameConfidence":89,"priceConfidence":96,"otherName":"Veg Cutlet"},{"text":"SOUTH INDIAN","confidence":93},{"text":"Idli Sambhar 60","confidence":84,"name":"Idli Sambhar","price":"60","nameConfidence":66,"priceConfidence":96,"otherName":"|dli Sambhar"},{"text":"Plain Dosa 60","confidence":96,"name":"Plain Dosa","price":"60","nameConfidence":96,"priceConfidence":96,"otherName":"Plain Dosa"},{"text":"Masala Dosa 80","confidence":94.7,"name":"Masala Dosa","price":"80","nameConfidence":92,"priceConfidence":96,"otherName":"Masala Dosa"},{"text":"Cheese Dosa 120","confidence":95,"name":"Cheese Dosa","price":"120","nameConfidence":94,"priceConfidence":96,"otherName":"Cheese Dosa"},{"text":"Paneer Dosa 120","confidence":95.7,"name":"Paneer Dosa","price":"120","nameConfidence":96,"priceConfidence":95,"otherName":"Paneer Dosa"},{"text":"Onion Uttappam 90","confidence":88.3,"name":"Onion Uttappam","price":"90","nameConfidence":86,"priceConfidence":86,"otherName":"Onion Uttappam"},{"text":"Mix veg uttappam 10","confidence":93.5,"name":"Mix veg uttappam","price":"10","nameConfidence":90,"priceConfidence":96,"otherName":"Mix veg uttappam","otherPrice":"110"},{"text":"Hyderabadi masala dosa 110","confidence":92.8,"name":"Hyderabadi masala dosa","price":"110","nameConfidence":89,"priceConfidence":96,"otherName":"Hyderabadi masala dosa"},{"text":"Egg Masala dosa 100","confidence":92.5,"name":"Egg Masala dosa","price":"100","nameConfidence":90,"priceConfidence":97,"otherName":"Egg Masala dosa"}],[{"text":"N/","confidence":56},{"text":"re","confidence":57}],[{"text":"AY) 9) 23","confidence":52,"name":"AY) 9)","price":"23","nameConfidence":42,"priceConfidence":69}],[{"text":"NON VEG STARTERS","confidence":85}],[{"text":"Crispy Chicken 220","confidence":90.7,"name":"Crispy Chicken","price":"220","nameConfidence":80,"priceConfidence":96,"otherName":"Crispy Chicken"},{"text":"Chicken Roast 200","confidence":94,"name":"Chicken Roast","price":"200","nameConfidence":92,"priceConfidence":96,"otherName":"Chicken Roast"},{"text":"Chicken 65 210","confidence":93.3,"name":"Chicken 65","price":"210","nameConfidence":88,"priceConfidence":96,"otherName":"Chicken 65"},{"text":"Chilly Chicken Boneless 200","confidence":93.2,"name":"Chilly Chicken Boneless","price":"200","nameConfidence":90,"priceConfidence":96,"otherName":"Chilly Chicken Boneless"},{"text":"Chilly Chicken With Bone 220","confidence":93.8},{"text":"Chicken Manchurain 200","confidence":93.7,"name":"Chicken Manchurain","price":"200","nameConfidence":92,"priceConfidence":96,"otherName":"Chicken Manchurain"},{"text":"Chicken lollipop 250","confidence":94.7,"name":"Chicken lollipop","price":"250","nameConfidence":92,"priceConfidence":96,"otherName":"Chicken lollipop"},{"text":"Chicken Bhuna 260","confidence":91.7,"name":"Chicken Bhuna","price":"260","nameConfidence":89,"priceConfidence":96,"otherName":"Chicken Bhuna"},{"text":"Chicken Hariyali Kabab 260","confidence":94.2,"name":"Chicken Hariyali Kabab","price":"260","nameConfidence":91,"priceConfidence":95,"otherName":"Chicken Hariyali Kabab"},{"text":"Chicken Majestic 260","confidence":91.7,"name":"Chicken Majestic","price":"260","nameConfidence":87,"priceConfidence":96,"otherName":"Chicken Majestic"},{"text":"Chicken Banglori D Fry 280","confidence":92.6,"name":"Chicken Banglori D Fry","price":"280","nameConfidence":87,"priceConfidence":95,"otherName":"Chicken Banglori D Fry"},{"text":"Fish Tawa Fry 180","confidence":96,"name":"Fish Tawa Fry","price":"180","nameConfidence":96,"priceConfidence":96,"otherName":"Fish Tawa Fry"},{"text":"Chicken Tandoori 500","confidence":94.7,"name":"Chicken Tandoori","price":"500","nameConfidence":92,"priceConfidence":96,"otherName":"Chicken Tandoori"},{"text":"Chicken Tandoori Half 300","confidence":94,"name":"Chicken Tandoori Half","price":"300","nameConfidence":91,"priceConfidence":96,"otherName":"Chicken Tandoori Half"},{"text":"Chicken Afgani kabab 320","confidence":92.2,"name":"Chicken Afgani kabab","price":"320","nameConfidence":88,"priceConfidence":96,"otherName":"Chicken Afgani kabab"},{"text":"Chicken Tikka 300","confidence":93,"name":"Chicken Tikka","price":"300","nameConfidence":91,"priceConfidence":96,"otherName":"Chicken Tikka"},{"text":"Leg Piece Special 260","confidence":95,"name":"Leg Piece Special","price":"260","nameConfidence":92,"priceConfidence":96,"otherName":"Leg Piece Special"}],[{"text":"ify i”","confidence":46},{"text":"A 3)","confidence":54.5},{"text":"A","confidence":42}],[{"text":"Ns +7 55,","confidence":57},{"text":"we","confidence":49},{"text":"K.","confidence":64}],[{"text":"hy","confidence":45},{"text":"oy","confidence":61},{"text":"4","confidence":83},{"text":"734","confidence":70},{"text":"Ty","confidence":56}],[{"text":"I","confidence":93}]];
const PHOTO_MENU: Record<string, [string, number][]> = {"Soup":[["Tomato soup",120],["Hot & Sour Veg soup",120],["Veg Manchow soup",120],["Chicken manchow soup",150]],"VEG STARTERS":[["Veg Manchurian",180],["Paneer Chilly",210],["Paneer Manchurian",200],["Crispy Corn",180],["Mushroom Chilly",200],["Mushroom Manchurian",200],["Hara Bhara Kabab",220],["Honey Chilly Patato",180],["French Fries",150],["Chana Roast",120],["Paneer 65",220],["Paneer Tikka",260],["Paneer Malai tikka",280],["Paneer Pakoda",250],["Paneer Majestic",220],["Veg Cutlet",220]],"SOUTH INDIAN":[["Idli Sambhar",60],["Plain Dosa",60],["Masala Dosa",80],["Cheese Dosa",120],["Paneer Dosa",120],["Onion Uttappam",90],["Mix veg uttappam",110],["Hyderabadi masala dosa",110],["Egg Masala dosa",100]],"NON VEG STARTERS":[["Crispy Chicken",220],["Chicken Roast",200],["Chicken 65",210],["Chilly Chicken Boneless",200],["Chilly Chicken With Bone",220],["Chicken Manchurain",200],["Chicken lollipop",250],["Chicken Bhuna",260],["Chicken Hariyali Kabab",260],["Chicken Majestic",260],["Chicken Banglori D Fry",280],["Fish Tawa Fry",180],["Chicken Tandoori",500],["Chicken Tandoori Half",300],["Chicken Afgani kabab",320],["Chicken Tikka",300],["Leg Piece Special",260]]};

test('real photo: text read from the food photographs gives no products, headings or prices', () => {
  const parsed = parseMenuText(PHOTO_OCR);
  const expected = Object.entries(PHOTO_MENU).flatMap(([heading, items]) => items.map(([name, price]) => ({ heading, name, price: String(price) })));
  assert.equal(parsed.candidates.length, 46, 'Exactly the 46 products printed on the menu');
  assert.deepEqual(parsed.headings, ['Soup', 'VEG STARTERS', 'SOUTH INDIAN', 'NON VEG STARTERS']);
  assert.deepEqual(parsed.candidates.map(candidate => candidate.name), expected.map(item => item.name), 'Every name, in menu order');
  assert.deepEqual(parsed.candidates.map(candidate => candidate.category), expected.map(item => item.heading), 'Every product under its own heading');
  parsed.candidates.forEach((candidate, index) => assert.ok(candidate.prices.includes(expected[index]!.price), `${candidate.name}: the printed price is read`));
  assert.ok(!parsed.candidates.some(candidate => candidate.prices.includes('4')), 'A stray digit from a photo is never a price');
  for (const fragment of ['ify i', 'K.', 'oy', 'I', '4', '734', 'Ns +7 55,']) {
    assert.ok(parsed.unused.some(line => line.startsWith(fragment)), `"${fragment}" is kept under the lines not used`);
  }
});

test('real photo: only clearly read products start included; doubtful ones wait for review', () => {
  const rows = rowsFromCandidates(parseMenuText(PHOTO_OCR).candidates);
  const prices = Object.values(PHOTO_MENU).flat().map(([, price]) => String(price));
  const included = rows.filter(row => row.include);
  assert.ok(included.every(row => row.price === prices[rows.indexOf(row)]), 'Every included row has its printed price');
  assert.deepEqual(rows.filter(row => !row.include).map(row => row.name), ['Idli Sambhar', 'Mix veg uttappam'], 'Only the two doubtful readings wait for review');
});

test('a block of marks read from a picture is not menu content, whatever the marks are', () => {
  const menu: OcrLine[][] = [
    [ocrLine('DESSERTS', 92), ocrLine('Gulab Jamun 60', 94), ocrLine('Rasmalai 80', 93)],
    [ocrLine('Qz', 88), ocrLine('t.', 72), ocrLine('wu', 66), ocrLine('9', 90), ocrLine('Xo j', 81)],
  ];
  const parsed = parseMenuText(menu);
  assert.deepEqual(parsed.candidates.map(candidate => `${candidate.name} ${candidate.price}`), ['Gulab Jamun 60', 'Rasmalai 80']);
  assert.deepEqual(parsed.unused, ['Qz', 't.', 'wu', '9', 'Xo j']);
});

test('genuine short names and products without prices are kept', () => {
  const parsed = parseMenuText([
    [ocrLine('Tea 20', 95), ocrLine('7 Up 40', 93), ocrLine('Thali', 91), ocrLine('Pav 10', 94)],
    [ocrLine('चहा २०', 90)],
  ]);
  assert.deepEqual(parsed.candidates.map(candidate => candidate.name), ['Tea', '7 Up', 'Thali', 'Pav', 'चहा']);
  assert.ok(parsed.candidates[2]!.flags.includes('missing-price'), 'A clearly read product without a price is kept, flagged for its price');
  assert.deepEqual(parsed.unused, []);
});

test('names and prices printed in separate columns are still paired', () => {
  const parsed = parseMenuText([[ocrLine('SNACKS', 93), ocrLine('Samosa', 94), ocrLine('Kachori', 92)], [ocrLine('20', 95), ocrLine('25', 95)]]);
  assert.deepEqual(parsed.candidates.map(candidate => `${candidate.name} ${candidate.price}`), ['Samosa 20', 'Kachori 25']);
});

test('a heading in a block of its own still sets the category', () => {
  const parsed = parseMenuText([[ocrLine('BEVERAGES', 90)], [ocrLine('Cold Coffee 120', 94), ocrLine('Lassi 60', 93)]]);
  assert.deepEqual(parsed.headings, ['BEVERAGES']);
  assert.deepEqual(parsed.candidates.map(candidate => candidate.category), ['BEVERAGES', 'BEVERAGES']);
});

// ---- Menu sections across columns (word positions from the photo) ----
// A product with its price 200 px to the right of the name, at row y.
const menuItem = (name: string, price: string, x: number, y: number) => [...phrase(name, x, y), ...phrase(price, x + 200, y)];
const column = (names: string[], x: number, top: number, price = '100') => names.flatMap((name, row) => menuItem(name, price, x, top + row * 34));
const LEFT_MR = ['पनीर मसाला', 'दाल फ्राय', 'मिसळ पाव', 'वडा पाव'];
const RIGHT_MR = ['पाव भाजी', 'शेव भाजी', 'आलू मटर', 'भेंडी मसाला', 'कोबी भाजी'];

test('sections: a Marathi heading centred over two columns gives every product of both columns its category', () => {
  // The heading's centre (x 320) lies over the middle of the panel (x 0 to 640).
  const words = [...phrase('व्हेज स्पेशल', 261, 0), ...column(LEFT_MR, 0, 40), ...column(RIGHT_MR, 400, 40)];
  const result = parseMenuText(linesFromOcrWords(words), { marathi: true });
  assert.deepEqual(result.headings, ['व्हेज स्पेशल']);
  assert.equal(result.candidates.length, 9);
  assert.deepEqual(result.candidates.map(c => c.name).sort(), [...LEFT_MR, ...RIGHT_MR].sort());
  assert.ok(result.candidates.every(c => c.category === 'व्हेज स्पेशल'), JSON.stringify(result.candidates.map(c => [c.name, c.category])));
  // The heading keeps its printed Unicode text.
  assert.equal(result.headings[0], 'व्हेज स्पेशल'.normalize('NFC'));
});

test('sections: an English heading over the first column also covers the column beside it', () => {
  const words = [...phrase('MAIN COURSE', 0, 0), ...column(['Dal Fry', 'Paneer Masala', 'Veg Kolhapuri'], 0, 40), ...column(['Jeera Rice', 'Veg Pulao', 'Curd Rice'], 400, 40)];
  const result = parseMenuText(linesFromOcrWords(words));
  assert.deepEqual(result.headings, ['MAIN COURSE']);
  assert.deepEqual(result.candidates.map(c => [c.name, c.category]), [['Dal Fry', 'MAIN COURSE'], ['Paneer Masala', 'MAIN COURSE'], ['Veg Kolhapuri', 'MAIN COURSE'],
    ['Jeera Rice', 'MAIN COURSE'], ['Veg Pulao', 'MAIN COURSE'], ['Curd Rice', 'MAIN COURSE']]);
});

test('sections: two panels with their own headings keep separate categories', () => {
  const words = [...phrase('VEG', 0, 0), ...column(['Dal Fry', 'Paneer Masala'], 0, 40), ...phrase('NON VEG', 400, 0), ...column(['Chicken Curry', 'Mutton Masala'], 400, 40)];
  const result = parseMenuText(linesFromOcrWords(words));
  assert.deepEqual(result.headings, ['VEG', 'NON VEG']);
  assert.deepEqual(result.candidates.map(c => [c.name, c.category]), [['Dal Fry', 'VEG'], ['Paneer Masala', 'VEG'], ['Chicken Curry', 'NON VEG'], ['Mutton Masala', 'NON VEG']]);
});

test('sections: several headings in one column, and a second column with its own headings', () => {
  const words = [...phrase('SOUP', 0, 0), ...column(['Tomato Soup', 'Sweet Corn Soup'], 0, 40), ...phrase('RICE', 0, 120), ...column(['Jeera Rice', 'Veg Pulao'], 0, 160),
    ...phrase('DESSERTS', 400, 0), ...column(['Gulab Jamun', 'Rasmalai'], 400, 40)];
  const result = parseMenuText(linesFromOcrWords(words));
  assert.deepEqual(result.candidates.map(c => [c.name, c.category]), [['Tomato Soup', 'SOUP'], ['Sweet Corn Soup', 'SOUP'], ['Jeera Rice', 'RICE'], ['Veg Pulao', 'RICE'],
    ['Gulab Jamun', 'DESSERTS'], ['Rasmalai', 'DESSERTS']]);
});

test('sections: a column continued below a food photo keeps its category; a plain gap still leaves it for review', () => {
  const top = [...phrase('SOUP', 0, 0), ...column(['Tomato Soup', 'Sweet Corn Soup'], 0, 40)];
  const below = column(['Manchow Soup', 'Lemon Coriander Soup'], 0, 330);
  // Marks read from the photo between them (a separate block, not menu text).
  const photo = [word('Xo', 20, 200, { confidence: 45 }), word('j', 60, 230, { confidence: 45 })];
  const withPhoto = parseMenuText(linesFromOcrWords([...top, ...photo, ...below]));
  assert.deepEqual(withPhoto.candidates.map(c => c.category), ['SOUP', 'SOUP', 'SOUP', 'SOUP']);
  assert.ok(withPhoto.unused.includes('Xo'));
  const withoutPhoto = parseMenuText(linesFromOcrWords([...top, ...below]));
  assert.deepEqual(withoutPhoto.candidates.map(c => c.category), ['SOUP', 'SOUP', '', '']);
});

test('sections: a heading to the left of its products applies to them', () => {
  const words = [...phrase('DESSERTS', 0, 60), ...column(['Gulab Jamun', 'Rasmalai', 'Kulfi'], 200, 40)];
  const result = parseMenuText(linesFromOcrWords(words));
  assert.deepEqual(result.candidates.map(c => [c.name, c.category]), [['Gulab Jamun', 'DESSERTS'], ['Rasmalai', 'DESSERTS'], ['Kulfi', 'DESSERTS']]);
});

test('sections: a column far across the page, beyond the next column, is not joined to the section', () => {
  const words = [...phrase('STARTERS', 0, 0), ...column(['Paneer Tikka', 'Veg Crispy'], 0, 40), ...column(['Lassi', 'Buttermilk'], 1400, 40)];
  const result = parseMenuText(linesFromOcrWords(words));
  assert.deepEqual(result.candidates.map(c => [c.name, c.category]), [['Paneer Tikka', 'STARTERS'], ['Veg Crispy', 'STARTERS'], ['Lassi', ''], ['Buttermilk', '']]);
});

test('sections: text without a price that starts where a column starts stays in that column (not moved to the panel)', () => {
  const words = [...phrase('MEALS', 0, 0), ...column(['Veg Thali', 'Mini Meal'], 0, 40), ...phrase('Special Thali', 400, 40), ...column(['Jain Thali'], 400, 74)];
  assert.deepEqual(linesFromOcrWords(words).map(block => block.map(line => line.text)),
    [['MEALS', 'Veg Thali 100', 'Mini Meal 100'], ['Special Thali', 'Jain Thali 100']]);
});

test('typed text (no positions) keeps the earlier rule: a new block after products without a heading is left for review', () => {
  const result = parseMenuText(paragraphsFromText('STARTERS\nPaneer Tikka 200\nVeg Crispy 180\n\nLassi 60\nButtermilk 40'));
  assert.deepEqual(result.candidates.map(c => c.category), ['STARTERS', 'STARTERS', '', '']);
});

// ---- Regional (Marathi) category: shown for reference, never imported ----
test('regional category: a heading printed in both scripts keeps its Marathi text; the English text is the category', () => {
  const result = parseMenuText(paragraphsFromText('SNACKS नाश्ता\nSamosa 20\nKachori 25'), { bilingual: true });
  assert.deepEqual(result.candidates.map(c => [c.name, c.category, c.regionalCategory]), [['Samosa', 'SNACKS', 'नाश्ता'], ['Kachori', 'SNACKS', 'नाश्ता']]);
  assert.deepEqual(result.headings, ['SNACKS']);
});

test('regional category: a Marathi line under the English heading is its regional category, not an unused line', () => {
  const result = parseMenuText(paragraphsFromText('VEG SPECIAL\nव्हेज स्पेशल\nPaneer Butter Masala 220\nपनीर बटर मसाला'), { bilingual: true });
  assert.deepEqual(result.candidates.map(c => [c.name, c.regionalName, c.category, c.regionalCategory]),
    [['Paneer Butter Masala', 'पनीर बटर मसाला', 'VEG SPECIAL', 'व्हेज स्पेशल']]);
  assert.ok(!result.unused.includes('व्हेज स्पेशल'));
  // The review row shows it; the import CSV has no column for it.
  const rows = rowsFromCandidates(result.candidates, []);
  assert.equal(rows[0]!.regionalHeading, 'व्हेज स्पेशल');
  const { csv } = buildMenuImportCsv(rows.map(row => ({ ...row, category: 'VEG SPECIAL', tax: '5' })));
  assert.ok(!csv.includes('व्हेज स्पेशल'), csv);
  assert.ok(csv.includes('पनीर बटर मसाला'));
});

test('regional category: English-only and Marathi-only menus get none (nothing is translated)', () => {
  assert.ok(parseMenuText(paragraphsFromText('SNACKS\nSamosa 20')).candidates.every(c => !c.regionalCategory));
  assert.ok(parseMenuText(paragraphsFromText('नाश्ता\nसमोसा 20'), { marathi: true }).candidates.every(c => !c.regionalCategory && c.category === 'नाश्ता'));
});

// ---- Real Marathi menu photograph: one heading over two columns ----
// The OCR output (Marathi language, real Tesseract run) of a restaurant menu photo with one
// heading, व्हेज स्पेशल, over a 14-product left column and a 15-product right column, with food
// photos between them. The photo itself is not stored in the repository.
const MARATHI_PHOTO_OCR: OcrLine[][] = [
  [
    { text: '77', confidence: 52, box: { x0: 31, y0: 24, x1: 138, y1: 76 } }
  ],
  [
    { text: '4', confidence: 64, box: { x0: 60, y0: 434, x1: 78, y1: 458 } },
    { text: '3. व्हेज स्पेशल', confidence: 87.7, box: { x0: 64, y0: 460, x1: 328, y1: 535 } }
  ],
  [
    { text: 'दाल फ्राय 90', confidence: 94.7, name: 'दाल फ्राय', price: '90', nameConfidence: 94, priceConfidence: 94, otherName: 'दाल फ्राय', box: { x0: 60, y0: 582, x1: 371, y1: 608 } },
    { text: 'दाल तडका 100', confidence: 95.7, name: 'दाल तडका', price: '100', nameConfidence: 95, priceConfidence: 96, otherName: 'दाल तडका', box: { x0: 60, y0: 632, x1: 367, y1: 658 } },
    { text: 'आलू मटर 90', confidence: 95, name: 'आलू मटर', price: '90', nameConfidence: 95, priceConfidence: 95, otherName: 'आलू मटर', box: { x0: 58, y0: 665, x1: 368, y1: 723 } },
    { text: 'शेव भाजी 90', confidence: 95, name: 'शेव भाजी', price: '90', nameConfidence: 94, priceConfidence: 95, otherName: 'शेव भाजी', box: { x0: 62, y0: 723, x1: 370, y1: 758 } },
    { text: 'बैगन मसाला 90', confidence: 90.3, name: 'बैगन मसाला', price: '90', nameConfidence: 82, priceConfidence: 94, otherName: 'बैंगन मसाला', box: { x0: 60, y0: 771, x1: 370, y1: 808 } },
    { text: 'सोयाबिन फ्राय 90', confidence: 93, name: 'सोयाबिन फ्राय', price: '90', nameConfidence: 92, priceConfidence: 94, otherName: 'सोयाबिन फ्राय', box: { x0: 60, y0: 823, x1: 370, y1: 858 } },
    { text: 'सोयाबिन मसाला 90', confidence: 95.3, name: 'सोयाबिन मसाला', price: '90', nameConfidence: 96, priceConfidence: 94, otherName: 'सोयाबिन मसाला', box: { x0: 60, y0: 873, x1: 370, y1: 908 } },
    { text: 'ग्रीनपीस मसाला 90', confidence: 93, name: 'ग्रीनपीस मसाला', price: '90', nameConfidence: 89, priceConfidence: 94, otherName: 'ग्रीनपीस मसाला', box: { x0: 60, y0: 923, x1: 370, y1: 958 } },
    { text: 'पालक 90', confidence: 94.5, name: 'पालक', price: '90', nameConfidence: 95, priceConfidence: 94, otherName: 'पालक', box: { x0: 60, y0: 982, x1: 370, y1: 1008 } },
    { text: 'भः', confidence: 46, box: { x0: 478, y0: 1011, x1: 502, y1: 1025 } },
    { text: 'टोमॅटो चटणी 90', confidence: 95.3, name: 'टोमॅटो चटणी', price: '90', nameConfidence: 95, priceConfidence: 95, otherName: 'टोमॅटो चटणी', box: { x0: 60, y0: 1023, x1: 370, y1: 1058 } },
    { text: 'भेंडी मसाला 90', confidence: 95, name: 'भेंडी मसाला', price: '90', nameConfidence: 94, priceConfidence: 95, otherName: 'भेंडी मसाला', box: { x0: 61, y0: 1073, x1: 370, y1: 1108 } },
    { text: 'भेंडी फ्राय 90', confidence: 94.7, name: 'भेंडी फ्राय', price: '90', nameConfidence: 95, priceConfidence: 94, otherName: 'भेंडी फ्राय', box: { x0: 61, y0: 1123, x1: 372, y1: 1158 } },
    { text: 'बेसन 90', confidence: 94.5, name: 'बेसन', price: '90', nameConfidence: 95, priceConfidence: 94, otherName: 'बेसन', box: { x0: 60, y0: 1173, x1: 372, y1: 1208 } },
    { text: 'मटकी फ्राय 90', confidence: 94.3, name: 'मटकी फ्राय', price: '90', nameConfidence: 93, priceConfidence: 95, otherName: 'मटकी फ्राय', box: { x0: 60, y0: 1224, x1: 368, y1: 1258 } }
  ],
  [
    { text: '1)', confidence: 42, box: { x0: 489, y0: 648, x1: 508, y1: 669 } },
    { text: 'भे महाराणी दाल 120', confidence: 81.8, name: 'भे महाराणी दाल', price: '120', nameConfidence: 42, priceConfidence: 95, otherName: 'महाराणी दाल', box: { x0: 467, y0: 723, x1: 894, y1: 765 } }
  ],
  [
    { text: 'मटकी मसाला 90', confidence: 95.7, name: 'मटकी मसाला', price: '90', nameConfidence: 96, priceConfidence: 95, otherName: 'मटकी मसाला', box: { x0: 555, y0: 523, x1: 892, y1: 558 } },
    { text: 'मिक्स व्हेज 100', confidence: 86.3, name: 'मिक्स व्हेज', price: '100', nameConfidence: 69, priceConfidence: 94, otherName: 'मिक्स व्हेज', box: { x0: 555, y0: 573, x1: 894, y1: 609 } },
    { text: 'व्हेज कोल्हापुरी 110', confidence: 95.7, name: 'व्हेज कोल्हापुरी', price: '110', nameConfidence: 96, priceConfidence: 95, otherName: 'व्हेज कोल्हापुरी', box: { x0: 555, y0: 623, x1: 889, y1: 668 } },
    { text: 'मिक्स व्हेज हंडी 220', confidence: 89, name: 'मिक्स व्हेज हंडी', price: '220', nameConfidence: 70, priceConfidence: 94, otherName: 'मिक्स व्हेज हंडी', box: { x0: 555, y0: 674, x1: 894, y1: 709 } }
  ],
  [
    { text: 'काजु करी 120', confidence: 95, name: 'काजु करी', price: '120', nameConfidence: 94, priceConfidence: 95, otherName: 'काजु करी', box: { x0: 555, y0: 773, x1: 894, y1: 818 } },
    { text: 'काजु मसाला 120', confidence: 96, name: 'काजु मसाला', price: '120', nameConfidence: 96, priceConfidence: 96, otherName: 'काजु मसाला', box: { x0: 555, y0: 832, x1: 893, y1: 868 } }
  ],
  [
    { text: 'पालक पनीर 120', confidence: 94.3, name: 'पालक पनीर', price: '120', nameConfidence: 92, priceConfidence: 95, otherName: 'पालक पनीर', box: { x0: 555, y0: 923, x1: 894, y1: 958 } },
    { text: 'पनीर मसाला 120', confidence: 95.7, name: 'पनीर मसाला', price: '120', nameConfidence: 96, priceConfidence: 95, otherName: 'पनीर मसाला', box: { x0: 555, y0: 973, x1: 896, y1: 1008 } },
    { text: 'पनीर बटर 130', confidence: 95.3, name: 'पनीर बटर', price: '130', nameConfidence: 94, priceConfidence: 96, otherName: 'पनीर बटर', box: { x0: 555, y0: 1024, x1: 893, y1: 1058 } },
    { text: 'पनीर पसंदा 130', confidence: 93.3, name: 'पनीर पसंदा', price: '130', nameConfidence: 91, priceConfidence: 96, otherName: 'पनीर पसंदा', box: { x0: 555, y0: 1073, x1: 896, y1: 1108 } },
    { text: 'पनीर कोरमा 130', confidence: 92.3, name: 'पनीर कोरमा', price: '130', nameConfidence: 88, priceConfidence: 96, otherName: 'पनीर कोरमा', box: { x0: 555, y0: 1123, x1: 894, y1: 1158 } },
    { text: 'पनीर टिक्का मसाला 150', confidence: 94.8, box: { x0: 555, y0: 1173, x1: 895, y1: 1208 } },
    { text: 'मटर पनीर 120', confidence: 96, name: 'मटर पनीर', price: '120', nameConfidence: 96, priceConfidence: 96, otherName: 'मटर पनीर', box: { x0: 555, y0: 1224, x1: 895, y1: 1258 } }
  ],
  [
    { text: 'हि.', confidence: 42, box: { x0: 690, y0: 64, x1: 828, y1: 118 } },
    { text: '0 थं 28', confidence: 63, name: '0 थं', price: '28', nameConfidence: 56, priceConfidence: 62, nameStartsLate: true, box: { x0: 648, y0: 179, x1: 898, y1: 224 } },
    { text: 'डी', confidence: 42, box: { x0: 636, y0: 216, x1: 702, y1: 292 } },
    { text: 'न्न', confidence: 57, box: { x0: 642, y0: 293, x1: 684, y1: 308 } }
  ],
  [
    { text: 'कोफ्ता 130', confidence: 95.5, name: 'कोफ्ता', price: '130', nameConfidence: 96, priceConfidence: 95, otherName: 'कोफ्ता', nameStartsLate: true, box: { x0: 642, y0: 873, x1: 894, y1: 908 } }
  ]
];

const MARATHI_LEFT: [string, string][] = [['दाल फ्राय', '90'], ['दाल तडका', '100'], ['आलू मटर', '90'], ['शेव भाजी', '90'], ['बैगन मसाला', '90'], ['सोयाबिन फ्राय', '90'],
  ['सोयाबिन मसाला', '90'], ['ग्रीनपीस मसाला', '90'], ['पालक', '90'], ['टोमॅटो चटणी', '90'], ['भेंडी मसाला', '90'], ['भेंडी फ्राय', '90'], ['बेसन', '90'], ['मटकी फ्राय', '90']];
// As read: "मलाई कोफ्ता" lost "मलाई" and "महाराणी दाल" gained "भे" from the photo beside it; both are held for review.
const MARATHI_RIGHT: [string, string][] = [['भे महाराणी दाल', '120'], ['मटकी मसाला', '90'], ['मिक्स व्हेज', '100'], ['व्हेज कोल्हापुरी', '110'], ['मिक्स व्हेज हंडी', '220'],
  ['काजु करी', '120'], ['काजु मसाला', '120'], ['पालक पनीर', '120'], ['पनीर मसाला', '120'], ['पनीर बटर', '130'], ['पनीर पसंदा', '130'], ['पनीर कोरमा', '130'],
  ['पनीर टिक्का मसाला', '150'], ['मटर पनीर', '120'], ['कोफ्ता', '130']];

test('real Marathi photo: one heading, 29 products, all in व्हेज स्पेशल across both columns', () => {
  const result = parseMenuText(MARATHI_PHOTO_OCR, { marathi: true });
  assert.deepEqual(result.headings, ['व्हेज स्पेशल']);
  assert.deepEqual(result.candidates.map(c => [c.name, c.price]), [...MARATHI_LEFT, ...MARATHI_RIGHT]);
  assert.ok(result.candidates.every(c => c.category === 'व्हेज स्पेशल'), JSON.stringify(result.candidates.filter(c => c.category !== 'व्हेज स्पेशल').map(c => c.name)));
  // The restaurant name, logo, legend and marks from the photos are not headings or products.
  for (const text of ['77', '4', '1)', 'भः', 'हि.', '0 थं 28', 'डी', 'न्न']) assert.ok(result.unused.includes(text), text);
  // Review rows: every row has its category (no category review); only unclear names are held.
  const rows = rowsFromCandidates(result.candidates, []);
  assert.equal(rows.filter(row => !row.heading || row.headingUnclear).length, 0);
  assert.deepEqual(rows.filter(row => !row.include).map(row => row.name), ['बैगन मसाला', 'भे महाराणी दाल', 'कोफ्ता']);
});

// ---- Names in the selected language (Menu printed in × Names in) ----
// Printed text is used where the menu has it; only a missing language is translated with the
// built-in menu translation. A Product Name or category is translated only when every word is in the
// dictionary (otherwise Needs Translation); a missing Marathi Regional Name or regional category for
// English + Marathi names is also spelled by sound. A single-language menu's own text becomes the
// Regional Name and regional category when the other language is selected.
const MENUS: Record<MenuNamesLanguage, string> = {
  eng: 'VEG SPECIAL\nPaneer Butter Masala 220\nDal Fry 90',
  mar: 'व्हेज स्पेशल\nपनीर बटर मसाला 220\nदाल फ्राय 90',
  'eng+mar': 'VEG SPECIAL व्हेज स्पेशल\nPaneer Butter Masala पनीर बटर मसाला 220\nDal Fry दाल फ्राय 90',
};
const namedRows = (printed: MenuNamesLanguage, names: MenuNamesLanguage, menu = MENUS[printed], categories: string[] = []) => {
  const parsed = parseMenuText(paragraphsFromText(menu), { bilingual: printed === 'eng+mar', marathi: printed === 'mar' });
  return rowsFromCandidates(namesInLanguage(parsed.candidates, printed, names), categories);
};
const view = (row: MenuRow) => ({ name: row.name, regionalName: row.regionalName, category: row.heading, regionalCategory: row.regionalHeading ?? '',
  printedName: row.printedName ?? '', printedHeading: row.printedHeading ?? '', include: row.include,
  notes: row.flags.filter(flag => flag.startsWith('translate-') || flag.startsWith('auto-')).sort() });
const T = (name: string, regionalName: string, category: string, regionalCategory: string, printedName: string, printedHeading: string, include: boolean, notes: string[]) =>
  ({ name, regionalName, category, regionalCategory, printedName, printedHeading, include, notes });
const MARATHI_TO_ENGLISH = T('Paneer Butter Masala', 'पनीर बटर मसाला', 'Veg Special', 'व्हेज स्पेशल', 'पनीर बटर मसाला', 'व्हेज स्पेशल', true, ['auto-category', 'auto-name']);
const EXPECTED: [MenuNamesLanguage, MenuNamesLanguage, ReturnType<typeof T>][] = [
  // Marathi menu
  ['mar', 'eng', MARATHI_TO_ENGLISH],
  ['mar', 'mar', T('पनीर बटर मसाला', '', 'व्हेज स्पेशल', '', '', '', true, [])],
  ['mar', 'eng+mar', MARATHI_TO_ENGLISH],
  // English menu
  ['eng', 'eng', T('Paneer Butter Masala', '', 'VEG SPECIAL', '', '', '', true, [])],
  ['eng', 'mar', T('पनीर बटर मसाला', 'Paneer Butter Masala', 'व्हेज स्पेशल', 'VEG SPECIAL', 'Paneer Butter Masala', 'VEG SPECIAL', true, ['auto-category', 'auto-name'])],
  ['eng', 'eng+mar', T('Paneer Butter Masala', 'पनीर बटर मसाला', 'VEG SPECIAL', 'व्हेज स्पेशल', '', '', true, ['auto-regional', 'auto-regional-category'])],
  // Menu printed in both languages: the printed text, nothing translated
  ['eng+mar', 'eng', T('Paneer Butter Masala', '', 'VEG SPECIAL', '', '', '', true, [])],
  ['eng+mar', 'mar', T('पनीर बटर मसाला', '', 'व्हेज स्पेशल', '', '', '', true, [])],
  ['eng+mar', 'eng+mar', T('Paneer Butter Masala', 'पनीर बटर मसाला', 'VEG SPECIAL', 'व्हेज स्पेशल', '', '', true, [])],
];
for (const [printed, names, expected] of EXPECTED) {
  test(`names in language: menu printed in ${printed}, names in ${names}`, () => {
    const rows = namedRows(printed, names);
    assert.equal(rows.length, 2);
    assert.deepEqual(view(rows[0]!), expected);
    // Every product of the section gets the same category, and the OCR line is kept unchanged.
    assert.deepEqual(view(rows[1]!).category, expected.category);
    assert.deepEqual(view(rows[1]!).regionalCategory, expected.regionalCategory);
    assert.equal(rows[0]!.source, paragraphsFromText(MENUS[printed])[0]![1]!.text);
    assert.deepEqual(rows.map(row => row.price), ['220', '90'], 'prices are never changed');
    // The automatic translations are kept so the screen can mark them while unchanged.
    assert.equal(rows[0]!.autoName ?? '', expected.notes.includes('auto-name') ? expected.name : '');
    assert.equal(rows[0]!.autoRegionalName ?? '', expected.notes.includes('auto-regional') ? expected.regionalName : '');
    assert.equal(rows[0]!.autoCategory ?? '', expected.notes.includes('auto-category') ? expected.category : '');
  });
}

test('names in language: an English menu with English + Marathi names fills every Regional Name; the rows stay ready', () => {
  const rows = namedRows('eng', 'eng+mar').map(row => ({ ...row, tax: '5', category: 'Veg Special' }));
  assert.deepEqual(rows.map(row => [row.name, row.regionalName, row.regionalHeading]), [['Paneer Butter Masala', 'पनीर बटर मसाला', 'व्हेज स्पेशल'], ['Dal Fry', 'दाल फ्राय', 'व्हेज स्पेशल']]);
  const issues = menuRowIssues(rows, ['Veg Special']);
  assert.ok(rows.every(row => issues.get(row.id)!.length === 0), 'an automatic Regional Name is marked on screen, not an issue');
  assert.equal(menuRowsReady(rows, issues), true);
  const { csv } = buildMenuImportCsv(rows);
  assert.ok(csv.includes('Paneer Butter Masala,पनीर बटर मसाला,'), csv);
  assert.ok(!csv.includes('व्हेज स्पेशल'), 'the regional category is never imported');
  // A word not in the dictionary is spelled phonetically; "&" (rejected by the import) becomes अँड.
  const spelled = namedRows('eng', 'eng+mar', 'SOUPS\nHot & Sour Veg soup 120\nThukpa 150');
  assert.deepEqual(spelled.map(row => row.regionalName), ['हॉट अँड सॉर व्हेज सूप', 'थुक्पा']);
  assert.deepEqual(spelled.map(row => row.flags.includes('auto-regional')), [true, true]);
});

test('names in language: an automatic Product Name is selected like a printed one; a name outside the dictionary needs translation', () => {
  const english = namedRows('mar', 'eng');
  assert.deepEqual(english.map(row => [row.name, row.regionalName, row.include]), [['Paneer Butter Masala', 'पनीर बटर मसाला', true], ['Dal Fry', 'दाल फ्राय', true]]);
  const issues = menuRowIssues(english, ['Veg Special']);
  assert.ok(issues.get(english[0]!.id)!.some(issue => issue.level === 'warning' && issue.field === 'name'
    && issue.message === 'Auto-translated: the menu does not print the English name, so "पनीर बटर मसाला" was translated with the built-in menu dictionary. Check the product name.'));
  // Checked and included by the user: ready; the Short Name comes from the English name; the printed
  // Marathi name is the Regional Name.
  const included = english.map(row => ({ ...row, include: true, tax: '5', category: 'Veg Special' }));
  const ready = menuRowIssues(included, ['Veg Special']);
  assert.equal(menuRowsReady(included, ready), true);
  assert.equal(defaultProductShortName(included[0]!.name), 'PBM');
  const { csv } = buildMenuImportCsv(included);
  assert.ok(csv.includes('Paneer Butter Masala,पनीर बटर मसाला,220,') && csv.includes(',Veg Special,') && !csv.includes('व्हेज'), csv);
  // Edited by the user: no longer marked as automatic.
  const edited = included.map(row => ({ ...row, name: `${row.name} Special` }));
  assert.ok(!menuRowIssues(edited, ['Veg Special']).get(edited[0]!.id)!.some(issue => issue.message.startsWith('Auto-translated')));
  // A Marathi name or heading outside the dictionary is never guessed: Needs Translation, blocked until entered.
  const unknown = namedRows('mar', 'eng', 'मिठाई\nकचोरी 25');
  assert.deepEqual(unknown.map(view), [T('', 'कचोरी', '', 'मिठाई', 'कचोरी', 'मिठाई', false, ['translate-category', 'translate-name'])]);
  const blocked = unknown.map(row => ({ ...row, include: true, tax: '5' }));
  const blockedIssues = menuRowIssues(blocked, ['Veg Special']);
  assert.ok(blockedIssues.get(blocked[0]!.id)!.some(issue => issue.level === 'error' && issue.field === 'name'
    && issue.message.startsWith('Needs Translation: the English name was not found on the menu (printed: "कचोरी")')));
  assert.ok(blockedIssues.get(blocked[0]!.id)!.some(issue => issue.field === 'category' && issue.message.startsWith('Needs Translation: the menu heading "मिठाई" was not found in English')));
  assert.equal(menuRowsReady(blocked, blockedIssues), false);
  assert.equal(onlyNeedsTranslatedName(unknown[0]!), true);
});

test('names in language: category translation — several headings, repeated headings, a failed heading, existing categories', () => {
  const menu = 'व्हेज स्पेशल\nदाल फ्राय 90\nपनीर मसाला 120\nसूप\nटोमॅटो सूप 80\nमिठाई\nगुलाब जामुन 60\nव्हेज स्पेशल\nमिक्स व्हेज 100';
  for (const names of ['eng', 'eng+mar'] as const) {
    const rows = namedRows('mar', names, menu, ['veg special']);
    // Every product keeps its own heading; a repeated heading gets the same translation.
    assert.deepEqual(rows.map(row => [row.name, row.heading, row.regionalHeading, row.printedHeading]), [
      ['Dal Fry', 'Veg Special', 'व्हेज स्पेशल', 'व्हेज स्पेशल'], ['Paneer Masala', 'Veg Special', 'व्हेज स्पेशल', 'व्हेज स्पेशल'],
      ['Tomato Soup', 'Soup', 'सूप', 'सूप'], ['Gulab Jamun', '', 'मिठाई', 'मिठाई'], ['Mix Veg', 'Veg Special', 'व्हेज स्पेशल', 'व्हेज स्पेशल']], names);
    // A translated heading matching an existing category reuses it (its own spelling).
    assert.deepEqual(rows.map(row => row.category), ['veg special', 'veg special', '', '', 'veg special']);
    assert.deepEqual(rows.map(row => row.flags.filter(flag => flag.endsWith('category')).join()), ['auto-category', 'auto-category', 'auto-category', 'translate-category', 'auto-category']);
    assert.ok(rows.every(row => row.flags.includes('auto-name')));
  }
  // English → Marathi: each heading translated once, the printed English kept as the regional category.
  const marathi = namedRows('eng', 'mar', 'STARTERS\nPaneer Tikka 220\nBEVERAGES\nCold Coffee 90\nSTARTERS\nVeg Cutlet 150');
  assert.deepEqual(marathi.map(row => [row.name, row.regionalName, row.heading, row.regionalHeading]), [
    ['पनीर टिक्का', 'Paneer Tikka', 'स्टार्टर्स', 'STARTERS'], ['कोल्ड कॉफी', 'Cold Coffee', 'बेव्हरेजेस', 'BEVERAGES'], ['व्हेज कटलेट', 'Veg Cutlet', 'स्टार्टर्स', 'STARTERS']]);
  // A heading with a word outside the dictionary is not spelled by sound for the imported category.
  const failed = namedRows('eng', 'mar', 'CHEF KI PASAND\nPaneer Tikka 220');
  assert.deepEqual([failed[0]!.heading, failed[0]!.printedHeading, failed[0]!.flags.includes('translate-category')], ['', 'CHEF KI PASAND', true]);
});

test('names in language: products printed in only one language on a bilingual menu (never paired by guess)', () => {
  const parsed = parseMenuText(paragraphsFromText('SNACKS नाश्ता\nSamosa समोसा 20\nकचोरी 25\nVada Pav 15'), { bilingual: true });
  const both = rowsFromCandidates(parsed.candidates, []);
  assert.deepEqual(both.map(row => [row.name, row.regionalName, row.flags.filter(flag => flag.startsWith('regional')).join()]),
    [['Samosa', 'समोसा', ''], ['', 'कचोरी', 'regional-only'], ['Vada Pav', '', 'regional-missing']]);
  // English + Marathi names: the parser's pairing is unchanged; only the missing language is translated.
  const named = rowsFromCandidates(namesInLanguage(parsed.candidates, 'eng+mar', 'eng+mar'), []).map(view);
  assert.deepEqual(named.map(row => [row.name, row.regionalName, row.category, row.regionalCategory, row.notes.join()]),
    [['Samosa', 'समोसा', 'SNACKS', 'नाश्ता', ''], ['', 'कचोरी', 'SNACKS', 'नाश्ता', 'translate-name'], ['Vada Pav', 'वडा पाव', 'SNACKS', 'नाश्ता', 'auto-regional']]);
  // English names: the Marathi-only product (not in the dictionary) needs its English name; Marathi names: the English-only one is translated.
  const english = rowsFromCandidates(namesInLanguage(parsed.candidates, 'eng+mar', 'eng'), []).map(view);
  assert.deepEqual(english.map(row => [row.name, row.regionalName, row.printedName, row.notes.join(), row.include]),
    [['Samosa', '', '', '', true], ['', '', 'कचोरी', 'translate-name', false], ['Vada Pav', '', '', '', true]]);
  const marathi = rowsFromCandidates(namesInLanguage(parsed.candidates, 'eng+mar', 'mar'), []).map(view);
  assert.deepEqual(marathi.map(row => [row.name, row.regionalName, row.printedName, row.notes.join(), row.category, row.include]),
    [['समोसा', '', '', '', 'नाश्ता', true], ['कचोरी', '', '', '', 'नाश्ता', true], ['वडा पाव', '', 'Vada Pav', 'auto-name', 'नाश्ता', true]]);
});

test('names in language: the real Marathi photo with each Names in choice keeps all 29 products in their section', () => {
  const parsed = parseMenuText(MARATHI_PHOTO_OCR, { marathi: true });
  const marathi = rowsFromCandidates(namesInLanguage(parsed.candidates, 'mar', 'mar'), []);
  assert.deepEqual(marathi.map(row => [row.name, row.price]), [...MARATHI_LEFT, ...MARATHI_RIGHT]);
  assert.ok(marathi.every(row => row.heading === 'व्हेज स्पेशल' && !row.flags.some(flag => flag.startsWith('translate-') || flag.startsWith('auto-'))));
  // 28 names are in the dictionary; "भे महाराणी दाल" (a misread "भे") is not, so it needs translation.
  const ENGLISH = ['Dal Fry', 'Dal Tadka', 'Aloo Mutter', 'Sev Bhaji', 'Baingan Masala', 'Soyabean Fry', 'Soyabean Masala', 'Green Peas Masala', 'Palak',
    'Tomato Chutney', 'Bhindi Masala', 'Bhindi Fry', 'Besan', 'Matki Fry', '', 'Matki Masala', 'Mix Veg', 'Veg Kolhapuri', 'Mix Veg Handi', 'Kaju Curry',
    'Kaju Masala', 'Palak Paneer', 'Paneer Masala', 'Paneer Butter', 'Paneer Pasanda', 'Paneer Korma', 'Paneer Tikka Masala', 'Mutter Paneer', 'Kofta'];
  for (const names of ['eng', 'eng+mar'] as const) {
    const rows = rowsFromCandidates(namesInLanguage(parsed.candidates, 'mar', names), []);
    assert.equal(rows.length, 29);
    assert.deepEqual(rows.map(row => row.name), ENGLISH, names);
    assert.ok(rows.every(row => row.flags.includes(row.name ? 'auto-name' : 'translate-name')), names);
    // Selected by the same checks as the printed Marathi names: the 26 clear rows; the two read with
    // doubt and the one outside the dictionary wait for review.
    assert.deepEqual(rows.map(row => row.include), marathi.map(row => row.include && !!row.name), names);
    assert.equal(rows.filter(row => row.include).length, 26, names);
    assert.deepEqual(rows.map(row => row.printedName), marathi.map(row => row.name));
    assert.deepEqual(rows.map(row => row.regionalName), marathi.map(row => row.name), 'the printed Marathi name is the Regional Name');
    assert.deepEqual(rows.map(row => row.price), marathi.map(row => row.price));
    // One heading for all 29, translated once: Veg Special, with व्हेज स्पेशल as the regional category.
    assert.ok(rows.every(row => row.heading === 'Veg Special' && row.autoCategory === 'Veg Special' && row.printedHeading === 'व्हेज स्पेशल'
      && row.regionalHeading === 'व्हेज स्पेशल' && row.flags.includes('auto-category') && !row.flags.includes('translate-category')), names);
  }
});

test('names in language: the real English photo with each Names in choice', () => {
  const parsed = parseMenuText(PHOTO_OCR, {});
  const english = rowsFromCandidates(namesInLanguage(parsed.candidates, 'eng', 'eng'), []);
  assert.deepEqual(english.map(row => [row.name, row.heading]), rowsFromCandidates(parsed.candidates, []).map(row => [row.name, row.heading]));
  assert.equal(english.length, 46);
  const HEADINGS = ['Soup', 'VEG STARTERS', 'SOUTH INDIAN', 'NON VEG STARTERS'];
  const MARATHI_HEADINGS = ['सूप', 'व्हेज स्टार्टर्स', 'साउथ इंडियन', 'नॉन व्हेज स्टार्टर्स'];
  const marathi = rowsFromCandidates(namesInLanguage(parsed.candidates, 'eng', 'mar'), []);
  assert.ok(marathi.every(row => row.flags.includes('auto-name') ? /\p{Script=Devanagari}/u.test(row.name) : !row.name && row.flags.includes('translate-name')));
  // Selected by the same checks as the English names; the one name outside the dictionary waits.
  assert.deepEqual(marathi.map(row => row.include), english.map((row, index) => row.include && !!marathi[index]!.name));
  assert.deepEqual(marathi.filter(row => !row.name).map(row => row.printedName), ['Chicken Banglori D Fry']);
  assert.deepEqual(marathi.map(row => row.regionalName), english.map(row => row.name), 'the printed English name is the Regional Name');
  assert.deepEqual([...new Set(marathi.map(row => row.heading))], MARATHI_HEADINGS);
  assert.deepEqual([...new Set(marathi.map(row => row.regionalHeading))], HEADINGS);
  assert.deepEqual(marathi.map(row => HEADINGS.indexOf(row.regionalHeading!)), english.map(row => HEADINGS.indexOf(row.heading)), 'every product stays under its own heading');
  const both = rowsFromCandidates(namesInLanguage(parsed.candidates, 'eng', 'eng+mar'), []);
  assert.deepEqual(both.map(row => row.name), english.map(row => row.name));
  assert.ok(both.every(row => /\p{Script=Devanagari}/u.test(row.regionalName) && row.regionalName === row.autoRegionalName && row.flags.includes('auto-regional')
    && row.flags.includes('auto-regional-category') && !row.flags.some(flag => flag.startsWith('translate-'))));
  assert.deepEqual(both.slice(0, 3).map(row => [row.regionalName, row.regionalHeading]), [['टोमॅटो सूप', 'सूप'], ['हॉट अँड सॉर व्हेज सूप', 'सूप'], ['व्हेज मंचाऊ सूप', 'सूप']]);
  assert.deepEqual([...new Set(both.map(row => row.regionalHeading))], MARATHI_HEADINGS);
  assert.deepEqual(both.map(row => row.include), english.map(row => row.include), 'an automatic Marathi name does not hold a row back');
});

// ---- Automatic selection after extraction ----
// Every row that passes the existing checks starts selected, in every Names in choice; a translated
// name is held to the same checks as a printed one (price, OCR doubt, missing name).
const FIRST = ['Paneer', 'Veg', 'Chicken', 'Mushroom', 'Corn', 'Aloo', 'Gobi', 'Dal', 'Egg', 'Fish'];
const SECOND = ['Masala', 'Tikka', 'Fry', 'Curry', 'Roll', 'Biryani', 'Kabab', 'Soup', 'Pulao', 'Chilli'];
const HEADINGS = ['STARTERS', 'SOUP', 'MAIN COURSE', 'RICE', 'BEVERAGES', 'DESSERTS', 'SPECIAL', 'CHINESE', 'SOUTH INDIAN', 'PUNJABI'];
const validMenu = (count: number) => Array.from({ length: count }, (_, index) =>
  `${index % 10 === 0 ? `${HEADINGS[index / 10]}\n` : ''}${FIRST[index % 10]} ${SECOND[Math.floor(index / 10)]} ${100 + index}`).join('\n');
for (const count of [10, 30, 100]) {
  test(`automatic selection: a menu of ${count} valid products starts with all ${count} selected in every Names in choice`, () => {
    for (const names of ['eng', 'mar', 'eng+mar'] as const) {
      const rows = namedRows('eng', names, validMenu(count));
      assert.equal(rows.length, count, names);
      assert.equal(rows.filter(row => row.include).length, count, `${names}: ${rows.filter(row => !row.include).map(row => row.printedName || row.name).join(', ')}`);
      assert.ok(rows.every(row => row.name && row.price && row.heading), names);
    }
  });
}

test('automatic selection: a Marathi menu with English names selects every translated product', () => {
  const MARATHI_FIRST = ['पनीर', 'व्हेज', 'चिकन', 'मशरूम', 'आलू', 'दाल'];
  const MARATHI_SECOND = ['मसाला', 'टिक्का', 'फ्राय', 'करी', 'कबाब'];
  const menu = 'व्हेज स्पेशल\n' + MARATHI_SECOND.flatMap((second, row) => MARATHI_FIRST.map((first, column) => `${first} ${second} ${100 + row * 10 + column}`)).join('\n');
  for (const names of ['eng', 'eng+mar'] as const) {
    const rows = namedRows('mar', names, menu);
    assert.equal(rows.length, 30);
    assert.ok(rows.every(row => row.include && row.flags.includes('auto-name') && row.flags.includes('auto-category') && row.heading === 'Veg Special'), names);
    assert.equal(rows[0]!.name, 'Paneer Masala');
  }
});

test('automatic selection: a mixed menu selects only the products that pass the existing checks', () => {
  const parsed = parseMenuText([[ocrLine('STARTERS', 95), ocrLine('Paneer Tikka 220', 95), ocrLine('Veg Roll 180', 94), ocrLine('Gobi Manchurian', 93),
    ocrLine('Crispy Corn 160', 52), ocrLine('Chilli Potato 140 160', 93)]]);
  for (const names of ['eng', 'mar', 'eng+mar'] as const) {
    const rows = rowsFromCandidates(namesInLanguage(parsed.candidates, 'eng', names), []);
    // Selected: a clear name and price. Kept for review: no price, low OCR confidence, several prices.
    assert.deepEqual(rows.filter(row => row.include).map(row => row.printedName || row.name), ['Paneer Tikka', 'Veg Roll'], names);
    assert.deepEqual(rows.filter(row => !row.include).map(row => row.printedName || row.name), ['Gobi Manchurian', 'Crispy Corn', 'Chilli Potato'], names);
  }
});

test('automatic selection: missing prices stay excluded; missing categories stay selected and are flagged', () => {
  const rows = rowsFromCandidates(parseMenuText(paragraphsFromText('Gulab Jamun\nRasmalai\nKulfi 60\nLassi 50')).candidates, ['Desserts']);
  assert.deepEqual(rows.map(row => [row.name, row.include]), [['Gulab Jamun', false], ['Rasmalai', false], ['Kulfi', true], ['Lassi', true]]);
  const issues = menuRowIssues(rows.map(row => ({ ...row, tax: '5' })), ['Desserts']);
  // No heading: the existing rule keeps the row selected and asks for the category before validating.
  assert.ok(rows.filter(row => row.include).every(row => issues.get(row.id)!.some(issue => issue.level === 'error' && issue.field === 'category')));
});

// ---- Bilingual OCR merge (regression) ----
// OCR of a synthetic English + Marathi menu (made for testing, not a real menu): "कचोरी २५" was read
// without its price, right below "Hara Bhara Kabab 160", and "पेये" (the Marathi heading) above BEVERAGES.
const MERGE_OCR: OcrLine[][] = [[ocrLine('STARTERS', 93), ocrLine('Paneer Tikka पनीर टिक्का 220', 92), ocrLine('Veg Spring Roll व्हेज स्प्रिंग रोल 180', 91),
  { text: 'Hara Bhara Kabab 160', confidence: 93, name: 'Hara Bhara Kabab', price: '160', nameConfidence: 92, priceConfidence: 95 },
  ocrLine('कचोरी', 95), ocrLine('पेये', 95), ocrLine('BEVERAGES', 92), ocrLine('Masala Tea मसाला चहा 20', 93), ocrLine('Cold Coffee कोल्ड कॉफी 90', 92), ocrLine('Lassi', 88)]];

test('bilingual OCR merge: a Marathi line below a different English product is never its Regional Name', () => {
  const result = parseMenuText(MERGE_OCR, { bilingual: true });
  const kabab = result.candidates.find(c => c.name === 'Hara Bhara Kabab')!;
  assert.equal(kabab.regionalName, '', 'कचोरी is not the Regional Name of Hara Bhara Kabab');
  assert.equal(kabab.price, '160', 'Hara Bhara Kabab keeps its own price');
  const kachori = result.candidates.find(c => c.regionalName === 'कचोरी' || c.name === 'कचोरी');
  assert.ok(kachori, 'कचोरी stays a product of its own');
  assert.notEqual(kachori!.price, '160', 'कचोरी never takes the price of the line above');
  const rows = rowsFromCandidates(result.candidates);
  const kachoriRow = rows.find(r => r.regionalName === 'कचोरी' || r.name === 'कचोरी')!;
  assert.equal(kachoriRow.include, false, 'a row from a suspected merged OCR line is never selected automatically');
  assert.ok(rows.find(r => r.name === 'Hara Bhara Kabab')!.include, 'the English product itself is still selected');
  // Genuine pairs, on the same line or one below the other, are kept.
  assert.deepEqual(names(result).filter(([name]) => name === 'Masala Tea' || name === 'Paneer Tikka'), [['Paneer Tikka', 'पनीर टिक्का', '220'], ['Masala Tea', 'मसाला चहा', '20']]);
  const stacked = bilingual('SNACKS\nMasala Tea 20\nमसाला चहा\nHara Bhara Kabab 160\nकचोरी\nSamosa 20\nसमोसा');
  assert.deepEqual(names(stacked), [['Masala Tea', 'मसाला चहा', '20'], ['Hara Bhara Kabab', '', '160'], ['', 'कचोरी', ''], ['Samosa', 'समोसा', '20']]);
});

test('bilingual OCR merge: an uncertain Marathi line is attached only with a warning, and the row is held back', () => {
  // "Veg Kolhapuri" below which OCR read "व्हेज हंडी" (shares a word, may be another product).
  const result = bilingual('SNACKS\nVeg Kolhapuri 120\nव्हेज हंडी');
  const row = rowsFromCandidates(result.candidates)[0]!;
  assert.deepEqual([row.name, row.regionalName, row.price], ['Veg Kolhapuri', 'व्हेज हंडी', '120']);
  assert.ok(row.flags.includes('possible-merge'));
  assert.equal(row.include, false, 'held back until the user checks it');
  assert.ok(menuRowIssues([{ ...row, tax: '5', category: 'Snacks' }]).get(row.id)!.some(issue => /Possible OCR merge/.test(issue.message)));
});

// ---- Why a row is excluded, and To Check ----
const reasonsFor = (fields: Partial<MenuRow>, match?: 'new' | 'exists' | 'possible') => {
  const base = row({ include: false, name: 'Kulfi', price: '60', ...fields });
  const issues = menuRowIssues([{ ...base, include: true }], ['Snacks']).get(base.id) ?? [];
  return menuRowExclusionReasons(base, issues, match).map(reason => reason.text);
};

test('exclusion reasons: each excluded row says why, from its flags and the existing checks', () => {
  assert.deepEqual(reasonsFor({ price: '', flags: ['missing-price'] }), ['No price found – enter a price to include']);
  assert.deepEqual(reasonsFor({ name: '' }), ['Product name missing – enter a name']);
  assert.deepEqual(reasonsFor({ name: '', flags: ['translate-name'], printedName: 'कुल्फी' }), ['Translation required – complete the name']);
  assert.deepEqual(reasonsFor({ category: '' }), ['Category not assigned – select a category']);
  assert.deepEqual(reasonsFor({ flags: ['low-confidence'] }), ['OCR confidence is low – verify the printed text']);
  assert.deepEqual(reasonsFor({ name: '', regionalName: 'कचोरी', price: '', flags: ['possible-merge', 'regional-only', 'missing-price'] }),
    ['Possible OCR merge – check this product', 'Product name missing – enter a name', 'No price found – enter a price to include']);
  assert.deepEqual(reasonsFor({ price: 'abc' }), ['Price is not valid – correct the price']);
  assert.deepEqual(reasonsFor({}, 'exists'), ['Already in this outlet – not imported again']);
  assert.deepEqual(reasonsFor({}, 'possible'), ['Possible duplicate – confirm it is a different product']);
  assert.deepEqual(reasonsFor({ selectionByUser: true }), ['Excluded by you']);
  assert.deepEqual(menuRowExclusionReasons(row({ include: true, name: 'Tea', price: '' }), []), [], 'an included row has no exclusion reason');
});

test('To Check: excluded rows with something to fix count once; rows the user excluded or that exist do not', () => {
  const check = (fields: Partial<MenuRow>, match?: 'new' | 'exists' | 'possible') => {
    const base = row({ include: false, name: 'Kulfi', price: '60', ...fields });
    const issues = menuRowIssues([{ ...base, include: true }], ['Snacks']).get(base.id) ?? [];
    return excludedRowToCheck(base, menuRowExclusionReasons(base, issues, match));
  };
  assert.equal(check({ price: '' }), true);
  assert.equal(check({ price: '', name: '', category: '' }), true, 'one row, several reasons: counted once (a boolean per row)');
  assert.equal(check({ price: '', selectionByUser: true }), false, 'the user excluded it');
  assert.equal(check({}, 'exists'), false, 'already in the outlet');
  assert.equal(check({}, 'possible'), true, 'a possible duplicate needs a decision');
  assert.equal(check({ include: true, price: '' }), false, 'an included row is counted by its errors instead');
});

test('translation quality: a Regional Name spelled by sound is marked, never as a dictionary translation', () => {
  const [dictionary] = namesInLanguage(parseMenuText(paragraphsFromText('BEVERAGES\nMasala Tea 20')).candidates, 'eng', 'eng+mar');
  assert.ok(dictionary!.flags.includes('auto-regional') && !dictionary!.flags.includes('sound-regional'), 'Masala Tea: from the dictionary');
  const [sound] = namesInLanguage(parseMenuText(paragraphsFromText('BEVERAGES\nZorbo Fizz 20')).candidates, 'eng', 'eng+mar');
  assert.ok(sound!.flags.includes('auto-regional') && sound!.flags.includes('sound-regional'), 'an unknown word: spelled by sound');
  const rows = rowsFromCandidates([sound!]);
  assert.equal(rows[0]!.include, true, 'an optional Regional Name spelled by sound does not hold the row back');
});
