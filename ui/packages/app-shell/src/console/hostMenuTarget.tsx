// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Where a person's organizations live when the host serves its own
 * organization entries (objectstack#40181).
 *
 * On a cloud-managed environment (`features.cloudManaged`) and on a host that
 * serves its own organization rows (`features.hostOrganizationMenu`, the cloud
 * control plane, objectstack#40089), organizations are not this console's to
 * draw: the account menu's built-in My Organizations / Create Organization
 * rows yield there (`account.app.ts`), and the host contributes its own row
 * into the Account app's `grp_account_menu_organization` (objectstack#39901).
 * The legacy organization pages (`/organizations`, `/organizations/:slug/*`)
 * stayed routed, so an old link, the sign-in and register pages, the
 * accept-invitation page and the shell's no-organization redirect still drew
 * them, with another layout and the slug.
 *
 * Here, on such a host, those routes send the person to the page the host's
 * row names. The console names no cloud page: the target is the first row the
 * served Account app carries in its organization section that is not one of
 * the built-in rows, opened as the account menu opens it (`resolveHref`, the
 * same base path, a server path or an absolute address by a document load).
 * No new metadata key and no setting: the host's own declaration is the
 * answer.
 *
 * Self-hosted and local deployments, where neither flag is on, draw the
 * legacy pages exactly as before. A host that turns a flag on but contributes
 * no usable row also keeps them: there is nowhere else to send the person.
 *
 * ⛔ A target that resolves back under `/organizations` is never taken: that is
 * a loop, not a destination.
 *
 * ## A target per legacy page (objectstack#41305)
 *
 * The member, invitation and settings addresses
 * (`/organizations/:slug/members`, `…/invitations`, `…/settings`; the bare
 * `/organizations/:slug`, whose legacy index opened members, counts as
 * members) can each open a page of their own kind. The host says which by
 * contributing a group per kind into the organization section,
 * {@link ORGANIZATION_PAGE_GROUP_IDS} (`grp_account_menu_organization_members`
 * and so on), holding the row of that page; the first row of the group this
 * console can open is the kind's target, by the same rule as above. No new
 * metadata key: a group id is a value, and the section's reserved ids are
 * already the contract. The menu draws none of these groups, and the
 * section's own target skips them, so a host that declares no kind group
 * behaves exactly as before: every legacy address opens the one target.
 *
 * The kind's page is a page of the ACTIVE organization, while the legacy
 * address names one by slug. So the kind target is taken only when:
 *
 * - the slug names this session's active organization (case ignored), read
 *   once the organization list has answered; and
 * - the target opens in this session: a console route, a server path, or an
 *   absolute address on this console's origin. A page on another origin (a
 *   hosted environment pointing at the cloud console) runs under that
 *   origin's own session and its own active organization, which this console
 *   cannot read, so a slug match here proves nothing there.
 *
 * Otherwise (another organization, no active one, a kind the host declares
 * nothing for, an address on another origin) the person lands on the one
 * target, the host's organizations page, and chooses the organization there.
 * ⛔ The console never switches the active organization to follow a slug: the
 * legacy layout did, and on such a host it draws nothing.
 *
 * @module
 */

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { classifyNavigationTarget } from '@object-ui/core';
import { NAV_RUN_ACTION_PARAM, resolveHref } from '@object-ui/layout';
import { useMetadata } from '../providers/MetadataProvider.js';
import type { NavigationItem } from '@object-ui/types';
import { useAuth, type AuthPublicConfig } from '@object-ui/auth';
import {
  ACCOUNT_MENU_GROUP_ID,
  ACCOUNT_MENU_ORGANIZATION_GROUP_ID,
  ORGANIZATION_PAGE_GROUP_IDS,
  isOrganizationPageGroup,
  type OrganizationPageKind,
} from '../layout/accountMenuNav.js';
import { appAddressSegment } from '../utils/appRoute.js';
import { ConsoleBootFallback } from './ConsoleBootShell.js';
import { resolveRootUrl } from './organizations/resolveHomeUrl.js';

/** The Account app's own organization rows (`account.app.ts`): they open the legacy pages. */
export const BUILT_IN_ORGANIZATION_ROW_IDS: readonly string[] = [
  'nav_account_menu_organizations',
  'nav_account_menu_create_organization',
];

/** Whether the host serves its own organization entries, the reading the built-in rows yield on. */
export function hostServesOrganizations(features: AuthPublicConfig['features'] | null | undefined): boolean {
  return features?.cloudManaged === true || features?.hostOrganizationMenu === true;
}

/**
 * Where the host's organizations page is: `href`, and `leaves` when it is not
 * a console route (an absolute address, or a path the server answers) and so
 * is opened by a document load instead of the router.
 */
export interface HostOrganizationsTarget {
  href: string;
  leaves: boolean;
}

type ServedApp = Record<string, unknown> & {
  name?: unknown;
  _packageId?: unknown;
  active?: unknown;
  navigation?: unknown;
};

/**
 * Under `/organizations`, the legacy pages themselves: never a target. Case is
 * ignored, as the router matches routes regardless of it.
 */
function isLegacyOrganizationsPath(href: string): boolean {
  const path = (href.split(/[?#]/, 1)[0] ?? '').toLowerCase();
  return path === '/organizations' || path.startsWith('/organizations/');
}

/**
 * An absolute address on this console's own origin and under its mount, as a
 * console path (`https://host/_console/organizations` → `/organizations`), or
 * `null` when it is elsewhere. A same-origin address back to the legacy pages
 * would reload them forever.
 */
function consolePathOf(href: string, consoleRoot: string): string | null {
  let url: URL;
  let root: URL;
  try {
    url = new URL(href);
    root = new URL(consoleRoot);
  } catch {
    return null;
  }
  if (url.origin !== root.origin) return null;
  const mount = root.pathname.endsWith('/') ? root.pathname : `${root.pathname}/`;
  const path = url.pathname.toLowerCase();
  if (!path.startsWith(mount.toLowerCase()) && path !== mount.slice(0, -1).toLowerCase()) return null;
  return `/${url.pathname.slice(mount.length)}${url.search}${url.hash}`;
}

/** This console's mount (`resolveRootUrl`), or `''` where it cannot be read. */
function currentConsoleRoot(): string {
  try {
    return resolveRootUrl();
  } catch {
    return '';
  }
}

/** Which declared menu rows to read, and which of them never to take. */
export interface DeclaredMenuTargetQuery {
  /** The served app whose navigation declares the rows. */
  app: string;
  /** The group path to the rows, outermost first; its leaves at every depth are read in order. */
  groupPath: readonly string[];
  /** Rows the console itself declares there: never a host's target. */
  skipIds: readonly string[];
  /** A console path that must never be the target (a loop back to where the person is). */
  isLoop: (consolePath: string) => boolean;
  /**
   * Direct children of the group whose rows are not this query's, skipped with
   * everything under them. Only direct children: the account menu drops the
   * same children by the same predicate (`accountMenuSections`), so a group
   * nested deeper is an ordinary group to both.
   */
  skipGroup?: (item: NavigationItem) => boolean;
}

function leavesOf(items: readonly NavigationItem[] | undefined): NavigationItem[] {
  const out: NavigationItem[] = [];
  for (const item of items ?? []) {
    if (!item || item.type === 'separator') continue;
    if (item.type === 'group') out.push(...leavesOf(item.children));
    else out.push(item);
  }
  return out;
}

function groupAt(
  navigation: readonly NavigationItem[],
  path: readonly string[],
  skipGroup?: (item: NavigationItem) => boolean,
): NavigationItem[] | undefined {
  let level: readonly NavigationItem[] | undefined = navigation;
  for (const id of path) {
    const group: NavigationItem | undefined = level?.find((item) => item?.type === 'group' && item.id === id);
    if (!group) return undefined;
    level = group.children;
  }
  return leavesOf(skipGroup ? level?.filter((item) => !skipGroup(item)) : level);
}

/**
 * The first row a host declares in a served app's menu group that this
 * console can open, as the menus open it (`resolveHref` under the app's own
 * base path, `classifyNavigationTarget`), or `null`. Rows the console declares
 * itself, actions, components, relative `./` rows and any row that resolves
 * to a loop (a console path, or an absolute address on this console's own
 * origin and mount) are skipped. Pure: callers decide when inputs are
 * conclusive.
 */
export function declaredMenuTargetFrom(
  apps: readonly unknown[] | null | undefined,
  query: DeclaredMenuTargetQuery,
  consoleRoot: string = currentConsoleRoot(),
): HostOrganizationsTarget | null {
  const served = (apps ?? []) as ServedApp[];
  const app = served.find((a) => a?.name === query.app && a.active !== false);
  if (!app || !Array.isArray(app.navigation)) return null;
  const rows = groupAt(app.navigation as NavigationItem[], query.groupPath, query.skipGroup) ?? [];
  const basePath = `/apps/${appAddressSegment(served, app) ?? query.app}`;
  for (const item of rows) {
    if (!item?.id || query.skipIds.includes(item.id)) continue;
    if (item.type === 'action' || item.type === 'component') continue;
    const { href, server } = resolveHref(item, basePath);
    const kind = classifyNavigationTarget(href);
    if (kind !== 'web' && kind !== 'path') continue;
    // A relative `./` row resolves against the route it would leave from.
    if (kind === 'path' && href.startsWith('./')) continue;
    if (kind === 'path' && query.isLoop(href)) continue;
    if (kind === 'web') {
      const consolePath = consolePathOf(href, consoleRoot);
      if (consolePath !== null && query.isLoop(consolePath)) continue;
    }
    return { href, leaves: kind === 'web' || Boolean(server) };
  }
  return null;
}

/**
 * The organizations rows: the Account app's organization section
 * (objectstack#39901), less the kind groups (objectstack#41305), which name
 * other pages.
 */
const ORGANIZATIONS_QUERY: DeclaredMenuTargetQuery = {
  app: 'account',
  groupPath: [ACCOUNT_MENU_GROUP_ID, ACCOUNT_MENU_ORGANIZATION_GROUP_ID],
  skipIds: BUILT_IN_ORGANIZATION_ROW_IDS,
  isLoop: isLegacyOrganizationsPath,
  skipGroup: isOrganizationPageGroup,
};

/** The rows of one kind's group inside the organization section (objectstack#41305). */
function organizationPageQuery(kind: OrganizationPageKind): DeclaredMenuTargetQuery {
  return {
    app: 'account',
    groupPath: [ACCOUNT_MENU_GROUP_ID, ACCOUNT_MENU_ORGANIZATION_GROUP_ID, ORGANIZATION_PAGE_GROUP_IDS[kind]],
    skipIds: BUILT_IN_ORGANIZATION_ROW_IDS,
    isLoop: isLegacyOrganizationsPath,
  };
}

/**
 * The host's organizations page as the served Account app declares it, or
 * `null` when it declares none this console can open.
 */
export function hostOrganizationsTargetFrom(
  apps: readonly unknown[] | null | undefined,
  consoleRoot: string = currentConsoleRoot(),
): HostOrganizationsTarget | null {
  return declaredMenuTargetFrom(apps, ORGANIZATIONS_QUERY, consoleRoot);
}

/**
 * Whether `href` opens under this console's own session: a console route or a
 * server path, or an absolute address on the console's origin. A page on
 * another origin runs under that origin's session, with its own active
 * organization.
 */
function opensInThisSession(href: string, consoleRoot: string): boolean {
  if (href.startsWith('/') && !href.startsWith('//')) return true;
  try {
    return new URL(href).origin === new URL(consoleRoot).origin;
  } catch {
    return false;
  }
}

/**
 * The page the host declares for one legacy kind (objectstack#41305), or
 * `null` when it declares none this console can open in this session (see the
 * module notes: a page on another origin is never a kind target).
 */
export function hostOrganizationPageTargetFrom(
  apps: readonly unknown[] | null | undefined,
  kind: OrganizationPageKind,
  consoleRoot: string = currentConsoleRoot(),
): HostOrganizationsTarget | null {
  const target = declaredMenuTargetFrom(apps, organizationPageQuery(kind), consoleRoot);
  return target && opensInThisSession(target.href, consoleRoot) ? target : null;
}

/** A legacy address under `/organizations/:slug`: the slug, and the kind of page it opened. */
export interface LegacyOrganizationAddress {
  slug: string;
  /** `undefined` for a sub-path that is none of the kinds. */
  kind: OrganizationPageKind | undefined;
}

const ORGANIZATION_PAGE_KINDS: readonly OrganizationPageKind[] = ['members', 'invitations', 'settings'];

/**
 * Reads a console path as a legacy organization address: `null` for
 * `/organizations` itself and anything outside it; the bare
 * `/organizations/:slug` is members, as its legacy index route opened members.
 * Case is ignored, as the router ignores it; the slug is decoded.
 */
export function legacyOrganizationAddress(pathname: string): LegacyOrganizationAddress | null {
  const parts = pathname.split('/').filter(Boolean);
  if (parts.length < 2 || parts[0]!.toLowerCase() !== 'organizations') return null;
  let slug: string;
  try {
    slug = decodeURIComponent(parts[1]!);
  } catch {
    return null;
  }
  if (!slug) return null;
  if (parts.length === 2) return { slug, kind: 'members' };
  const segment = parts[2]!.toLowerCase();
  const kind = parts.length === 3 ? ORGANIZATION_PAGE_KINDS.find((k) => k === segment) : undefined;
  return { slug, kind };
}

/**
 * The page a legacy address opens, given the one target (`general`), pure:
 *
 * - the kind's own target when the address names a kind, the host declares a
 *   page for it that opens in this session, and the slug names the active
 *   organization (`activeSlug`, case ignored);
 * - `general` otherwise.
 *
 * `kindTarget` says which one it is: only the general target carries a legacy
 * create request ({@link hostOrganizationsHref}).
 */
export function legacyOrganizationTargetFrom(input: {
  general: HostOrganizationsTarget;
  apps: readonly unknown[] | null | undefined;
  pathname: string;
  activeSlug: string | null | undefined;
  consoleRoot?: string;
}): HostOrganizationsTarget & { kindTarget: boolean } {
  const fallback = { ...input.general, kindTarget: false };
  const address = legacyOrganizationAddress(input.pathname);
  if (!address?.kind || !input.activeSlug) return fallback;
  if (address.slug.toLowerCase() !== input.activeSlug.toLowerCase()) return fallback;
  const target = hostOrganizationPageTargetFrom(input.apps, address.kind, input.consoleRoot ?? currentConsoleRoot());
  return target ? { ...target, kindTarget: true } : fallback;
}

/**
 * The host's organizations page for this console:
 *
 * - `undefined` while the served features or the app list are still out;
 * - `null` when the host serves no organization entries of its own (the
 *   self-hosted case), or declares no row this console can open;
 * - the target otherwise.
 *
 * Reads the app list only on such a host: elsewhere it answers from the
 * features alone.
 */
export function useHostOrganizationsTarget(): HostOrganizationsTarget | null | undefined {
  const hostServes = useHostServesOrganizations();
  const { apps, getTypeStatus } = useMetadata();
  // `getTypeStatus` absent means always ready (hand-rolled contexts); any
  // settled answer, `error` included, is conclusive: an unreadable app list
  // names no target, and the legacy page stays.
  const appStatus = getTypeStatus?.('app');
  const appsSettled = appStatus === undefined || appStatus === 'ready' || appStatus === 'error';
  return useMemo(() => {
    if (hostServes === undefined) return undefined;
    if (!hostServes) return null;
    if (!appsSettled) return undefined;
    return hostOrganizationsTargetFrom(apps);
  }, [hostServes, appsSettled, apps]);
}

/**
 * {@link hostServesOrganizations} for the served `GET /auth/config`:
 * `undefined` until it answers, `false` when it fails or carries no features.
 * Held as a boolean, so a re-read that answers the same keeps the same state.
 */
function useHostServesOrganizations(): boolean | undefined {
  const { getAuthConfig } = useAuth();
  const [hostServes, setHostServes] = useState<boolean | undefined>(() =>
    typeof getAuthConfig === 'function' ? undefined : false,
  );
  useEffect(() => {
    if (typeof getAuthConfig !== 'function') return;
    let cancelled = false;
    getAuthConfig()
      .then((cfg) => {
        if (!cancelled) setHostServes(hostServesOrganizations(cfg?.features));
      })
      .catch(() => {
        if (!cancelled) setHostServes(false);
      });
    return () => {
      cancelled = true;
    };
  }, [getAuthConfig]);
  return hostServes;
}

/**
 * The action name a legacy `?create=1` asks the host's organizations page to
 * open (objectstack#40228): a cross-product name, the one a host must give
 * its create-organization button's inline action (taught in the pages guide,
 * "Opening a page button from the address"). The page address (`?runAction=`)
 * opens that button's dialog once the page has drawn it; the action must ask
 * for something first (its `params`), as an address never runs an action. A
 * host whose page carries no button of that name draws its page and nothing
 * more.
 */
export const HOST_CREATE_ORGANIZATION_ACTION = 'create_organization';

/** The legacy list's own create request (`?create=1`, `OrganizationsPage`). */
const LEGACY_CREATE_PARAM = 'create';

/** A console page route: `/apps/APP/page/PAGE`, alone or at the end of a console mount. */
const CONSOLE_PAGE_ROUTE = /(^|\/)apps\/[^/]+\/page\/[^/]+\/?$/;

/**
 * Whether `path` (no query, no hash) is a console page route: a console path,
 * or an absolute address whose path ends in one (another console's mount).
 */
function isConsolePageRoute(path: string): boolean {
  if (/^[a-z][a-z0-9+.-]*:/i.test(path)) {
    try {
      return CONSOLE_PAGE_ROUTE.test(new URL(path).pathname);
    } catch {
      return false;
    }
  }
  return path.startsWith('/') && CONSOLE_PAGE_ROUTE.test(path);
}

/**
 * `href` with the page address of {@link HOST_CREATE_ORGANIZATION_ACTION}
 * added when the legacy address asked to create (`?create=1`) and `href` is a
 * console page route, else `href` as it is: an object list, a server path or
 * an address that is not a console page gets nothing. Query and hash of
 * `href` are kept.
 */
export function hostOrganizationsHref(href: string, legacySearch: string): string {
  if (new URLSearchParams(legacySearch).get(LEGACY_CREATE_PARAM) !== '1') return href;
  const hashAt = href.indexOf('#');
  const hash = hashAt >= 0 ? href.slice(hashAt) : '';
  const beforeHash = hashAt >= 0 ? href.slice(0, hashAt) : href;
  const queryAt = beforeHash.indexOf('?');
  const path = queryAt >= 0 ? beforeHash.slice(0, queryAt) : beforeHash;
  if (!isConsolePageRoute(path)) return href;
  const params = new URLSearchParams(queryAt >= 0 ? beforeHash.slice(queryAt + 1) : '');
  params.set(NAV_RUN_ACTION_PARAM, HOST_CREATE_ORGANIZATION_ACTION);
  return `${path}?${params.toString()}${hash}`;
}

/**
 * The page a legacy address opens on a host that serves its own organization
 * pages (`general` is the one target): `undefined` while the answer that
 * decides it is out. Only an address of a kind the host declares a page for
 * waits, on the organization list, which names the active organization;
 * every other address goes to `general` at once.
 */
function useLegacyOrganizationTarget(
  general: HostOrganizationsTarget,
): (HostOrganizationsTarget & { kindTarget: boolean }) | undefined {
  const { pathname } = useLocation();
  const { apps } = useMetadata();
  const { activeOrganization, isOrganizationsLoading, isMembershipResolved } = useAuth();
  return useMemo(() => {
    const address = legacyOrganizationAddress(pathname);
    const declared = address?.kind ? hostOrganizationPageTargetFrom(apps, address.kind) : null;
    if (!declared) return { ...general, kindTarget: false };
    // `isMembershipResolved` absent means answered (hand-rolled contexts).
    if (isOrganizationsLoading || isMembershipResolved === false) return undefined;
    return legacyOrganizationTargetFrom({ general, apps, pathname, activeSlug: activeOrganization?.slug });
  }, [general, apps, pathname, activeOrganization?.slug, isOrganizationsLoading, isMembershipResolved]);
}

/**
 * Sends the person to the page the legacy address opens, replacing the
 * legacy address in history. A legacy create request travels as the page
 * address of the host's create action ({@link hostOrganizationsHref}), on the
 * one target only.
 */
function GoToHostOrganizations({ target: general }: { target: HostOrganizationsTarget }) {
  const navigate = useNavigate();
  const { search } = useLocation();
  // Read as the legacy address arrived: the hop below replaces it.
  const [legacySearch] = useState(search);
  const target = useLegacyOrganizationTarget(general);
  useEffect(() => {
    if (!target) return;
    const href = target.kindTarget ? target.href : hostOrganizationsHref(target.href, legacySearch);
    if (target.leaves) window.location.replace(href);
    else navigate(href, { replace: true });
  }, [target, navigate, legacySearch]);
  // The splash the guard above was showing stays up until the target paints.
  return <ConsoleBootFallback />;
}

/**
 * Wraps a legacy organization page. On a host that serves its own
 * organization entries it draws none of the page, not for a frame: the splash
 * while the answer is out, then the host's page. Elsewhere it draws
 * `children` once the served features are in (the same wait the account menu
 * makes before drawing its organization rows).
 */
export function HostOrganizationsGate({ children }: { children: ReactNode }) {
  const target = useHostOrganizationsTarget();
  if (target === undefined) return <ConsoleBootFallback />;
  if (target === null) return <>{children}</>;
  return <GoToHostOrganizations target={target} />;
}

/**
 * A console path with its `/apps/<segment>` written as the app's one address
 * (`appAddressSegment`, the package id where it is unambiguous), the address
 * `AppContent` rewrites the URL to (`canonicalAppPathname`, #26183). A host's
 * row naming its app by name (`/apps/cloud_control/…`) and the URL the console
 * settled on (`/apps/<packageId>/…`) are then the same page
 * (objectstack#40314). A segment no served app answers to is kept as it is.
 * Case is ignored, as the router matches routes regardless of it.
 */
function canonicalConsolePath(path: string, apps: readonly unknown[] | null | undefined): string {
  const trimmed = (path.length > 1 ? path.replace(/\/+$/, '') : path).toLowerCase();
  const parts = trimmed.split('/');
  if (parts[1] !== 'apps' || !parts[2]) return trimmed;
  let segment: string;
  try {
    segment = decodeURIComponent(parts[2]);
  } catch {
    return trimmed;
  }
  const served = (apps ?? []) as ServedApp[];
  const lower = (v: unknown) => (typeof v === 'string' ? v.toLowerCase() : v);
  const app =
    served.find((a) => lower(a?._packageId) === segment) ?? served.find((a) => lower(a?.name) === segment);
  const address = app ? appAddressSegment(served, app) : undefined;
  if (address) parts[2] = encodeURIComponent(address).toLowerCase();
  return parts.join('/');
}

/**
 * Whether the current address is the host's organizations page, a console
 * route (objectstack#40181): the shell's organization gate lets it through
 * without an active organization, as it let the legacy list through, so a
 * person with no organization, or none chosen, reaches it instead of looping
 * between it and `/organizations`.
 *
 * The two are compared as the app's one address (objectstack#40314): the
 * host's row may name its app by name while the console has rewritten the URL
 * to the package id, and a literal comparison then never matched, so the gate
 * sent the person back to `/organizations`, which sent them here, forever.
 * `apps` is the served app list the target was read from.
 */
export function isAtHostOrganizations(
  target: HostOrganizationsTarget | null | undefined,
  pathname: string,
  apps?: readonly unknown[] | null,
): boolean {
  if (!target || target.leaves) return false;
  const path = target.href.split(/[?#]/, 1)[0] ?? '';
  return canonicalConsolePath(path, apps) === canonicalConsolePath(pathname, apps);
}

/** {@link isAtHostOrganizations} for the router's current location and the served apps. */
export function useIsAtHostOrganizations(target: HostOrganizationsTarget | null | undefined): boolean {
  const { pathname } = useLocation();
  const { apps } = useMetadata();
  return isAtHostOrganizations(target, pathname, apps);
}
