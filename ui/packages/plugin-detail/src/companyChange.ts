/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A record's move to another company, in its history (objectstack#44086).
 *
 * The entry the server writes holds both companies by id and its text names
 * neither: the texts are searched, and a search is refused to a reader who may
 * not see a name it can find. So the names are read here, as the person who
 * looks. A company they may not read, or one that is gone, reads as a company
 * that is not shown, never as an id.
 */

import * as React from 'react';
import type { DataSource, FieldChangeEntry } from '@object-ui/types';
import { useDetailTranslation } from './useDetailTranslation';

const COMPANY_FIELD = 'owning_company_id';
const UNIT_OBJECT = 'sys_business_unit';

/** The move a `sys_activity` row's `metadata` records, each side by id (`null` for none), or `undefined`. */
export function companyChangeOf(metadata: unknown): FieldChangeEntry | undefined {
  if (typeof metadata !== 'string' || !metadata.includes(COMPANY_FIELD)) return undefined;
  let entry: { old?: Record<string, unknown> | null; new?: Record<string, unknown> | null } | null;
  try {
    entry = JSON.parse(metadata) as typeof entry;
  } catch {
    return undefined;
  }
  const after = entry?.new;
  if (!after || typeof after !== 'object' || !Object.prototype.hasOwnProperty.call(after, COMPANY_FIELD)) return undefined;
  const idOf = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);
  return { field: COMPANY_FIELD, oldValue: idOf(entry?.old?.[COMPANY_FIELD]), newValue: idOf(after[COMPANY_FIELD]) };
}

/**
 * Names the companies of `changes` ({@link companyChangeOf}): all of them in one
 * read, repeated only when another company comes in. The function answers a
 * change with both names, and `undefined` until they are read.
 */
export function useNamedCompanyChange(
  dataSource: Pick<DataSource, 'find'> | null | undefined,
  changes: ReadonlyArray<FieldChangeEntry>,
): (change: FieldChangeEntry) => FieldChangeEntry | undefined {
  const { t } = useDetailTranslation();
  const ids = [...new Set(changes.flatMap((change) => [change.oldValue, change.newValue]))].filter((id) => typeof id === 'string').sort();
  const key = JSON.stringify(ids);
  const [names, setNames] = React.useState<{ key: string; byId: ReadonlyMap<string, string> } | null>(null);
  React.useEffect(() => {
    const wanted = JSON.parse(key) as string[];
    if (wanted.length === 0 || typeof dataSource?.find !== 'function') return undefined;
    let live = true;
    const settle = (rows: ReadonlyArray<Record<string, unknown>>) => {
      if (!live) return;
      setNames({ key, byId: new Map(rows.flatMap((row) => (typeof row.name === 'string' && row.name ? [[String(row.id), row.name]] : []))) });
    };
    // A refused read is an answer too: none of them is shown.
    Promise.resolve(dataSource.find(UNIT_OBJECT, { $filter: { id: { $in: wanted } }, $select: ['id', 'name'], $top: wanted.length }))
      .then((answer) => settle(Array.isArray(answer?.data) ? (answer.data as Array<Record<string, unknown>>) : []), () => settle([]));
    return () => { live = false; };
  }, [dataSource, key]);

  const notShown = t('detail.companyNotShown');
  const byId = names?.key === key ? names.byId : null;
  return React.useCallback((change) => {
    if (!byId) return undefined;
    const nameOf = (id: unknown): string | undefined => (typeof id === 'string' ? byId.get(id) ?? notShown : undefined);
    return { ...change, oldDisplayValue: nameOf(change.oldValue), newDisplayValue: nameOf(change.newValue) };
  }, [byId, notShown]);
}
