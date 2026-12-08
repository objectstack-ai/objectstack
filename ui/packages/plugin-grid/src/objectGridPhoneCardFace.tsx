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
 * width.
 */
import * as React from 'react';
import { cn } from '@object-ui/components';
import { resolveFormulaValueType } from '@object-ui/fields';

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

/** One part of the subtitle line. */
export interface PhoneCardSubtitlePart {
  key: string;
  /** The field label drawn before the value, if any. */
  label?: string;
  /** The value as its cell draws it. */
  value: React.ReactNode;
  /** A number: never cut. */
  numeric: boolean;
}

/**
 * A text or lookup part: cut only when it alone is wider than the card, and
 * then it still carries its full text as `title` and `aria-label`, read from
 * what the cell draws (kept current as an async cell resolves).
 */
function TextPart({ children }: { children: React.ReactNode }) {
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
    <span ref={ref} data-testid="grid-card-subtitle-part" data-part-kind="text" className="min-w-0 truncate">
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
 */
export function PhoneCardSubtitle({ parts }: { parts: readonly PhoneCardSubtitlePart[] }) {
  if (parts.length === 0) return null;
  return (
    <div data-testid="grid-card-subtitle" className="mt-0.5 min-w-0 overflow-hidden text-xs text-muted-foreground">
      <div className="-ml-3 flex flex-wrap items-center gap-y-0.5">
        {parts.map((part, i) => {
          const content = (
            <>
              {part.label !== undefined && <span data-testid="grid-card-subtitle-label">{part.label} </span>}
              {part.value}
            </>
          );
          return (
            <span key={part.key} className={cn('flex min-w-0 max-w-full items-center', part.numeric && 'shrink-0')}>
              <span className="w-3 shrink-0 whitespace-pre text-center">{i > 0 ? ' · ' : ''}</span>
              {part.numeric ? (
                <span data-testid="grid-card-subtitle-part" data-part-kind="numeric" className="whitespace-nowrap">
                  {content}
                </span>
              ) : (
                <TextPart>{content}</TextPart>
              )}
            </span>
          );
        })}
      </div>
    </div>
  );
}
