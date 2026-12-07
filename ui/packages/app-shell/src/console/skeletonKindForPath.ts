// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39926 — which skeleton the route slot draws while a route under
 * `/apps/:appName/*` loads, chosen from the URL alone.
 *
 * ⭐ The shape never comes from the metadata still being read. The read list
 * (`metadataReadsForAppRoute` and the bundle filters `AppContent` applies to
 * it) decides WHETHER the slot waits; it changes as reads land, so a shape
 * picked from it changed too: a page route drew the detail skeleton, then the
 * grid one once the app bundle carried the page, then the page. The URL does
 * not change while the route loads, so every site that draws the slot's
 * skeleton (the boot frame `ConsoleBootShell`, `AppContent`'s route slot and
 * its `Suspense` fallback, the app root's landing hold and redirect) asks this
 * one function, and all of them draw one shape from the first skeleton frame
 * to the content.
 *
 * The rows mirror the routes `AppContent` declares (every path of
 * `APP_ROUTE_METADATA_READS`, a test holds the two sets equal), ranked the way
 * `<Routes>` ranks them, so a static segment (`metadata`, `inbox`) outranks
 * the `:objectName` rows.
 */

import { matchRoutes } from 'react-router-dom';
import { RECORD_FORM_OBJECT_PARAM, RECORD_FORM_PARAM } from '../urlParams.js';

/**
 * What the route slot will hold:
 * - `grid`: a list of rows (an object's list, a report, search results);
 * - `detail`: one record, or a record form;
 * - `page`: an authored page, a component page, a docs page;
 * - `dashboard`: a dashboard's widgets;
 * - `home`: the app's root, which opens the app's landing entry (on a phone,
 *   the app's menu). Its own URL does not say which entry that is; the
 *   landing hold and redirect draw the landing target's kind instead.
 * - `workbench-home`: the workbench's home page (`workbench:home`, the page a
 *   new person's `/home` lands on): greeting, app tiles and list cards
 *   (objectstack#39927). A page like the `page` kind, so a record-form query
 *   keeps it too.
 */
export type SkeletonKind = 'grid' | 'detail' | 'page' | 'dashboard' | 'home' | 'workbench-home';

/** One row per route path below `/apps/:appName`; `*` is every other path. */
export const ROUTE_SKELETON_KINDS: ReadonlyArray<{ path: string; kind: SkeletonKind }> = [
  { path: '/', kind: 'home' },
  // Metadata admin: Studio's lists and editors.
  { path: 'metadata', kind: 'grid' },
  { path: 'metadata/_diagnostics', kind: 'grid' },
  { path: 'metadata/:type', kind: 'grid' },
  { path: 'metadata/:type/new', kind: 'detail' },
  { path: 'metadata/:type/:name', kind: 'detail' },
  { path: 'metadata/:type/:name/history', kind: 'grid' },
  { path: 'metadata/package/*', kind: 'grid' },
  // An object's list, its views and its data page.
  { path: ':objectName', kind: 'grid' },
  { path: ':objectName/view/:viewId', kind: 'grid' },
  { path: ':objectName/data', kind: 'grid' },
  // A record, its record page, its form; the shorthand record link.
  { path: ':objectName/new', kind: 'detail' },
  { path: ':objectName/record/:recordId', kind: 'detail' },
  { path: ':objectName/record/:recordId/page/:pageName', kind: 'detail' },
  { path: ':objectName/record/:recordId/edit', kind: 'detail' },
  { path: ':objectName/:maybeRecordId', kind: 'detail' },
  { path: 'dashboard/:dashboardName', kind: 'dashboard' },
  { path: 'page/:pageName', kind: 'page' },
  { path: 'report/:reportName', kind: 'grid' },
  { path: 'reports', kind: 'grid' },
  { path: 'reports/new', kind: 'page' },
  { path: 'component/:ns/:name/*', kind: 'page' },
  // The workbench home's component route (`workbench:home`); the one row
  // `AppContent` does not declare by itself (`component/:ns/:name/*` serves it).
  { path: 'component/workbench/home', kind: 'workbench-home' },
  { path: 'component/automation/packaged', kind: 'grid' },
  { path: 'component/automation/packaged-actions', kind: 'grid' },
  { path: 'component/metadata/directory', kind: 'grid' },
  { path: 'component/metadata/resource/*', kind: 'grid' },
  { path: 'search', kind: 'grid' },
  // The inbox's list beside the record it opens.
  { path: 'inbox', kind: 'detail' },
  { path: 'inbox/:inboxTab', kind: 'detail' },
  { path: 'create-app', kind: 'page' },
  { path: 'edit-app/:editAppName', kind: 'page' },
  { path: 'system/marketplace', kind: 'page' },
  { path: 'system/marketplace/:packageId', kind: 'page' },
  // The host's docs portal (`isAppDocsPath`): a page, from any host.
  { path: 'docs/*', kind: 'page' },
  { path: '*', kind: 'grid' },
];

/** Whether the record-form overlay (`?form=`) is open in `search`. */
function searchOpensRecordForm(search: string): boolean {
  const params = new URLSearchParams(search);
  return params.has(RECORD_FORM_PARAM) || params.has(RECORD_FORM_OBJECT_PARAM);
}

/**
 * The skeleton kind of the route at `appSubPath` (the path below
 * `/apps/:appName`, with or without a leading slash) with the query `search`.
 * A record-form query (`?form=`) draws the detail skeleton over any route but
 * a page (the workbench home included) or a dashboard, which keep their own.
 */
export function skeletonKindForPath(appSubPath: string, search = ''): SkeletonKind {
  const matches = matchRoutes([...ROUTE_SKELETON_KINDS], `/${appSubPath.replace(/^\/+/, '')}`);
  const kind = matches ? matches[matches.length - 1].route.kind : 'grid';
  if (kind === 'page' || kind === 'workbench-home' || kind === 'dashboard') return kind;
  return searchOpensRecordForm(search) ? 'detail' : kind;
}

/**
 * The skeleton kind of a navigation target: an app-relative path
 * (`account?form=new`, a landing entry's route) or an absolute
 * `/apps/APP/...` one, with its query and hash.
 */
export function skeletonKindForTarget(target: string): SkeletonKind {
  const hashAt = target.indexOf('#');
  const beforeHash = hashAt >= 0 ? target.slice(0, hashAt) : target;
  const queryAt = beforeHash.indexOf('?');
  const path = queryAt >= 0 ? beforeHash.slice(0, queryAt) : beforeHash;
  const search = queryAt >= 0 ? beforeHash.slice(queryAt) : '';
  const appSubPath = /^\/apps\/[^/]+(?:\/|$)/.test(path) ? path.split('/').filter(Boolean).slice(2).join('/') : path;
  return skeletonKindForPath(appSubPath, search);
}
