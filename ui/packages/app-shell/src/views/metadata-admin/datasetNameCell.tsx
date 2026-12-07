// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The report list's 数据来源 cell: the bound dataset by the name its author gave
 * it, the way the report inspector shows it (objectstack#39710).
 *
 * The list's `dataset` column is the spec's (`METADATA_LIST_REGISTRY`), and a
 * report stores its dataset by machine name, so the cell read `bao_xiu_tongji`
 * where the inspector, one click away, read 「报修统计」. The list holds no
 * dataset catalog, so this cell reads one: the same catalog the inspector reads
 * (`client.list('dataset')`, draft-overlaid as in Studio), resolved by the same
 * rule (`toCatalogEntry`, the author's label in the reader's language).
 *
 * ## One read per list
 *
 * Every row's cell mounts in the same commit, so the read is shared while it is
 * IN FLIGHT ({@link readDatasetDocs}): the rows of one list send one request.
 * Nothing is kept once it settles — a list drawn later reads the catalog again,
 * so a dataset renamed in between shows its new name.
 *
 * The machine name stays on the cell's tooltip; a dataset the catalog does not
 * hold (deleted, or not readable here), and the cell before the read lands,
 * show the machine name, never a blank.
 */

import * as React from 'react';
import { useMetadataClient } from './useMetadata.js';
import { useMetadataLocale } from './i18n.js';
import { toCatalogEntry } from './previews/useDatasetCatalog.js';
import { renderListCell } from './servedListColumns.js';

type MetadataClient = ReturnType<typeof useMetadataClient>;
type Docs = Array<Record<string, unknown>>;

const inFlight = new WeakMap<MetadataClient, Promise<Docs>>();

/** The dataset documents, one request for every caller while it is in flight. */
export function readDatasetDocs(client: MetadataClient): Promise<Docs> {
  const pending = inFlight.get(client);
  if (pending) return pending;
  const read = client
    .withPreviewDrafts(true)
    .list<Record<string, unknown>>('dataset')
    .then((docs) => (Array.isArray(docs) ? docs : []))
    .finally(() => {
      inFlight.delete(client);
    });
  inFlight.set(client, read);
  return read;
}

/** The dataset `name`, named as its author labelled it in the reader's language. */
export function DatasetNameCell({ name }: { name: string }) {
  const client = useMetadataClient();
  const locale = useMetadataLocale();
  const [docs, setDocs] = React.useState<Docs | null>(null);
  React.useEffect(() => {
    let cancelled = false;
    readDatasetDocs(client)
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
  const label = doc ? toCatalogEntry(doc, locale)?.label : undefined;
  if (!label || label === name) return <>{name}</>;
  return <span title={name}>{label}</span>;
}

/** A cell holding a dataset's machine name; any other value draws as the column always drew it. */
export function DatasetValueCell({ value }: { value: unknown }) {
  return typeof value === 'string' && value ? <DatasetNameCell name={value} /> : <>{renderListCell(undefined, value)}</>;
}
