/**
 * ActionResultDialog — One-shot reveal of an action's API response.
 *
 * Rendered when an action completes successfully AND its spec declares a
 * `resultDialog`. Used for values the user MUST copy now because the
 * server will not surface them again: 2FA TOTP URI + backup codes,
 * freshly minted OAuth client_secret, regenerated recovery codes.
 *
 * Contract (mirrors `Action.resultDialog` in @objectstack/spec):
 *   - `spec.fields[]` selects what to render. Each entry has a dot `path`
 *     into `data` and an optional `format` (qrcode/code-list/secret/
 *     text/json/table/datetime; `table` with its `columns`, objectstack#33187;
 *     `datetime`, objectstack#39428). When
 *     `fields` is omitted, the dialog renders the whole payload as JSON. Entries whose `path` does not resolve in the payload
 *     are skipped — the response shape varies per request (e.g. no
 *     `temporaryPassword` when the admin typed one), and a labelled
 *     `undefined` row would be noise.
 *   - `title`, `description`, `acknowledge` and each `fields[].label` are
 *     `I18nLabel` on the contract — a plain string OR an inline per-locale map
 *     — and every one is resolved against the display language before it
 *     reaches the DOM (`43c0d1710`).
 *   - Only a deliberate act closes the dialog (objectstack#45165): its
 *     button, the cross in the corner, or Escape, and all three acknowledge.
 *     A click outside does not, so a stray click never loses a value that is
 *     shown once.
 *   - The handler installed by ObjectView/RecordDetailView is
 *     promise-based, mirroring the ActionParamDialog pattern.
 *   - The dialog is at most 90vh tall (objectstack#45168). Its title and its
 *     button always stay on screen, and everything between them is one
 *     scrolling region, so no answer can push the way out off the screen.
 *   - An answer that draws a table can be printed and exported
 *     (objectstack#45170) by whoever may run the action. The print
 *     (`ActionResultPaper`) holds the title, the description and every field;
 *     a CSV or XLSX file holds the tables. What is shown as a secret, a field
 *     or a table's column, is on neither, its label included.
 *   - A value with a `recordLink` opens its record (objectstack#46181, see
 *     `AnswerRecordLinks`). Where the host can keep the answer beside the
 *     record (`onFollow`) the record opens in this window. It opens in a new
 *     tab, and this dialog stays, where there is no such host or the answer
 *     holds a value shown once.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { toast } from 'sonner';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Button,
  cn,
  HorizontalOverflowBox,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/i18n';
import { formatDateTime } from '@object-ui/core';
import { useActionDialogReturnFocus } from './actionDialogReturnFocus.js';
import { ActionResultPaper, drawnTables } from './ActionResultPaper.js';
import { AnswerRecordLink, AnswerRecordLinks } from './AnswerRecordLinks.js';
import type { AnswerRecordLinkSpec, AnswerRecordRoutes } from './answerRecordRoutes.js';
import {
  answeredFields,
  compactJson,
  holdsOneTimeValue,
  isPlainObject,
  readPath,
  valueFitsFormat,
  type AnswerTableColumn,
  type FieldFormat,
} from './actionResultValues.js';
import { AnswerLocale, useAnswerLocale } from './answerLocale.js';
import { Copy, Download, Eye, EyeOff, Check, Printer } from 'lucide-react';
// Aliased per PR #4169's convention — app-shell has its OWN `resolveI18nLabel`
// for the KEYED vocabulary, which does not accept the inline per-locale map
// this resolves. ⛔ Not `resolveKeyedI18nLabel`: the two are structurally
// confusable and answer wrongly for each other's input (objectui#4167), and
// `resultDialog`'s label members are the INLINE form.
import { resolveI18nLabel as resolveInlineI18nLabel } from '@objectstack/spec/browser-safe';
import type { ResultDialogSpec, ResultDialogFieldSpec } from '@object-ui/core';

export interface ResultDialogState {
  open: boolean;
  spec?: ResultDialogSpec;
  data?: unknown;
  /** Where the records the answer links to open, asked by the page that ran the action. */
  routes?: Promise<AnswerRecordRoutes>;
  resolve?: () => void;
}

interface ActionResultDialogProps {
  state: ResultDialogState;
  onAcknowledge: () => void;
  /** This window goes to a record the answer links to; the caller keeps the answer beside it. */
  onFollow?: () => void;
}

/** The dialog's title in the display language, or the generic one when the action declares none. */
export function useResultDialogTitle(spec: ResultDialogSpec | undefined): string {
  const { t, language } = useObjectTranslation();
  return resolveInlineI18nLabel(spec?.title, language)
    || t('actions.resultDialog.defaultTitle', { defaultValue: 'Save this value now' });
}

export function ActionResultDialog({ state, onAcknowledge, onFollow }: ActionResultDialogProps) {
  // `language` is the display locale every other inline-`I18nLabel` caller in
  // this package resolves against — `UnifiedSidebar` reads it off this same
  // hook, `resolveActionParams` takes it threaded in by both its callers, and
  // metadata-admin's `useMetadataLocale` narrows this same value to that
  // designer's two bundled locales. One source, so a title and the
  // surrounding chrome cannot disagree about the user's language.
  const { t, language } = useObjectTranslation();
  // The answer the dialog draws. Its hosts drop the answer as they close it,
  // while the dialog still fades out: it keeps the one it had until it is off
  // the page, and lets go of it then, as it may be a value shown once. The
  // locale the answer came with stays with it, and each answer starts with
  // fields of its own, also one that comes while the last one fades out.
  const given = useAnswerLocale();
  const [kept, setKept] = useState<{ state: ResultDialogState; locale: string } | null>(null);
  const [answers, setAnswers] = useState(0);
  if (state.open && (kept?.state !== state || kept.locale !== given)) {
    setKept({ state, locale: given });
    if (kept?.state !== state) setAnswers(answers + 1);
  }
  const drawn = state.open ? state : kept?.state ?? state;
  const { spec, data } = drawn;
  // Focus returns to the control that started the action (see the helper).
  const returnFocus = useActionDialogReturnFocus(state.open);

  // Each of these two, and the title, is an `I18nLabel` on the contract: a plain string, or
  // an inline per-locale map. Resolved here, once, on the way INTO JSX — an
  // unresolved map is an object, and React refuses an object as a child, so the
  // dialog threw rather than mis-rendering and the one-shot value it exists to
  // reveal was lost on an action that had already succeeded (`43c0d1710`).
  // `|| fallback` is kept over `??`: the resolver answers `undefined` for a map
  // with no usable entry, and an empty string must reach the default too.
  const description = resolveInlineI18nLabel(spec?.description, language);
  const acknowledge = resolveInlineI18nLabel(spec?.acknowledge, language);

  // Synthesise a single-field render plan when the action did not declare
  // explicit fields — keeps the dialog body uniform.
  const fields = useMemo<Array<{ field: ResultDialogFieldSpec; value: unknown }>>(() => {
    const declared: ResultDialogFieldSpec[] =
      spec?.fields && spec.fields.length > 0
        ? spec.fields
        : [{ path: '', label: undefined, format: spec?.format ?? 'json' }];
    return answeredFields(declared, data);
  }, [spec, data]);
  // A table of several columns does not fit the narrow reveal dialog; the
  // dialog widens when it draws one.
  const drawsTable = fields.some(({ field, value }) => field.format === 'table' && Array.isArray(value));

  const locale = state.open ? given : kept?.locale ?? given;
  const heading = useResultDialogTitle(spec);
  // Set as a link takes the reader to a record: focus goes with them, not back
  // to the control that ran the action.
  const followed = useRef(false);
  const follow = onFollow && !holdsOneTimeValue(fields, spec?.format)
    ? () => {
      followed.current = true;
      onFollow();
    }
    : undefined;
  const tables = useMemo(
    () => (drawsTable ? drawnTables(fields, language, locale) : []),
    [drawsTable, fields, language, locale],
  );
  // The answer that has been put on paper. The paper is on the page before the
  // browser's print dialog opens (synchronous, so the press is still what opens
  // it) and stays, unseen, until this dialog closes: `afterprint` is no sign
  // that a phone's browser has finished reading the page.
  const [printed, setPrinted] = useState<ResultDialogState | null>(null);
  const [exporting, setExporting] = useState(false);
  const print = () => {
    if (!state.open) return;
    flushSync(() => setPrinted(state));
    window.print();
  };
  const exportAs = async (format: 'csv' | 'xlsx') => {
    setExporting(true);
    try {
      const { downloadDrawnTables } = await import('./actionResultExport.js');
      await downloadDrawnTables(format, tables, heading);
    } catch (err) {
      toast.error(t('dashboardActions.exportFailed', { message: err instanceof Error ? err.message : String(err) }));
    } finally {
      setExporting(false);
    }
  };

  return (
    <Dialog
      open={state.open}
      // The cross and Escape arrive here; a click outside is stopped below.
      onOpenChange={(open) => { if (!open) onAcknowledge(); }}
    >
      <DialogContent
        ref={returnFocus.contentRef}
        onCloseAutoFocus={(e) => {
          setKept(null);
          setPrinted(null);
          if (followed.current) e.preventDefault();
          else returnFocus.onCloseAutoFocus(e);
        }}
        onPointerDownOutside={(e) => e.preventDefault()}
        // The scrolling region takes focus so the keyboard can scroll it, but
        // the dialog still opens on its first control. `preventScroll`: that
        // control may be far down, and the answer opens at its start.
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          followed.current = false;
          // Print and Export are passed over: an answer with no control of its
          // own opens on the button that closes it.
          [...(e.currentTarget as HTMLElement).querySelectorAll('button')]
            .find((button) => !button.closest('[data-testid="action-result-table-actions"]'))
            ?.focus({ preventScroll: true });
        }}
        // A flex column at most 90vh tall, in which only the region below
        // gives up height. Its children take the dialog's own width, so a wide
        // table scrolls in its box instead of pushing past the dialog.
        className={cn('flex max-h-[90vh] flex-col', drawsTable ? 'max-w-3xl' : 'max-w-lg')}
      >
        <DialogHeader>
          <DialogTitle>
            {heading}
          </DialogTitle>
        </DialogHeader>

        {/* The scrolling region, the description in it because an author may
            write a long one. A table keeps the box it scrolls sideways in.
            `-mx-6 px-6` runs the region to the dialog's edges; the vertical
            margins keep the description 6px under the title and a focus ring
            unclipped. */}
        <div
          className={cn(
            '-mx-6 -my-1 min-h-0 flex-1 space-y-4 overflow-y-auto break-words px-6 py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
            description && '-mt-3.5',
          )}
          role="region"
          aria-label={heading}
          tabIndex={0}
          data-testid="action-result-body"
        >
          {description ? (
            <DialogDescription className="text-center sm:text-start">{description}</DialogDescription>
          ) : null}
          <div className="space-y-4 py-2">
            <AnswerLocale.Provider value={locale}>
              <AnswerRecordLinks key={answers} fields={spec?.fields} answer={data} routes={drawn.routes} onFollow={follow}>
                {fields.map(({ field, value }, idx) => (
                  <ResultField
                    key={`${field.path}-${idx}`}
                    field={field}
                    value={value}
                    defaultFormat={spec?.format}
                  />
                ))}
              </AnswerRecordLinks>
            </AnswerLocale.Provider>
          </div>
        </div>

        <DialogFooter className={cn(tables.length > 0 && 'gap-2 sm:justify-between sm:space-x-0')}>
          {tables.length > 0 ? (
            <div className="flex gap-2" data-testid="action-result-table-actions">
              <Button type="button" variant="outline" className="flex-1 sm:flex-none" onClick={print}>
                <Printer className="me-2 h-4 w-4" aria-hidden="true" />
                {t('list.print')}
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button type="button" variant="outline" className="flex-1 sm:flex-none" aria-busy={exporting}>
                    <Download className="me-2 h-4 w-4" aria-hidden="true" />
                    {t('list.export')}
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start">
                  <DropdownMenuItem disabled={exporting} onSelect={() => void exportAs('csv')}>{t('list.exportAs', { format: 'CSV' })}</DropdownMenuItem>
                  <DropdownMenuItem disabled={exporting} onSelect={() => void exportAs('xlsx')}>{t('list.exportAs', { format: 'XLSX' })}</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          ) : null}
          <Button onClick={onAcknowledge}>
            {acknowledge || t('actions.resultDialog.acknowledge', { defaultValue: 'I have saved this' })}
          </Button>
        </DialogFooter>
      </DialogContent>
      {state.open && printed === state ? (
        <ActionResultPaper title={heading} description={description} fields={fields} defaultFormat={spec?.format} />
      ) : null}
    </Dialog>
  );
}

/**
 * One field of an action's answer, drawn in its declared format. Exported for
 * the param dialog's preflight panel (objectstack#31808), whose `fields` are
 * this dialog's own row and format set, so the two draw a format alike.
 */
export function ResultField({
  field,
  value,
  defaultFormat,
}: {
  field: ResultDialogFieldSpec;
  value: unknown;
  defaultFormat?: FieldFormat;
}) {
  const { t, language } = useObjectTranslation();
  const format: FieldFormat = field.format ?? defaultFormat ?? 'json';
  // Same `I18nLabel` contract as the dialog's own three label members, same
  // resolution — a field label is the fourth member the block declares as one.
  const label = resolveInlineI18nLabel(field.label, language);
  // The accessible name of this field's icon-only copy buttons: the field's
  // label when it has one, so two fields' buttons are told apart by name.
  const copyName = label
    ? t('actions.resultDialog.copyField', { label })
    : t('actions.resultDialog.copyValue');
  const copyItemName = (index: number) =>
    label
      ? t('actions.resultDialog.copyFieldItem', { label, index })
      : t('actions.resultDialog.copyItem', { index });

  // Type-guard each renderer rather than crash if the server returned an
  // unexpected shape (e.g. format=qrcode but value is undefined). We
  // degrade gracefully to JSON so the user can still recover the value.
  // `table` draws an array (the contract: a value that is not an array draws
  // as `json`, as `code-list` does); every other format is the contract's fit
  // test, the one a table cell applies too.
  // A `text` field with no value (`null`, or `undefined` in the preflight
  // panel) is an empty text, as a table cell draws it: not the JSON word
  // `null` (objectstack#43108). A value that is really JSON still draws as JSON.
  const shown = format === 'text' && (value === null || value === undefined) ? '' : value;
  const safeFormat: FieldFormat = (() => {
    if (format === 'table') return Array.isArray(shown) ? 'table' : 'json';
    return valueFitsFormat(format, shown) ? format : 'json';
  })();

  return (
    <div className="space-y-1.5">
      {label ? (
        <div className="text-sm font-medium text-foreground/80">{label}</div>
      ) : null}
      {safeFormat === 'qrcode' ? <QrcodeBlock value={value as string} copyName={copyName} /> : null}
      {safeFormat === 'code-list' ? (
        <CodeListBlock value={value as string[]} copyItemName={copyItemName} />
      ) : null}
      {safeFormat === 'secret' ? <SecretBlock value={value as string} copyName={copyName} /> : null}
      {safeFormat === 'text' ? <TextBlock value={shown as string} copyName={copyName} link={field.recordLink} /> : null}
      {safeFormat === 'datetime' ? <DatetimeBlock value={value as string} copyName={copyName} link={field.recordLink} /> : null}
      {safeFormat === 'json' ? <JsonBlock value={value} copyName={copyName} /> : null}
      {safeFormat === 'table' ? (
        <TableBlock rows={value as unknown[]} columns={field.columns ?? []} label={label} />
      ) : null}
    </div>
  );
}

/**
 * `format: 'table'` (objectstack#34391): each element of the array is one row
 * and each entry of `columns` one cell, in `columns` order, under a header
 * that is the column's `label`, falling back to its `path`. A cell reads the
 * column's dot `path` in the element; a path that resolves to nothing, or to
 * `null`, draws an empty cell. An element that is not a plain object has no
 * paths to read, so its row draws the element itself as compact JSON text in
 * the first cell and leaves the others empty. `[]` draws the header row over
 * an empty-state line.
 *
 * On a phone a column keeps a readable width, and a table wider than its box
 * scrolls sideways and shows that it does (objectstack#48249).
 */
function TableBlock({
  rows,
  columns,
  label,
}: {
  rows: unknown[];
  columns: AnswerTableColumn[];
  label: string | undefined;
}) {
  const { t, language } = useObjectTranslation();
  const headers = columns.map((column) => resolveInlineI18nLabel(column.label, language) || column.path);
  return (
    <HorizontalOverflowBox
      outerClassName="overflow-hidden rounded-md"
      className="max-h-96 overflow-auto rounded-md border"
      data-testid="result-table"
    >
      <Table containerClassName="overflow-visible">
        <TableHeader>
          <TableRow>
            {columns.map((column, index) => (
              <TableHead key={`${column.path}-${index}`} className={phoneCellWidth(headers[index]!)}>{headers[index]}</TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.length === 0 ? (
            <TableRow>
              <TableCell colSpan={Math.max(columns.length, 1)} className="text-center text-sm text-muted-foreground">
                {t('table.noRows')}
              </TableCell>
            </TableRow>
          ) : (
            rows.map((element, rowIndex) => (
              <TableRow key={rowIndex}>
                {columns.map((column, columnIndex) => {
                  if (!isPlainObject(element)) {
                    return (
                      <TableCell
                        key={`${column.path}-${columnIndex}`}
                        className={cn('align-top', columnIndex === 0 && phoneCellWidth(compactJson(element), true))}
                      >
                        {columnIndex === 0 ? <CompactJson value={element} /> : null}
                      </TableCell>
                    );
                  }
                  const cellName = label ? `${label}, ${headers[columnIndex]}` : headers[columnIndex]!;
                  const value = readPath(element, column.path);
                  const format = column.format ?? 'text';
                  return (
                    <TableCell
                      key={`${column.path}-${columnIndex}`}
                      className={cn('align-top', phoneValueWidth(value, format))}
                    >
                      <TableCellValue
                        value={value}
                        link={column.recordLink}
                        row={element}
                        format={format}
                        copyName={t('actions.resultDialog.copyFieldItem', { label: cellName, index: rowIndex + 1 })}
                      />
                    </TableCell>
                  );
                })}
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
    </HorizontalOverflowBox>
  );
}

/** What `min-w-40` holds beside a cell's padding, in Latin letters. */
const READABLE_LETTERS = 18;

/**
 * The phone width of a cell that holds `text`. Text without spaces between its
 * words (Chinese, Japanese, and JSON, which breaks anywhere: `anywhere`) may
 * shrink to one character a line, as a table sees it. A short one stays on its
 * line, so its column is as wide as the text and no wider; a long one, in any
 * script, wraps at a readable width.
 */
function phoneCellWidth(text: string, anywhere = false): string | undefined {
  const wide = text.match(/[\u2e80-\udbff\uf900-\ufaff\uff00-\uffef]/g)?.length ?? 0;
  if (text.length + wide > READABLE_LETTERS) return 'max-sm:min-w-40';
  return wide > 0 || anywhere ? 'max-sm:whitespace-nowrap' : undefined;
}

/** {@link phoneCellWidth} for the value {@link TableCellValue} draws. */
function phoneValueWidth(value: unknown, format: Exclude<FieldFormat, 'table'>): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (format === 'json' || !valueFitsFormat(format, value)) return phoneCellWidth(compactJson(value), true);
  if (format === 'text') return phoneCellWidth(value as string);
  if (format === 'datetime') return 'max-sm:whitespace-nowrap';
  // The value stands beside its two buttons.
  if (format === 'secret') return 'max-sm:min-w-56';
  if (format === 'qrcode') return undefined;
  return phoneCellWidth((value as string[]).reduce((longest, code) => (code.length > longest.length ? code : longest), ''));
}

/**
 * One cell of a table. Missing and `null` draw nothing; a value that fits the
 * column's format draws in it; any other value, and every `json` cell, draws
 * as compact JSON text. Inside a row a cell is compact: `text`, `code-list`
 * and `datetime` draw the value alone, while `secret` keeps its mask and
 * reveal toggle and `qrcode` its code, each with its copy button. `link`, on a
 * `text` or `datetime` cell, makes the value open the record `row` names.
 */
function TableCellValue({
  value,
  link,
  row,
  format,
  copyName,
}: {
  value: unknown;
  link: AnswerRecordLinkSpec | undefined;
  row: unknown;
  format: Exclude<FieldFormat, 'table'>;
  copyName: string;
}) {
  if (value === undefined || value === null) return null;
  if (format === 'json' || !valueFitsFormat(format, value)) return <CompactJson value={value} />;
  if (format === 'text') return <span className="break-words"><AnswerRecordLink link={link} row={row}>{value as string}</AnswerRecordLink></span>;
  if (format === 'datetime') return <AnswerRecordLink link={link} row={row}><DatetimeText value={value as string} /></AnswerRecordLink>;
  if (format === 'secret') return <SecretBlock value={value as string} copyName={copyName} />;
  if (format === 'qrcode') return <QrcodeBlock value={value as string} copyName={copyName} />;
  return (
    <ul className="space-y-0.5">
      {(value as string[]).map((code, i) => (
        <li key={`${i}-${code}`}>
          <code className="rounded bg-muted px-1.5 py-0.5 text-xs font-mono">{code}</code>
        </li>
      ))}
    </ul>
  );
}

function CompactJson({ value }: { value: unknown }) {
  return <code className="break-all text-xs font-mono">{compactJson(value)}</code>;
}

function useCopy(value: string | undefined) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const id = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(id);
  }, [copied]);
  const copy = async () => {
    if (value == null) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      // ignore — typically denied permission. The plaintext is already
      // visible in the dialog so the user can manually copy.
    }
  };
  return { copy, copied };
}

/**
 * A copy button. With a visible `label` that text is its accessible name;
 * an icon-only button takes `name` as its `aria-label` instead. The copied
 * state is announced through a polite live region, mounted empty before it
 * fills — a region inserted together with its text is not reliably read.
 */
function CopyButton({
  value,
  label,
  name,
}: { value: string | undefined } & ({ label: string; name?: never } | { label?: never; name: string })) {
  const { t } = useObjectTranslation();
  const { copy, copied } = useCopy(value);
  return (
    <>
      <Button type="button" variant="outline" size="sm" onClick={copy} aria-label={label ? undefined : name}>
        {copied ? <Check className="w-4 h-4" aria-hidden="true" /> : <Copy className="w-4 h-4" aria-hidden="true" />}
        {label ? <span className="ms-2">{label}</span> : null}
      </Button>
      <span role="status" className="sr-only">
        {copied ? t('actions.resultDialog.copied') : ''}
      </span>
    </>
  );
}

function QrcodeBlock({ value, copyName }: { value: string; copyName: string }) {
  // QR codes for 2FA carry the shared secret. Render entirely client-side
  // (toCanvas writes into a local <canvas>) — never round-trip to a third
  // party. Falls back to plaintext if rendering fails (e.g. value too long
  // for QR encoding).
  const [error, setError] = useState<string | null>(null);
  const canvasRef = (node: HTMLCanvasElement | null) => {
    if (!node || !value) return;
    // `qrcode` loads when a QR block first draws, not with every console page
    // (objectstack#37572). A failed chunk load falls back like an encoding error.
    void import('qrcode')
      .then(({ toCanvas }) =>
        toCanvas(node, value, { width: 200, margin: 1 }, (err) => {
          if (err) setError(err.message);
        }),
      )
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  };
  return (
    <div className="space-y-2">
      <div className="flex justify-center rounded-md border bg-white p-3">
        {error ? (
          <span className="text-sm text-destructive">{error}</span>
        ) : (
          <canvas ref={canvasRef} />
        )}
      </div>
      <div className="flex items-center gap-2">
        <code className="flex-1 truncate rounded bg-muted px-2 py-1 text-xs font-mono">
          {value}
        </code>
        <CopyButton value={value} name={copyName} />
      </div>
    </div>
  );
}

function CodeListBlock({
  value,
  copyItemName,
}: {
  value: string[];
  copyItemName: (index: number) => string;
}) {
  const { t } = useObjectTranslation();
  const joined = value.join('\n');
  return (
    <div className="space-y-2">
      <div className="rounded-md border bg-muted/40 p-2">
        <ul className="space-y-1">
          {value.map((code, i) => (
            <li key={`${i}-${code}`} className="flex items-center gap-2">
              <code className="flex-1 rounded bg-background px-2 py-1 text-sm font-mono">
                {code}
              </code>
              <CopyButton value={code} name={copyItemName(i + 1)} />
            </li>
          ))}
        </ul>
      </div>
      <div className="flex justify-end">
        <CopyButton value={joined} label={t('actions.resultDialog.copyAll')} />
      </div>
    </div>
  );
}

function SecretBlock({ value, copyName }: { value: string; copyName: string }) {
  const { t } = useObjectTranslation();
  const [revealed, setRevealed] = useState(false);
  return (
    <div className="flex items-center gap-2">
      <code className="flex-1 rounded bg-muted px-2 py-1 text-sm font-mono break-all">
        {revealed ? value : value.replace(/./g, '•')}
      </code>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => setRevealed((v) => !v)}
        aria-label={revealed ? t('actions.resultDialog.hideValue') : t('actions.resultDialog.showValue')}
      >
        {revealed ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
      </Button>
      <CopyButton value={value} name={copyName} />
    </div>
  );
}

/**
 * A `datetime` value (objectstack#39428), drawn through the console's one
 * date/datetime display path: `formatDateTime`'s `compact` face, the one a
 * `datetime` field cell (`DateTimeCellRenderer`) draws, in the display
 * locale, and in the display zone the host declared (the workspace's time
 * zone when one is set, else the viewer's own). So the dialog and the list
 * beside it show the same date and time. The value itself rides on the
 * element's `dateTime` attribute.
 */
function DatetimeText({ value }: { value: string }) {
  const locale = useAnswerLocale();
  return <time dateTime={value}>{formatDateTime(value, { locale, style: 'compact' })}</time>;
}

/** A `datetime` field: the formatted instant, and a copy control that copies the value as answered, the ISO string. */
function DatetimeBlock({ value, copyName, link }: { value: string; copyName: string; link?: AnswerRecordLinkSpec }) {
  return (
    <div className="flex items-center gap-2">
      <div className="flex-1 rounded bg-muted px-2 py-1 text-sm">
        <AnswerRecordLink link={link}><DatetimeText value={value} /></AnswerRecordLink>
      </div>
      <CopyButton value={value} name={copyName} />
    </div>
  );
}

function TextBlock({ value, copyName, link }: { value: string; copyName: string; link?: AnswerRecordLinkSpec }) {
  return (
    <div className="flex items-center gap-2">
      <code className="flex-1 rounded bg-muted px-2 py-1 text-sm font-mono break-all">
        <AnswerRecordLink link={link}>{value}</AnswerRecordLink>
      </code>
      <CopyButton value={value} name={copyName} />
    </div>
  );
}

function JsonBlock({ value, copyName }: { value: unknown; copyName: string }) {
  const text = useMemo(() => {
    try {
      return JSON.stringify(value, null, 2);
    } catch {
      return String(value);
    }
  }, [value]);
  return (
    <div className="space-y-2">
      <pre dir="ltr" className="max-h-80 overflow-auto rounded-md border bg-muted/40 p-3 text-xs font-mono">
        {text}
      </pre>
      <div className="flex justify-end">
        <CopyButton value={text} name={copyName} />
      </div>
    </div>
  );
}
