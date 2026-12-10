// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * PackagesPage — Setup → Packages, the administrator's list of every package
 * in the environment.
 *
 * Backed entirely by the existing `/api/v1/packages` REST surface
 * (see framework `http-dispatcher.handlePackages`).
 *
 * objectstack#36834 — the page had two faces, chosen by the URL's `face`
 * param. objectstack#37401 retired the DEVELOPMENT face (no `face`): its
 * addresses redirect (`PackagesRoute.tsx`, `retiredPackagesFace.ts`, which
 * also maps each of its actions to its home in Studio or here). What is left
 * is the ADMINISTRATION face, Setup → Packages (`?face=admin`, or the retired
 * Installed Apps address `?source=marketplace`): every package of every
 * source, one line per app with its modules folded under it, a Source filter,
 * Import and New Package (which lands in Studio on the new package) in the
 * header, and in the detail sheet View info, enable / disable and delete
 * (with its keep-data choice), plus "Open in Studio" on an authored package.
 */

import * as React from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Package as PackageIcon,
  Plus,
  Search,
  FileUp,
  Power,
  PowerOff,
  ExternalLink,
  AlertTriangle,
  Trash2,
  Eye,
  MoreHorizontal,
  ChevronDown,
  ChevronRight,
  Info,
} from 'lucide-react';
import {
  Button,
  Input,
  Badge,
  Label,
  Separator,
  Skeleton,
  Empty,
  EmptyTitle,
  EmptyDescription,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  RadioGroup,
  RadioGroupItem,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  ToggleGroup,
  ToggleGroupItem,
  cn,
} from '@object-ui/components';
import { useMetadataLocale, t, tFormat, translateMetadataType, type SupportedLocale } from './i18n.js';
import { canonicalMetaUrlType } from '@objectstack/spec/shared';
import { isGrantActive } from '../managedEnvironmentUsers.js';
import { useMetadataClient } from './useMetadata.js';
import { newAppStep } from '../studio-design/newAppDoor.js';
import { PackageFormDialog } from './PackageFormDialog.js';
import { EditPackageDialog, PACKAGES_API, packagesApiJson } from './packageActions.js';
import { readPackageRemovalContents, type PackageRemovalState } from './packageRemovalContents.js';
import { PackageRemovalSummary } from './PackageRemovalSummary.js';
import { useAdapter } from '@object-ui/react';
import { useObjectLabel } from '@object-ui/i18n';
import { PageHeader } from '../../layout/PageHeader.js';
import { errorCodeIs } from '@object-ui/types';
import { RefusalMessage } from '../../components/RefusalMessage.js';
import { forgetPackageListReads } from '../studio-design/packages-io.js';
import { useWorkspaceAdminStatus } from '@object-ui/auth';
import { getRuntimeConfig, isMarketplaceEnabled } from '../../runtime-config.js';
import {
  getMarketplacePackage,
  readMarketplaceInstalls,
  type LocalInstallEntry,
} from '../../console/marketplace/marketplaceApi.js';
import { updateTarget } from '../../console/marketplace/installState.js';
import { UpdateAvailableBadge } from '../../console/marketplace/UpdateAvailableBadge.js';
import { useMarketplaceNamespace } from '@object-ui/i18n/namespaces/marketplace';
import { MarketplaceNotLoaded, MarketplaceRowActions } from '../../console/marketplace/MarketplaceRowActions.js';
import { useDependencyMissingText } from '../../console/marketplace/dependencyMissing.js';
import { useProtocolCheckSkippedText } from '../../console/marketplace/protocolCheckSkipped.js';
import { ProtocolCheckSkippedNote } from '../../console/marketplace/ProtocolCheckSkippedNote.js';
import type { InstalledPackageAtEitherStage } from '@objectstack/spec/api-assembled';
import { studioPackageOverviewPath } from '../studio-design/studioOverviewAddress.js';
import { LooseItemsBanner } from './LooseItemsBanner.js';
import { PackageCustomizationsPanel } from '../studio-design/PackageCustomizationsPanel.js';
import { isCustomizationPackage } from '@objectstack/spec/kernel';
import {
  PACKAGE_SOURCES,
  PACKAGES_ADMIN_FACE,
  PACKAGES_FACE_PARAM,
  PACKAGES_NEW_PACKAGE_VALUE,
  PACKAGES_NEW_PARAM,
  PACKAGES_PACKAGE_PARAM,
  PACKAGES_SOURCE_PARAM,
  PackageSourceRefusal,
  readPackagesFace,
  readServedSource,
  readSourceFilter,
  type PackageSource,
} from './packageSource.js';

/* -------------------------------------------------------------------------- */
/* Types + API                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * The subset of a package manifest this admin LIST renders, kept open.
 *
 * Named `PackageManifestRow`, not `PackageManifest`, and deliberately NOT
 * derived (objectstack#4115). `@objectstack/spec/cloud` owns `PackageManifest`
 * — the full authored manifest, with `defaultDatasource`, `type`, `scope`,
 * `dependencies`, `contributes`, `capabilities`, `sandboxing` and ~30 more keys
 * required or modelled. This page reads whatever `/api/v1/packages` happens to
 * return, from runtimes of different vintages, and renders six columns from it;
 * every key is optional here because an older control plane really does omit
 * them, and the index signature is load-bearing — it lets a row flow into the
 * spec-driven `PackageFormDialog` (which types the manifest as a loose record)
 * without a cast, and preserves keys this page does not render.
 *
 * So this is a lenient READ PROJECTION over the spec's manifest, not a second
 * definition of it: it must stay assignable-from anything the wire sends, which
 * is the opposite of what the spec type is for. `__tests__/spec-symbol-parity.test.ts`
 * pins that the spec does not own the `…Row` name and that the projection's keys
 * are a subset of the spec manifest's, so a key invented here fails loudly.
 */
export interface PackageManifestRow {
  id: string;
  name?: string;
  version?: string;
  type?: string;
  scope?: 'cloud' | 'system' | 'project';
  description?: string;
  /** The packages this one declares (ADR-0141 D1): a module names the app it extends here. */
  dependencies?: Record<string, string>;
  [key: string]: unknown;
}

/**
 * One installed-package row, as `/api/v1/packages` returns it.
 *
 * Named `InstalledPackageRow` for the same reason: the spec's
 * `InstalledPackage` (`@objectstack/spec/kernel`) requires `manifest`,
 * `status` and `enabled`, types `manifest` as the full spec `PackageManifest`,
 * and adds `installedAt`, `updatedAt`, `installedVersion`, `previousVersion`,
 * `settings`, `upgradeHistory` and `registeredNamespaces`. This row is the
 * lenient projection of it that the list actually consumes — except for the
 * two statements the list draws a column from, which are taken from the
 * served row's own declaration rather than spelled again here.
 *
 * `source` and `writable` come from `InstalledPackageAtEitherStage`
 * (`@objectstack/spec/api-assembled`, the element both read doors serve), both
 * required there (objectstack#24010) and both separate statements:
 *  - `source` — where the package came from: the Source column and the
 *    `?source=` filter read it (`packageSource.ts`, objectui#12790);
 *  - `writable` — what the server lets an org do to the package
 *    (objectstack#14375): the Scope badge's writable / read-only half reads it
 *    (objectui#12723). ⛔ Never a Source signal.
 *
 * The list reads both at load (`UncheckedPackageRow` below is the wire before
 * that read) and refuses a row by name when either is missing.
 *
 * `disableable` is the disable door's own verdict, served beside `writable`
 * (objectstack#28318): the detail sheet offers Disable from it alone, never
 * from `writable`, `manifest.type` or `scope` — a module of an installed app
 * is `disableable` and not `writable`. Read like `writable` in the sheet:
 * anything but `true` offers no Disable, the answer the door would give.
 */
export interface InstalledPackageRow extends Pick<InstalledPackageAtEitherStage, 'source' | 'writable'> {
  disableable?: InstalledPackageAtEitherStage['disableable'];
  manifest: PackageManifestRow;
  status?: string;
  enabled?: boolean;
  statusChangedAt?: string;
  errorMessage?: string;
}

/**
 * A `/api/v1/packages` row as the wire hands it, before the list has read its
 * two declared statements: `source` and `writable` are whatever arrived, and
 * only the list's load turns one into an {@link InstalledPackageRow}.
 */
type UncheckedPackageRow = Omit<InstalledPackageRow, 'source' | 'writable'> & {
  source?: unknown;
  writable?: unknown;
};

// objectstack#37139 — the package REST surface and the whole-package actions
// live in `packageActions.tsx`, shared with Studio's 「⋯」 package menu.
const API = PACKAGES_API;
const apiJson = packagesApiJson;

/**
 * The code `PATCH /packages/:id/disable` answers, with `409`, while a
 * validation rule of an enabled package reads a field the package adds through
 * `objectExtensions` (registered in the spec's error-code ledger). Its message
 * names every such rule and the remedy; the refusal carries no `details`.
 */
const DISABLE_RESTRICTED_BY_VALIDATION_RULE = 'PACKAGE_DISABLE_RESTRICTED_BY_VALIDATION_RULE';

/* -------------------------------------------------------------------------- */
/* What a disable takes away from people (objectstack#40301)                   */
/* -------------------------------------------------------------------------- */

/**
 * The access metadata a package holds: the positions and permission sets a
 * disable takes out of service, so everyone holding them loses the access
 * they grant until the package is enabled again.
 *
 * Read from the doors that already exist, as the Delete dialog's list is
 * (`packageRemovalContents.ts`), never a route of its own:
 *  - `GET /api/v1/packages/:id/export` — the package's items, one collection
 *    per metadata type (`positions`, `permissions`).
 *  - the data list of `sys_user_position` and `sys_user_permission_set` — who
 *    holds them.
 */
export interface PackageAccessContents {
  positions: Array<{ name: string; label: string }>;
  permissionSets: Array<{ name: string; label: string }>;
}

/** Reads the export door's answer into the positions and permission sets it holds. */
export function readPackageAccessContents(manifest: unknown): PackageAccessContents {
  const out: PackageAccessContents = { positions: [], permissionSets: [] };
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) return out;
  for (const [key, value] of Object.entries(manifest as Record<string, unknown>)) {
    if (!Array.isArray(value)) continue;
    const type = canonicalMetaUrlType(key);
    const into = type === 'position' ? out.positions : type === 'permission' ? out.permissionSets : null;
    if (!into) continue;
    for (const item of value) {
      const name = typeof item?.name === 'string' ? item.name : '';
      if (!name || into.some((e) => e.name === name)) continue;
      into.push({ name, label: typeof item.label === 'string' && item.label.trim() ? item.label : name });
    }
  }
  return out;
}

/** How many rows one holder read asks for; a longer answer leaves the count unknown. */
const HOLDER_ROWS_PER_READ = 1000;

function holderRowsOf(res: unknown): Record<string, unknown>[] {
  if (Array.isArray(res)) return res as Record<string, unknown>[];
  const data = (res as { data?: unknown } | null)?.data;
  return Array.isArray(data) ? (data as Record<string, unknown>[]) : [];
}

function holderReadTruncated(res: unknown, rows: readonly unknown[]): boolean {
  const r = (Array.isArray(res) ? null : res) as { hasMore?: unknown; total?: unknown } | null;
  if (r?.hasMore === true) return true;
  if (typeof r?.total === 'number' && r.total > rows.length) return true;
  return rows.length >= HOLDER_ROWS_PER_READ;
}

/**
 * How many people hold the package's access now: an active assignment of one
 * of its positions, or an active direct grant of one of its permission sets.
 * Each person is counted once. A grant bound to ANOTHER package's set of the
 * same name (`permission_set_package`, ADR-0150 D8) is that package's access
 * and stays; a grant bound to this package or to none goes with it, as the
 * uninstall cleanup reads the same column.
 *
 * `null` when it cannot be said: a read refused, or more rows than one read
 * carries. Never `0` for "unknown".
 */
export async function countPackageAccessHolders(
  source: { find: (object: string, params: Record<string, unknown>) => Promise<unknown> } | null | undefined,
  packageId: string,
  contents: PackageAccessContents,
  now: number = Date.now(),
): Promise<number | null> {
  const positionNames = contents.positions.map((p) => p.name);
  const setNames = contents.permissionSets.map((s) => s.name);
  if (positionNames.length === 0 && setNames.length === 0) return 0;
  if (!source || typeof source.find !== 'function') return null;
  try {
    const [assignmentsRes, grantsRes] = await Promise.all([
      positionNames.length
        ? source.find('sys_user_position', { $filter: { position: { $in: positionNames } }, $top: HOLDER_ROWS_PER_READ })
        : Promise.resolve([]),
      setNames.length
        ? source.find('sys_user_permission_set', { $filter: { permission_set: { $in: setNames } }, $top: HOLDER_ROWS_PER_READ })
        : Promise.resolve([]),
    ]);
    const assignments = holderRowsOf(assignmentsRes);
    const grants = holderRowsOf(grantsRes);
    if (holderReadTruncated(assignmentsRes, assignments) || holderReadTruncated(grantsRes, grants)) return null;
    const people = new Set<string>();
    for (const a of assignments) {
      if (typeof a.position !== 'string' || !positionNames.includes(a.position)) continue;
      if (a.user_id === undefined || a.user_id === null || a.user_id === '' || !isGrantActive(a, now)) continue;
      people.add(String(a.user_id));
    }
    for (const g of grants) {
      if (typeof g.permission_set !== 'string' || !setNames.includes(g.permission_set)) continue;
      const bound = typeof g.permission_set_package === 'string' ? g.permission_set_package.trim() : '';
      if (bound !== '' && bound !== packageId) continue;
      if (g.user_id === undefined || g.user_id === null || g.user_id === '' || !isGrantActive(g, now)) continue;
      people.add(String(g.user_id));
    }
    return people.size;
  } catch {
    return null;
  }
}

/**
 * The Disable dialog's state for the access list: still reading, the read
 * failed, or the contents with the holder count (`undefined` while it is
 * read, `null` when it cannot be said).
 */
export type PackageDisableAccessState =
  | { status: 'loading' }
  | { status: 'failed' }
  | { status: 'ready'; contents: PackageAccessContents; holders: number | null | undefined };

/**
 * The Disable dialog's access block: drawn only when the package holds
 * positions or permission sets. While the list is read, or when it cannot be
 * read, one line says so rather than nothing, so "nothing listed" never reads
 * as "nothing lost".
 */
export function PackageDisableAccessSummary({
  state,
  locale,
}: {
  state: PackageDisableAccessState | null;
  locale: SupportedLocale;
}) {
  if (!state) return null;
  if (state.status === 'loading') {
    return (
      <p className="text-xs text-muted-foreground" data-testid="pkg-detail-disable-access-loading">
        {t('engine.packages.detail.disableAccessLoading', locale)}
      </p>
    );
  }
  if (state.status === 'failed') {
    return (
      <p className="text-xs text-muted-foreground" data-testid="pkg-detail-disable-access-failed">
        {t('engine.packages.detail.disableAccessFailed', locale)}
      </p>
    );
  }
  const { positions, permissionSets } = state.contents;
  if (positions.length === 0 && permissionSets.length === 0) return null;
  const holders = state.holders;
  return (
    <div className="grid gap-2 text-sm" data-testid="pkg-detail-disable-access">
      <p
        role="alert"
        className="rounded-md border border-destructive/50 bg-destructive/10 p-2 text-xs text-destructive"
        data-testid="pkg-detail-disable-access-headline"
      >
        {tFormat('engine.packages.detail.disableAccessHeadline', locale, {
          positions: positions.length,
          permissionSets: permissionSets.length,
        })}{' '}
        <span data-testid="pkg-detail-disable-access-holders">
          {holders === undefined
            ? t('engine.packages.detail.disableAccessHoldersCounting', locale)
            : holders === null
              ? t('engine.packages.detail.disableAccessHoldersUnknown', locale)
              : holders === 1
                ? tFormat('engine.packages.detail.disableAccessHoldersOne', locale, { count: holders })
                : tFormat('engine.packages.detail.disableAccessHoldersOther', locale, { count: holders })}
        </span>
      </p>
      <ul className="grid max-h-40 gap-1 overflow-y-auto rounded-md border p-2 text-xs">
        {positions.map((p) => (
          <li key={`position:${p.name}`} className="flex items-baseline justify-between gap-3" data-testid={`pkg-detail-disable-position-${p.name}`}>
            <span className="min-w-0 break-words">
              {p.label}
              {p.label !== p.name && <span className="ml-1 font-mono text-muted-foreground">{p.name}</span>}
            </span>
            <span className="shrink-0 text-muted-foreground">{translateMetadataType('position', locale)}</span>
          </li>
        ))}
        {permissionSets.map((s) => (
          <li key={`permission:${s.name}`} className="flex items-baseline justify-between gap-3" data-testid={`pkg-detail-disable-permission-${s.name}`}>
            <span className="min-w-0 break-words">
              {s.label}
              {s.label !== s.name && <span className="ml-1 font-mono text-muted-foreground">{s.name}</span>}
            </span>
            <span className="shrink-0 text-muted-foreground">{translateMetadataType('permission', locale)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Scope badge                                                                 */
/* -------------------------------------------------------------------------- */

function ScopeBadge({ pkg }: { pkg: InstalledPackageRow }) {
  const locale = useMetadataLocale();
  // objectui#12723 — the writable / read-only half is the server's verdict,
  // the row's top-level `writable` (objectstack#14375, `isWritablePackage`),
  // never a guess from `scope`. A scope-less row is NOT necessarily a writable
  // base: a marketplace install and a scope-less booted code package are both
  // scope-less and served `writable: false`. `scope` only names WHICH kind of
  // read-only package it is (system / cloud / project).
  //
  // A list row with no boolean verdict never reaches this badge: the list
  // refuses it at load (`PACKAGE_WRITABLE_UNKNOWN`, below). The detail sheet
  // can also be opened on a row fetched elsewhere (Studio's package switcher);
  // should one without a verdict get here, it is drawn as an unknown dash —
  // never as writable.
  const { writable } = pkg;
  if (typeof writable !== 'boolean') {
    return <span data-testid="pkg-scope-unknown">—</span>;
  }
  if (writable) {
    return (
      <Badge
        data-testid="pkg-scope"
        className="bg-emerald-400/15 text-emerald-600 hover:bg-emerald-400/15 dark:text-emerald-300"
      >
        {t('engine.packages.scope.writable', locale)}
      </Badge>
    );
  }
  const scope = pkg.manifest.scope;
  const variant =
    scope === 'system' ? 'secondary' : scope === 'cloud' ? 'outline' : 'default';
  const labelKey =
    scope === 'project'
      ? 'engine.packages.scope.project'
      : scope === 'system'
        ? 'engine.packages.scope.system'
        : scope === 'cloud'
          ? 'engine.packages.scope.cloud'
          : 'engine.packages.scope.readOnly';
  return (
    <Badge data-testid="pkg-scope" variant={variant}>
      {t(labelKey, locale)}
    </Badge>
  );
}

function StatusBadge({ pkg }: { pkg: InstalledPackageRow }) {
  const locale = useMetadataLocale();
  const enabled = pkg.enabled !== false && pkg.status !== 'disabled';
  return (
    <Badge variant={enabled ? ('default' as any) : ('outline' as any)}>
      {enabled ? t('engine.packages.status.enabled', locale) : t('engine.packages.status.disabled', locale)}
    </Badge>
  );
}

const SOURCE_BADGE_CLASS: Record<PackageSource, string> = {
  code: '',
  marketplace: 'border-sky-500/40 text-sky-700 dark:text-sky-300',
  authored: 'border-emerald-500/40 text-emerald-700 dark:text-emerald-300',
};

/** One of the closed Source values (objectui#12675); never anything else. */
function SourceBadge({ source }: { source: PackageSource }) {
  const locale = useMetadataLocale();
  return (
    <Badge variant="outline" className={SOURCE_BADGE_CLASS[source]} data-testid="pkg-source" data-source={source}>
      {t(`engine.packages.source.${source}`, locale)}
    </Badge>
  );
}

/** A Source refusal, in the page's words (see `packageSource.ts`). */
function sourceRefusalText(e: PackageSourceRefusal, locale: string): string {
  switch (e.code) {
    case 'PACKAGE_SOURCE_UNKNOWN':
      return tFormat('engine.packages.source.unknown', locale, { id: e.subject });
    case 'PACKAGE_SOURCE_FILTER_UNKNOWN':
      return tFormat('engine.packages.source.filterUnknown', locale, { value: e.subject });
    case 'PACKAGE_SOURCE_FILTER_REPEATED':
      return tFormat('engine.packages.source.filterRepeated', locale, { value: e.subject });
    case 'PACKAGES_FACE_UNKNOWN':
      return tFormat('engine.packages.face.unknown', locale, { value: e.subject });
    case 'PACKAGES_FACE_REPEATED':
      return tFormat('engine.packages.face.repeated', locale, { value: e.subject });
  }
}

/**
 * A served row whose `writable` verdict is absent or not a boolean
 * (`PACKAGE_WRITABLE_UNKNOWN`). The Scope badge draws its writable / read-only
 * half from that verdict (objectui#12723) and the served row declares it
 * required, so the list refuses the row by its id instead of drawing a badge
 * it cannot decide. Its own refusal, separate from the Source one: `writable`
 * never names a row's Source, and its absence is never read as one.
 */
class PackageWritableRefusal extends Error {
  readonly code = 'PACKAGE_WRITABLE_UNKNOWN';
  /** The package id. */
  readonly subject: string;

  constructor(subject: string) {
    super(`PACKAGE_WRITABLE_UNKNOWN: ${subject}`);
    this.name = 'PackageWritableRefusal';
    this.subject = subject;
  }
}

/**
 * One line of the list: a registry package with its served Source, or a
 * marketplace install the runtime did not load (it has no registry row, but it
 * is installed, and Uninstall acts on it — objectui#11645).
 *
 * `install` is the marketplace slice's entry for the package, and only a row
 * whose Source is `marketplace` carries one: it is what the row actions act on,
 * never a signal that names the Source.
 */
interface PackageListRow {
  id: string;
  pkg: InstalledPackageRow | null;
  source: PackageSource;
  install: LocalInstallEntry | null;
}

/**
 * The marketplace entry a row's Actions cell acts on, or `null` when the cell
 * has nothing to draw: only a marketplace row with an install entry carries
 * row actions. The Actions header reads this same answer over the rows in view
 * (objectui#13166), so a header never stands over a column of empty cells.
 */
function rowActionEntry(row: PackageListRow): LocalInstallEntry | null {
  return row.source === 'marketplace' ? row.install : null;
}

/* -------------------------------------------------------------------------- */
/* Installed Apps: one row per app, its modules folded under it                */
/* -------------------------------------------------------------------------- */

/**
 * One line of the Installed Apps view: an app with the module packages it
 * brought (ADR-0130 D2: "the App you installed brought its modules"), or a
 * package that is no module of an app in view.
 */
interface InstalledAppGroup {
  row: PackageListRow;
  modules: PackageListRow[];
}

const PLATFORM_SCOPES: ReadonlyArray<PackageManifestRow['scope']> = ['system', 'cloud'];

/**
 * The app a module row folds under, read from what `/api/v1/packages` serves
 * and nothing else: the reading the server's disable door makes for "a module
 * of an installed app" (`isDisableableAppModule` in the runtime's packages
 * domain). The row is `manifest.type: 'module'`, not of a platform scope, and
 * DIRECTLY declares in `manifest.dependencies` (ADR-0141 D1) a row of
 * `manifest.type: 'app'` with the same Source. A module that declares no such
 * app, or more than one, stays a line of its own: folding it under one would
 * hide it from the other.
 */
function appOfModule(row: PackageListRow, apps: ReadonlyMap<string, PackageListRow>): string | null {
  const manifest = row.pkg?.manifest;
  if (manifest?.type !== 'module' || PLATFORM_SCOPES.includes(manifest.scope)) return null;
  const declared = manifest.dependencies ? Object.keys(manifest.dependencies) : [];
  const parents = declared.filter((id) => id !== row.id && apps.get(id)?.source === row.source);
  return parents.length === 1 ? parents[0] : null;
}

/**
 * The DOM id of a module line in the Installed Apps table: its app's toggle
 * lists these ids in `aria-controls` while the modules are shown. `base` is the
 * page's `React.useId()`, so a second mounted page never repeats one; the row id
 * is percent-encoded, so the id holds no whitespace and stays one token of the
 * space-separated IDREF list.
 */
function moduleRowDomId(base: string, rowId: string): string {
  return `${base}pkg-module-${encodeURIComponent(rowId)}`;
}

/** Fold each module row under its app ({@link appOfModule}), keeping the rows' order. */
function groupInstalledApps(rows: readonly PackageListRow[]): InstalledAppGroup[] {
  const apps = new Map<string, PackageListRow>();
  for (const r of rows) if (r.pkg?.manifest.type === 'app') apps.set(r.id, r);
  const modulesOf = new Map<string, PackageListRow[]>();
  const folded = new Set<string>();
  for (const r of rows) {
    const app = appOfModule(r, apps);
    if (!app) continue;
    folded.add(r.id);
    modulesOf.set(app, [...(modulesOf.get(app) ?? []), r]);
  }
  return rows.filter((r) => !folded.has(r.id)).map((r) => ({ row: r, modules: modulesOf.get(r.id) ?? [] }));
}

/**
 * Whether the search text names a row, by id or name — the list's one rule.
 * The name is the one the row shows (`shownName`, the translated package name
 * where the bundle carries one, objectstack#35513) and the manifest's own, so
 * a search in either language finds the row.
 */
function rowMatches(row: PackageListRow, q: string, shownName: (row: PackageListRow) => string): boolean {
  return row.id.toLowerCase().includes(q)
    || (row.pkg?.manifest.name || '').toLowerCase().includes(q)
    || shownName(row).toLowerCase().includes(q);
}

/**
 * What the marketplace catalog says about the installed apps' versions.
 *
 * - `reading` — the catalog reads are in flight;
 * - `read` — `targets` holds, per row id, the version the row can update to
 *   (`updateTarget`, the marketplace's own rule) and the app's marketplace
 *   page; a row missing from it has no newer listed version. `unavailable`
 *   is true when the catalog could not be read for at least one app: the
 *   page then says so instead of reading the silence as "up to date".
 */
type UpdateRead =
  | { state: 'reading' }
  | { state: 'read'; targets: ReadonlyMap<string, { version: string; href: string }>; unavailable: boolean };

/** An installed app the catalog is asked about: an app row with a loaded marketplace install. */
interface UpdateCandidate {
  id: string;
  install: LocalInstallEntry;
}

/**
 * Ask the catalog for each candidate's latest listed version, as the app's
 * marketplace page reads it (`latest_version`, else the newest of `versions`),
 * through the same door (`getMarketplacePackage`, by the install's
 * `packageId`, the id the row's Details action opens the page with).
 *
 * A `404` means the catalog does not list the app, so it has nothing newer to
 * offer. Any other failure, or a runtime with no catalog to ask, is a read that
 * did not happen: `unavailable`.
 */
async function readUpdateTargets(candidates: readonly UpdateCandidate[], appBase: string): Promise<UpdateRead> {
  const targets = new Map<string, { version: string; href: string }>();
  if (candidates.length === 0) return { state: 'read', targets, unavailable: false };
  if (!isMarketplaceEnabled()) return { state: 'read', targets, unavailable: true };
  let unavailable = false;
  const answers = await Promise.allSettled(candidates.map((c) => getMarketplacePackage(c.install.packageId)));
  answers.forEach((answer, i) => {
    const { id, install } = candidates[i];
    if (answer.status === 'rejected') {
      if ((answer.reason as { status?: unknown } | null)?.status !== 404) unavailable = true;
      return;
    }
    const latest = answer.value?.package?.latest_version?.version ?? answer.value?.versions?.[0]?.version ?? null;
    const version = updateTarget(install.version, latest);
    if (version) {
      targets.set(id, { version, href: `${appBase}/system/marketplace/${encodeURIComponent(install.packageId)}` });
    }
  });
  return { state: 'read', targets, unavailable };
}

/**
 * An installed app's Update cell: the marketplace's own "Update available → vX"
 * badge and the way to its marketplace page, where the upgrade itself runs.
 *
 * The badge's words are the lazy `marketplace` namespace's
 * (`marketplace.detail.updateAvailable`), so the cell draws only once that
 * namespace answers `ready` for the instance's language — the rule
 * `MarketplaceNamespaceGate` keeps for the marketplace pages. Until then the
 * cell holds a placeholder, never an empty cell that would read as "up to
 * date"; a namespace that cannot be fetched still draws the target version
 * and the way to upgrade, without the badge's words.
 */
function InstalledAppUpdateCell({ rowId, read }: { rowId: string; read: UpdateRead }) {
  const locale = useMetadataLocale();
  const namespace = useMarketplaceNamespace();
  if (read.state === 'reading' || namespace.status === 'loading') {
    return <Skeleton className="h-5 w-24" data-testid={`pkg-update-reading-${rowId}`} />;
  }
  const target = read.targets.get(rowId);
  if (!target) return null;
  return (
    <Link
      to={target.href}
      onClick={(e) => e.stopPropagation()}
      className="inline-flex items-center gap-2 whitespace-nowrap text-sm font-medium text-primary hover:underline"
      data-testid={`pkg-update-${rowId}`}
    >
      {namespace.status === 'ready' ? (
        <UpdateAvailableBadge version={target.version} className="text-xs" />
      ) : (
        <span data-testid={`pkg-update-version-${rowId}`}>→ v{target.version}</span>
      )}
      <span>{t('engine.packages.installedApps.upgrade', locale)}</span>
    </Link>
  );
}

/* -------------------------------------------------------------------------- */
/* Create-package dialog                                                       */
/* -------------------------------------------------------------------------- */

/**
 * CreatePackageDialog — thin wrapper over the spec-driven {@link PackageFormDialog}.
 * The one create-package dialog: Setup → Packages (its New Package button and
 * the `?new=package` door the console's new-package entries open,
 * objectstack#36908) and ResourceListPage's create-a-base-first prompt. The
 * form fields + validation come from the manifest spec (`package-schema`),
 * not a hand-written field list.
 *
 * objectstack#37134 — every opening offers 「同时创建应用」, ticked by
 * default: the wrapper hands the dialog the app step (`newAppStep`,
 * objectstack#36748), so a package created here comes with its app unless the
 * author unticks it. `onCreated` still answers with the package id, so where
 * each caller lands afterwards does not change.
 */
export function CreatePackageDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onCreated: (id: string) => void;
}) {
  const client = useMetadataClient();
  const locale = useMetadataLocale();
  const newApp = React.useMemo(() => newAppStep(client, locale), [client, locale]);
  return (
    <PackageFormDialog
      mode="create"
      open={open}
      onOpenChange={onOpenChange}
      newApp={newApp}
      onSaved={(r) => onCreated(r.id)}
    />
  );
}

/* -------------------------------------------------------------------------- */
/* Detail sheet — manifest + lifecycle actions                                 */
/* -------------------------------------------------------------------------- */

// The value wraps at word boundaries first (objectui#13166): `break-all` let the
// browser break between any two letters, so a Description read "marketplac / e"
// and "Con / tracts". `break-words` still breaks inside a token, but only one
// that alone is wider than the line (a long version or URL); `min-w-0` lets
// this flex item shrink below such a token, so it wraps instead of overflowing.
function DetailRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-1.5">
      <span className="text-sm text-muted-foreground">{label}</span>
      <span className="min-w-0 text-sm font-medium text-right break-words">{children}</span>
    </div>
  );
}

// objectstack#37139 — moved to `packageActions.tsx` (Studio's 「⋯」 menu opens
// it too); still exported from here so existing call sites don't change.
export { EditPackageDialog };

/**
 * What *Delete app* removes (ADR-0070 D4, Q3). `structure` removes the
 * package's metadata and keeps the object tables with their records
 * (`?keepData=true`); `all` also drops those tables. `''` = not chosen yet:
 * the dialog has no default, so the author always picks one.
 */
type DeleteMode = '' | 'structure' | 'all';

/**
 * One package's detail sheet on Setup → Packages. It offers the administration
 * actions only (objectstack#36834; objectstack#37401 retired the development
 * face's): View info, Disable / Enable and Delete, plus "Open in Studio" on an
 * authored package; a read-only base also draws what this deployment changed
 * on it (objectstack#36908).
 */
export function PackageDetailSheet({
  pkg,
  open,
  onOpenChange,
  onChanged,
}: {
  pkg: InstalledPackageRow | null;
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onChanged: () => void;
}) {
  const locale = useMetadataLocale();
  const { packageName, packageDescription } = useObjectLabel();
  const [busy, setBusy] = React.useState<string | null>(null);
  // `heading`: a console sentence, in the reader's
  // language, drawn above a refusal that is then shown whole rather than cut
  // to its first sentence (objectstack#31003).
  const [msg, setMsg] = React.useState<{
    kind: 'ok' | 'err';
    text: string;
    heading?: string;
  } | null>(null);
  // ADR-0033 — pending DRAFT items bound to this package, counted in the
  // Delete dialog's summary of what goes (`PackageRemovalSummary`).
  const [drafts, setDrafts] = React.useState<Array<{ type: string; name: string }> | null>(null);
  const [viewOpen, setViewOpen] = React.useState(false);
  // objectui#11784 — the confirmations this sheet asks are in-app, never
  // `window.confirm` / `window.prompt`: those are blocked or auto-answered in
  // an embedded frame, and the old delete chained two confirms where the
  // second one's Cancel still deleted.
  const [deleteOpen, setDeleteOpen] = React.useState(false);
  // Disable takes a package's metadata out of service for every user, so it
  // is confirmed first; Enable restores and runs at once.
  const [disableOpen, setDisableOpen] = React.useState(false);
  const [deleteMode, setDeleteMode] = React.useState<DeleteMode>('');
  const [deleteTyped, setDeleteTyped] = React.useState('');
  // objectstack#31025 — what the delete removes, read when its dialog opens.
  const [removal, setRemoval] = React.useState<PackageRemovalState | null>(null);
  // The count reads key on the package id alone (AGENTS.md #10): the adapter
  // is read through a ref, kept current from an effect.
  const adapter = useAdapter();
  const adapterRef = React.useRef(adapter);
  React.useEffect(() => {
    adapterRef.current = adapter;
  });
  const fieldId = React.useId();

  React.useEffect(() => {
    setMsg(null);
    setBusy(null);
    setDeleteOpen(false);
  }, [pkg?.manifest.id]);

  React.useEffect(() => {
    const pid = pkg?.manifest.id;
    if (!open || !pid) {
      setDrafts(null);
      return;
    }
    let cancelled = false;
    apiJson<{ drafts?: Array<{ type: string; name: string }> }>(
      `/api/v1/meta/_drafts?package=${encodeURIComponent(pid)}`,
    )
      .then((r) => {
        if (!cancelled) setDrafts(r?.drafts ?? []);
      })
      .catch(() => {
        if (!cancelled) setDrafts([]);
      });
    return () => {
      cancelled = true;
    };
  }, [open, pkg?.manifest.id]);

  // objectstack#31025 — the Delete dialog states what goes: the export door's
  // items (each object with the rows the data list counts), read each time
  // the dialog opens (`openDelete` marks it loading).
  // objectstack#40301 — the Disable dialog states the positions and permission
  // sets that go out of service and how many people hold them, read each time
  // the dialog opens.
  const [disableAccess, setDisableAccess] = React.useState<PackageDisableAccessState | null>(null);
  const disablePackageId = disableOpen ? pkg?.manifest.id : undefined;
  React.useEffect(() => {
    if (!disablePackageId) {
      setDisableAccess(null);
      return;
    }
    let cancelled = false;
    setDisableAccess({ status: 'loading' });
    apiJson<unknown>(`${API}/${encodeURIComponent(disablePackageId)}/export`)
      .then((manifest) => {
        if (cancelled) return;
        const contents = readPackageAccessContents(manifest);
        setDisableAccess({ status: 'ready', contents, holders: undefined });
        if (contents.positions.length === 0 && contents.permissionSets.length === 0) return;
        void countPackageAccessHolders(adapterRef.current, disablePackageId, contents).then((holders) => {
          if (cancelled) return;
          setDisableAccess((prev) => (prev?.status === 'ready' ? { ...prev, holders } : prev));
        });
      })
      .catch(() => {
        if (!cancelled) setDisableAccess({ status: 'failed' });
      });
    return () => {
      cancelled = true;
    };
  }, [disablePackageId]);

  const removalPackageId = deleteOpen ? pkg?.manifest.id : undefined;
  React.useEffect(() => {
    if (!removalPackageId) return;
    let cancelled = false;
    apiJson<unknown>(`${API}/${encodeURIComponent(removalPackageId)}/export`)
      .then((manifest) => {
        if (cancelled) return;
        const contents = readPackageRemovalContents(manifest);
        setRemoval({ status: 'ready', contents, counts: {} });
        const source = adapterRef.current;
        for (const { name } of contents.objects) {
          const counted: Promise<number | null> =
            source && typeof source.find === 'function'
              ? source
                  .find(name, { $top: 0 })
                  .then((r) => (typeof r?.total === 'number' ? r.total : null))
                  .catch(() => null)
              : Promise.resolve(null);
          void counted.then((count) => {
            if (cancelled) return;
            setRemoval((prev) =>
              prev?.status === 'ready' ? { ...prev, counts: { ...prev.counts, [name]: count } } : prev,
            );
          });
        }
      })
      .catch(() => {
        if (!cancelled) setRemoval({ status: 'failed' });
      });
    return () => {
      cancelled = true;
    };
  }, [removalPackageId]);

  if (!pkg) return null;
  const id = pkg.manifest.id;
  const enabled = pkg.enabled !== false && pkg.status !== 'disabled';
  const isKernel = pkg.manifest.scope === 'system' || pkg.manifest.scope === 'cloud';
  // objectui#13157 — the sheet offers a write action only on a package the
  // Scope badge above draws Writable: the same served verdict, the row's
  // top-level `writable` (objectstack#14375), read the same way (anything but
  // `true` is never writable). On a read-only package the server refuses
  // Delete (`WRITABLE_PACKAGE_REQUIRED`), so it is not offered there. The
  // reads stay. Disable has its own served verdict, `disableable`, below.
  const writable = pkg.writable === true;
  // objectstack#28118 — Disable is offered from the disable door's own served
  // verdict (`disableable`, objectstack#28318), never re-derived here: it is
  // `true` for a writable base and for a module of an installed app, which
  // stays read-only for every other write action above and below.
  const disableable = pkg.disableable === true;
  // The name the delete dialog asks the author to type: the one the sheet's
  // title shows — the package's name in the reader's language where its
  // translation bundle carries one (objectstack#35513), else `manifest.name`.
  const displayName = packageName({ id, name: pkg.manifest.name });
  const shownDescription = packageDescription({ id, description: pkg.manifest.description });
  const deleteArmed = deleteMode !== '' && deleteTyped.trim() === displayName.trim();

  // objectui#13339 — the sheet's one message line answers the action the
  // author started LAST. An action that runs straight away clears it as it
  // starts (`run`, and the delete call); one that first opens a dialog
  // clears it here, at the press that opens it, so a previous action's answer
  // (a Disable refusal, say) never stands under the next action's dialog as if
  // it were that action's.
  const startAction = (open: () => void) => {
    setMsg(null);
    open();
  };

  async function run(action: string, fn: () => Promise<any>, okText: string) {
    setBusy(action);
    setMsg(null);
    try {
      await fn();
      setMsg({ kind: 'ok', text: okText });
      onChanged();
    } catch (e: any) {
      setMsg({
        kind: 'err',
        text: e?.message ?? t('engine.packages.detail.actionFailed', locale),
        // objectstack#31003 — the disable door refuses while an enabled
        // validation rule reads a field the package adds. The server's sentence
        // names every such rule (package · object · rule) and then the remedy,
        // so it is drawn whole under a heading in the reader's language: cut to
        // its first sentence, the remedy sat behind "More".
        ...(errorCodeIs(e, DISABLE_RESTRICTED_BY_VALIDATION_RULE)
          ? { heading: t('engine.packages.detail.disableRestricted', locale) }
          : {}),
      });
    } finally {
      setBusy(null);
    }
  }

  // ADR-0033 — delete the WHOLE package: every metadata row (active + draft),
  // and — unless the author keeps the data — each object's physical table
  // (DESTRUCTIVE). One in-app dialog (objectui#11784): the author picks
  // *structure only* or *structure and data* explicitly (no default), types the
  // package's name, and only then is the delete armed. Its Cancel deletes
  // nothing. Closes the sheet on success; a failure is shown on the sheet.
  const openDelete = () =>
    startAction(() => {
      setDeleteMode('');
      setDeleteTyped('');
      setRemoval({ status: 'loading' });
      setDeleteOpen(true);
    });

  const deleteApp = async () => {
    if (!deleteArmed) return;
    // ADR-0070 D4 (Q3) — `?keepData=true` removes the metadata and keeps the
    // object tables with their records; without it the tables are dropped.
    const qs = deleteMode === 'structure' ? '?keepData=true' : '';
    setBusy('delete');
    setMsg(null);
    try {
      await apiJson(`${API}/${encodeURIComponent(id)}${qs}`, { method: 'DELETE' });
      setDeleteOpen(false);
      onChanged();
      onOpenChange(false);
    } catch (e: any) {
      setDeleteOpen(false);
      setMsg({ kind: 'err', text: e?.message ?? t('engine.packages.detail.deleteFailed', locale) });
    } finally {
      setBusy(null);
    }
  };

  const toggleEnable = () =>
    run(
      'toggle',
      () =>
        apiJson(`${API}/${encodeURIComponent(id)}/${enabled ? 'disable' : 'enable'}`, {
          method: 'PATCH',
        }),
      enabled ? t('engine.packages.detail.disabled', locale) : t('engine.packages.detail.enabled', locale),
    );


  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full sm:max-w-md overflow-y-auto">
        <SheetHeader>
          <SheetTitle className="flex items-center gap-2">
            <PackageIcon className="h-4 w-4" />
            {displayName}
          </SheetTitle>
          <SheetDescription className="font-mono text-xs">{id}</SheetDescription>
        </SheetHeader>

        <div className="mt-4">
          <DetailRow label={t('engine.packages.col.version', locale)}>{pkg.manifest.version || '—'}</DetailRow>
          <DetailRow label={t('engine.packages.detail.type', locale)}>{pkg.manifest.type || '—'}</DetailRow>
          <DetailRow label={t('engine.packages.col.scope', locale)}>
            <ScopeBadge pkg={pkg} />
          </DetailRow>
          <DetailRow label={t('engine.packages.col.status', locale)}>
            <StatusBadge pkg={pkg} />
          </DetailRow>
          {shownDescription && (
            <DetailRow label={t('engine.packages.detail.description', locale)}>{shownDescription}</DetailRow>
          )}
        </div>

        {/* objectstack#36834 — the administration face sends an authored
            package's author to Studio, where its design and its authoring
            actions are; it browses no metadata itself. */}
        {pkg.source === 'authored' && (
          <>
            <Separator className="my-4" />
            <Link
              to={studioPackageOverviewPath(id)}
              className="inline-flex items-center gap-1.5 text-sm text-primary hover:underline"
              onClick={() => onOpenChange(false)}
              data-testid="pkg-detail-open-in-studio"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              {t('engine.packages.detail.openInStudio', locale)}
            </Link>
          </>
        )}

        {/* objectstack#36908 — what this deployment changed on an installed
            app, and the way into Studio to change it: the removed Studio
            home's per-app line and "Customizations in this environment" panel,
            drawn where an administrator now looks the app up. A read-only
            base only: an authored package is changed in place, a `.custom`
            pair is read through its base, and a kernel package takes no
            customization. */}
        {!writable && !isKernel && !isCustomizationPackage(id) && (
          <>
            <Separator className="my-4" />
            <PackageCustomizationsPanel key={id} packageId={id} locale={locale} onNavigate={() => onOpenChange(false)} />
          </>
        )}

        <Separator className="my-4" />

        <div className="space-y-2">
          {/* Why the write actions are missing, said once above them: a
              read-only package offers only its reads (and Enable when it is
              off), and an absent button explains nothing on its own. */}
          {isKernel ? (
            <p className="text-sm text-muted-foreground" data-testid="pkg-detail-readonly-reason">
              {t('engine.packages.detail.kernelReadOnly', locale)}
            </p>
          ) : pkg.writable === false ? (
            <p className="text-sm text-muted-foreground" data-testid="pkg-detail-readonly-reason">
              {pkg.manifest.scope === 'project'
                ? t(disableable ? 'engine.packages.detail.codeReadOnlyDisableable' : 'engine.packages.detail.codeReadOnly', locale)
                : t(disableable ? 'engine.packages.detail.readOnlyDisableable' : 'engine.packages.detail.readOnly', locale)}
            </p>
          ) : null}
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            {t('engine.packages.detail.actions', locale)}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => startAction(() => setViewOpen(true))} disabled={!!busy}>
              <Eye className="mr-1.5 h-3.5 w-3.5" />
              {t('engine.packages.detail.viewInfo', locale)}
            </Button>
            {/* Disable is offered where the disable door accepts it, the
                served `disableable`; Enable is not refused anywhere (the
                server's enable door has no writability gate), so any disabled
                package can still be switched back on. */}
            {(disableable || !enabled) && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => (enabled ? startAction(() => setDisableOpen(true)) : void toggleEnable())}
                disabled={!!busy}
              >
                {enabled ? (
                  <PowerOff className="mr-1.5 h-3.5 w-3.5" />
                ) : (
                  <Power className="mr-1.5 h-3.5 w-3.5" />
                )}
                {enabled ? t('engine.packages.detail.disable', locale) : t('engine.packages.detail.enable', locale)}
              </Button>
            )}
            {writable && (
              <Button
                size="sm"
                variant="outline"
                onClick={openDelete}
                disabled={!!busy}
                className="text-destructive hover:bg-destructive/10 hover:text-destructive"
              >
                <Trash2 className="mr-1.5 h-3.5 w-3.5" />
                {busy === 'delete' ? t('engine.packages.detail.deleting', locale) : t('engine.packages.detail.deletePackage', locale)}
              </Button>
            )}
          </div>
        </div>

        {msg && (
          <div
            className={`mt-4 rounded-md border p-2 text-sm ${
              msg.kind === 'ok'
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                : 'border-destructive/40 bg-destructive/10 text-destructive'
            }`}
          >
            {/* A refusal leads with its first sentence; the rest of the
                server's text is behind "More" (objectui#13332). One with a
                heading is drawn whole under it (objectstack#31003). */}
            {msg.kind === 'err' && msg.heading ? (
              <>
                <p className="font-medium" data-testid="pkg-detail-refusal-heading">
                  {msg.heading}
                </p>
                <p className="mt-1 whitespace-pre-wrap break-words select-text" data-testid="pkg-detail-refusal-text">
                  {msg.text}
                </p>
              </>
            ) : msg.kind === 'err' ? (
              <RefusalMessage text={msg.text} />
            ) : (
              msg.text
            )}
          </div>
        )}

        <PackageFormDialog
          mode="view"
          open={viewOpen}
          onOpenChange={setViewOpen}
          manifest={pkg?.manifest ?? null}
        />

        <AlertDialog
          open={deleteOpen}
          onOpenChange={(next) => {
            // Not dismissable while the DELETE is in flight.
            if (busy === 'delete') return;
            setDeleteOpen(next);
          }}
        >
          <AlertDialogContent data-testid="pkg-detail-delete-dialog">
            <AlertDialogHeader>
              <AlertDialogTitle>
                {tFormat('engine.packages.detail.deleteTitle', locale, { name: displayName })}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {t('engine.packages.detail.deleteDescription', locale)}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <RadioGroup
              value={deleteMode}
              onValueChange={(v) => setDeleteMode(v === 'structure' || v === 'all' ? v : '')}
              aria-label={t('engine.packages.detail.deletePackage', locale)}
              className="gap-3"
            >
              <div className="flex items-start gap-2">
                <RadioGroupItem
                  value="structure"
                  id={`${fieldId}-delete-structure`}
                  data-testid="pkg-detail-delete-mode-structure"
                  className="mt-0.5"
                />
                <Label htmlFor={`${fieldId}-delete-structure`} className="grid gap-0.5 font-normal">
                  <span className="font-medium">{t('engine.packages.detail.deleteModeStructure', locale)}</span>
                  <span className="text-xs text-muted-foreground">
                    {t('engine.packages.detail.deleteModeStructureHint', locale)}
                  </span>
                </Label>
              </div>
              <div className="flex items-start gap-2">
                <RadioGroupItem
                  value="all"
                  id={`${fieldId}-delete-all`}
                  data-testid="pkg-detail-delete-mode-all"
                  className="mt-0.5"
                />
                <Label htmlFor={`${fieldId}-delete-all`} className="grid gap-0.5 font-normal">
                  <span className="font-medium">{t('engine.packages.detail.deleteModeAll', locale)}</span>
                  <span className="text-xs text-muted-foreground">
                    {t('engine.packages.detail.deleteModeAllHint', locale)}
                  </span>
                </Label>
              </div>
            </RadioGroup>
            <PackageRemovalSummary
              state={removal}
              draftCount={drafts?.length ?? 0}
              dropsTables={deleteMode === 'all'}
              locale={locale}
            />
            <div className="grid gap-1.5">
              <Label htmlFor={`${fieldId}-delete-name`} className="text-sm font-medium">
                {tFormat('engine.packages.detail.deleteTypeName', locale, { name: displayName })}
              </Label>
              <Input
                id={`${fieldId}-delete-name`}
                value={deleteTyped}
                onChange={(e) => setDeleteTyped(e.target.value)}
                placeholder={displayName}
                autoComplete="off"
                data-testid="pkg-detail-delete-name-input"
              />
            </div>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={busy === 'delete'} data-testid="pkg-detail-delete-cancel">
                {t('engine.cancel', locale)}
              </AlertDialogCancel>
              <AlertDialogAction
                className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                disabled={!deleteArmed || busy === 'delete'}
                data-testid="pkg-detail-delete-confirm"
                onClick={(e) => {
                  // Stay open while the DELETE runs; `deleteApp` closes it.
                  e.preventDefault();
                  void deleteApp();
                }}
              >
                {busy === 'delete'
                  ? t('engine.packages.detail.deleting', locale)
                  : t('engine.packages.detail.deletePackage', locale)}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        <AlertDialog open={disableOpen} onOpenChange={setDisableOpen}>
          <AlertDialogContent data-testid="pkg-detail-disable-dialog">
            <AlertDialogHeader>
              <AlertDialogTitle>
                {tFormat('engine.packages.detail.disableTitle', locale, { name: displayName })}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {t('engine.packages.detail.disableDescription', locale)}
              </AlertDialogDescription>
              {/* objectstack#31003 — the served `disableable` says what the
                  package allows, not whether a rule elsewhere still reads its
                  fields; the door answers that only when asked, so the dialog
                  says the disable can still be refused. */}
              <p className="text-sm text-muted-foreground" data-testid="pkg-detail-disable-may-refuse">
                {t('engine.packages.detail.disableMayBeRefused', locale)}
              </p>
            </AlertDialogHeader>
            <PackageDisableAccessSummary state={disableAccess} locale={locale} />
            <AlertDialogFooter>
              <AlertDialogCancel data-testid="pkg-detail-disable-cancel">
                {t('engine.cancel', locale)}
              </AlertDialogCancel>
              <AlertDialogAction
                data-testid="pkg-detail-disable-confirm"
                onClick={() => {
                  setDisableOpen(false);
                  void toggleEnable();
                }}
              >
                {t('engine.packages.detail.disable', locale)}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

      </SheetContent>
    </Sheet>
  );
}

/* -------------------------------------------------------------------------- */
/* Main page                                                                   */
/* -------------------------------------------------------------------------- */

export function PackagesPage() {
  const locale = useMetadataLocale();
  // A package's name in the reader's language (objectstack#35513): the
  // `packages.<id>.name` row of the served translation document, else
  // `manifest.name`. Display only — the edit and view dialogs keep reading
  // the manifest as authored.
  const { packageName } = useObjectLabel();
  const rowName = React.useCallback(
    (row: PackageListRow) => (row.pkg ? packageName({ id: row.id, name: row.pkg.manifest.name }) : row.id),
    [packageName],
  );
  // ADR-0141 D2 — the import door's `DEPENDENCY_MISSING` refusal, one line per
  // unmet dependency, from the locale packs (the `engine.*` table is en/zh only).
  const dependencyMissingText = useDependencyMissingText();
  const protocolCheckSkippedText = useProtocolCheckSkippedText();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  // App base = path up to (and excluding) `/component/...`, so links to
  // `/apps/:app/metadata/...` work regardless of nesting.
  const appBase = React.useMemo(() => {
    const idx = pathname.indexOf('/component');
    return idx >= 0 ? pathname.slice(0, idx) : pathname;
  }, [pathname]);

  const [packages, setPackages] = React.useState<InstalledPackageRow[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [query, setQuery] = React.useState('');
  const [createOpen, setCreateOpen] = React.useState(false);
  const [selected, setSelected] = React.useState<InstalledPackageRow | null>(null);
  const [detailOpen, setDetailOpen] = React.useState(false);
  const fileRef = React.useRef<HTMLInputElement>(null);
  const [importing, setImporting] = React.useState(false);
  // `protocolNote`: the import answer's `protocolCheckSkipped`, drawn
  // (objectstack#30326) — imported, its platform protocol range unchecked.
  const [importMsg, setImportMsg] = React.useState<{ kind: 'ok' | 'err'; text: string; protocolNote?: string } | null>(
    null,
  );
  // objectui#12675 — every row with its Source; objectui#12790 — that Source is
  // the row's served `source`, and the marketplace slice's list only supplies
  // the row actions and the installs the runtime did not load.
  const [rows, setRows] = React.useState<PackageListRow[]>([]);
  const [marketplaceList, setMarketplaceList] = React.useState<'cloud' | 'local'>('local');
  const [marketplaceMsg, setMarketplaceMsg] = React.useState<{ ok: boolean; message: string } | null>(null);
  // The marketplace capability is the install-local plugin, which the runtime
  // reports as `features.installLocal` — the signal the marketplace package
  // page reads. Off ⇒ no marketplace read, no marketplace rows, no actions.
  const marketplaceOn = getRuntimeConfig().features.installLocal;
  const { isAdmin } = useWorkspaceAdminStatus();
  const showMarketplaceActions = marketplaceOn && isAdmin;
  // The Source filter is URL state (`?source=`), one closed spelling; an
  // unknown or repeated value is refused below, not ignored.
  const [searchParams, setSearchParams] = useSearchParams();
  // objectstack#36834 — the face is URL state too (`?face=admin`), read
  // beside the Source filter; an unknown or repeated value is refused the same
  // way. objectstack#37401 — an address with no face draws nothing here: the
  // route redirects it (`PackagesRoute.tsx`) before this page is drawn.
  const sourceFilter: { value: PackageSource | null; refusal: string | null } = (() => {
    try {
      const value = readSourceFilter(searchParams.getAll(PACKAGES_SOURCE_PARAM));
      readPackagesFace(searchParams.getAll(PACKAGES_FACE_PARAM), value);
      return { value, refusal: null };
    } catch (e) {
      if (e instanceof PackageSourceRefusal) {
        return { value: null, refusal: sourceRefusalText(e, locale) };
      }
      throw e;
    }
  })();

  const load = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [data, marketplace] = await Promise.all([
        apiJson<{ packages: UncheckedPackageRow[] }>(API),
        marketplaceOn ? readMarketplaceInstalls() : Promise.resolve(null),
      ]);
      const served = Array.isArray(data?.packages) ? data.packages : [];
      // objectui#12790 — each row's Source is its served `source`, read as is
      // and refused by name when absent or outside the closed set; ⛔ never
      // derived from `writable` or from the marketplace list, and no fallback
      // when it is missing. `writable` is read for the Scope badge and refused
      // under its own name. One unreadable row refuses the list: no row is
      // drawn beside a refusal.
      const list: InstalledPackageRow[] = served.map((p) => {
        const source = readServedSource(p);
        const { writable } = p;
        if (typeof writable !== 'boolean') throw new PackageWritableRefusal(p.manifest.id);
        return { ...p, source, writable };
      });
      list.sort((a, b) => {
        // User (project) packages first, then by name.
        const sa = a.manifest.scope === 'project' ? 0 : 1;
        const sb = b.manifest.scope === 'project' ? 0 : 1;
        if (sa !== sb) return sa - sb;
        return (a.manifest.name || a.manifest.id).localeCompare(b.manifest.name || b.manifest.id);
      });
      const installs = new Map((marketplace?.items ?? []).map((i) => [i.manifestId, i]));
      // The marketplace entry rides a row the SERVER calls `marketplace`, for
      // the row actions to act on; it never names a row's Source.
      const next: PackageListRow[] = list.map((p) => ({
        id: p.manifest.id,
        pkg: p,
        source: p.source,
        install: p.source === 'marketplace' ? (installs.get(p.manifest.id) ?? null) : null,
      }));
      // An install the marketplace lists and the runtime did not load has no
      // registry row, so nothing serves it a `source`. It is listed because it
      // is installed (objectui#11645), and its Source is the statement of the
      // marketplace's own installed list, the one door that holds it.
      const loaded = new Set(list.map((p) => p.manifest.id));
      for (const install of installs.values()) {
        if (!loaded.has(install.manifestId)) {
          next.push({ id: install.manifestId, pkg: null, source: 'marketplace', install });
        }
      }
      setPackages(list);
      setRows(next);
      setMarketplaceList(marketplace?.source ?? 'local');
    } catch (e: any) {
      setError(
        e instanceof PackageSourceRefusal
          ? sourceRefusalText(e, locale)
          : e instanceof PackageWritableRefusal
            ? tFormat('engine.packages.scope.unknown', locale, { id: e.subject })
            : (e?.message ?? t('engine.packages.loadFailed', locale)),
      );
    } finally {
      setLoading(false);
    }
  }, [locale, marketplaceOn]);

  React.useEffect(() => {
    void load();
  }, [load]);

  // Keep the open detail sheet in sync with refreshed data.
  React.useEffect(() => {
    if (!selected) return;
    const fresh = packages.find((p) => p.manifest.id === selected.manifest.id);
    if (fresh && fresh !== selected) setSelected(fresh);
  }, [packages, selected]);

  // objectstack#36834 — Setup → Packages is the ADMINISTRATION face
  // (`?face=admin`, or the retired Installed Apps address `?source=marketplace`):
  // the administrator's view this page first drew for marketplace installs
  // (objectstack#34722, ADR-0146 D1), now over every source. One line per app
  // with its modules folded under it, the columns an administrator reads (Name,
  // Version, Status, Source, Update), a Source filter, and Import beside New
  // Package — which lands in Studio on the new package (objectstack#37139).
  // The platform packages are not listed: nothing on them is the
  // administrator's to change.

  // objectstack#36908 — the console's new-package doors land here with New
  // Package open (`SETUP_NEW_PACKAGE_PATH`, `?new=package` on this face), the
  // way they used to land on the Studio home's create dialog. Read on arrival
  // and dropped from the address with a replace, so a refresh or Back does not
  // open the dialog again. The effect is keyed on the primitives it reads
  // (ui/AGENTS.md #10).
  const newParam = searchParams.get(PACKAGES_NEW_PARAM);
  React.useEffect(() => {
    if (newParam !== PACKAGES_NEW_PACKAGE_VALUE) return;
    setCreateOpen(true);
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete(PACKAGES_NEW_PARAM);
        return next;
      },
      { replace: true },
    );
  }, [newParam, setSearchParams]);

  // objectstack#37139 — Studio's 「Manage in Setup…」 lands here on one
  // package (`setupPackagePath`, `?package=ID`): once the list has loaded, that
  // package's detail sheet opens, where it is enabled, disabled or deleted. Read
  // on arrival and dropped with a replace, as `?new=package` is above, so a
  // refresh or Back does not open it again. Keyed on primitives and the loaded
  // list (ui/AGENTS.md #10).
  const packageParam = searchParams.get(PACKAGES_PACKAGE_PARAM);
  React.useEffect(() => {
    if (packageParam === null || loading) return;
    const target = packages.find((p) => p.manifest.id === packageParam);
    if (target) {
      setSelected(target);
      setDetailOpen(true);
    }
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete(PACKAGES_PACKAGE_PARAM);
        return next;
      },
      { replace: true },
    );
  }, [packageParam, loading, packages, setSearchParams]);

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => {
      if (sourceFilter.value && r.source !== sourceFilter.value) return false;
      // No platform package is listed: nothing on them is the administrator's to change.
      if (r.pkg?.manifest.scope === 'system' || r.pkg?.manifest.scope === 'cloud') return false;
      if (!q) return true;
      return rowMatches(r, q, rowName);
    });
  }, [rows, query, sourceFilter.value, rowName]);

  // objectui#13166 — the Actions column follows the cells it sits over: it is
  // drawn only when a row IN VIEW carries an action. Gating it on the page-level
  // capability alone drew an Actions header over an empty cell in every row of
  // an install with no marketplace rows. "In view" is the filtered rows, so a
  // filter that hides every marketplace row hides the column with them; the
  // column moves only when the last such row leaves or the first returns, the
  // same moment its cells do.
  const showActionsColumn = showMarketplaceActions && filtered.some((r) => rowActionEntry(r) !== null);

  // objectui#13356 — a view filtered to marketplace installs that holds none
  // says so in its empty state, instead of blaming a filter the administrator
  // never set. "No packages match your filters." stays for the case where
  // marketplace installs exist and the search hides them.
  const noMarketplaceInstalls =
    sourceFilter.value === 'marketplace' && !rows.some((r) => r.source === 'marketplace');

  // The administration face's lines: grouped over the rows the Source filter
  // keeps (a module folds only under an app of its own Source), then searched —
  // a group is shown when its app or one of its modules matches, and a module
  // the search found is shown without a click.
  const appGroups = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    const scoped = rows.filter((r) => {
      if (sourceFilter.value && r.source !== sourceFilter.value) return false;
      return !(r.pkg?.manifest.scope === 'system' || r.pkg?.manifest.scope === 'cloud');
    });
    return groupInstalledApps(scoped)
      .map((g) => {
        if (!q) return { ...g, matchedModules: false };
        const matchedModules = g.modules.some((m) => rowMatches(m, q, rowName));
        return rowMatches(g.row, q, rowName) || matchedModules ? { ...g, matchedModules } : null;
      })
      .filter((g): g is InstalledAppGroup & { matchedModules: boolean } => g !== null);
  }, [rows, query, sourceFilter.value, rowName]);
  const [expandedApps, setExpandedApps] = React.useState<ReadonlySet<string>>(() => new Set());
  const moduleIdBase = React.useId();
  const toggleApp = (id: string) =>
    setExpandedApps((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  // The catalog is asked about each marketplace app's line — never about a
  // module, which updates with its app.
  // Keyed on the candidates' ids, versions and package ids (primitives), so a
  // reload that serves the same installs asks nothing again.
  const updateCandidates: UpdateCandidate[] = groupInstalledApps(rows.filter((r) => r.source === 'marketplace'))
    .map((g) => g.row)
    .filter((r): r is PackageListRow & { install: LocalInstallEntry } => !!r.install && !r.install.notLoaded)
    .map((r) => ({ id: r.id, install: r.install }));
  const updateKey = updateCandidates.map((c) => `${c.id}@${c.install.version}@${c.install.packageId}`).join('|');
  const [updateRead, setUpdateRead] = React.useState<UpdateRead>({ state: 'reading' });
  const updateSeq = React.useRef(0);
  React.useEffect(() => {
    if (loading) return;
    const seq = ++updateSeq.current;
    setUpdateRead({ state: 'reading' });
    void readUpdateTargets(updateCandidates, appBase).then((read) => {
      if (updateSeq.current === seq) setUpdateRead(read);
    });
    // `updateKey` spells `updateCandidates`; the array itself is rebuilt each render.
  }, [loading, updateKey, appBase]);
  const updateCount = updateRead.state === 'read' ? updateRead.targets.size : 0;
  const updatesUnavailable = updateRead.state === 'read' && updateRead.unavailable;

  // objectstack#36834 — the administration face's Source filter writes the
  // same `?source=` the list reads, and writes `face` with it: a list opened
  // from the retired Installed Apps address (`?source=marketplace`, no `face`)
  // stays on this face when "All" clears the filter.
  const setSourceFilter = (value: PackageSource | null) => {
    const next = new URLSearchParams(searchParams);
    next.set(PACKAGES_FACE_PARAM, PACKAGES_ADMIN_FACE);
    if (value) next.set(PACKAGES_SOURCE_PARAM, value);
    else next.delete(PACKAGES_SOURCE_PARAM);
    setSearchParams(next, { replace: true });
  };

  const openDetail = (pkg: InstalledPackageRow) => {
    setSelected(pkg);
    setDetailOpen(true);
  };

  const onImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // allow re-selecting the same file
    if (!file) return;
    setImporting(true);
    setImportMsg(null);
    try {
      const text = await file.text();
      let manifest: any;
      try {
        manifest = JSON.parse(text);
      } catch {
        throw new Error(t('engine.packages.import.invalidJson', locale));
      }
      if (!manifest || typeof manifest !== 'object' || (!manifest.id && !manifest.name)) {
        throw new Error(t('engine.packages.import.invalidPackage', locale));
      }
      const res = await apiJson<any>('/api/v1/marketplace/install-local', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ manifest }),
      });
      const protocolNote = protocolCheckSkippedText(res);
      setImportMsg({
        kind: 'ok',
        text: tFormat('engine.packages.import.success', locale, { id: res?.manifestId ?? manifest.id }),
        ...(protocolNote ? { protocolNote } : {}),
      });
      await load();
    } catch (err: any) {
      setImportMsg({
        kind: 'err',
        text: dependencyMissingText(err) ?? err?.message ?? t('engine.packages.import.failed', locale),
      });
    } finally {
      setImporting(false);
    }
  };

  // The header's actions (objectui#12705).
  const importInput = (
    <input
      ref={fileRef}
      type="file"
      accept="application/json,.json"
      className="hidden"
      onChange={onImportFile}
    />
  );
  const importLabel = importing ? t('engine.packages.importing', locale) : t('engine.packages.import', locale);
  const newPackageButton = (
    <Button size="sm" onClick={() => setCreateOpen(true)}>
      <Plus className="mr-1.5 h-3.5 w-3.5" />
      {t('engine.packages.new', locale)}
    </Button>
  );

  return (
    <div>
      {/* The console's one page header (objectui#12606): the posture —
          description under the title inside Setup, beside it elsewhere — is
          the header's own. Refresh is its icon button; New stays rightmost. */}
      <PageHeader
        title={t('engine.packages.title', locale)}
        subtitle={t('engine.packages.admin.description', locale)}
        icon={<PackageIcon className="h-4 w-4" />}
        refresh={{ onRefresh: () => void load(), label: t('engine.packages.refresh', locale), busy: loading }}
        // objectstack#37139 — Import beside New Package.
        actions={
        <>
          {importInput}
          <Button
            variant="outline"
            size="sm"
            onClick={() => fileRef.current?.click()}
            disabled={importing}
          >
            <FileUp className="mr-1.5 h-3.5 w-3.5" />
            {importLabel}
          </Button>
          {newPackageButton}
        </>
        }
        // objectui#12705 — too narrow for both actions and the description:
        // New Package stays labelled and Import goes into a `⋯`.
        foldedActions={
        <>
          {importInput}
          {newPackageButton}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" className="h-8 w-8" aria-label={t('engine.packages.moreActions', locale)}>
                <MoreHorizontal className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => fileRef.current?.click()} disabled={importing}>
                <FileUp className="h-4 w-4" />
                <span>{importLabel}</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </>
        }
      />
    <div className="mx-auto w-full max-w-5xl px-6 py-6">

      {/* objectstack#34722 — what the catalog says about the installed apps,
          once: how many have a newer version, or that it could not be asked.
          An unread catalog is never drawn as "up to date". */}
      {!loading && !error && updateCount > 0 && (
        <p className="mb-4 flex items-center gap-2 text-sm font-medium" data-testid="pkg-updates-summary">
          <Info className="h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
          {updateCount === 1
            ? tFormat('engine.packages.installedApps.updatesSummaryOne', locale, { count: updateCount })
            : tFormat('engine.packages.installedApps.updatesSummary', locale, { count: updateCount })}
        </p>
      )}
      {!loading && !error && updatesUnavailable && (
        <p className="mb-4 flex items-start gap-2 text-sm text-muted-foreground" data-testid="pkg-updates-unavailable">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          {t('engine.packages.installedApps.updatesUnavailable', locale)}
        </p>
      )}

      {/* objectstack#38150 — the items of this environment that belong to no
          package, counted per type, each a link to its "Loose" list. */}
      <LooseItemsBanner locale={locale} />

      {importMsg && (
        <div
          className={`mt-4 whitespace-pre-wrap rounded-md border p-2 text-sm ${
            importMsg.kind === 'ok'
              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
              : 'border-destructive/40 bg-destructive/10 text-destructive'
          }`}
        >
          {importMsg.text}
          {importMsg.protocolNote ? <ProtocolCheckSkippedNote text={importMsg.protocolNote} /> : null}
        </div>
      )}

      {/* Toolbar — first in the body when no import message precedes it. */}
      <div className={`${importMsg ? 'mt-5 ' : ''}flex flex-wrap items-center justify-between gap-3`}>
        <div className="relative w-full max-w-xs">
          <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            className="pl-8"
            placeholder={t('engine.packages.search', locale)}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        {/* objectstack#36834 — the Source filter: All and the closed set of
            origins, writing `?source=`. */}
        <div className="flex items-center gap-2" data-testid="pkg-source-picker">
          <span className="text-sm text-muted-foreground" id={`${moduleIdBase}source-picker-label`}>
            {t('engine.packages.col.source', locale)}
          </span>
          <ToggleGroup
            type="single"
            variant="outline"
            size="sm"
            value={sourceFilter.value ?? 'all'}
            // A press on the value already chosen answers `''`: the filter
            // stays as it is rather than reading as "no choice".
            onValueChange={(v) => {
              if (v === 'all') setSourceFilter(null);
              else if ((PACKAGE_SOURCES as readonly string[]).includes(v)) setSourceFilter(v as PackageSource);
            }}
            aria-labelledby={`${moduleIdBase}source-picker-label`}
          >
            <ToggleGroupItem value="all" data-testid="pkg-source-picker-all">
              {t('engine.packages.source.all', locale)}
            </ToggleGroupItem>
            {PACKAGE_SOURCES.map((value) => (
              <ToggleGroupItem key={value} value={value} data-testid={`pkg-source-picker-${value}`}>
                {t(`engine.packages.source.${value}`, locale)}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>
      </div>

      {marketplaceMsg && (
        <div
          className={`mt-4 rounded-md border p-2 text-sm ${
            marketplaceMsg.ok
              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
              : 'border-destructive/40 bg-destructive/10 text-destructive'
          }`}
          data-testid="pkg-marketplace-result"
        >
          {marketplaceMsg.message}
        </div>
      )}

      {/* Body */}
      <div className="mt-4 rounded-lg border">
        {sourceFilter.refusal ? (
          <div className="flex items-start gap-2 p-4 text-sm text-destructive">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span data-testid="packages-source-filter-error">{sourceFilter.refusal}</span>
          </div>
        ) : loading ? (
          <div className="space-y-2 p-4">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-10 w-full" />
            ))}
          </div>
        ) : error ? (
          <div className="flex items-start gap-2 p-4 text-sm text-destructive">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            {/* A stable handle for the load-failure pins (`36fc74629`): the
                words in here are the server's, so a test that located this
                banner BY those words could not assert what is absent from it. */}
            <span data-testid="packages-load-error">{error}</span>
          </div>
        ) : filtered.length === 0 && noMarketplaceInstalls ? (
          <div className="p-8">
            <Empty data-testid="packages-installed-apps-empty">
              <EmptyTitle>{t('engine.packages.installedApps.empty', locale)}</EmptyTitle>
              <EmptyDescription>{t('engine.packages.installedApps.emptyHint', locale)}</EmptyDescription>
            </Empty>
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-8">
            <Empty>
              <EmptyTitle>{t('engine.packages.empty', locale)}</EmptyTitle>
              <EmptyDescription>
                {rows.length === 0
                  ? t('engine.packages.emptyCreate', locale)
                  : t('engine.packages.emptyFiltered', locale)}
              </EmptyDescription>
            </Empty>
          </div>
        ) : (
          // objectstack#34722 — the administrator's columns: Name, Version,
          // Status, Source, Update.
          <Table data-testid="pkg-installed-apps-table">
            <TableHeader>
              <TableRow>
                <TableHead>{t('engine.packages.col.name', locale)}</TableHead>
                <TableHead className="w-24">{t('engine.packages.col.version', locale)}</TableHead>
                <TableHead className="w-24">{t('engine.packages.col.status', locale)}</TableHead>
                <TableHead className="w-28">{t('engine.packages.col.source', locale)}</TableHead>
                <TableHead>{t('engine.packages.installedApps.col.update', locale)}</TableHead>
                {showActionsColumn && (
                  <TableHead className="text-right">{t('engine.packages.col.actions', locale)}</TableHead>
                )}
              </TableRow>
            </TableHeader>
            <TableBody>
              {appGroups.flatMap(({ row, modules, matchedModules }) => {
                const open = matchedModules || expandedApps.has(row.id);
                const line = (r: PackageListRow, module: boolean) => {
                  const { id: rowId, pkg: p, source, install } = r;
                  const actionEntry = module ? null : rowActionEntry(r);
                  return (
                    <TableRow
                      key={rowId}
                      className={cn(p ? 'cursor-pointer' : undefined, module ? 'bg-muted/30' : undefined)}
                      onClick={p ? () => openDetail(p) : undefined}
                      id={module ? moduleRowDomId(moduleIdBase, rowId) : undefined}
                      data-testid={`pkg-row-${rowId}`}
                      data-module-of={module ? row.id : undefined}
                    >
                      <TableCell className="font-medium">
                        <div className={cn('flex items-center gap-2', module ? 'pl-8' : undefined)}>
                          {!module && modules.length > 0 ? (
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-6 w-6 shrink-0"
                              aria-expanded={open}
                              // The module lines it shows and hides: named only while
                              // they are drawn, since a collapsed group renders none.
                              aria-controls={
                                open ? modules.map((m) => moduleRowDomId(moduleIdBase, m.id)).join(' ') : undefined
                              }
                              aria-label={
                                open
                                  ? tFormat('engine.packages.installedApps.hideModules', locale, { name: p ? packageName({ id: rowId, name: p.manifest.name }) : rowId })
                                  : tFormat('engine.packages.installedApps.showModules', locale, {
                                      name: p ? packageName({ id: rowId, name: p.manifest.name }) : rowId,
                                      count: modules.length,
                                    })
                              }
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleApp(rowId);
                              }}
                              data-testid={`pkg-modules-toggle-${rowId}`}
                            >
                              {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                            </Button>
                          ) : null}
                          <div className="flex min-w-0 flex-col">
                            <span>{p ? packageName({ id: rowId, name: p.manifest.name }) : rowId}</span>
                            {!module && modules.length > 0 && (
                              <span className="text-xs font-normal text-muted-foreground">
                                {modules.length === 1
                                  ? tFormat('engine.packages.installedApps.modulesOne', locale, { count: modules.length })
                                  : tFormat('engine.packages.installedApps.modules', locale, { count: modules.length })}
                              </span>
                            )}
                          </div>
                        </div>
                      </TableCell>
                      <TableCell>{p?.manifest.version || install?.version || '—'}</TableCell>
                      <TableCell>
                        {install?.notLoaded ? (
                          <MarketplaceNotLoaded marker={install.notLoaded} />
                        ) : p ? (
                          <StatusBadge pkg={p} />
                        ) : (
                          '—'
                        )}
                      </TableCell>
                      <TableCell>
                        <SourceBadge source={source} />
                      </TableCell>
                      <TableCell>
                        {/* Only a marketplace app has a catalog to update from. */}
                        {module || source !== 'marketplace' ? null : (
                          <InstalledAppUpdateCell rowId={rowId} read={updateRead} />
                        )}
                      </TableCell>
                      {showActionsColumn && (
                        <TableCell className="text-right">
                          {actionEntry && (
                            <MarketplaceRowActions
                              entry={actionEntry}
                              listSource={marketplaceList}
                              basePath={appBase}
                              onResult={setMarketplaceMsg}
                              onChanged={() => void load()}
                            />
                          )}
                        </TableCell>
                      )}
                    </TableRow>
                  );
                };
                return [line(row, false), ...(open ? modules.map((m) => line(m, true)) : [])];
              })}
            </TableBody>
          </Table>
        )}
      </div>

      <CreatePackageDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        onCreated={(id) => {
          // objectstack#36834 — created from Setup, the empty package is
          // designed next: straight into Studio on it, on its 概览 Overview,
          // where every door into a package lands (objectstack#38392).
          forgetPackageListReads();
          navigate(studioPackageOverviewPath(id));
        }}
      />
      <PackageDetailSheet
        pkg={selected}
        open={detailOpen}
        onOpenChange={setDetailOpen}
        onChanged={() => void load()}
      />
    </div>
    </div>
  );
}

export default PackagesPage;
