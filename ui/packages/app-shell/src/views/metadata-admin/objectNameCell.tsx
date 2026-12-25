// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The Object cell of the action, dataset, sharing rule and view lists: the
 * bound object by its label, the way the report list names its dataset
 * (`./datasetNameCell.tsx`).
 *
 * The columns are the spec's (`METADATA_LIST_REGISTRY`), and each of these
 * types stores its object by machine name, so the cells read `bao_xiu`
 * where the object list, one click away, reads the object's label. The lists hold no
 * object catalog, so this cell reads one: the draft-overlaid object list
 * (`client.list('object')`, as the object pickers read it), each label resolved
 * in the reader's language.
 *
 * ## One read per list
 *
 * Every row's cell mounts in the same commit, so the read is shared while it is
 * IN FLIGHT ({@link readObjectDocs}): the rows of one list send one request.
 * Nothing is kept once it settles — a list drawn later reads the catalog again,
 * so an object relabelled in between shows its new label.
 *
 * The label stands alone, with no machine name on its tooltip
 * (objectstack#45396): the object's own page has it. An object the catalog does
 * not hold (deleted, or not readable here), and the cell before the read lands,
 * show the machine name, never a blank.
 */

import * as React from 'react';
import { resolveI18nLabel } from '@objectstack/spec/browser-safe';
import type { I18nLabel } from '@objectstack/spec/ui';
import { useMetadataClient } from './useMetadata.js';
import { useMetadataLocale } from './i18n.js';
import { renderListCell } from './servedListColumns.js';

type MetadataClient = ReturnType<typeof useMetadataClient>;
type Docs = Array<Record<string, unknown>>;

const inFlight = new WeakMap<MetadataClient, Promise<Docs>>();

/** The object documents, one request for every caller while it is in flight. */
export function readObjectDocs(client: MetadataClient): Promise<Docs> {
  const pending = inFlight.get(client);
  if (pending) return pending;
  const read = client
    .withPreviewDrafts(true)
    .list<Record<string, unknown>>('object')
    .then((docs) => (Array.isArray(docs) ? docs : []))
    .finally(() => {
      inFlight.delete(client);
    });
  inFlight.set(client, read);
  return read;
}

/** A served object label in `locale`: a string, or a per-locale map; blank reads as none. */
function labelOf(value: unknown, locale: string): string | undefined {
  if (typeof value !== 'string' && (value === null || typeof value !== 'object' || Array.isArray(value))) {
    return undefined;
  }
  const text = resolveI18nLabel(value as I18nLabel, locale);
  return text && text.trim() ? text : undefined;
}

/** The object `name`, named by its label in the reader's language. */
export function ObjectNameCell({ name }: { name: string }) {
  const client = useMetadataClient();
  const locale = useMetadataLocale();
  const [docs, setDocs] = React.useState<Docs | null>(null);
  React.useEffect(() => {
    let cancelled = false;
    readObjectDocs(client)
      .then((read) => {
        if (!cancelled) setDocs(read);
      })
      // A failed read leaves the machine name, as before this cell read anything.
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [client]);
  const doc = docs?.find((d) => d?.name === name);
  const label = doc ? labelOf(doc.label, locale) : undefined;
  if (!label || label === name) return <>{name}</>;
  return <span>{label}</span>;
}

/** A cell holding an object's machine name; any other value draws as the column always drew it. */
export function ObjectValueCell({ value }: { value: unknown }) {
  return typeof value === 'string' && value ? <ObjectNameCell name={value} /> : <>{renderListCell(undefined, value)}</>;
}
