/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The one reading of the header under which a document's lines are entered: the
 * loaded record under the header form's own values, as a save of that form
 * would store it. The parent's hand lock, the line rules, the currencies, the
 * totals and the child's create condition all read it.
 *
 * ⛔ Never read off the header's controls: a control draws a value its own way
 * (a percent times 100, an unset yes/no as unticked, a date and time without
 * its zone), and a lookup has no named control at all. Read that way, typing in
 * one field changed what the others said (objectstack#45674).
 */
import { startTransition, useEffect, useRef, useState } from 'react';
import { percentScaleOf } from '@objectstack/spec/browser-safe';
import { percentDisplayValue } from '@object-ui/core';
import { isStoredAsNull, type BlankableSchema } from './insertBlanks';
import type { HeldHeader } from './lineHeader';

/** A header its host keeps outside React state, with its object's served definition once that has landed. */
export interface StoredHeader extends HeldHeader {
  objectSchema: unknown;
  /** A create form's header: no record is read for it. */
  isNew: boolean;
}

/**
 * The header as a save of the form would store it. A blank the form holds for a
 * field stored as null is that null, and so is one an insert stores as null. A
 * new record's field nobody filled is null too, as an insert stores it unless the
 * server numbers or owns it; one that declares a default and that the form does
 * not hold is left out, for the server fills it.
 */
export function headerAsStored({ record, values, objectSchema, isNew }: StoredHeader): Record<string, unknown> {
  const out = { ...record };
  if (isNew) {
    const fields = (objectSchema as { fields?: Record<string, { defaultValue?: unknown }> } | undefined)?.fields ?? {};
    for (const [name, field] of Object.entries(fields)) if (field?.defaultValue === undefined) out[name] ??= null;
  }
  for (const [name, value] of Object.entries(values ?? {})) {
    const blank = value === '' && (record[name] == null || isStoredAsNull(name, value, (objectSchema ?? {}) as BlankableSchema));
    out[name] = blank ? null : value;
  }
  return out;
}

const contentOf = (record: Record<string, unknown>): string => {
  try { return JSON.stringify(record); } catch { return String(Math.random()); }
};

/**
 * {@link headerAsStored}, live: the caller renders again when its content
 * changes, and only then. An edit reaches it in a transition, so the lines never
 * hold up a keystroke in the header; a landed record at once, so a locked
 * document does not open unlocked.
 */
export function useHeaderAsStored(held: StoredHeader): Record<string, unknown> {
  const [stored, setStored] = useState(() => headerAsStored(held));
  const contentRef = useRef<string | null>(null);
  contentRef.current ??= contentOf(stored);
  useEffect(() => {
    const read = (landed: 'record' | 'objectFields' | 'values') => {
      const next = headerAsStored(held);
      const content = contentOf(next);
      if (content === contentRef.current) return;
      contentRef.current = content;
      if (landed === 'values') startTransition(() => setStored(next));
      else setStored(next);
    };
    // What landed before this subscription, or a new header's opening.
    read('record');
    held.listeners.add(read);
    return () => { held.listeners.delete(read); };
  }, [held]);
  return stored;
}

/** The tax rate a header field holds, in percent: a percent field is read at its own stored scale. */
export function taxPercentOf(value: unknown, field: unknown): number {
  const rate = Number(value);
  if (!Number.isFinite(rate)) return 0;
  const scale = percentScaleOf(field as Parameters<typeof percentScaleOf>[0]);
  return scale ? percentDisplayValue(rate, scale) : rate;
}
