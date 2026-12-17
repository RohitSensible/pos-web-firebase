// Real Tesseract.js OCR on generated printed menus (needs the jsDelivr CDN; run with
// AI_MENU_TIMEOUT=600). Measures what was read; generated images are not real menu photos.
import { prepareMenuImage, type MenuRotation } from '../src/pages/menuImageResize.ts';
import { recognizeMenu, type MenuLanguage } from '../src/pages/menuOcr.ts';
import { menuRowIssues, parseMenuText, rowsFromCandidates } from '../src/pages/menuTextParser.ts';

const results = document.getElementById('test-results')!;
const passed: string[] = [];
const measurements: Record<string, unknown>[] = [];
const assert = (ok: unknown, message: string) => { if (!ok) throw new Error(message); passed.push(message); };

// mid: text drawn in a middle column (a Marathi name between the English name and the price).
type Line = { text: string; heading?: boolean; smudge?: boolean; mid?: string; small?: boolean };
type Menu = { name: string; language: MenuLanguage; font: string; columns: Line[][]; expected: [string, string][]; regional?: [string, string][];
  rotate?: 90; correct?: MenuRotation; blur?: number; width?: number };

async function render(menu: Menu): Promise<File> {
  const lineHeight = 46, columnWidth = menu.width ?? 620, rows = Math.max(...menu.columns.map(column => column.length));
  const canvas = document.createElement('canvas');
  canvas.width = columnWidth * menu.columns.length + 60; canvas.height = rows * lineHeight + 80;
  const context = canvas.getContext('2d')!;
  context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height);
  context.textBaseline = 'middle';
  menu.columns.forEach((column, columnIndex) => column.forEach((line, row) => {
    const x = 30 + columnIndex * columnWidth, y = 50 + row * lineHeight;
    context.fillStyle = '#111';
    context.font = `${line.heading ? 'bold 30px' : line.small ? '22px' : '26px'} ${menu.font}`;
    const parts = line.text.split('\t');
    context.fillText(parts[0]!, x, y);
    if (line.mid) context.fillText(line.mid, x + Math.round(columnWidth * 0.42), y);
    if (parts[1]) { context.textAlign = 'right'; context.fillText(parts[1], x + columnWidth - 50, y); context.textAlign = 'left'; }
    if (line.smudge) { context.fillStyle = 'rgba(90,90,90,.75)'; context.fillRect(x + columnWidth - 96, y - 4, 34, 14); }
  }));
  let output = canvas;
  if (menu.blur) {
    const blurred = document.createElement('canvas'); blurred.width = canvas.width; blurred.height = canvas.height;
    const target = blurred.getContext('2d')!; target.filter = `blur(${menu.blur}px)`; target.drawImage(canvas, 0, 0); output = blurred;
  }
  if (menu.rotate) {
    const turned = document.createElement('canvas'); turned.width = output.height; turned.height = output.width;
    const target = turned.getContext('2d')!; target.translate(turned.width, 0); target.rotate(Math.PI / 2); target.drawImage(output, 0, 0); output = turned;
  }
  const blob = await new Promise<Blob>(done => output.toBlob(value => done(value!), 'image/jpeg', 0.92));
  return new File([blob], `${menu.name}.jpg`, { type: 'image/jpeg' });
}

const key = (text: string) => text.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
async function read(menu: Menu) {
  const file = await render(menu);
  const started = performance.now();
  const image = await prepareMenuImage(file, menu.correct ?? 0);
  const ocr = await recognizeMenu(image, menu.language, () => {}, new AbortController().signal);
  const seconds = Math.round((performance.now() - started) / 100) / 10;
  const parsed = parseMenuText(ocr.paragraphs, { bilingual: menu.language === 'eng+mar', marathi: menu.language === 'mar' });
  const rows = rowsFromCandidates(parsed.candidates);
  const found = parsed.candidates.map(candidate => [candidate.name, candidate.price] as [string, string]);
  const names = menu.expected.filter(([name]) => found.some(([foundName]) => key(foundName) === key(name))).length;
  const exact = menu.expected.filter(([name, price]) => found.some(([foundName, foundPrice]) => key(foundName) === key(name) && foundPrice === price)).length;
  // A wrong price is one that differs from the menu; blank prices are not wrong, only missing.
  const wrongPrices = menu.expected.filter(([name, price]) => found.some(([foundName, foundPrice]) => key(foundName) === key(name) && foundPrice && foundPrice !== price)).length;
  // English name → Marathi Regional Name pairs read exactly.
  const regionalExact = (menu.regional ?? []).filter(([name, regional]) => parsed.candidates.some(candidate => key(candidate.name) === key(name) && key(candidate.regionalName) === key(regional))).length;
  const marathiInName = parsed.candidates.filter(candidate => /\p{Script=Devanagari}/u.test(candidate.name)).length;
  const measurement = { menu: menu.name, regionalExact, regionalExpected: menu.regional?.length ?? 0, marathiInName, language: menu.language, seconds, ocrConfidence: ocr.confidence, expected: menu.expected.length, candidates: found.length,
    namesExact: names, nameAndPriceExact: exact, wrongPrices, includedByDefault: rows.filter(row => row.include).length,
    flagged: rows.filter(row => row.flags.length).length, headings: parsed.headings,
    read: parsed.candidates.map(candidate => `${candidate.name || '-'} | ${candidate.regionalName || '-'} = ${candidate.price || '?'}${candidate.flags.length ? ` [${candidate.flags.join(',')}]` : ''}`) };
  measurements.push(measurement);
  return { ...measurement, rows, parsed, text: ocr.text };
}

const english: Line[] = [{ text: 'STARTERS', heading: true }, { text: 'Paneer Tikka\t220' }, { text: 'Veg Spring Roll\t180' }, { text: 'Chicken Tikka 12 Pcs\t250' },
  { text: 'Hara Bhara Kabab\t160' }, { text: 'BEVERAGES', heading: true }, { text: 'Masala Tea\t20' }, { text: 'Cold Coffee\t90' }, { text: 'Fresh Lime Soda\t60' }];
const englishExpected: [string, string][] = [['Paneer Tikka', '220'], ['Veg Spring Roll', '180'], ['Chicken Tikka 12 Pcs', '250'], ['Hara Bhara Kabab', '160'],
  ['Masala Tea', '20'], ['Cold Coffee', '90'], ['Fresh Lime Soda', '60']];
const devanagari = '"Noto Sans Devanagari", "Noto Serif Devanagari", "Lohit Devanagari", sans-serif';

async function run() {
  const clean = await read({ name: 'English, one column', language: 'eng', font: 'Arial, sans-serif', columns: [english], expected: englishExpected });
  assert(clean.nameAndPriceExact >= 6, `English printed menu: ${clean.nameAndPriceExact}/7 names and prices exact`);
  assert(clean.headings.join('|') === 'STARTERS|BEVERAGES', 'English headings become categories, not products');

  const columns = await read({ name: 'English, two columns', language: 'eng', font: 'Arial, sans-serif', width: 560,
    columns: [english.slice(0, 5), english.slice(5)], expected: englishExpected });
  assert(columns.candidates >= 1, `Two-column menu: ${columns.nameAndPriceExact}/7 names and prices exact`);

  // English + Marathi: English names → Product Name, Marathi names → Regional Name.
  const pairs: [string, string, string][] = [['Masala Dosa', 'मसाला डोसा', '80'], ['Plain Dosa', 'साधा डोसा', '60'], ['Idli', 'इडली', '40'],
    ['Paneer Masala', 'पनीर मसाला', '150'], ['Veg Thali', 'व्हेज थाळी', '120']];
  const pairExpected = pairs.map(([name, , price]) => [name, price] as [string, string]);
  const pairRegional = pairs.map(([name, regional]) => [name, regional] as [string, string]);
  const bilingualMenu = (menu: Omit<Menu, 'language' | 'font'>) => read({ language: 'eng+mar', font: devanagari, ...menu });
  const checkBilingual = (result: Awaited<ReturnType<typeof read>>, label: string, minimum: number) => {
    assert(result.marathiInName === 0, `${label}: Marathi never fills Product Name`);
    assert(result.nameAndPriceExact >= minimum && result.regionalExact >= minimum && result.wrongPrices === 0,
      `${label}: ${result.nameAndPriceExact}/${result.expected} English names and prices, ${result.regionalExact}/${result.regionalExpected} Marathi names exact, ${result.wrongPrices} wrong prices`);
  };

  const sameRow = await bilingualMenu({ name: 'English + Marathi, same row', columns: [[{ text: 'SOUTH INDIAN', heading: true },
    ...pairs.map(([name, regional, price]) => ({ text: `${name} ${regional}\t${price}` }))]], expected: pairExpected, regional: pairRegional });
  checkBilingual(sameRow, 'Same row', 4);

  const middle = await bilingualMenu({ name: 'English + Marathi, Marathi column', columns: [[{ text: 'SOUTH INDIAN', heading: true },
    ...pairs.map(([name, regional, price]) => ({ text: `${name}\t${price}`, mid: regional }))]], expected: pairExpected, regional: pairRegional });
  checkBilingual(middle, 'Marathi column', 4);

  const stacked = await bilingualMenu({ name: 'English + Marathi, stacked', columns: [[{ text: 'SOUTH INDIAN', heading: true },
    ...pairs.flatMap(([name, regional, price]) => [{ text: `${name}\t${price}` }, { text: regional, small: true }])]], expected: pairExpected, regional: pairRegional });
  checkBilingual(stacked, 'Stacked', 4);

  const sections = await bilingualMenu({ name: 'English + Marathi, separate sections', width: 520, columns: [
    [{ text: 'SNACKS', heading: true }, ...pairs.slice(0, 4).map(([name, , price]) => ({ text: `${name}\t${price}` }))],
    [{ text: 'नाश्ता', heading: true }, ...pairs.slice(0, 4).map(([, regional, price]) => ({ text: `${regional}\t${price}` }))]],
    expected: pairExpected.slice(0, 4), regional: pairRegional.slice(0, 4) });
  assert(sections.marathiInName === 0 && sections.wrongPrices === 0,
    `Separate sections: ${sections.nameAndPriceExact}/4 English names and prices, ${sections.regionalExact}/4 Marathi names matched by order (only when prices agree)`);

  const devanagariDigits = await bilingualMenu({ name: 'English + Marathi, Devanagari digits', columns: [[{ text: 'SNACKS', heading: true },
    { text: 'Misal Pav मिसळ पाव\t८०' }, { text: 'Vada Pav वडा पाव\t२५' }, { text: 'Kanda Poha कांदा पोहे\t३५' }]],
    expected: [['Misal Pav', '80'], ['Vada Pav', '25'], ['Kanda Poha', '35']], regional: [['Misal Pav', 'मिसळ पाव'], ['Vada Pav', 'वडा पाव'], ['Kanda Poha', 'कांदा पोहे']] });
  checkBilingual(devanagariDigits, 'Devanagari digits', 2);

  const missing = await bilingualMenu({ name: 'English + Marathi, one Marathi name missing', columns: [[{ text: 'SOUTH INDIAN', heading: true },
    { text: 'Masala Dosa मसाला डोसा\t80' }, { text: 'Rava Dosa\t90' }, { text: 'Idli इडली\t40' }]],
    expected: [['Masala Dosa', '80'], ['Rava Dosa', '90'], ['Idli', '40']], regional: [['Masala Dosa', 'मसाला डोसा'], ['Idli', 'इडली']] });
  const rava = missing.parsed.candidates.find(candidate => candidate.name === 'Rava Dosa');
  assert(rava && !rava.regionalName && rava.flags.includes('regional-missing') && missing.rows[missing.parsed.candidates.indexOf(rava)]!.include,
    `Missing Marathi name: Regional Name left blank and marked, product still included (${missing.read.join('; ')})`);

  const englishOnBilingual = await bilingualMenu({ name: 'English menu read as English + Marathi', columns: [english], expected: englishExpected });
  assert(englishOnBilingual.nameAndPriceExact >= 6 && englishOnBilingual.parsed.candidates.every(candidate => !candidate.regionalName),
    `English menu with English + Marathi selected: ${englishOnBilingual.nameAndPriceExact}/7, no Marathi invented`);

  // Marathi only: Marathi names are the Product Names (matras and conjuncts kept), Regional Name
  // stays blank, Devanagari and Arabic digits are prices, the Marathi heading is found.
  const marathiOnly = await read({ name: 'Marathi only', language: 'mar', font: devanagari, columns: [[{ text: 'व्हेज स्पेशल', heading: true },
    { text: 'दाल फ्राय\t९०' }, { text: 'पनीर टिक्का मसाला\t150' }, { text: 'मिक्स व्हेज हंडी\t२२०' }, { text: 'व्हेज कोल्हापुरी\t110' }, { text: 'मलाई कोफ्ता\t130' }]],
    expected: [['दाल फ्राय', '90'], ['पनीर टिक्का मसाला', '150'], ['मिक्स व्हेज हंडी', '220'], ['व्हेज कोल्हापुरी', '110'], ['मलाई कोफ्ता', '130']] });
  assert(marathiOnly.nameAndPriceExact >= 4 && marathiOnly.wrongPrices === 0 && marathiOnly.parsed.candidates.every(candidate => !candidate.regionalName)
    && marathiOnly.headings.includes('व्हेज स्पेशल'), `Marathi menu: ${marathiOnly.nameAndPriceExact}/5 exact, no wrong price, Regional Name blank, heading ${JSON.stringify(marathiOnly.headings)}`);

  const sideways = await read({ name: 'Rotated 90°, not corrected', language: 'eng', font: 'Arial, sans-serif', columns: [english], expected: englishExpected, rotate: 90 });
  const corrected = await read({ name: 'Rotated 90°, corrected with Rotate left', language: 'eng', font: 'Arial, sans-serif', columns: [english], expected: englishExpected, rotate: 90, correct: 270 });
  assert(sideways.nameAndPriceExact >= 6 && corrected.nameAndPriceExact >= 6,
    `Rotation: a sideways photo is detected and turned automatically (${sideways.nameAndPriceExact}/7 exact); after manual rotation ${corrected.nameAndPriceExact}/7`);

  const blurry = await read({ name: 'Blurred (2px)', language: 'eng', font: 'Arial, sans-serif', columns: [english], expected: englishExpected, blur: 2 });
  assert(blurry.wrongPrices <= 1, `Blurred menu: ${blurry.nameAndPriceExact}/7 exact, ${blurry.wrongPrices} wrong prices, ${blurry.flagged} rows flagged`);

  const smudged = await read({ name: 'Smudged prices', language: 'eng', font: 'Arial, sans-serif', columns: [[{ text: 'SWEETS', heading: true }, { text: 'Gulab Jamun\t40', smudge: true },
    { text: 'Rasmalai\t60' }, { text: 'Kulfi\t50', smudge: true }]], expected: [['Gulab Jamun', '40'], ['Rasmalai', '60'], ['Kulfi', '50']] });
  assert(smudged.rows.every(row => !row.include || row.price), `Unclear prices are never invented: ${smudged.read.join('; ')}`);

  const repeated = await read({ name: 'Duplicate products', language: 'eng', font: 'Arial, sans-serif', columns: [[{ text: 'TEA', heading: true }, { text: 'Masala Tea\t20' },
    { text: 'Masala Tea\t20' }, { text: 'Masala Tea\t30' }]], expected: [['Masala Tea', '20']] });
  const repeatIssues = [...menuRowIssues(repeated.rows.map(row => ({ ...row, include: true, tax: '5' }))).values()].flat().map(issue => issue.message);
  assert(repeatIssues.some(message => message.includes('Possible duplicate')) && repeatIssues.some(message => message.includes('Possible variant')), 'Duplicates and same-name variants read by OCR are flagged');

  const blank = await read({ name: 'Blank image', language: 'eng', font: 'Arial, sans-serif', columns: [[{ text: ' ' }]], expected: [] });
  assert(blank.candidates === 0, `Blank image: no products (${JSON.stringify(blank.text.trim())})`);
}

run().then(() => { results.textContent = JSON.stringify({ passed, measurements, failed: 0 }); },
  (error: Error) => { results.textContent = JSON.stringify({ passed, measurements, failed: error.message }); });
