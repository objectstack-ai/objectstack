/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The phone card's face rules that `ObjectGrid`'s card renderer calls
 * (objectstack#40193): which field a host may title the card by, and how the
 * subtitle line lays out its parts so every value stays readable at phone
 * width. A card that follows `highlightFields` also SPREADS on a wide box
 * (objectstack#39024): at the card's own `@lg` container width its parts
 * become columns, label above value, and the amount is the last column.
 */
import * as React from 'react';
import { cn } from '@object-ui/components';
import { PercentCellRenderer, resolveFormulaValueType } from '@object-ui/fields';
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
  /** The value as its cell draws it. */
  value: React.ReactNode;
  /** A number: never cut. */
  numeric: boolean;
  /**
   * A zero percent. On a spread card it is left out of the narrow line and
   * drawn as a grey dash in its wide column; a card that does not spread
   * draws it as any other value.
   */
  zero?: boolean;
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
 * The subtitle line. Its parts WRAP onto further lines rather than sharing
 * one ellipsised line. A numeric part keeps its label and value together and
 * is never cut. Each part after the first leads with its ` · ` separator; the
 * line is shifted left by one separator width and clipped, so a separator
 * that starts a wrapped line is hidden.
 *
 * `spread` (a card that follows `highlightFields`, objectstack#39024): on a
 * card box at least `@lg` wide the parts become equal columns, each label a
 * small grey line above its value, and the separators go. A part with no
 * label keeps an empty label row so the values share one baseline. A zero
 * percent is left out of the narrow line and drawn as a grey dash in its
 * column. The label is the same element at both widths, so the subtitle's
 * text is the narrow line's text either way.
 */
export function PhoneCardSubtitle({ parts, spread = false }: { parts: readonly PhoneCardSubtitlePart[]; spread?: boolean }) {
  if (parts.length === 0) return null;
  return (
    <div
      data-testid="grid-card-subtitle"
      className={cn('mt-0.5 min-w-0 overflow-hidden text-xs text-muted-foreground', spread && '@lg:mt-1 @lg:flex-1')}
    >
      <div
        className={cn(
          '-ml-3 flex flex-wrap items-center gap-y-0.5',
          spread && '@lg:ml-0 @lg:grid @lg:auto-cols-fr @lg:grid-flow-col @lg:items-end @lg:gap-x-4',
        )}
      >
        {parts.map((part, i) => {
          const zero = spread && part.zero === true;
          const value = zero ? <span data-testid="grid-card-subtitle-zero">—</span> : part.value;
          const content = (
            <>
              {part.label !== undefined ? (
                <span
                  data-testid="grid-card-subtitle-label"
                  className={spread ? '@lg:block @lg:truncate @lg:text-xs @lg:text-muted-foreground' : undefined}
                >
                  {part.label}{' '}
                </span>
              ) : (
                spread && <span aria-hidden="true" className="hidden @lg:block @lg:h-4" />
              )}
              {value}
            </>
          );
          return (
            <span
              key={part.key}
              data-zero-percent={zero || undefined}
              className={cn(
                'flex min-w-0 max-w-full items-center',
                part.numeric && 'shrink-0',
                zero && 'hidden @lg:flex',
              )}
            >
              <span className={cn('w-3 shrink-0 whitespace-pre text-center', spread && '@lg:hidden')}>{i > 0 ? ' · ' : ''}</span>
              {part.numeric ? (
                <span
                  data-testid="grid-card-subtitle-part"
                  data-part-kind="numeric"
                  className={cn('whitespace-nowrap', spread && (zero ? 'text-muted-foreground @lg:text-sm' : '@lg:text-sm @lg:text-foreground'))}
                >
                  {content}
                </span>
              ) : (
                <TextPart className={spread ? '@lg:text-sm @lg:text-foreground' : undefined}>{content}</TextPart>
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
 * `@lg` wide, the subtitle's columns filling the width and the amount the
 * last column, right-aligned and bold under its field label. On a narrow card
 * the label is hidden and the amount line keeps its own line.
 */
export function PhoneCardFigures({
  subtitle,
  status,
  amount,
  amountLabel,
  spread = false,
}: {
  subtitle: React.ReactNode;
  /** The status chip, when the amount line carries it. */
  status?: React.ReactNode;
  /** The amount as its cell draws it, when the row has one. */
  amount?: React.ReactNode;
  /** The amount field's label, drawn above it on a wide spread card. */
  amountLabel?: string;
  spread?: boolean;
}) {
  const hasAmount = amount !== undefined && amount !== null;
  const hasStatus = status !== undefined && status !== null && status !== false;
  const amountClass = 'shrink-0 whitespace-nowrap text-sm font-semibold tabular-nums';
  const amountLine = (hasStatus || hasAmount) && (
    <div
      data-testid="grid-card-amount-line"
      className={cn('mt-1 flex min-w-0 items-center gap-2', spread && '@lg:mt-0 @lg:shrink-0 @lg:items-end')}
    >
      {hasStatus && status}
      {hasAmount && (spread ? (
        <div data-testid="grid-card-amount-column" className="ml-auto flex shrink-0 flex-col items-end">
          {amountLabel !== undefined && (
            <span data-testid="grid-card-amount-label" className="hidden text-xs text-muted-foreground @lg:block">
              {amountLabel}
            </span>
          )}
          {/* Bold through the cell's own weight (a currency cell draws medium). */}
          <div data-testid="grid-card-amount" className={cn(amountClass, '**:font-semibold')}>{amount}</div>
        </div>
      ) : (
        <div data-testid="grid-card-amount" className={cn('ml-auto', amountClass)}>{amount}</div>
      ))}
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
    <div data-testid="grid-card-figures" className="@lg:flex @lg:items-end @lg:gap-4">
      {subtitle}
      {amountLine}
    </div>
  );
}
