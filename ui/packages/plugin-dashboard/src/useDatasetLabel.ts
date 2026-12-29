/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { useEffect, useState } from 'react';
import type { DataSource } from '@object-ui/types';
import { pickLocalized, useObjectTranslation } from '@object-ui/i18n';

/**
 * The display label of the dataset `name`, or `undefined` while it is read,
 * when the dataset declares none and when it cannot be read. Never the name:
 * a dataset's name is an internal identifier, and a caller with no label shows
 * nothing in its place.
 *
 * Pass `undefined` for `name` to read nothing. The read is the data source's
 * own `getDataset`, which it caches, made as the widget's reader
 * (`callerPackage`, ADR-0150 D3) so it resolves the dataset the widget queried.
 */
export function useDatasetLabel(
  dataSource: Partial<Pick<DataSource, 'getDataset'>> | null | undefined,
  name: string | undefined,
  callerPackage: string | undefined,
): string | undefined {
  const { language } = useObjectTranslation();
  const key = name ? `${callerPackage ?? ''}|${name}` : undefined;
  const [read, setRead] = useState<{ key: string; label: unknown } | null>(null);

  useEffect(() => {
    if (!name || !key || typeof dataSource?.getDataset !== 'function') return;
    let cancelled = false;
    dataSource.getDataset(name, callerPackage ? { callerPackage } : undefined).then(
      (dataset) => { if (!cancelled) setRead({ key, label: dataset?.label }); },
      // The label is a courtesy on a state that already explains itself: a
      // definition this reader cannot open leaves the source line out.
      () => { if (!cancelled) setRead(null); },
    );
    return () => { cancelled = true; };
  }, [dataSource, name, callerPackage, key, language]);

  if (!read || read.key !== key) return undefined;
  return pickLocalized(read.label, language).trim() || undefined;
}
