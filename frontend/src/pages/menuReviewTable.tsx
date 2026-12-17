// AI Menu Upload: editable review of the products read from a menu photo.
import { useState } from 'react';
import { AlertTriangle, CheckCircle2, ChevronDown, CircleAlert, Hand, Info, Trash2 } from 'lucide-react';
import { PRODUCT_UNIT_NAMES } from './productCsvPreview.ts';
import { categoryStatus, type ProductMatch } from './menuCatalogMatch.ts';
import { defaultProductShortName } from '../../../shared/productShortName.ts';
import { hasApostropheInWord, holdsAutoCategory, importSafeName, unsupportedCharacters, withoutUnsupportedCharacters, type ExclusionReason, type MenuRow, type MenuRowField,
  type MenuRowIssue } from './menuTextParser.ts';

interface Props {
  rows: MenuRow[];
  issues: Map<string, MenuRowIssue[]>;
  serverErrors: Map<string, string[]>;
  // The outlet's existing categories; null while they load or when they could not be loaded.
  categories: string[] | null;
  // New categories from the menu headings (created by the import), and the existing names (one per category).
  newCategories: string[];
  existingCategories: string[];
  // Each row compared with the outlet's products; null when they could not be read, undefined while loading.
  matches: Map<string, ProductMatch> | null | undefined;
  disabled: boolean;
  // Why each excluded row is excluded (menuRowExclusionReasons).
  exclusionReasons: Map<string, ExclusionReason[]>;
  onChange: (id: string, patch: Partial<MenuRow>) => void;
  onRemove: (id: string) => void;
  // The Include column header: Select All (rows the outlet does not already have) or Deselect All.
  onSelectAll: () => void;
  onDeselectAll: () => void;
  canSelectMore: boolean;
}

// Field names shown beside a message so it is clear which input it is about.
const FIELD_LABELS: Record<MenuRowField, string> = { name: 'Name', regionalName: 'Regional', price: 'Price', category: 'Category', tax: 'Tax', unit: 'Unit', row: '' };
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

const CATEGORY_STATUS = { existing: 'Existing', new: 'New', review: 'Review' } as const;
const CATEGORY_STATUS_TITLE = { existing: 'Existing category: reused by the import', new: 'New category: created only when you import', review: 'Needs category review: select a category' } as const;
const PRODUCT_STATUS = { new: 'New Product', exists: 'Already Exists', possible: 'Possible Duplicate' } as const;

// A field the menu does not print in the selected language: "Needs Translation" until it is entered,
// with the printed text in the other language as a reference (never placed in the field).
function Printed({ text, pending }: { text?: string; pending: boolean }) {
  return <span className="ai-menu-printed">
    {pending && <span className="ai-menu-translate">Needs Translation</span>}
    {text && <span>Printed: <span lang={/\p{Script=Devanagari}/u.test(text) ? 'mr' : 'en'}>{text}</span></span>}
  </span>;
}

// A name filled by the built-in menu translation (menuTranslate.ts), while the field still holds it:
// from the dictionary ("Auto-translated – verify"), or spelled by sound when a word is not in it
// ("Spelled by sound – check", never shown as a verified translation).
function AutoTranslated({ text, sound = false }: { text?: string | undefined; sound?: boolean }) {
  return <span className="ai-menu-printed">
    {sound ? <span className="ai-menu-auto is-sound" title="A word is not in the built-in menu dictionary, so it was spelled by its sound. Check the spelling.">Spelled by sound – check</span>
      : <span className="ai-menu-auto" title="Translated with the built-in menu dictionary. Verify it before importing.">Auto-translated – verify</span>}
    {text && <span>Printed: <span lang={/\p{Script=Devanagari}/u.test(text) ? 'mr' : 'en'}>{text}</span></span>}
  </span>;
}

export function MenuReviewTable({ rows, issues, serverErrors, categories, newCategories, existingCategories, matches, disabled, exclusionReasons, onChange, onRemove,
  onSelectAll, onDeselectAll, canSelectMore }: Props) {
  // Phones: each card shows its main fields; the rest opens on request (presentation only).
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const toggle = (id: string) => setOpen(current => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const includedCount = rows.filter(row => row.include).length;
  const allSelected = includedCount > 0 && !canSelectMore;
  return <div className="ai-menu-table-wrap">
    <table className="ai-menu-table">
      <thead><tr>
        <th scope="col"><label className="ai-menu-check" title={allSelected ? 'Deselect All' : 'Select All'}>
          <input type="checkbox" checked={allSelected} disabled={disabled} aria-label={allSelected ? 'Deselect all products' : 'Select all products'}
            ref={element => { if (element) element.indeterminate = includedCount > 0 && !allSelected; }}
            onChange={() => { if (allSelected) onDeselectAll(); else onSelectAll(); }} /></label><span className="ai-menu-sr">Include</span></th><th scope="col">#</th><th scope="col">Product name</th><th scope="col">Regional name</th>
        <th scope="col" title="Created by the import from the Product Name; it cannot be edited here">Short name</th>
        <th scope="col">Price</th><th scope="col">Category</th><th scope="col">Unit</th><th scope="col">Checks</th><th scope="col"><span className="ai-menu-sr">Remove</span></th>
      </tr></thead>
      <tbody>
        {rows.map((row, index) => {
          const number = index + 1;
          const rowIssues = issues.get(row.id) ?? [];
          const server = serverErrors.get(row.id) ?? [];
          const invalid = (field: MenuRowField) => rowIssues.some(issue => issue.level === 'error' && issue.field === field) || undefined;
          // Presentation only: a field with a warning (and no error) gets an amber outline.
          const warned = (field: MenuRowField) => (!invalid(field) && rowIssues.some(issue => issue.level === 'warning' && issue.field === field)) || undefined;
          const errors = rowIssues.filter(issue => issue.level === 'error');
          const warnings = rowIssues.filter(issue => issue.level === 'warning');
          const catStatus = categories ? categoryStatus(row.category, existingCategories, newCategories) : null;
          const match = matches?.get(row.id);
          // Needs Review: the outlet's products could not be checked, so the row cannot be classified.
          const productStatus = matches === null ? 'Needs Review' : !match ? null
            : match.status === 'possible' && row.confirmedNew ? 'New Product — Confirmed' : PRODUCT_STATUS[match.status];
          const hasUnsupported = row.include && (['name', 'regionalName'] as const).some(field => unsupportedCharacters(row[field]).length);
          const errorCount = rowIssues.filter(issue => issue.level === 'error').length + server.length;
          // The Short Name the existing import creates: the same shared function the server uses, on the Product Name.
          const shortName = defaultProductShortName(row.name.trim());
          const state = !row.include ? 'excluded' : errorCount ? 'error' : rowIssues.length ? 'warning' : 'ready';
          const reasons = exclusionReasons.get(row.id) ?? [];
          const expanded = open.has(row.id);
          return <tr key={row.id} className={`ai-menu-row is-${state}${expanded ? ' is-expanded' : ''}`} data-row-id={row.id}>
            <td data-label="Include" data-card-label={`Include · Row ${number}`}><label className="ai-menu-check"><input type="checkbox" checked={row.include} disabled={disabled} aria-label={`Include row ${number}`}
              onChange={event => onChange(row.id, { include: event.currentTarget.checked })} /></label>
              <button type="button" className="ai-menu-expand" aria-expanded={expanded} aria-controls={`${row.id}-more`} aria-label={`${expanded ? 'Hide' : 'Show'} details, row ${number}`}
                onClick={() => toggle(row.id)}><span>{expanded ? 'Less' : 'Details'}</span><ChevronDown size={15} aria-hidden="true" /></button></td>
            <td data-label="Row" className="ai-menu-number">{number}</td>
            <td data-label="Product name"><input value={row.name} disabled={disabled} aria-label={`Product name, row ${number}`} aria-invalid={invalid('name')} data-warning={warned('name')}
              title={row.name || undefined} maxLength={200} placeholder={row.flags.includes('translate-name') ? 'Enter the name' : undefined} onChange={event => onChange(row.id, { name: event.currentTarget.value })} />
              {row.flags.includes('translate-name') && <Printed text={row.printedName} pending={!row.name.trim()} />}
              {!!row.autoName && row.name === row.autoName && <AutoTranslated text={row.printedName} />}</td>
            <td data-label="Regional name" className="ai-menu-more" id={`${row.id}-more`}><input value={row.regionalName} title={row.regionalName || undefined} disabled={disabled} aria-label={`Regional name, row ${number}`} aria-invalid={invalid('regionalName')} data-warning={warned('regionalName')}
              maxLength={200} placeholder="Optional" onChange={event => onChange(row.id, { regionalName: event.currentTarget.value })} />
              {row.flags.includes('translate-regional') && !row.regionalName.trim() && <Printed pending />}
              {!!row.autoRegionalName && row.regionalName === row.autoRegionalName && <AutoTranslated sound={row.flags.includes('sound-regional')} />}</td>
            <td data-label="Short name" className="ai-menu-short-name ai-menu-more"><output aria-label={`Short name, row ${number}`} title="Set by the import from the Product Name">{shortName || '—'}</output></td>
            <td data-label="Price">
              <input value={row.price} disabled={disabled} inputMode="decimal" aria-label={`Price, row ${number}`} aria-invalid={invalid('price')} data-warning={warned('price')}
                placeholder="Required" onChange={event => onChange(row.id, { price: event.currentTarget.value.trim() })} />
              {row.prices.length > 1 && <span className="ai-menu-price-choices">{row.prices.map(price =>
                <button key={price} type="button" disabled={disabled} aria-pressed={row.price === price} onClick={() => onChange(row.id, { price })}>{price}</button>)}</span>}
            </td>
            <td data-label="Category" className="ai-menu-category"><select value={row.category} disabled={disabled || !categories} aria-label={`Category, row ${number}`} aria-invalid={invalid('category')} data-warning={warned('category')}
              title={row.category || undefined} onChange={event => onChange(row.id, { category: event.currentTarget.value })}>
              <option value="">{categories ? 'Select' : 'Loading…'}</option>
              {categories && newCategories.length > 0
                ? <><optgroup label="Existing categories">{categories.map(category => <option key={category} value={category}>{category}</option>)}</optgroup>
                  <optgroup label="New categories from this menu">{newCategories.map(category => <option key={category} value={category}>{category} (new)</option>)}</optgroup></>
                : categories?.map(category => <option key={category} value={category}>{category}</option>)}
            </select>
              <span className="ai-menu-category-meta">
                {catStatus && !(catStatus === 'review' && (row.flags.includes('translate-category') || row.flags.includes('auto-category')))
                  && <span className={`ai-menu-category-status is-${catStatus}`} title={CATEGORY_STATUS_TITLE[catStatus]}>{CATEGORY_STATUS[catStatus]}</span>}
                {(row.flags.includes('translate-category') || (row.flags.includes('auto-category') && !holdsAutoCategory(row))) && <Printed text={row.printedHeading} pending={!row.category.trim()} />}
                {holdsAutoCategory(row) && <AutoTranslated text={row.printedHeading} />}
              </span>
              {row.regionalHeading && <span className="ai-menu-regional-category" title="Regional category, shown for reference: it is not imported"
                aria-label={`Regional Category, not imported: ${row.regionalHeading}`}>
                <span lang={/\p{Script=Devanagari}/u.test(row.regionalHeading) ? 'mr' : 'en'}>{row.regionalHeading}</span>
                {row.flags.includes('auto-regional-category') && (row.flags.includes('sound-regional-category')
                  ? <span className="ai-menu-auto is-sound" title="A word is not in the built-in menu dictionary, so it was spelled by its sound.">Spelled by sound – check</span>
                  : <span className="ai-menu-auto" title="Translated with the built-in menu dictionary.">Auto-translated – verify</span>)}</span>}
              {row.flags.includes('translate-regional-category') && <span className="ai-menu-regional-category" title="Regional category, shown for reference: it is not imported"
                aria-label="Regional Category, not imported: Needs Translation"><span className="ai-menu-translate">Needs Translation</span></span>}</td>
            <td data-label="Unit" className="ai-menu-more"><select value={row.unit} disabled={disabled} aria-label={`Unit, row ${number}`} aria-invalid={invalid('unit')}
              onChange={event => onChange(row.id, { unit: event.currentTarget.value })}>
              <option value="">Select</option>
              {PRODUCT_UNIT_NAMES.map(unit => <option key={unit} value={unit}>{unit}</option>)}
            </select></td>
            <td data-label="Checks" className="ai-menu-checks">
              <div className="ai-menu-badges">
                {productStatus && <span className={`ai-menu-badge ai-menu-product-status is-${match?.status ?? 'review'}${row.confirmedNew ? ' is-confirmed' : ''}`}>{productStatus}</span>}
                {!row.include && <span className="ai-menu-badge is-excluded">Excluded</span>}
                {row.include && state === 'ready' && <span className="ai-menu-badge is-ready"><CheckCircle2 size={12} aria-hidden="true" />Ready</span>}
                {errorCount > 0 && <span className="ai-menu-badge is-error"><CircleAlert size={12} aria-hidden="true" />{plural(errorCount, 'error')}</span>}
                {warnings.length > 0 && <span className="ai-menu-badge is-warning"><AlertTriangle size={12} aria-hidden="true" />{plural(warnings.length, 'warning')}</span>}
                {!row.source && <span className="ai-menu-badge is-info"><Hand size={12} aria-hidden="true" /><span className="ai-menu-manual">Added by hand</span></span>}
              </div>
              {reasons.length > 0 && <ul className="ai-menu-reasons" aria-label="Why this row is excluded">
                {reasons.map(reason => <li key={reason.kind + reason.text} className={`is-${reason.kind}`}><Info size={13} aria-hidden="true" /><span>{reason.text}</span></li>)}</ul>}
              {(server.length > 0 || errors.length > 0) && <ul className="ai-menu-messages is-error">
                {server.map(message => <li key={`server-${message}`}><CircleAlert size={13} aria-hidden="true" /><span>{message}</span></li>)}
                {errors.map(issue => <li key={`${issue.field}-${issue.message}`}><CircleAlert size={13} aria-hidden="true" />
                  <span>{FIELD_LABELS[issue.field] && <b>{FIELD_LABELS[issue.field]}</b>}{issue.message}</span></li>)}
              </ul>}
              {warnings.length > 0 && <details className="ai-menu-warnings">
                <summary>{warnings.length === 1 ? 'Show warning' : `Show ${warnings.length} warnings`}</summary>
                <ul className="ai-menu-messages is-warning">
                  {warnings.map(issue => <li key={`${issue.field}-${issue.message}`}><AlertTriangle size={13} aria-hidden="true" />
                    <span>{FIELD_LABELS[issue.field] && <b>{FIELD_LABELS[issue.field]}</b>}{issue.message}</span></li>)}
                </ul>
              </details>}
              {match && match.status !== 'new' && !row.include && <p className="ai-menu-match">{match.reason}</p>}
              {match?.status === 'possible' && <button type="button" className="ai-menu-link" disabled={disabled}
                onClick={() => onChange(row.id, row.confirmedNew ? { confirmedNew: false } : { confirmedNew: true, include: true })}>
                {row.confirmedNew ? 'Undo: treat as a possible duplicate' : 'Different product — include it'}</button>}
              {/* The printed name stays until the user clicks: an apostrophe inside a word ("3C'S") is
                  offered as an import-safe name without it ("3CS"), not split into "3C S". */}
              {hasUnsupported && <button type="button" className="ai-menu-link" disabled={disabled} onClick={() => onChange(row.id, {
                name: importSafeName(row.name), regionalName: withoutUnsupportedCharacters(row.regionalName) })}>
                {hasApostropheInWord(row.name) && importSafeName(row.name) ? `Use import-safe name "${importSafeName(row.name)}"` : 'Remove unsupported characters'}</button>}
              {row.source && <details className="ai-menu-source"><summary>OCR text{row.confidence !== null && ` · ${row.confidence}%`}</summary>
                <q>{row.source}</q>{row.confidence !== null && <span> · {row.confidence}% confidence</span>}</details>}
            </td>
            <td data-label="Remove" className="ai-menu-remove ai-menu-more"><button type="button" disabled={disabled} aria-label={`Remove row ${number}`} title="Remove this product"
              onClick={() => onRemove(row.id)}><Trash2 size={16} aria-hidden="true" /></button></td>
          </tr>;
        })}
      </tbody>
    </table>
  </div>;
}
