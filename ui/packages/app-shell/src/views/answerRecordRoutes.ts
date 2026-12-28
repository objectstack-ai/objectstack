/**
 * Where the records an action's answer names open (objectstack#46181).
 *
 * A `recordLink` names an object and the path of an id. Which app the record
 * opens in, and whether this reader is served the object at all, is known only
 * where the action ran: the dialog that draws the link is held above the
 * routes, over whichever page comes next. So the page that shows the result
 * answers it once, per object, and the answer travels with the result.
 */
import { useCallback, useLayoutEffect, useRef } from 'react';
import { useMetadata } from '@object-ui/react';
import { usePermissions } from '@object-ui/permissions';
import type { ResultDialogFieldSpec } from '@object-ui/core';
import { objectHostAppSegment } from '../utils/objectHostApp.js';
import { appRecordPath, routableObjectNames } from './RelatedRecordActionsBridge.js';
import { readableRows, readPath } from './actionResultValues.js';

/** The record a value stands for, as the contract's answer row declares it. */
export type AnswerRecordLinkSpec = NonNullable<ResultDialogFieldSpec['recordLink']>;

/** The app each linked object's records open in. An object that is not here opens nothing. */
export type AnswerRecordRoutes = ReadonlyMap<string, string>;

/** The objects the fields of an answer link to, each once. Never throws, whatever is stored. */
export function linkedObjectNames(fields: readonly ResultDialogFieldSpec[] | undefined): string[] {
  const names = readableRows(fields)
    .flatMap((field) => [field, ...readableRows(field.columns)])
    .map((row): unknown => row.recordLink?.object);
  return [...new Set(names.filter((name) => typeof name === 'string'))];
}

/**
 * The router path of the record `link` names in `source`: one element of the
 * array for a table column, the whole answer for a field. `null`, so the value
 * stays plain text, when the object opens nothing, `source` holds no id, or a
 * stored link names no path to it.
 */
export function answerRecordPath(routes: AnswerRecordRoutes, link: AnswerRecordLinkSpec, source: unknown): string | null {
  const id = typeof link.recordId === 'string' ? readPath(source, link.recordId) : undefined;
  if (typeof id !== 'number' && (typeof id !== 'string' || id.trim() === '')) return null;
  return appRecordPath(routes.get(link.object), new Set(routes.keys()), link.object, id);
}

/** Asks, for this reader at `pathname`, where the records of each named object open. */
export type AskAnswerRecordRoutes = (objectNames: readonly string[], pathname: string) => Promise<AnswerRecordRoutes>;

/**
 * The page's {@link AskAnswerRecordRoutes}. Its identity never changes.
 *
 * The app is the one `pathname` is in; outside every app (Home), the one that
 * lists the object. An object is left out when the server does
 * not serve it to this reader, when they may not read its records, and when it
 * serves no record on its own (`servesRecordRead`).
 */
export function useAnswerRecordRoutes(): AskAnswerRecordRoutes {
  const { apps, getItem } = useMetadata();
  const perms = usePermissions();
  const page = { apps, getItem, perms };
  const latest = useRef(page);
  useLayoutEffect(() => {
    latest.current = page;
  });
  return useCallback(async (objectNames, pathname) => {
    const appSegment = pathname.match(/\/apps\/([^/]+)/)?.[1];
    const routes = new Map<string, string>();
    await Promise.all(objectNames.map(async (name) => {
      const object: unknown = await latest.current.getItem('object', name).catch(() => null);
      const now = latest.current;
      if (!object || (now.perms.isLoaded && !now.perms.can(name, 'read'))) return;
      if (!routableObjectNames([object], now.perms).has(name)) return;
      const segment = appSegment ?? objectHostAppSegment(now.apps, name, undefined);
      if (segment) routes.set(name, segment);
    }));
    return routes;
  }, []);
}
