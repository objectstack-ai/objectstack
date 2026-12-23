/**
 * Which lazy metadata buckets each route under `/apps/:appName/*` reads at
 * render (objectui#12809).
 *
 * `MetadataProvider` loads `app` and `view` eagerly. `object`, `dashboard`,
 * `report` and `page` load on first read, and until they land a reader sees
 * `[]`: for most route elements that is a "not found" or an empty state, not a
 * skeleton. `AppContent` used to hold the splash until all four had loaded,
 * whatever the route. It now waits only for the buckets the CURRENT route
 * reads: the boot splash holds for them, and a later navigation to a route
 * whose buckets are not in yet shows a skeleton in the route slot.
 *
 * ⛔ A route `AppContent` declares that is missing from
 * {@link APP_ROUTE_METADATA_READS} fails `appRouteMetadataReads.test.ts`,
 * which reads the route table out of `AppContent.tsx` itself. So a new route
 * cannot skip its wait by being forgotten here; declare what its element reads.
 *
 * A route the host adds (`extraRoutes`, `extraRoutesNoApp`) has no row here: it
 * declares its reads on the `<Route>` itself, as `handle.metadataReads`
 * ({@link AppRouteHandle}, objectstack#42692), so the declaration cannot fall
 * out of step with the route. ⛔ A host route that declares nothing waits for
 * all four: until a bucket lands its readers see an empty list.
 */

import { Children, Fragment, isValidElement, type ReactNode } from 'react';
import { matchRoutes } from 'react-router-dom';

export type LazyMetadataType = 'object' | 'dashboard' | 'report' | 'page';

/** Every lazy bucket: what an unknown route waits for. */
export const ALL_LAZY_METADATA_TYPES: readonly LazyMetadataType[] = ['object', 'dashboard', 'report', 'page'];

/**
 * What a host puts on the `handle` of a `<Route>` it adds to an app
 * (`extraRoutes`, `extraRoutesNoApp`), objectstack#42692:
 *
 * ```tsx
 * <Route path="system/settings" handle={{ metadataReads: [] } satisfies AppRouteHandle} element={…} />
 * ```
 *
 * `metadataReads` names every whole metadata list the route's element reads
 * off `useMetadata()` (`objects`, `dashboards`, `reports`, `pages`), the
 * children it renders included. The route waits for those and no other. An
 * empty list means it reads none, and the page is drawn without waiting. The
 * shell around it (sidebar, top bar, command palette) reads its own names and
 * is not the host's to declare. A route without the declaration waits for all
 * four. A nested route also waits for what its parents' elements read.
 */
export interface AppRouteHandle {
  metadataReads?: readonly LazyMetadataType[];
}

/** A route the host adds: its path below `/apps/:appName`, and the buckets it waits for. */
export interface HostAppRoute {
  path: string;
  reads: readonly LazyMetadataType[];
}

const NONE: readonly LazyMetadataType[] = [];
const OBJECT: readonly LazyMetadataType[] = ['object'];

/**
 * One row per `<Route path>` `AppContent` declares, in both of its branches
 * (paths relative to `/apps/:appName`, nested routes joined). `reads` is what
 * the route's element reads on first paint, the children it renders included.
 */
export const APP_ROUTE_METADATA_READS: ReadonlyArray<{ path: string; reads: readonly LazyMetadataType[] }> = [
  // AppRootLanding: the nav prune of `useNavMemberGates` reads `objects`.
  { path: '/', reads: OBJECT },
  // Metadata admin: the position-holder section and the form-screen preview
  // read `objects`.
  { path: 'metadata', reads: OBJECT },
  { path: 'metadata/_diagnostics', reads: OBJECT },
  { path: 'metadata/:type', reads: OBJECT },
  { path: 'metadata/:type/new', reads: OBJECT },
  { path: 'metadata/:type/:name', reads: OBJECT },
  { path: 'metadata/:type/:name/history', reads: OBJECT },
  { path: 'metadata/package/*', reads: NONE },
  // ObjectView, ObjectDataPage, RecordFormPage: the object definition, through
  // the app's object scope where it applies (`appObjectScope.ts`; the forms
  // and the data list since objectstack#41809), else the whole bucket.
  { path: ':objectName', reads: OBJECT },
  { path: ':objectName/new', reads: OBJECT },
  { path: ':objectName/view/:viewId', reads: OBJECT },
  { path: ':objectName/data', reads: OBJECT },
  { path: ':objectName/record/:recordId/edit', reads: OBJECT },
  // RecordDetailView: the object definition and its page assignment. Where
  // the provider reads an object's pages (`readRecordPages`, from the app
  // bundle for an object it holds), `AppContent` waits for that read instead
  // of the `page` bucket (objectstack#42128).
  { path: ':objectName/record/:recordId', reads: ['object', 'page'] },
  { path: ':objectName/record/:recordId/page/:pageName', reads: ['object', 'page'] },
  // DashboardView, ReportView, PageView: their own bucket and the objects
  // their widgets, columns and record actions resolve against. A dashboard
  // reads its dashboard bundle-first and the objects its widgets require by
  // name (`appObjectScope.ts`, objectstack#28784); both buckets stay for an
  // adapter without the bundle or the scope.
  { path: 'dashboard/:dashboardName', reads: ['dashboard', 'object'] },
  { path: 'report/:reportName', reads: ['report', 'object'] },
  // AppReportIndexView (objectui#13020): the report list, and the dataset
  // list its read verdict needs, which it waits for itself; never the objects.
  { path: 'reports', reads: ['report'] },
  // ReportNewPage (objectstack#36374): the report builder for a new report —
  // the report list it names the new report against; the datasets it offers
  // are read by the builder itself.
  { path: 'reports/new', reads: ['report'] },
  // A page reads the objects its page binds, through its object scope
  // (`appObjectScope.ts`, objectui#12980), not the whole registry; `object`
  // stays for the routes where the scope does not apply (a record overlay).
  { path: 'page/:pageName', reads: ['page', 'object'] },
  // ComponentNavView renders whatever component the registry holds.
  { path: 'component/:ns/:name/*', reads: ALL_LAZY_METADATA_TYPES },
  // A redirect into Studio (objectstack#28578): the retired Packaged automation page.
  { path: 'component/automation/packaged', reads: NONE },
  // A redirect into Studio (objectstack#34724): the retired Packaged Actions page.
  { path: 'component/automation/packaged-actions', reads: NONE },
  { path: 'component/metadata/directory', reads: NONE },
  { path: 'component/metadata/resource/*', reads: NONE },
  // SearchResultsPage: record-search targets, and nav labels for dashboards.
  { path: 'search', reads: ['object', 'dashboard'] },
  // InboxPage (objectstack#36741): no list. The rows name each item's app off
  // the app list, and the record the right pane embeds reads its own objects
  // and pages (`useEmbeddedRecordObjects`, objectstack#42692).
  { path: 'inbox', reads: NONE },
  { path: 'inbox/:inboxTab', reads: NONE },
  // The app designer's object pickers.
  { path: 'create-app', reads: OBJECT },
  { path: 'edit-app/:editAppName', reads: OBJECT },
  { path: 'system/marketplace', reads: NONE },
  { path: 'system/marketplace/:packageId', reads: NONE },
  // A redirect: the route it lands on carries its own row.
  { path: ':objectName/:maybeRecordId', reads: NONE },
  { path: '*', reads: NONE },
];

type RouteElementProps = {
  path?: string;
  index?: boolean;
  children?: ReactNode;
  handle?: unknown;
  element?: ReactNode;
  Component?: unknown;
  lazy?: unknown;
};

function unionReads(a: readonly LazyMetadataType[], b: readonly LazyMetadataType[]): readonly LazyMetadataType[] {
  return ALL_LAZY_METADATA_TYPES.filter((type) => a.includes(type) || b.includes(type));
}

/** What the route declares on its `handle`, or `undefined` when it declares nothing. */
function declaredReads(props: RouteElementProps): readonly LazyMetadataType[] | undefined {
  const reads = (props.handle as AppRouteHandle | null | undefined)?.metadataReads;
  return Array.isArray(reads) ? reads : undefined;
}

/**
 * Every `<Route>` in the host's route fragments with the buckets it waits for,
 * nested paths joined and an index route spelled as its parent's path. A path
 * more than one fragment declares (`extraRoutes` and `extraRoutesNoApp`) waits
 * for what either of them reads.
 */
export function collectHostRoutes(...fragments: ReactNode[]): HostAppRoute[] {
  const byPath = new Map<string, readonly LazyMetadataType[]>();
  const walk = (node: ReactNode, parent: string, inherited: readonly LazyMetadataType[]) => {
    Children.forEach(node, (child) => {
      if (!isValidElement(child)) return;
      const props = child.props as RouteElementProps;
      if (child.type === Fragment) {
        walk(props.children, parent, inherited);
        return;
      }
      const own = typeof props.path === 'string' ? props.path : '';
      const path = own ? (parent ? `${parent}/${own}` : own) : parent;
      // A parent with no element of its own draws nothing, so it reads nothing.
      const drawsNothing = !!props.children && !props.element && !props.Component && !props.lazy;
      const reads = unionReads(inherited, declaredReads(props) ?? (drawsNothing ? NONE : ALL_LAZY_METADATA_TYPES));
      if (props.index || own) {
        const key = path || '/';
        byPath.set(key, unionReads(byPath.get(key) ?? NONE, reads));
      }
      if (props.children) walk(props.children, path, reads);
    });
  };
  for (const fragment of fragments) walk(fragment, '', NONE);
  return [...byPath].map(([path, reads]) => ({ path, reads }));
}

/**
 * The buckets the route at `subPath` (the path below `/apps/:appName`) reads,
 * ranked the way `<Routes>` ranks them. `hostRoutes` are the host's extra
 * routes with what each waits for ({@link collectHostRoutes}).
 */
export function metadataReadsForAppRoute(
  subPath: string,
  hostRoutes: readonly HostAppRoute[] = [],
): readonly LazyMetadataType[] {
  const routes = [...APP_ROUTE_METADATA_READS, ...hostRoutes];
  const matches = matchRoutes(routes, `/${subPath.replace(/^\/+/, '')}`);
  return matches ? matches[matches.length - 1].route.reads : ALL_LAZY_METADATA_TYPES;
}

/**
 * objectstack#42692 — whether the route at `subPath` is a host's that reads no
 * `object` list. `AppContent` then reads the object scope of the app's root:
 * the names the shell around the route asks, never the whole registry, which
 * nothing on the route reads.
 */
export function hostRouteReadsNoObjects(subPath: string, hostRoutes: readonly HostAppRoute[]): boolean {
  const routes: Array<{ path: string; host?: HostAppRoute }> = [
    ...APP_ROUTE_METADATA_READS.map(({ path }) => ({ path })),
    ...hostRoutes.map((host) => ({ path: host.path, host })),
  ];
  const matches = matchRoutes(routes, `/${subPath.replace(/^\/+/, '')}`);
  const host = matches?.[matches.length - 1].route.host;
  return !!host && !host.reads.includes('object');
}

/** objectstack#42692 — the console's own routes whose element reads the objects it draws itself. */
const OWN_OBJECT_ROUTES: readonly string[] = ['inbox', 'inbox/:inboxTab'];

/**
 * objectstack#42692 — whether the element of the route at `subPath` reads the
 * objects it draws itself, by name. `AppContent` then reads the object scope of
 * the app's root, as on a host route that reads none
 * ({@link hostRouteReadsNoObjects}).
 */
export function routeReadsOwnObjects(subPath: string, hostPaths: readonly string[] = []): boolean {
  const routes = [...APP_ROUTE_METADATA_READS.map(({ path }) => ({ path })), ...hostPaths.map((path) => ({ path, host: true }))];
  const matches = matchRoutes(routes, `/${subPath.replace(/^\/+/, '')}`);
  const route = matches?.[matches.length - 1].route as { path: string; host?: boolean } | undefined;
  return !!route && !route.host && OWN_OBJECT_ROUTES.includes(route.path);
}

/** objectstack#41788 — the routes whose element is a record's page (`RecordDetailView`). */
const RECORD_PAGE_ROUTES: readonly string[] = [':objectName/record/:recordId', ':objectName/record/:recordId/page/:pageName'];

/**
 * objectstack#41788 — the record the route at `subPath` (below
 * `/apps/:appName`) opens as a page, or `undefined` on every other route.
 * Matched against the same table as the reads, so a host route or a more
 * specific static route is never taken for a record.
 */
export function recordPageRouteRecord(
  subPath: string,
  hostPaths: readonly string[] = [],
): { objectName: string; recordId: string } | undefined {
  const routes = [
    ...APP_ROUTE_METADATA_READS,
    ...hostPaths.map((path) => ({ path, reads: ALL_LAZY_METADATA_TYPES })),
  ];
  const matches = matchRoutes(routes, `/${subPath.replace(/^\/+/, '')}`);
  const match = matches?.[matches.length - 1];
  if (!match || !RECORD_PAGE_ROUTES.includes(match.route.path)) return undefined;
  const { objectName, recordId } = match.params;
  return objectName && recordId ? { objectName, recordId } : undefined;
}
