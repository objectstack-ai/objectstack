// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Where a person last was in each area of each app, in this browser
 * (objectstack#46242): pressing an area opens that page again, and an app with
 * areas opens in the area last used there. An app without areas keeps its one
 * menu under an id of its own (`APP_MENU_ID`, objectstack#46560).
 *
 * Kept per person and organization (`scopedKey`), one record for all apps, an
 * app under its identity key. A page is kept relative to the app's address, so
 * it survives a change of that address, and without the console's overlay
 * params: it is the page that is opened again, not the drawer that lay over it.
 * A list's filters are part of its address and are kept with it.
 *
 * The app's documentation is no page of an area (objectstack#48607), also where
 * an entry of the area opens it: the docs' own navigation stands in the place
 * of the area's menu there, so an area that went back to them could not be
 * left for its other entries.
 *
 * A stored page is a hint. Whoever opens it checks first that the person still
 * sees an entry of the area that addresses it.
 *
 * @module
 */

import { scopedKey } from '../context/UserStateAdapters.js';
import { PREVIEW_QUERY_FLAG } from '../preview/PreviewModeContext.js';
import { RESERVED_URL_PARAMS } from '../urlParams.js';
import { isAppDocsPath } from './consoleRoutePaths.js';

const STORAGE_KEY = 'os:console-area-pages';

export interface AreaPageScope {
  userId: string | null;
  orgId: string | null;
}

export interface AppAreaMemory {
  /** The area last used in the app. */
  last?: string;
  /** Area id to the page last open in it, relative to the app's address. */
  pages?: Record<string, string>;
}

type AreaMemory = Record<string, AppAreaMemory>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function readAll(scope: AreaPageScope): AreaMemory {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(scopedKey(STORAGE_KEY, scope.userId, scope.orgId)) ?? '{}');
    return isRecord(parsed) ? (parsed as AreaMemory) : {};
  } catch {
    return {};
  }
}

/** Whether `page`, relative to the app's address, is one of its documentation pages. */
const isDocsPage = (page: string) => isAppDocsPath(`/apps/app${page.split('?')[0]}`);

/**
 * What is remembered of the app; empty when nothing is, or the storage cannot
 * be read. A page of the docs in a record from before they were left out is none.
 */
export function readAreaMemory(scope: AreaPageScope, appKey: string): AppAreaMemory {
  const all = readAll(scope);
  const stored: unknown = Object.prototype.hasOwnProperty.call(all, appKey) ? all[appKey] : undefined;
  if (!isRecord(stored)) return {};
  const { last, pages } = stored;
  return {
    ...(typeof last === 'string' ? { last } : {}),
    ...(isRecord(pages)
      ? { pages: Object.fromEntries(Object.entries(pages).filter((entry): entry is [string, string] => typeof entry[1] === 'string' && !isDocsPage(entry[1]))) }
      : {}),
  };
}

/** Remembers the area as the app's last used one, and `page` as the last page open in it when there is one. */
export function rememberArea(scope: AreaPageScope, appKey: string, areaId: string, page: string | null): void {
  const known = readAreaMemory(scope, appKey);
  if (known.last === areaId && (page === null || known.pages?.[areaId] === page)) return;
  const next: AppAreaMemory = {
    last: areaId,
    pages: page === null ? { ...known.pages } : { ...known.pages, [areaId]: page },
  };
  try {
    localStorage.setItem(
      scopedKey(STORAGE_KEY, scope.userId, scope.orgId),
      JSON.stringify({ ...readAll(scope), [appKey]: next }),
    );
  } catch {
    // A storage that refuses the write remembers nothing: the area opens on its first entry.
  }
}

/** The search of a page without what only lay over it (a drawer, a dialog, the draft preview). */
function pageSearch(search: string): string {
  const params = new URLSearchParams(search);
  for (const name of [...RESERVED_URL_PARAMS, PREVIEW_QUERY_FLAG]) params.delete(name);
  const kept = params.toString();
  return kept ? `?${kept}` : '';
}

/** The page's address without its overlays: what two addresses of one page have in common. */
export function pageAddress(location: { pathname: string; search: string }): string {
  return `${location.pathname}${pageSearch(location.search)}`;
}

/**
 * The page to remember for a location, relative to `basePath`, or `null` when
 * it is none: outside the app, the app's own root, or a form that creates or
 * edits (going back to an area must not open an empty form).
 */
export function pageToRemember(location: { pathname: string; search: string }, basePath: string): string | null {
  if (!location.pathname.startsWith(`${basePath}/`)) return null;
  const relative = location.pathname.slice(basePath.length);
  const segments = relative.split('/').filter(Boolean);
  const last = segments[segments.length - 1];
  if (last === undefined || (segments.length > 1 && (last === 'new' || last === 'edit'))) return null;
  return `${relative}${pageSearch(location.search)}`;
}

/** The record a page of the app shows, when it is a record's page. */
export function recordOfPage(relative: string): { object: string; id: string } | null {
  const match = /^\/([^/?]+)\/record\/([^/?]+)\/?(?:\?|$)/.exec(relative);
  if (!match) return null;
  try {
    return { object: decodeURIComponent(match[1]), id: decodeURIComponent(match[2]) };
  } catch {
    return null;
  }
}
