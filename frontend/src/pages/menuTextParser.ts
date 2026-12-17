// AI Menu Upload: turns OCR text into product candidates with plain, explainable rules,
// then checks reviewed rows and builds the same CSV the Excel upload sends.
// Nothing is invented: a value the menu does not show is left blank for the user.
import { PRODUCT_COLUMNS, productUnitId } from './productCsvPreview.ts';
import { englishToMarathi, marathiToEnglish } from './menuTranslate.ts';

// name/price: set when word positions showed which part is the price (a number inside the name,
// such as "Paneer 65", then stays in the name). heading: read as a label on a ribbon or box.
// otherPrice: a second reading of the line's price that differs from the first.
// A menu row read by OCR. Word positions add: the name's and the price's own confidence (their
// least certain word), the name's box (for a second reading), a second reading of the name, and
// whether the name starts later than the other names in its column (words may be missing).
export interface OcrLine { text: string; confidence: number; name?: string; price?: string; heading?: boolean; otherPrice?: string;
  nameConfidence?: number; priceConfidence?: number; nameBox?: { x0: number; y0: number; x1: number; y1: number }; otherName?: string; nameStartsLate?: boolean;
  // Where the whole line (name and prices) is on the photo; absent for typed or pasted text.
  box?: MenuBox;
  // Where the line's prices are on the photo; priceSecondLook: the price was found only by a second,
  // closer reading of the price column (see menuOcr.ts), so the row waits for the user.
  priceBox?: MenuBox; priceSecondLook?: boolean }
export interface MenuBox { x0: number; y0: number; x1: number; y1: number }

export type CandidateFlag = 'missing-price' | 'several-prices' | 'low-confidence' | 'split-line' | 'matched-by-position' | 'extra-words'
  // English + Marathi menus: only a Marathi name was found; the Marathi name was matched by its
  // order in a separate Marathi section; no Marathi name was matched although the menu has Marathi.
  | 'regional-only' | 'regional-by-order' | 'regional-missing'
  // Names in a language the menu does not print (see namesInLanguage): nothing is translated, so the
  // Product Name, Regional Name, category or regional category is left for the user to enter.
  | 'translate-name' | 'translate-regional' | 'translate-category' | 'translate-regional-category'
  // Names in English + Marathi: the Regional Name or regional category was not printed, so it was
  // translated with the built-in menu dictionary and phonetic spelling (menuTranslate.ts); the
  // Product Name was not printed in the selected language and every word of it was in the dictionary.
  | 'auto-regional' | 'auto-regional-category' | 'auto-name'
  // ...and at least one word of it was not in the dictionary, so it was spelled by sound: never
  // shown as a verified translation.
  | 'sound-regional' | 'sound-regional-category'
  // The category was not printed in the selected language; it was translated from the printed heading
  // (every word in the dictionary), the same for every product under that heading.
  | 'auto-category'
  // The price was read differently on a second reading; both readings are offered.
  | 'price-check'
  // The name was read differently on a second reading; the name or the price was read with doubt;
  // the name starts later than the others in its column (its first words may be missing).
  | 'name-check' | 'name-unclear' | 'price-unclear' | 'name-start'
  // The price is far from every other price on the menu (a digit may be missing or extra: 26 for 260).
  | 'price-outlier'
  // English + Marathi menus: a Marathi line below an English product could not be confirmed as that
  // product's Marathi name (it may be a different product whose price was not read). Never selected
  // automatically.
  | 'possible-merge'
  // Printed beside an add-on label ("ADD ON  Ice Cream 10"): the import has no add-on type, so the
  // row is never selected automatically.
  | 'add-on'
  // The heading above the product is on the menu but could not be read: no category was chosen.
  | 'heading-unread'
  // The price was found only by a second, closer reading of the price column: check it.
  | 'price-reread';
// Notes about the optional Regional Name: they do not hold a row back from being included.
// A missing translation of the optional Regional Name or of the category does not hold a row back
// either (the category is then chosen or entered before validating).
// An automatic translation (Product Name, Regional Name, category) does not hold a row back either:
// a translated row is selected or not by the same OCR, price and name checks as a printed one, and is
// marked Auto-translated – verify (or Spelled by sound – check). A failed translation leaves the name blank, which holds it back.
const REGIONAL_NOTES: CandidateFlag[] = ['regional-by-order', 'regional-missing', 'translate-regional', 'translate-category', 'translate-regional-category',
  'auto-regional', 'auto-regional-category', 'auto-category', 'auto-name', 'sound-regional', 'sound-regional-category'];
// Notes that do not hold a row back from being selected automatically. An unread heading leaves the
// category blank, which the category check already reports (as before this note existed).
const SELECTABLE_NOTES: CandidateFlag[] = [...REGIONAL_NOTES, 'heading-unread'];

export interface MenuCandidate {
  name: string;
  regionalName: string;
  // A single price shown on the line; blank when none or several were found.
  price: string;
  // Every price found on the line, for the user to choose from.
  prices: string[];
  // The nearest heading above the line; blank when there is none.
  category: string;
  // OCR confidence (0–100) of that heading; a heading read with doubt never selects a category.
  headingConfidence?: number;
  // The Marathi text printed with that heading on an English + Marathi menu ("SNACKS नाश्ता", or a
  // Marathi line under the English heading). Shown for reference only; never imported.
  regionalCategory?: string;
  // The printed name or heading in the other language, shown as a reference when the selected
  // language is not printed on the menu (flags translate-name, translate-category).
  printedName?: string;
  printedHeading?: string;
  // The automatic translation placed in Product Name or Regional Name (flags auto-name, auto-regional).
  autoName?: string;
  autoRegionalName?: string;
  // A second reading of the name that differs from the first; shown, never chosen automatically.
  otherName?: string;
  // The OCR text of the heading that could not be read (flag heading-unread).
  unreadHeading?: string;
  // The OCR line exactly as recognized, and its OCR confidence (0–100).
  source: string;
  confidence: number;
  flags: CandidateFlag[];
}

export interface MenuParseResult { candidates: MenuCandidate[]; headings: string[]; unused: string[] }

// Lines the OCR engine scored below this are marked for checking.
export const LOW_CONFIDENCE = 70;
// A single word of a name, or a price, read with less confidence than this holds the row back,
// even when the line as a whole was read clearly.
export const WORD_DOUBT = 60;

// Patterns use \u escapes only, so they read the same whatever encoding a page declares.
const DEVANAGARI_ZERO = 0x0966;
const DEVANAGARI = /\p{Script=Devanagari}/u;
const LATIN = /[A-Za-z]/;
const LETTER = /\p{L}/u;
const CURRENCY = /^(?:\u20B9|rs\.?|inr|\u0930[\u0941\u0942]\.?)$/iu;
const CURRENCY_PREFIX = /^(?:\u20B9|rs\.?|inr|\u0930[\u0941\u0942]\.?)/iu;
// A number followed by one of these words is a quantity in the name ("12 Pcs"), not a price.
const QUANTITY_UNITS = new Set(['pc', 'pcs', 'piece', 'pieces', 'nos', 'no', 'kg', 'kgs', 'g', 'gm', 'gms', 'gram', 'grams',
  'ml', 'l', 'lt', 'ltr', 'litre', 'liter', 'litres', 'liters', 'plate', 'plates', 'pack', 'packs', 'inch', 'inches', 'cup', 'cups', 'glass']);

// Readable digits, no dot or dash leaders, single spaces. Letters and symbols are kept as read.
export function normalizeMenuLine(text: string): string {
  return text.normalize('NFC')
    .replace(/[\u0966-\u096F]/gu, digit => String(digit.charCodeAt(0) - DEVANAGARI_ZERO))
    .replace(/[|\u00A6]/g, ' ')
    // The rupee sign is often read as "%", "¥" or "x" before a price ("x80", "%10"): it is the rupee sign.
    .replace(/(^|\s)[%\u00A5xX](?=\d{2,5}(?:\/-?)?(?:\s|$))/g, '$1\u20B9')
    .replace(/(?:\s*[.\u00B7\u2022\u2026_~]){3,}\s*/g, ' ')
    .replace(/\s-{2,}\s*|\s*-{2,}\s/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// The amount in a price-like token ("120", "₹120", "Rs.120", "120/-", "1,200"), or null.
export function menuPriceValue(token: string): string | null {
  // "20/-" is often read as "201-" or "20l-": a slash-like character before a final dash is the slash.
  let value = token.replace(CURRENCY_PREFIX, '').replace(/[1lI|\]\\]-$/, '/-').replace(/(?:\/-|\/|-)$/, '');
  if (/^\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?$/.test(value)) value = value.replace(/,/g, '');
  if (!/^\d{1,6}(?:\.\d{1,2})?$/.test(value)) return null;
  return value.replace(/^0+(?=\d)/, '');
}
const currencyMarked = (token: string) => CURRENCY_PREFIX.test(token) || /\d[/1lI|\]\\]-$/.test(token);
const unitWord = (token: string | undefined) => token !== undefined && QUANTITY_UNITS.has(token.toLowerCase().replace(/[.)]$/, ''));

interface Segment { name: string[]; prices: string[] }

// Split one line into name/price segments. "Tea 10 Coffee 20" gives two segments.
export function splitMenuLine(line: string): { segments: Segment[]; trailing: string[] } {
  const tokens = line.split(' ').filter(Boolean);
  const segments: Segment[] = [];
  let name: string[] = [], prices: string[] = [], currencyNext = false;
  const close = () => { segments.push({ name, prices }); name = []; prices = []; };
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index]!;
    if (CURRENCY.test(token)) { currencyNext = true; continue; }
    if (token === '/-') continue;
    const value = menuPriceValue(token);
    const marked = currencyNext || currencyMarked(token);
    currencyNext = false;
    const quantity = value !== null && !marked && unitWord(tokens[index + 1]);
    // A bare number that starts an item name ("7 Up") is part of the name.
    const leadingNumber = value !== null && !marked && !name.length && !prices.length && index + 1 < tokens.length
      && LETTER.test(tokens[index + 1]!) && !CURRENCY.test(tokens[index + 1]!);
    if (value !== null && !quantity && !leadingNumber) { prices.push(value); continue; }
    if (prices.length) close();
    name.push(token);
  }
  if (prices.length) close();
  return { segments, trailing: name };
}

function splitScripts(text: string): { name: string; regionalName: string } {
  const words = text.split(' ').filter(Boolean);
  const regional = words.filter(word => DEVANAGARI.test(word));
  const other = words.filter(word => !DEVANAGARI.test(word));
  // Both scripts on one line: the Devanagari words are the regional name.
  if (regional.length && other.some(word => LATIN.test(word))) return { name: other.join(' '), regionalName: regional.join(' ') };
  return { name: words.join(' '), regionalName: '' };
}
const cleanText = (text: string) => text.replace(/^[\s:_\u2013\u2014-]+|[\s:_\u2013\u2014-]+$/gu, '');

// Headings: a short line without a price that ends with a colon or is in capitals; or the first
// line of a block, followed by a product line. Devanagari has no capitals, so a short Devanagari
// line between product lines is also a heading. Straight after another heading, only a colon or
// capitals make a heading: the line is more likely an item whose price was not read.
function isHeading(text: string, context: { first: boolean; priceFollows: boolean; afterProduct: boolean; afterHeading: boolean; capitalsMenu: boolean }): boolean {
  const words = text.split(' ').filter(Boolean);
  if (!words.length || words.length > 5 || text.length > 40 || /\d/.test(text) || !LETTER.test(text)) return false;
  if (/:$/.test(text)) return true;
  const latin = text.replace(/[^A-Za-z]/g, '');
  // On a menu whose items are printed in capitals, capitals do not mark a heading.
  if (!context.capitalsMenu && latin.length >= 3 && latin === latin.toUpperCase() && !DEVANAGARI.test(text)) return true;
  if (context.afterHeading || !context.priceFollows || words.length > 4) return false;
  return context.first || (context.afterProduct && DEVANAGARI.test(text) && !latin.length);
}

const devanagariOnly = (text: string) => DEVANAGARI.test(text) && !LATIN.test(text);
// Devanagari letters (vowel signs are marks, not letters): "इडली" has 3.
const devanagariLetters = (text: string) => (text.match(/\p{Script=Devanagari}/gu) ?? []).filter(character => /\p{L}/u.test(character)).length;
// Text that can be a Marathi name: Devanagari only, with at least two letters.
const marathiName = (text: string) => devanagariOnly(text) && devanagariLetters(text) >= 2;

// The consonants of a Devanagari text (vowel signs, halant and nukta dropped): "हरा भरा कबाब" → हरभरकबब.
const consonants = (text: string) => text.normalize('NFD').replace(/[^\u0915-\u0939]/g, '');
// Dice similarity of the consonant pairs of two Devanagari texts (0 to 1).
const devanagariSimilarity = (a: string, b: string) => {
  const pairs = (text: string) => {
    const letters = consonants(text);
    if (letters.length < 2) return letters ? [letters] : [];
    return [...letters].slice(1).map((letter, index) => letters[index] + letter);
  };
  const first = pairs(a); const second = pairs(b);
  if (!first.length || !second.length) return 0;
  const left = [...second];
  let common = 0;
  for (const pair of first) {
    const at = left.indexOf(pair);
    if (at >= 0) { common++; left.splice(at, 1); }
  }
  return (2 * common) / (first.length + second.length);
};
const simpleKey = (text: string) => text.toLowerCase().replace(/[^a-z]/g, '');
// How likely a Marathi line printed below an English name is that product's Marathi name, from the
// built-in dictionary and the sound of the English name (menuTranslate.ts): 'same' (pair them),
// 'different' (another product: keep it as its own row) or 'unsure' (pair them, but hold the row
// back with a warning). Nothing on the menu is assumed from the line's position alone.
export const MERGE_SAME = 0.5;
export const MERGE_DIFFERENT = 0.25;
export const regionalNameMatch = (english: string, marathi: string): 'same' | 'different' | 'unsure' => {
  const back = marathiToEnglish(marathi);
  if (back && simpleKey(back.text) === simpleKey(english)) return 'same';
  const similarity = devanagariSimilarity(englishToMarathi(english).text, marathi);
  if (similarity >= MERGE_SAME) return 'same';
  return similarity < MERGE_DIFFERENT ? 'different' : 'unsure';
};

// OCR paragraphs (lines with confidence) → candidates, headings and the lines not used.
// bilingual (English + Marathi): English names are Product Names and Marathi names Regional
// Names, matched only by the menu layout (same line, the line below, or a separate Marathi
// section with the same prices in the same order). Nothing is translated.
// bilingual: English + Marathi (Marathi names go to Regional Name). marathi: a Marathi menu
// (Marathi names are the Product Name; Regional Name stays blank).
export function parseMenuText(paragraphs: OcrLine[][], options: { bilingual?: boolean; marathi?: boolean } = {}): MenuParseResult {
  const bilingual = !!options.bilingual && !options.marathi, marathi = !!options.marathi;
  const candidates: MenuCandidate[] = [];
  const headings: string[] = [];
  const unused: string[] = [];
  let lines = paragraphs.map(paragraph => paragraph
    .map(line => ({ source: line.text.trim(), confidence: line.confidence, text: normalizeMenuLine(line.text),
      name: line.name === undefined ? undefined : normalizeMenuLine(line.name), price: line.price === undefined ? undefined : normalizeMenuLine(line.price),
      heading: !!line.heading, otherPrice: line.otherPrice, nameConfidence: line.nameConfidence, priceConfidence: line.priceConfidence,
      otherName: line.otherName === undefined ? undefined : normalizeMenuLine(line.otherName), nameStartsLate: line.nameStartsLate, box: line.box,
      priceSecondLook: line.priceSecondLook }))
    .filter(line => line.text));
  const priced = (line: { text: string }) => {
    const { segments } = splitMenuLine(line.text);
    // A product line (name and price), not a lone price that belongs to the line above.
    return segments.some(segment => segment.name.length && segment.prices.length);
  };
  // An add-on label printed on the same row as one priced item to its right ("ADD ON  Ice Cream 10/-",
  // read as "ADD O"): the item is an add-on, not a product of the section above. The label is not a
  // heading for anything else. Only with positions from the photo.
  type ParsedLine = typeof lines[number][number];
  const addOnLabels = new Map<ParsedLine, ParsedLine>();
  const everyLine = lines.flat();
  for (const label of everyLine) {
    if (!label.box || priced(label) || !ADD_ON_LABEL.test(cleanText(label.text))) continue;
    const at = label.box;
    const item = everyLine.filter(other => other !== label && !!other.box && priced(other) && !addOnLabels.has(other) && other.box.x0 >= at.x1 - 2
      && other.box.x0 - at.x1 <= 8 * (other.box.y1 - other.box.y0)
      && spanOverlap(at.y0, at.y1, other.box.y0, other.box.y1) >= 0.5 * (other.box.y1 - other.box.y0))
      .sort((a, b) => a.box!.x0 - b.box!.x0)[0];
    if (item) addOnLabels.set(item, label);
  }
  const usedLabels = new Set(addOnLabels.values());
  if (usedLabels.size) lines = lines.map(paragraph => paragraph.filter(line => !usedLabels.has(line))).filter(paragraph => paragraph.length);
  // The usual height of a product line on the photo (for labels printed much larger, see below).
  const productHeights = lines.flat().filter(line => line.box && priced(line)).map(line => line.box!.y1 - line.box!.y0).sort((a, b) => a - b);
  const productHeight = productHeights[Math.floor(productHeights.length / 2)];
  // Products from blocks without any product line (name and price): on a menu whose products are
  // priced, these are titles, slogans and logo text, moved to the lines not used at the end.
  const fromUnpricedBlocks = new Set<MenuCandidate>();
  // Menu content is judged block by block (an OCR block is a column of text). OCR also reads marks
  // inside food photos and decorations as short words, in blocks of their own; judged line by line,
  // a few of them pass as products and a stray digit as a price. A block is menu content when it
  // holds a product line (name and price), is a column of prices (names printed apart from their
  // prices), or holds at least one clearly read word. Every line of any other block is left out
  // (listed with the lines not used): it gives no product, heading or price.
  const pictureBoxes: MenuBox[] = [];
  const menuBlocks = lines.filter(block => {
    if (block.some(priced) || block.every(priceOnlyLine) || block.some(clearlyReadWord)) return true;
    unused.push(...block.map(line => line.source));
    const box = blockBox(block);
    if (box) pictureBoxes.push(box);
    return false;
  });
  const flat = menuBlocks.flat();
  // Most product lines in capitals: a capitals menu (see isHeading).
  const productLines = flat.filter(priced);
  const capitalsMenu = productLines.length >= 4
    && productLines.filter(line => /[A-Z]{2}/.test(line.text) && !/[a-z]/.test(line.text)).length >= productLines.length * 0.6;
  let category = '';
  let regionalCategory = '';
  // The menu section the current heading starts: where the heading is, and the blocks of products
  // that took it. Used only when the photo gives positions (see sameSection).
  let section = null as { heading: MenuBox | undefined; blocks: MenuBox[] } | null;
  let headingConfidence = 0;
  // The OCR text of a heading label that could not be read: the products after it get no category
  // (as before) and say why.
  let unreadHeading = '';
  let lastKind = 'none' as 'none' | 'heading' | 'product';
  let unpaired: MenuCandidate[] = [];
  let flatIndex = 0;

  const add = (nameWords: string[], prices: string[], line: { source: string; confidence: number; otherPrice?: string; nameConfidence?: number;
    priceConfidence?: number; otherName?: string; nameStartsLate?: boolean; priceSecondLook?: boolean }, flags: CandidateFlag[]) => {
    // Stray marks read from pictures or borders are not products.
    if (looksLikeNoise(nameWords.join(' '), line.confidence)) { unused.push(line.source); return null; }
    let { name, regionalName } = splitScripts(cleanText(nameWords.join(' ')));
    const allFlags = [...flags];
    // A Marathi menu: the Marathi words are the name; stray Latin letters (read from pictures or
    // borders) are left out and the row is flagged.
    if (marathi) {
      const words = cleanText(nameWords.join(' ')).split(' ').filter(Boolean);
      const kept = words.filter(word => !LATIN.test(word));
      if (kept.length < words.length) allFlags.push('extra-words');
      name = cleanText(kept.join(' ')); regionalName = '';
      if (!marathiName(name.replace(/[\p{N}\s]/gu, '') || name)) { unused.push(line.source); return null; }
    }
    // Only a Marathi name: it is the Regional Name; the English Product Name is left for the user.
    if (bilingual && devanagariOnly(name)) {
      if (!marathiName(name)) { unused.push(line.source); return null; }
      regionalName = name; name = ''; allFlags.push('regional-only');
    }
    // Two readings of the price disagree: both are offered and none is chosen.
    if (prices.length === 1 && line.otherPrice && line.otherPrice !== prices[0]) { prices = [prices[0]!, line.otherPrice]; allFlags.push('price-check'); }
    else if (prices.length > 1) allFlags.push('several-prices');
    if (!prices.length) allFlags.push('missing-price');
    if (line.confidence < LOW_CONFIDENCE) allFlags.push('low-confidence');
    // Separate checks for the name and the price: each must be clearly read on its own.
    else if ((line.nameConfidence !== undefined && line.nameConfidence < WORD_DOUBT)
      // A name of one or two letters or digits ("al") is a fragment, not a product name ("7 Up" is kept).
      || (name && (name.match(/[\p{L}\p{M}\p{N}]/gu) ?? []).length < 3)) allFlags.push('name-unclear');
    if (prices.length && line.priceConfidence !== undefined && line.priceConfidence < WORD_DOUBT && !allFlags.includes('low-confidence')) allFlags.push('price-unclear');
    if (line.nameStartsLate) allFlags.push('name-start');
    if (prices.length && line.priceSecondLook) allFlags.push('price-reread');
    if (!category && unreadHeading) allFlags.push('heading-unread');
    // A second reading of the name that disagrees: both are shown; neither is chosen.
    let otherName: string | undefined;
    if (line.otherName !== undefined) {
      const second = cleanText(line.otherName);
      if (second && second.normalize('NFC').replace(/\s+/g, ' ') !== (name || regionalName).normalize('NFC').replace(/\s+/g, ' ')) { otherName = second; allFlags.push('name-check'); }
    }
    const candidate: MenuCandidate = { otherName, name, regionalName, price: prices.length === 1 ? prices[0]! : '', prices,
      category, headingConfidence: category ? headingConfidence : 0, ...(category && regionalCategory ? { regionalCategory } : {}),
      ...(!category && unreadHeading ? { unreadHeading } : {}), source: line.source, confidence: Math.round(line.confidence), flags: allFlags };
    candidates.push(candidate);
    return candidate;
  };

  for (const paragraph of menuBlocks) {
    const parsed = paragraph.map(line => ({ line, ...splitKnownLine(line) }));
    // A paragraph of prices only, after the same number of names without prices: a
    // menu laid out in columns. Pair them in order and mark each pair for checking.
    const priceOnly = parsed.every(entry => !entry.trailing.length && entry.segments.length && entry.segments.every(segment => !segment.name.length));
    if (priceOnly) {
      const prices = parsed.flatMap(entry => entry.segments.flatMap(segment => segment.prices));
      if (prices.length && prices.length === unpaired.length) {
        unpaired.forEach((candidate, index) => {
          candidate.price = prices[index]!; candidate.prices = [prices[index]!];
          candidate.flags = [...candidate.flags.filter(flag => flag !== 'missing-price'), 'matched-by-position'];
        });
        unpaired = [];
      } else parsed.forEach(entry => unused.push(entry.line.source));
      flatIndex += paragraph.length;
      continue;
    }
    // A new block of products after a gap, with no heading read for it, may be a new section whose
    // heading could not be read: leave its category for the user rather than guess.
    // The photo can show that the block continues the current section instead: the next column of
    // the same panel, or the same column continued below a food photo (see sameSection).
    const box = blockBox(paragraph);
    // Its first line that could be a heading (two letters or more, read with 50% confidence or
    // more, as headings need) must be a product: a mark from a photo ("1)") is passed over.
    const first = paragraph.find(line => line.confidence >= 50 && (line.text.match(/\p{L}/gu) ?? []).length >= 2);
    const continues = !!category && !!section && !!box && !!first && priced(first) && sameSection(section, box, pictureBoxes);
    // A block that gives no product and no heading (text read from a title or a picture) changes
    // nothing: the category in force before it is restored after it.
    const before = { category, regionalCategory, section, unreadHeading, products: candidates.length, headings: headings.length };
    if (lastKind === 'product' && !continues) { category = ''; regionalCategory = ''; section = null; unreadHeading = ''; }
    // A heading applies to the products below it: a block that starts above the heading (the top of
    // another column, text beside a footer) does not take it.
    const headingBox = section?.heading;
    if (lastKind === 'heading' && headingBox && box && box.y0 < headingBox.y0 - (headingBox.y1 - headingBox.y0)) {
      category = ''; regionalCategory = ''; section = null;
    }
    let previous: MenuCandidate | null = null;
    // The product read from the line just above, for a Marathi name printed below an English one.
    let above: MenuCandidate | null = null;
    parsed.forEach((entry, index) => {
      const { line, segments, trailing } = entry;
      const next = flat[flatIndex + 1];
      flatIndex++;
      const named = segments.filter(segment => segment.name.length);
      const lineAbove = above;
      above = null;
      if (bilingual && devanagariOnly(line.text) && (named.length || trailing.length)) {
        const prices = segments.flatMap(segment => segment.prices);
        const words = [...named.flatMap(segment => segment.name), ...trailing];
        // A Marathi line right below an English product without a Marathi name is that product's
        // Regional Name. A price on it is used only when the English line had none or the same one.
        const samePrice = !prices.length || (prices.length === 1 && (!lineAbove?.prices.length || lineAbove.price === prices[0]));
        // It must also read as the same product (dictionary or sound): "Hara Bhara Kabab 160" with
        // "कचोरी" below it (its price not read) are two products, and stay two rows.
        const pairable = !!lineAbove && !lineAbove.regionalName && !!lineAbove.name && named.length <= 1 && samePrice && marathiName(words.join(' '));
        const match = pairable ? regionalNameMatch(lineAbove!.name, cleanText(words.join(' '))) : 'different';
        // Not the same product, and no price of its own read: another product whose price was not
        // read (not a heading). It is a row of its own, held back for the user to check.
        if (pairable && match === 'different' && !prices.length) {
          previous = add(words, [], line, ['possible-merge']);
          if (previous) unpaired.push(previous);
          above = previous;
          lastKind = 'product';
          return;
        }
        if (lineAbove && match !== 'different') {
          lineAbove.regionalName = cleanText(words.join(' '));
          if (match === 'unsure') lineAbove.flags.push('possible-merge');
          lineAbove.source = `${lineAbove.source} / ${line.source}`;
          if (prices.length && !lineAbove.prices.length) {
            lineAbove.price = prices[0]!; lineAbove.prices = prices;
            lineAbove.flags = lineAbove.flags.filter(flag => flag !== 'missing-price');
            unpaired = unpaired.filter(candidate => candidate !== lineAbove);
            previous = null;
          }
          return;
        }
        // A Marathi line right below an English heading is the same heading; the English one is the
        // category and the Marathi text is kept as its regional name (shown, not imported).
        if (lastKind === 'heading' && !prices.length) {
          if (category && !regionalCategory && !named.length && marathiName(trailing.join(' '))) regionalCategory = cleanText(trailing.join(' '));
          else unused.push(line.source);
          return;
        }
      }
      if (!named.length && !trailing.length) {
        // A lone price straight after a name without a price belongs to it.
        const prices = segments.flatMap(segment => segment.prices);
        if (previous && previous.flags.includes('missing-price') && prices.length) {
          previous.price = prices.length === 1 ? prices[0]! : ''; previous.prices = prices;
          previous.flags = [...previous.flags.filter(flag => flag !== 'missing-price'), 'matched-by-position', ...(prices.length > 1 ? ['several-prices' as const] : [])];
          unpaired = unpaired.filter(candidate => candidate !== previous);
        } else unused.push(line.source);
        previous = null;
        return;
      }
      if (!named.length) {
        const text = trailing.join(' ');
        // A sentence without a price ("Thank You, Please Visit Again.") is a slogan or footer: neither
        // a heading nor a product. It stays in the lines not used.
        if (sentenceLike(text)) { unused.push(line.source); previous = null; return; }
        // Section numbering, or a mark read from an icon, before a heading ("3. VEG SPECIAL").
        const headingText = text.replace(/^[\d\u0966-\u096F]{1,2}[.)]\s+(?=\p{L})/u, '');
        const label = line.heading ? headingLabel(headingText) : '';
        const headingLike = label || isHeading(headingText, { first: index === 0 || lastKind === 'none', priceFollows: !!next && priced(next),
          afterProduct: lastKind === 'product', afterHeading: lastKind === 'heading', capitalsMenu });
        // A heading needs three clearly written letters, or two read with confidence (not "भः" from a logo).
        const letters = ((label || headingText).match(/\p{L}/gu) ?? []).length;
        // and must itself be read with some confidence (not a mark on a photo read as "ERT").
        if (headingLike && (line.confidence < 50 || !(letters >= 3 || (letters >= 2 && line.confidence >= LOW_CONFIDENCE)))) { unused.push(line.source); previous = null; return; }
        if (headingLike) {
          // A heading in both scripts ("SNACKS नाश्ता"): the English words are the heading.
          const heading = label || cleanText(headingText);
          const scripts = bilingual && LATIN.test(heading) && DEVANAGARI.test(heading) ? splitScripts(heading) : { name: heading, regionalName: '' };
          category = scripts.name;
          regionalCategory = scripts.regionalName;
          section = { heading: line.box, blocks: [] };
          headings.push(category);
          headingConfidence = Math.round(line.confidence);
          unreadHeading = '';
          previous = null;
          lastKind = 'heading';
        } else if (text.split(' ').length > 6 || !LETTER.test(text) || looksLikeNoise(text, line.confidence)) {
          // Long text without a price is usually a description, not a product.
          unused.push(line.source);
          previous = null;
        } else {
          // Text without a price between products, directly followed by more products, may be a
          // section heading that could not be read (a decorative title): the products after it
          // get no category rather than the previous section's.
          const betweenProducts = lastKind === 'product' && !!next && priced(next) && !(bilingual && devanagariOnly(next.text));
          if (betweenProducts) { category = ''; regionalCategory = ''; section = null; }
          // One word printed far larger than the products around it (a label on a ribbon, read as
          // "correc") is that unread heading, not a product: it stays in the lines not used, and the
          // products after it say why they have no category.
          if (betweenProducts && productHeight && line.box && text.split(' ').length === 1 && line.box.y1 - line.box.y0 >= productHeight * 2.5) {
            unreadHeading = line.source;
            unused.push(line.source);
            previous = null;
            lastKind = 'heading';
            return;
          }
          previous = add(trailing, [], line, []);
          if (previous) unpaired.push(previous);
          above = previous;
          lastKind = 'product';
        }
        return;
      }
      // English and Marathi sections side by side are read as one line ("Idli 40 इडली 40"): an
      // English item directly followed by a Marathi-only item with the same price is one product.
      const items: { segment: Segment; extra: CandidateFlag[] }[] = [];
      for (const segment of named) {
        const last = items.at(-1);
        const sameProduct = bilingual && last && !last.extra.length && LATIN.test(last.segment.name.join(' ')) && devanagariOnly(segment.name.join(' '))
          && segment.prices.length === 1 && last.segment.prices.length === 1 && segment.prices[0] === last.segment.prices[0];
        if (sameProduct) {
          last.segment = { name: [...last.segment.name, ...segment.name], prices: last.segment.prices };
          last.extra.push('regional-by-order');
        } else items.push({ segment, extra: [] });
      }
      const flags: CandidateFlag[] = items.length > 1 ? ['split-line'] : [];
      if (trailing.length) flags.push('extra-words');
      previous = null;
      lastKind = 'product';
      const added = items.map(({ segment, extra }) => add(segment.name, segment.prices, line, [...flags, ...extra]));
      // An add-on: its own category from the label, never the section's; held back for the user.
      const addOn = addOnLabels.get(line);
      if (addOn) for (const candidate of added) {
        if (!candidate) continue;
        const label = cleanText(addOn.text);
        candidate.category = /^add/i.test(label) ? 'ADD ON' : label;
        candidate.headingConfidence = Math.round(addOn.confidence);
        delete candidate.regionalCategory; delete candidate.unreadHeading;
        candidate.flags = [...candidate.flags.filter(flag => flag !== 'heading-unread'), 'add-on'];
        candidate.source = `${addOn.source} · ${candidate.source}`;
      }
      above = added.length === 1 ? added[0]! : null;
    });
    if (!paragraph.some(priced)) candidates.slice(before.products).forEach(candidate => fromUnpricedBlocks.add(candidate));
    if (candidates.length === before.products && headings.length === before.headings) ({ category, regionalCategory, section, unreadHeading } = before);
    // The block's products below the heading belong to its section.
    else if (category && section && box) section.blocks.push(section.heading && section.heading.y0 > box.y0 ? { ...box, y0: section.heading.y0 } : box);
  }
  // A menu whose products are priced (at least five, and most of them): names without a price from
  // blocks holding no product line are titles, slogans and logo text ("Have a cup of positivity",
  // "CHAI COFFEE | CHASKA"). They are moved to the lines not used, never deleted: the user still sees
  // them there. Names matched to a separate column of prices, and Marathi rows, are kept.
  const pricedCount = candidates.filter(candidate => candidate.prices.length).length;
  if (pricedCount >= 5 && pricedCount >= candidates.length * 0.6) {
    for (const candidate of fromUnpricedBlocks) {
      if (candidate.prices.length || candidate.regionalName || candidate.flags.some(flag => flag === 'matched-by-position' || flag === 'regional-only' || flag === 'possible-merge')) continue;
      candidates.splice(candidates.indexOf(candidate), 1);
      unused.push(candidate.source);
    }
  }
  if (bilingual) matchRegionalSections(candidates, headings, unused);
  flagPriceOutliers(candidates);
  return { candidates, headings, unused };
}

// An add-on label as read ("ADD ON", "ADD-ON", "ADD O", "EXTRAS", "TOPPINGS").
const ADD_ON_LABEL = /^(?:add(?:[\s-]*o(?:ns?)?)?|addons?|extras?|toppings?)$/i;

// A sentence (a slogan or footer): four words or more with a comma, ending with a full stop or with a
// word in small letters ("Thank You, Please Visit Again."), or six words or more ending with a full stop. A
// stray mark read after it ("Again. a") is ignored. Not a sentence: a heading such as "Rice, Noodles
// & Pasta" or a name with a stray full stop ("Paneer Butter Masala.").
function sentenceLike(text: string): boolean {
  const words = text.split(' ').filter(Boolean);
  while (words.length > 2 && wordLetters(words.at(-1)!) <= 1 && !/\d/.test(words.at(-1)!)) words.pop();
  const body = words.join(' ');
  const stop = /[.!?]["”’']?$/u.test(body);
  return (words.length >= 4 && /,/.test(body) && (stop || /(?:^|\s)[a-z]/.test(body))) || (words.length >= 6 && stop);
}

// English + Marathi menus printed as separate sections: a run of Marathi-only products is matched
// to English products, in order, only when one run of English products has exactly the same
// prices (at least two). Otherwise the Marathi rows stay separate for the user.
function matchRegionalSections(candidates: MenuCandidate[], headings: string[], unused: string[]) {
  const runs: MenuCandidate[][] = [];
  candidates.forEach((candidate, index) => {
    if (!candidate.flags.includes('regional-only')) return;
    const previous = candidates[index - 1];
    if (previous?.flags.includes('regional-only') && runs.length) runs.at(-1)!.push(candidate); else runs.push([candidate]);
  });
  for (const run of runs) {
    if (run.length < 2 || run.some(candidate => !candidate.price)) continue;
    const english = candidates.filter(candidate => candidate.name && !candidate.regionalName);
    const starts = english.map((_, start) => start).filter(start => start + run.length <= english.length
      && run.every((marathi, offset) => english[start + offset]!.price === marathi.price));
    if (starts.length !== 1) continue;
    run.forEach((marathi, offset) => {
      const target = english[starts[0]! + offset]!;
      target.regionalName = marathi.regionalName;
      target.source = `${target.source} / ${marathi.source}`;
      target.flags.push('regional-by-order');
      candidates.splice(candidates.indexOf(marathi), 1);
    });
  }
  // Marathi names on the menu (at least two), but none matched to a product: the row is marked.
  const marathiOnMenu = candidates.filter(candidate => candidate.regionalName).length
    + [...headings, ...unused].filter(text => marathiName(text)).length >= 2;
  if (!marathiOnMenu) return;
  for (const candidate of candidates) if (candidate.name && !candidate.regionalName) candidate.flags.push('regional-missing');
}

// Uses the name/price split found from word positions when the name alone holds no price other
// than a number at its end ("Paneer 65"); otherwise reads the whole line.
function splitKnownLine(line: { text: string; name?: string; price?: string }): { segments: Segment[]; trailing: string[] } {
  if (line.name !== undefined && line.price !== undefined) {
    const prices = splitMenuLine(line.price);
    const name = splitMenuLine(line.name);
    const priceValues = prices.segments.flatMap(segment => segment.prices);
    const nameWords = line.name.split(' ').filter(Boolean);
    const numberAtEnd = name.segments.length === 1 && !name.trailing.length && name.segments[0]!.prices.length === 1
      && name.segments[0]!.name.length > 0 && menuPriceValue(nameWords.at(-1)!) !== null && !currencyMarked(nameWords.at(-1)!);
    if (priceValues.length && !prices.trailing.length && prices.segments.every(segment => !segment.name.length) && numberAtEnd)
      return { segments: [{ name: nameWords, prices: priceValues }], trailing: [] };
  }
  return splitMenuLine(line.text);
}

// A heading read from a ribbon or box, without stray marks ("| SHAKES |", "SANDWICH J").
// A price five times smaller or larger than every nearby price in the same section is held for
// checking: a digit may have been lost or added ("26" among 260s, "1070" among 90s). Sections
// with different price levels (tea after starters) are compared separately.
function flagPriceOutliers(candidates: MenuCandidate[]) {
  const priced = candidates.filter(candidate => Number(candidate.price) > 0);
  priced.forEach(candidate => {
    const value = Number(candidate.price);
    const section = priced.filter(other => other.category === candidate.category);
    const position = section.indexOf(candidate);
    const near = [...section.slice(Math.max(0, position - 2), position), ...section.slice(position + 1, position + 3)].map(other => Number(other.price));
    if (near.length >= 2 && near.every(other => value * 5 < other || value > other * 5) && !candidate.flags.includes('price-outlier')) candidate.flags.push('price-outlier');
  });
}

function headingLabel(text: string): string {
  const words = text.split(' ').filter(word => LETTER.test(word));
  while (words.length > 1 && (words.at(-1)!.match(/\p{L}/gu) ?? []).length < 2) words.pop();
  const label = cleanText(words.join(' '));
  return /\d/.test(label) || label.split(' ').length > 5 || (label.match(/\p{L}/gu) ?? []).length < 3 ? '' : label;
}

// Letters in a word, counting Devanagari vowel signs, so a short Marathi word ("चहा") counts as written.
// ---- Menu sections across columns (positions from the photo) ----
// The box around a block's lines; undefined when a line has no position (typed or pasted text).
function blockBox(block: { box?: MenuBox }[]): MenuBox | undefined {
  if (!block.length || block.some(line => !line.box)) return undefined;
  const boxes = block.map(line => line.box!);
  return { x0: Math.min(...boxes.map(box => box.x0)), y0: Math.min(...boxes.map(box => box.y0)),
    x1: Math.max(...boxes.map(box => box.x1)), y1: Math.max(...boxes.map(box => box.y1)) };
}
const spanOverlap = (a0: number, a1: number, b0: number, b1: number) => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));

// A block of products (starting with a product line, so no unread heading tops it) continues the
// section of the current heading when the photo shows it is part of the same panel:
// - beside a block of that section (the next column): they share most of their height, barely
//   overlap side by side, and the block starts below the heading; or
// - in the same column as a block of that section, right below it with only text read from a
//   picture (a food photo) in the gap between them.
// Anything else (a separate panel, a gap with no picture, text that could be an unread heading)
// is not joined: its category is left for the user, as before.
function sameSection(section: { heading: MenuBox | undefined; blocks: MenuBox[] }, box: MenuBox, pictures: MenuBox[]): boolean {
  const tall = (item: MenuBox) => item.y1 - item.y0, wide = (item: MenuBox) => item.x1 - item.x0;
  if (section.heading && box.y0 < section.heading.y0) return false;
  return section.blocks.some(block => {
    const sideBySide = spanOverlap(block.x0, block.x1, box.x0, box.x1) <= 0.2 * Math.min(wide(block), wide(box));
    const shared = spanOverlap(block.y0, block.y1, box.y0, box.y1);
    // The next column, not a panel further across the page.
    const apart = Math.max(block.x0, box.x0) - Math.min(block.x1, box.x1);
    if (sideBySide) return shared >= 0.5 * Math.min(tall(block), tall(box)) && apart <= Math.max(wide(block), wide(box));
    if (box.y0 < block.y1 || spanOverlap(block.x0, block.x1, box.x0, box.x1) < 0.5 * Math.min(wide(block), wide(box))) return false;
    // Same column, below: the gap holds a picture.
    return pictures.some(picture => picture.y0 >= block.y1 - tall(picture) * 0.5 && picture.y1 <= box.y0 + tall(picture) * 0.5
      && spanOverlap(picture.x0, picture.x1, box.x0, box.x1) > 0);
  });
}

const wordLetters = (word: string) => (word.match(/[\p{L}\p{M}]/gu) ?? []).length;
// A line of prices only ("120", "₹ 90 120"): part of a column of prices.
function priceOnlyLine(line: { text: string }): boolean {
  const { segments, trailing } = splitMenuLine(line.text);
  return !trailing.length && segments.length > 0 && segments.every(segment => !segment.name.length);
}
// A word that is clearly written text, not a mark: four letters or more read with some confidence,
// or three letters read with confidence ("Tea", "चहा"). Marks read from pictures are short words
// read with doubt ("oy", "K.", "ify i").
function clearlyReadWord(line: { text: string; confidence: number }): boolean {
  return line.text.split(' ').some(word => {
    const letters = wordLetters(word);
    return (letters >= 4 && line.confidence >= 50) || (letters >= 3 && line.confidence >= LOW_CONFIDENCE);
  });
}

// A name with no word of three or more letters, read with low confidence ("y o", "= i").
function looksLikeNoise(text: string, confidence: number): boolean {
  const longestWord = Math.max(0, ...text.split(' ').map(word => (word.match(/\p{L}/gu) ?? []).length));
  return longestWord < 3 && confidence < 60;
}

// ---- Rebuilding menu rows from word positions ----
// OCR often reads a price column as a separate block from the names beside it. Rows are
// rebuilt from where each word sits: words form phrases, each price joins the nearest name to
// its left on the same row, and phrases are grouped into columns by their left edge, so a
// heading applies to the items under it in the same column.
// heading: re-read as a label on a ribbon or box. otherPrice: a second, digits-only reading of a
// price that differs from the first.
// otherReading: the same spot was also read clearly as Marathi (English + Marathi menus).
// secondLook: a price found only by a second, closer reading of the price column (menuOcr.ts).
export interface OcrWord { text: string; confidence: number; x0: number; y0: number; x1: number; y1: number; heading?: boolean; otherPrice?: string; otherReading?: string;
  secondLook?: boolean }

const overlapShare = (a: OcrWord, b: OcrWord) => {
  const width = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0), tall = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  if (width <= 0 || tall <= 0) return 0;
  return width * tall / Math.min((a.x1 - a.x0) * (a.y1 - a.y0), (b.x1 - b.x0) * (b.y1 - b.y0));
};
// Marathi words below this confidence are not used: the Marathi model also "reads" English
// letters, borders and photos as Devanagari.
export const MIN_MARATHI_CONFIDENCE = 70;

// English words plus the Marathi words from a separate Marathi reading. A Marathi word is kept
// when it is clearly read Devanagari (a name of two or more letters, or a price in Devanagari
// digits); where it covers English words, it replaces them only when they were read with doubt.
// preferMarathi: the menu is mostly Marathi (see marathiCoverage), so English words under a clearly
// read Marathi word are misreadings of it and are replaced.
export function mergeMarathiWords(english: OcrWord[], marathi: OcrWord[], options: { preferMarathi?: boolean } = {}): OcrWord[] {
  const kept = english.slice();
  for (const word of [...marathi].sort((a, b) => b.confidence - a.confidence)) {
    const text = word.text.normalize('NFC').trim();
    const isName = marathiName(text) && !/[\p{N}]/u.test(text) && word.confidence >= MIN_MARATHI_CONFIDENCE;
    const isPrice = /[\u0966-\u096F]/u.test(text) && menuPriceValue(normalizeMenuLine(text)) !== null && word.confidence >= 60;
    if (!isName && !isPrice) continue;
    const covered = kept.filter(other => overlapShare(other, word) > 0.4);
    // A clearly read English word is never replaced: only uncertain readings of the same spot are.
    const strongMarathi = !!options.preferMarathi && isName && word.confidence >= 80;
    if (!strongMarathi && covered.some(other => other.confidence >= word.confidence || (/[A-Za-z]{2}/.test(other.text) && other.confidence >= 60))) {
      // The English reading is kept, but when the spot was also read clearly as a Marathi name,
      // both readings are shown and the row waits for the user ("HATAT" where "मसाला" is printed).
      if (isName && word.confidence >= 80) for (const other of covered) {
        if (/[A-Za-z]{2}/.test(other.text) && !other.otherReading) kept.splice(kept.indexOf(other), 1, { ...other, otherReading: text });
      }
      continue;
    }
    for (const other of covered) kept.splice(kept.indexOf(other), 1);
    kept.push({ ...word, text });
  }
  return kept;
}

// The share of English name words that lie under a clearly read Marathi word. On a Marathi-only
// menu read as English + Marathi, the English model "reads" the Devanagari as Latin letters, and
// most English words are covered this way.
export function marathiCoverage(english: OcrWord[], marathi: OcrWord[]): number {
  const strong = marathi.filter(word => marathiName(word.text.normalize('NFC').trim()) && word.confidence >= 80);
  const latin = english.filter(word => /[A-Za-z]{2}/.test(word.text) && menuPriceValue(normalizeMenuLine(word.text)) === null);
  if (!latin.length) return strong.length ? 1 : 0;
  return latin.filter(word => strong.some(other => overlapShare(other, word) > 0.4)).length / latin.length;
}

// Words read with less confidence than this are dropped (marks from photos and borders).
export const MIN_WORD_CONFIDENCE = 40;

interface Phrase { words: OcrWord[]; x0: number; x1: number; y0: number; y1: number; prices: Phrase[] }
const middle = (box: { y0: number; y1: number }) => (box.y0 + box.y1) / 2;
const height = (box: { y0: number; y1: number }) => box.y1 - box.y0;
const isPriceToken = (text: string) => menuPriceValue(text) !== null || CURRENCY.test(text) || text === '/-';

export function linesFromOcrWords(input: OcrWord[], options: { bilingual?: boolean } = {}): OcrLine[][] {
  const readable = input.map(word => ({ ...word, text: normalizeMenuLine(word.text) }))
    .filter(word => word.text && word.x1 > word.x0 && word.y1 > word.y0 && word.confidence >= MIN_WORD_CONFIDENCE && (/[\p{L}\p{N}]/u.test(word.text) || word.text === '&'));
  // The same word read twice (for example from a normal and an inverted reading): keep the
  // more confident one.
  const words: OcrWord[] = [];
  for (const word of readable.sort((a, b) => b.confidence - a.confidence)) {
    const overlaps = words.some(kept => {
      const width = Math.min(kept.x1, word.x1) - Math.max(kept.x0, word.x0), tall = Math.min(kept.y1, word.y1) - Math.max(kept.y0, word.y0);
      return width > 0 && tall > 0 && width * tall > 0.4 * Math.min((kept.x1 - kept.x0) * (kept.y1 - kept.y0), (word.x1 - word.x0) * (word.y1 - word.y0));
    });
    if (!overlaps) words.push(word);
  }
  if (!words.length) return [];
  const sizes = words.map(height).sort((a, b) => a - b);
  const typical = sizes[Math.floor(sizes.length / 2)]!;
  // A mark read from a picture beside a name ("Ww" from a tea glass): one or two Latin letters, read
  // without full confidence, far taller than the text. Joined to the name it would spoil it.
  const pictureMark = (word: OcrWord) => !word.heading && word.confidence < 90 && height(word) >= typical * 2.5
    && /^[A-Za-z]{1,2}$/.test(word.text.replace(/[^\p{L}\p{N}]/gu, ''));

  // 1. Phrases: words on one row with ordinary word spacing.
  const phrases: Phrase[] = [];
  for (const word of [...words].filter(word => !pictureMark(word)).sort((a, b) => a.x0 - b.x0)) {
    let best: Phrase | undefined, bestScore = Infinity;
    for (const phrase of phrases) {
      const last = phrase.words.at(-1)!;
      const size = Math.max(height(word), height(last), typical * 0.5);
      const gap = word.x0 - last.x1, rise = Math.abs(middle(word) - middle(last));
      if (gap < -size * 0.3 || gap > size * 1.2 || rise > size * 0.45) continue;
      const score = rise + gap * 0.1;
      if (score < bestScore) { best = phrase; bestScore = score; }
    }
    if (best) { best.words.push(word); best.x1 = word.x1; best.y0 = Math.min(best.y0, word.y0); best.y1 = Math.max(best.y1, word.y1); }
    else phrases.push({ words: [word], x0: word.x0, x1: word.x1, y0: word.y0, y1: word.y1, prices: [] });
  }
  const priceOnly = (phrase: Phrase) => phrase.words.every(word => isPriceToken(word.text)) && phrase.words.some(word => menuPriceValue(word.text) !== null);
  const names = phrases.filter(phrase => !priceOnly(phrase));
  const lonePrices: Phrase[] = [];

  // 2. Each price joins the closest name to its left on the same row (prices printed a little
  // lower or higher than the name still match). Names in the next column are never to its left.
  for (const price of phrases.filter(priceOnly).sort((a, b) => a.x0 - b.x0)) {
    let best: Phrase | undefined, bestScore = Infinity;
    for (const name of names) {
      const size = Math.max(height(name), height(price), typical);
      const gap = price.x0 - name.x1, rise = Math.abs(middle(name) - middle(price));
      if (gap < -size * 0.2 || gap > size * 40 || rise > size * 0.75) continue;
      // A second price on the row (Half / Full) sits close to the first one; a number far beyond
      // it (a mark on a photo, the next column) is not this name's price.
      const lastPrice = name.prices.at(-1);
      if (lastPrice && price.x0 - lastPrice.x1 > size * 6) continue;
      const score = rise * 3 + gap * 0.2;
      if (score < bestScore) { best = name; bestScore = score; }
    }
    if (best) best.prices.push(price); else lonePrices.push(price);
  }

  // A piece of name without a price, just left of a priced name on the same row, is the start of
  // that name: a symbol between them, such as "&" in "Hot & Sour Soup", was not read.
  // English + Marathi: an English name without a price, on the same row as a priced Marathi name
  // in the column beside it, is the same product.
  const phraseText = (part: Phrase) => part.words.map(word => word.text).join(' ');
  for (const piece of [...names].sort((a, b) => b.x0 - a.x0)) {
    if (piece.prices.length || piece.words.some(word => word.heading)) continue;
    const owner = names.find(name => {
      if (name === piece || !name.prices.length || name.words.some(word => word.heading)) return false;
      const size = Math.max(typical * 0.5, Math.min(height(name), height(piece)));
      const gap = name.x0 - piece.x1;
      const marathiBeside = !!options.bilingual && LATIN.test(phraseText(piece)) && devanagariOnly(phraseText(name));
      return gap >= 0 && gap <= size * (marathiBeside ? 14 : 1.8) && Math.abs(middle(name) - middle(piece)) <= size * 0.45;
    });
    if (!owner) continue;
    owner.words.unshift(...piece.words); owner.x0 = piece.x0; owner.y0 = Math.min(owner.y0, piece.y0); owner.y1 = Math.max(owner.y1, piece.y1);
    names.splice(names.indexOf(piece), 1);
  }

  // A priced name that starts clearly right of where the other names priced in the same price
  // column start (when those are left-aligned) may have lost its first words ("Malai" of
  // "Malai Kofta" read as "Kofta").
  const priced = names.filter(name => name.prices.length);
  const startsLate = new Set<Phrase>();
  for (const name of priced) {
    const end = name.prices.at(-1)!.x1;
    const peers = priced.filter(other => Math.abs(other.prices.at(-1)!.x1 - end) <= typical * 2);
    if (peers.length < 4) continue;
    const lefts = peers.map(other => other.x0).sort((a, b) => a - b);
    const usual = lefts[Math.floor(lefts.length / 2)]!;
    const aligned = lefts.filter(left => Math.abs(left - usual) <= typical * 0.8).length;
    if (aligned >= peers.length * 0.6 && name.x0 - usual > typical * 1.5) startsLate.add(name);
  }

  // 3. Columns by left edge; within a column, rows top to bottom, with a new paragraph after a gap.
  // A heading centred or indented above a list ("Western Dishes" over its items) belongs to the
  // column of the name right below it, even though it starts further right.
  const columnLeft = new Map<Phrase, number>();
  for (const heading of names) {
    if (heading.prices.length || /\d/.test(phraseText(heading))) continue;
    const below = names.filter(name => name !== heading && name.prices.length && name.y0 >= heading.y1 - typical * 0.2 && name.y0 - heading.y1 <= typical * 2.5
      && Math.min(name.x1, heading.x1) > Math.max(name.x0, heading.x0) && name.x0 < heading.x0 - typical * 3)
      .sort((a, b) => a.y0 - b.y0)[0];
    if (below) columnLeft.set(heading, below.x0);
  }
  // A heading centred over a panel of several columns ("व्हेज स्पेशल" over two lists) has no single
  // column below it: it opens the panel's first column, so the parser meets it before the panel's
  // products (the other columns then continue its section; see sameSection). The panel is made of
  // the products starting just below the heading that are nearer this heading than any other
  // heading on the same band; the heading must lie over that panel.
  const lone = names.filter(name => !name.prices.length && !/\d/.test(phraseText(name)) && !columnLeft.has(name));
  for (const heading of lone) {
    const below = (name: Phrase) => name.prices.length > 0 && name.y0 >= heading.y1 - typical * 0.2 && name.y0 - heading.y1 <= typical * 3;
    const centre = (box: { x0: number; x1: number }) => (box.x0 + box.x1) / 2;
    const rivals = lone.filter(other => other !== heading && Math.abs(middle(other) - middle(heading)) <= typical);
    const panel = names.filter(name => below(name)
      && rivals.every(other => Math.abs(centre(name) - centre(heading)) < Math.abs(centre(name) - centre(other))));
    if (panel.length < 2) continue;
    // The panel's width includes the prices at the right of each column.
    const from = Math.min(...panel.map(name => name.x0)), to = Math.max(...panel.flatMap(name => [name.x1, ...name.prices.map(price => price.x1)]));
    // Centred over the panel (its middle third), and not starting where a column starts (a name
    // without a price at the top of one column is that column's, not the panel's).
    if (Math.abs(centre(heading) - (from + to) / 2) > (to - from) / 6) continue;
    if (panel.some(name => Math.abs(name.x0 - heading.x0) <= typical * 1.5)) continue;
    columnLeft.set(heading, Math.min(...panel.filter(name => name.x0 - from <= typical * 3).map(name => name.x0)));
  }
  const left = (row: Phrase) => columnLeft.get(row) ?? row.x0;
  const rows = [...names, ...lonePrices].sort((a, b) => left(a) - left(b));
  const columns: { left: number; rows: Phrase[] }[] = [];
  for (const row of rows) {
    const column = columns.find(entry => Math.abs(entry.left - left(row)) <= typical * 3);
    if (column) { column.rows.push(row); column.left = Math.min(column.left, left(row)); }
    else columns.push({ left: left(row), rows: [row] });
  }
  const paragraphs: OcrLine[][] = [];
  for (const column of columns.sort((a, b) => a.left - b.left)) {
    column.rows.sort((a, b) => a.y0 - b.y0);
    // A new paragraph starts after a gap clearly larger than this column's usual line gap.
    const gaps = column.rows.slice(1).map((row, index) => row.y0 - column.rows[index]!.y1).filter(gap => gap > 0).sort((a, b) => a - b);
    const usualGap = gaps.length ? gaps[Math.floor(gaps.length / 2)]! : typical;
    const breakGap = Math.max(typical * 1.2, usualGap * 1.8);
    let paragraph: OcrLine[] = [], bottom = -Infinity;
    for (const row of column.rows) {
      if (paragraph.length && row.y0 - bottom > breakGap) { paragraphs.push(paragraph); paragraph = []; }
      const parts = [row, ...row.prices.sort((a, b) => a.x0 - b.x0)];
      const all = parts.flatMap(part => part.words);
      const line: OcrLine = { text: parts.map(phraseText).join(' '), confidence: all.reduce((total, word) => total + word.confidence, 0) / all.length,
        box: { x0: Math.min(...parts.map(part => part.x0)), y0: Math.min(...parts.map(part => part.y0)), x1: Math.max(...parts.map(part => part.x1)), y1: Math.max(...parts.map(part => part.y1)) } };
      if (row.prices.length) {
        line.name = phraseText(row); line.price = row.prices.map(phraseText).join(' ');
        line.nameConfidence = Math.min(...row.words.map(word => word.confidence));
        const priceWords = row.prices.flatMap(price => price.words).filter(word => menuPriceValue(word.text) !== null);
        if (priceWords.length) line.priceConfidence = Math.min(...priceWords.map(word => word.confidence));
        line.nameBox = { x0: row.x0, y0: row.y0, x1: row.x1, y1: row.y1 };
        line.priceBox = { x0: Math.min(...row.prices.map(price => price.x0)), y0: Math.min(...row.prices.map(price => price.y0)),
          x1: Math.max(...row.prices.map(price => price.x1)), y1: Math.max(...row.prices.map(price => price.y1)) };
        if (priceWords.some(word => word.secondLook)) line.priceSecondLook = true;
        if (startsLate.has(row)) line.nameStartsLate = true;
        if (row.words.some(word => word.otherReading)) line.otherName = row.words.map(word => word.otherReading ?? word.text).join(' ');
        const other = row.prices.flatMap(price => price.words).find(word => word.otherPrice)?.otherPrice;
        if (other && row.prices.length === 1 && row.prices[0]!.words.length === 1) line.otherPrice = other;
      }
      else if (row.words.some(word => word.heading)) line.heading = true;
      paragraph.push(line);
      bottom = Math.max(row.y1, ...row.prices.map(price => price.y1));
    }
    if (paragraph.length) paragraphs.push(paragraph);
  }
  return paragraphs;
}

// Text with blank lines between paragraphs, all lines treated as confidently read.
export function paragraphsFromText(text: string): OcrLine[][] {
  return text.split(/\n\s*\n/).map(block => block.split('\n').filter(line => line.trim()).map(line => ({ text: line, confidence: 100 })))
    .filter(block => block.length);
}

// ---- Review rows, checks and the import CSV ----

export interface MenuRow {
  id: string;
  include: boolean;
  name: string;
  regionalName: string;
  price: string;
  // One of the outlet's existing categories (reused), a new category named after a menu heading
  // (created by the existing import only after the user confirms it), or blank until chosen.
  category: string;
  // The menu heading above the product, shown to help choose the category; never imported.
  heading: string;
  // The Marathi text printed with that heading (English + Marathi menus); shown, never imported.
  regionalHeading?: string;
  // The printed name and heading in the other language, when the selected language is not printed.
  printedName?: string;
  printedHeading?: string;
  // The automatic translation placed in Product Name or Regional Name; marked "Auto-translated – verify"
  // while the field still holds it.
  autoName?: string;
  autoRegionalName?: string;
  // The automatically translated category name (flag auto-category), before it is matched to a category.
  autoCategory?: string;
  // The heading was read with doubt, so it did not select a category.
  headingUnclear?: boolean;
  // A second OCR reading of the name that differs from Product Name (shown for checking).
  otherName?: string;
  // The OCR text of a menu heading that could not be read (flag heading-unread).
  unreadHeading?: string;
  // The user confirmed that a possible duplicate of an existing product is a different product.
  confirmedNew?: boolean;
  // The user ticked or unticked Include (or used Select All / Deselect All): the screen never changes
  // this row's selection by itself afterwards.
  selectionByUser?: boolean;
  tax: string;
  unit: string;
  // OCR details; empty source for rows added by hand.
  source: string;
  confidence: number | null;
  prices: string[];
  flags: CandidateFlag[];
}

// GST rates in the POS TAX_MASTER. The server still checks the outlet's configuration.
export const MENU_TAX_PERCENTS = ['0', '3', '5', '12', '18', '28'] as const;
// The existing import accepts Number as a unit; the user can change it per row.
export const DEFAULT_MENU_UNIT = 'Number';

let rowCounter = 0;
export const newMenuRowId = () => `menu-row-${++rowCounter}`;

// Category names compared as the import compares them (trimmed, any case), and also more
// loosely; a heading selects a category only when exactly one existing category matches in
// any of these ways:
//   1. punctuation, separators, repeated spaces and "&"/"and" ignored ("VEG STARTERS:" = "Veg Starters");
//   2. plural words also ignored ("SOUP" = "Soups", "SANDWICH" = "Sandwiches", "CURRY" = "Curries");
//   3. spaces also ignored ("NON VEG STARTERS" = "Non-Veg Starters" = "Nonveg Starters");
//   4. word order also ignored ("VEG STARTERS" = "Starters Veg").
const categoryKey = (name: string) => name.normalize('NFC').toLowerCase().replace(/&/g, ' and ')
  .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
const singularWord = (word: string) => {
  if (word.length > 4 && word.endsWith('ies')) return `${word.slice(0, -3)}y`;
  if (word.length > 4 && /(?:ch|sh|x|ss|z)es$/.test(word)) return word.slice(0, -2);
  return word.length > 3 && /[^s]s$/.test(word) ? word.slice(0, -1) : word;
};
const singularKey = (name: string) => categoryKey(name).split(' ').filter(word => word !== 'and').map(singularWord).join(' ');
const compactKey = (name: string) => singularKey(name).replace(/ /g, '');
const wordSetKey = (name: string) => singularKey(name).split(' ').sort().join(' ');
const CATEGORY_KEYS = [categoryKey, singularKey, compactKey, wordSetKey];

// The existing categories a menu heading matches in any of the ways above ("SOUP" matches both
// "Soup" and "Soups" when both exist). categories holds one name per existing category, so two
// categories with the same name are two matches. More than one match means the user must choose.
export function existingCategoryMatches(heading: string, categories: string[]): string[] {
  if (!categoryKey(heading)) return [];
  const wanted = CATEGORY_KEYS.map(key => key(heading));
  return categories.filter(category => CATEGORY_KEYS.some((key, index) => key(category) === wanted[index]));
}

// The outlet's existing category matching a menu heading, or blank when none or several match.
export function matchExistingCategory(heading: string, categories: string[]): string {
  const matches = existingCategoryMatches(heading, categories);
  return matches.length === 1 ? matches[0]! : '';
}

// A heading read with less confidence than this is shown but never selects a category.
export const MIN_HEADING_CONFIDENCE = LOW_CONFIDENCE;

// Rows without a category take the existing category matching their menu heading. A category
// already on a row (selected by the user, or matched before) is never replaced.
export const fillMenuCategories = (rows: MenuRow[], categories: string[]) =>
  rows.map(row => row.category || !row.heading || row.headingUnclear ? row : { ...row, category: matchExistingCategory(row.heading, categories) });

function categoryFromHeading(candidate: MenuCandidate, categories: string[]) {
  const headingUnclear = !!candidate.category && (candidate.headingConfidence ?? 100) < MIN_HEADING_CONFIDENCE;
  return { category: headingUnclear ? '' : matchExistingCategory(candidate.category, categories), heading: candidate.category, headingUnclear };
}

// ---- Names in the selected language ----
// The language printed on the menu (what OCR reads) and the language of the names (what the user
// selected) are separate. Printed text is always used where the menu has it; only a missing
// language is translated, with the built-in menu translation (menuTranslate.ts):
//   Names in English: Product Name and category in English; a Marathi menu's own text becomes the
//     Regional Name and regional category.
//   Names in Marathi: the same with the languages swapped.
//   Names in English + Marathi: English Product Name and category; Marathi Regional Name and
//     regional category.
// A Product Name or category (both imported) is translated only when every word is in the
// dictionary; otherwise it is left blank, flagged Needs Translation, with the printed text kept as a
// reference. A missing Marathi Regional Name or regional category for English + Marathi names is
// also spelled by sound. Each heading is translated the same way for every product under it (the
// translation is cached), so product-to-category assignment never changes. The OCR line is kept.
export type MenuNamesLanguage = 'eng' | 'mar' | 'eng+mar';

// Product Name or category: a dictionary translation only, without characters the import rejects.
const importedTranslation = (text: string, to: 'eng' | 'mar') => {
  if (!text) return '';
  const translated = to === 'eng' ? marathiToEnglish(text) : englishToMarathi(text);
  return translated?.fromDictionary ? withoutUnsupportedCharacters(translated.text) : '';
};

export function namesInLanguage(candidates: MenuCandidate[], printed: MenuNamesLanguage, names: MenuNamesLanguage): MenuCandidate[] {
  return candidates.map(candidate => {
    // The printed English and Marathi text, as parsed for the printed language.
    const english = printed === 'mar' ? '' : candidate.name;
    const marathi = printed === 'mar' ? candidate.name : printed === 'eng+mar' ? candidate.regionalName : '';
    const heading = candidate.category;
    const englishHeading = printed === 'mar' || (printed === 'eng+mar' && devanagariOnly(heading)) ? '' : heading;
    const marathiHeading = printed === 'mar' ? heading : printed === 'eng+mar' ? (devanagariOnly(heading) ? heading : candidate.regionalCategory ?? '') : '';
    const primary = names === 'mar' ? 'mar' : 'eng';
    // Product Name and category: printed text in the selected language, else its translation.
    const printedName = primary === 'eng' ? english : marathi, otherName = primary === 'eng' ? marathi : english;
    const printedCategory = primary === 'eng' ? englishHeading : marathiHeading, otherHeading = primary === 'eng' ? marathiHeading : englishHeading;
    const autoName = printedName ? '' : importedTranslation(otherName, primary);
    const autoCategory = printedCategory ? '' : importedTranslation(otherHeading, primary);
    const name = printedName || autoName;
    const category = printedCategory || autoCategory;
    // Regional Name and regional category: English + Marathi names take the Marathi (printed, or
    // translated); a single language takes the other language's text printed on a one-language menu.
    let regionalName = '', regionalCategory = '', autoRegionalName = '', autoRegionalCategory = false, soundName = false, soundCategory = false;
    if (names === 'eng+mar') {
      regionalName = marathi;
      if (!regionalName && english) {
        const translated = englishToMarathi(english);
        regionalName = autoRegionalName = withoutUnsupportedCharacters(translated.text);
        soundName = !translated.fromDictionary;
      }
      regionalCategory = marathiHeading;
      if (!regionalCategory && englishHeading) {
        const translated = englishToMarathi(englishHeading);
        regionalCategory = translated.text; autoRegionalCategory = true; soundCategory = !translated.fromDictionary;
      }
    } else if (printed !== 'eng+mar' && printed !== names) {
      regionalName = otherName;
      regionalCategory = otherHeading;
    }
    // Notes about matching printed Marathi names apply only while a printed Marathi name is used.
    const marathiUsed = names === 'eng+mar' ? !!marathi : names === 'mar' ? !!printedName : printed === 'mar';
    const flags = candidate.flags.filter(flag => flag !== 'regional-only' && flag !== 'regional-missing' && (flag !== 'regional-by-order' || marathiUsed));
    const result: MenuCandidate = { ...candidate, name, regionalName, category, headingConfidence: category ? candidate.headingConfidence : 0, flags };
    delete result.regionalCategory;
    if (regionalCategory) result.regionalCategory = regionalCategory;
    if (autoName) { flags.push('auto-name'); result.autoName = autoName; result.printedName = otherName; }
    else if (!name && otherName) { flags.push('translate-name'); result.printedName = otherName; }
    if (autoRegionalName) { flags.push('auto-regional', ...(soundName ? ['sound-regional' as const] : [])); result.autoRegionalName = autoRegionalName; }
    if (autoCategory) { flags.push('auto-category'); result.printedHeading = otherHeading; }
    else if (!category && otherHeading) { flags.push('translate-category'); result.printedHeading = otherHeading; }
    if (autoRegionalCategory) flags.push('auto-regional-category', ...(soundCategory ? ['sound-regional-category' as const] : []));
    return result;
  });
}

// The row's category is still the one chosen from the automatically translated heading (an existing
// category it matched, or the new category named after it).
export const holdsAutoCategory = (row: MenuRow) => row.flags.includes('auto-category') && !!row.autoCategory && !!row.category
  && existingCategoryMatches(row.autoCategory, [row.category]).length > 0;

// Why an excluded row is excluded, from the row's flags and the import checks it would fail if it were
// included (issues: menuRowIssues for the row with include: true). Short texts for the review table,
// most important first. 'user' when nothing holds it back and the user excluded it; 'check' when only
// warnings (OCR doubts) held it back from automatic selection.
export type ExclusionReason = { kind: 'exists' | 'duplicate' | 'merge' | 'addon' | 'name' | 'translate' | 'price' | 'prices' | 'category' | 'ocr' | 'other' | 'user' | 'check'; text: string };
export function menuRowExclusionReasons(row: MenuRow, issues: MenuRowIssue[], match?: 'new' | 'exists' | 'possible'): ExclusionReason[] {
  if (row.include) return [];
  const reasons: ExclusionReason[] = [];
  const error = (field: MenuRowField) => issues.some(issue => issue.level === 'error' && issue.field === field);
  if (match === 'exists') reasons.push({ kind: 'exists', text: 'Already in this outlet – not imported again' });
  if (match === 'possible' && !row.confirmedNew) reasons.push({ kind: 'duplicate', text: 'Possible duplicate – confirm it is a different product' });
  if (row.flags.includes('possible-merge')) reasons.push({ kind: 'merge', text: 'Possible OCR merge – check this product' });
  if (row.flags.includes('add-on')) reasons.push({ kind: 'addon', text: 'Add-on – not selected automatically; include it only to import it as a normal product' });
  if (!row.name.trim()) reasons.push(row.flags.includes('translate-name') && row.printedName
    ? { kind: 'translate', text: 'Translation required – complete the name' } : { kind: 'name', text: 'Product name missing – enter a name' });
  else if (error('name')) reasons.push({ kind: 'name', text: 'Product name needs correction – see the error' });
  if (!row.price.trim()) reasons.push({ kind: 'price', text: 'No price found – enter a price to include' });
  else if (error('price')) reasons.push({ kind: 'price', text: 'Price is not valid – correct the price' });
  else if (row.flags.includes('several-prices') || row.flags.includes('price-check')) reasons.push({ kind: 'prices', text: 'More than one price read – choose the price' });
  if (!row.category.trim()) reasons.push({ kind: 'category', text: 'Category not assigned – select a category' });
  else if (error('category')) reasons.push({ kind: 'category', text: 'Category needs correction – select an existing category' });
  if (row.flags.some(flag => flag === 'low-confidence' || flag === 'name-unclear' || flag === 'price-unclear' || flag === 'name-check' || flag === 'name-start' || flag === 'price-outlier'
    || flag === 'price-reread'))
    reasons.push({ kind: 'ocr', text: 'OCR confidence is low – verify the printed text' });
  else if (row.flags.some(flag => flag === 'split-line' || flag === 'matched-by-position' || flag === 'extra-words'))
    reasons.push({ kind: 'ocr', text: 'Name and price matched by layout – verify the printed text' });
  if (!reasons.some(reason => reason.kind !== 'ocr') && error('row')) reasons.push({ kind: 'other', text: 'Needs review – see the error' });
  if (!reasons.length) reasons.push(row.selectionByUser ? { kind: 'user', text: 'Excluded by you' } : { kind: 'check', text: 'Not selected automatically – check and include' });
  return reasons;
}
// An excluded row still to check: something to fix or verify, unless the user excluded this row
// themselves or the outlet already has it.
export const excludedRowToCheck = (row: MenuRow, reasons: ExclusionReason[]) => !row.include && !row.selectionByUser
  && reasons.some(reason => reason.kind !== 'exists' && reason.kind !== 'user');

// A row held back only because its Product Name needs translation: once the user enters the
// name, it can be included (the other checks still apply).
export const onlyNeedsTranslatedName = (row: MenuRow) => row.flags.includes('translate-name') && !!row.price.trim()
  && row.flags.every(flag => flag === 'translate-name' || REGIONAL_NOTES.includes(flag));

export function rowsFromCandidates(candidates: MenuCandidate[], categories: string[] = []): MenuRow[] {
  return candidates.map(candidate => ({
    id: newMenuRowId(),
    // Only clear candidates start included; everything flagged waits for the user. Notes about
    // the optional Regional Name do not hold a row back.
    include: !!candidate.name && !!candidate.price && candidate.flags.every(flag => SELECTABLE_NOTES.includes(flag)),
    name: candidate.name, regionalName: candidate.regionalName, price: candidate.price,
    ...categoryFromHeading(candidate, categories), otherName: candidate.otherName,
    ...(candidate.unreadHeading ? { unreadHeading: candidate.unreadHeading } : {}),
    ...(candidate.regionalCategory ? { regionalHeading: candidate.regionalCategory } : {}),
    ...(candidate.printedName ? { printedName: candidate.printedName } : {}), ...(candidate.printedHeading ? { printedHeading: candidate.printedHeading } : {}),
    ...(candidate.autoName ? { autoName: candidate.autoName } : {}), ...(candidate.autoRegionalName ? { autoRegionalName: candidate.autoRegionalName } : {}),
    ...(candidate.flags.includes('auto-category') && candidate.category ? { autoCategory: candidate.category } : {}),
    tax: '', unit: DEFAULT_MENU_UNIT, source: candidate.source, confidence: candidate.confidence,
    prices: candidate.prices, flags: candidate.flags,
  }));
}

export function emptyMenuRow(category = ''): MenuRow {
  return { id: newMenuRowId(), include: true, name: '', regionalName: '', price: '', category, heading: '', tax: '', unit: DEFAULT_MENU_UNIT,
    source: '', confidence: null, prices: [], flags: [] };
}

export type MenuRowField = 'name' | 'regionalName' | 'price' | 'category' | 'tax' | 'unit' | 'row';
export interface MenuRowIssue { level: 'error' | 'warning'; field: MenuRowField; message: string }

// The characters the existing upload rejects in text cells (productCsvPreview.ts).
const UNSUPPORTED = /[!@#$%^&*()/\]'.,]/gu;
const PRICE = /^\d+(?:\.\d+)?$/;
const nameKey = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();

export function unsupportedCharacters(text: string): string[] {
  return [...new Set(text.match(UNSUPPORTED) ?? [])];
}
// Removes only the characters the import rejects; used only when the user asks.
export function withoutUnsupportedCharacters(text: string): string {
  return text.replace(UNSUPPORTED, ' ').replace(/\s+/g, ' ').trim();
}
// A name the import accepts, for the user to choose with one click: an apostrophe inside a word is
// dropped without a space ("3C'S SPECIAL COFFEE" → "3CS SPECIAL COFFEE"); the other characters the
// import rejects are removed as above. Never applied automatically.
export const importSafeName = (text: string) => withoutUnsupportedCharacters(text.replace(/(?<=[\p{L}\p{N}])'(?=[\p{L}\p{N}])/gu, ''));
export const hasApostropheInWord = (text: string) => /[\p{L}\p{N}]'[\p{L}\p{N}]/u.test(text);

// Why a row has no category yet, and what to do.
function categoryHelp(row: MenuRow, categories: string[], creating: boolean) {
  if (row.flags.includes('translate-category') && row.printedHeading) return `Needs Translation: the menu heading "${row.printedHeading}" was not found in ${DEVANAGARI.test(row.printedHeading) ? 'English' : 'Marathi'}. Enter the category name for it above, or select a category.`;
  if (!row.heading && row.flags.includes('heading-unread')) return `The menu heading above this product could not be read${row.unreadHeading ? ` (OCR read "${row.unreadHeading}")` : ''}, so no category was chosen. ${creating ? 'Select a category.' : 'Select an existing category.'}`;
  if (!row.heading) return creating ? 'Select a category.' : 'Select an existing category.';
  if (row.headingUnclear) return `Select an existing category. The menu heading "${row.heading}" was not read clearly, so no category was chosen from it.`;
  const matches = existingCategoryMatches(row.heading, categories);
  if (matches.length > 1) {
    const names = [...new Set(matches)];
    return names.length > 1
      ? `Select the category. The menu heading "${row.heading}" matches more than one existing category (${names.join(', ')}).`
      : `Select the category. This outlet has ${matches.length} categories named "${names[0]}", matching the menu heading "${row.heading}".`;
  }
  return `Select an existing category. The menu heading "${row.heading}" does not match one of this outlet's categories.`;
}

// Optional checks against the outlet (AI Menu Upload): newCategories are the menu's new
// categories the user may choose (created by the import); products holds each row's comparison
// with the outlet's existing products (menuCatalogMatch.ts), or null while they cannot be read.
export interface MenuOutletChecks {
  newCategories?: string[];
  products?: Map<string, { status: 'new' | 'exists' | 'possible'; reason: string }> | null;
}

// categories: the outlet's existing category names (one per category), once loaded; a row's
// category must be one of them, or one of checks.newCategories.
export function menuRowIssues(rows: MenuRow[], categories?: string[], checks: MenuOutletChecks = {}): Map<string, MenuRowIssue[]> {
  const known = categories && new Set(categories);
  const creating = !!checks.newCategories;
  const newCategories = new Set(checks.newCategories ?? []);
  const issues = new Map<string, MenuRowIssue[]>();
  const included = rows.filter(row => row.include);
  const position = new Map(rows.map((row, index) => [row.id, index + 1]));
  for (const row of rows) {
    const list: MenuRowIssue[] = [];
    issues.set(row.id, list);
    if (row.flags.includes('low-confidence')) list.push({ level: 'warning', field: 'row', message: `OCR was unsure about this line (${row.confidence ?? 0}% confidence). Check the name and price.` });
    if (row.flags.includes('name-check') && row.otherName) list.push({ level: 'warning', field: 'name', message: `The name was read two ways ("${row.name || row.regionalName}" and "${row.otherName}"). Check the name on the menu.` });
    if (row.flags.includes('name-unclear')) list.push({ level: 'warning', field: 'name', message: 'Part of the name was read with doubt. Check the name on the menu.' });
    if (row.flags.includes('price-unclear')) list.push({ level: 'warning', field: 'price', message: 'The price was read with doubt. Check the price on the menu.' });
    if (row.flags.includes('name-start')) list.push({ level: 'warning', field: 'name', message: 'This name starts later than the names around it. Its first word may be missing: check the menu.' });
    if (row.flags.includes('price-outlier')) list.push({ level: 'warning', field: 'price', message: `This price (${row.prices.join(', ') || row.price}) is very different from the other prices on the menu. A digit may be missing or extra: check it.` });
    if (row.flags.includes('price-check')) list.push({ level: 'warning', field: 'price', message: `The price was read two ways (${row.prices.join(', ')}). Choose the price shown on the menu.` });
    if (row.flags.includes('price-reread')) list.push({ level: 'warning', field: 'price', message: 'This price was found only on a second, closer reading of the price column. Check it on the menu.' });
    if (row.flags.includes('add-on')) list.push({ level: 'warning', field: 'row', message: `Printed as an add-on${row.heading ? ` (label "${row.heading}")` : ''}. The import has no add-on type: if you include this row, it is imported as a normal product in the selected category.` });
    if (row.flags.includes('several-prices')) list.push({ level: 'warning', field: 'price', message: `Several prices were found (${row.prices.join(', ')}). Possible variants: choose one price, or add a row for each variant.` });
    if (row.flags.includes('split-line')) list.push({ level: 'warning', field: 'row', message: 'Read from a line holding more than one item. Check that this name and price belong together.' });
    if (row.flags.includes('matched-by-position')) list.push({ level: 'warning', field: 'price', message: 'The price was matched to this name by its position on the menu. Check it.' });
    if (row.flags.includes('extra-words')) list.push({ level: 'warning', field: 'name', message: 'Words after the price were not used. Compare with the OCR text.' });
    if (row.flags.includes('regional-only') && !row.name.trim()) list.push({ level: 'warning', field: 'name', message: 'Only a Marathi name was found for this product. Enter the English product name, or leave the row excluded.' });
    if (row.flags.includes('possible-merge')) list.push({ level: 'warning', field: row.name.trim() ? 'regionalName' : 'name', message: row.name.trim()
      ? `Possible OCR merge: the Marathi line "${row.regionalName || '…'}" read below this product may be a different product. Check this product, its Regional Name and price on the menu.`
      : 'Possible OCR merge: this Marathi line was read right below another product and does not match it, so it is kept as a separate product. Check its name and price on the menu.' });
    if (row.flags.includes('regional-by-order')) list.push({ level: 'warning', field: row.regionalName ? 'regionalName' : 'name', message: 'The Marathi name was matched from a separate Marathi section by its order and price. Check it.' });
    if (row.flags.includes('regional-missing') && !row.regionalName.trim()) list.push({ level: 'warning', field: 'regionalName', message: 'No Marathi name was matched to this product. Enter it if needed; Regional Name is optional.' });
    if (row.flags.includes('translate-regional') && !row.regionalName.trim()) list.push({ level: 'warning', field: 'regionalName',
      message: 'Needs Translation: the Marathi name was not found on the menu. Enter it if needed; Regional Name is optional.' });
    if (row.autoName && row.name === row.autoName) list.push({ level: 'warning', field: 'name',
      message: `Auto-translated: the menu does not print the ${DEVANAGARI.test(row.autoName) ? 'Marathi' : 'English'} name, so "${row.printedName}" was translated with the built-in menu dictionary. Check the product name.` });
    if (!row.include) continue;
    if (!row.name.trim()) list.push({ level: 'error', field: 'name', message: row.flags.includes('translate-name') && row.printedName
      ? `Needs Translation: the ${DEVANAGARI.test(row.printedName) ? 'English' : 'Marathi'} name was not found on the menu (printed: "${row.printedName}"). Enter the product name, or exclude the row.`
      : 'Enter the product name.' });
    for (const [field, label] of [['name', 'Product name'], ['regionalName', 'Regional name'], ['category', 'Category']] as const) {
      const found = unsupportedCharacters(row[field]);
      const listed = found.map(character => `"${character}"`).join(' ');
      if (found.length) list.push({ level: 'error', field, message: field === 'category'
        ? `The category contains ${listed}, which the import does not accept. Select another existing category.`
        : `${label} contains ${listed}, which the import does not accept.` });
      if (/^[=+]/.test(row[field].trim())) list.push({ level: 'warning', field, message: `${label} starts with "${row[field].trim()[0]}". It is saved as text.` });
    }
    if (!row.price.trim()) list.push({ level: 'error', field: 'price', message: row.flags.includes('missing-price') ? 'No price was found on the menu. Enter the price.' : 'Enter the price.' });
    else if (!PRICE.test(row.price.trim())) list.push({ level: 'error', field: 'price', message: 'Price must be a number, such as 120 or 120.50.' });
    if (!row.category.trim()) list.push({ level: 'error', field: 'category', message: categoryHelp(row, categories ?? [], creating) });
    else if (known && !known.has(row.category) && !newCategories.has(row.category)) list.push({ level: 'error', field: 'category', message: 'This category does not exist in this outlet. Select an existing category.' });
    else if (categories && categories.filter(name => name === row.category).length > 1) list.push({ level: 'error', field: 'category',
      message: `This outlet has ${categories.filter(name => name === row.category).length} categories named "${row.category}", so the import cannot tell which one to use. Choose another category, or rename one on the Categories page.` });
    // The outlet's existing products: an existing product is never imported again; a possible
    // duplicate is imported only after the user confirms it is a different product.
    if (checks.products === null) list.push({ level: 'error', field: 'row', message: 'The outlet’s existing products could not be checked. Load them again before validating.' });
    const match = checks.products?.get(row.id);
    if (match?.status === 'exists') list.push({ level: 'error', field: 'row', message: `Already exists: ${match.reason} It is not imported again; leave this row excluded.` });
    if (match?.status === 'possible' && !row.confirmedNew) list.push({ level: 'error', field: 'row', message: `Possible duplicate: ${match.reason} Exclude this row, or confirm it is a different product.` });
    if (!row.tax) list.push({ level: 'error', field: 'tax', message: 'Select the tax.' });
    if (productUnitId(row.unit) === null) list.push({ level: 'error', field: 'unit', message: 'Select the unit.' });
  }
  // Repeats among the included rows: an exact copy is skipped by the import (it compares the
  // exact values); the same name with other values would create a second product of that name.
  // With outlet checks (AI Menu Upload) that is an error, so the menu never creates a duplicate.
  // The same name in two different categories is two menu entries ("Vanilla" under Shakes and under
  // Ice-Cream), which the import keeps apart by category: it is not a repeat. A row without a category
  // is still compared by name with every row.
  const categoryOf = (row: MenuRow) => row.category.trim().toLowerCase();
  const seen: MenuRow[] = [];
  for (const row of included) {
    const key = nameKey(row.name);
    if (!key) continue;
    const first = seen.find(other => nameKey(other.name) === key && (!categoryOf(other) || !categoryOf(row) || categoryOf(other) === categoryOf(row)));
    seen.push(row);
    if (!first) continue;
    const same = first.name.trim() === row.name.trim() && first.price.trim() === row.price.trim() && first.regionalName.trim() === row.regionalName.trim()
      && first.category.trim() === row.category.trim() && first.tax === row.tax && first.unit === row.unit;
    issues.get(row.id)!.push(same
      ? { level: 'warning', field: 'row', message: `Possible duplicate of row ${position.get(first.id)}. The import keeps one copy and skips the repeat.` }
      : { level: creating ? 'error' : 'warning', field: 'name', message: `Possible variant: same name as row ${position.get(first.id)} with different details. ${creating
        ? 'Importing both would create two products with this name: rename one (for example, add Half or Full), or exclude one.'
        : 'Rename one (for example, add Half or Full) if both are needed.'}` });
  }
  return issues;
}

export const menuRowsReady = (rows: MenuRow[], issues: Map<string, MenuRowIssue[]>) =>
  rows.some(row => row.include) && rows.every(row => !row.include || !(issues.get(row.id) ?? []).some(issue => issue.level === 'error'));

const csvCell = (value: string) => /[",\r\n;\t]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;

// The included rows in the exact 14-column Excel upload format. The import sets MRP,
// Purchase Price and Stock to 0, Weightable to no and Price 1 to the price, as the
// Excel template requires; Category No, Barcode and Search Code stay blank.
export function buildMenuImportCsv(rows: MenuRow[]): { csv: string; rowIds: string[] } {
  const included = rows.filter(row => row.include);
  const lines = [PRODUCT_COLUMNS.join(','), ...included.map(row => {
    const price = row.price.trim();
    return [row.name.trim(), row.regionalName.trim(), price, price, '0', '0', row.category.trim(), '', row.tax, '', row.unit, '0', 'no', '']
      .map(csvCell).join(',');
  })];
  return { csv: `${lines.join('\r\n')}\r\n`, rowIds: included.map(row => row.id) };
}
// CSV row number (header is row 1) → review row id.
export const menuRowIdForCsvRow = (rowIds: string[], rowNumber: number) => rowIds[rowNumber - 2];
