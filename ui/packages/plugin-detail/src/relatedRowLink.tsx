/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#46178 — which record a row of a related list leads to when the
 * list carries `recordLink: { recordId }`: the one the child's lookup
 * `recordId` names, in place of the row's own.
 *
 * A row leads there only when the reader may open that record, and the answer
 * comes from what the list has read already, never from a read per row: the
 * list asks the lookup expanded with its rows, and the server puts the related
 * record in its place only for a reader who may read it. A bare id (a caller's
 * own rows, a store that expands nothing) counts once the list's one name read
 * for all of them answered with that record. Everything else (no value, a
 * record withheld or deleted, no page for that object in this app) leaves the
 * row leading to its own record.
 */

import * as React from 'react';
import {
  RelatedRecordActionsProvider,
  useRelatedRecordActions,
  useSettledSchema,
  type RowRecordLink,
  type RowRecordLinkOf,
} from '@object-ui/react';
import { getRecordDisplayName, parentRelationshipFieldDef } from '@object-ui/core';
import type { RelatedListRecordLink } from '@objectstack/spec/data';
import { isMultiValueField, referenceTargetOf } from '@objectstack/spec/browser-safe';
import { resolveCellRendererType } from '@object-ui/fields';
import type { DataSource } from '@object-ui/types';

/**
 * Resolve one referenced record to the label its cell should show.
 *
 * Goes through the unified ADR-0079 resolver when the target object's schema
 * is available, so an object that declares its display name (e.g.
 * `nameField: 'label'`, whose `name` is the API name) resolves to the same
 * string the cell's own `useLookupName` fetch
 * shows — the two used to disagree, making the column flash from the display
 * name to the API name once this batch map landed (objectui#3330). Falls back
 * to the legacy hard-coded chain when no schema reached us or the resolver
 * bottoms out at its `Record #<id>` / `Untitled` floor.
 */
export function resolveRelatedLookupLabel(record: any, refSchema: any): string | undefined {
  const id = record?.id ?? record?._id;
  if (refSchema) {
    const resolved = getRecordDisplayName(refSchema, record);
    const isFloor =
      resolved === 'Untitled' || (id != null && resolved === `Record #${id}`);
    if (resolved && !isFloor) return resolved;
  }
  return (
    record?.full_name ||
    record?.fullname ||
    record?.display_name ||
    record?.name ||
    record?.subject ||
    record?.title ||
    record?.label ||
    record?.code ||
    record?.email ||
    (id != null ? String(id) : undefined)
  );
}

/**
 * The child field a list's rows lead by, when this list can use it: one
 * record's reference the reader may read and the block does not redact, and
 * never the relationship itself, whose record is the page's own. `undefined`
 * for a list with no `recordLink`.
 */
export function rowLinkFieldOf({ recordLink, fields, referenceField, redacted, readable }: {
  recordLink: RelatedListRecordLink | undefined;
  fields: unknown;
  referenceField: string | undefined;
  redacted: ReadonlySet<string>;
  readable: (field: string) => boolean;
}): string | undefined {
  const field = recordLink?.recordId;
  if (typeof field !== 'string' || field === '' || field === referenceField || redacted.has(field)) return undefined;
  const def = parentRelationshipFieldDef(fields as any, field);
  if (!def || isMultiValueField(def as any) || !referenceTargetOf(def) || !readable(field)) return undefined;
  return field;
}

/** Where each row leads; `undefined` for a list whose rows lead to themselves. */
export function useRelatedRowLink({ field, fields, fieldLabel, lookupLabels, dataSource }: {
  /** {@link rowLinkFieldOf}'s answer. */
  field: string | undefined;
  fields: unknown;
  /** The field's label in the reader's language. */
  fieldLabel: string;
  /** The names the list resolved for bare ids: field -> id -> name. */
  lookupLabels: Record<string, Record<string, string>>;
  dataSource: DataSource | undefined;
}): RowRecordLinkOf | undefined {
  const host = useRelatedRecordActions();
  const target = field === undefined ? undefined : referenceTargetOf(parentRelationshipFieldDef(fields as any, field));
  const { def: targetSchema } = useSettledSchema<any>(target ?? '', dataSource);
  const names = field === undefined ? undefined : lookupLabels[field];
  return React.useMemo(() => {
    if (field === undefined || target === undefined) return undefined;
    return (row: any): RowRecordLink | null => {
      const value = row?.[field];
      if (value === null || value === undefined || value === '' || Array.isArray(value)) return null;
      const expanded = typeof value === 'object';
      const recordId = expanded ? value.id ?? value._id : value;
      if (typeof recordId !== 'string' && typeof recordId !== 'number') return null;
      const label = expanded ? resolveRelatedLookupLabel(value, targetSchema) : names?.[String(recordId)];
      const href = label ? host?.recordHref?.(target, recordId) ?? null : null;
      if (!label || !href || !host?.openRecord) return null;
      return {
        field,
        objectName: target,
        recordId,
        label,
        hint: `${fieldLabel}: ${label}`,
        open: (event) => {
          if (event && (event.metaKey || event.ctrlKey || event.button === 1)) window.open(href, '_blank');
          else host.openRecord!(target, recordId);
        },
      };
    };
  }, [field, target, targetSchema, names, host, fieldLabel]);
}

/** Cells that draw their value as a link of its own: an address, a number to call, a file to fetch. */
const OWN_LINK_CELLS: ReadonlySet<string> = new Set(['email', 'url', 'phone', 'file', 'video', 'audio']);

/** Whether a field's cell is a link itself; inside the row's link its value is plain text, as in a grid's first column. */
export function drawsOwnLink(def: { type?: unknown; format?: unknown; widget?: unknown } | undefined): boolean {
  if (typeof def?.type !== 'string') return false;
  return OWN_LINK_CELLS.has(resolveCellRendererType(def as Parameters<typeof resolveCellRendererType>[0]) || def.type);
}

/**
 * The first column of a table that shows another field than the one its rows
 * lead by, as the link to that record: its `title` says which record it is.
 * The value inside draws no link of its own.
 */
export const RelatedRowLinkCell: React.FC<{ link: RowRecordLink; children: React.ReactNode }> = ({ link, children }) => {
  const host = useRelatedRecordActions();
  const href = host?.recordHref?.(link.objectName, link.recordId) ?? undefined;
  return (
    <a
      href={href}
      title={link.hint}
      data-testid="related-row-link"
      className="text-primary hover:underline focus-visible:underline focus-visible:outline-none"
      onClick={(event) => {
        // The row opens the same record: this press is the link's alone, and a
        // modifier press the browser's.
        event.stopPropagation();
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
        event.preventDefault();
        link.open();
      }}
    >
      <RelatedRecordActionsProvider value={{ ...(host as NonNullable<typeof host>), recordHref: undefined, openRecord: undefined, anticipateRecordOpen: undefined }}>
        {children}
      </RelatedRecordActionsProvider>
    </a>
  );
};
