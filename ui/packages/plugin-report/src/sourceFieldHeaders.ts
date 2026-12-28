// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * sourceFieldHeaders — a dataset member with no label of its own heads its
 * report column with the label of the object field it reads (objectstack#39427).
 *
 * The analytics answer labels a column with the member's authored `label` and
 * leaves `fields[].label` unset when there is none, so the header fell back to
 * the machine name (`jinji_chengdu`) or, for a measure, to the built-in
 * aggregate word (`Sum`). A business reader then sees neither the field's name
 * (紧急程度) nor anything that says what was summed (预估费用).
 *
 * This is a DISPLAY default, decided where a header is drawn: nothing is
 * written into the dataset, and the order a header resolves in is
 *
 *   1. the member's authored label (the server's `fields[].label`) — unchanged;
 *   2. the source field's label, through the field-label bundle convention
 *      (`fieldLabel(object, field, metadataLabel)`), for a member that names
 *      a field of the dataset's BASE object;
 *   3. everything `buildDatasetFieldHelpers` already did — the built-in
 *      aggregate word for a row `count`, then the member name.
 *
 * A member-name bundle entry still wins over 2, exactly as it wins over 3.
 * A member over a `relationship.field` path, a derived measure and a row
 * `count` name no base-object field, so they keep 3.
 *
 * The reads (the dataset definition for each member's `field`, then the base
 * object for its labels) are issued only when a column this surface draws
 * arrives with no label: a report whose members are all labelled reads nothing
 * more than before. Best-effort: a failed read leaves every header as it was.
 */

import * as React from 'react';
import { SchemaRendererContext } from '@object-ui/react';
import { pickLocalized, useObjectTranslation, useSafeFieldLabel } from '@object-ui/i18n';
import type { DatasetResultField } from '@object-ui/core';

type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;

/** What the two reads resolved, kept locale-free: member → its base-object field and that field's raw label. */
interface SourceFieldRead {
  key: string;
  object: string;
  /** member name → { field, label as served (string or locale map) } */
  members: Record<string, { field: string; label: unknown }>;
}

function unwrap(doc: unknown): Record<string, unknown> | null {
  const d = doc as { item?: unknown; data?: unknown } | null;
  const inner = d?.item ?? d?.data ?? d;
  return inner && typeof inner === 'object' && !Array.isArray(inner) ? (inner as Record<string, unknown>) : null;
}

/** One metadata document, through the host's authenticated fetch when it hands one. Rejects on a refusal. */
async function readMetaDocument(apiFetch: Fetcher | undefined, url: string): Promise<Record<string, unknown> | null> {
  const doFetch: Fetcher = apiFetch ?? ((input, init) => fetch(input, init));
  const res = await doFetch(url, { headers: { accept: 'application/json' }, credentials: 'include' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return unwrap(await res.json());
}

/**
 * The dataset's definition, read as the report's own package reads it
 * (`?callerPackage=`, ADR-0150 D3): the same dataset the report's queries
 * resolve. Rejects on a refusal.
 */
export function readDatasetDocument(
  apiFetch: Fetcher | undefined,
  dataset: string,
  callerPackage?: string,
): Promise<Record<string, unknown> | null> {
  const query = callerPackage ? `?${new URLSearchParams({ callerPackage })}` : '';
  return readMetaDocument(apiFetch, `/api/v1/meta/dataset/${encodeURIComponent(dataset)}${query}`);
}

/** An object document's field definition by name — `fields` is a record or a list. */
export function fieldDef(objectDoc: Record<string, unknown>, name: string): Record<string, unknown> | undefined {
  const fields = objectDoc.fields;
  if (Array.isArray(fields)) {
    return fields.find((f) => f && typeof f === 'object' && (f as { name?: unknown }).name === name) as
      | Record<string, unknown>
      | undefined;
  }
  if (fields && typeof fields === 'object') {
    const def = (fields as Record<string, unknown>)[name];
    return def && typeof def === 'object' ? (def as Record<string, unknown>) : undefined;
  }
  return undefined;
}

/**
 * Join a dataset definition and its base object's document into
 * `member → { field, label }` for the members that declare no label and read
 * a base-object field that carries one. Pure — exported for the unit pins.
 */
export function sourceFieldMembers(
  datasetDoc: Record<string, unknown>,
  objectDoc: Record<string, unknown>,
): Record<string, { field: string; label: unknown }> {
  const out: Record<string, { field: string; label: unknown }> = {};
  for (const key of ['dimensions', 'measures'] as const) {
    const members = Array.isArray(datasetDoc[key]) ? (datasetDoc[key] as Array<Record<string, unknown>>) : [];
    for (const m of members) {
      if (!m || typeof m.name !== 'string' || !m.name) continue;
      if (m.label != null && m.label !== '') continue;
      if (typeof m.field !== 'string' || !m.field || m.field.includes('.')) continue;
      const def = fieldDef(objectDoc, m.field);
      if (def?.label == null || def.label === '') continue;
      out[m.name] = { field: m.field, label: def.label };
    }
  }
  return out;
}

/**
 * `member → header text` for the members of `columns` the answer left
 * unlabelled and that read a labelled base-object field; null while nothing
 * applies or before the reads land.
 *
 * @param dataset the dataset the selection queries
 * @param fields the answer's `fields` (the server-resolved labels)
 * @param columns the member names this surface heads
 * @param callerPackage the report's served package (`?callerPackage=`, ADR-0150 D3)
 */
export function useSourceFieldHeaders(
  dataset: string,
  fields: DatasetResultField[] | undefined,
  columns: readonly string[],
  callerPackage?: string,
): Readonly<Record<string, string>> | null {
  const context = React.useContext(SchemaRendererContext);
  const apiFetch = context?.apiFetch as Fetcher | undefined;
  const dataSource = context?.dataSource as { getObjectSchema?: (name: string) => Promise<unknown> } | undefined;
  const { fieldLabel } = useSafeFieldLabel();
  const { language } = useObjectTranslation();

  const labelled = new Map((fields ?? []).map((f) => [f.name, f.label] as const));
  // Only a column the answer lists with no label is a candidate; an answer
  // that has not landed lists none.
  const needsRead = !!dataset && columns.some((c) => labelled.has(c) && (labelled.get(c) == null || labelled.get(c) === ''));
  const readKey = `${callerPackage ?? ''}|${dataset}`;
  const [read, setRead] = React.useState<SourceFieldRead | null>(null);

  React.useEffect(() => {
    if (!needsRead) return;
    if (read?.key === readKey) return;
    let cancelled = false;
    (async () => {
      try {
        const datasetDoc = await readDatasetDocument(apiFetch, dataset, callerPackage);
        const object = typeof datasetDoc?.object === 'string' ? datasetDoc.object : '';
        if (!datasetDoc || !object) return;
        // The data source's `getObjectSchema` when it answers one (its
        // metadata cache joins the read the dimension labels already made),
        // else the raw read.
        const objectDoc = typeof dataSource?.getObjectSchema === 'function'
          ? unwrap(await dataSource.getObjectSchema(object))
          : await readMetaDocument(apiFetch, `/api/v1/meta/object/${encodeURIComponent(object)}`);
        if (!objectDoc || cancelled) return;
        setRead({ key: readKey, object, members: sourceFieldMembers(datasetDoc, objectDoc) });
      } catch {
        // Best-effort: the headers stay as the answer labelled them.
      }
    })();
    return () => {
      cancelled = true;
    };
    // `read` is deliberately absent: it is the effect's own output, and the
    // key check above is what stops a second read of the same dataset.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needsRead, readKey, dataset, callerPackage, apiFetch, dataSource]);

  if (!read || read.key !== readKey) return null;
  const out: Record<string, string> = {};
  for (const c of columns) {
    const hit = read.members[c];
    if (!hit || !(labelled.has(c) && (labelled.get(c) == null || labelled.get(c) === ''))) continue;
    const text = pickLocalized(hit.label, language);
    if (!text) continue;
    out[c] = fieldLabel(read.object, hit.field, text);
  }
  return Object.keys(out).length > 0 ? out : null;
}

/**
 * `buildDatasetFieldHelpers`' pair with {@link useSourceFieldHeaders}' texts
 * slotted in at step 2 of the order in the file header: a member-name bundle
 * entry (`fieldLabel(object, member, …)`) still wins.
 */
export function withSourceFieldHeaders<H extends { headerLabel: (name: string) => string }>(
  helpers: H,
  headers: Readonly<Record<string, string>> | null,
  object: string | undefined,
  fieldLabel: (objectName: string, fieldName: string, fallback: string) => string,
): H {
  if (!headers) return helpers;
  const base = helpers.headerLabel;
  return {
    ...helpers,
    headerLabel: (name: string) => {
      const text = headers[name];
      if (text === undefined) return base(name);
      return object ? fieldLabel(object, name, text) : text;
    },
  };
}
