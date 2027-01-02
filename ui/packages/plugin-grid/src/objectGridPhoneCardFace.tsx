/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The phone card's face rules that `ObjectGrid`'s card renderer calls
 * (objectstack#40193): which field a host may title the card by, and how the
 * subtitle line lays out its parts so every value stays readable at phone
 * width. A card that follows `highlightFields` also SPREADS on a wide box
 * (objectstack#39024): once the CARD is `@xl` wide its parts become columns,
 * label above value, and the amount is the last column.
 *
 * The container is the card itself (objectstack#41267), whose width every card
 * of one list shares. The figures' own box is narrower by what sits beside it
 * on that row (the status chip, the actions menu), so measured there, cards of
 * one list split between the two layouts by their chip's width. The step is
 * `@xl` on the card where it was `@lg` on the figures: the card also holds the
 * row's actions menu, and the figures keep about the room they had.
 */
import * as React from 'react';
import { cn, isPlaceholderEmail } from '@object-ui/components';
import { declaredNameField } from '@object-ui/core';
import { coerceToSafeValue, FileCellRenderer, PercentCellRenderer, readFileValues, resolveFormulaValueType } from '@object-ui/fields';
import { RelatedRecordActionsProvider, useRelatedRecordActions } from '@object-ui/react';
import { MULTI_OPTION_TYPES, SINGLE_OPTION_TYPES } from '@objectstack/spec/browser-safe';
import { resolveGridCellRendering } from './cellRendererResolution';

/** The slice of a column draft the face rules read. */
export interface PhoneCardColumnLike {
  accessorKey: string;
  type?: string;
}

/**
 * The host's `cardTitleField`, when it names a field the card can draw: a
 * shown column or a field of the object. Anything else answers `undefined`,
 * and the card keeps its declared name field.
 */
export function phoneCardHostTitleKey(
  hostTitleField: unknown,
  shownColumns: ReadonlyMap<string, unknown>,
  objectFields: Record<string, unknown> | undefined,
): string | undefined {
  if (typeof hostTitleField !== 'string' || hostTitleField === '') return undefined;
  if (shownColumns.has(hostTitleField) || objectFields?.[hostTitleField] !== undefined) return hostTitleField;
  return undefined;
}

/**
 * The declared name field the card is titled by, or `undefined` when the
 * object names its records by no field of their own.
 *
 * A pointer at `id` is the second case (objectstack#43428). An author may write
 * it, and the server writes it onto an object whose only field fit to be a title
 * is an `id` field of its own, so it reaches the grid looking declared, and an
 * id tells a reader nothing. Such a card is titled by its first shown column.
 * The rule is the card's alone: `declaredNameField` answers `id` for its other
 * readers, the record page heading among them (ADR-0079).
 */
export function phoneCardNameFieldKey(objectSchema: unknown): string | undefined {
  const declared: unknown = declaredNameField(objectSchema);
  return typeof declared === 'string' && declared !== '' && declared !== 'id' ? declared : undefined;
}

/**
 * The shown columns of a card with no name field, an `id` column moved to the
 * end. A default list leads with the declared name field (`leadWithNameField`),
 * so for a name field of `id` the first shown column IS the id; the card's
 * title and its short body line take the columns that say something first.
 */
export function phoneCardIdColumnLast<C extends PhoneCardColumnLike>(columns: readonly C[]): C[] {
  return [...columns.filter((c) => c.accessorKey !== 'id'), ...columns.filter((c) => c.accessorKey === 'id')];
}

/** Field types whose stored value is the id of another record. */
const REFERENCE_TITLE_FIELD_TYPES: ReadonlySet<string> = new Set(['lookup', 'master_detail', 'tree', 'user', 'owner']);

/**
 * Whether the card's title field stores a value that only its field face can
 * put in words. Two kinds do.
 *
 * A pointer (objectstack#40742): a record reference (`lookup`,
 * `master_detail`, `tree`, `user`, `owner`), a `referenceVia` pointer pair, or
 * a text field whose `widget` promotes it to a face of its own
 * (`recipient-picker`, `object-ref`, ...). Printed as stored, such a title
 * reads as a raw id or an API name where the table's cell names the record.
 *
 * A choice (objectstack#45437, {@link titleFieldStoresOptionCode}): printed as
 * stored, the title reads as the option's code where the table's cell draws
 * the option's label in the reader's language.
 *
 * Every other field keeps its stored text, so a plain name title is unchanged.
 */
export function phoneCardTitleDrawsFace(fieldDef: unknown): boolean {
  if (!fieldDef || typeof fieldDef !== 'object') return false;
  const def = fieldDef as { type?: unknown; widget?: unknown; referenceVia?: unknown };
  if (typeof def.type !== 'string' || def.type === '') return false;
  if (REFERENCE_TITLE_FIELD_TYPES.has(def.type)) return true;
  if (typeof def.referenceVia === 'string' && def.referenceVia !== '') return true;
  return titleFieldStoresOptionCode(def) || titleFieldDrawsWidgetFace(def);
}

/**
 * The choice half of {@link phoneCardTitleDrawsFace}: a field of an option type
 * (`select`, `radio`, `multiselect`, `checkboxes`, `tags`), or one the text
 * cell draws that declares an `options` list, whose label that cell reads too
 * (objectstack#28792). A text field a `format` promotes to a cell with a link
 * of its own (an email, a phone number) is neither, and keeps its stored text.
 * Shared, like {@link titleFieldDrawsWidgetFace}, with the record pointer cell
 * (objectstack#45507).
 */
export function titleFieldStoresOptionCode(fieldDef: unknown): boolean {
  if (!fieldDef || typeof fieldDef !== 'object') return false;
  const def = fieldDef as { type?: unknown; options?: unknown };
  if (typeof def.type !== 'string') return false;
  if (SINGLE_OPTION_TYPES.has(def.type) || MULTI_OPTION_TYPES.has(def.type)) return true;
  if (!Array.isArray(def.options) || def.options.length === 0) return false;
  return resolveGridCellRendering(def as Parameters<typeof resolveGridCellRendering>[0]).rendererType === 'text';
}

/**
 * The widget half of {@link phoneCardTitleDrawsFace}: a field whose declared
 * `widget` promotes its stored text to a read cell of its own (`object-ref`,
 * `recipient-picker`, `setting-ref`, ...). Shared, not copied, by every title
 * that draws such a field through its face: the phone card's, and the record
 * pointer cell's (objectstack#41947), which names a reference name field
 * through its own `$expand` read and so asks only this half and the choice half.
 */
export function titleFieldDrawsWidgetFace(fieldDef: unknown): boolean {
  if (!fieldDef || typeof fieldDef !== 'object') return false;
  const def = fieldDef as { type?: unknown; widget?: unknown };
  if (typeof def.type !== 'string' || def.type === '') return false;
  if (typeof def.widget !== 'string' || def.widget === '') return false;
  return resolveGridCellRendering(def as Parameters<typeof resolveGridCellRendering>[0]).rendererType === def.widget;
}

/** Cells that draw a stored text with links of their own: an address, or rich text, which may hold some. */
const LINKED_TEXT_RENDERER_TYPES: ReadonlySet<string> = new Set([
  'email', 'phone', 'url', 'markdown', 'html', 'richtext', 'notification-template-preview',
]);

/** Cells that open the file they draw, in a new tab, a preview or a lightbox. */
const FILE_RENDERER_TYPES: ReadonlySet<string> = new Set(['file', 'video', 'audio', 'image', 'avatar', 'signature']);

/**
 * A first shown column's title where its cell carries a link or a button of
 * its own (objectstack#43428), drawn without them: the title is the card's tap
 * target, so a tap on it opens the record and never dials, mails or opens a
 * file. An address or a rich text is its stored text, as it is when the field
 * is the declared name field; a file is its name. `undefined` for every other
 * field, which draws its cell.
 */
export function phoneCardUnlinkedTitle(fieldDef: unknown, value: unknown): React.ReactNode | undefined {
  if (!fieldDef || typeof fieldDef !== 'object') return undefined;
  const { rendererType } = resolveGridCellRendering(fieldDef as Parameters<typeof resolveGridCellRendering>[0]);
  if (rendererType === null) return undefined;
  if (FILE_RENDERER_TYPES.has(rendererType)) {
    // Names alone, with no id or URL to open: the file cell then draws text.
    const names = readFileValues(value, '').map(({ name }) => ({ name }));
    return names.length > 0 ? <FileCellRenderer value={names} field={fieldDef as never} /> : '—';
  }
  if (!LINKED_TEXT_RENDERER_TYPES.has(rendererType)) return undefined;
  const text = String(coerceToSafeValue(value) ?? '');
  return text.trim() === '' || (rendererType === 'email' && isPlaceholderEmail(text)) ? '—' : text;
}

/**
 * The card title's field face, drawn with no link of its own: the card is the
 * title's tap target and opens the card's record, so a reference in the title
 * names its record as plain text (a host that cannot route to an object draws
 * the plain value, as the record-link cell's content does).
 * `label` is the field label of a checkbox title, drawn before the control.
 */
export function PhoneCardTitleFace({ children, label }: { children: React.ReactNode; label?: string }) {
  const host = useRelatedRecordActions();
  const face = label === undefined ? children : (
    <span className="flex min-w-0 items-center gap-1.5">
      <PhoneCardBooleanLabel>{label}</PhoneCardBooleanLabel>
      {children}
    </span>
  );
  if (!host) return <>{face}</>;
  return (
    <RelatedRecordActionsProvider value={{ ...host, recordHref: undefined, openRecord: undefined }}>
      {face}
    </RelatedRecordActionsProvider>
  );
}

/**
 * Whether a subtitle part draws a number: a `number`, `currency` or `percent`
 * column, or a formula / summary whose value draws as one. Such a part is
 * never cut; it moves to the next line instead.
 */
export function phoneCardPartIsNumeric(
  col: PhoneCardColumnLike,
  objectFields: Record<string, any> | undefined,
): boolean {
  if (col.type === 'number' || col.type === 'currency' || col.type === 'percent') return true;
  if (col.type !== 'formula' && col.type !== 'summary') return false;
  const def = objectFields?.[col.accessorKey];
  if (def?.type !== col.type) return false;
  const valueType = resolveFormulaValueType(def, 0);
  return valueType === 'number' || valueType === 'currency' || valueType === 'percent';
}

/**
 * Whether a subtitle part draws a date: a `date` or `datetime` column, or a
 * formula / summary whose value is one. Alone it does not say which of the
 * record's dates it is, so every card draws it under its field's label
 * (objectstack#48104).
 */
export function phoneCardPartIsDate(
  col: PhoneCardColumnLike,
  objectFields: Record<string, any> | undefined,
): boolean {
  if (col.type === 'date' || col.type === 'datetime') return true;
  if (col.type !== 'formula' && col.type !== 'summary') return false;
  const def = objectFields?.[col.accessorKey];
  if (def?.type !== col.type) return false;
  const valueType = resolveFormulaValueType(def, null);
  return valueType === 'date' || valueType === 'datetime';
}

/**
 * Whether a subtitle part draws a checkbox or a switch: a `boolean` or
 * `toggle` column. Under its table header the control needs no other name; on
 * a card it says nothing without its field's label (objectstack#43428).
 */
export function phoneCardPartIsBoolean(col: PhoneCardColumnLike): boolean {
  return col.type === 'boolean' || col.type === 'toggle';
}

/**
 * The field a percent part is drawn with on the card: the field's own
 * definition with `percentDisplay: 'plain'`, handed to `PercentCellRenderer`,
 * so the card prints the percentage the table prints (same formatter, same
 * `scale` and storage) and never the table's progress bar, which is a cell
 * widget and has no place in a line of text. That is a column whose cell
 * draws through the percent renderer (a `percent` or `progress` field, or a
 * text field a `format` promotes), and a formula or summary whose value draws
 * as a percent, handed over as `percent` the way the formula cell hands it.
 * A column that presents the field as another type keeps its own cell, and
 * so does any other part: the answer is `undefined`.
 */
export function phoneCardPlainPercentField(
  col: PhoneCardColumnLike,
  objectFields: Record<string, any> | undefined,
): Record<string, unknown> | undefined {
  const def = objectFields?.[col.accessorKey];
  if (!def || typeof def !== 'object' || def.type !== col.type) return undefined;
  const { rendererType } = resolveGridCellRendering(def);
  if (rendererType === 'percent' || rendererType === 'progress') return { ...def, percentDisplay: 'plain' };
  if ((def.type === 'formula' || def.type === 'summary') && resolveFormulaValueType(def, 0) === 'percent') {
    return { ...def, type: 'percent', percentDisplay: 'plain' };
  }
  return undefined;
}

/**
 * A percent part's face for one row: its plain percentage, and whether the
 * value is zero (a spread card leaves a zero out of the narrow line and draws
 * a grey dash in its wide column). `undefined` for a part that is not a
 * percent, which draws through its column's cell.
 */
export function phoneCardPercentPart(
  col: PhoneCardColumnLike,
  value: unknown,
  objectFields: Record<string, any> | undefined,
): { value: React.ReactNode; zero: boolean } | undefined {
  const field = phoneCardPlainPercentField(col, objectFields);
  if (field === undefined) return undefined;
  const zero = typeof value === 'number'
    ? value === 0
    : typeof value === 'string' && value.trim() !== '' && Number(value) === 0;
  return { value: <PercentCellRenderer value={value} field={field as never} />, zero };
}

/** One part of the subtitle line. */
export interface PhoneCardSubtitlePart {
  key: string;
  /** The field label drawn before the value, if any. */
  label?: string;
  /**
   * The field label a spread card draws above the value in its wide column
   * only, for a part the narrow line leaves unlabelled (a text, select
   * or lookup part). Ignored when `label` is set, and on a card that does not
   * spread.
   */
  columnLabel?: string;
  /** The value as its cell draws it. */
  value: React.ReactNode;
  /** A number: never cut. */
  numeric: boolean;
  /**
   * A checkbox or a switch: `label` stands on its line, right before the
   * control, and is hidden from assistive technology, which reads the same
   * label as the control's own name.
   */
  boolean?: boolean;
  /**
   * A date, or a date and time: never cut. Where the line is too narrow for
   * `label` and value together, the value moves under the label.
   */
  date?: boolean;
  /**
   * A zero percent. On a spread card it is left out of the narrow line and
   * drawn as a grey dash in its wide column; a card that does not spread
   * draws it as any other value.
   */
  zero?: boolean;
  /**
   * The row has no value for this part. A spread card keeps it as a slot so
   * stacked cards keep one column count: left out of the narrow line, a grey
   * dash in its wide column. A card that does not spread leaves it out.
   */
  empty?: boolean;
}

/**
 * A text or lookup part: cut only when it alone is wider than the card, and
 * then it still carries its full text as `title` and `aria-label`, read from
 * what the cell draws (kept current as an async cell resolves).
 */
function TextPart({ children, className }: { children: React.ReactNode; className?: string }) {
  const ref = React.useRef<HTMLSpanElement>(null);
  React.useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const sync = () => {
      const text = (el.textContent ?? '').trim();
      if (text === '') {
        el.removeAttribute('title');
        el.removeAttribute('aria-label');
        return;
      }
      if (el.getAttribute('title') !== text) el.setAttribute('title', text);
      if (el.getAttribute('aria-label') !== text) el.setAttribute('aria-label', text);
    };
    sync();
    if (typeof MutationObserver === 'undefined') return undefined;
    const observer = new MutationObserver(sync);
    observer.observe(el, { childList: true, characterData: true, subtree: true });
    return () => observer.disconnect();
  }, []);
  return (
    <span ref={ref} data-testid="grid-card-subtitle-part" data-part-kind="text" className={cn('min-w-0 truncate', className)}>
      {children}
    </span>
  );
}

/**
 * The grey dash a spread card draws in a wide column with nothing to show (a
 * zero percent, an empty value). The dash itself is hidden from assistive
 * technology, which reads `emptyLabel` in its place.
 */
function PhoneCardDash({ testId, emptyLabel }: { testId: string; emptyLabel?: string }) {
  return (
    <span data-testid={testId}>
      <span aria-hidden="true">—</span>
      {emptyLabel !== undefined && emptyLabel !== '' && <span className="sr-only">{emptyLabel}</span>}
    </span>
  );
}

/**
 * The field label a card draws before a checkbox or a switch. The control
 * already carries the label as its accessible name, so this copy is for the
 * eye only.
 */
export function PhoneCardBooleanLabel({ children, className }: { children?: React.ReactNode; className?: string }) {
  if (children === undefined || children === null || children === '') return null;
  return (
    <span aria-hidden="true" data-testid="grid-card-boolean-label" className={cn('min-w-0 truncate', className)}>
      {children}
    </span>
  );
}

/**
 * The subtitle line. Its parts WRAP onto further lines rather than sharing
 * one ellipsised line. A numeric part keeps its label and value together and
 * is never cut. Each part after the first leads with its ` · ` separator; the
 * line is shifted left by one separator width and clipped, so a separator
 * that starts a wrapped line is hidden.
 *
 * `spread` (a card that follows `highlightFields`, objectstack#39024): on a
 * card at least `@xl` wide the parts become equal columns, each label a
 * small grey line above its value, and the separators go. A part the narrow
 * line leaves unlabelled gets its `columnLabel` in the wide column only, and
 * a part with no label at all keeps an empty label row, so the values share
 * one baseline. A zero percent and an empty value are left out of the narrow
 * line and drawn as a grey dash in their column: every card of the list keeps
 * the same columns. A narrow line's label is the same element at both widths,
 * so the narrow line reads as it does on a card that does not spread.
 */
export function PhoneCardSubtitle({
  parts,
  spread = false,
  emptyLabel,
}: {
  parts: readonly PhoneCardSubtitlePart[];
  spread?: boolean;
  /** The accessible name of a wide column's grey dash. */
  emptyLabel?: string;
}) {
  const shown = spread ? parts : parts.filter((part) => part.empty !== true);
  if (shown.length === 0) return null;
  return (
    <div
      data-testid="grid-card-subtitle"
      // A link a cell draws (an email, a web address) has the size of the line
      // it stands in, not a link button's own (objectstack#39768).
      className={cn('mt-0.5 min-w-0 overflow-hidden text-xs text-muted-foreground [&_a]:rounded-none [&_a]:text-[length:inherit] [&_a]:leading-[inherit]', spread && '@xl:mt-1 @xl:flex-1')}
    >
      <div
        className={cn(
          '-ms-3 flex flex-wrap items-center gap-y-0.5',
          spread && '@xl:ms-0 @xl:grid @xl:auto-cols-fr @xl:grid-flow-col @xl:items-end @xl:gap-x-4',
        )}
      >
        {shown.map((part, i) => {
          const zero = spread && part.zero === true;
          const empty = spread && part.empty === true;
          const dash = zero || empty;
          const value = dash
            ? <PhoneCardDash testId={empty ? 'grid-card-subtitle-empty' : 'grid-card-subtitle-zero'} emptyLabel={emptyLabel} />
            : part.value;
          const label = part.label !== undefined && (
            <span
              data-testid="grid-card-subtitle-label"
              className={spread ? '@xl:block @xl:truncate @xl:text-xs @xl:text-muted-foreground' : undefined}
            >
              {part.label}{' '}
            </span>
          );
          // A spread card's column label for a part the narrow line leaves
          // unlabelled: shown wide only, and outside the part, so a text part's
          // full-text `title` stays its value.
          const columnLabel = spread && part.label === undefined && (
            part.columnLabel !== undefined && part.columnLabel !== '' ? (
              <span
                data-testid="grid-card-subtitle-column-label"
                className="hidden @xl:block @xl:truncate @xl:text-xs @xl:text-muted-foreground"
              >
                {part.columnLabel}
              </span>
            ) : (
              <span aria-hidden="true" className="hidden @xl:block @xl:h-4" />
            )
          );
          return (
            <span
              key={part.key}
              data-zero-percent={zero || undefined}
              data-empty-value={empty || undefined}
              className={cn(
                'flex min-w-0 max-w-full items-center',
                part.numeric && 'shrink-0',
                spread && '@xl:flex-col @xl:items-stretch',
                dash && 'hidden @xl:flex',
              )}
            >
              <span className={cn('w-3 shrink-0 whitespace-pre text-center', spread && '@xl:hidden')}>{i > 0 ? ' · ' : ''}</span>
              {columnLabel}
              {dash ? (
                <span
                  data-testid="grid-card-subtitle-part"
                  data-part-kind={part.numeric ? 'numeric' : 'text'}
                  className="whitespace-nowrap text-muted-foreground @xl:text-sm"
                >
                  {label}
                  {value}
                </span>
              ) : part.numeric ? (
                <span
                  data-testid="grid-card-subtitle-part"
                  data-part-kind="numeric"
                  className={cn('whitespace-nowrap', spread && '@xl:text-sm @xl:text-foreground @xl:tabular-nums @xl:**:font-normal')}
                >
                  {label}
                  {value}
                </span>
              ) : part.date ? (
                <span
                  data-testid="grid-card-subtitle-part"
                  data-part-kind="date"
                  className={cn('flex min-w-0 max-w-full flex-wrap items-baseline gap-x-1', spread && '@xl:block @xl:text-sm @xl:text-foreground')}
                >
                  {part.label !== undefined && (
                    <span
                      data-testid="grid-card-subtitle-label"
                      className={cn('min-w-0 max-w-full truncate', spread && '@xl:block @xl:text-xs @xl:text-muted-foreground')}
                    >
                      {part.label}{' '}
                    </span>
                  )}
                  {/* A date and time cell sets its own size and keeps one line; here it has
                      the line's size, and the time goes under the date before either is cut. */}
                  <span className="min-w-0 max-w-full **:text-[length:inherit] **:leading-[inherit] *:whitespace-normal [&>*>*]:ms-0 [&>*>*]:whitespace-nowrap">{value}</span>
                </span>
              ) : part.boolean ? (
                <span
                  data-testid="grid-card-subtitle-part"
                  data-part-kind="boolean"
                  className={cn('inline-flex min-w-0 max-w-full items-center gap-1', spread && '@xl:block')}
                >
                  <PhoneCardBooleanLabel className={spread ? '@xl:block' : undefined}>{part.label}</PhoneCardBooleanLabel>
                  {value}
                </span>
              ) : (
                <TextPart className={spread ? '@xl:text-sm @xl:text-foreground' : undefined}>
                  {label}
                  {value}
                </TextPart>
              )}
            </span>
          );
        })}
      </div>
    </div>
  );
}

/**
 * The card's figures: the subtitle, then the amount line (the status chip at
 * its left, the amount whole at its right edge). A card that does not spread
 * draws exactly those two, one under the other.
 *
 * `spread` (objectstack#39024): the two sit on one row once the card box is
 * `@xl` wide, the subtitle's columns filling the width and the amount the
 * last column, right-aligned and bold under its field label, at one shared
 * minimum width so stacked cards line up. A row whose amount is empty, in a
 * list that has an amount column (`amountSlot`), draws a grey dash in that
 * column, so it keeps the same columns as its neighbours. On a narrow card
 * the label and the dash are hidden and the amount line keeps its own line.
 *
 * `amountIsWord` (objectstack#45528): the amount is empty and its field has a
 * word for that ("Unlimited"). A figure names itself, a word alone does not, so
 * the narrow line draws the field's label before it, and neither is bold.
 */
export function PhoneCardFigures({
  subtitle,
  status,
  amount,
  amountLabel,
  amountIsWord = false,
  amountSlot = false,
  emptyLabel,
  spread = false,
}: {
  subtitle: React.ReactNode;
  /** The status chip, when the amount line carries it. */
  status?: React.ReactNode;
  /** The amount as its cell draws it, when the row has one. */
  amount?: React.ReactNode;
  /** The amount field's label, drawn above it on a wide spread card. */
  amountLabel?: string;
  /** The amount is its field's word for an empty value, not a figure. */
  amountIsWord?: boolean;
  /** The list has an amount column: a spread card keeps it for an empty amount. */
  amountSlot?: boolean;
  /** The accessible name of the empty amount's grey dash. */
  emptyLabel?: string;
  spread?: boolean;
}) {
  const hasAmount = amount !== undefined && amount !== null;
  const hasStatus = status !== undefined && status !== null && status !== false;
  const emptyAmountColumn = spread && amountSlot && !hasAmount;
  const amountClass = cn('shrink-0 whitespace-nowrap text-sm tabular-nums', !amountIsWord && 'font-semibold');
  const wordLabel = amountIsWord && amountLabel !== undefined && (
    <span data-testid="grid-card-amount-word-label" className={cn('text-xs text-muted-foreground', spread && '@xl:hidden')}>
      {amountLabel}{' '}
    </span>
  );
  const amountColumn = (body: React.ReactNode) => (
    <div
      data-testid="grid-card-amount-column"
      className={cn('ms-auto flex shrink-0 flex-col items-end @xl:min-w-28', !hasAmount && 'hidden @xl:flex')}
    >
      {amountLabel !== undefined && (
        <span data-testid="grid-card-amount-label" className="hidden text-xs text-muted-foreground @xl:block">
          {amountLabel}
        </span>
      )}
      {body}
    </div>
  );
  const amountLine = (hasStatus || hasAmount || emptyAmountColumn) && (
    <div
      data-testid="grid-card-amount-line"
      className={cn(
        'mt-1 flex min-w-0 items-center gap-2',
        spread && '@xl:mt-0 @xl:shrink-0 @xl:items-end',
        !hasStatus && !hasAmount && 'hidden @xl:flex',
      )}
    >
      {hasStatus && status}
      {hasAmount && (spread ? (
        amountColumn(
          /* Bold through the cell's own weight (a currency cell draws medium). */
          <div data-testid="grid-card-amount" className={cn(amountClass, !amountIsWord && '**:font-semibold')}>{wordLabel}{amount}</div>,
        )
      ) : (
        <div data-testid="grid-card-amount" className={cn('ms-auto', amountClass)}>{wordLabel}{amount}</div>
      ))}
      {emptyAmountColumn && amountColumn(
        <div data-testid="grid-card-amount-empty" className="whitespace-nowrap text-sm text-muted-foreground">
          <PhoneCardDash testId="grid-card-subtitle-empty" emptyLabel={emptyLabel} />
        </div>,
      )}
    </div>
  );
  if (!spread) {
    return (
      <>
        {subtitle}
        {amountLine}
      </>
    );
  }
  return (
    <div data-testid="grid-card-figures" className="@xl:flex @xl:items-end @xl:gap-4">
      {subtitle}
      {amountLine}
    </div>
  );
}
