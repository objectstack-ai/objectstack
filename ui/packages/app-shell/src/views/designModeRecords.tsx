// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46419 — no record is written from a list while the app is in
 * Design mode (`../layout/designMode.tsx`).
 *
 * The bar's 「Save」 and 「Cancel」 hold changes to the app, never to its
 * records, so a cell saved at once there was a change 「Cancel」 could not take
 * back. A list page draws its list in {@link DesignModeRecords} and hands it
 * {@link designModeRecordSource} in place of its own data source: it reads the
 * same records, and a cell, a dragged card or bar, or a row delete is refused
 * with the one sentence. Both, because a grid writes through the data source
 * its list was handed, a Gantt chart or a timesheet through the renderer
 * context's.
 *
 * What a list page does past its data source is not held here: the record
 * form a 「New」 opens, and the object's own actions.
 */

import * as React from 'react';
import type { DataSource } from '@object-ui/types';
import { useObjectTranslation } from '@object-ui/i18n';
import { SchemaRendererContext } from '@object-ui/react';
import { useDesignModeActive } from '../layout/designMode.js';
import { readOnlyCanvasSource } from './readOnlySource.js';

/** Why no record can be changed now, in the reader's language; `null` outside Design mode. */
export function useDesignModeRecordRefusal(): string | null {
  const active = useDesignModeActive();
  const { t } = useObjectTranslation();
  return active ? t('grid.readOnlyReason.designMode') : null;
}

/** `source` itself outside Design mode; inside it, the same reads with every write refused. */
export function designModeRecordSource<T extends DataSource | null | undefined>(source: T, refusal: string | null): T {
  return refusal !== null && source ? (readOnlyCanvasSource(source, refusal) as T) : source;
}

/**
 * What a list is drawn in, the mode on or off: under a `refusal` the renderer
 * context's data source is held too. Drawn at all times, so that entering or
 * leaving the mode does not draw the list anew.
 */
export function DesignModeRecords({ refusal, children }: { refusal: string | null; children: React.ReactNode }) {
  const context = React.useContext(SchemaRendererContext);
  const value = React.useMemo(
    () => (context && refusal !== null ? { ...context, dataSource: designModeRecordSource(context.dataSource, refusal) } : context),
    [context, refusal],
  );
  return <SchemaRendererContext.Provider value={value}>{children}</SchemaRendererContext.Provider>;
}
