/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#42128 — `MetadataContextValue.readRecordPages`: the pages bound
 * to one object, the pages its record page is picked from, read without the
 * `/meta/page` list when the app bundle can answer them.
 *
 * The bundle carries every page bound to an object it holds, each as
 * `GET /meta/page/{name}` answers this caller, and leaves out a page the
 * caller may not read (`AppMetadataBundleResponseSchema` in
 * `@objectstack/spec/api`). So for an object the bundle holds, its pages ARE
 * the bundle's pages bound to it, and the list has nothing to add.
 *
 * In order:
 *
 *   1. The page list already in hand (another reader loaded it) answers: it
 *      is never set aside for the bundle, so a page a reader drew does not
 *      change identity when the bundle lands.
 *   2. A bundle in hand that holds the object answers, and nothing is read.
 *   3. A bundle still to answer (its first load, or an app entered in this
 *      commit) is waited for, unsettled, and nothing is read.
 *   4. Otherwise (no bundle, or one that does not hold the object: another
 *      app's object, `sys_approval_request`) the server is asked for that
 *      object's pages alone (`GET /meta/page?object=`, objectstack#42692).
 *   5. Where that read cannot be made, or failed, the page list answers, and
 *      reading it starts it.
 */

import type { AppBundleEntry, AppBundleItems } from '@object-ui/data-objectstack';
import type { KeyedRead } from './keyedReads.js';

/** What `readRecordPages` answers. */
export interface RecordPagesRead {
  pages: any[];
  settled: boolean;
}

/** What one `readRecordPages` call reads from, as the provider holds it. */
export interface RecordPagesSources {
  /** The bundle items that answer now (a bundle in hand), or `null`. */
  bundle: AppBundleItems | null;
  /** A bundle is still to answer: it is waited for. */
  bundlePending: boolean;
  /** The page list as held, when it has answered and still holds that answer; `null` otherwise. */
  listInHand: readonly unknown[] | null;
  /** Asks for the object's pages alone, once; `null` when that read cannot be made. */
  readByObject?: () => KeyedRead<any[]> | null;
  /** Reads the page list, starting it when it was never asked; `settled` once it has answered. */
  readList: () => { pages: readonly unknown[]; settled: boolean };
  /** The document a bundled entry answers, one copy per entry (the provider's bundled item read). */
  bundledDocument: (entry: AppBundleEntry) => unknown;
}

const NO_PAGES: any[] = [];

function boundTo(page: unknown, objectName: string): boolean {
  return !!page && typeof page === 'object' && (page as { object?: unknown }).object === objectName;
}

/** One array per (list, object), so a reader's memo on it holds. */
const LISTED = new WeakMap<readonly unknown[], Map<string, any[]>>();
function listedPagesOf(list: readonly unknown[], objectName: string): any[] {
  let byObject = LISTED.get(list);
  if (!byObject) LISTED.set(list, (byObject = new Map()));
  let pages = byObject.get(objectName);
  if (!pages) {
    pages = list.filter((page) => boundTo(page, objectName));
    byObject.set(objectName, pages);
  }
  return pages;
}

/** One array per (bundle answer, object), so a reader's memo on it holds. */
const BUNDLED = new WeakMap<AppBundleItems, Map<string, any[]>>();
function bundledPagesOf(
  items: AppBundleItems,
  objectName: string,
  bundledDocument: (entry: AppBundleEntry) => unknown,
): any[] {
  let byObject = BUNDLED.get(items);
  if (!byObject) BUNDLED.set(items, (byObject = new Map()));
  let pages = byObject.get(objectName);
  if (!pages) {
    pages = [];
    for (const entry of items.get('page')?.values() ?? []) {
      const page = bundledDocument(entry);
      if (boundTo(page, objectName)) pages.push(page);
    }
    byObject.set(objectName, pages);
  }
  return pages;
}

/** The pages bound to `objectName`, and whether they are in hand (see the module comment). */
export function recordPagesOf(objectName: string, sources: RecordPagesSources): RecordPagesRead {
  if (sources.listInHand) return { pages: listedPagesOf(sources.listInHand, objectName), settled: true };
  if (sources.bundle?.get('object')?.has(objectName)) {
    return { pages: bundledPagesOf(sources.bundle, objectName, sources.bundledDocument), settled: true };
  }
  if (sources.bundlePending) return { pages: NO_PAGES, settled: false };
  const byObject = sources.readByObject?.();
  if (byObject?.state === 'ready') return { pages: byObject.value, settled: true };
  if (byObject?.state === 'pending') return { pages: NO_PAGES, settled: false };
  const { pages, settled } = sources.readList();
  return { pages: listedPagesOf(pages, objectName), settled };
}
