/**
 * Which objects an app route reads (objectui#12811).
 *
 * Reading `useMetadata().objects` loads the whole object registry
 * (`GET /api/v1/meta/object`). On the routes {@link APP_OBJECT_SCOPE_ROUTES}
 * names, inside an app whose served item carries its package, the route and
 * the chrome around it read the app's object scope instead
 * (`MetadataContextValue.readObjectScope`): the package's objects, plus by
 * name the route's object and its lookup targets when the package does not
 * hold them (the lookup targets without views, objectstack#29551), the objects
 * the app's navigation and area entries require (`requiresObject`) that this
 * runtime registers (objectstack#34244: a presence read answers that first,
 * {@link readObjectPresence}), and the navigation's objects while the command
 * palette is open.
 *
 * objectstack#41809 — an object's list, forms and data list, its record route
 * and the app's root read none of that package list: whatever the app's
 * package, they read their names through the names-only scope, as an app
 * with no package does (below). A name the entered app's bundle holds is
 * answered from it; the rest (lookup targets, stream objects, `requiresObject`
 * names) are asked in the one presence read the chrome asks in. The package
 * list stays with the page and dashboard routes, which read it beside their
 * page's or widgets' names. The paragraphs below that name the package list
 * describe those two arms.
 *
 * A page (`page/:pageName`, objectui#12980) reads only the objects its page
 * definition binds ({@link pageObjectNames}), by name, beside the app's
 * package list when the app names a package and as the names-only scope when
 * it does not; never the whole registry, whatever its package holds. An object
 * a block names outside that set is read by name when the block asks for it
 * (`PageView`).
 *
 * A dashboard (`dashboard/:dashboardName`, objectstack#28784) reads only the
 * objects its widgets require ({@link dashboardObjectNames}): which of them
 * this runtime registers in one `?names=` read, then the registered ones by
 * name, the way a page reads the ones it binds; its widgets' dataset queries
 * wait for that presence answer alone, and for nothing when it names none.
 *
 * An object's list in an app whose package holds no objects of its own
 * (objectui#13046: cloud's control-plane app, whose package ships only the
 * app, and Setup, whose every entry opens another package's object) reads the
 * same names by name once the package list has answered empty: the route's
 * object, its lookup targets and the app's `requiresObject` entries, never the
 * whole registry. Only the route's object holds the route. The app's ROOT in
 * such a package reads the same way (objectstack#34211): the objects its
 * entries require, in the one presence read, those the entered app's bundle
 * holds answered from it, and never the whole registry.
 *
 * A record route (`:objectName/record/:recordId`, and its named-page sibling)
 * whose record page is declared as a full page reads the objects that page
 * binds, by name, the way a page route does (objectui#13046), and the audit
 * log when the record's object tracks its history, once the page
 * list has answered; the page it picks is the page `RecordDetailView` renders
 * (`usePageAssignment`'s choice). objectstack#36150 — that page is drawn on
 * the desktop full page only: on a phone (below `PHONE_BELOW_WIDTH`, read as
 * the view reads it) the route takes the synthesized page's arm below, as the
 * view does, through the same `authoredRecordPageApplies` (a page named in the
 * URL, and the platform pages that keep their own, still read their page's
 * objects). A record route with no declared record page,
 * or a slotted one, or an authored page off the desktop, reads the whole registry: its synthesized page derives
 * the related lists from every object that points at the record's object, in
 * any package. objectstack#29552 — except for an object the app's navigation
 * reaches: the app bundle holds every object that points at it
 * (`BundledReads.objectsReferencing`), so the route reads those by name, with
 * the object's own names, instead (measured on a production Console: the
 * registry was 553 KB of a console-created app's 888 KB record route).
 * objectstack#29681 — a packaged app reads them through its package scope, as
 * its object routes read their names: the package list, then by name each
 * name it does not hold, an object of another package pointing at the record's
 * among them (the registry was 561 KB of `crm_app`'s 1.58 MB record route).
 * Until the bundle has answered it waits; an object outside the navigation, no
 * bundle, or draft preview reads the registry as before. objectstack#46443 — a
 * slotted page is the synthesized page with its slots filled, so its route reads
 * the objects its slots list too (`recordPageChildObjects`): one that does not
 * point at the record's object is in none of the names above, and
 * `RecordDetailView` leaves out a list whose object it is not handed.
 *
 * An object's create and edit forms and its bare data list
 * (`:objectName/new`, `:objectName/record/:recordId/edit`,
 * `:objectName/data`, objectstack#41809) read the names its list reads: the
 * route's object, its lookup targets and the app's `requiresObject` entries.
 * The edit form names a record but draws none of its related lists, so it is
 * not a record route here.
 *
 * Everywhere else the route reads the whole registry, as before. A record
 * overlay reads it too: the drawer (`?recordId=`) for the related lists'
 * reason, the form (`?form=`) for an object outside the scope. (So did a list
 * whose views opened records in an in-page overlay the URL did not carry —
 * `modal`, `split`, `popover` — until objectstack#26677 retired those modes:
 * every record overlay a list opens is now the drawer, or the split pane a
 * reader prefers, and both are carried by `?recordId=`.) The record drawer
 * reads it BESIDE the route's scope, never instead of it (objectstack#27626):
 * the route keeps its scope and is not held for the registry, which
 * `AppContent` joins to the scope once it has landed. Dropping the scope for
 * the registry had swapped the list for the route skeleton on every first open
 * (remounting it, and re-reading its rows), and handed it new object documents
 * on every open and close. The record form reads it beside the scope too
 * (objectstack#44390): `AppContent` asks {@link readAppObjectScope} without
 * the form's parameters, and the form waits for its own object's definition,
 * not for the registry. Asked with those parameters the answer is still no
 * scope, so the console root's early read has no head start on an address that
 * carries them.
 *
 * An app item without a package id (an app created in the console) has no
 * package to scope by: an object's route reads the same names by name through
 * the names-only scope (objectstack#29416), and so does its root
 * (objectstack#29552): the objects the app's entries require, and the
 * navigation's while the command palette is open, never the whole registry.
 * The root lands on its first entry, which reads its own names; a root with
 * no name to ask reads nothing.
 *
 * Two readers ask the same question with the same answer: `AppContent`, which
 * renders the route, and the console root (`ConsoleShell`), which asks it as
 * soon as the app list lands, so the scope loads beside the session's
 * permission read rather than after it, as the whole list used to.
 */

import { useEffect, useRef } from 'react';
import { matchRoutes, useLocation, useParams } from 'react-router-dom';
import { isRecordPageOf, useAdapter, useMetadata, type AnsweredLoadFailure, type MetadataContextValue } from '@object-ui/react';
import { defaultRecordPageObject } from '@objectstack/spec/browser-safe';
import { APP_ROUTE_METADATA_READS } from './appRouteMetadataReads.js';
import { matchAppBySegment } from '../utils/appRoute.js';
import { COMMAND_PALETTE_PARAM, RECORD_FORM_OBJECT_PARAM, RECORD_FORM_PARAM } from '../urlParams.js';
import type { ReadNamesWithoutViews } from '../hooks/useObjectPresence.js';
import { BUNDLE_MISS, BUNDLE_PENDING, declaredPointerChildren, useBundledReads, type ReferencingRead } from '../providers/bundledReads.js';
import { recordPageChildObjects } from '../views/recordPageChildObjects.js';
import { authoredRecordPageApplies } from '../views/recordPageSurface.js';
import { usePhoneViewport } from '../hooks/usePhoneViewport.js';

type ReadObjectScope = NonNullable<MetadataContextValue['readObjectScope']>;
export type AppObjectScope = ReturnType<ReadObjectScope>;

/**
 * objectui#13052 — what this package's `MetadataProvider` adds to a scope read
 * beside the published shape, a package-local hand-off between it and this
 * module: `failed`, the asked names whose by-name read obtained no answer
 * (reported once nothing else is in flight; `settled` stays false for them),
 * and `refused`, each refused name in `missing` with its ADR-0112 code. A
 * provider that does not carry them (a test double, a host's own) reads as
 * none, which is the behaviour before this card. objectstack#29728 —
 * `answers`, each failed name a server DID answer, with its code and sentence.
 */
interface ScopeReadOutcomes {
  failed?: readonly string[];
  refused?: Readonly<Record<string, string>>;
  answers?: Readonly<Record<string, AnsweredLoadFailure>>;
}

function failedNamesOf(scope: AppObjectScope): readonly string[] {
  return (scope as AppObjectScope & ScopeReadOutcomes).failed ?? [];
}

/**
 * objectstack#29728 — what the server said for the route's failed reads: the
 * answer of the first failed name a server answered, or `null` when none was
 * (the route keeps its network sentence).
 */
function failedAnswerOf(scope: AppObjectScope): AnsweredLoadFailure | null {
  const answers = (scope as AppObjectScope & ScopeReadOutcomes).answers;
  if (!answers) return null;
  for (const name of failedNamesOf(scope)) {
    if (answers[name]) return answers[name];
  }
  return null;
}

function refusalOf(scope: AppObjectScope, name: string | undefined): AppObjectScopeRead['routeObjectRefusal'] {
  if (!name || !scope.missing.includes(name)) return null;
  const code = (scope as AppObjectScope & ScopeReadOutcomes).refused?.[name];
  return code ? { objectName: name, code } : null;
}

/**
 * Whether the route may render on this read of the names it waits for: they
 * answered, or their reads failed and nothing else is in flight (objectui#13052:
 * a failed read settles the route, which draws the failure, never the splash).
 */
function routeReadDone(scope: AppObjectScope): boolean {
  return scope.settled || failedNamesOf(scope).length > 0;
}

/**
 * objectstack#41809 — the routes that draw one object's form or its bare data
 * list (`RecordFormPage`, `ObjectDataPage`): the object's definition and its
 * lookup targets, which its list route reads too. Measured on a dev CRM, the
 * create form read the whole object registry (741 KB) for that one object.
 */
const OBJECT_FORM_ROUTES: readonly string[] = [':objectName/new', ':objectName/data', ':objectName/record/:recordId/edit'];

/**
 * The routes under `/apps/:appName` whose element, and the chrome around it,
 * read the app's object scope: the app's root (its landing reads only the
 * navigation's gates), an object's list, its create and edit forms and its
 * bare data list ({@link OBJECT_FORM_ROUTES}), a page, and a record
 * (objectui#13046: the objects its declared record page binds). Paths as
 * `APP_ROUTE_METADATA_READS` spells them, and matched against that table, so a
 * more specific route (`search`, `create-app`, a host route) is never taken
 * for `:objectName`.
 */
export const APP_OBJECT_SCOPE_ROUTES: readonly string[] = [
  '/',
  ':objectName',
  ':objectName/view/:viewId',
  ':objectName/new',
  ':objectName/data',
  ':objectName/record/:recordId/edit',
  'page/:pageName',
  ':objectName/record/:recordId',
  ':objectName/record/:recordId/page/:pageName',
  'dashboard/:dashboardName',
];

function matchObjectScopeRoute(
  subPath: string,
  hostPaths: readonly string[],
): { objectName?: string; pageName?: string; recordId?: string; dashboardName?: string } | null {
  const routes = [...APP_ROUTE_METADATA_READS.map(({ path }) => ({ path })), ...hostPaths.map((path) => ({ path }))];
  const matches = matchRoutes(routes, `/${subPath.replace(/^\/+/, '')}`);
  const match = matches?.[matches.length - 1];
  if (!match || !APP_OBJECT_SCOPE_ROUTES.includes(match.route.path)) return null;
  return {
    objectName: match.params.objectName,
    pageName: match.params.pageName,
    // objectstack#41809 — the edit form names a record, but draws no record
    // page: it reads its object's names as the object's list does.
    recordId: OBJECT_FORM_ROUTES.includes(match.route.path) ? undefined : match.params.recordId,
    dashboardName: match.params.dashboardName,
  };
}

/** The route paths whose element is `ObjectView`, the list page of an object. */
const OBJECT_VIEW_ROUTES: readonly string[] = [':objectName', ':objectName/view/:viewId'];

/**
 * objectstack#35535 — the object whose list `ObjectView` draws on the route at
 * `subPath` (below `/apps/:appName`), or `undefined` on every other route.
 * Matched against the same table as the scope's routes, so a static or host
 * route that shadows `:objectName` (`search`, `reports`) is not one.
 */
export function objectViewRouteObject(subPath: string, hostPaths: readonly string[] = []): string | undefined {
  const routes = [...APP_ROUTE_METADATA_READS.map(({ path }) => ({ path })), ...hostPaths.map((path) => ({ path }))];
  const matches = matchRoutes(routes, `/${subPath.replace(/^\/+/, '')}`);
  const match = matches?.[matches.length - 1];
  if (!match || !OBJECT_VIEW_ROUTES.includes(match.route.path)) return undefined;
  return match.params.objectName || undefined;
}

/** An adapter that reads an object's saved views (`ObjectStackAdapter`). */
type ObjectViewRowsHost = {
  listViews?: unknown;
  listViewOverrides?: (objectName: string) => Promise<unknown>;
};

/**
 * objectstack#35535 — start the read of `objectName`'s published views that
 * `ObjectView` sends when its list mounts, so it runs while the list's lazy
 * modules still load instead of after them.
 *
 * It is the reader's own call, never a second read: `ObjectView` asks
 * `listViewOverrides(objectName)` and `listViews(objectName)`, and outside a
 * draft preview the adapter answers both from one stored, shared one-object
 * read (`GET /meta/view?object=OBJECT`, or the stored `/meta/view` list it
 * narrows). A reader asking while this is on the wire joins it; one asking
 * after it landed reads what it stored. A failure is not stored, so the
 * reader that asks next asks again and sees it, as it did before.
 *
 * An adapter without both readers is left alone.
 */
export function prefetchObjectViewRows(dataSource: unknown, objectName: string): void {
  const host = dataSource as ObjectViewRowsHost | null | undefined;
  if (!host || typeof host.listViews !== 'function' || typeof host.listViewOverrides !== 'function') return;
  // Nobody waits on it: a failure is the reader's to see when it asks.
  host.listViewOverrides.call(host, objectName).catch(() => undefined);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

type BlockObjectArms = (props: Record<string, unknown>) => unknown[];

/**
 * The object names a block's own renderer reads off its `properties` bag,
 * beyond the `objectName` and data-source arms every block shares
 * (objectui#12980). Keyed by the spec's block type; each reads what its
 * renderer reads as an object, and nothing else:
 *
 *  - `element:metadata_viewer` — `object`, which the state-machine view reads
 *    by name (`useMetadataItem('object', object)`); the flow and permission
 *    views do not read it.
 *  - `record:line_items` — `childObject`, the object whose rows the panel
 *    lists and whose schema it reads, and `parentObject`, the object the
 *    panel's save writes the parent leg to.
 *  - `row-table` — the `object` of each `rowActions` entry of
 *    `type: 'object_action'`, whose declared action the block draws and runs
 *    (objectstack#41401).
 *
 * ⛔ `record:related_list`'s `add.picker.object` is not here: the panel reads
 * it only once the user opens the picker, never while the page renders, so
 * collecting it would hold the route on a read its open does not use.
 */
const BLOCK_OBJECT_ARMS: ReadonlyMap<string, BlockObjectArms> = new Map<string, BlockObjectArms>([
  ['element:metadata_viewer', (props) => (props.type === 'state_machine' ? [props.object] : [])],
  ['record:line_items', (props) => [props.childObject, props.parentObject]],
  ['row-table', (props) => (Array.isArray(props.rowActions) ? props.rowActions : [])
    .map((action) => (isRecord(action) && action.type === 'object_action' ? action.object : undefined))],
]);

/**
 * The objects a page definition binds (objectui#12980), derived from the page
 * itself, never listed by hand: the page's own `object` (a record page), its
 * interface source (`interfaceConfig.source`), and, at any depth of its
 * regions and blocks, every `objectName`, every `dataSource.object` and
 * `parentDataSource.object` (`ElementDataSourceSchema`), every `data.object`
 * of the `ViewDataSchema` object arm (`data: { provider: 'object', object }`,
 * the record source the `object-*` blocks resolve first), and the object arms
 * a block's renderer reads off its `properties` ({@link BLOCK_OBJECT_ARMS}).
 * Only a string names an object: an expression envelope or any other value
 * binds none, and neither does an `api` data source. A block that names an
 * object some other way reads it by name when it asks (`PageView`).
 */
export function pageObjectNames(page: unknown): string[] {
  const out = new Set<string>();
  const add = (value: unknown) => {
    if (typeof value === 'string' && value) out.add(value);
  };
  const walk = (node: unknown, key: string | undefined) => {
    if (Array.isArray(node)) {
      for (const item of node) walk(item, key);
      return;
    }
    if (!isRecord(node)) return;
    add(node.objectName);
    if (key === 'dataSource' || key === 'parentDataSource') add(node.object);
    if (key === 'interfaceConfig') add(node.source);
    // `data` as one config object, never an array of pre-fetched records.
    if (isRecord(node.data) && node.data.provider === 'object') add(node.data.object);
    const arms = typeof node.type === 'string' ? BLOCK_OBJECT_ARMS.get(node.type) : undefined;
    if (arms && isRecord(node.properties)) arms(node.properties).forEach(add);
    for (const [childKey, child] of Object.entries(node)) walk(child, childKey);
  };
  if (page && typeof page === 'object') add((page as Record<string, unknown>).object);
  walk(page, undefined);
  return [...out];
}

/** No objects, and nothing to wait for: a page that binds none, in an app with no package. */
const NO_OBJECT_SCOPE: AppObjectScope = Object.freeze({
  objects: [],
  served: [],
  missing: [],
  settled: true,
}) as unknown as AppObjectScope;

/** The page has not landed yet: nothing is known, and nothing is read. */
const PENDING_OBJECT_SCOPE: AppObjectScope = Object.freeze({
  objects: [],
  served: [],
  missing: [],
  settled: false,
}) as unknown as AppObjectScope;

/** The page definition a page route resolves to, and whether the `page` type has answered. */
export interface PageRead {
  page: unknown;
  settled: boolean;
}

/**
 * The objects a page reads (objectui#12980): the names it binds, plus
 * `extraNames` (the chrome's, or what a block asked for), by name. In an app
 * that names a package they ride its scope, so the package list the chrome
 * reads anyway is read once; without one they are the names-only scope. No
 * name at all, and no package, reads nothing. `ready` is true once the page's
 * own objects have answered; the extras and the lookup targets of the page's
 * objects are asked beside them and not waited for.
 */
export function readPageObjectScope(
  readObjectScope: ReadObjectScope,
  app: Record<string, any> | undefined,
  page: unknown,
  extraNames: readonly string[] = [],
  /**
   * A record route's declared page: the record's object. Its names are read by
   * name, never beside the package list (objectstack#41809).
   */
  recordObjectName?: string,
): { scope: AppObjectScope; ready: boolean; failedNames: readonly string[]; failedAnswer: AnsweredLoadFailure | null } {
  const packageId = !recordObjectName && typeof app?._packageId === 'string' && app._packageId ? app._packageId : undefined;
  const read = (names: readonly string[]): AppObjectScope =>
    packageId ? readObjectScope({ packageId, names }) : names.length > 0 ? readObjectScope({ names }) : NO_OBJECT_SCOPE;
  const bound = pageObjectNames(page);
  const boundRead = read(bound);
  const ready = routeReadDone(boundRead);
  const names = [...new Set([...bound, ...extraNames])];
  const first = read(names);
  // The object whose field-change history the page's feed blocks draw
  // (`record:discussion`, `record:chatter`, `record:activity`): the record
  // view offers it only when the objects it is handed hold the audit log. It
  // rides the lookup targets' one presence read, which leaves it out for a
  // caller who may not read it. The route does not wait for it: a feed block
  // offers its Field Changes filter once the object lands.
  const recordDef = recordObjectName ? first.objects.find((o: any) => o?.name === recordObjectName) : undefined;
  const lookups = servedByName(readObjectScope, packageId, names, [
    ...bound.flatMap((name) => lookupTargetNames(first.objects.find((o: any) => o?.name === name))),
    ...(recordDef ? recordStreamObjectNames(recordDef) : []),
    // objectstack#43809 — New task and New note about the record are offered
    // off these definitions (`RecordPageShortcuts`), whatever the page draws.
    ...(recordDef && recordObjectName ? declaredPointerChildren(recordDef, recordObjectName) : []),
  ]);
  if (recordObjectName) {
    // objectstack#42128 — a record route's lookup targets are asked without
    // views, as an object's route asks them (objectstack#29551,
    // `readObjectRouteNames`): a lookup cell links and names its target and
    // reads none of its views, and a target outside the app bundle
    // (`sys_user`) asked with views read the whole `/meta/view` list, which
    // went out ahead of the record's own request on every open. They join
    // the names-only scope's objects as they land.
    const targets = [...new Set(lookups)].filter((name) => !names.includes(name));
    if (targets.length > 0) (readObjectScope as ReadNamesWithoutViews)({ names: targets, views: false });
    return { scope: first, ready, failedNames: failedNamesOf(boundRead), failedAnswer: failedAnswerOf(boundRead) };
  }
  return {
    scope: lookups.length > 0 ? read([...new Set([...names, ...lookups])]) : first,
    ready,
    failedNames: failedNamesOf(boundRead),
    failedAnswer: failedAnswerOf(boundRead),
  };
}

/**
 * objectstack#28784 — the objects a dashboard definition names: each widget's
 * `requiresObject`, else its `object` (the pre-ADR-0021 inline arm), which is
 * what `DashboardView`'s capability gate reads to hide a widget whose object
 * this runtime does not register. Nothing else on a dashboard reads an object
 * definition off the metadata context: a dataset-bound widget learns its base
 * object from its query's answer, never from the registry.
 */
export function dashboardObjectNames(dashboard: unknown): string[] {
  const widgets = isRecord(dashboard) && Array.isArray(dashboard.widgets) ? dashboard.widgets : [];
  const out = new Set<string>();
  for (const widget of widgets) {
    if (!isRecord(widget)) continue;
    const required = widget.requiresObject ?? widget.object;
    if (typeof required === 'string' && required) out.add(required);
  }
  return [...out];
}

/**
 * `readObjectScope` with the provider's package-local `batch: true` hand-off
 * beside `views: false` (objectstack#29444, `MetadataProvider`): the names not
 * asked yet are asked in one `GET /meta/object?names=` request, whose answer
 * leaves an absent name out instead of answering it 404.
 */
type ReadNamesInOneRequest = (
  scope: { names: readonly string[]; views: false; batch: true },
) => ReturnType<ReadNamesWithoutViews>;

/**
 * objectstack#28784 — whether this runtime registers the objects a
 * dashboard's widgets require ({@link dashboardObjectNames}): those names
 * alone, without views (a presence answer: `missing` lists the names the
 * server answered without a definition). No name asks nothing and is settled
 * at once, so a dashboard that names none never waits for anything.
 *
 * Asked in ONE `?names=` read, never by name: a widget's `requiresObject` is
 * by contract a name this runtime may not register (a cloud-only object on a
 * single-environment boot), and the list door answers such a name by leaving
 * it out, where a by-name read answers it 404 on every open of the dashboard.
 */
export function readDashboardWidgetObjects(readObjectScope: ReadObjectScope, dashboard: unknown): AppObjectScope {
  const names = dashboardObjectNames(dashboard);
  if (names.length === 0) return NO_OBJECT_SCOPE;
  return (readObjectScope as unknown as ReadNamesInOneRequest)({ names, views: false, batch: true });
}

/**
 * objectstack#28784 — the objects a dashboard route reads: the names its
 * widgets require plus `extraNames` (the chrome's), by name, riding the app's
 * package scope when the app names a package, as a page route's do. `ready`
 * is true once the widgets' names have answered ({@link
 * readDashboardWidgetObjects}): the widgets' dataset queries wait for nothing
 * else. No lookup targets are asked: no widget reads them.
 *
 * A widget's name joins the route's scope only once that presence read has
 * answered it served: a name the runtime does not register is never asked by
 * name.
 */
export function readDashboardObjectScope(
  readObjectScope: ReadObjectScope,
  app: Record<string, any> | undefined,
  dashboard: unknown,
  extraNames: readonly string[] = [],
): { scope: AppObjectScope; ready: boolean; failedNames: readonly string[]; failedAnswer: AnsweredLoadFailure | null } {
  const packageId = typeof app?._packageId === 'string' && app._packageId ? app._packageId : undefined;
  const widgetRead = readDashboardWidgetObjects(readObjectScope, dashboard);
  const ready = routeReadDone(widgetRead);
  const served = new Set(widgetRead.objects.map((o: any) => o?.name).filter((n: unknown): n is string => typeof n === 'string'));
  const widgetNames = ready ? dashboardObjectNames(dashboard).filter((name) => served.has(name)) : [];
  const names = [...new Set([...widgetNames, ...extraNames])];
  const scope = packageId
    ? readObjectScope({ packageId, names })
    : names.length > 0
      ? readObjectScope({ names })
      : NO_OBJECT_SCOPE;
  return {
    scope,
    ready,
    failedNames: failedNamesOf(widgetRead),
    failedAnswer: failedAnswerOf(widgetRead),
  };
}

/** The dashboard a dashboard route resolves to, and whether it is known yet (objectstack#28784). */
export interface DashboardRead {
  dashboard: unknown;
  settled: boolean;
}

/**
 * The pages a record page of the route's object is picked from, and whether
 * they are in hand (objectui#13046): the object's own pages
 * (`readRecordPages`, objectstack#42128) where the provider offers them, else
 * the page list and whether the `page` type has answered.
 */
export interface PagesRead {
  pages: readonly unknown[];
  settled: boolean;
}

/**
 * The record page a record route of `objectName` renders (objectui#13046), as
 * `RecordDetailView` picks it through `usePageAssignment`: the page the route
 * names, when it is a record page of the object; otherwise the page scoped to
 * the route's app (`PageSchema.apps`, read by the app's NAME, never the route
 * segment), else the object's default record page (`defaultRecordPageObject`),
 * else its first record page that is not a print page (one that declares
 * `print`).
 *
 * `page` is that page when it is a full one. A slotted page, or none, leaves it
 * `null`: the view synthesizes that page, and derives its related
 * lists from every object that points at the record's object. So does a full
 * page where it does not apply (objectstack#36150): on a phone or embedded,
 * unless the URL names it or the object keeps its own page
 * (`authoredRecordPageApplies`). `slotObjects` are the objects a slotted page's
 * slots list (objectstack#46443); its slots are drawn on every surface.
 */
function declaredRecordPage(
  pages: readonly unknown[],
  objectName: string,
  pageName: string | undefined,
  appName: string | undefined,
  phone: boolean,
  embedded: boolean,
): { page: unknown; slotObjects: readonly string[] } {
  const page = pageName
    ? pages.find((p) => isRecord(p) && p.name === pageName && isRecordPageOf(p, objectName))
    : (() => {
        const candidates = pages.filter((p) => isRecordPageOf(p, objectName));
        const scoped = appName ? candidates.find((p) => defaultRecordPageObject(p, appName) === objectName) : undefined;
        return scoped ?? candidates.find((p) => defaultRecordPageObject(p) === objectName) ?? candidates.find((p) => !(isRecord(p) && isRecord(p.print)));
      })();
  if (!isRecord(page)) return { page: null, slotObjects: NO_NAMES };
  if (page.kind === 'slotted') return { page: null, slotObjects: recordPageChildObjects(page.slots) };
  const applies = authoredRecordPageApplies({ embedded, phone, objectName, requestedPageName: pageName });
  return { page: applies ? page : null, slotObjects: NO_NAMES };
}

/**
 * The record form overlay the URL carries. The record drawer (`?recordId=`)
 * is not one here (objectstack#27626). The route under either keeps its scope:
 * `AppContent` leaves the form's parameters out of what it asks with
 * (objectstack#44390) and reads the whole registry beside the scope.
 */
function hasRecordFormOverlay(search: string): boolean {
  const sp = new URLSearchParams(search);
  return sp.has(RECORD_FORM_PARAM) || sp.has(RECORD_FORM_OBJECT_PARAM);
}

/**
 * The objects an object's drawn lookup and master-detail fields point at.
 *
 * A target is read for the cell that links and names it, so a field declared
 * `hidden: true` asks for none: no surface this scope serves draws it. That
 * includes the injected system scope anchors (`organization_id` and
 * `owning_company_id`), which point at `sys_organization` and
 * `sys_business_unit` from every object; asking their definitions read nothing
 * a page draws, and for a caller the object read check refuses, the metadata
 * door answers that definition as absent (ADR-0106 as amended by ruling record
 * 6787890900), so the read answered 404 on every route of every object.
 */
function lookupTargetNames(def: any): string[] {
  const fields = def?.fields;
  const defs: any[] = Array.isArray(fields) ? fields : Object.values((fields ?? {}) as Record<string, any>);
  const out = new Set<string>();
  for (const field of defs) {
    if (field?.hidden === true) continue;
    if ((field?.type === 'lookup' || field?.type === 'master_detail') && typeof field.reference === 'string' && field.reference) {
      out.add(field.reference);
    }
  }
  return [...out];
}

/** What {@link readObjectPresence} answers: the presence read, and the names the package list holds. */
export interface ObjectPresenceRead {
  /**
   * The `?names=` read's scope (`objects` the names it answered served,
   * `missing` the ones it left out), or an empty settled one when nothing is
   * asked. Its arrays keep one identity until a read lands, so a reader may
   * key a memo on them.
   */
  presence: { objects: readonly unknown[]; missing: readonly string[]; settled: boolean };
  /** The names the app's package list holds (none in an app with no package); `null` until that list has answered. */
  held: ReadonlySet<string> | null;
}

const NO_NAMES: readonly string[] = [];
const NO_NAMES_HELD: ReadonlySet<string> = new Set();
const NO_PRESENCE = Object.freeze({ objects: Object.freeze([]) as readonly unknown[], missing: Object.freeze([]) as readonly string[], settled: true });

/**
 * objectstack#34188, objectstack#34244 — whether this runtime registers the
 * objects in `names`, asked so that an object it does not register is never
 * asked by name. A lookup may point at, and an app entry's `requiresObject`
 * names, an object the host does not register at all (the control plane
 * registers no `sys_business_unit`, a Free environment no
 * `sys_approval_request`), and a by-name read answers such a name 404 on every
 * open of the route.
 *
 * With a `packageId` (a page or dashboard route, which reads that package's
 * list anyway), the names the package list holds are registered and asked
 * nothing more; the others wait for that list. objectstack#41809 — every other
 * reader passes none: the chrome and the object, form and record routes never
 * wait for a package list, and a name the entered app's bundle holds is
 * answered from it.
 * The rest are asked in ONE `GET /meta/object?names=` read, which leaves an
 * absent name out ({@link readDashboardWidgetObjects}'s read,
 * objectstack#29444). One rule for both arms: every reader that asks these
 * names (the route's scope, the sidebar's capability gate, the served view
 * items, the `nav:menu` block) asks them here, so the same names share one
 * request.
 */
export function readObjectPresence(
  readObjectScope: ReadObjectScope,
  packageId: string | undefined,
  names: readonly string[],
): ObjectPresenceRead {
  let held: ReadonlySet<string> = NO_NAMES_HELD;
  if (packageId) {
    const own = (readObjectScope as ReadNamesWithoutViews)({ packageId, views: false });
    if (!own.settled) return { presence: { ...NO_PRESENCE, settled: false }, held: null };
    held = new Set(own.served.map((o: any) => o?.name).filter((n: unknown): n is string => typeof n === 'string'));
  }
  const ask = [...new Set(names)].filter((name) => !!name && !held.has(name));
  if (ask.length === 0) return { presence: NO_PRESENCE, held };
  return { presence: (readObjectScope as unknown as ReadNamesInOneRequest)({ names: ask, views: false, batch: true }), held };
}

/**
 * The `candidates` a route asks by name: those among its `known` names (asked
 * by name anyway: its object, the objects its page binds), and of the rest
 * only those {@link readObjectPresence} has answered registered. A name joins
 * the by-name scope once that read has answered it served; until then, and
 * when it is absent, it is not asked.
 */
function servedByName(
  readObjectScope: ReadObjectScope,
  packageId: string | undefined,
  known: readonly string[],
  candidates: readonly string[],
): string[] {
  if (candidates.length === 0) return [];
  const asked = new Set(known);
  const unknown = candidates.filter((name) => !asked.has(name));
  if (unknown.length === 0) return [...candidates];
  const { presence, held } = readObjectPresence(readObjectScope, packageId, unknown);
  if (!held) return candidates.filter((name) => asked.has(name));
  const served = new Set(presence.objects.map((o: any) => o?.name).filter((n: unknown): n is string => typeof n === 'string'));
  return candidates.filter((name) => asked.has(name) || held.has(name) || served.has(name));
}

/**
 * The objects an app's entries require ({@link appRequiredObjectNames}) that
 * its route asks by name: only those this runtime registers
 * ({@link readObjectPresence}). An entry whose object is absent is hidden by
 * the sidebar's gate, which reads the same presence answer. objectstack#41809
 * — asked of the presence read alone, in a packaged app too, as the gate asks
 * them: no package list is waited for.
 */
export function servedRequiredObjectNames(
  readObjectScope: ReadObjectScope,
  app: Record<string, unknown> | undefined,
): string[] {
  return servedByName(readObjectScope, undefined, [], appRequiredObjectNames(app));
}

/** The names a navigation tree carries under `key` on its entries, at every group depth. */
export function navigationNames(navigation: unknown, pick: (item: Record<string, unknown>) => unknown): string[] {
  const out: string[] = [];
  const walk = (items: unknown) => {
    if (!Array.isArray(items)) return;
    for (const item of items as Array<Record<string, unknown>>) {
      const name = item ? pick(item) : undefined;
      if (typeof name === 'string' && name) out.push(name);
      walk(item?.children);
    }
  };
  walk(navigation);
  return out;
}

/** {@link navigationNames} over an app's `navigation` and every `areas[].navigation`. */
export function appEntryNames(app: Record<string, unknown> | undefined, pick: (item: Record<string, unknown>) => unknown): string[] {
  const areas: unknown[] = Array.isArray(app?.areas) ? app.areas : [];
  return [
    ...navigationNames(app?.navigation, pick),
    ...areas.flatMap((area) => navigationNames(isRecord(area) ? area.navigation : undefined, pick)),
  ];
}

/**
 * The objects an app's entries require (`requiresObject`), in its `navigation`
 * and in every `areas[].navigation`: the sidebar draws and gates both
 * (objectui#12980). objectstack#34244 — asked first in the presence read
 * ({@link readObjectPresence}), so one this runtime does not register is never
 * asked by name, and the gate hides its entry on that answer.
 */
export function appRequiredObjectNames(app: Record<string, unknown> | undefined): string[] {
  return appEntryNames(app, (item) => item.requiresObject);
}

/**
 * The objects the app's entries open, in its `navigation` and in every
 * `areas[].navigation` (objectstack#46443), which the command palette reads
 * while it is open. objectstack#34244 — an entry that requires the object it
 * opens is gated on it, so that object is asked by name only once the presence
 * read has answered it served ({@link servedRequiredObjectNames}).
 */
function paletteObjectNames(readObjectScope: ReadObjectScope, app: Record<string, unknown> | undefined): string[] {
  const opened = appEntryNames(app, (item) => (item.type === 'object' ? item.objectName : undefined));
  const required = new Set(appRequiredObjectNames(app));
  if (!opened.some((name) => required.has(name))) return opened;
  const served = new Set(servedRequiredObjectNames(readObjectScope, app));
  return opened.filter((name) => !required.has(name) || served.has(name));
}

export interface AppObjectScopeRead {
  /** The route reads a scope when its app names a package: an app route on the scope list, no record form overlay. */
  candidate: boolean;
  /** The app's object scope, or `null` when this route reads the whole registry. */
  scope: AppObjectScope | null;
  /**
   * The route can render: the package list and the route's own object have
   * answered. The other names (lookup targets, required objects, the
   * palette's) are asked beside it, not waited for: until they land, a lookup
   * cell draws its value without a link, and a `requiresObject` entry stays
   * shown, as it did while the whole list loaded. A route object whose read
   * failed counts as answered here (objectui#13052): see `failedNames`.
   */
  ready: boolean;
  /**
   * objectui#13052 — the names the route waits for (its object, or the
   * objects its page binds) whose by-name read obtained no answer. The route
   * draws its failed-read state for them, with a Retry that asks them again.
   */
  failedNames: readonly string[];
  /**
   * objectstack#29728 — what the server said for those failed reads, when one
   * answered them (a 5xx, a 404 with a code this build does not know): its
   * code and sentence, which the failed-read state draws in place of the
   * network sentence. `null` when no server answered, or nothing failed.
   */
  failedAnswer: AnsweredLoadFailure | null;
  /**
   * objectui#13052 — the ADR-0112 code the server refused the route's own
   * object with, when it answered with a refusal rather than a plain absence
   * (`OBJECT_PACKAGE_DISABLED`); `null` otherwise.
   */
  routeObjectRefusal: { objectName: string; code: string } | null;
  /**
   * objectstack#41788 — on a record route whose scope is still pending (the
   * page list is on the wire), the route object's definition when the read
   * started beside the page list already holds it. The record route starts
   * the page's first request off it (`useRecordRouteFirstPaint`) instead of
   * waiting for the page list. Absent on every other read: there the scope's
   * own objects carry it.
   */
  routeObject?: unknown;
}

const NOT_READ = { failedNames: [] as readonly string[], failedAnswer: null, routeObjectRefusal: null };

/**
 * The object scope the route at `subPath` (below `/apps/:appName`) reads, in
 * `app`. Reading it starts what it needs (see `readObjectScope`).
 */
export function readAppObjectScope(
  readObjectScope: ReadObjectScope | undefined,
  app: Record<string, any> | undefined,
  subPath: string,
  search: string,
  hostPaths: readonly string[] = [],
  readPage?: (pageName: string) => PageRead,
  readPages?: (objectName: string) => PagesRead,
  readDashboard?: (dashboardName: string) => DashboardRead,
  readObjectsReferencing?: (objectName: string) => ReferencingRead,
  /** objectstack#36150 — the viewport is a phone's (`usePhoneViewport`), as the record view reads it. */
  phone = false,
  /** objectstack#46443 — the record is embedded in another page ({@link useEmbeddedRecordObjects}), never the route itself. */
  embedded = false,
): AppObjectScopeRead {
  const route = matchObjectScopeRoute(subPath, hostPaths);
  const candidate = !!route && !!readObjectScope && !hasRecordFormOverlay(search);
  const packageId = typeof app?._packageId === 'string' && app._packageId ? app._packageId : undefined;
  if (candidate && readObjectScope && route && route.dashboardName !== undefined) {
    // objectstack#28784 — a dashboard route: the app list, then the dashboard
    // (bundle-first), then the objects its widgets require, by name. Never
    // the whole registry.
    if (!app) return { candidate, scope: null, ready: false, ...NOT_READ };
    const dashboardRead = readDashboard?.(route.dashboardName);
    if (!dashboardRead?.dashboard) {
      // Not known yet: the package list starts beside it. Known absent:
      // `DashboardView` draws its not-found or its refusal, and reads no object.
      if (dashboardRead?.settled) return { candidate, scope: NO_OBJECT_SCOPE, ready: true, ...NOT_READ };
      return { candidate, scope: packageId ? readObjectScope({ packageId }) : PENDING_OBJECT_SCOPE, ready: false, ...NOT_READ };
    }
    const extra = servedRequiredObjectNames(readObjectScope, app);
    if (new URLSearchParams(search).has(COMMAND_PALETTE_PARAM)) {
      extra.push(...paletteObjectNames(readObjectScope, app));
    }
    return { candidate, ...readDashboardObjectScope(readObjectScope, app, dashboardRead.dashboard, extra), routeObjectRefusal: null };
  }
  if (candidate && readObjectScope && route && route.recordId !== undefined && route.objectName) {
    // objectui#13046 — a record route: the app list, then the page list, then
    // either the objects the record's declared page binds, by name, or the
    // whole registry.
    if (!app) return { candidate, scope: null, ready: false, ...NOT_READ };
    const pagesRead = readPages?.(route.objectName);
    // objectstack#46443 — an embedded record draws the standard page whatever
    // its pages are, so its names start beside them; it is drawn once they say
    // what a slotted page lists.
    const standardPage =
      embedded && !authoredRecordPageApplies({ embedded, phone, objectName: route.objectName, requestedPageName: route.pageName });
    if (!pagesRead?.settled && !standardPage) {
      // objectstack#35455 — the route's object starts beside the page list
      // instead of one round trip after it: both arms that read it (a declared
      // page, and a synthesized page the bundle can say the related objects
      // of) ask it first, so it is the same read, earlier. The whole-registry
      // arm, taken exactly when the bundle answers no related objects, starts
      // nothing here. objectstack#41809 — by name, never the package list;
      // and once its definition is in hand (the bundle answers it in this
      // read), the names its page asks beside it (lookup targets, stream
      // objects) are asked in the presence read now, with the chrome's names,
      // rather than in a request of their own once the page list lands.
      let routeObject: unknown;
      if (readObjectsReferencing && readObjectsReferencing(route.objectName).state !== 'miss') {
        const def = readObjectScope({ names: [route.objectName] }).objects.find((o: any) => o?.name === route.objectName);
        if (def) readObjectPresence(readObjectScope, undefined, [...lookupTargetNames(def), ...recordStreamObjectNames(def), RECORD_REACTION_OBJECT]);
        routeObject = def;
      }
      return { candidate, scope: PENDING_OBJECT_SCOPE, ready: false, ...NOT_READ, ...(routeObject ? { routeObject } : {}) };
    }
    const { page, slotObjects } = declaredRecordPage(
      pagesRead?.pages ?? [], route.objectName, route.pageName, typeof app.name === 'string' ? app.name : undefined, phone, embedded,
    );
    if (!page) {
      // objectstack#29552 — the synthesized page: its related lists are
      // derived from every object that points at the record's object, which
      // the app bundle holds for an object the app's navigation reaches. Those
      // are read by name with the route's own names (a bundled object is
      // answered from the bundle, asked of no route), in a packaged app too
      // (objectstack#41809). A bundle that cannot say reads the registry.
      const referencing = readObjectsReferencing?.(route.objectName);
      if (referencing?.state === 'pending') return { candidate, scope: PENDING_OBJECT_SCOPE, ready: false, ...NOT_READ };
      if (referencing?.state !== 'hit') return { candidate, scope: null, ready: false, ...NOT_READ };
      const read = readObjectRouteNames(
        readObjectScope, app, route.objectName, search, referencing.value, true, referencing.byServer === true, slotObjects,
      );
      return { candidate, ...read, ready: read.ready && pagesRead?.settled === true };
    }
    const extra = [route.objectName, ...servedRequiredObjectNames(readObjectScope, app)];
    if (new URLSearchParams(search).has(COMMAND_PALETTE_PARAM)) {
      extra.push(...paletteObjectNames(readObjectScope, app));
    }
    return { candidate, ...readPageObjectScope(readObjectScope, app, page, extra, route.objectName), routeObjectRefusal: null };
  }
  if (candidate && readObjectScope && route && route.pageName !== undefined) {
    // objectui#12980 — a page route: the app list first (it names the
    // package), then the page, then the objects the page binds.
    if (!app) return { candidate, scope: null, ready: false, ...NOT_READ };
    const pageRead = readPage?.(route.pageName);
    if (!pageRead?.page) {
      // Not landed: the package list starts beside the page. Landed without
      // the page: `PageView` draws its not-found, and reads no object.
      if (pageRead?.settled) return { candidate, scope: NO_OBJECT_SCOPE, ready: true, ...NOT_READ };
      return { candidate, scope: packageId ? readObjectScope({ packageId }) : PENDING_OBJECT_SCOPE, ready: false, ...NOT_READ };
    }
    const extra = servedRequiredObjectNames(readObjectScope, app);
    if (new URLSearchParams(search).has(COMMAND_PALETTE_PARAM)) {
      extra.push(...paletteObjectNames(readObjectScope, app));
    }
    return { candidate, ...readPageObjectScope(readObjectScope, app, pageRead.page, extra), routeObjectRefusal: null };
  }
  if (!candidate || !readObjectScope || !route) return { candidate, scope: null, ready: false, ...NOT_READ };
  // objectstack#29416 — an object's route reads its names by name through the
  // names-only scope (the route's object, its lookup targets and the app's
  // `requiresObject` entries). objectstack#29552 — so does the app's root,
  // with no route object: measured on a production Console, a console-created
  // app's root read the whole object registry (553 KB on app-crm) before it
  // landed on its first entry. objectstack#41809 — in an app that names a
  // package as well: its package list (314 KB on HotCRM) held the objects the
  // bundle already holds, and held the lookup targets' presence read back a
  // round trip. Until the app list names the app, nothing is read.
  if (!app) return { candidate, scope: null, ready: false, ...NOT_READ };
  return { candidate, ...readObjectRouteNames(readObjectScope, app, route.objectName, search) };
}

/**
 * An app route's object names, read through the names-only scope
 * (objectstack#29416; in a packaged app too since objectstack#41809): the route's object (`objectName`, none on the app's
 * root), the objects the app's own navigation and area entries require (the
 * sidebar's capability gate answers from this scope), the navigation's objects
 * while the command palette is open, and the route object's lookup targets.
 * Only the route's object holds the route. `relatedNames` (objectstack#29552:
 * the objects that point at a record's object, whose related lists its
 * synthesized page draws) are asked with the route's names, and the route
 * waits for them as it waits for its own object. `synthesizedRecordPage`
 * (objectstack#29878): the route is a record route with no declared record
 * page, whose synthesized page also reads the objects its record streams need
 * ({@link recordStreamObjectNames}); the route waits for those too.
 * `relatedLinks` (objectstack#42692): the related objects are not the app
 * bundle's, so what their rows link to is asked beside them, and not waited for
 * ({@link askLinkTargets}). `slotObjects` (objectstack#46443): the objects the
 * slots of the object's slotted page list. The route waits for what the
 * presence read says of them, because the page leaves out a list whose object
 * it is not handed: absent must never mean not asked. It means what that read
 * can tell: not registered, or not for this reader, or a read that failed.
 */
function readObjectRouteNames(
  readObjectScope: ReadObjectScope,
  app: Record<string, any> | undefined,
  objectName: string | undefined,
  search: string,
  relatedNames: readonly string[] = [],
  synthesizedRecordPage = false,
  relatedLinks = false,
  slotObjects: readonly string[] = [],
): Omit<AppObjectScopeRead, 'candidate'> {
  // With no name, nothing: the provider reads an empty names-only ask as the
  // whole registry (objectstack#29552, an app's root).
  const read = (names: readonly string[]): AppObjectScope =>
    names.length > 0 ? readObjectScope({ names }) : NO_OBJECT_SCOPE;
  const routeRead = read(objectName ? [objectName] : []);
  // objectstack#42692 — a synthesized page also draws the record pointers its
  // object's own `relatedLists` names: the app bundle's answer carries them,
  // the server's reference read cannot see them.
  if (synthesizedRecordPage && objectName) {
    relatedNames = withDeclaredPointers(relatedNames, routeRead.objects.find((o: any) => o?.name === objectName), objectName);
  }
  const ready =
    routeReadDone(routeRead) &&
    (relatedNames.length === 0 || routeReadDone(read([...(objectName ? [objectName] : []), ...relatedNames])));
  const routeOutcome = {
    failedNames: failedNamesOf(routeRead),
    failedAnswer: failedAnswerOf(routeRead),
    routeObjectRefusal: refusalOf(routeRead, objectName),
  };
  const names = servedRequiredObjectNames(readObjectScope, app);
  if (objectName) names.push(objectName);
  names.push(...relatedNames);
  if (new URLSearchParams(search).has(COMMAND_PALETTE_PARAM)) {
    names.push(...paletteObjectNames(readObjectScope, app));
  }
  const asked = read(names);
  const first = relatedNames.length > 0 ? inRelatedOrder(asked, relatedNames) : asked;
  const routeDef = objectName ? first.objects.find((o: any) => o?.name === objectName) : undefined;
  const placed = slotObjects.filter((name) => name !== objectName && !relatedNames.includes(name));
  const linking = relatedLinks ? [...relatedNames, ...placed] : placed;
  if (linking.length > 0) askLinkTargets(readObjectScope, names, first.objects.filter((o: any) => linking.includes(o?.name)));
  // objectstack#41809 — a synthesized record page's stream objects (the ones
  // it waits for, and the discussion's reaction object it asks beside them)
  // ride the lookup targets' ONE presence read, instead of a by-name read
  // each: a name that read answers served is answered with the definition it
  // carried (objectstack#35306); one it leaves out, absent or refused alike,
  // is never asked by name, and the stream it feeds stays off.
  const lookupCandidates = routeDef ? lookupTargetNames(routeDef) : [];
  // objectstack#41809 — the children the route object's field groups place
  // (`fieldGroups[].relatedList`): its create and edit forms draw them as line
  // grids, derived from each child's definition beside the parent's
  // (`attachInlineSubforms`), so a form is never drawn without its grid. The
  // route object names a child whoever reads it, so the presence read says
  // which are this reader's: one it leaves out is not asked by name, which
  // answered 404 on every route of the object (objectstack#46632).
  const children = routeDef ? groupPlacedChildNames(routeDef).filter((name) => !names.includes(name)) : [];
  // objectstack#46443 — what the slots list rides the same read, and is waited for the same way.
  const waitedCandidates = [...(synthesizedRecordPage && routeDef ? [...recordStreamObjectNames(routeDef), ...placed] : []), ...children];
  const beside = synthesizedRecordPage && routeDef ? [RECORD_REACTION_OBJECT] : [];
  const served = routeDef ? servedByName(readObjectScope, undefined, names, [...lookupCandidates, ...waitedCandidates, ...beside]) : [];
  const lookups = served.filter((name) => lookupCandidates.includes(name));
  // The lookup targets are asked without views, through the same scope as the
  // route's names: a lookup cell links and names its target and reads none of
  // its views, and a target outside the app bundle (`sys_user`) composed with
  // them read the whole `/meta/view` list (objectstack#29551). They join the
  // scope's objects as they land; the route's names keep their views. A
  // target the presence read answered served is answered with the definition
  // that read carried, and costs no request of its own (objectstack#35306,
  // `readObjectScope`).
  const readWithoutViews = readObjectScope as ReadNamesWithoutViews;
  const readNames = (names: readonly string[]) => readWithoutViews({ names, views: false });
  if (lookups.length === 0 && waitedCandidates.length === 0) return { scope: first, ready, ...routeOutcome };
  if (lookups.length > 0) readNames(lookups);
  if (waitedCandidates.length === 0) return { scope: first, ready, ...routeOutcome };
  // objectstack#29878 — the stream objects are asked the same way, once the
  // route's object says it needs them, and the route waits for them: the
  // record view reads them on its first render, where the page payload's ask
  // goes out (`fieldChanges`). A refused, absent or failed read settles the
  // wait without the object, so the stream it feeds stays off and the page is
  // drawn; it is not the route's failure (`routeOutcome` reads the route's own
  // object only). objectstack#41809 — the wait is for the presence read's
  // answer, then for the served names it answered (no request of their own)
  // to be in the scope this route hands the view. objectstack#46443 — each
  // name is judged on what the presence read last answered of it, so this wait
  // does not take a page already drawn away: a refresh asks every name again
  // and keeps the last answer while it does, and the open palette puts its
  // entries' names among the route's own (`names`), where one this runtime does
  // not register is asked by name. It speaks for this wait alone.
  const waited = [...new Set(waitedCandidates)].filter((name) => name !== objectName && !relatedNames.includes(name));
  const { presence, held } = readObjectPresence(readObjectScope, undefined, waited);
  const holds = (objects: readonly unknown[], name: string) => objects.some((o: any) => o?.name === name);
  // A failed read keeps what the server said, where `failedReadAnswer` records
  // it (not a 401 or a 403, nor an answer without a code), until the next one.
  const failures = (presence as Partial<ScopeReadOutcomes>).answers ?? {};
  const decided =
    held !== null &&
    (routeReadDone(presence as unknown as AppObjectScope) ||
      waited.every((name) => presence.missing.includes(name) || holds(presence.objects, name) || name in failures));
  const waitedNames = waited.filter((name) => holds(presence.objects, name));
  const waitedRead = waitedNames.length > 0 ? readNames(waitedNames) : null;
  // A name the read above answered from the presence read joined the scope
  // after `first` was read.
  let scope = first;
  if (!waitedNames.every((name) => holds(first.objects, name))) {
    const again = read(names);
    scope = relatedNames.length > 0 ? inRelatedOrder(again, relatedNames) : again;
  }
  const waitedDone =
    !waitedRead ||
    failedNamesOf(waitedRead).length > 0 ||
    waitedNames.every((name) => waitedRead.missing.includes(name) || holds(scope.objects, name));
  return { scope, ready: ready && decided && waitedDone, ...routeOutcome };
}

/**
 * objectstack#42692 — asks for the objects the rows of `definitions`' lists
 * link to: a lookup value is a link only when the page holds its target object
 * (`routableObjectNames`), which the whole registry used to hold. One presence
 * read, then the served ones join the names-only scope, as a route object's own
 * lookup targets do; until they land a value is drawn without its link. `known`
 * are the names already asked.
 */
function askLinkTargets(readObjectScope: ReadObjectScope, known: readonly string[], definitions: readonly unknown[]): void {
  const targets = [...new Set(definitions.flatMap(lookupTargetNames))].filter((name) => !known.includes(name));
  const served = servedByName(readObjectScope, undefined, known, targets);
  if (served.length > 0) (readObjectScope as ReadNamesWithoutViews)({ names: served, views: false });
}

/** {@link askLinkTargets} for the lists of `definitions` a component draws itself. */
export function useLinkTargets(definitions: readonly unknown[]): void {
  const { readObjectScope } = useMetadata();
  if (readObjectScope && definitions.length > 0) askLinkTargets(readObjectScope, NO_NAMES, definitions);
}

/**
 * objectstack#47919 — asks for the object of a record this component links to
 * itself, once it has read the record: the link is drawn only when the page
 * holds that object (`routableObjectNames`). On a route whose own object is
 * another one (an approval request's page links to the record it is about)
 * nothing else need ask for it: {@link useObjectsReferencing} reads the whole
 * registry where that is already in hand, and the route's scope, which is what
 * the page is handed, then never holds the object. A name already in the scope
 * or in the registry costs no request. `null` asks nothing.
 */
export function useLinkedRecordObject(objectName: string | null): void {
  const { readObjectScope } = useMetadata();
  if (readObjectScope && objectName) (readObjectScope as ReadNamesWithoutViews)({ names: [objectName], views: false });
}

/** `relatedNames` with the pointer children `def` declares after them; the same array while the answer is the same. */
const WITH_POINTERS = new WeakMap<readonly string[], WeakMap<object, readonly string[]>>();
function withDeclaredPointers(relatedNames: readonly string[], def: unknown, objectName: string): readonly string[] {
  if (!def || typeof def !== 'object') return relatedNames;
  let byDef = WITH_POINTERS.get(relatedNames);
  if (!byDef) WITH_POINTERS.set(relatedNames, (byDef = new WeakMap()));
  let names = byDef.get(def);
  if (!names) {
    const pointers = declaredPointerChildren(def, objectName).filter((name) => !relatedNames.includes(name));
    names = pointers.length > 0 ? [...relatedNames, ...pointers] : relatedNames;
    byDef.set(def, names);
  }
  return names;
}

/** The child objects `def`'s field groups place (`fieldGroups[].relatedList`: a child name, or `object.field`). */
function groupPlacedChildNames(def: { fieldGroups?: unknown }): string[] {
  const groups = Array.isArray(def.fieldGroups) ? def.fieldGroups : [];
  const out = new Set<string>();
  for (const group of groups) {
    const entry = (group as { relatedList?: unknown } | null)?.relatedList;
    if (typeof entry === 'string' && entry) out.add(entry.split('.')[0]);
  }
  return [...out];
}

/**
 * objectstack#29878 — the objects a record page's streams read off the
 * route's object list, beyond the record's own object and the ones its page
 * draws: the audit log, whose field-change lines a synthesized page's timeline
 * and a declared page's feed blocks draw when the object declares
 * `enable.trackHistory` (`RecordDetailView`'s `historyEnabled` asks the list
 * whether it holds `sys_audit_log`). The
 * registry held it; the route's scoped read holds only what is asked.
 */
const RECORD_HISTORY_OBJECT = 'sys_audit_log';
/**
 * objectstack#41809 — the object a synthesized record page's discussion asks
 * the presence of (`useRecordDiscussion`'s reaction store), in the batched read
 * the route asks here, so the discussion joins that request. Not waited for:
 * the discussion waits for its own answer.
 */
const RECORD_REACTION_OBJECT = 'sys_comment_reaction';
function recordStreamObjectNames(routeDef: { name?: unknown; enable?: { trackHistory?: unknown } }): string[] {
  if (routeDef.name === RECORD_HISTORY_OBJECT) return [];
  return routeDef.enable?.trackHistory === true ? [RECORD_HISTORY_OBJECT] : [];
}

/**
 * objectstack#29552 — a scope whose objects that `relatedNames` names come in
 * that order. A record page synthesized for an object draws its related lists
 * in the order of the objects it is handed (`deriveRelatedLists`), and the
 * registry hands them in the object list's order. A names-only scope holds its
 * names in the order they landed, across every reader of the shared entry (an
 * app's `requiresObject` names land first), so the related objects are put in
 * the order the bundle lists them. One array per (scope objects, names), so a
 * reader's memo on it holds.
 */
const RELATED_ORDER = new WeakMap<readonly unknown[], WeakMap<readonly string[], AppObjectScope['objects']>>();
function inRelatedOrder(scope: AppObjectScope, relatedNames: readonly string[]): AppObjectScope {
  let byNames = RELATED_ORDER.get(scope.objects);
  if (!byNames) RELATED_ORDER.set(scope.objects, (byNames = new WeakMap()));
  let objects = byNames.get(relatedNames);
  if (!objects) {
    const rank = (o: { name?: unknown } | null | undefined) => relatedNames.indexOf(o?.name as string);
    // Stable: the objects outside `relatedNames` keep their places ahead of them.
    objects = [...scope.objects].sort((a, b) => rank(a) - rank(b));
    byNames.set(relatedNames, objects);
  }
  return { ...scope, objects } as AppObjectScope;
}

/**
 * objectstack#42428 — a list about to open one of its records starts the
 * presence read the record route asks while its page list is pending (above):
 * the route object's lookup targets, its record streams' objects and the
 * discussion's reaction object. Same names, same read, so the route finds it
 * asked; a name already asked (the list asks its lookup targets) asks nothing
 * again. Measured under 600 ms of latency, that read was the last the record
 * page waited for once its `/page` was started before the click. Nothing is
 * started until the scope holds the object's definition.
 */
export function warmRecordRouteObjects(readObjectScope: ReadObjectScope | undefined, objectName: string): void {
  if (!readObjectScope || !objectName) return;
  const def = readObjectScope({ names: [objectName] }).objects.find((o: any) => o?.name === objectName);
  if (def) readObjectPresence(readObjectScope, undefined, [...lookupTargetNames(def), ...recordStreamObjectNames(def), RECORD_REACTION_OBJECT]);
}

/** An app as the app list answers it, read for the route lookup alone. */
type ListedApp = { name?: unknown; _packageId?: unknown } & Record<string, unknown>;

/** An adapter that loads app metadata bundles (`ObjectStackAdapter.loadAppBundle`). */
type BundleHost = { loadAppBundle?: (appName: string) => unknown };

/**
 * objectstack#28645 — the app the console root entered, while it stays
 * entered (one at a time: the root enters the app its route names). Kept by name, not by adapter: below the root, `AppContent` reads a
 * wrapper of the same adapter (the console's approval record reads), so the
 * adapter's identity does not say whether the root entered it.
 */
const rootEnteredApps = new Set<string>();

/**
 * Enter `appName`'s metadata bundle (objectstack#27627), unless the console
 * root already entered it ({@link useAppObjectScopePrefetch}): `AppContent`
 * mounts below the session's permission read, and entering again there would
 * ask the bundle a second time. A host adapter without bundles is left alone.
 */
export function enterAppBundle(dataSource: unknown, appName: string | undefined): void {
  const host = dataSource as BundleHost | null | undefined;
  const load = host?.loadAppBundle;
  if (!host || !appName || typeof load !== 'function') return;
  if (rootEnteredApps.has(appName)) return;
  void load.call(host, appName);
}

/**
 * The console root's half: on an app route, start the app's object scope as
 * soon as the app list names the app, before `AppContent` mounts (it mounts
 * below the session's permission read). It renders nothing; `AppContent` reads
 * the same scope entry when it renders.
 *
 * objectstack#28645 — it enters the app's metadata bundle at the same moment,
 * once, and `AppContent` reuses that entry ({@link enterAppBundle}), so the
 * scope composes its views from the bundle instead of reading the
 * `/meta/view` list before the app was entered. Leaving the app ends the
 * entry, so coming back revalidates the bundle as entering it always has.
 *
 * objectstack#35416 — on a record route it also starts the page list, and
 * hands {@link readAppObjectScope} the same page-list and bundle readers
 * `AppContent` does, so the record route's reads leave beside the permission
 * read instead of one wave after it.
 */
export function useAppObjectScopePrefetch(): void {
  const metadata = useMetadata();
  const { apps, readObjectScope, readRecordPages, ensureType, getTypeStatus } = metadata;
  const bundledReads = useBundledReads();
  const dataSource = useAdapter() as BundleHost | null;
  const { pathname, search } = useLocation();
  // objectstack#36150 — the same surface `AppContent` reads the scope for.
  const phone = usePhoneViewport();
  const segments = pathname.split('/').filter(Boolean);
  const app = segments[0] === 'apps' && segments[1] ? matchAppBySegment(apps, segments[1]) : undefined;
  const bundleAppName = typeof app?.name === 'string' && app.name ? app.name : undefined;
  const subPath = segments.slice(2).join('/');
  // objectstack#35416 — a record route's page list, asked here rather than
  // when `AppContent` mounts below the session's permission read: the route
  // asks it on every record route (`APP_ROUTE_METADATA_READS`), so this is
  // the same request one wave earlier, and the scope read below can start
  // the package object list beside it. objectstack#42128 — a provider that
  // reads an object's pages (`readRecordPages`) asks none: the scope read
  // below reads them, from the app bundle for an object it holds, and starts
  // the list only for one it does not.
  const recordRoute =
    !!app && !!readObjectScope && !readRecordPages && matchObjectScopeRoute(subPath, [])?.recordId !== undefined;
  useEffect(() => {
    if (recordRoute && ensureType) void ensureType('page');
  }, [recordRoute, ensureType]);
  // objectstack#38170 — the bundle leaves the moment the app list lands, not
  // one render later. The list is what names the app: the route carries a
  // package id (ADR-0048) or a name, and only an app the list holds (an app
  // this user may see) has its bundle asked at all, so the request is the one
  // the effect below would make, from the same adapter, for the same app. On a
  // cold load the list is still on the wire when this mounts, and waiting for
  // the render that names the app put a re-render of the whole tree between
  // the list's answer and the bundle request. `ensureType('app')` joins the
  // provider's eager app-list read: it never asks the list again.
  const routeSegment = segments[0] === 'apps' ? segments[1] : undefined;
  const ensureTypeRef = useRef(ensureType);
  useEffect(() => {
    ensureTypeRef.current = ensureType;
  });
  const listEnteredRef = useRef<string | null>(null);
  useEffect(
    () => () => {
      // The entry belongs to the visit it was made for: leaving the app, or an
      // adapter swap, forgets it, so the next visit enters the app again.
      listEnteredRef.current = null;
    },
    [dataSource, routeSegment],
  );
  useEffect(() => {
    const ensure = ensureTypeRef.current;
    const load = dataSource?.loadAppBundle;
    // Named by the list in hand already: the effect below enters it now.
    if (bundleAppName || !routeSegment || !dataSource || !ensure || typeof load !== 'function') return;
    let live = true;
    void ensure('app').then((list: unknown) => {
      if (!live) return;
      const listed = matchAppBySegment(Array.isArray(list) ? (list as ListedApp[]) : [], routeSegment);
      const name = typeof listed?.name === 'string' && listed.name ? listed.name : undefined;
      if (!name || rootEnteredApps.has(name)) return;
      listEnteredRef.current = name;
      void load.call(dataSource, name);
    });
    return () => {
      live = false;
    };
  }, [dataSource, routeSegment, bundleAppName]);
  useEffect(() => {
    const load = dataSource?.loadAppBundle;
    if (!dataSource || !bundleAppName || typeof load !== 'function') return;
    // Entered when the list landed, in this same visit: that request is the
    // entry, and asking again would revalidate a bundle still on the wire.
    const enteredByList = listEnteredRef.current === bundleAppName;
    listEnteredRef.current = null;
    if (!enteredByList) void load.call(dataSource, bundleAppName);
    rootEnteredApps.add(bundleAppName);
    return () => {
      rootEnteredApps.delete(bundleAppName);
    };
  }, [dataSource, bundleAppName]);
  if (!app || !readObjectScope) return;
  // The record route's readers, as `AppContent` hands them: the page list and
  // its status, and the objects the app bundle says point at the record's.
  readAppObjectScope(
    readObjectScope,
    app,
    subPath,
    search,
    [],
    undefined,
    (objectName) => {
      // Read only when the record route asks: the provider's `pages` starts
      // the page list when read.
      if (readRecordPages) return readRecordPages(objectName);
      const status = getTypeStatus?.('page');
      const pages = metadata.pages;
      return {
        pages: Array.isArray(pages) ? (pages as unknown[]) : [],
        settled: status === undefined || status === 'ready' || status === 'error',
      };
    },
    undefined,
    (objectName) => (bundledReads && bundleAppName ? bundledReads.objectsReferencing(bundleAppName, objectName) : BUNDLE_MISS),
    phone,
  );
}

/**
 * The name of the app the URL names, and what points at an object as read from
 * inside that app (`BundledReads.objectsReferencing`). Until the app list has
 * landed the app is not known, so neither is whether its bundle answers:
 * pending, and nothing is asked.
 */
function useReferencingInApp(): {
  appName: string | undefined;
  objectsReferencing: (objectName: string) => ReferencingRead;
} {
  const { apps, loading } = useMetadata();
  const bundledReads = useBundledReads();
  const { appName: segment } = useParams<{ appName?: string }>();
  const app = matchAppBySegment(apps as Array<{ name?: unknown }> | undefined, segment);
  const appName = typeof app?.name === 'string' ? app.name : undefined;
  return {
    appName,
    objectsReferencing: (objectName) => {
      if (!bundledReads) return BUNDLE_MISS;
      if (segment && !app && loading) return BUNDLE_PENDING;
      return bundledReads.objectsReferencing(appName, objectName);
    },
  };
}

/** What {@link useEmbeddedRecordObjects} answers. */
export interface EmbeddedRecordObjects {
  /** The objects to hand the embedded `RecordDetailView`. */
  objects: any[];
  /** They have answered: the record can be drawn. */
  ready: boolean;
  /** The record's object, when its read obtained no answer. */
  failedNames: readonly string[];
  /** What a server said for it, when one answered (`AppObjectScopeRead.failedAnswer`). */
  failedAnswer: AnsweredLoadFailure | null;
}

/**
 * objectstack#42692 — the objects a record embedded in a page that is not its
 * own route (the inbox's right pane) draws with: what its record route would
 * read, by name, whichever app hosts the record. The record's object, the
 * objects that point at it (its related lists), its lookup targets, its
 * streams' objects and the objects the slots of its slotted page list
 * (objectstack#46443); or, for an object that keeps its authored page when
 * embedded (`authoredRecordPageApplies`), the objects that page binds.
 *
 * Where the objects that point at it cannot be known by name (a draft preview,
 * a server without the reference read, a read that failed), the whole registry,
 * as the record route reads it then.
 */
export function useEmbeddedRecordObjects(objectName: string): EmbeddedRecordObjects {
  const metadata = useMetadata();
  const { getTypeStatus, loading } = metadata;
  const { scope, ready, failedNames, failedAnswer } = useEmbeddedRecordRead()(objectName);
  if (scope) return { objects: scope.objects as any[], ready, failedNames, failedAnswer };
  const objects = metadata.objects;
  const status = getTypeStatus?.('object');
  return {
    objects: Array.isArray(objects) ? objects : [],
    ready: !loading && (status === undefined || status === 'ready' || status === 'error'),
    failedNames: [],
    failedAnswer: null,
  };
}

/**
 * objectstack#42692 — starts the reads {@link useEmbeddedRecordObjects} waits
 * for, on a page that knows the object before it knows the record: beside the
 * page's own list instead of after it. It only asks. Nothing is answered, and
 * where the names cannot be known the whole registry is left to the component
 * that draws the record. No `objectName` asks nothing.
 */
export function useStartEmbeddedRecordReads(objectName: string | null): void {
  const read = useEmbeddedRecordRead();
  if (objectName) read(objectName);
}

/** The by-name read of an embedded record's objects; a null `scope` where the names cannot be known. */
function useEmbeddedRecordRead(): (objectName: string) => AppObjectScopeRead {
  const metadata = useMetadata();
  const { readObjectScope, readRecordPages, getTypeStatus } = metadata;
  const { appName, objectsReferencing } = useReferencingInApp();
  // objectstack#46443 — the pages last answered stand while they are asked
  // again, so a record already drawn is not taken away for that read.
  const answeredPages = useRef<{ objectName: string; read: PagesRead } | null>(null);
  const settledPages = (name: string, read: PagesRead): PagesRead => {
    if (read.settled) answeredPages.current = { objectName: name, read };
    return !read.settled && answeredPages.current?.objectName === name ? answeredPages.current.read : read;
  };
  return (objectName) => readAppObjectScope(
    readObjectScope,
    // Only its name: the page's assignment to an app is judged by it. The app's
    // own entries are the shell's to read.
    { name: appName },
    `${objectName}/record/embedded`,
    '',
    [],
    undefined,
    (name) => {
      if (readRecordPages) return settledPages(name, readRecordPages(name));
      const pages = metadata.pages;
      const status = getTypeStatus?.('page');
      return settledPages(name, {
        pages: Array.isArray(pages) ? pages : [],
        settled: status === undefined || status === 'ready' || status === 'error',
      });
    },
    undefined,
    objectsReferencing,
    false,
    true,
  );
}

const NO_REFERENCING: any[] = [];

/**
 * objectstack#42692 — the objects that point at `objectName`, with their views,
 * in the object list's order: what `deriveRelatedLists` reads for one record's
 * child tables. Read by name; the whole registry where the names cannot be
 * known ({@link useEmbeddedRecordObjects}). Empty while they are on the wire,
 * and with no `objectName`, which reads nothing.
 */
export function useObjectsReferencing(objectName: string | null): any[] {
  const metadata = useMetadata();
  const { objectsReferencing } = useReferencingInApp();
  if (!objectName) return NO_REFERENCING;
  const { readObjectScope } = metadata;
  const referencing = readObjectScope ? objectsReferencing(objectName) : BUNDLE_MISS;
  if (referencing.state === 'pending') return NO_REFERENCING;
  if (referencing.state === 'miss' || !readObjectScope) return metadata.objects ?? NO_REFERENCING;
  // The object itself may point at its own records (a parent account).
  const names = [objectName, ...referencing.value];
  const read = readObjectScope({ names });
  return routeReadDone(read) ? (inRelatedOrder(read, referencing.value).objects as any[]) : NO_REFERENCING;
}

/**
 * objectstack#42692 — starts the reads {@link useObjectsReferencing} waits for,
 * once the object is known and before its record has answered. It only asks:
 * whether the child tables are drawn, and the whole registry where the names
 * cannot be known, stay with the component that draws them, so a record the
 * reader cannot read costs no whole list. No `objectName` asks nothing.
 */
export function useStartObjectsReferencing(objectName: string | null): void {
  const { readObjectScope } = useMetadata();
  const { objectsReferencing } = useReferencingInApp();
  if (!objectName || !readObjectScope) return;
  const referencing = objectsReferencing(objectName);
  if (referencing.state !== 'pending' && referencing.state !== 'miss') readObjectScope({ names: [objectName, ...referencing.value] });
}
