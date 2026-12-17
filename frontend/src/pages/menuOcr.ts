// AI Menu Upload: free, in-browser OCR with Tesseract.js in a Web Worker.
// The OCR engine and the selected language data download from the free jsDelivr CDN
// (Tesseract.js defaults). The menu photo stays in this browser; it is never sent anywhere.
import type { LoggerMessage, Worker } from 'tesseract.js';
import { linesFromOcrWords, marathiCoverage, menuPriceValue, mergeMarathiWords, normalizeMenuLine, type OcrLine, type OcrWord } from './menuTextParser.ts';
import { adaptiveMenuImage, invertedMenuImage, lineImageForOcr, rotatedMenuImage } from './menuImageResize.ts';

// Supported: English (English names → Product Name), Marathi (Marathi names → Product Name),
// and English + Marathi (English names → Product Name, Marathi names → Regional Name). Other
// languages are listed so users can see they are not supported yet.
export const MENU_LANGUAGES = [
  { value: 'eng', label: 'English' },
  { value: 'mar', label: 'Marathi' },
  { value: 'eng+mar', label: 'English + Marathi' },
] as const;
export const UNSUPPORTED_MENU_LANGUAGES = [
  { value: 'hin', label: 'Hindi' },
  { value: 'eng+hin', label: 'English + Hindi' },
  { value: 'other', label: 'Other languages' },
] as const;
export type MenuLanguage = typeof MENU_LANGUAGES[number]['value'];
export const DEFAULT_MENU_LANGUAGE: MenuLanguage = 'eng';
export const isSupportedMenuLanguage = (value: string): value is MenuLanguage => MENU_LANGUAGES.some(option => option.value === value);

export interface MenuOcrProgress { label: string; percent: number }
// mostlyMarathi: read as English + Marathi, but most of the menu is Marathi only (suggest Marathi).
// rotation: the photo was found sideways or upside down and was read turned by this many degrees.
export interface MenuOcrResult { text: string; paragraphs: OcrLine[][]; confidence: number; mostlyMarathi?: boolean; rotation?: number }

export class MenuOcrError extends Error {
  readonly stage: 'download' | 'recognize';
  constructor(message: string, stage: 'download' | 'recognize') { super(message); this.stage = stage; }
}

const STALL_MS = 90_000;
const STATUS_LABELS: Record<string, string> = {
  'loading tesseract core': 'Downloading the OCR engine…',
  'initializing tesseract': 'Starting the OCR engine…',
  'initialized tesseract': 'Starting the OCR engine…',
  'loading language traineddata': 'Downloading language data…',
  'loading language traineddata (from cache)': 'Loading language data…',
  'loaded language traineddata': 'Language data ready…',
  'initializing api': 'Preparing to read…',
  'initialized api': 'Preparing to read…',
  'recognizing text': 'Reading the menu…',
};
// Reading passes, in order: the photo, the photo inverted (light text on dark), headings
// re-read, prices re-read, and for English + Marathi the Marathi reading. Progress ranges in %.
// English and Marathi menus end with a second reading of every name (no Marathi pass).
const PASS_LABELS = ['Reading the menu…', 'Reading light text on dark areas…', 'Re-reading headings…', 'Checking unclear words…', 'Checking prices…', 'Reading Marathi names…', 'Checking names…'];
const PASS_RANGES = { english: [30, 52, 64, 70, 76, 86, 86, 100], bilingual: [30, 48, 60, 66, 72, 78, 100, 100] };
export function menuOcrProgress(message: Pick<LoggerMessage, 'status' | 'progress'>, pass = 0, share = 1, bilingual = false): MenuOcrProgress {
  if (message.status === 'recognizing text') {
    const ranges = PASS_RANGES[bilingual ? 'bilingual' : 'english'], index = Math.min(pass, PASS_LABELS.length - 1);
    const range = { label: PASS_LABELS[index]!, from: ranges[index]!, to: ranges[index + 1]! };
    return { label: range.label, percent: Math.round(range.from + (range.to - range.from) * Math.min(1, share)) };
  }
  // Downloads and set-up fill the first 30%.
  return { label: STATUS_LABELS[message.status] ?? 'Working…', percent: Math.round(Math.max(0, Math.min(30, message.progress * 30))) };
}

// Words read clearly (three or more letters, 75% confidence or more): how readable a reading is.
const clearWords = (words: OcrWord[]) => words.filter(word => word.confidence >= 75 && (word.text.match(/[\p{L}\p{M}]/gu) ?? []).length >= 3).length;

// Words with their position, or null when the OCR result has no positions.
function pageWords(page: OcrPage): OcrWord[] | null {
  const words = (page.blocks ?? []).flatMap(block => block.paragraphs.flatMap(paragraph => paragraph.lines.flatMap(line => line.words ?? [])));
  if (!words.length || !words.every(word => word.bbox)) return null;
  return words.map(word => ({ text: word.text, confidence: word.confidence, ...word.bbox! }));
}

// Words in names read with some doubt (not headings, not prices), worth a second reading: English
// words, or Devanagari words when the menu is read in Marathi.
function wordsToReread(words: OcrWord[], marathi: boolean, limit = 80): OcrWord[] {
  const letters = marathi ? /\p{Script=Devanagari}{2}/u : /[A-Za-z]{2}/;
  return words.filter(word => !word.heading && word.confidence >= 40 && word.confidence < 85 && letters.test(word.text)
    && menuPriceValue(normalizeMenuLine(word.text)) === null).slice(0, limit);
}

// Price-like words worth a second reading (the ones that can become a product's price).
function pricesToReread(words: OcrWord[], limit = 120): OcrWord[] {
  return words.filter(word => word.confidence >= 40 && menuPriceValue(normalizeMenuLine(word.text)) !== null).slice(0, limit);
}

// The price's box widened by one text height to the left (a first digit the first reading missed,
// such as the 1 of 110) and half a height to the right, never reaching another word on the row.
export function priceRereadBox(word: OcrWord, words: OcrWord[], imageWidth: number): OcrWord {
  const tall = word.y1 - word.y0, middleY = (word.y0 + word.y1) / 2;
  const sameRow = words.filter(other => other !== word && other.confidence >= 40 && Math.abs((other.y0 + other.y1) / 2 - middleY) <= tall * 0.6);
  const left = Math.max(0, word.x0 - tall, ...sameRow.filter(other => other.x1 <= word.x0).map(other => other.x1 + 2));
  const right = Math.min(imageWidth, word.x1 + tall * 0.5, ...sameRow.filter(other => other.x0 >= word.x1).map(other => other.x0 - 2));
  return { ...word, x0: left, x1: Math.max(word.x1, right) };
}

// The usual height of clearly read words.
const typicalHeight = (words: OcrWord[]) => {
  const sure = words.filter(word => word.confidence >= 60).map(word => word.y1 - word.y0).sort((a, b) => a - b);
  return sure[Math.floor(sure.length / 2)] ?? 12;
};

// A label on a ribbon above a list whose first words were not read ("COFFEE" of "COLD COFFEE", read as
// "correc"): the box to read again is widened to the left edge of the list right below it, so the
// whole label is read. Unchanged when no list starts further left just below it.
export function headingRereadBox(word: OcrWord, words: OcrWord[], typical = typicalHeight(words)): OcrWord {
  const below = words.filter(other => other !== word && other.confidence >= 60 && other.y1 - other.y0 <= typical * 1.6
    && other.y0 >= word.y1 - typical * 0.5 && other.y0 - word.y1 <= typical * 3 && other.x0 < word.x0 && other.x1 > word.x0 - typical * 12);
  if (!below.length) return word;
  const left = Math.min(...below.map(other => other.x0));
  return word.x0 - left >= typical * 1.5 ? { ...word, x0: Math.max(0, left - typical * 0.5) } : word;
}

// Large boxes read with low confidence are usually headings on a coloured ribbon or label. Each is
// read again from its box, widened to the list below it when its start may be missing.
export function headingBoxesToReread(words: OcrWord[], limit = 30): { word: OcrWord; box: OcrWord }[] {
  const typical = typicalHeight(words);
  const picked: { word: OcrWord; box: OcrWord }[] = [];
  for (const word of words) {
    const tall = word.y1 - word.y0;
    // Uncertain and large, or very large and not clearly read (text on a ribbon beside a picture).
    const unsure = word.confidence < 60 || (tall >= typical * 2.5 && word.confidence < 85);
    if (!unsure || tall < typical * 1.5) continue;
    const box = headingRereadBox(word, words, typical);
    if (box.x1 - box.x0 < tall * 1.1) continue;
    if (picked.some(other => Math.min(other.box.x1, box.x1) > Math.max(other.box.x0, box.x0) && Math.min(other.box.y1, box.y1) > Math.max(other.box.y0, box.y0))) continue;
    picked.push({ word, box });
    if (picked.length >= limit) break;
  }
  return picked;
}

// The box of a name that may have lost its first words, widened to the left up to just after the
// nearest text on its row (at most six text heights).
export function nameStartBox(box: OcrWord | { x0: number; y0: number; x1: number; y1: number }, words: OcrWord[]) {
  const tall = box.y1 - box.y0, middle = (box.y0 + box.y1) / 2;
  const leftEdges = words.filter(word => word.x1 <= box.x0 && word.y0 <= middle && word.y1 >= middle).map(word => word.x1 + 2);
  return { ...box, x0: Math.max(0, box.x0 - tall * 6, ...leftEdges) };
}

// Letters only, any case: to compare two readings of a heading.
const letterKey = (text: string) => text.toLowerCase().replace(/[^\p{L}]/gu, '');

// Lines read without a price inside a priced list ("CLASSIC AMERICAN", whose "49/-" was not read, or
// "3C'S SPECIAL CHAI" whose "20/-" was read as a letter beside a picture): the spot where the list
// prints its prices, on that line's row, to be read again as digits. Only for a line of ordinary text
// height in a column of at least three priced lines whose prices end at the same place, with a priced
// line close above or below (not a title far above the list). The row is taken from the line's
// ordinary-height words, so a tall picture beside the name is left out.
export function unpricedPriceBoxes(lines: OcrLine[], words: OcrWord[], imageWidth: number): { line: OcrLine; box: OcrWord }[] {
  const priced = lines.filter(line => line.price && line.nameBox && line.priceBox);
  const heights = priced.map(line => line.nameBox!.y1 - line.nameBox!.y0).sort((a, b) => a - b);
  const rowHeight = heights[Math.floor(heights.length / 2)];
  if (!rowHeight) return [];
  const middle = (box: { y0: number; y1: number }) => (box.y0 + box.y1) / 2;
  const result: { line: OcrLine; box: OcrWord }[] = [];
  for (const line of lines) {
    if (line.price || line.heading || !line.box || !/\p{L}{3}/u.test(line.text)) continue;
    const box = line.box;
    const own = words.filter(word => word.confidence >= 40 && word.y1 - word.y0 <= rowHeight * 1.6
      && (word.x0 + word.x1) / 2 >= box.x0 && (word.x0 + word.x1) / 2 <= box.x1 && middle(word) >= box.y0 && middle(word) <= box.y1);
    if (!own.length) continue;
    const band = { y0: Math.min(...own.map(word => word.y0)), y1: Math.max(...own.map(word => word.y1)) };
    if (band.y1 - band.y0 > rowHeight * 2) continue;
    const left = Math.min(...own.map(word => word.x0));
    const peers = priced.filter(other => Math.abs(other.nameBox!.x0 - left) <= rowHeight * 3);
    if (peers.length < 3) continue;
    const ends = peers.map(other => other.priceBox!.x1).sort((a, b) => a - b), starts = peers.map(other => other.priceBox!.x0).sort((a, b) => a - b);
    const end = ends[Math.floor(ends.length / 2)]!, start = starts[Math.floor(starts.length / 2)]!;
    if (ends.filter(value => Math.abs(value - end) <= rowHeight).length < 3) continue;
    if (!peers.some(other => Math.abs(middle(other.nameBox!) - middle(band)) <= rowHeight * 3.5)) continue;
    // The name's words end before the price column; a letter read where the price is printed is not part of it.
    const nameRight = Math.max(left, ...own.filter(word => word.x0 < start - rowHeight * 0.5).map(word => word.x1));
    const x0 = Math.max(nameRight + 2, start - (end - start) * 0.5), x1 = Math.min(imageWidth, end + rowHeight * 0.5);
    if (x1 - x0 < rowHeight) continue;
    result.push({ line, box: { text: '', confidence: 0, x0, x1, y0: Math.max(0, band.y0 - rowHeight * 0.3), y1: band.y1 + rowHeight * 0.3 } });
  }
  return result;
}

type OcrPageWord = { text: string; confidence: number; bbox?: { x0: number; y0: number; x1: number; y1: number } };
type OcrPage = { blocks: { paragraphs: { lines: { text: string; confidence: number; words?: OcrPageWord[] }[] }[] }[] | null };

// Menu rows rebuilt from word positions; Tesseract's own lines when positions are missing.
export function paragraphsFromOcrPage(page: OcrPage): OcrLine[][] {
  const words = pageWords(page);
  return words ? linesFromOcrWords(words) : ocrEngineLines(page);
}

// Lines and paragraphs as the OCR engine grouped them.
function ocrEngineLines(page: OcrPage): OcrLine[][] {
  return (page.blocks ?? []).flatMap(block => block.paragraphs.map(paragraph => paragraph.lines
    .map(line => ({ text: line.text.replace(/\s+$/, ''), confidence: line.confidence }))
    .filter(line => line.text.trim())))
    .filter(paragraph => paragraph.length);
}

export async function recognizeMenu(image: Blob, language: MenuLanguage, onProgress: (progress: MenuOcrProgress) => void,
  signal: AbortSignal): Promise<MenuOcrResult> {
  let stage: 'download' | 'recognize' = 'download';
  let creating: Promise<Worker> | undefined;
  let stallTimer = 0;
  let rejectStall: (error: Error) => void = () => {};
  const stalled = new Promise<never>((_, reject) => { rejectStall = reject; });
  stalled.catch(() => {});
  const watch = () => {
    window.clearTimeout(stallTimer);
    stallTimer = window.setTimeout(() => rejectStall(new Error('stalled')), STALL_MS);
  };
  const cancel = () => rejectStall(new DOMException('Cancelled', 'AbortError'));
  signal.addEventListener('abort', cancel, { once: true });
  try {
    if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
    watch();
    // Loaded only when a menu is extracted, so the rest of the POS does not download it.
    const { createWorker, OEM, PSM } = await Promise.race([import('tesseract.js'), stalled]);
    if (!isSupportedMenuLanguage(language)) throw new MenuOcrError('This menu language is not supported.', 'recognize');
    const bilingual = language === 'eng+mar', marathiOnly = language === 'mar';
    let pass = 0, share = (progress: number) => progress;
    // Each script is read with its own model alone (a combined English + Marathi model misread
    // English names and headings in testing). Marathi menus use the free Tesseract Marathi model
    // ("mar"); when it cannot be downloaded the reading stops with an error: English is never
    // used in its place. English + Marathi reads English first, then Marathi on its own.
    creating = createWorker([marathiOnly ? 'mar' : 'eng'], OEM.LSTM_ONLY, {
      logger: message => { watch(); onProgress(menuOcrProgress(message, pass, share(message.progress), bilingual)); },
      errorHandler: () => {},
    });
    const worker = await Promise.race([creating, stalled]);
    stage = 'recognize';
    watch();
    const read = <T,>(job: Promise<T>) => Promise.race([job, stalled]);
    // Sparse-text mode finds text anywhere on the page (photos, coloured panels, two columns);
    // rows and columns are rebuilt from word positions, which keeps each price with its name.
    await read(worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT }));
    let { data } = await read(worker.recognize(image, {}, { text: true, blocks: true }));
    let words = pageWords(data);
    // A sideways or upside-down photo reads as a few unclear fragments. When few words are clearly
    // read, the photo is also read turned by 90°, 270° and 180°, and the clearest reading is used.
    let rotation = 0;
    if (words && clearWords(words) < 12) {
      const upright = await createImageBitmap(image);
      try {
        let best = clearWords(words);
        for (const degrees of [90, 270, 180] as const) {
          if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
          const turned = await rotatedMenuImage(upright, degrees);
          const attempt = (await read(worker.recognize(turned, {}, { text: true, blocks: true }))).data;
          const turnedWords = pageWords(attempt);
          const score = turnedWords ? clearWords(turnedWords) : 0;
          if (score >= 12 && score >= best * 2) { best = score; rotation = degrees; image = turned; data = attempt; words = turnedWords; }
        }
      } finally {
        upright.close();
      }
    }
    if (!words) return { text: data.text ?? '', paragraphs: paragraphsFromOcrPage(data), confidence: Math.round(data.confidence ?? 0) };
    let text = data.text ?? '';
    let mostlyMarathi = false;
    const bitmap = await createImageBitmap(image);
    try {
      pass = 1;
      const invertedImage = invertedMenuImage(bitmap);
      const inverted = (await read(worker.recognize(invertedImage, {}, { blocks: true }))).data;
      words.push(...(pageWords(inverted) ?? []));
      // Several names found without a price: their prices may be on coloured boxes or uneven
      // light. The menu is read once more from a locally adjusted black-on-white copy.
      const draft = linesFromOcrWords(words).flat();
      if (draft.filter(line => !line.price && !line.heading && /\p{L}{3}/u.test(line.text)).length >= 2) {
        const sure = words.filter(word => word.confidence >= 60).map(word => word.y1 - word.y0).sort((a, b) => a - b);
        const adaptive = (await read(worker.recognize(adaptiveMenuImage(bitmap, sure[Math.floor(sure.length / 2)] ?? 20), {}, { blocks: true }))).data;
        // For English + Marathi only its prices are used: Marathi lines without a price are normal
        // there, and the English model reads them as confident Latin letters that would hide them.
        words.push(...(pageWords(adaptive) ?? []).filter(word => !bilingual || menuPriceValue(normalizeMenuLine(word.text)) !== null));
      }
      const headings = headingBoxesToReread(words);
      pass = 2;
      await read(worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_LINE }));
      for (const [index, { word, box }] of headings.entries()) {
        if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
        share = progress => (index + progress) / headings.length;
        const retry = (await read(worker.recognize(lineImageForOcr(bitmap, box), {}, { text: true }))).data;
        const retryText = (retry.text ?? '').replace(/\s+/g, ' ').trim();
        if (!/\p{L}{3}/u.test(retryText) || retry.confidence < 50) continue;
        // A widened box read as another heading already on the menu ("COFFEE" again, part of "COLD
        // COFFEE") is not trusted: the products would join the wrong section. It stays unread.
        const widened = box.x0 < word.x0;
        if (widened && words.some(other => other !== word && (other.heading || other.confidence >= 85) && other.y1 - other.y0 >= (word.y1 - word.y0) * 0.4
          && letterKey(other.text) === letterKey(retryText))) continue;
        word.text = retryText; word.confidence = retry.confidence; word.heading = true;
        if (widened) {
          // The label now starts where it is printed; large fragments of it read before are dropped.
          const tall = word.y1 - word.y0;
          for (const other of words.filter(other => other !== word && !other.heading && other.y1 - other.y0 >= tall * 0.4
            && (other.x0 + other.x1) / 2 >= box.x0 && (other.x0 + other.x1) / 2 <= box.x1 && (other.y0 + other.y1) / 2 >= box.y0 && (other.y0 + other.y1) / 2 <= box.y1
            && menuPriceValue(normalizeMenuLine(other.text)) === null)) words.splice(words.indexOf(other), 1);
          word.x0 = box.x0;
        }
      }
      // Unclear words in names ("Vieg" for "Veg") are read again on their own; the second reading
      // replaces the first only when it is a clearly read word of about the same length.
      pass = 3;
      const unclear = wordsToReread(words, marathiOnly);
      await read(worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_WORD }));
      for (const [index, word] of unclear.entries()) {
        if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
        share = progress => (index + progress) / unclear.length;
        const retry = (await read(worker.recognize(lineImageForOcr(bitmap, word, 3, 6), {}, { text: true }))).data;
        const second = (retry.text ?? '').trim();
        if (retry.confidence >= 85 && retry.confidence > word.confidence && /^[\p{L}\p{M}\p{N}&'-]+$/u.test(second)
          && Math.abs(second.length - word.text.trim().length) <= 2) { word.text = second; word.confidence = retry.confidence; }
      }
      // Every price is read a second time on its own, digits only. When the two readings differ
      // (for example 110 read as 10), both are offered and the row waits for the user.
      pass = 4;
      const prices = pricesToReread(words);
      await read(worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_LINE, tessedit_char_whitelist: `0123456789${marathiOnly ? '\u0966\u0967\u0968\u0969\u096A\u096B\u096C\u096D\u096E\u096F' : ''}/-.,` }));
      for (const [index, word] of prices.entries()) {
        if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
        share = progress => (index + progress) / prices.length;
        const retry = (await read(worker.recognize(lineImageForOcr(bitmap, priceRereadBox(word, words, bitmap.width), 3, 6), {}, { text: true }))).data;
        const second = menuPriceValue((retry.text ?? '').replace(/\s+/g, ''));
        if (second !== null && retry.confidence >= 60 && second !== menuPriceValue(normalizeMenuLine(word.text))) word.otherPrice = second;
      }
      // Names in a priced list read without a price: the list's price spot on their row is read
      // again, digits only. A clearly read price is added (marked as found on a second look, so the
      // row waits for the user); a letter read in that spot is dropped. Nothing is added otherwise.
      const unpriced = unpricedPriceBoxes(linesFromOcrWords(words).flat(), words, bitmap.width);
      for (const { box } of unpriced) {
        if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
        const retry = (await read(worker.recognize(lineImageForOcr(bitmap, box, 3, 6), {}, { text: true }))).data;
        const text = (retry.text ?? '').replace(/\s+/g, '');
        if (menuPriceValue(normalizeMenuLine(text)) === null || retry.confidence < 60) continue;
        const inside = (word: OcrWord) => (word.x0 + word.x1) / 2 >= box.x0 && (word.x0 + word.x1) / 2 <= box.x1 && (word.y0 + word.y1) / 2 >= box.y0 && (word.y0 + word.y1) / 2 <= box.y1;
        for (const other of words.filter(word => inside(word) && !word.heading)) words.splice(words.indexOf(other), 1);
        words.push({ ...box, text, confidence: retry.confidence, secondLook: true });
      }
      await read(worker.setParameters({ tessedit_char_whitelist: '' }));
      if (!bilingual) {
        // Every priced name is read a second time on its own. When the readings differ, both are
        // shown and the row waits for the user; the second reading never replaces the first.
        pass = 6;
        const lines = linesFromOcrWords(words).flat().filter(line => line.name && line.price && line.nameBox);
        await read(worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_LINE }));
        const second = new Map<string, string>();
        for (const [index, line] of lines.entries()) {
          if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
          share = progress => (index + progress) / lines.length;
          const box = line.nameBox!;
          // A name that starts later than the others in its column ("CREAM" of "ICE CREAM"): its
          // second reading starts just after the nearest text to its left on the row (a label).
          const crop = line.nameStartsLate ? nameStartBox(box, words) : box;
          const retry = (await read(worker.recognize(lineImageForOcr(bitmap, crop, 3, 6), {}, { text: true }))).data;
          const retryText = (retry.text ?? '').replace(/\s+/g, ' ').trim();
          if (retryText && retry.confidence >= 60) second.set(`${box.x0},${box.y0}`, retryText);
        }
        const paragraphs = linesFromOcrWords(words);
        for (const line of paragraphs.flat()) {
          const retryText = line.nameBox && second.get(`${line.nameBox.x0},${line.nameBox.y0}`);
          if (retryText) line.otherName = retryText;
        }
        return { text, paragraphs, confidence: Math.round(data.confidence ?? 0), rotation };
      }
      if (bilingual) {
        // Marathi names: read with the Marathi model only, kept when clearly read, then placed by
        // position beside or below the English names.
        pass = 5;
        stage = 'download';
        await read(worker.reinitialize('mar', OEM.LSTM_ONLY));
        stage = 'recognize';
        await read(worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT, tessedit_char_whitelist: '' }));
        share = progress => progress / 2;
        const marathi = (await read(worker.recognize(image, {}, { text: true, blocks: true }))).data;
        share = progress => (1 + progress) / 2;
        const marathiInverted = (await read(worker.recognize(invertedImage, {}, { blocks: true }))).data;
        const marathiWords = [...pageWords(marathi) ?? [], ...pageWords(marathiInverted) ?? []];
        mostlyMarathi = marathiCoverage(words, marathiWords) >= 0.5;
        words = mergeMarathiWords(words, marathiWords, { preferMarathi: mostlyMarathi });
        if (marathi.text?.trim()) text = `${text.trimEnd()}\n\n--- Marathi reading ---\n${marathi.text.trim()}`;
      }
    } finally {
      bitmap.close();
    }
    return { text, paragraphs: linesFromOcrWords(words, { bilingual }), confidence: Math.round(data.confidence ?? 0), mostlyMarathi, rotation };
  } catch (error) {
    if (signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) throw new DOMException('Cancelled', 'AbortError');
    throw stage === 'download'
      ? new MenuOcrError('The OCR engine or language data could not be downloaded. Check the internet connection and try again.', 'download')
      : new MenuOcrError('The menu could not be read. Try again, or choose a clearer photo.', 'recognize');
  } finally {
    window.clearTimeout(stallTimer);
    signal.removeEventListener('abort', cancel);
    // Ends the Web Worker and frees its memory, also when it finishes starting after a cancel.
    void creating?.then(worker => worker.terminate()).catch(() => {});
  }
}
