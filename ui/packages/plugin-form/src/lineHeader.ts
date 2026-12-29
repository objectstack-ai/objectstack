/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The header a line's pickers read (objectstack#45389): a `lookupFilters`
 * `{ $record }` path through the line's relationship to its parent reads the
 * header as the user has it, unsaved values included, on a saved line and on
 * one not saved yet.
 *
 * Every host that edits lines under a header hands it over here: the entry
 * form's grids and its row editor, the record page's body table and
 * `record:line_items`. The rule itself is the picker's (`withLineHeader` in
 * `@object-ui/fields`); this module only says which record is the header.
 */
import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { headerFieldsRead, withLineHeader, type LineHeader, type LinePickHost, type OpenLinePicks } from '@object-ui/fields';

/**
 * `defs` (a grid's columns, or a line form's fields) with the header they are
 * edited under. A form field is read by its widget off the metadata under
 * `field`, so that face gets the header too. An entry that reads no header is
 * returned as it is.
 */
export function underLineHeader<T extends object>(defs: T[], header: LineHeader | undefined): T[];
export function underLineHeader<T extends object>(defs: T[] | undefined, header: LineHeader | undefined): T[] | undefined;
export function underLineHeader<T extends object>(defs: T[] | undefined, header: LineHeader | undefined): T[] | undefined {
  if (!defs || !header) return defs;
  return defs.map((def) => {
    const outer = withLineHeader(def, header);
    const face = (def as { field?: unknown }).field;
    if (!face || typeof face !== 'object') return outer;
    const field = withLineHeader(face, header);
    return field === face ? outer : { ...outer, field };
  });
}

/**
 * What the host of an `ObjectForm` that edits one line hands it, never metadata:
 * the header the line is entered under, the id its form takes, so buttons
 * outside the form can submit it, the picks of the line, so one made in the
 * form fills what one in the grid fills (objectstack#46308), and the line as
 * stored. The form reads no record of its own, so without the last it judged a
 * saved line as a new one, which no lock holds on (objectstack#46430).
 */
export interface LineHeaderHandoff {
  formId?: string;
  lineHeader?: LineHeader;
  storedLine?: Record<string, unknown>;
  linePicks?: { readonly line: OpenLinePicks; readonly host: LinePickHost };
}

/** What {@link useHeldHeader} reads: a header its host keeps outside React state. */
export interface HeldHeader {
  /** The record as read, or the one a create form opened with. */
  record: Record<string, unknown>;
  /** The header form's own values over it; `null` until the form has reported. */
  values: Record<string, unknown> | null;
  listeners: Set<(landed: 'record' | 'objectFields' | 'values') => void>;
}

/** The lookups one collection's lines are entered in, and their relationship to the header. */
export interface LineLookups {
  relationshipField: string | undefined;
  defs: Iterable<unknown>;
}

/** `read()` off a header its host keeps outside React state: the caller renders again when the answer changes. */
export function useHeldValue(held: HeldHeader, read: () => string): string {
  const subscribe = useCallback((changed: () => void) => {
    held.listeners.add(changed);
    return () => { held.listeners.delete(changed); };
  }, [held]);
  return useSyncExternalStore(subscribe, read, read);
}

/**
 * The header record as the user has it, narrowed to its id and the fields the
 * lookups of `lines` read through their relationship to it: the caller renders
 * again when one of those changes, and not on any other header edit.
 * `undefined` when none is read.
 */
export function useHeldHeader(held: HeldHeader, lines: readonly LineLookups[]): Record<string, unknown> | undefined {
  const names = lines.flatMap(({ relationshipField, defs }) => (relationshipField ? headerFieldsRead(defs, relationshipField) : []));
  const snapshot = () => {
    if (names.length === 0) return '';
    const record = { ...held.record, ...held.values };
    return JSON.stringify(Object.fromEntries(
      ['id', ...names].filter((name) => name in record).map((name) => [name, record[name] ?? null]),
    ));
  };
  const content = useHeldValue(held, snapshot);
  return useMemo(() => (content ? (JSON.parse(content) as Record<string, unknown>) : undefined), [content]);
}
