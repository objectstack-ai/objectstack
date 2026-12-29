/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Which list views reached this console already translated (objectui#11295,
 * objectui#11336).
 *
 * ## Why a view label needs to know where it came from
 *
 * An object's switcher tabs, and the breadcrumb that names the open one, draw
 * views from three reads that the console merges into `objectDef.listViews`
 * (`MetadataProvider.mergeViewsIntoObjects`) and the overlay rows beside them:
 *
 *  - the `/meta/view` documents — view items, view overlays and saved views.
 *    The server translates every one of them for the request's locale
 *    (`translateView` in `@objectstack/spec`), and since objectstack#20731 it
 *    keeps a published edit over the packaged catalog: an explicit override
 *    beats the packaged default;
 *  - the `listViews` an OBJECT document embeds, read from `/meta/object`. Since
 *    objectstack#21072 (`@objectstack/spec` 17.6.0) the server's
 *    `translateObject` translates those too: from the same catalog address,
 *    `objects.<object>._views.<key>.label` with `<key>` the entry's record
 *    key, and by the same rule, a published edit kept over the packaged
 *    catalog;
 *  - entries the client derives itself — a stack container's expansion, the
 *    "all records" fallback tab — which no server translated.
 *
 * Running the client bundle over a served label is a SECOND translation pass:
 * the served label became the bundle's fallback, the bundle entry won it, and a
 * published edit drew as the packaged string (measured on objectstack#20730:
 * `进行中` on the zh-CN tab and breadcrumb over a served `In Progress
 * (edited-20730)`). Dropping the pass for every view would instead leave the
 * third kind untranslated. So the label sites ask, per view, the one question
 * that tells them apart: did a server read serve this view under its identity?
 *
 * ## The signal
 *
 * Two reads answer it, both out of `MetadataProvider`'s cache — the same
 * requests every merged view came from — and both by identity only: ⛔ no label
 * text is compared with anything.
 *
 *  - the `view` cache the `/meta/view` read fills, by the view's `name`, which
 *    is the tab id for every served view document;
 *  - the `object` cache the `/meta/object` read fills, as served: by the
 *    object's `name`, then the tab id as a key of that document's own
 *    `listViews`. It is read BEFORE the merge, because the merged `listViews`
 *    the label sites hold mixes the document's own entries with view documents
 *    and a container's expansion, and only the former were translated by
 *    `translateObject`. Only the canonical `listViews` key is read: the server
 *    translates no other spelling, so a view a stored document still embeds
 *    under the legacy `list_views` arrives untranslated and keeps the bundle.
 *
 * Outside a `MetadataProvider` both reads are empty, so every view keeps the
 * bundle composition it had before.
 */

import { usePermissions } from '@object-ui/permissions';
import { useMetadata } from '@object-ui/react';
import { useExpressionContext } from '../providers/ExpressionProvider.js';
import { navigationNames, servedRequiredObjectNames } from '../console/appObjectScope.js';

/** One identity for "nothing was served", so a dependency list on it holds. */
const NONE_SERVED: readonly unknown[] = Object.freeze([]);

/**
 * What the two serving reads returned, as the metadata cache holds them: the
 * `/meta/view` documents and the `/meta/object` documents.
 */
type ServedViewReads = {
  readonly views: readonly unknown[];
  readonly objects: readonly unknown[];
};

/**
 * One record per pair of read payloads, held OUTSIDE React (AGENTS.md #10):
 * its identity is a function of the two arrays the cache handed out, never of a
 * memo React may discard, so a dependency list on it holds until either read is
 * refetched.
 */
const READS_BY_PAYLOAD = new WeakMap<readonly unknown[], WeakMap<readonly unknown[], ServedViewReads>>();

function servedViewReads(views: readonly unknown[], objects: readonly unknown[]): ServedViewReads {
  let byObjects = READS_BY_PAYLOAD.get(views);
  if (!byObjects) {
    byObjects = new WeakMap();
    READS_BY_PAYLOAD.set(views, byObjects);
  }
  let reads = byObjects.get(objects);
  if (!reads) {
    reads = Object.freeze({ views, objects });
    byObjects.set(objects, reads);
  }
  return reads;
}

/**
 * The cache's own array for a read — the PAYLOAD — or {@link NONE_SERVED} when
 * it is empty: the no-provider fallback hands out a fresh `[]` per call, which
 * would re-key every memo on it on every render.
 */
function payloadOf(items: unknown): readonly unknown[] {
  return Array.isArray(items) && items.length > 0 ? items : NONE_SERVED;
}

/** What a caller that reads no views holds: one identity, both reads empty. */
const NOTHING_READ: ServedViewReads = Object.freeze({ views: NONE_SERVED, objects: NONE_SERVED });

/**
 * The documents the `/meta/view` and `/meta/object` reads served, as the
 * metadata cache holds them.
 *
 * Keyed on the cache's own arrays, so it keeps one identity until either read
 * is refetched, and a consumer may key a memo on it (AGENTS.md #10).
 *
 * `read: false` reads nothing and answers both empty (objectstack#28645): a
 * caller that labels views only on some routes (the app bar's phone title, on
 * an object's view route) passes it everywhere else, so those routes start no
 * view or object read for it.
 */
export function useServedViewItems(read = true): ServedViewReads {
  const metadata = useMetadata();
  // objectui#12811 — inside an app, while nothing has asked for the whole
  // registry, the served object documents are the app's object scope's, as
  // served. Reading `getItemsByType('object')` here loaded the whole registry
  // on every open of an object list.
  //
  // objectui#12980 — that scope is the names-only scope's (objectstack#41809:
  // whatever package the app names; its package list held the objects the
  // bundle already holds, 314 KB on HotCRM):
  // the objects the app's route asked for by name (`AppContent` names the
  // objects the app's entries require, an object route its object and that
  // object's lookup targets, and a page route the objects its page binds).
  //
  // objectstack#29416 — its handle is the app's navigation objects and its
  // `requiresObject` names, in `navigation` and `areas[].navigation`: an
  // object route of such an app reads the names-only scope now, not the whole
  // registry, and the route's object is one of the navigation's. The app
  // bundle answers each of them by name, so this read asks nothing new, and
  // the views it composes are the bundle's, which hold the route object's.
  // An app that names none reads nothing, as `readPageObjectScope` reads
  // nothing for a page that binds no object.
  //
  // objectstack#46632 — an object this person may not read is not asked: the
  // server leaves it out of the bundle, so its name went out on its own on
  // every opened list and came back 404.
  const { app } = useExpressionContext();
  const permissions = usePermissions();
  if (!read) return NOTHING_READ;
  const scoped = !!metadata.readObjectScope && metadata.getTypeStatus?.('object') === 'idle';
  //
  // objectstack#28645 — a scope's view documents are the ones it composed its
  // objects with: the app bundle's when it holds every object in the scope,
  // else the `/meta/view` list (`views`, beside the scope's published shape).
  let objects: unknown;
  let views: unknown;
  if (scoped && isNamedApp(app)) {
    const names = appObjectNames(app, metadata.readObjectScope!)
      .filter((name) => !permissions.isLoaded || permissions.can(name, 'read'));
    if (names.length > 0) {
      const scope = metadata.readObjectScope!({ names }) as { served: unknown; views?: unknown };
      objects = scope.served;
      views = scope.views;
    } else {
      objects = NONE_SERVED;
      views = NONE_SERVED;
    }
  } else {
    objects = metadata.getItemsByType('object');
  }
  if (views === undefined) views = metadata.getItemsByType('view');
  return servedViewReads(payloadOf(views), payloadOf(objects));
}

/**
 * The objects an app's entries open or require, in its `navigation` and every
 * `areas[].navigation`, once each (objectstack#29416).
 * objectstack#34244 — a required object (an entry that opens the object it
 * requires among them) only once the presence read has answered it registered
 * (`servedRequiredObjectNames`, the route's own ask): one the host does not
 * register is never asked by name.
 */
function appObjectNames(
  app: Record<string, unknown>,
  readObjectScope: Parameters<typeof servedRequiredObjectNames>[0],
): string[] {
  const pick = (item: Record<string, unknown>) => (item.type === 'object' ? item.objectName : undefined);
  const trees = [app.navigation, ...(Array.isArray(app.areas) ? app.areas : []).map((area) => (isRecord(area) ? area.navigation : undefined))];
  const required = new Set(trees.flatMap((tree) => navigationNames(tree, (item) => item.requiresObject)));
  const opened = trees.flatMap((tree) => navigationNames(tree, pick)).filter((name) => !required.has(name));
  return [...new Set([...opened, ...servedRequiredObjectNames(readObjectScope, app)])];
}

/**
 * An app item the console renders, whatever package it names. Outside an app
 * the expression context's `app` is empty: no name.
 */
function isNamedApp(app: Record<string, unknown> | undefined): app is Record<string, unknown> {
  return typeof app?.name === 'string' && app.name !== '';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object';
}

/**
 * Whether a server read served the view `viewId` of the object `objectName` —
 * a `/meta/view` document under that name, or an entry under that key in the
 * served object document's own `listViews` — i.e. whether that view's label
 * arrived already translated, and is drawn as given.
 */
export function isServedView(
  served: ServedViewReads,
  objectName: string | undefined,
  viewId: string | undefined,
): boolean {
  if (!viewId) return false;
  if (served.views.some((item) => isRecord(item) && item.name === viewId)) return true;
  if (!objectName) return false;
  const doc = served.objects.find((item) => isRecord(item) && item.name === objectName);
  const embedded = isRecord(doc) ? doc.listViews : undefined;
  return (
    isRecord(embedded) &&
    Object.prototype.hasOwnProperty.call(embedded, viewId) &&
    isRecord(embedded[viewId])
  );
}
