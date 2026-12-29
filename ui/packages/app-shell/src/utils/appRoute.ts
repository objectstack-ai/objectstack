/**
 * ADR-0048 (option A) — the `/apps/<segment>` route is keyed on the **package
 * id** (reverse-domain, globally unique), not the app's display name. This makes
 * two vendors' same-named apps unambiguous and self-describing in the URL.
 *
 * - `appRouteSegment(app)` — the canonical route segment for linking TO an app
 *   (its package id; falls back to `name` for runtime/DB apps with no
 *   `_packageId`).
 * - `matchAppBySegment(apps, seg)` — resolve a route segment back to its app,
 *   preferring the package id and falling back to the app name. The name
 *   fallback doubles as a per-tenant friendly alias and keeps legacy
 *   name-based URLs/bookmarks working. Of several apps with that name it
 *   answers the one no package id opens, since the name is that app's only
 *   address, else the first (objectstack#43614). Callers keep their own
 *   default/first-app fallback around this match.
 * - `isSameApp(a, b)` / `appIdentityKey(apps, app)` — which app is which: an
 *   app is its name AND its package, so two packages' same-named apps are two
 *   apps (objectstack#43614). A reader that asks "is this the current app?" or
 *   keeps something per app asks here, never `app.name` alone. A request that
 *   names an app asks `sharesAppName(apps, app)` whether it must name the
 *   package too (objectstack#43777).
 * - `resolveHostAppSegment(apps, preferred)` — which app should HOST a
 *   framework-owned, app-independent page for this user (see below).
 */

import type { NavigationItem } from '@object-ui/types';
import { isSwitchedOn } from '../console/workbenchApp.js';
import { studioItemPath, studioMetadataItemAddress } from '../views/studio-design/studioAddress.js';
import { studioPackageOverviewPath } from '../views/studio-design/studioOverviewAddress.js';

/**
 * The minimal app shape THESE ROUTE HELPERS read.
 *
 * ⚠️ Renamed off `AppLike` at objectui#7265, and the rename is the fix rather
 * than a workaround. `@objectstack/spec/system` exports an `AppLike` of its own:
 * the minimal app document `translateApp` consumes — `{ name, label,
 * description, navigation }` with `name` REQUIRED — i.e. the keys the
 * TRANSLATOR reads. These helpers read a disjoint set for a different purpose,
 * and adopting the spec's shape would make this module worse in both
 * directions:
 *
 *   - `_packageId` is the ADR-0048 route key and the FIRST thing every function
 *     here reads. The spec's shape does not declare it; it would arrive through
 *     that shape's `[key: string]: any`, i.e. as `any`, taking the
 *     `typeof packageId !== 'string'` guard in `studioPackageId` with it. Same
 *     for `active` / `hidden`, which `filterActiveApps` reads;
 *   - `name` is optional here on purpose. `resolveHostAppSegment`'s documented
 *     step 4 exists FOR "the degenerate app carrying neither `_packageId` nor
 *     `name`", so a required `name` would assert away the one case that branch
 *     was written to serve.
 *
 * `unknown` (not `string`) on both members is deliberate for the same reason the
 * guards exist: these helpers are handed apps straight out of the metadata
 * catalog and must narrow before using either. `spec-symbol-parity.test.ts`
 * holds the two-way ratchet on the rename.
 */
type AppRouteLike = { name?: unknown; _packageId?: unknown } & Record<string, unknown>;

export function appRouteSegment(app: AppRouteLike | null | undefined): string | undefined {
  if (!app) return undefined;
  const seg = (app._packageId as string | undefined) ?? (app.name as string | undefined);
  return seg ?? undefined;
}

export function matchAppBySegment<T extends AppRouteLike>(
  apps: readonly T[] | null | undefined,
  seg: string | null | undefined,
): T | undefined {
  if (!apps || seg == null) return undefined;
  const byPackage = apps.find((a) => a?._packageId === seg);
  if (byPackage) return byPackage;
  const named = apps.filter((a) => a?.name === seg);
  return named.find((a) => !opensByPackageId(apps, a)) ?? named[0];
}

/** Whether `app`'s package id opens this very app: it is its package's first. */
function opensByPackageId<T extends AppRouteLike>(apps: readonly T[], app: T): boolean {
  return app._packageId != null && apps.find((a) => a?._packageId === app._packageId) === app;
}

/**
 * The ONE segment that addresses `app` among `apps` — the address every
 * `/apps/…` link to it should carry.
 *
 * That is its canonical {@link appRouteSegment} (the package id) whenever the
 * segment resolves back to this very app. It does not when a package ships
 * more than one app: they share the package id, `matchAppBySegment` answers the
 * first, and the name stays the only address that reaches the others — so the
 * name is the answer there, never a package id that opens a different app.
 */
export function appAddressSegment<T extends AppRouteLike>(
  apps: readonly T[] | null | undefined,
  app: T | null | undefined,
): string | undefined {
  const canonical = appRouteSegment(app);
  if (canonical === undefined || matchAppBySegment(apps, canonical) === app) return canonical;
  return typeof app?.name === 'string' ? app.name : canonical;
}

/**
 * Whether two app documents are the same app: the same name in the same
 * package (objectstack#43614). A name alone does not say so, since two
 * packages may each ship an app of one name (ADR-0048).
 */
export function isSameApp(
  a: AppRouteLike | null | undefined,
  b: AppRouteLike | null | undefined,
): boolean {
  if (!a || !b) return false;
  return a === b || (a.name === b.name && (a._packageId ?? undefined) === (b._packageId ?? undefined));
}

/**
 * The key `app` is known by among `apps`, wherever the shell names it by one
 * string: the current app it publishes, the last app it stores per person, a
 * per-app browser key, a list row (objectstack#43614).
 *
 * It is the app's `name` while no other app has it, so everything stored or
 * published under a name before keeps its key; an app whose name another
 * package's app shares is known by its one address ({@link appAddressSegment})
 * instead. {@link matchAppBySegment} reads either form back to this app, so a
 * reader never has to know which one it holds.
 */
export function appIdentityKey<T extends AppRouteLike>(
  apps: readonly T[] | null | undefined,
  app: T | null | undefined,
): string | undefined {
  if (!app) return undefined;
  if (!sharesAppName(apps, app) && typeof app.name === 'string') return app.name;
  return appAddressSegment(apps, app);
}

/**
 * Whether another app among `apps` has `app`'s name, so the name alone does
 * not say which app a request is about and the request must name the package
 * too (objectstack#43777).
 */
export function sharesAppName(
  apps: readonly (AppRouteLike | null | undefined)[] | null | undefined,
  app: AppRouteLike | null | undefined,
): boolean {
  return app != null && (apps ?? []).some((a) => a != null && a.name === app.name && !isSameApp(a, app));
}

/**
 * Where a route that reached its app through the name ALIAS belongs: the same
 * pathname with the app segment swapped for {@link appAddressSegment}, or
 * `null` when the route already carries it (or names no app here).
 *
 * The name alias keeps every older name-based URL and bookmark resolving, but
 * a page rendered on it kept the alias in every link it built while the
 * sidebar built on the package id, so one app answered under two address
 * families (objectstack-ai/objectstack#26183). Rewriting the alias to the one
 * address is what keeps both: an old URL still opens, and it opens on the
 * address every link inside the app agrees on.
 *
 * Only the app segment changes; the caller carries search and hash across. The
 * answer can never loop — it is a segment that resolves back to the same app,
 * so the rewritten route answers `null`.
 */
export function canonicalAppPathname(
  apps: readonly AppRouteLike[] | null | undefined,
  segment: string | null | undefined,
  pathname: string,
): string | null {
  const app = matchAppBySegment(apps, segment);
  const address = appAddressSegment(apps, app);
  if (!address || address === segment) return null;
  const parts = pathname.split('/');
  if (parts[1] !== 'apps' || parts[2] === undefined) return null;
  let current: string;
  try {
    current = decodeURIComponent(parts[2]);
  } catch {
    return null;
  }
  if (current !== segment) return null;
  parts[2] = encodeURIComponent(address);
  return parts.join('/');
}

/**
 * `navigation` with every in-app `url` entry that points into `app` written on
 * the app's one address ({@link appAddressSegment}), at every depth.
 *
 * An author writes such a `url` with the app's name (`/apps/setup/system/…`),
 * while the page it opens is on the package id. The menu matches an entry by
 * its address, so an entry left on the name is never the current page: its row
 * is not marked, its group stays closed and its area is not elected
 * (objectstack#46233). A reader that asks which entry the route addresses reads
 * the tree this returns; the links it draws then need no redirect either.
 *
 * Only the app segment changes. A `url` into another app, a server path and an
 * external address are kept as written.
 *
 * Returns `navigation` itself when nothing changes, and an entry whose own
 * subtree is untouched keeps its identity.
 */
export function navigationOnAppAddress(
  apps: readonly AppRouteLike[] | null | undefined,
  app: AppRouteLike | null | undefined,
  navigation: NavigationItem[],
): NavigationItem[] {
  let changed = false;
  const items = navigation.map((item) => {
    if (!item || item.type === 'separator') return item;
    const url = item.type === 'url' ? urlOnAppAddress(apps, app, item.url) : null;
    const children = Array.isArray(item.children) ? navigationOnAppAddress(apps, app, item.children) : item.children;
    if (url === null && children === item.children) return item;
    changed = true;
    return { ...item, ...(url === null ? {} : { url }), ...(children === item.children ? {} : { children }) } as NavigationItem;
  });
  return changed ? items : navigation;
}

/** `url` on `app`'s one address, or `null` when it is there already or does not point into `app`. */
function urlOnAppAddress(
  apps: readonly AppRouteLike[] | null | undefined,
  app: AppRouteLike | null | undefined,
  url: unknown,
): string | null {
  const segment = typeof url === 'string' ? /^\/apps\/([^/?#]+)/.exec(url)?.[1] : undefined;
  if (segment === undefined || !app) return null;
  const path = (url as string).split(/[?#]/, 1)[0];
  let named: string;
  try {
    named = decodeURIComponent(segment);
  } catch {
    return null;
  }
  if (matchAppBySegment(apps, named) !== app) return null;
  const pathname = canonicalAppPathname(apps, named, path);
  return pathname === null ? null : pathname + (url as string).slice(path.length);
}

/**
 * The console's own administration app. Only ever a LAST RESORT for the
 * resolution below — historically it was hardcoded as the FIRST choice, which
 * is the defect objectstack#7231 / objectui#4074 removed.
 */
const SETUP_APP_SEGMENT = 'setup';

/**
 * The apps a user can actually open, in metadata order. `active === false`
 * deactivates an app, the workbench excepted (`isSwitchedOn`); `hidden === true` keeps it out of the launcher (personal
 * settings and similar chrome). Neither is a place to send someone.
 *
 * One definition, because "an app the user can open" has to mean the same thing
 * to Home's launcher and to every producer that builds a link into an app.
 *
 * ⛔ Do NOT add `_unpublished` to this predicate (objectstack#6955 / objectstack-ai/objectstack#4829 A1).
 * It is the machine-managed ADR-0045 publish gate, and it is enforced
 * SERVER-SIDE — the REST metadata gate withholds unpublished apps from
 * non-builders, so any that reach this function belong to a builder entitled to
 * open them. Filtering here would hide a builder's own in-progress app from the
 * builder (and strand every link this module builds into it) while buying no
 * protection the server was not already providing. `hidden` is the opposite
 * case: it has no other enforcement point anywhere, so this filter IS its whole
 * implementation. Two keys, two layers; this reads exactly one of them. Pinned
 * by `__tests__/appRoute.test.ts`.
 */
export function filterActiveApps<T extends AppRouteLike>(apps: readonly T[] | null | undefined): T[] {
  if (!apps) return [];
  return apps.filter((a) => isSwitchedOn(a) && a?.hidden !== true);
}

/**
 * Which app should host a framework-owned, **app-independent** page for this
 * user — the Approvals Inbox (objectstack#7231), the full inbox
 * (`sys_inbox_message`) and the activity list (`sys_activity`) (objectui#4074).
 *
 * Those pages are mounted for every app (`system/approvals` sits in the host's
 * route fragment as BOTH `extraRoutes` and `extraRoutesNoApp`; `sys_*` objects
 * are framework-owned and resolve at `/apps/{any app}/{object}`), so the app
 * segment in their URL is a statement about WHERE THE USER IS, never about
 * where the page lives. Hardcoding `setup` there was a dead end for every
 * business user without access to the setup app, and an unannounced app switch
 * for everyone else — both measured in a browser on objectui#4074.
 *
 * Resolution order, each step falling through only when the previous one cannot
 * name an app the user can actually open:
 *   1. `preferred` — the app they are in, or last had open — RE-CHECKED against
 *      the live active list, so an app that was deactivated or hidden since is
 *      not resurrected as a link;
 *   2. their first active app — arbitrary but reachable, and on a business
 *      user's workspace that is a business app rather than `setup`;
 *   3. `preferred` unchecked, but ONLY when the list names no app at all. An
 *      empty list means "not loaded yet" (the pre-catalog render, or a consumer
 *      outside `MetadataProvider`) at least as often as it means "this user has
 *      no apps", and demoting a user who is demonstrably rendering inside
 *      `/apps/{preferred}/…` to `setup` would reintroduce the very defect this
 *      resolves. A caller with a genuinely empty workspace has no reachable app
 *      to offer anyway;
 *   4. `setup`. What is left is the degenerate app carrying neither
 *      `_packageId` nor `name` — nothing addressable to build a URL from — so
 *      the historical target is the least-surprising last resort rather than a
 *      broken link.
 *
 * Note step 1 takes ONE `preferred` hint: callers inside the `/apps/:appName/*`
 * router pass `currentAppName ?? params.appName` (the shell's published app,
 * then the URL's own segment); Home renders outside that router and has only
 * `currentAppName`, which is stale by construction — hence the re-check.
 */
export function resolveHostAppSegment(
  apps: readonly AppRouteLike[] | null | undefined,
  preferred: string | null | undefined,
): string {
  const active = filterActiveApps(apps);
  const stillActive = appRouteSegment(matchAppBySegment(active, preferred));
  if (stillActive) return stillActive;
  const firstActive = appRouteSegment(active[0]);
  if (firstActive) return firstActive;
  if (active.length === 0 && preferred) return preferred;
  return SETUP_APP_SEGMENT;
}

/**
 * Which app hosts the Approvals Inbox, and an approval request, opened with no
 * source app: Home's 我的工作, the bell outside an app, a notification, the
 * server's e-mail link (`/system/approvals?request=ID`, forwarded through
 * `/apps/setup/system/approvals`). objectstack#35505, ruling option A: such an
 * open stays inside an app and no longer lands in Setup by default.
 *
 * The ruling's order is the object's own app, then the current app, then the
 * last used app, then the first app. The first step needs the request's record,
 * so the request page asks it (`objectHostAppSegment`, the inbox's deep link);
 * this answers the other three, the app the inbox opens in and the request
 * falls back to:
 *   1. `current` — the app the user is in (`currentAppName`, the route's
 *      segment) — when it is still one they can open;
 *   2. `last` — the app they last had open (`LastAppProvider`'s `ui.app.last`,
 *      kept per person across sessions), when it still is;
 *   3. the first app they can open, then `resolveHostAppSegment`'s own last
 *      resorts.
 * Setup is never skipped: when it is the current or the last app, the request
 * stays there (the ruling's agreed default).
 */
export function resolveApprovalsHostSegment(
  apps: readonly AppRouteLike[] | null | undefined,
  current: string | null | undefined,
  last: string | null | undefined,
): string {
  const active = filterActiveApps(apps);
  const preferred = matchAppBySegment(active, current)
    ? current
    : matchAppBySegment(active, last)
      ? last
      : (current ?? last);
  return resolveHostAppSegment(apps, preferred);
}

/**
 * Whether a notification's app-relative `action_url` opens the Approvals Inbox
 * (`/system/approvals`, with or without `?request=ID`): the link the approvals
 * service writes on every request notice. Such a link is hosted by
 * {@link resolveApprovalsHostSegment}, not by the generic host.
 */
export function isApprovalsInboxLink(actionUrl: string | null | undefined): boolean {
  return /^\/?system\/approvals(?:[?#]|\/?$)/.test((actionUrl ?? '').trim());
}

/**
 * App → Studio reverse bridge (ADR-0080). Resolves a running app to its owning
 * package's 概览 Overview (`/studio/:packageId/overview`, where every door into
 * a package lands, objectstack#38392), or `null` when there is nothing to open:
 * - the viewer is not a workspace admin (designing mutates shared package
 *   metadata, so the entry point is admin-only — mirrors the runtime editors);
 * - the app has no owning package (runtime/DB apps), or its container is the
 *   DB-authored `sys_metadata` pseudo-package, which is not a package the
 *   Studio design surface can open.
 *
 * Writability of the target package is NOT checked here — the ADR-0070 D4 gate
 * stays the server-side authority, and the Studio surface itself renders
 * read-only packages as browse-only.
 */
export function appStudioDesignPath(
  app: AppRouteLike | null | undefined,
  isWorkspaceAdmin: boolean,
): string | null {
  if (!isWorkspaceAdmin) return null;
  const packageId = studioPackageId(app);
  if (!packageId) return null;
  return studioPackageOverviewPath(packageId);
}

/**
 * Deep-link from a running app straight to a specific interface's metadata in
 * Studio's "All metadata" area — e.g. viewing a dashboard opens
 * `/studio/:packageId/metadata/dashboard/<name>`, the item's page there.
 * objectstack#36502: the Interfaces pillar it used to open is retired; an
 * interface is designed in the running app, and this item page is where it is
 * read and, as a fallback, edited as metadata. Same admin/package guards as
 * {@link appStudioDesignPath}; returns null when the surface identity is
 * incomplete so the caller can fall back to the plain design path.
 */
export function appStudioSurfacePath(
  app: AppRouteLike | null | undefined,
  isWorkspaceAdmin: boolean,
  surface: { type?: string | null; name?: string | null } | null | undefined,
): string | null {
  if (!isWorkspaceAdmin) return null;
  const packageId = studioPackageId(app);
  if (!packageId) return null;
  const type = surface?.type;
  const name = surface?.name;
  if (!type || !name) return null;
  // The area's item page for every type, explicitly: not `studioItemPath`,
  // which sends a pillar type to its pillar.
  return studioMetadataItemAddress(packageId, type, name);
}

/**
 * Deep-link from a running app straight to a specific **object's** designer
 * in Studio — e.g. viewing the `account` records page opens
 * `/studio/:packageId/metadata/object/account`, the object designer
 * full-screen on its own address (objectstack#36904). Same admin/package
 * guards as {@link appStudioDesignPath}; returns null when the object name is
 * missing so the caller can fall back.
 */
export function appStudioObjectPath(
  app: AppRouteLike | null | undefined,
  isWorkspaceAdmin: boolean,
  objectName: string | null | undefined,
): string | null {
  if (!isWorkspaceAdmin) return null;
  const packageId = studioPackageId(app);
  if (!packageId) return null;
  if (!objectName) return null;
  return studioItemPath(packageId, 'object', objectName);
}

/**
 * Route types that correspond to an **interface** item. The console route type
 * (`/apps/:pkg/<type>/<name>`) doubles as the metadata type
 * (`dashboard` / `page` / `report`).
 */
const INTERFACE_SURFACE_ROUTE_TYPES = new Set(['dashboard', 'page', 'report']);

/**
 * Console `/apps/:pkg/<type>` route types that are NOT object records — the
 * interface surfaces (handled above) plus the `system` settings area. Any other
 * route type IS the object name (see `AppHeader`'s breadcrumb switch: the
 * `else if (routeType)` branch treats it as an object), so it deep-links that
 * object's designer ({@link appStudioObjectPath}).
 */
const NON_OBJECT_ROUTE_TYPES = new Set([...INTERFACE_SURFACE_ROUTE_TYPES, 'system']);

/**
 * App → Studio bridge target for a running-app route (ADR-0080). When the route
 * names a specific interface (a dashboard, page, or report — see
 * {@link INTERFACE_SURFACE_ROUTE_TYPES}), deep-link straight to THAT item in
 * Studio's "All metadata" area via {@link appStudioSurfacePath}. When it names an
 * object record page (the route type IS the object name), deep-link that object
 * in its designer via {@link appStudioObjectPath}. Otherwise (bare app root,
 * a `system` route, or an interface list route with no surface name) fall back
 * to the package's 概览 Overview via {@link appStudioDesignPath}. Returns
 * null when the bridge should not render (non-admin / no owning package).
 * Centralizes the route-type → surface-type mapping so `AppHeader` stays
 * declarative and the decision is unit-tested here.
 */
export function appStudioRoutePath(
  app: AppRouteLike | null | undefined,
  isWorkspaceAdmin: boolean,
  route: { type?: string | null; name?: string | null } | null | undefined,
): string | null {
  const type = route?.type;
  const name = route?.name;
  if (type && name && INTERFACE_SURFACE_ROUTE_TYPES.has(type)) {
    return appStudioSurfacePath(app, isWorkspaceAdmin, { type, name });
  }
  if (type && !NON_OBJECT_ROUTE_TYPES.has(type)) {
    return appStudioObjectPath(app, isWorkspaceAdmin, type);
  }
  return appStudioDesignPath(app, isWorkspaceAdmin);
}

/**
 * Shared guard: the owning package id usable by the Studio design surface.
 * Also the reading of a list's saved view row (objectstack#35933): the row
 * carries its served `_packageId`, and the same id names the same package.
 */
export function studioPackageId(app: AppRouteLike | null | undefined): string | null {
  const packageId = app?._packageId;
  if (typeof packageId !== 'string' || !packageId || packageId === 'sys_metadata') return null;
  return packageId;
}

/**
 * Where a notification's `action_url` should actually take the user
 * (objectui#5179).
 *
 * ## The contract this reads
 *
 * `action_url` is **app-relative**, and the producer says so in as many words.
 * `service-messaging`'s `actionUrlFor()` takes an explicit `payload.url` when
 * one is given, and otherwise synthesizes `/{object}/{id}` from the emit's
 * `source` "so the materialization is self-sufficient for navigation (the bell
 * no longer has the L2 event's `source_object/source_id` to fall back on —
 * ADR-0030 L5)". Its own pins carry that shape: `/showcase_task/t_42`,
 * `/opportunities/42`.
 *
 * So the field names a RECORD, not a console route. Which app hosts it is the
 * client's question — the same one {@link resolveHostAppSegment} answers for
 * `sys_inbox_message` and `sys_activity`, and for the same reason: notifications
 * are app-independent, so the app segment in the URL is a statement about WHERE
 * THE USER IS.
 *
 * Navigating the field verbatim is what objectui#5179 reported. `/showcase_task/t_42`
 * matches no route, so the console's catch-all (`<Route path="*" element={<Navigate
 * to="/" replace />} />`) forwards it to `/`, and `RootLandingRedirect` resolves
 * that to `/apps/<default app>` — the app landing page. Mark-as-read has already
 * fired by then, so the user's pointer to the record is not misdirected but gone.
 *
 * ## Why a resolver rather than a prefix at each call site
 *
 * Both producers of this navigation — Home's action centre and the top-bar bell
 * — had their own answer, and the two disagreed with each other AND with the
 * two "see all" drills sitting in the same files. One resolver is what makes
 * them incapable of drifting again; it is the same argument objectui#4074 made
 * for `resolveHostAppSegment` one screen up.
 *
 * ## The three shapes, and why each is distinguished
 *
 * - **external** (`https://…`, or any other scheme) — a producer-supplied
 *   `payload.url` pointing off-console. It must never be hosted: prefixing
 *   would build `/apps/crm/https://…`, a route that does not exist. The caller
 *   decides how to open it, because "new tab" is a UI decision, not a routing one.
 * - **already a console route** (`/apps/…`) — an explicit `payload.url` that has
 *   already named its app. Hosting it twice (`/apps/crm/apps/acme/…`) would
 *   break the one case that worked before this fix.
 * - **app-relative** (everything else) — the synthesized `/{object}/{id}`, and
 *   the case this exists for. Hosted under `hostAppSegment`.
 *
 * Returns `null` for an absent or blank url, so callers keep their own fallback
 * (Home opens the full inbox; the bell has no link to follow) rather than
 * receiving a fabricated target. A protocol-relative `//host/path` counts as
 * external — it is a URL to another origin, whatever the current scheme.
 */
export type NotificationTarget =
  /** Off-console. Hand to `window.open`, never to the router. */
  | { kind: 'external'; url: string }
  /** An in-console path, ready for `navigate()`. */
  | { kind: 'route'; path: string };

export function resolveNotificationTarget(
  actionUrl: string | null | undefined,
  hostAppSegment: string,
): NotificationTarget | null {
  const url = (actionUrl ?? '').trim();
  if (!url) return null;
  // Any scheme (`https:`, `mailto:`, …) or a protocol-relative `//host` is off
  // this console's router. Deliberately broader than an http(s) test: a
  // `mailto:` link prefixed into `/apps/crm/mailto:…` is just as broken.
  if (/^[a-z][a-z0-9+.-]*:/i.test(url) || url.startsWith('//')) return { kind: 'external', url };
  const rel = url.startsWith('/') ? url : `/${url}`;
  // Already addressed to an app — `/apps` alone included, which is the app
  // launcher rather than a record, but still this console's own route.
  if (rel === '/apps' || rel.startsWith('/apps/')) return { kind: 'route', path: rel };
  return { kind: 'route', path: `/apps/${hostAppSegment}${rel}` };
}
