// AI Menu Upload: read a menu photo with free in-browser OCR, review the products, then add
// them with the existing product import (the same validate and import requests the Excel
// upload makes). The photo, OCR text and draft rows stay in this browser's memory only.
import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, ImagePlus, Languages, ListChecks, LoaderCircle, MinusCircle, Plus, RotateCcw, RotateCw, ScanText, ShieldCheck, SlidersHorizontal, Upload } from 'lucide-react';
import { LocalImagePicker } from './LocalImagePicker.tsx';
import { ActionConfirmation, ActionPopup } from './ActionPopup.tsx';
import { SuccessPopup } from './SuccessPopup.tsx';
import { PRODUCT_UNIT_NAMES, parseProductCsv } from './productCsvPreview.ts';
import { prepareMenuImage, nextMenuRotation, type MenuRotation } from './menuImageResize.ts';
import { DEFAULT_MENU_LANGUAGE, isSupportedMenuLanguage, MENU_LANGUAGES, MenuOcrError, recognizeMenu, UNSUPPORTED_MENU_LANGUAGES, type MenuOcrProgress } from './menuOcr.ts';
import { existingCategoryMatches, holdsAutoCategory, MENU_TAX_PERCENTS, namesInLanguage, onlyNeedsTranslatedName, type MenuNamesLanguage, buildMenuImportCsv, emptyMenuRow, fillMenuCategories, menuRowIdForCsvRow, menuRowIssues, menuRowsReady, parseMenuText, rowsFromCandidates,
  excludedRowToCheck, menuRowExclusionReasons, type ExclusionReason, type MenuRow } from './menuTextParser.ts';
import { MenuReviewTable } from './menuReviewTable.tsx';
import { categoryStatus, newCategoryName, existingProductsFrom, importCategoryKey, matchMenuProducts, menuNewCategories, productNameKey, withMenuCategories,
  type ExistingProduct } from './menuCatalogMatch.ts';
import './AiMenuUpload.css';

interface Props { outletId: string; token: string; onSessionExpired: () => void; onClose: () => void }

type OcrState = { status: 'idle' } | { status: 'running'; progress: MenuOcrProgress } | { status: 'error'; message: string } | { status: 'done' };
const NAMES_LABEL: Record<MenuNamesLanguage, string> = { eng: 'English', mar: 'Marathi', 'eng+mar': 'English + Marathi' };
// Where each name goes for the selected Names in language, and what is left to enter by hand.
function namesHint(printed: MenuNamesLanguage, names: MenuNamesLanguage): string {
  const other = names === 'mar' ? 'English' : 'Marathi';
  const place = names === 'eng+mar' ? 'English names go to Product Name and category; Marathi names to Regional Name and regional category.'
    : printed !== 'eng+mar' && printed !== names ? `${NAMES_LABEL[names]} names go to Product Name and category; the printed ${other} names to Regional Name and regional category.`
    : `${NAMES_LABEL[names]} names go to Product Name and category; Regional Name is left blank.`;
  const printedEnglish = printed !== 'mar', printedMarathi = printed !== 'eng';
  const missing = [...(names !== 'mar' && !printedEnglish ? ['English'] : []), ...(names !== 'eng' && !printedMarathi ? ['Marathi'] : [])];
  if (!missing.length) return place;
  const regionalOnly = names === 'eng+mar' && printedEnglish && !printedMarathi;
  return regionalOnly
    ? `${place} This menu does not print Marathi: Regional Names and regional categories are translated automatically with the built-in menu dictionary and marked Auto-translated – verify (or Spelled by sound – check when a word is not in the dictionary).`
    : `${place} This menu does not print ${missing.join(' or ')}: product names and categories found in the built-in menu dictionary are translated automatically (marked Auto-translated – verify); the others are marked Needs Translation for you to enter.`;
}

interface Extraction { text: string; confidence: number; headings: string[]; unused: string[]; found: number; mostlyMarathi: boolean; rotation: number }
interface Validation {
  status: 'idle' | 'checking' | 'valid' | 'invalid';
  message: string;
  csv: string;
  rowIds: string[];
  codes: (string | number)[];
  skipped: number;
  categories: { reused: number; toCreate: number } | null;
  // The new categories the import will create (the menu headings the user kept).
  newCategories: string[];
  serverErrors: Map<string, string[]>;
}
type ImportRow = { rowNumber: number; errors: { column: string; message: string }[] };
// The outlet's existing categories, read with the existing categories request (read only).
// list keeps each category's ID and name as returned; names are the distinct names offered in the
// Category select (the existing import refers to categories by name).
type ExistingCategory = { id: string; name: string };
type CategoryState = { status: 'idle' | 'loading' | 'error'; names: null; list: null; message: string }
  | { status: 'ready'; names: string[]; list: ExistingCategory[]; message: string };
// One name per existing category: two categories with the same name both count when matching headings.
const listNames = (state: CategoryState) => state.list?.map(category => category.name);

const LIMIT_MESSAGE = 'Upload limit reached. This outlet allows only 2 upload attempts within 24 hours. Please try again when a 24-hour slot becomes available.';
const idleValidation: Validation = { status: 'idle', message: '', csv: '', rowIds: [], codes: [], skipped: 0, categories: null, newCategories: [], serverErrors: new Map() };
// The outlet's existing products, read with the existing product list request (read only), to
// find menu products the outlet already has.
type ProductState = { status: 'idle' | 'loading' | 'error'; list: null; message: string } | { status: 'ready'; list: ExistingProduct[]; message: string };
// After an import, the outlet is read again to confirm the products are there.
interface ImportResult { created: number; existing: number; categoriesCreated: number; checked: number; found: number }

export function AiMenuUpload({ outletId, token, onSessionExpired, onClose }: Props) {
  const [file, setFile] = useState<File | null>(null);
  const [rotation, setRotation] = useState<MenuRotation>(0);
  // Menu printed in: the language OCR reads. Names in: the language of the names in the review.
  const [language, setLanguage] = useState<string>(DEFAULT_MENU_LANGUAGE);
  const [namesIn, setNamesIn] = useState<MenuNamesLanguage>(DEFAULT_MENU_LANGUAGE);
  // The Names in choice the current rows were built with.
  const [rowsNamesIn, setRowsNamesIn] = useState<MenuNamesLanguage>(DEFAULT_MENU_LANGUAGE);
  // Category names typed for menu headings that are not printed in the selected language.
  const [headingNames, setHeadingNames] = useState<Record<string, string>>({});
  const [headingMessage, setHeadingMessage] = useState('');
  const [categories, setCategories] = useState<CategoryState>({ status: 'idle', names: null, list: null, message: '' });
  const [ocr, setOcr] = useState<OcrState>({ status: 'idle' });
  const [extraction, setExtraction] = useState<Extraction | null>(null);
  const [rows, setRows] = useState<MenuRow[]>([]);
  const [validation, setValidation] = useState<Validation>(idleValidation);
  const [remainingAttempts, setRemainingAttempts] = useState<number | null>(null);
  const [limitMessage, setLimitMessage] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState('');
  const [imported, setImported] = useState<ImportResult | null>(null);
  const [products, setProducts] = useState<ProductState>({ status: 'idle', list: null, message: '' });
  // Bulk actions for the reviewed rows.
  const [taxForAll, setTaxForAll] = useState('');
  const [bulkUnit, setBulkUnit] = useState('');
  const [fileUrl, setFileUrl] = useState('');
  const fileUrlRef = useRef('');
  const rootRef = useRef<HTMLDivElement>(null);
  // The user changed the reviewed rows, a unit or a category: closing asks first.
  const [reviewChanged, setReviewChanged] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const ocrRef = useRef<AbortController | null>(null);
  const requestRef = useRef<AbortController | null>(null);
  const categoriesRef = useRef<AbortController | null>(null);
  const productsRef = useRef<AbortController | null>(null);

  // Leaving the screen stops OCR and any request, and releases the photo from memory.
  useEffect(() => () => {
    ocrRef.current?.abort(); requestRef.current?.abort(); categoriesRef.current?.abort(); productsRef.current?.abort();
    if (fileUrlRef.current) URL.revokeObjectURL(fileUrlRef.current);
  }, []);

  const existingNames = useMemo(() => listNames(categories) ?? [], [categories]);
  // The menu's new categories: headings matching no existing category (created only on import).
  const newCategories = useMemo(() => categories.status === 'ready'
    ? menuNewCategories(rows.map(row => row.heading), rows.map(row => row.category), existingNames) : [], [rows, categories.status, existingNames]);
  // Each row compared with the outlet's products; null when they could not be read.
  const matches = useMemo(() => products.status === 'error' ? null
    : products.status === 'ready' && categories.status === 'ready' ? matchMenuProducts(rows, products.list, categories.list) : undefined,
  [rows, products, categories]);
  const reviewedRows = useMemo(() => rows.map(row => ({ ...row, tax: row.include ? taxForAll : row.tax })), [rows, taxForAll]);
  const issues = useMemo(() => menuRowIssues(reviewedRows, listNames(categories), { newCategories, products: matches }),
    [reviewedRows, categories, newCategories, matches]);
  const ready = categories.status === 'ready' && products.status === 'ready' && menuRowsReady(reviewedRows, issues);
  const matchCount = (status: 'new' | 'exists' | 'possible') => rows.filter(row => matches?.get(row.id)?.status === status).length;
  const categoryCount = (status: 'existing' | 'new' | 'review') => new Set(rows.filter(row => row.include && categoryStatus(row.category, existingNames, newCategories) === status)
    .map(row => status === 'review' ? row.id : row.category)).size;
  // The new categories the included rows use: the ones the import will create.
  const usedNewCategories = newCategories.filter(name => rows.some(row => row.include && row.category === name));
  const languageSupported = isSupportedMenuLanguage(language);
  const included = rows.filter(row => row.include);
  const excluded = rows.length - included.length;
  // Display-only counts for the summary and footer: included rows with an error (local or from
  // the last import check) need attention; the other included rows are ready.
  const errorRows = rows.filter(row => row.include && ((issues.get(row.id) ?? []).some(issue => issue.level === 'error') || validation.serverErrors.has(row.id))).length;
  const readyRows = included.length - errorRows;
  // Why each excluded row is excluded: its flags, and the existing checks it would fail if it were
  // included (display only; validation and the import are unchanged).
  const exclusionReasons = useMemo(() => {
    const reasons = new Map<string, ExclusionReason[]>();
    for (const row of rows) {
      if (row.include) continue;
      const asIncluded = menuRowIssues([{ ...row, tax: taxForAll, include: true }], listNames(categories), { newCategories, products: matches })
        .get(row.id)?.filter(issue => issue.field !== 'tax') ?? [];
      reasons.set(row.id, menuRowExclusionReasons(row, asIncluded, matches?.get(row.id)?.status));
    }
    return reasons;
  }, [rows, taxForAll, categories, newCategories, matches]);
  // To Check: included rows with an error, and excluded rows with something to fix or verify that the
  // user did not exclude themselves. Each row is counted once.
  const toCheck = errorRows + rows.filter(row => excludedRowToCheck(row, exclusionReasons.get(row.id) ?? [])).length;
  const busy = ocr.status === 'running' || validation.status === 'checking' || importing;
  const locked = busy || !!imported;
  // Closing with reviewed changes not imported asks first (nothing is saved either way).
  const askBeforeClose = reviewChanged && rows.length > 0 && !imported;
  const requestClose = () => { if (askBeforeClose) setConfirmClose(true); else onClose(); };
  const askRef = useRef(askBeforeClose);
  useEffect(() => { askRef.current = askBeforeClose; }, [askBeforeClose]);
  // The dialog this screen is shown in also closes from its X button, Escape and a click outside it:
  // those ask first too. Listeners on that dialog only; it is not changed.
  useEffect(() => {
    const dialog = rootRef.current?.closest('dialog');
    if (!dialog) return;
    const ask = (event: Event) => { event.preventDefault(); event.stopPropagation(); setConfirmClose(true); };
    const onClick = (event: MouseEvent) => {
      if (!askRef.current) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest('.upload-excel-close-icon') && dialog.contains(target)) { ask(event); return; }
      if (target !== dialog) return;
      const bounds = dialog.getBoundingClientRect();
      if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) ask(event);
    };
    const onCancel = (event: Event) => { if (askRef.current && event.target === dialog) ask(event); };
    dialog.addEventListener('click', onClick, true);
    dialog.addEventListener('cancel', onCancel);
    return () => { dialog.removeEventListener('click', onClick, true); dialog.removeEventListener('cancel', onCancel); };
  }, []);

  // Any change after validation needs a new validation before import.
  const changeRows = (update: (current: MenuRow[]) => MenuRow[]) => {
    if (locked) return;
    setRows(update);
    setReviewChanged(true);
    setValidation(idleValidation);
    setImportError('');
  };
  // A changed name or category is compared again, so an earlier "different product" choice is cleared.
  // Entering a Product Name that needed translation includes the row when nothing else held it back,
  // unless the user already chose this row's selection. Ticking Include records the user's choice;
  // editing any other field never changes the selection.
  const updateRow = (id: string, patch: Partial<MenuRow>) => changeRows(current => current.map(row => row.id !== id ? row
    : { ...row, ...(['name', 'regionalName', 'category'].some(key => key in patch) ? { confirmedNew: false } : {}),
      ...(patch.name?.trim() && !row.name.trim() && !row.include && !row.selectionByUser && onlyNeedsTranslatedName(row) ? { include: true } : {}),
      ...('include' in patch ? { selectionByUser: true } : {}), ...patch }));
  // Products the outlet already has, and possible duplicates not yet confirmed as different, are never
  // imported (menuCatalogMatch.ts), so Select All leaves them excluded; every other row is selected.
  const keptOut = (row: MenuRow) => matches?.get(row.id)?.status === 'exists' || (matches?.get(row.id)?.status === 'possible' && !row.confirmedNew);
  const selectAll = () => changeRows(current => current.map(row => ({ ...row, include: !keptOut(row), selectionByUser: true })));
  const deselectAll = () => changeRows(current => current.map(row => ({ ...row, include: false, selectionByUser: true })));
  // A category name entered for a heading not printed in the selected language: an existing category
  // it matches is reused; otherwise it becomes a new category (created only by the import).
  const applyHeadingName = (printed: string) => {
    const typed = (headingNames[printed] ?? '').trim();
    if (!typed || locked) return;
    const matches = [...new Set(existingCategoryMatches(typed, existingNames))];
    if (matches.length > 1) { setHeadingMessage(`"${typed}" matches more than one existing category (${matches.join(', ')}). Select the category in each row instead.`); return; }
    const category = matches[0] ?? newCategoryName(typed);
    if (!category) { setHeadingMessage('Enter a category name with letters or numbers.'); return; }
    setHeadingMessage('');
    // The category entered for a heading replaces its automatic translation, for every product under it.
    changeRows(current => current.map(row => {
      if (row.printedHeading !== printed || !(row.flags.includes('translate-category') || row.flags.includes('auto-category'))) return row;
      const { autoCategory: _translated, ...rest } = row;
      return { ...rest, category, flags: [...row.flags.filter(flag => flag !== 'auto-category' && flag !== 'translate-category'), 'translate-category'] };
    }));
  };
  // Menu headings that are not printed in the selected language (each entered once, for all its rows).
  // Names still holding their automatic translation, counted for the notice above the review.
  const autoTranslated = useMemo(() => {
    const names = rows.filter(row => row.autoName && row.name === row.autoName).length;
    const regional = rows.filter(row => row.autoRegionalName && row.regionalName === row.autoRegionalName).length;
    const categoryNames = new Set(rows.filter(holdsAutoCategory).map(row => row.printedHeading)).size;
    const categories = new Set(rows.filter(row => row.flags.includes('auto-regional-category') && row.regionalHeading).map(row => row.regionalHeading)).size;
    return { names, regional, categoryNames, categories, total: names + regional + categoryNames + categories };
  }, [rows]);
  // Menu headings not printed in the selected language, each named once for all its products:
  // translated automatically (to check), or still needing a name.
  const headingStatus = (printed: string) => {
    const under = rows.filter(row => row.printedHeading === printed);
    return under.some(holdsAutoCategory) ? 'auto' : under.every(row => !row.category.trim()) ? 'pending' : 'applied';
  };
  const untranslatedHeadings = [...new Set(rows.filter(row => (row.flags.includes('translate-category') || row.flags.includes('auto-category')) && row.printedHeading).map(row => row.printedHeading!))];

  const selectFile = (selected: File | null) => {
    if (ocr.status === 'running') ocrRef.current?.abort();
    if (fileUrlRef.current) URL.revokeObjectURL(fileUrlRef.current);
    fileUrlRef.current = selected ? URL.createObjectURL(selected) : '';
    setFileUrl(fileUrlRef.current);
    setFile(selected); setRotation(0);
    setOcr({ status: 'idle' });
  };

  // Reads the outlet's existing products (read only) with the existing product list request.
  // Resolves to the list, or null when it could not be read.
  const loadProducts = async (): Promise<ExistingProduct[] | null> => {
    productsRef.current?.abort();
    const controller = new AbortController();
    productsRef.current = controller;
    setProducts(current => current.status === 'ready' ? current : { status: 'loading', list: null, message: '' });
    try {
      const response = await fetch(`/api/outlets/${encodeURIComponent(outletId)}/products`, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', signal: controller.signal });
      if (response.status === 401) { onSessionExpired(); return null; }
      const result = await response.json() as { success?: boolean; message?: string; data?: unknown };
      if (controller.signal.aborted) return null;
      const list = response.ok && result.success === true ? existingProductsFrom(result.data) : null;
      if (!list) throw new Error(result.message || '');
      setProducts({ status: 'ready', list, message: '' });
      return list;
    } catch (error) {
      if (controller.signal.aborted) return null;
      setProducts({ status: 'error', list: null, message: (error as Error).message || 'The outlet’s products could not be loaded.' });
      return null;
    } finally {
      if (productsRef.current === controller) productsRef.current = null;
    }
  };

  // Reads the outlet's existing categories (read only) when the first extraction starts, so menu
  // headings are matched before the rows are shown. Nothing is created here: a heading matching
  // no existing category becomes a new category that only the confirmed import creates.
  // Resolves to the categories (ID and name), or null when they could not be read.
  const loadCategories = async (): Promise<ExistingCategory[] | null> => {
    categoriesRef.current?.abort();
    const controller = new AbortController();
    categoriesRef.current = controller;
    setCategories({ status: 'loading', names: null, list: null, message: '' });
    try {
      const response = await fetch(`/api/outlets/${encodeURIComponent(outletId)}/categories`, {
        headers: { Authorization: `Bearer ${token}`, 'X-Category-Counts': 'omit' }, signal: controller.signal });
      if (response.status === 401) { onSessionExpired(); return null; }
      const result = await response.json() as { success?: boolean; message?: string; data?: { id?: unknown; name?: unknown }[] };
      if (controller.signal.aborted) return null;
      if (!response.ok || result.success !== true || !Array.isArray(result.data)) throw new Error(result.message || '');
      const list = result.data.flatMap(category => typeof category.name === 'string' && category.name.trim()
        ? [{ id: typeof category.id === 'string' ? category.id : '', name: category.name.trim() }] : []);
      const names = [...new Set(list.map(category => category.name))];
      setCategories({ status: 'ready', names, list, message: '' });
      const matchNames = list.map(category => category.name);
      // Only rows still without a category are filled; a category already chosen is kept.
      setRows(current => withMenuCategories(fillMenuCategories(current, matchNames), matchNames));
      return list;
    } catch (error) {
      if (controller.signal.aborted) return null;
      setCategories({ status: 'error', names: null, list: null, message: (error as Error).message || 'The outlet’s categories could not be loaded.' });
      return null;
    } finally {
      if (categoriesRef.current === controller) categoriesRef.current = null;
    }
  };

  const extract = async () => {
    if (!file || busy || !isSupportedMenuLanguage(language)) return;
    ocrRef.current?.abort();
    const controller = new AbortController();
    ocrRef.current = controller;
    setOcr({ status: 'running', progress: { label: 'Preparing the photo…', percent: 0 } });
    // The outlet's categories and products are read (read only) while the photo is read.
    const categoriesRead = categories.status === 'ready' ? Promise.resolve(categories.list) : loadCategories();
    const productsRead = products.status === 'ready' ? Promise.resolve(products.list) : loadProducts();
    try {
      const image = await prepareMenuImage(file, rotation);
      if (controller.signal.aborted) return;
      const result = await recognizeMenu(image, language, progress => {
        if (!controller.signal.aborted) setOcr({ status: 'running', progress });
      }, controller.signal);
      if (controller.signal.aborted) return;
      const parsed = parseMenuText(result.paragraphs, { bilingual: language === 'eng+mar', marathi: language === 'mar' });
      // The printed names, placed by the selected Names in language; names not printed in it are
      // translated with the built-in menu dictionary where possible (menuTranslate.ts).
      const named = namesInLanguage(parsed.candidates, language as MenuNamesLanguage, namesIn);
      // A successful read replaces the review rows; a failed one keeps them.
      setExtraction({ text: result.text, confidence: result.confidence, headings: parsed.headings, unused: parsed.unused, found: parsed.candidates.length,
        mostlyMarathi: !!result.mostlyMarathi, rotation: result.rotation ?? 0 });
      // Rows are built once the categories are known; if they could not be read, the rows are
      // shown without categories and filled when the categories are loaded again.
      const categoryList = await categoriesRead;
      const outletProducts = await productsRead;
      if (controller.signal.aborted) return;
      // Headings give each row an existing category (reused) or a new one; products the outlet
      // already has, or may have, start excluded. Without the categories, rows wait for them.
      const existing = categoryList?.map(category => category.name) ?? [];
      const candidates = rowsFromCandidates(named, existing);
      const built = categoryList ? withMenuCategories(candidates, existing) : candidates;
      const found = outletProducts && categoryList ? matchMenuProducts(built, outletProducts, categoryList) : null;
      setRows(found ? built.map(row => found.get(row.id)?.status === 'new' ? row : { ...row, include: false }) : built);
      setTaxForAll('');
      // The category panel starts with each translated heading's category, for the user to check or change.
      const translatedHeadings = Object.fromEntries(built.filter(row => row.flags.includes('auto-category') && row.printedHeading && (row.category || row.autoCategory))
        .map(row => [row.printedHeading!, row.category || row.autoCategory!] as const));
      setReviewChanged(false); setRowsNamesIn(namesIn); setHeadingNames(translatedHeadings); setHeadingMessage('');
      setValidation(idleValidation); setImportError('');
      setOcr({ status: 'done' });
    } catch (error) {
      if (controller.signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) {
        setOcr({ status: 'idle' });
        return;
      }
      setOcr({ status: 'error', message: error instanceof MenuOcrError || error instanceof Error ? error.message : 'The menu could not be read.' });
    } finally {
      if (ocrRef.current === controller) ocrRef.current = null;
    }
  };
  const cancelExtract = () => { ocrRef.current?.abort(); setOcr({ status: 'idle' }); };

  const applyUnitToIncluded = () => {
    const value = bulkUnit.trim();
    if (!value) return;
    changeRows(current => current.map(row => row.include ? { ...row, unit: value } : row));
  };
  const updateTaxForAll = (value: string) => {
    if (locked) return;
    setTaxForAll(value);
    setReviewChanged(true);
    setValidation(idleValidation);
    setImportError('');
  };

  const rowErrorsFrom = (rowIds: string[], serverRows: ImportRow[]) => new Map(serverRows.filter(row => row.errors.length)
    .map(row => [menuRowIdForCsvRow(rowIds, row.rowNumber) ?? '', row.errors.map(issue => `${issue.column}: ${issue.message}`)] as const)
    .filter(([id]) => id));

  const checkQuota = async (signal: AbortSignal) => {
    try {
      const response = await fetch(`/api/outlets/${encodeURIComponent(outletId)}/products/import/quota`, {
        headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', signal });
      const result = await response.json() as { message?: string; remainingAttempts?: number };
      if (signal.aborted) return;
      if (response.status === 401) { onSessionExpired(); return; }
      if (response.status === 429) { setLimitMessage(result.message || LIMIT_MESSAGE); setRemainingAttempts(0); return; }
      if (response.ok) { setLimitMessage(''); setRemainingAttempts(result.remainingAttempts ?? null); }
    } catch { /* The import itself still enforces the limit. */ }
  };

  const validate = async () => {
    if (busy || imported || !ready) return;
    const { csv, rowIds } = buildMenuImportCsv(reviewedRows);
    try {
      const preview = parseProductCsv(csv);
      const local = preview.rows.filter(row => row.errors.length);
      if (preview.headerErrors.length || local.length) {
        setValidation({ ...idleValidation, status: 'invalid', message: 'Some products need correcting before validation.',
          serverErrors: rowErrorsFrom(rowIds, local.map(row => ({ rowNumber: row.rowNumber, errors: row.errors }))) });
        return;
      }
    } catch (error) {
      setValidation({ ...idleValidation, status: 'invalid', message: (error as Error).message });
      return;
    }
    const controller = new AbortController();
    requestRef.current = controller;
    setValidation({ ...idleValidation, status: 'checking' }); setImportError('');
    // The outlet's products are read again first: a product added since they were read is shown
    // as Already Exists (or Possible Duplicate) instead of being imported twice.
    const freshProducts = await loadProducts();
    if (controller.signal.aborted) return;
    if (!freshProducts || categories.status !== 'ready') {
      setValidation({ ...idleValidation, status: 'invalid', message: 'The outlet’s products could not be checked again. Nothing was validated; load them again and select Validate Products.' });
      if (requestRef.current === controller) requestRef.current = null;
      return;
    }
    const recheck = matchMenuProducts(rows, freshProducts, categories.list);
    if (rows.some(row => row.include && (recheck.get(row.id)?.status === 'exists' || (recheck.get(row.id)?.status === 'possible' && !row.confirmedNew)))) {
      setValidation({ ...idleValidation, status: 'invalid', message: 'The outlet’s products changed since they were read. Review the rows now marked Already Exists or Possible Duplicate, then validate again.' });
      if (requestRef.current === controller) requestRef.current = null;
      return;
    }
    try {
      const response = await fetch(`/api/outlets/${encodeURIComponent(outletId)}/products/import/validate`, {
        method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ source: csv, mode: 'standard' }), signal: controller.signal });
      if (controller.signal.aborted) return;
      if (response.status === 401) { onSessionExpired(); return; }
      const checked = await response.json() as { message?: string; data?: { canUpload: boolean; headerErrors: string[]; rows: ImportRow[];
        documents: { rowNumber: number; fields: { code: string | number } }[]; duplicates?: { rowNumber: number }[]; categorySummary?: { reused: number; toCreate: number } } };
      if (controller.signal.aborted) return;
      if (response.status === 429) {
        setLimitMessage(checked.message || LIMIT_MESSAGE); setRemainingAttempts(0);
        setValidation({ ...idleValidation, status: 'invalid', message: checked.message || LIMIT_MESSAGE });
        return;
      }
      if (!response.ok || !checked.data?.canUpload) {
        const serverErrors = rowErrorsFrom(rowIds, checked.data?.rows ?? []);
        const message = checked.message || [...(checked.data?.headerErrors ?? [])].join(' ')
          || (serverErrors.size ? `The import check found problems in ${serverErrors.size} ${serverErrors.size === 1 ? 'product' : 'products'}. See the rows marked below.` : 'The products cannot be imported.');
        setValidation({ ...idleValidation, status: 'invalid', message, serverErrors });
        return;
      }
      // The existing import creates the categories it does not know and reuses the others (by
      // name, any case). It must create exactly the new categories shown here: any other number
      // means the outlet's categories changed, so nothing is imported until they are read again.
      const toCreate = checked.data.categorySummary?.toCreate ?? 0;
      const expected = new Set(rows.filter(row => row.include && !existingNames.includes(row.category)).map(row => importCategoryKey(row.category))).size;
      if (toCreate !== expected) {
        setValidation({ ...idleValidation, status: 'invalid', message: `The import would create ${toCreate} new ${toCreate === 1 ? 'category' : 'categories'}, but this review shows ${expected}. The outlet’s categories may have changed: they were read again. Check each row’s category and validate again.` });
        void loadCategories();
        return;
      }
      setValidation({ status: 'valid', message: '', csv, rowIds, codes: checked.data.documents.map(document => document.fields.code),
        skipped: checked.data.duplicates?.length ?? 0, categories: checked.data.categorySummary ?? null, newCategories: usedNewCategories, serverErrors: new Map() });
      await checkQuota(controller.signal);
    } catch {
      if (!controller.signal.aborted) setValidation({ ...idleValidation, status: 'invalid', message: 'The server could not be reached. Your products are kept here; check the connection and select Validate Products again.' });
    } finally {
      if (requestRef.current === controller) requestRef.current = null;
    }
  };

  const runImport = async () => {
    setConfirming(false);
    if (validation.status !== 'valid' || importing || imported) return;
    const controller = new AbortController();
    requestRef.current = controller;
    setImporting(true); setImportError('');
    try {
      // The validated CSV and Search Codes are sent unchanged; the server checks them again.
      const response = await fetch(`/api/outlets/${encodeURIComponent(outletId)}/products/import`, {
        method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ source: validation.csv, codes: validation.codes }), signal: controller.signal });
      if (controller.signal.aborted) return;
      if (response.status === 401) { onSessionExpired(); return; }
      const result = await response.json() as { success?: boolean; message?: string; data?: { success?: boolean; created?: number; existing?: number; message?: string;
        categoriesCreated?: number; canUpload?: boolean; headerErrors?: string[]; rows?: ImportRow[] } };
      if (controller.signal.aborted) return;
      if (response.status === 429) {
        setLimitMessage(result.message || LIMIT_MESSAGE); setRemainingAttempts(0);
        setValidation(idleValidation);
        return;
      }
      if (result.data && 'canUpload' in result.data) {
        const serverErrors = rowErrorsFrom(validation.rowIds, result.data.rows ?? []);
        setValidation({ ...idleValidation, status: 'invalid', message: result.message || [...(result.data.headerErrors ?? [])].join(' ') || 'The import check found problems. See the rows marked below.', serverErrors });
        await checkQuota(controller.signal);
        return;
      }
      if (!response.ok || !result.success || !result.data?.success) {
        throw new Error(result.data?.message || result.message || 'The import outcome is unknown.');
      }
      // The outlet is read again (read only) to confirm each imported product is there, in its category.
      const imported = rows.filter(row => validation.rowIds.includes(row.id));
      const [freshCategories, freshProducts] = await Promise.all([loadCategories(), loadProducts()]);
      const targets = [...new Map(imported.map(row => [`${productNameKey(row.name)}|${importCategoryKey(row.category)}`, row])).values()];
      const found = freshCategories && freshProducts ? targets.filter(row => freshProducts.some(product => productNameKey(product.name) === productNameKey(row.name)
        && freshCategories.some(category => category.id === product.categoryId && importCategoryKey(category.name) === importCategoryKey(row.category)))).length : 0;
      setImported({ created: result.data.created ?? 0, existing: result.data.existing ?? 0, categoriesCreated: result.data.categoriesCreated ?? 0,
        checked: freshCategories && freshProducts ? targets.length : 0, found });
    } catch (error) {
      if (controller.signal.aborted) return;
      // Never retried automatically: a retry could use another import attempt. The outlet is read
      // again, so categories already created are reused and products already added show as
      // Already Exists: importing again does not duplicate them.
      setImportError(`${(error as Error).message || 'The import could not be completed.'} No automatic retry was made. The outlet’s categories and products were read again: anything already added is shown below, so importing again does not add it twice.`);
      setValidation(idleValidation);
      void loadCategories(); void loadProducts();
      await checkQuota(controller.signal);
    } finally {
      setImporting(false);
      if (requestRef.current === controller) requestRef.current = null;
    }
  };

  const importCount = validation.rowIds.length - validation.skipped;
  const progress = ocr.status === 'running' ? ocr.progress : null;

  return <div className="ai-menu-upload" ref={rootRef}>
    <section className="ai-menu-step" aria-labelledby="ai-menu-step-photo">
      <header className="ai-menu-step-head">
        <h3 id="ai-menu-step-photo"><span className="ai-menu-step-number">1</span>Choose a menu photo</h3>
        <p className="ai-menu-hint">Use a clear, well-lit photo with the menu upright and its prices visible.</p>
      </header>
      <div className="ai-menu-photo">
        <div className="ai-menu-picker">
          {/* The label opens the picker's own file input, so choosing a photo works exactly as before. */}
          <label htmlFor="ai-menu-image-file" className={`ai-menu-dropzone${fileUrl ? ' has-photo' : ''}${busy || imported ? ' is-disabled' : ''}`}
            data-sideways={rotation === 90 || rotation === 270 || undefined}>
            {fileUrl
              ? <img src={fileUrl} alt={rotation ? `Menu photo preview, rotated ${rotation}°` : 'Menu photo preview'} style={{ transform: `rotate(${rotation}deg)` }} />
              : <span className="ai-menu-dropzone-empty">
                <span className="ai-menu-dropzone-icon"><ImagePlus size={26} aria-hidden="true" /></span>
                <strong>Choose a menu photo</strong>
                <span>Click here or use Add Image below</span>
              </span>}
          </label>
          <LocalImagePicker id="ai-menu-image" label="Menu photo" onSelectedFile={selectFile} disabled={busy || !!imported} />
          <ul className="ai-menu-formats" aria-label="Photo requirements">
            <li>JPEG</li><li>PNG</li><li>WebP</li><li>Up to 5 MB</li>
          </ul>
          <p className="ai-menu-note"><ShieldCheck size={15} aria-hidden="true" />The photo stays on this device and is never uploaded or saved.</p>
        </div>
        <div className="ai-menu-options">
          <label className="ai-menu-field">
            <span>Menu printed in</span>
            <select value={language} disabled={busy || !!imported} onChange={event => {
              const value = event.currentTarget.value;
              setLanguage(value);
              // Names follow the printed language until the user chooses otherwise.
              if (isSupportedMenuLanguage(value)) setNamesIn(value);
            }}>
              {MENU_LANGUAGES.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
              <optgroup label="Not supported yet">
                {UNSUPPORTED_MENU_LANGUAGES.map(option => <option key={option.value} value={option.value}>{option.label} (not supported)</option>)}
              </optgroup>
            </select>
            {languageSupported && <small className="ai-menu-hint">The language printed on the menu. It is read as printed, without translation.</small>}
          </label>
          {languageSupported && <label className="ai-menu-field">
            <span>Names in</span>
            <select value={namesIn} disabled={busy || !!imported} onChange={event => setNamesIn(event.currentTarget.value as MenuNamesLanguage)}>
              {MENU_LANGUAGES.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
            <small className="ai-menu-hint">{namesHint(language as MenuNamesLanguage, namesIn)}</small>
          </label>}
          <div className="ai-menu-field">
            <span>Rotate photo{rotation ? ` · ${rotation}°` : ''}</span>
            <div className="ai-menu-rotate">
              <button type="button" className="ai-menu-secondary" disabled={!file || busy || !!imported} aria-label="Rotate left" onClick={() => setRotation(current => nextMenuRotation(current, -90))}><RotateCcw size={16} aria-hidden="true" /><span aria-hidden="true">Left</span></button>
              <button type="button" className="ai-menu-secondary" disabled={!file || busy || !!imported} aria-label="Rotate right" onClick={() => setRotation(current => nextMenuRotation(current, 90))}><RotateCw size={16} aria-hidden="true" /><span aria-hidden="true">Right</span></button>
            </div>
            <small className="ai-menu-hint">Turn the photo until the menu text is upright.</small>
          </div>
          <div className="ai-menu-extract">
            {ocr.status === 'running'
              ? <button type="button" className="ai-menu-secondary" onClick={cancelExtract}>Cancel</button>
              : <button type="button" className="ai-menu-primary" disabled={!file || busy || !!imported || !languageSupported} onClick={() => void extract()}>
                <ScanText size={18} aria-hidden="true" />{ocr.status === 'error' ? 'Try Again' : rows.length ? 'Extract Again' : 'Extract Menu'}</button>}
            {!file && ocr.status !== 'running' && <p className="ai-menu-hint">Choose a photo to start.</p>}
            {rows.length > 0 && ocr.status !== 'running' && !imported && <p className="ai-menu-hint">Extracting again replaces the products below.</p>}
          </div>
        </div>
      </div>
      {progress && <div className="ai-menu-progress" role="status" aria-live="polite">
        <div className="ai-menu-progress-label"><LoaderCircle className="ai-menu-spin" size={16} aria-hidden="true" />{progress.label}<span>{progress.percent}%</span></div>
        <div className="ai-menu-progress-track" role="progressbar" aria-label="OCR progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress.percent}>
          <span style={{ width: `${progress.percent}%` }} /></div>
        <p className="ai-menu-hint">Free OCR runs in this browser. The first run downloads the OCR engine and language data, which can take a minute.</p>
      </div>}
      {!languageSupported && <div className="ai-menu-alert is-warning ai-menu-language-blocked" role="alert">
        <Languages size={17} aria-hidden="true" />
        <div><strong>Language Not Supported</strong>
          <p>AI Menu Upload currently supports only English and English + Marathi menus. Extraction is not run for other languages, so no products are created from them.</p>
          <button type="button" className="ai-menu-secondary" onClick={() => setLanguage(DEFAULT_MENU_LANGUAGE)}>Use English</button></div>
      </div>}
      {ocr.status === 'error' && <p className="ai-menu-alert is-error" role="alert">{ocr.message}{rows.length > 0 && ' Your products below are kept.'}</p>}
    </section>

    {extraction && <section className="ai-menu-step" aria-labelledby="ai-menu-step-review">
      <header className="ai-menu-step-head">
        <h3 id="ai-menu-step-review"><span className="ai-menu-step-number">2</span>Review the products</h3>
        <p className="ai-menu-hint">Rows the OCR was unsure about, and products this outlet already has, start excluded. Menu headings become categories: an existing category is reused, and a heading with no match becomes a new category, created only when you import. Choose the tax for all products and the unit, and check every name, price and category.</p>
      </header>
      {!extraction.text.trim()
        ? <p className="ai-menu-alert is-warning" role="status">No text was found in this photo. Try a sharper, well-lit photo, rotate it upright, or choose the menu language.</p>
        : !extraction.found && <p className="ai-menu-alert is-warning" role="status">No product names with prices were recognized. Check the OCR text below, or add the products by hand.</p>}
      {extraction.mostlyMarathi && <p className="ai-menu-alert is-warning" role="status">Most of this menu is in Marathi only. If it has no English names, choose Marathi under Menu printed in and extract again.</p>}
      {namesIn !== rowsNamesIn && <p className="ai-menu-alert is-warning" role="status">Names in was changed. Select Extract Again to show the names in {NAMES_LABEL[namesIn]}; the rows below are still in {NAMES_LABEL[rowsNamesIn]}.</p>}
      {autoTranslated.total > 0 && <p className="ai-menu-alert is-info" role="status">Auto-translated with the built-in menu dictionary and phonetic spelling: {[
        autoTranslated.names && `${autoTranslated.names} product ${autoTranslated.names === 1 ? 'name' : 'names'}`,
        autoTranslated.categoryNames && `${autoTranslated.categoryNames} ${autoTranslated.categoryNames === 1 ? 'category' : 'categories'}`,
        autoTranslated.regional && `${autoTranslated.regional} Regional ${autoTranslated.regional === 1 ? 'Name' : 'Names'}`,
        autoTranslated.categories && `${autoTranslated.categories} regional ${autoTranslated.categories === 1 ? 'category' : 'categories'} (not imported)`].filter(Boolean).join(', ')}.
        Each is marked Auto-translated – verify, or Spelled by sound – check when a word is not in the dictionary: correct any spelling before importing.</p>}
      {extraction.rotation > 0 && <p className="ai-menu-hint" role="status">The photo was sideways or upside down, so it was read turned by {extraction.rotation}°. Check the products below.</p>}
      <div className="ai-menu-summary">
        <div className="is-total"><span className="ai-menu-summary-icon"><ScanText size={17} aria-hidden="true" /></span>
          <div><strong>{extraction.found}</strong><span>Extracted{rows.length !== extraction.found && ` · ${rows.length} in list`}</span></div></div>
        <div className="is-selected"><span className="ai-menu-summary-icon"><ListChecks size={17} aria-hidden="true" /></span>
          <div><strong>{included.length}</strong><span>Included</span></div></div>
        <div className="is-excluded"><span className="ai-menu-summary-icon"><MinusCircle size={17} aria-hidden="true" /></span>
          <div><strong>{excluded}</strong><span>Excluded</span></div></div>
        <div className="is-ready"><span className="ai-menu-summary-icon"><CheckCircle2 size={17} aria-hidden="true" /></span>
          <div><strong>{readyRows}</strong><span>Ready to Import</span></div></div>
        <div className={toCheck ? 'is-error' : 'is-clear'} title="Included rows with an error, and excluded rows with something to fix or verify (not the ones you excluded, or that already exist)">
          <span className="ai-menu-summary-icon"><AlertTriangle size={17} aria-hidden="true" /></span>
          <div><strong>{toCheck}</strong><span>To Check</span></div></div>
      </div>
      {categories.status === 'loading' && <p className="ai-menu-hint" role="status"><LoaderCircle className="ai-menu-spin" size={14} aria-hidden="true" /> Loading this outlet’s categories…</p>}
      {categories.status === 'error' && <div className="ai-menu-alert is-error" role="alert"><span>{categories.message} Categories are needed to validate the products.</span>
        <button type="button" className="ai-menu-secondary" onClick={() => void loadCategories()}>Load Categories Again</button></div>}
      {categories.status === 'ready' && !categories.names.length && <p className="ai-menu-alert is-warning" role="alert">This outlet has no categories yet. The menu headings are used as new categories, created only when you import; you can also create categories on the Categories page.</p>}
      {products.status === 'loading' && <p className="ai-menu-hint" role="status"><LoaderCircle className="ai-menu-spin" size={14} aria-hidden="true" /> Checking this outlet’s existing products…</p>}
      {products.status === 'error' && <div className="ai-menu-alert is-error" role="alert"><span>{products.message} Existing products are needed to avoid importing a product twice.</span>
        <button type="button" className="ai-menu-secondary" onClick={() => void loadProducts()}>Load Products Again</button></div>}
      {rows.length > 0 && categories.status === 'ready' && <div className="ai-menu-catalog" aria-label="Categories and existing products">
        <div><strong>Categories</strong>
          <span className="ai-menu-chip is-existing">{categoryCount('existing')} reused</span>
          <span className="ai-menu-chip is-new">{categoryCount('new')} new{usedNewCategories.length > 0 && `: ${usedNewCategories.join(', ')}`}</span>
          {categoryCount('review') > 0 && <span className="ai-menu-chip is-review">{categoryCount('review')} {categoryCount('review') === 1 ? 'row needs' : 'rows need'} category review</span>}</div>
        {matches && <div><strong>Products</strong>
          <span className="ai-menu-chip is-existing">{matchCount('new')} new</span>
          <span className="ai-menu-chip is-muted">{matchCount('exists')} already {matchCount('exists') === 1 ? 'exists' : 'exist'}</span>
          {matchCount('possible') > 0 && <span className="ai-menu-chip is-review">{matchCount('possible')} possible {matchCount('possible') === 1 ? 'duplicate' : 'duplicates'}</span>}</div>}
      </div>}
      {untranslatedHeadings.length > 0 && <div className={`ai-menu-alert ${untranslatedHeadings.some(printed => headingStatus(printed) === 'pending') ? 'is-warning' : 'is-info'} ai-menu-heading-names`} role="group" aria-label="Category translation">
        <div><strong>Category translation</strong>
          <p>These menu headings are not printed in {NAMES_LABEL[rowsNamesIn] === 'Marathi' ? 'Marathi' : 'English'}. Headings found in the built-in menu dictionary are translated and applied to all their products: check them. Enter a name for any heading marked Needs Translation, or change a translation, then select Apply Category. An existing category with that name is reused; otherwise a new category is created only when you import.</p></div>
        {untranslatedHeadings.map(printed => <div key={printed} className="ai-menu-heading-name">
          <label><span>Printed: <span lang={/\p{Script=Devanagari}/u.test(printed) ? 'mr' : 'en'}>{printed}</span>
            {headingStatus(printed) === 'auto' ? <span className="ai-menu-auto">Auto-translated – verify</span>
              : headingStatus(printed) === 'pending' ? <span className="ai-menu-translate">Needs Translation</span> : null}</span>
            <input value={headingNames[printed] ?? ''} disabled={locked} maxLength={200} aria-label={`Category name for ${printed}`} placeholder="Category name"
              onChange={event => { const value = event.currentTarget.value; setHeadingNames(current => ({ ...current, [printed]: value })); }} /></label>
          <button type="button" className="ai-menu-secondary" disabled={locked || !(headingNames[printed] ?? '').trim()} onClick={() => applyHeadingName(printed)}>Apply Category</button>
        </div>)}
        {headingMessage && <p className="ai-menu-heading-message" role="alert">{headingMessage}</p>}
      </div>}
      {extraction.text.trim() && <details className="ai-menu-ocr-text">
        <summary>Original OCR text · {extraction.confidence}% average confidence{extraction.unused.length ? ` · ${extraction.unused.length} ${extraction.unused.length === 1 ? 'line' : 'lines'} not used` : ''}</summary>
        <pre>{extraction.text}</pre>
        {extraction.unused.length > 0 && <><h4>Lines not used as products</h4><ul>{extraction.unused.map((line, index) => <li key={`${index}-${line}`}>{line}</li>)}</ul></>}
      </details>}
      {rows.length > 0 &&       <div className="ai-menu-bulk" role="group" aria-label="Bulk actions">
        <div className="ai-menu-bulk-title"><SlidersHorizontal size={16} aria-hidden="true" />
          <div><strong>Bulk actions</strong><small>Applies to the {included.length} selected {included.length === 1 ? 'row' : 'rows'}</small></div></div>
        <div className="ai-menu-bulk-item"><label><span>Tax for All Products (required)</span><select aria-label="Tax for All Products" aria-invalid={!taxForAll || undefined}
          value={taxForAll} disabled={locked} onChange={event => updateTaxForAll(event.currentTarget.value)}>
          <option value="">Select</option>{MENU_TAX_PERCENTS.map(percent => <option key={percent} value={percent}>GST {percent}%</option>)}</select></label></div>
        <div className="ai-menu-bulk-item"><label><span>Unit Type for included rows</span><select value={bulkUnit} disabled={locked} onChange={event => setBulkUnit(event.currentTarget.value)}>
          <option value="">Select</option>{PRODUCT_UNIT_NAMES.map(unit => <option key={unit} value={unit}>{unit}</option>)}</select></label>
        <button type="button" className="ai-menu-secondary" disabled={locked || !bulkUnit || !included.length} onClick={applyUnitToIncluded}>Apply Unit</button></div>
      </div>}
      {rows.length > 0 && <div className="ai-menu-selection" role="group" aria-label="Select products">
        <p aria-live="polite"><strong>{included.length}</strong> of {rows.length} selected · <strong>{excluded}</strong> excluded
          {rows.some(keptOut) && <small> · {rows.filter(keptOut).length} already in this outlet stay excluded</small>}</p>
        <div><button type="button" className="ai-menu-secondary" disabled={locked || rows.every(row => row.include || keptOut(row))} onClick={selectAll}>Select All</button>
          <button type="button" className="ai-menu-secondary" disabled={locked || !included.length} onClick={deselectAll}>Deselect All</button></div>
      </div>}
      {rows.length > 0 && <MenuReviewTable rows={rows} issues={issues} serverErrors={validation.serverErrors} categories={categories.names} newCategories={newCategories}
        existingCategories={existingNames} matches={matches} disabled={locked} exclusionReasons={exclusionReasons}
        onSelectAll={selectAll} onDeselectAll={deselectAll} canSelectMore={!rows.every(row => row.include || keptOut(row))}
        onChange={updateRow} onRemove={id => changeRows(current => current.filter(row => row.id !== id))} />}
      <button type="button" className="ai-menu-secondary ai-menu-add" disabled={locked}
        onClick={() => changeRows(current => [...current, emptyMenuRow(current.at(-1)?.category ?? '')])}><Plus size={16} aria-hidden="true" />Add Product</button>
    </section>}

    {extraction && rows.length > 0 && <section className="ai-menu-step" aria-labelledby="ai-menu-step-import">
      <header className="ai-menu-step-head">
        <h3 id="ai-menu-step-import"><span className="ai-menu-step-number">3</span>Validate and import</h3>
        <p className="ai-menu-hint">Validation uses the existing import checks and does not use an import attempt. Importing uses one of the outlet’s 2 attempts per 24 hours, like the Excel upload.</p>
      </header>
      {limitMessage && <p className="ai-menu-alert is-error" role="alert">{limitMessage}</p>}
      {validation.status === 'invalid' && <p className="ai-menu-alert is-error" role="alert">{validation.message}</p>}
      {importError && <p className="ai-menu-alert is-error" role="alert">{importError}</p>}
      {validation.status === 'valid' && <div className="ai-menu-alert is-success" role="status"><CheckCircle2 size={17} aria-hidden="true" />
        <span>Validated: {importCount} {importCount === 1 ? 'product is' : 'products are'} ready to import.
          {validation.skipped > 0 && ` ${validation.skipped} identical ${validation.skipped === 1 ? 'copy' : 'copies'} will be skipped.`}
          {remainingAttempts !== null && ` Import attempts left: ${remainingAttempts}.`}</span></div>}
      {!taxForAll && included.length > 0 && <p className="ai-menu-hint">Select the Tax for All Products to validate.</p>}
      {!ready && included.length > 0 && errorRows > 0 && <p className="ai-menu-hint">Complete the rows marked in red, or exclude them, to validate.</p>}
      {!included.length && <p className="ai-menu-hint">Include at least one product to validate.</p>}
    </section>}

    {/* Stays at the bottom of the dialog while the table scrolls. Close behaves as the dialog's Close. */}
    <footer className="ai-menu-footer">
      {extraction && rows.length > 0 && <p className="ai-menu-footer-status" aria-live="polite">
        <strong>{included.length} of {rows.length}</strong> selected
        {validation.status === 'valid' ? <span className="is-ready"> · {importCount} ready to import</span>
          : toCheck ? <span className="is-error"> · {toCheck} to check</span> : null}
      </p>}
      <div className="ai-menu-actions">
        <button type="button" className="ai-menu-secondary ai-menu-close" onClick={requestClose}>Close</button>
        {extraction && rows.length > 0 && <>
          <button type="button" className="ai-menu-secondary" disabled={!ready || busy || !!imported || validation.status === 'valid'} onClick={() => void validate()}>
            {validation.status === 'checking' ? <LoaderCircle className="ai-menu-spin" size={16} aria-hidden="true" /> : <ShieldCheck size={16} aria-hidden="true" />}
            {validation.status === 'checking' ? 'Validating…' : 'Validate Products'}</button>
          <button type="button" className="ai-menu-primary" disabled={validation.status !== 'valid' || busy || !!imported || remainingAttempts === 0} onClick={() => setConfirming(true)}>
            {importing ? <LoaderCircle className="ai-menu-spin" size={16} aria-hidden="true" /> : <Upload size={16} aria-hidden="true" />}{importing ? 'Importing…' : 'Import Products'}</button>
        </>}
      </div>
    </footer>
    {confirming && <ActionConfirmation action="import" item={`${importCount} ${importCount === 1 ? 'product' : 'products'}`} confirmLabel="Import"
      onCancel={() => setConfirming(false)} onConfirm={() => void runImport()}>
      <ul className="ai-menu-confirm">
        <li>{importCount} new {importCount === 1 ? 'product' : 'products'} will be added to this outlet.</li>
        <li>{validation.newCategories.length
          ? `${validation.newCategories.length} new ${validation.newCategories.length === 1 ? 'category is' : 'categories are'} created: ${validation.newCategories.join(', ')}.`
          : 'No new category is created; existing categories are reused.'}</li>
        {matchCount('exists') > 0 && <li>{matchCount('exists')} {matchCount('exists') === 1 ? 'product already exists and is' : 'products already exist and are'} skipped.</li>}
        {rows.some(row => !row.include && matches?.get(row.id)?.status === 'possible' && !row.confirmedNew) && <li>{rows.filter(row => !row.include && matches?.get(row.id)?.status === 'possible' && !row.confirmedNew).length} possible {rows.filter(row => !row.include && matches?.get(row.id)?.status === 'possible' && !row.confirmedNew).length === 1 ? 'duplicate needs' : 'duplicates need'} review and {rows.filter(row => !row.include && matches?.get(row.id)?.status === 'possible' && !row.confirmedNew).length === 1 ? 'is' : 'are'} not imported.</li>}
        {validation.skipped > 0 && <li>{validation.skipped} identical {validation.skipped === 1 ? 'copy is' : 'copies are'} skipped.</li>}
        <li>{excluded} excluded {excluded === 1 ? 'row is' : 'rows are'} not imported.</li>
        <li>This uses one import attempt{remainingAttempts !== null ? ` (${remainingAttempts} left)` : ''}.</li>
      </ul>
    </ActionConfirmation>}
    {confirmClose && <ActionPopup title="Close without importing?" className="ai-menu-close-confirm" onCancel={() => setConfirmClose(false)}
      footer={<><button type="button" data-initial-focus className="btn-secondary delete-confirmation-cancel" onClick={() => setConfirmClose(false)}>Continue Reviewing</button>
        <button type="button" className="btn-primary-add action-confirm-button delete-confirmation-confirm" onClick={() => { setConfirmClose(false); onClose(); }}>Discard Review</button></>}>
      <p className="action-popup-question">Your reviewed product list will be discarded. Are you sure you want to close?</p>
    </ActionPopup>}
    {imported && <SuccessPopup message="Products imported." detail={`${imported.created} ${imported.created === 1 ? 'product was' : 'products were'} added${imported.existing ? `; ${imported.existing} already existed` : ''}`
      + `${imported.categoriesCreated ? `; ${imported.categoriesCreated} new ${imported.categoriesCreated === 1 ? 'category was' : 'categories were'} created` : ''}. `
      + (imported.checked ? `Read back from the outlet: ${imported.found} of ${imported.checked} ${imported.checked === 1 ? 'product' : 'products'} found in ${imported.checked === 1 ? 'its category' : 'their categories'}.`
        + (imported.found < imported.checked ? ' Check the Products page for the others.' : '')
        : 'The outlet could not be read again to confirm this; check the Products page.')} onDismiss={onClose} />}
  </div>;
}
