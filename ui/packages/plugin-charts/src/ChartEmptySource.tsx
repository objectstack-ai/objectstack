/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { useEffect, useState } from 'react';
import type { DataSource } from '@object-ui/types';
import { pickLocalized, useObjectLabel, useObjectTranslation, useSafeTranslate } from '@object-ui/i18n';

export interface ChartEmptySourceProps {
  dataSource: Partial<Pick<DataSource, 'getDataset' | 'getObjectSchema'>> | null | undefined;
  /** The chart's `dataset`, which wins over `objectName` as it does for the query. */
  dataset?: string;
  objectName?: string;
  /** The reader's package (ADR-0150 D3), the one the chart's own query names. */
  callerPackage?: string;
}

/**
 * The source line of an empty chart: the display label of the dataset or
 * object it queried. A dataset or object NAME is an internal identifier, so
 * until a label is read, and when none is declared or the definition cannot be
 * read, this renders nothing and the empty state stands on its own copy. Both
 * reads are the data source's own, which it caches.
 */
export function ChartEmptySource({ dataSource, dataset, objectName, callerPackage }: ChartEmptySourceProps) {
  const tt = useSafeTranslate();
  const { language } = useObjectTranslation();
  const { objectLabel } = useObjectLabel();
  const key = dataset ? `dataset|${callerPackage ?? ''}|${dataset}` : `object|${objectName ?? ''}`;
  const [read, setRead] = useState<{ key: string; label: unknown } | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      let label: unknown;
      try {
        if (dataset) {
          label = (await dataSource?.getDataset?.(dataset, callerPackage ? { callerPackage } : undefined))?.label;
        } else if (objectName) {
          label = (await dataSource?.getObjectSchema?.(objectName))?.label;
        }
      } catch {
        // The label is a courtesy on a state that already explains itself.
      }
      if (!cancelled) setRead({ key, label });
    })();
    return () => { cancelled = true; };
  }, [dataSource, dataset, objectName, callerPackage, key, language]);

  const declared = read?.key === key ? pickLocalized(read.label, language).trim() : '';
  const label = declared && !dataset && objectName ? objectLabel({ name: objectName, label: declared }) : declared;
  if (!label) return null;
  return (
    <p className="text-xs text-muted-foreground/80" data-testid="chart-empty-source">
      <span>{tt('dashboard.empty.sourceLabel', 'Source:')}</span>{' '}
      <span>{label}</span>
    </p>
  );
}
