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
 * What a page does past that source is held beside it (objectstack#46438):
 *
 * - the object's own actions, on the runner (`DesignModeActions` in
 *   `@object-ui/react`, mounted by `ConsoleLayout`);
 * - whatever opens a form, a wizard or a dialog that would save: New, Import,
 *   Edit, Change Owner, Move to Another Company. It says the sentence instead
 *   of opening ({@link useHeldInDesignMode});
 * - the record form itself ({@link DesignModeRecordForm}), for an address that
 *   opens it all the same;
 * - the bytes of a picked file, and a page that is code, by the shell
 *   (`../layout/DesignModePageHold.tsx`, objectstack#46474).
 *
 * ⚠️ The shell's `AdapterCtx` is not held: the mode's own 「Save」 writes the app
 * through it. The blocks of an app page and of a record page get a held one, for
 * a block that writes through it (Revoke on a person's record, objectstack#46519).
 */

import * as React from 'react';
import type { DataSource } from '@object-ui/types';
import { useObjectTranslation } from '@object-ui/i18n';
import { SchemaRendererContext } from '@object-ui/react';
import { toast } from 'sonner';
import { useDesignModeActive } from '../layout/designMode.js';
import { LazyModalForm } from './lazyFormSurfaces.js';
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

/**
 * `open` outside Design mode; inside it, a function that says why nothing
 * opens. One id, so the sentence is on screen once however often it is asked.
 */
export function useHeldInDesignMode<A extends unknown[]>(open: (...args: A) => void): (...args: A) => void;
export function useHeldInDesignMode<A extends unknown[]>(open: ((...args: A) => void) | undefined): ((...args: A) => void) | undefined;
export function useHeldInDesignMode<A extends unknown[]>(open: ((...args: A) => void) | undefined): ((...args: A) => void) | undefined {
  const refusal = useDesignModeRecordRefusal();
  const say = React.useCallback(() => {
    if (refusal !== null) toast.info(refusal, { id: 'design-mode-record-held' });
  }, [refusal]);
  return open && refusal !== null ? say : open;
}

/** The console's record form: under the mode it saves nothing, and says so where a refused save is said. */
export function DesignModeRecordForm({ dataSource, ...form }: React.ComponentProps<typeof LazyModalForm>) {
  return <LazyModalForm {...form} dataSource={designModeRecordSource(dataSource, useDesignModeRecordRefusal())} />;
}
