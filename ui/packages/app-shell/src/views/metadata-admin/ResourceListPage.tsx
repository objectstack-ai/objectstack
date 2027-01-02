// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * MetadataResourceListPage — generic list of items for a metadata type
 * (Phase 3c).
 *
 * Reads `/meta/:type`, applies registry-driven columns + search +
 * source/overlay filters, and draws the rows in the record list's
 * `ObjectGrid` (objectstack#36897: every type's list is the same table,
 * `metadataListGrid.ts`), a page at a time. Each row links to its EditPage
 * at `./:name?type=…`.
 */

import * as React from 'react';
import { Link, Navigate, useLocation, useNavigate, useNavigationType, useParams, useSearchParams } from 'react-router-dom';
import { Plus, Search, RefreshCw, AlertTriangle, Lock, Copy, PackagePlus, X } from 'lucide-react';
import {
  Button,
  NeutralIconTile,
  ObjectIconTile,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  cn,
} from '@object-ui/components';
import { Input } from '@object-ui/components';
import { Badge } from '@object-ui/components';
import { Checkbox } from '@object-ui/components';
import { toast } from 'sonner';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@object-ui/components';
import { Empty, EmptyTitle, EmptyDescription, EmptyValue } from '@object-ui/components';
import { PageShell, WritabilityBadge } from './PageShell.js';
import { PageHeader } from '../../layout/PageHeader.js';
import { useInSetupApp } from '../../console/setupApp.js';
import { useExpressionContext } from '../../providers/ExpressionProvider.js';
import { useObjectTranslation } from '@object-ui/i18n';
import { navEntryTitle } from './navEntryTitle.js';
import { getIcon } from '../../utils/getIcon.js';
import { MetadataTypeActions } from './MetadataTypeActions.js';
import { PACKAGE_PICKED_STATE, usePackageCreateAsk } from './PackageCreateAsk.js';
import { LooseMoveDialog } from './LooseMoveDialog.js';
import { isLooseRow, looseItemKey, type LooseItem } from './looseMove.js';
import { fetchPackageSummaries } from '../studio-design/packageSummaryRead.js';
import {
  useMetadataClient,
  useMetadataTypes,
  matchesQuery,
  type RichMetadataTypeEntry,
} from './useMetadata.js';
import {
  BUNDLE_MEMBER_PARAM,
  bundleMemberOf,
  getMetadataResource,
  resolveResourceConfig,
} from './registry.js';
import { t, tFormat, translateMetadataType, useMetadataLocale } from './i18n.js';
import { servedListColumns, valueAtPath, withExtraColumns, type ListColumns } from './servedListColumns.js';
import { useProjectPackages } from './package-scope.js';
import { ENVIRONMENT_SCOPE_QUERY, isEnvironmentScope, useWalledCatalogReadOnly } from './catalog-scope.js';
import { useMetadataAreaHost } from './metadataAreaHost.js';
import { useListRefreshPulse } from './listRefreshPulse.js';
import { customizationPackageId, isCustomizationPackage } from '@objectstack/spec/browser-safe';
import { CustomizationMark, usePackageCustomizations } from '../studio-design/CustomizationMark.js';
import {
  customizationBaseOfRow,
  customizationMarkOf,
  customizationTotal,
  type CustomizationMarkKind,
} from '../studio-design/customizationMarks.js';
import {
  audienceAnchorsOf,
  hasCatalogActivation,
  isCatalogHolderActive,
  ledgerAfterSwitch,
  readCatalogLedger,
  writeCatalogActivation,
} from './catalog-activation.js';
import { countsCatalogHolders, readCatalogHolderCount } from './catalog-holders.js';
import {
  CatalogActiveCell,
  DeactivateConfirmDialog,
  type CatalogLedger,
  type PendingDeactivation,
} from './CatalogActiveSwitch.js';
import {
  holderKey,
  holdersOfName,
  holdingFromPick,
  holdingPackage,
  PermissionSetHolderConflict,
  servedHolderOf,
  type PermissionSetHolder,
  type PermissionSetHolderCandidate,
  type PermissionSetHolding,
} from './permission-set-holder.js';
import { PermissionSetHolderPickDialog, type PendingHolderPick } from './PermissionSetHolderPick.js';
import { useCanAuthorMetadata } from '../../hooks/useCanAuthorMetadata.js';
import { declarationOnlyAuthoredObject } from './sharing-rule-catalog.js';
import { resolveAffordance, type SchemaLike } from '@object-ui/core';
import { useAdapter, useMetadata } from '@object-ui/react';
import { usePermissions } from '@object-ui/permissions';
import { SharingRuleCloneDialog, type SharingRuleCloneDialogProps } from './SharingRuleCloneDialog.js';
import { PermissionSetCloneDialog } from './PermissionSetCloneDialog.js';
import { permissionSetCloneNoticeText } from './permission-set-clone.js';
import { newSimilarOutcome } from '../studio-design/permissionNewSimilar.js';
import { useStudioDashboardNew } from '../studio-design/StudioAreaAppOpen.js';
import { postureHasOrgWall, useTenancyPosture } from '../../hooks/useTenancyPosture.js';
import {
  applyListState,
  DEFAULT_LIST_SORT,
  decodeListSort,
  decodeListState,
  LIST_SORT_KEYS,
  listContextQuery,
  scopeListRows,
  writeListState,
  type ListRowReader,
  type ListSortKey,
  type MetadataListState,
} from './metadataListState.js';
import { useListScrollRestore } from './useListScrollRestore.js';
import { LIST_CREATE_DIALOG_TYPES, MetadataListCreateDialog } from './MetadataListCreateDialog.js';
import { ObjectGrid } from '@object-ui/plugin-grid';
import {
  LIST_PAGE_PARAM,
  MetadataListSource,
  gridSortOf,
  listSortOfGrid,
  metadataGridField,
  metadataListGridSchema,
  metadataListObjectSchema,
  pageWindow,
  type MetadataGridColumn,
} from './metadataListGrid.js';
import { formatChangedAt, useListChangedAt } from './listChangedAt.js';
import { unlistedDraftItem, useListDraftMarks, type JudgedDraft } from './listDraftMarks.js';
import { ListChangedCell } from './ListChangedCell.js';
import { StudioListHeader } from './StudioListHeader.js';
import { agentPlanListSentence, isTypeWithheldByPlan, PaidFeatureChip, UpgradePlanButton } from './AgentPlanUpgrade.js';
// [cloud ADR-0118 D5] Each app's ask skill text against the cap, on the Skills list.
import { SkillTextCapTotals } from './SkillTextCapTotals.js';
import { STUDIO_MENU_TYPE_ICONS } from '../studio-design/StudioMenu.js';
import { FlowOffMark } from '../studio-design/FlowOffMark.js';
import { isPlatformObjectOfPackage } from '../studio-design/platformObjects.js';
import { EXTENSION_TARGET_TYPES } from './default-schemas.js';
import { ExtensionDoorHint } from './extensionDoor.js';
import { isMadeOnExtendedItem } from './extensionDoorTypes.js';
import {
  STUDIO_SOURCE_KEY,
  isWritablePackageItem,
  studioListSource,
  studioSourceKind,
  useWritablePackageIds,
  type StudioSourceKind,
} from './studioListSource.js';

/**
 * objectui#12982 — the Clone dialog of a declaration-only catalog
 * (`sharing-rule-catalog.ts`), keyed by type and internal to this page, as
 * `ResourceEditPage`'s environment sections are.
 */
const DECLARATION_CLONE_DIALOGS: Readonly<Record<string, React.ComponentType<SharingRuleCloneDialogProps>>> = {
  sharing_rule: SharingRuleCloneDialog,
};

export interface MetadataResourceListPageProps {
  type?: string;
}

/** The switch a row draws: its name, and the holder where the list shows more than one (objectstack#32537). */
function switchKeyOf(name: string, holding: PermissionSetHolding | undefined): string {
  return holding ? `${name}@${holderKey(holding.packageId)}` : name;
}

type ItemRow = {
  /** Raw row from server — may be wrapped in `{ item, source, … }`. */
  raw: any;
  /** Flattened item content for display. */
  item: Record<string, unknown>;
  /**
   * Provenance classification derived from `_packageId` tag:
   *   - 'artifact' = shipped by a real code package
   *   - 'runtime'  = authored at runtime (DB-only, no packageId or sentinel)
   *
   * Server may also pre-classify via a top-level `source` field
   * ('code' / 'overlay' / 'effective'); we honor that when present
   * and fall back to packageId-derived inference otherwise.
   */
  source: 'artifact' | 'runtime';
  /**
   * Load-time Zod validation result attached by the framework
   * (`_diagnostics` on getMetaItems items). Undefined for types
   * without a registered schema.
   */
  diagnostics?: {
    valid: boolean;
    errors?: Array<{ path: string; message: string; code?: string }>;
    warnings?: Array<{ path: string; message: string }>;
  };
  /** objectstack#47294 — the row is this draft: the item was never published, so the list read has no row for it. */
  unpublished?: JudgedDraft;
};

/**
 * Derive provenance from item._packageId. The `loadMetaFromDb` path
 * tags objects with the synthetic packageId 'sys_metadata' (see
 * framework protocol.ts:3092); treat that sentinel as runtime-authored.
 */
export function classifyProvenance(item: Record<string, unknown>, rawSource?: string): 'artifact' | 'runtime' {
  if (rawSource === 'overlay' || rawSource === 'runtime') return 'runtime';
  if (rawSource === 'code' || rawSource === 'artifact') return 'artifact';
  const pkg = item._packageId as string | undefined;
  if (!pkg || pkg === 'sys_metadata') return 'runtime';
  // objectstack#30285 — a code package's `.custom` pair (ADR-0146 D2) holds
  // what the customer wrote over the package, never what shipped in code.
  if (isCustomizationPackage(pkg)) return 'runtime';
  return 'artifact';
}

export function MetadataResourceListPage({ type: typeProp }: MetadataResourceListPageProps) {
  const params = useParams<{ appName?: string; type?: string }>();
  const type = typeProp ?? params.type ?? '';

  if (type === 'package') {
    const appName = params.appName ?? 'studio';
    return <Navigate to={`/apps/${appName}/component/developer/packages`} replace />;
  }

  // If a fully custom ListPage is registered, render it and bail.
  // Done before any other hooks so hook count stays stable across type
  // switches between custom and default list pages.
  const customConfig = getMetadataResource(type);
  if (customConfig?.ListPage) {
    const Custom = customConfig.ListPage;
    return <Custom type={type} />;
  }

  return <DefaultMetadataList type={type} appName={params.appName} />;
}

function DefaultMetadataList({ type, appName }: { type: string; appName?: string }) {
  const navigate = useNavigate();
  const client = useMetadataClient();
  const { entries: typesEntries } = useMetadataTypes(client);
  const entry: RichMetadataTypeEntry | undefined = typesEntries.find((t) => t.type === type);
  const config = resolveResourceConfig(type, entry);
  const listInclude = config.listInclude;

  const [items, setItems] = React.useState<ItemRow[]>([]);
  const [reading, setReading] = React.useState(true);
  // objectstack#45027 — a read sent by the metadata-refresh pulse over a list
  // that has answered is quiet: what is on screen stays until the new answer.
  const [quiet, setQuiet] = React.useState(false);
  const loading = reading && !quiet;
  const [error, setError] = React.useState<string | null>(null);
  const [searchParams, setSearchParams] = useSearchParams();
  // objectstack#36896 — the list's filters and sort live in its address
  // (`metadataListState.ts`): a refresh keeps them, × / Back from a detail
  // returns to them, and each row link carries them for the detail's ‹ ›.
  // Every write replaces the history entry. The search box keeps its own
  // draft, so a keystroke never waits on the router to echo the address back
  // (the router commits a location in a transition): the draft follows the
  // address only on a navigation this page did not write — a link to the list
  // (PUSH) or Back / Forward (POP) — never on a REPLACE, which is this page's
  // own write or the package repair below, both keeping the text.
  const search = searchParams.toString();
  const urlListState = React.useMemo(() => decodeListState(new URLSearchParams(search)), [search]);
  const [queryDraft, setQueryDraft] = React.useState(urlListState.query);
  const navigationType = useNavigationType();
  const routeLocation = useLocation();
  const routeLocationStateRef = React.useRef<unknown>(routeLocation.state);
  routeLocationStateRef.current = routeLocation.state;
  React.useEffect(() => {
    if (navigationType !== 'REPLACE') setQueryDraft(urlListState.query);
  }, [routeLocation.key, navigationType, urlListState.query]);
  const listState: MetadataListState = { ...urlListState, query: queryDraft };
  const updateListState = React.useCallback(
    (patch: Partial<MetadataListState>) => {
      // A changed filter or sort starts the table over at its first page.
      setSearchParams(
        (prev) => {
          const next = writeListState(prev, { ...decodeListState(prev), ...patch });
          next.delete(LIST_PAGE_PARAM);
          return next;
        },
        // objectstack#38149 — the location state carries the package repair's
        // own-write mark, which a filter or sort write keeps.
        { replace: true, state: routeLocationStateRef.current },
      );
    },
    [setSearchParams],
  );
  const { query, source: sourceFilter, status: statusFilter, customizedOnly: onlyCustomized } = listState;
  const [refreshKey, setRefreshKey] = React.useState(0);
  // objectui#7611 — the ENVIRONMENT scope (`?scope=environment`): the Setup
  // catalog. The list is the registry's whole list for the type, not one
  // project package's slice, and it is re-gated for Setup — see
  // `catalog-scope.ts`.
  const envScope = isEnvironmentScope(searchParams);
  const canAuthor = useCanAuthorMetadata();
  const posture = useTenancyPosture();
  // objectui#12606 — under the Setup app the page draws Setup's one page
  // header: no "All Metadata Types" breadcrumb, no stat tiles, the count in
  // the description. Read off the route's `:appName`; the same page anywhere
  // else (the directory, Studio's "Open in Setup" target) keeps its shell.
  const inSetup = useInSetupApp();
  // objectstack ADR-0146 D1 (#28561) — under Studio's "All metadata" area the
  // package scope is the area's, never picked or repaired here, and a
  // read-only package offers no create.
  const host = useMetadataAreaHost();
  // objectstack#37918 (decision 7 of epic objectstack#37424) — the App Studio
  // area draws its own list: its header, toolbar, columns and Source words.
  // The area's host outside Setup: Setup's access directory mounts a host too,
  // and keeps Setup's list.
  const studioList = !!host && !inSetup;
  // objectstack#37918 — in the Studio list the type's icon is the one the
  // Studio menu beside it draws for that type: the title row's icon, and the
  // tile of a row that names no icon of its own. Setup keeps the registry's.
  const studioTypeGlyph = studioList ? STUDIO_MENU_TYPE_ICONS[type] : undefined;
  // objectstack#29566 — the area's cross-package leg (`/studio/~all/metadata`)
  // outside the environment scope: the list of a type across packages. It
  // names no package and never repairs one into the URL (`?package=X` would
  // move it onto X's leg, `areaLocationRedirect`); only create picks one.
  const allLeg = !!host && host.packageId === null && !envScope;
  // objectstack#38150 (ADR-0084's amendment of 2026-11-26) — the cross-package
  // leg offers a "Loose" source value: the rows bound to no package, read by
  // `isPackageLessItem` exactly (never `classifyProvenance`, which files a
  // `.custom` pair item and a served overlay as runtime too). Under it a person
  // who may author selects loose items and moves them into a package.
  const looseOffered = allLeg;
  const [looseSelected, setLooseSelected] = React.useState<ReadonlyMap<string, LooseItem>>(() => new Map());
  const [looseMove, setLooseMove] = React.useState<{ target: { id: string; label: string }; items: LooseItem[] } | null>(null);
  // objectstack ADR-0146 D3 (#28568) — "On top, one surface": with a base open
  // in the area, its list holds the base's items and its paired
  // `<base>.custom` package's items together, each item of the pair marked
  // from the server's customization read ("customized (base)" for a served
  // override, "added" for the rest), filterable to those alone. A pending or
  // failed read draws no mark; Setup (no host) reads nothing.
  const customizations = usePackageCustomizations(host?.packageId ?? null);
  // objectstack#38150 — the packages the author can write, which the Studio
  // list's Source reads (`studioListSource.ts`). Setup's list asks nothing.
  const writablePackages = useWritablePackageIds(studioList);
  const pairId = React.useMemo(() => {
    if (!host?.packageId) return null;
    const pair = customizationPackageId(host.packageId);
    return pair.ok ? pair.value : null;
  }, [host?.packageId]);
  // objectstack#27356 — under Setup the header names the page as the sidebar
  // entry that opens it does ("Positions"); the type's label otherwise.
  const { app } = useExpressionContext();
  const location = useLocation();
  const { t: navT, language } = useObjectTranslation();
  // objectui#12183 — under a wall the security catalog is the platform
  // operator's: the server refuses this caller every write of the type,
  // whatever it holds (`catalog-scope.ts`). Not keyed on the scope: the server's
  // verdict has none, and the package door is refused the same way.
  const walled = useWalledCatalogReadOnly(type);
  const activation = envScope && hasCatalogActivation(type);
  // The activation ledger's answer for the switch column, with the names the
  // door refuses to switch (`catalog-activation.ts`). `null` while unread,
  // `'error'` when the read was refused or failed, with the server's words for
  // why (objectui#13091) beside it.
  const [ledger, setLedger] = React.useState<CatalogLedger | 'error' | null>(null);
  const [ledgerRefusal, setLedgerRefusal] = React.useState<string | null>(null);
  const [switching, setSwitching] = React.useState<string | null>(null);
  const [switchError, setSwitchError] = React.useState<string | null>(null);
  // objectui#13338 — switching a permission set or a position OFF asks first,
  // naming how many users lose the access: the holder count, read from the
  // server when the confirm opens (`catalog-holders.ts`). Switching on asks
  // nothing. `holders` is `null` while the count is read.
  const [pendingOff, setPendingOff] = React.useState<PendingDeactivation | null>(null);
  // objectstack#32537 — a switch the door refused by name, naming the holders,
  // waiting on the administrator's pick; with the state it asked for.
  const [pendingPick, setPendingPick] = React.useState<(PendingHolderPick & { enabled: boolean }) | null>(null);
  const adapter = useAdapter();
  const locale = useMetadataLocale();
  // objectui#12982 — a declaration-only catalog (declared sharing rules): the
  // environment scope lists declarations read-only, and the items an
  // environment authors are records of this object, edited on its own page.
  const authoredObject = envScope ? declarationOnlyAuthoredObject(type) : undefined;
  // Clone creates a record of the authored object, so it reads that write's
  // row of the affordance-to-grant map (`resolveAffordance` in
  // `@object-ui/core`), asked of the object with its schema as the server
  // serves it — that one object, read by name through `readObjectScope`, not
  // the whole object registry (objectui#12811). A caller without the create
  // grant is offered no Clone; the server decides the write either way.
  const perms = usePermissions();
  const metadataStore = useMetadata();
  // Read through a ref when the confirm opens: the store's context value is
  // rebuilt whenever any cached type settles (AGENTS.md #10).
  const metadataStoreRef = React.useRef(metadataStore);
  React.useEffect(() => {
    metadataStoreRef.current = metadataStore;
  });
  const authoredScope =
    authoredObject && metadataStore.readObjectScope
      ? metadataStore.readObjectScope({ names: [authoredObject] })
      : null;
  const canClone =
    !!authoredObject &&
    resolveAffordance('declarationClone', {
      objectSchema: ((authoredScope?.objects ?? []).find(
        (o) => (o as { name?: unknown } | null)?.name === authoredObject,
      ) ?? null) as SchemaLike | null,
      objectName: authoredObject,
      perms,
    }).allowed;
  const CloneDialog = authoredObject && canClone ? DECLARATION_CLONE_DIALOGS[type] : undefined;
  const [cloning, setCloning] = React.useState<Record<string, unknown> | null>(null);
  // objectstack#36905 — "New similar" on a read-only base's permission sets in
  // Studio's area, where the Access pillar's rail offered it before: the clone
  // door picks the package, and the copy opens at its own address.
  const [newSimilarFrom, setNewSimilarFrom] = React.useState<{ name: string; sourcePackage?: string } | null>(null);

  // Setup's list is scoped to a single *project* package at a time: anything
  // not tagged `system`/`cloud` (a missing scope counts as project). System
  // metadata therefore never leaks: the scope selector never offers a
  // system package and an unscoped view is not allowed.
  // objectstack#43259 — Studio's area supplies the package and the environment
  // scope needs none, so neither reads the packages: `null` for good there.
  const projectPackages = useProjectPackages(!host && !envScope);

  // Resolve the CURRENT APP's package so the list defaults to the scope the
  // admin is actually working in (e.g. opening Pages from the Showcase app
  // shows that app's pages, not an alphabetically-first empty template). The
  // route segment may be the app `name` or its package id, so match both.
  const [appPackage, setAppPackage] = React.useState<string | null>(null);
  React.useEffect(() => {
    let cancelled = false;
    if (!appName) { setAppPackage(null); return; }
    (async () => {
      try {
        const apps = await client.list<any>('app');
        if (cancelled) return;
        const match = (apps ?? [])
          .map((raw) => (raw && typeof raw === 'object' && 'item' in raw ? (raw as any).item : raw))
          .find((a: any) => a?.name === appName || a?._packageId === appName);
        setAppPackage((match as any)?._packageId ?? null);
      } catch {
        if (!cancelled) setAppPackage(null);
      }
    })();
    return () => { cancelled = true; };
  }, [client, appName]);

  // Resolve the package Setup's list would scope to from the URL, validated
  // against the project package set. `null` while packages are still loading
  // (fail closed).
  const urlPackage = searchParams.get('package');
  const pickedPackage = React.useMemo(() => {
    if (!projectPackages) return null;
    if (urlPackage && projectPackages.some((p) => p.id === urlPackage)) return urlPackage;
    if (projectPackages.length === 0) return null;
    // No valid URL package: prefer the CURRENT APP's package (the scope the
    // admin is working in) when it's a valid project package — this is what
    // makes "Pages" in the Showcase app default to Showcase's pages.
    if (appPackage && projectPackages.some((p) => p.id === appPackage)) return appPackage;
    // Otherwise prefer the project package that actually OWNS rows of this
    // metadata type, so the list never opens empty on an alphabetically-first
    // package that happens to own none. Falls back to the first package.
    const counts = new Map<string, number>();
    for (const row of items) {
      const pkg = (row.item as any)?._packageId;
      if (pkg && pkg !== 'sys_metadata') counts.set(pkg, (counts.get(pkg) ?? 0) + 1);
    }
    let best: string | null = null;
    let bestN = 0;
    for (const p of projectPackages) {
      const n = counts.get(p.id) ?? 0;
      if (n > bestN) { best = p.id; bestN = n; }
    }
    return best ?? projectPackages[0]?.id ?? null;
  }, [projectPackages, urlPackage, items, appPackage]);
  // The package the list is scoped to: the area's own, none on the
  // cross-package leg, else the pick above.
  const activePackage = host?.packageId ? host.packageId : allLeg ? null : pickedPackage;

  // Repair `?package=` so the sidebar selector, deep-links and create/edit
  // navigation all agree on the active scope. Runs once packages resolve
  // and the URL holds no valid project package.
  React.useEffect(() => {
    // The environment scope lists every package's items: no package to repair.
    if (envScope) return;
    // The area's package is its route's; its cross-package leg has none.
    if (host) return;
    if (!projectPackages || projectPackages.length === 0) return;
    if (urlPackage && projectPackages.some((p) => p.id === urlPackage)) return;
    // If the current app's package is known we can repair immediately; otherwise
    // wait for rows so `activePackage` can resolve to the package that owns this
    // type (repairing to the alphabetical-first package before then would lock
    // the list onto an empty scope).
    const appPkgValid = !!(appPackage && projectPackages.some((p) => p.id === appPackage));
    if (!appPkgValid && items.length === 0) return;
    if (!activePackage) return;
    const next = new URLSearchParams(searchParams);
    next.set('package', activePackage);
    // objectstack#38149 — the repair marks its own write: a package it wrote
    // from a heuristic pick is not one the person named, so a create still asks.
    setSearchParams(next, { replace: true, state: { [PACKAGE_PICKED_STATE]: activePackage } });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectPackages, urlPackage, items, activePackage, appPackage, host]);

  // Carry the active package into create/edit navigation as `?package=` so
  // the editor binds newly-saved rows to that software package.
  const pkgSuffix = envScope
    ? `?${ENVIRONMENT_SCOPE_QUERY}`
    : activePackage
      ? `?package=${encodeURIComponent(activePackage)}`
      : '';

  // objectstack#38149 (ADR-0070 D3, ADR-0084's amendment of 2026-11-26) — a
  // create that names no package asks the person to pick one or create one
  // (`PackageCreateAsk.tsx`), and writes nothing until they answer. A package
  // is NAMED by the area's route, or by a `?package=` the person put in the
  // address (a link that names it, or a choice in the scope selector). The
  // heuristic pick — the current app's package, the package owning the most
  // rows of the type, the first — and the address the repair above wrote from
  // it are not named: the ask pre-selects that pick instead. `false` under
  // the area and in the environment scope, which read no packages.
  const { ask: askPackage, dialog: packageAskDialog } = usePackageCreateAsk();
  const pickedState = (routeLocation.state as Record<string, unknown> | null | undefined)?.[PACKAGE_PICKED_STATE];
  const packageNamed =
    !!urlPackage && !!projectPackages?.some((p) => p.id === urlPackage) && pickedState !== urlPackage;
  // Packages load only for the package scope; the environment scope and the
  // area never wait on them. New waits with them (objectstack#38149).
  const packagesPending = !envScope && !host && projectPackages === null;
  // objectstack#36897 — in the Studio area an object or a flow is created in
  // the list's own dialog (`MetadataListCreateDialog`), and on a read-only
  // base every create lands in the base's `.custom` pair (ADR-0146 D3) — where
  // the area opens one there (`host.pairCreate`; none where the ensure door
  // refuses this caller, as on the pillars).
  const createInPair = !!host?.readOnly && host.pairCreate === true;
  const createInDialog = !!host?.packageId && LIST_CREATE_DIALOG_TYPES.includes(type);
  const [createOpen, setCreateOpen] = React.useState(false);
  const handleCreate = React.useCallback(async () => {
    if (createInDialog) {
      setCreateOpen(true);
      return;
    }
    // The Studio area creates into its own package.
    if (host?.packageId) {
      navigate(`./new${pkgSuffix}`);
      return;
    }
    // Setup's catalog (positions and permission sets, decisions Q-a of topic
    // objectstack#37424): the create opens in the environment scope, which
    // binds no package, and the editor's Save asks for one, once. An answer
    // asked here would not survive: Studio's area drops `?package=` under the
    // environment scope (`areaLocationRedirect`), so Save asked a second time.
    if (envScope) {
      navigate(`./new?${ENVIRONMENT_SCOPE_QUERY}`);
      return;
    }
    if (packagesPending) return;
    // Setup's list, scoped to a package the person named.
    if (!allLeg && packageNamed && activePackage) {
      navigate(`./new?package=${encodeURIComponent(activePackage)}`);
      return;
    }
    // The cross-package leg, and a Setup list on a heuristic pick: ask. The
    // leg lists across packages, so nothing is pre-selected there; a Setup
    // list offers its heuristic pick.
    const chosen = await askPackage({
      preselect: allLeg ? null : pickedPackage,
      typeLabel: translateMetadataType(type, locale, entry?.label ?? type),
      type,
    });
    if (!chosen) return;
    navigate(`./new?package=${encodeURIComponent(chosen)}`);
  }, [activePackage, pickedPackage, pkgSuffix, navigate, envScope, host?.packageId, allLeg, createInDialog, packagesPending, packageNamed, askPackage, type, locale, entry?.label]);

  // objectui#7611 — the activation state the switch column shows. Re-read on
  // the list's own refresh, never on an unrelated render. The anchors arrive
  // with the states, so no anchor is ever drawn as a live switch.
  React.useEffect(() => {
    if (!activation) {
      setLedger(null);
      setLedgerRefusal(null);
      return;
    }
    const controller = new AbortController();
    Promise.all([readCatalogLedger(type, controller.signal), audienceAnchorsOf(type)])
      .then(([read, anchors]) => {
        if (controller.signal.aborted) return;
        setLedger({ states: read.states, permissionRows: read.permissionRows, anchors });
        setLedgerRefusal(null);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setLedger('error');
        setLedgerRefusal(err instanceof Error ? err.message : String(err));
      });
    return () => controller.abort();
  }, [activation, type, refreshKey]);

  // objectstack#44482 — the type now on screen, read when a switch answers: an
  // answer for another type opens nothing, and writes no state, in its list.
  const typeRef = React.useRef(type);
  React.useLayoutEffect(() => {
    typeRef.current = type;
  }, [type]);
  const recordSwitched = React.useCallback(
    (itemName: string, now: boolean, holding?: PermissionSetHolding) => {
      if (typeRef.current !== type) return;
      setLedger((prev) => (!prev || prev === 'error' ? prev : ledgerAfterSwitch(prev, itemName, now, holding)));
    },
    [type],
  );

  // The item's label for the confirm and the toast, read through a ref so the
  // callbacks below do not re-key on every list load. objectstack#32774 — the
  // label of the holder switched, where the page lists more than one holder of
  // the name: ⛔ never the first row of the name, which can be another holder's.
  const itemsRef = React.useRef<ItemRow[]>([]);
  const labelOf = React.useCallback((itemName: string, holding?: PermissionSetHolding): string => {
    const row = itemsRef.current.find(
      (r) =>
        String(r.item.name ?? '') === itemName &&
        (!holding || holding.holders.length <= 1 || servedHolderOf(r.item) === holding.packageId),
    );
    const label = row?.item.label;
    return typeof label === 'string' && label ? label : itemName;
  }, []);

  // The switch last sent: only its own answer ends the busy state.
  const switchSentRef = React.useRef(0);
  const writeActive = React.useCallback(
    async (itemName: string, enabled: boolean, holding?: PermissionSetHolding) => {
      const sent = ++switchSentRef.current;
      // Read before the answer: by then the rows can be another type's.
      const label = labelOf(itemName, holding);
      setSwitching(switchKeyOf(itemName, holding));
      setSwitchError(null);
      try {
        const now = await writeCatalogActivation(type, itemName, !enabled, holdingPackage(holding));
        recordSwitched(itemName, now, holding);
        // objectui#13338 — a toast confirms the change either way.
        if (countsCatalogHolders(type)) {
          toast.success(
            tFormat(now ? 'engine.catalog.active.switchedOn' : 'engine.catalog.active.switchedOff', locale, {
              name: label,
            }),
          );
        }
      } catch (err: any) {
        const message = err?.message ?? String(err);
        if (typeRef.current !== type) {
          // Its list is gone, so the refusal is said in a toast, naming the item.
          toast.error(tFormat('engine.catalog.active.failed', locale, { message }), { description: label });
        } else if (err instanceof PermissionSetHolderConflict) {
          setPendingPick({ name: itemName, label, conflict: err, enabled });
        } else {
          setSwitchError(message);
        }
      } finally {
        if (switchSentRef.current === sent) setSwitching(null);
      }
    },
    [type, recordSwitched, locale, labelOf],
  );

  // objectstack#32537 — the administrator picked a holder the door named: the
  // write is sent again for that holder. ⛔ Nothing is picked here.
  const pickHolder = React.useCallback(
    (candidate: PermissionSetHolderCandidate) => {
      if (!pendingPick) return;
      setPendingPick(null);
      void writeActive(pendingPick.name, pendingPick.enabled, holdingFromPick(pendingPick.conflict, candidate));
    },
    [pendingPick, writeActive],
  );

  // The holder-count read of the confirm now open; a newer open (or a close)
  // makes an older answer stale.
  const holderReadRef = React.useRef(0);
  const toggleActive = React.useCallback(
    (itemName: string, enabled: boolean, holding?: PermissionSetHolding) => {
      if (!enabled || !countsCatalogHolders(type)) {
        void writeActive(itemName, enabled, holding);
        return;
      }
      const read = ++holderReadRef.current;
      setPendingOff({ name: itemName, label: labelOf(itemName, holding), holders: null, holding });
      readCatalogHolderCount(adapter, metadataStoreRef.current, type, itemName, holding)
        .then((holders) => {
          if (holderReadRef.current !== read) return;
          setPendingOff((prev) => (prev && prev.name === itemName ? { ...prev, holders } : prev));
        })
        .catch((err: unknown) => {
          if (holderReadRef.current !== read) return;
          const error = err instanceof Error ? err.message : String(err);
          setPendingOff((prev) => (prev && prev.name === itemName ? { ...prev, holders: { error } } : prev));
        });
    },
    [type, adapter, writeActive, labelOf],
  );
  const closeConfirm = React.useCallback(() => {
    holderReadRef.current++;
    setPendingOff(null);
  }, []);

  // objectstack#44482 — one instance draws every type's list. When another list
  // is asked for, the former one leaves in the same render, before the new
  // read: its rows, its error, and the switch it was asking about, which would
  // otherwise be written to the new type. A re-read of the same list keeps all.
  const listKey = `${type}?${listInclude ?? ''}`;
  const [shownListKey, setShownListKey] = React.useState(listKey);
  if (shownListKey !== listKey) {
    setShownListKey(listKey);
    setItems([]);
    setReading(true);
    setQuiet(false);
    setError(null);
    setSwitching(null);
    setSwitchError(null);
    setPendingOff(null);
    setPendingPick(null);
  }
  React.useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  React.useEffect(() => {
    let cancelled = false;
    setReading(true);
    setError(null);
    (async () => {
      try {
        const list = await client.list<any>(type, listInclude ? { include: listInclude } : undefined);
        if (cancelled) return;
        const rows: ItemRow[] = (list ?? []).map((raw) => {
          const item = (raw && typeof raw === 'object' && 'item' in raw ? raw.item : raw) ?? {};
          // _diagnostics may live on the unwrapped item (default) or on the
          // outer envelope when callers reshape rows; check both.
          const diagnostics =
            (item as any)?._diagnostics ?? (raw as any)?._diagnostics ?? undefined;
          return {
            raw,
            item,
            source: classifyProvenance(item, raw?.source),
            diagnostics,
          };
        });
        setItems(rows);
        setReading(false);
        setQuiet(false);
      } catch (err: any) {
        if (!cancelled) {
          setError(err?.message ?? String(err));
          setReading(false);
          setQuiet(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [client, type, refreshKey, listInclude]);
  // The list reads again on the metadata-refresh pulse: after a publish
  // (objectstack#45027), and after a read that failed (objectstack#44285).
  useListRefreshPulse(() => {
    setQuiet(!loading && error === null);
    setRefreshKey((k) => k + 1);
  });
  // objectstack#36898 — each item's change time and its pending-draft mark.
  const changedAt = useListChangedAt(client, type, listInclude ? { include: listInclude } : undefined, refreshKey);
  const drafts = useListDraftMarks(client, type, refreshKey);
  // objectstack#47294 — and a row for each item that has only its draft.
  const itemKey = config.primaryKey ?? 'name';
  const itemMemberField = config.bundleMemberField;
  const rows = React.useMemo<ItemRow[]>(() => {
    if (loading || error !== null) return items;
    const only = drafts.unlisted(
      items.map(({ item }) => ({
        name: String(item[itemKey] ?? ''),
        packageId: item._packageId as string | undefined,
        member: bundleMemberOf(item, itemMemberField) || undefined,
      })),
    );
    if (only.length === 0) return items;
    return [
      ...items,
      ...only.map((draft): ItemRow => {
        const item = unlistedDraftItem(draft, itemKey, itemMemberField);
        return { raw: item, item, source: 'runtime', diagnostics: draft.diagnostics as ItemRow['diagnostics'], unpublished: draft };
      }),
    ];
  }, [items, drafts, loading, error, itemKey, itemMemberField]);
  const changedAtOf = (row: ItemRow): string | undefined =>
    row.unpublished ? row.unpublished.updatedAt : changedAt?.[String(row.item[itemKey] ?? '')];

  const searchableFields = config.searchableFields ?? ['name', 'label', 'description'];
  // Structural scope — every row this package could ever show for this
  // type, before the user's search box / source dropdown narrow it. Header
  // counts, the source filter, and the empty-state copy all key off this so
  // a package with zero items of a type reads as "暂无…条目", not "no match
  // for an (empty) query" just because *other* packages own rows of the
  // same type (server list() is not package-scoped; we scope client-side).
  //
  // The per-type hide hook (e.g. `view` drops the bare aggregated container
  // the framework keeps for runtime dual-read) applies first. objectui#7611 —
  // the environment scope is the whole registry list, and so is the area's
  // cross-package leg (objectstack#29566). Otherwise the project-package scope
  // is mandatory: nothing until a concrete package is active, then only rows
  // tagged with it — under the area, with its pair's (ADR-0146 D3).
  // `scopeListRows` is shared with the detail's ‹ › order.
  const scopedItems = React.useMemo(
    () => scopeListRows(rows, { type, listFilter: config.listFilter, unscoped: envScope || allLeg, activePackage, pairId }),
    [rows, type, activePackage, config, envScope, allLeg, pairId],
  );

  // objectstack#32537 (ADR-0150 D4) — a permission set is identified by
  // `(package, name)`. Where the environment-scope list serves more than one
  // holder of a name, each row's switch reads and writes its own holder's set;
  // a name with one holder passes none, so its row is read and written by the
  // name, as before.
  const holdersByName = React.useMemo(() => {
    const out = new Map<string, PermissionSetHolder[]>();
    if (!activation || type !== 'permission') return out;
    const listed = items.map((row) => row.item);
    for (const row of items) {
      const name = row.item.name;
      if (typeof name === 'string' && name && !out.has(name)) out.set(name, holdersOfName(listed, name));
    }
    return out;
  }, [activation, type, items]);
  const holdingOfRow = React.useCallback(
    (row: ItemRow): PermissionSetHolding | undefined => {
      const holders = holdersByName.get(String(row.item.name ?? ''));
      return holders && holders.length > 1 ? { packageId: servedHolderOf(row.item), holders } : undefined;
    },
    [holdersByName],
  );

  // The customization mark of each row, from the base's served read only.
  const markPrimaryKey = config.primaryKey ?? 'name';
  const markMemberField = config.bundleMemberField;
  const markOf = React.useCallback(
    (row: ItemRow): CustomizationMarkKind | null => {
      if (customizations.status !== 'read') return null;
      return customizationMarkOf(
        {
          type,
          name: String(row.item[markPrimaryKey] ?? ''),
          member: bundleMemberOf(row.item, markMemberField),
          packageId: (row.item as { _packageId?: string })._packageId,
        },
        customizations.index,
      );
    },
    [customizations, markPrimaryKey, markMemberField, type],
  );
  const markedCount = React.useMemo(
    () => scopedItems.filter((row) => markOf(row) !== null).length,
    [scopedItems, markOf],
  );
  // The filter is offered once the read has answered and the base has a
  // customization to show; a base with no pair is unchanged.
  const showCustomizedFilter =
    customizations.status === 'read' && (markedCount > 0 || customizationTotal(customizations.read) > 0);
  const filteringCustomized = onlyCustomized && showCustomizedFilter;
  // objectstack#37918 — what the Studio list's Source says of a row
  // (`studioListSource.ts`): its mark first, then whether its package is one
  // the author can write (objectstack#38150), then its provenance. Its source
  // filter's "modified and new" and "system-shipped" are this, so "only
  // customizations" is folded into it there and not offered beside it.
  const studioKindOf = React.useCallback(
    (row: ItemRow): StudioSourceKind =>
      studioSourceKind(row.source, markOf(row), isWritablePackageItem(row.item, writablePackages)),
    [markOf, writablePackages],
  );
  const sourceOf = React.useCallback(
    (row: ItemRow): 'artifact' | 'runtime' => (studioList ? studioListSource(studioKindOf(row)) : row.source),
    [studioList, studioKindOf],
  );

  // User-driven filters and the sort on top of scope (objectstack#36896): the
  // one implementation the detail's ‹ › order reads too (`metadataListState.ts`).
  const rowReader: ListRowReader<ItemRow> = {
    name: (row) => String(row.item[config.primaryKey ?? 'name'] ?? ''),
    changedAt: changedAtOf,
    label: (row) => (typeof row.item.label === 'string' ? row.item.label : undefined),
    matches: (row, q) => matchesQuery(row.item, q, searchableFields),
    source: sourceOf,
    ...(looseOffered ? { loose: (row: ItemRow) => !row.unpublished && isLooseRow(row.item) } : {}),
    ...(showCustomizedFilter && !studioList ? { customized: (row: ItemRow) => markOf(row) !== null } : {}),
    // objectstack#37359 — a type whose rows name the object they serve is
    // narrowed to one object by `?targetObject=` (the import wizard's Manage).
    ...(TARGET_OBJECT_TYPES.has(type)
      ? { targetObject: (row: ItemRow) => (typeof row.item.targetObject === 'string' ? row.item.targetObject : undefined) }
      : {}),
    // Only a KNOWN state filters: while the ledger is unread or unreadable, no
    // item is either active or inactive to this filter.
    ...(activation
      ? {
          active: (row: ItemRow) =>
            !ledger || ledger === 'error'
              ? null
              : isCatalogHolderActive(ledger, String(row.item.name ?? ''), holdingOfRow(row)),
        }
      : {}),
  };
  const filtered = applyListState(scopedItems, listState, rowReader, locale);
  // "Nothing here" is said once the drafts are read too (objectstack#47294).
  const draftsAwaited = !loading && !packagesPending && error === null && scopedItems.length === 0 && !drafts.settled;
  // objectstack#37359 — the object the list is narrowed to, shown as a chip
  // whose × shows every object again.
  const narrowedObject = rowReader.targetObject ? listState.targetObject : undefined;
  const targetObjectChip = narrowedObject ? (
    <Button
      size="sm"
      variant="secondary"
      className="h-8 gap-1.5 rounded-full px-3 text-xs"
      onClick={() => updateListState({ targetObject: undefined })}
      aria-label={tFormat('engine.list.targetObject.clear', locale, { object: narrowedObject })}
      data-testid="metadata-list-target-object"
    >
      {tFormat('engine.list.targetObject', locale, { object: narrowedObject })}
      <X className="h-3 w-3" aria-hidden="true" />
    </Button>
  ) : null;
  // The list context every row link carries to its detail (decision 10).
  const listContext = listContextQuery(listState);

  // Compute source + invalid counts for filter / header stats.
  const sourceCounts = React.useMemo(() => {
    const c = { all: scopedItems.length, artifact: 0, runtime: 0, loose: 0 };
    for (const r of scopedItems) {
      c[sourceOf(r)]++;
      if (!r.unpublished && isLooseRow(r.item)) c.loose++;
    }
    return c;
  }, [scopedItems, sourceOf]);

  const invalidCount = React.useMemo(
    () => scopedItems.filter((r) => r.diagnostics && r.diagnostics.valid === false).length,
    [scopedItems],
  );

  // Items with warnings but no errors — softer, advisory tier. We
  // count rows (not warning instances) for consistency with `invalid`.
  const warnOnlyCount = React.useMemo(
    () =>
      scopedItems.filter(
        (r) =>
          r.diagnostics &&
          r.diagnostics.valid !== false &&
          (r.diagnostics.warnings?.length ?? 0) > 0,
      ).length,
    [scopedItems],
  );

  // objectstack#36860 — the served list layout first, then the console's own
  // columns, then the default (`servedListColumns.tsx` states the precedence).
  const primaryKey = config.primaryKey ?? 'name';
  const columns = withBundleMemberColumn(
    withExtraColumns(
      servedListColumns(entry?.list, entry?.schema, config.listCells)
        ?? config.listColumns
        ?? defaultColumns(primaryKey),
      config.listExtraColumns,
      primaryKey,
    ),
    config.bundleMemberField,
  );
  const typeLabel = translateMetadataType(type, locale, entry?.label ?? type);
  const setupTitle =
    (inSetup && navEntryTitle(metadataStore.apps, app, `/apps/${appName}`, location.pathname, location.search, navT, language)) || typeLabel;
  // objectstack#27356 — under Setup the label leads the identity cell, with the
  // API name beneath it, in place of a separate Label column.
  // objectstack#37918 (decision 7) — the same in the Studio list, whose object
  // list draws no plural label column either.
  const listColumns = studioList && type === 'object' ? columns.filter((c) => c.key !== 'pluralLabel') : columns;
  const labelColumn =
    (inSetup || studioList) && listColumns[0]?.key === primaryKey ? listColumns.find((c) => c.key === 'label') : undefined;
  const shownColumns = labelColumn ? listColumns.filter((c) => c !== labelColumn) : listColumns;
  // The type offers SOME runtime write channel (the editors' type tier), and —
  // in the environment scope — the caller holds the capability the metadata
  // door requires. The server refuses either way; this is the half that says
  // so before the click (objectui#7611, the #22621 → A parity gate).
  // objectstack-ai/objectstack#41230 — and in Studio's package scope too: the
  // author answer there is Studio's entry set (`useCanAuthorMetadata`), so a
  // `studio.access`-only reader is offered no New the door refuses.
  const typeWritable = !!(entry?.allowEnvironmentOverlay || entry?.allowRuntimeCreate);
  const authorAsked = envScope || studioList;
  // A declaration-only catalog is never authored here: its items are created
  // on the authored object's page.
  // objectstack#40333 — a package that serves `admittedTypes` (the
  // organization customization package) offers no create of another type:
  // its type gate would refuse the save.
  const typeAdmitted = !host?.admittedTypes || host.admittedTypes.includes(type);
  const writesHere =
    typeWritable && !walled && (!authorAsked || canAuthor) && !authoredObject && (!host?.readOnly || createInPair) && typeAdmitted;
  // objectstack#43585 — an extension is made on the page of the item it
  // extends: whoever New would be offered to reads where, in its place.
  const madeOnExtendedItem = isMadeOnExtendedItem(type);
  const extensionDoor = writesHere && madeOnExtendedItem ? <ExtensionDoorHint type={type} locale={locale} /> : null;
  const canCreateHere = writesHere && !madeOnExtendedItem;
  // objectstack#36907 — in the Studio area a dashboard's New opens an app's
  // design mode (its 「Add menu item」 picker, so the dashboard hangs in a
  // menu): offered only where an app opens, never on a phone, and with no app
  // the list says why instead.
  const dashboardNew = useStudioDashboardNew(
    canCreateHere && type === 'dashboard' && host?.packageId ? host.packageId : null,
  );
  // objectstack#43141 — where the plan has no customer agents the upgrade
  // entry stands where New would, for whoever New would be offered to.
  const planWithheld = isTypeWithheldByPlan(type);
  const canCreate = canCreateHere && !planWithheld && (dashboardNew === 'off' || dashboardNew === 'offered');
  const paidChip = planWithheld ? <PaidFeatureChip locale={locale} /> : null;
  // The wall is the gate to NAME only where the type would otherwise admit a
  // write: a type with no runtime write channel is read-only for the operator
  // too, and its page says nothing about the wall.
  const walledDeciding = walled && typeWritable;
  // Localise a console column's header through `engine.list.col.<key>`. A
  // served header is already in the reader's locale and is shown as served.
  const localizeColumnLabel = (col: { key: string; label: string; labelLocalized?: boolean }) => {
    if (col.labelLocalized) return col.label;
    const tryKey = `engine.list.col.${col.key}`;
    const translated = t(tryKey, locale);
    return translated === tryKey ? col.label : translated;
  };

  const refresh = () => {
    setQuiet(false);
    setRefreshKey((k) => k + 1);
  };

  // objectstack#38150 — under "Loose", a person who may author selects rows
  // and moves them: the picker (#38149's ask, nothing pre-selected), then the
  // confirm step, which reads the door's dry run (`LooseMoveDialog`).
  const looseSelecting = looseOffered && sourceFilter === 'loose' && canAuthor && !walled;
  const looseItemOf = React.useCallback(
    (row: ItemRow): LooseItem => {
      const member = bundleMemberOf(row.item, config.bundleMemberField);
      return { type, name: String(row.item[primaryKey] ?? ''), ...(member ? { member } : {}) };
    },
    [type, primaryKey, config.bundleMemberField],
  );
  // A selection belongs to one type's loose list; leaving it drops it.
  React.useEffect(() => {
    setLooseSelected(new Map());
  }, [type, looseSelecting]);
  const looseRows = looseSelecting ? filtered : [];
  const looseAllSelected = looseRows.length > 0 && looseRows.every((row) => looseSelected.has(looseItemKey(looseItemOf(row))));
  const looseSomeSelected = !looseAllSelected && looseRows.some((row) => looseSelected.has(looseItemKey(looseItemOf(row))));
  const toggleLoose = (item: LooseItem, on: boolean) => {
    setLooseSelected((prev) => {
      const next = new Map(prev);
      if (on) next.set(looseItemKey(item), item);
      else next.delete(looseItemKey(item));
      return next;
    });
  };
  const toggleAllLoose = (on: boolean) => {
    setLooseSelected((prev) => {
      const next = new Map(prev);
      for (const row of looseRows) {
        const item = looseItemOf(row);
        if (on) next.set(looseItemKey(item), item);
        else next.delete(looseItemKey(item));
      }
      return next;
    });
  };
  const startLooseMove = async () => {
    const items = [...looseSelected.values()];
    if (items.length === 0) return;
    // objectstack#40333 — the move-in door refuses an item of a type the
    // target does not take, so the ask judges the list's type too.
    const target = await askPackage({
      preselect: null,
      title: tFormat('engine.looseMove.pick.title', locale, { count: items.length }),
      description: t('engine.looseMove.pick.description', locale),
      type,
    });
    if (!target) return;
    // The confirm names the package as the ask listed it (the list read is the
    // ask's own, already held); its id when the name cannot be read.
    const label = await fetchPackageSummaries().then(
      (entries) => entries.find((p) => p.id === target)?.name ?? target,
      () => target,
    );
    setLooseMove({ target: { id: target, label }, items });
  };
  // objectstack#36896 — × / Back from a detail lands where the list was: the
  // position is kept per list address and restored once the rows are drawn.
  const scrollAnchorRef = useListScrollRestore<HTMLDivElement>(
    `${routeLocation.pathname}?${search}`,
    !loading && filtered.length > 0,
  );
  // What an empty list says under its title. objectstack#36907 — a dashboard
  // list whose New is withheld never falls through to the read-only hint: the
  // package is writable. While its apps are read it says nothing yet; on a
  // phone it says where a dashboard is made; with no app, why there is no New.
  const emptyHint: React.ReactNode = planWithheld
    ? agentPlanListSentence(locale)
    : (extensionDoor ?? config.emptyStateHint ??
      (canCreate
        // The hint names the button as it reads: Studio's says what it makes.
        ? tFormat(studioList ? 'engine.list.createNamedHint' : 'engine.list.createHint', locale, { type: typeLabel })
        : dashboardNew === 'no-app'
          ? t('engine.list.dashboardNewNoApp', locale)
          : dashboardNew === 'phone'
            ? t('engine.list.dashboardNewWiderScreen', locale)
            : dashboardNew === 'pending'
              ? null
              // Only a type with no runtime write channel is the apps' alone: a
              // read-only package, or a reader who may not author, says just that.
              : t(typeWritable ? 'engine.list.readOnlyHint' : 'engine.list.comesWithAppsHint', locale)));
  // objectstack#37918 (decision 8 of epic objectstack#37424) — on a read-only
  // base, New is offered because the item goes to the base's `.custom` pair
  // (ADR-0146 D3), and its tooltip says so: the package is read-only, the new
  // item lands in the pair. Not disabled, and no banner over the list.
  const pairCreateHint =
    createInPair && host?.packageId && pairId
      ? tFormat('engine.list.createInPairHint', locale, {
          package: customizations.status === 'read' && customizations.baseName ? customizations.baseName : host.packageId,
          pair: pairId,
          type: typeLabel,
        })
      : null;
  const studioNewButton = (
    <Button
      size="sm"
      onClick={() => void handleCreate()}
      disabled={packagesPending}
      data-testid="metadata-list-create"
      aria-describedby={pairCreateHint ? 'metadata-list-create-pair-hint' : undefined}
    >
      <Plus className="h-4 w-4 me-1" />
      {tFormat('engine.list.createNamed', locale, { type: typeLabel })}
    </Button>
  );
  const newButton = !studioList ? (
    <Button
      size="sm"
      variant={config.createFields ? 'default' : 'outline'}
      onClick={() => void handleCreate()}
      disabled={packagesPending}
      data-testid="metadata-list-create"
      title={
        config.createFields
          ? tFormat('engine.list.createHint', locale, { type: typeLabel })
          : undefined
      }
    >
      <Plus className="h-4 w-4 me-1" />
      {t('engine.list.create', locale)}
    </Button>
  ) : pairCreateHint ? (
    <TooltipProvider delayDuration={200}>
      <Tooltip>
        <TooltipTrigger asChild>{studioNewButton}</TooltipTrigger>
        <TooltipContent side="bottom" className="max-w-xs text-xs">
          {pairCreateHint}
        </TooltipContent>
      </Tooltip>
      <span id="metadata-list-create-pair-hint" className="sr-only">
        {pairCreateHint}
      </span>
    </TooltipProvider>
  ) : (
    studioNewButton
  );
  const createButton = (canCreate && newButton) || (planWithheld && canCreateHere && scopedItems.length > 0 && (
    // On an empty list the one entry is the empty state's.
    <UpgradePlanButton locale={locale} />
  )) || (dashboardNew === 'no-app' && (
    <span role="note" className="max-w-xs text-xs text-muted-foreground" data-testid="metadata-list-create-unavailable">
      {t('engine.list.dashboardNewNoApp', locale)}
    </span>
  ));
  // Declarative type-level actions (GAP-1) scoped to the list toolbar.
  // Per-row (`record_row`) actions are not surfaced here yet — they need the
  // row's recordId from the grid.
  const typeActions = (
    <>
      <MetadataTypeActions entry={entry} location="list" onAfter={refresh} />
      {authoredObject && (
        <Button asChild size="sm" variant="outline" data-testid="catalog-authored-object-link">
          <Link to={`/apps/${encodeURIComponent(appName ?? 'setup')}/${authoredObject}`}>
            {t(`engine.catalog.declaredOnly.authoredLink.${type}`, locale)}
          </Link>
        </Button>
      )}
    </>
  );

  // objectstack#36897 — what each row of the table draws, by its row key:
  // `ObjectGrid` keeps a row's key and its column values only, so the item,
  // its package, lock and diagnostics are looked up here, never carried on
  // the grid's row.
  const rowInfos = new Map<string, MetadataRowInfo>();
  // objectstack#38150 — under "Loose" the table leads with the select column.
  const leadColumns = looseSelecting ? 1 : 0;
  const gridRowsAll = filtered.map((row, i) => {
    const info = metadataRowInfo(row, i);
    rowInfos.set(info.id, info);
    const values: Record<string, unknown> = { id: info.id };
    shownColumns.forEach((c, ci) => {
      values[metadataGridField(ci + leadColumns)] = gridValue(valueAtPath(row.item, c.key));
    });
    return values;
  });
  const rowInfoOf = (rec: unknown): MetadataRowInfo | undefined =>
    rowInfos.get(String((rec as { id?: unknown } | null)?.id ?? ''));
  function metadataRowInfo(row: ItemRow, i: number): MetadataRowInfo {
    const pk = config.primaryKey ?? 'name';
    const name = String(row.item[pk] ?? `(unnamed-${i})`);
    const holding = holdingOfRow(row);
    // ADR-0048 — link to this row's OWNING package so the editor resolves the
    // right item even in the unscoped "all" list where two packages may ship
    // the same name. Falls back to the workspace suffix for runtime/overlay-only
    // rows (no real package, or the `sys_metadata` rehydration sentinel). The
    // environment scope keeps its own scope instead: the editor reads the name
    // as a caller with no package does (ADR-0150 D5, `holdingOfRead`).
    const rowPkg = (row.item as { _packageId?: string })._packageId;
    // objectstack#44452 — a platform object opens in the package that lists it.
    const editSuffix = envScope || isPlatformObjectOfPackage(activePackage, type, row.item.name)
      ? pkgSuffix
      : rowPkg && rowPkg !== 'sys_metadata'
        ? `?package=${encodeURIComponent(rowPkg)}`
        : pkgSuffix;
    // objectstack#26649 — two members of one name are two rows; each opens its
    // OWN member. objectstack#36896 (decision 10) — and the list's filters and
    // sort ride along, for the detail's ‹ ›.
    const member = bundleMemberOf(row.item, config.bundleMemberField);
    const href = `./${encodeURIComponent(name)}${withQueryParam(
      withQueryParam(editSuffix, member ? `${BUNDLE_MEMBER_PARAM}=${encodeURIComponent(member)}` : ''),
      listContext,
    )}`;
    const invalid = row.diagnostics?.valid === false;
    const warnList = row.diagnostics?.warnings ?? [];
    return {
      id: `${i}:${name}`,
      row,
      name,
      holding,
      rowPkg,
      member: member || undefined,
      href,
      invalid,
      warnOnly: !invalid && warnList.length > 0,
    };
  }

  // The table's columns: the list's own, then the source (with the lock),
  // then the row's controls — the Active switch, Clone, or both in one cell —
  // pinned at its right edge (objectui#13091). One column, because the grid
  // holds one column at that edge.
  // On the base's own rows only: a row its pair adds is writable where it opens.
  const newSimilarRows = type === 'permission' && !!host?.packageId && host.readOnly === true && canAuthor && !walled;
  // objectstack#37918 (decision 7) — in the Studio list, "Modified at" and
  // "Source" are drawn only when the list's rows do not all say the same
  // thing there, and a column of numbers is right-aligned. Read off the
  // list's whole scope, before the search or the source filter, so a column
  // does not come and go while the reader types.
  const changedShownOf = (row: ItemRow): string => {
    const name = String(row.item[primaryKey] ?? '');
    const draft = drafts.markOf({
      name,
      packageId: (row.item as { _packageId?: string })._packageId,
      member: bundleMemberOf(row.item, config.bundleMemberField) || undefined,
    });
    return `${formatChangedAt(changedAtOf(row), locale) ?? ''}|${draft ?? ''}`;
  };
  // A never-published item says so in that column, so it is drawn for one.
  const showChangedColumn =
    !studioList || scopedItems.some((row) => row.unpublished) || new Set(scopedItems.map(changedShownOf)).size > 1;
  const showSourceColumn = !studioList || new Set(scopedItems.map(studioKindOf)).size > 1;
  const servedCountKeys = new Set(
    (entry?.list?.columns ?? []).filter((c) => c.type === 'count').map((c) => c.field),
  );
  const numericColumn = (key: string): boolean => {
    if (servedCountKeys.has(key)) return true;
    let seen = false;
    for (const row of scopedItems) {
      const value = valueAtPath(row.item, key);
      if (value == null) continue;
      if (typeof value !== 'number') return false;
      seen = true;
    }
    return seen;
  };
  const extensionTarget = Object.prototype.hasOwnProperty.call(EXTENSION_TARGET_TYPES, type) ? EXTENSION_TARGET_TYPES[type] : null;
  const gridColumns: MetadataGridColumn[] = [
    ...(looseSelecting ? [{ key: SELECT_COLUMN, label: t('engine.looseMove.col.select', locale), width: '64px' }] : []),
    ...shownColumns.map((c, ci) => ({
      key: c.key,
      // The Studio list heads its label-first column by the identity it
      // sorts by: "Name", or the type's own identity key (an extension's
      // "Object"). objectstack#42387 — another extension's identity is the
      // item it extends: headed by that item's type ("Picklist", "Position",
      // "Permission Set"), never an object_extension's "Object".
      label:
        ci === 0 && extensionTarget && c.key === primaryKey
          ? translateMetadataType(extensionTarget, locale)
          : studioList && ci === 0 && labelColumn
          ? c.key === 'name'
            ? t('engine.list.col.name', locale)
            : localizeColumnLabel(c)
          : localizeColumnLabel(ci === 0 && labelColumn ? labelColumn : c),
      width: c.width,
      ...(studioList && ci > 0 && numericColumn(c.key) ? { alignRight: true } : {}),
    })),
    // objectstack#36898 — the item's change time and its pending-draft mark.
    ...(showChangedColumn ? [{ key: CHANGED_COLUMN, label: t('engine.list.col.changedAt', locale) }] : []),
    ...(showSourceColumn ? [{ key: SOURCE_COLUMN, label: t('engine.list.col.source', locale) }] : []),
    ...(activation || CloneDialog || newSimilarRows
      ? [
          {
            key: CONTROLS_COLUMN,
            label: t(activation ? 'engine.catalog.col.active' : 'engine.list.col.actions', locale),
            pinnedRight: true,
          },
        ]
      : []),
  ];
  // A header sorts by what it reads: the first column drawn label-first is
  // headed (and sorted by) the label, otherwise by the API name. The Studio
  // list's Name column sorts by the API name, the list's default order, so an
  // untouched list shows its arrow there (objectstack#37918).
  const sortKeyOfColumn = (c: MetadataGridColumn): ListSortKey | undefined =>
    c.key === primaryKey
      ? labelColumn && !studioList
        ? 'label'
        : 'name'
      : c.key === 'label'
        ? 'label'
        : c.key === CHANGED_COLUMN
          ? 'changed'
          : undefined;
  const typeEntryLabel = entry?.label ?? type;
  const gridSchema = React.useMemo(
    () => metadataListGridSchema(type, gridColumns, sortKeyOfColumn, LIST_PAGE_SIZE),
    // Re-keyed on the columns' content, never on the array's identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [type, JSON.stringify(gridColumns), primaryKey, !!labelColumn, studioList],
  );
  const gridSource = React.useMemo(
    () => new MetadataListSource(gridRowsAll, metadataListObjectSchema(type, typeEntryLabel, gridColumns)),
    // The source answers the schema; the rows reach the grid as `data`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [type, JSON.stringify(gridColumns), typeEntryLabel],
  );
  const listPage = Number(searchParams.get(LIST_PAGE_PARAM) ?? '1');
  const gridPage = pageWindow(gridRowsAll, listPage, LIST_PAGE_SIZE);
  const setListPage = React.useCallback(
    (next: number) => {
      setSearchParams(
        (prev) => {
          const out = new URLSearchParams(prev);
          if (next <= 1) out.delete(LIST_PAGE_PARAM);
          else out.set(LIST_PAGE_PARAM, String(next));
          return out;
        },
        { replace: true, state: routeLocationStateRef.current },
      );
    },
    [setSearchParams],
  );

  const cellClass = inSetup || studioList ? 'align-middle' : 'align-top';
  const provenanceDesc = (row: ItemRow): string =>
    row.source === 'artifact'
      ? `${t('engine.list.source.artifactDesc', locale)}${row.item._packageId ? ` (${String(row.item._packageId)})` : ''}`
      : t('engine.list.source.runtimeDesc', locale);
  // The Studio list's Source badge says why, in the customization mark's words.
  const studioSourceTitle = (row: ItemRow): string => {
    const mark = markOf(row);
    if (mark && customizations.status === 'read') {
      return tFormat(`engine.customizationMark.${mark}Title`, locale, {
        baseName: customizations.baseName ?? '',
        pair: customizations.index.pairId,
      });
    }
    // objectstack#38150 — a row its writable package makes "new" was authored
    // here: its badge is not explained as shipped by a code package.
    if (row.source === 'artifact' && isWritablePackageItem(row.item, writablePackages)) {
      return `${t('engine.list.source.runtimeDesc', locale)} (${String(row.item._packageId)})`;
    }
    return provenanceDesc(row);
  };
  const rowLock = (row: ItemRow): React.ReactNode => {
    const lock = row.item._lock as string | undefined;
    if (!lock || lock === 'none') return null;
    return (
      <span
        className="inline-flex items-center me-1 text-amber-600 dark:text-amber-400"
        title={(row.item._lockReason as string | undefined) ?? `_lock=${String(lock)}`}
        data-testid="metadata-row-lock"
      >
        <Lock className="h-3 w-3" />
      </span>
    );
  };
  const firstCell = (info: MetadataRowInfo, c: ListColumns[number]) => {
    const { row } = info;
    const value = valueAtPath(row.item, c.key);
    const cell = c.render ? c.render(row.item[c.key], row.item) : defaultCell(value);
    const errorList = row.diagnostics?.errors ?? [];
    const warnList = row.diagnostics?.warnings ?? [];
    const lines = (list: Array<{ path?: string; message: string }>) =>
      list
        .slice(0, 3)
        .map((e) => `${e.path || '(root)'}: ${e.message}`)
        .join('\n') + (list.length > 3 ? `\n+${list.length - 3} more` : '');
    const labelValue = labelColumn ? row.item[labelColumn.key] : undefined;
    const hasLabel = labelValue != null && labelValue !== '';
    // ADR-0146 D3 — the row's customization mark: under a base, from its
    // served read; in the cross-package leg, an item of a pair names its base.
    // The Studio list says a row is modified or new in its Source column, so
    // the mark is not drawn twice; a pair's row in the cross-package leg still
    // names its base.
    const mark = studioList ? null : markOf(row);
    const pairBase = host && host.packageId === null ? customizationBaseOfRow(info.rowPkg) : null;
    if (studioList) {
      // objectstack#37918 (decision 7) — the item's own icon and colour (an
      // object's `icon` and `color`, the palette tile every object is drawn
      // with), the label as the primary line, the API name small and mono below.
      const ownIcon = typeof row.item.icon === 'string' && row.item.icon ? row.item.icon : undefined;
      const itemIcon = ownIcon ?? config.iconName;
      return (
        <span className={cn('inline-flex min-w-0 max-w-full items-center gap-3', cellClass)} data-testid={`metadata-row-${info.name}`}>
          {type === 'object' ? (
            <ObjectIconTile icon={itemIcon} color={row.item.color as string | undefined} size="lg" />
          ) : (
            <NeutralIconTile icon={itemIcon} glyph={ownIcon ? undefined : studioTypeGlyph} size="lg" />
          )}
          <span className="min-w-0">
            <span className="flex items-center gap-1.5">
              <Link to={info.href} className="truncate font-medium text-foreground hover:underline">
                {hasLabel
                  ? labelColumn?.render
                    ? labelColumn.render(labelValue, row.item)
                    : defaultCell(labelValue)
                  : cell}
              </Link>
              {type === 'flow' && <FlowOffMark item={row.item} writable={writablePackages} locale={locale} />}
              {info.invalid && (
                <span
                  className="inline-flex"
                  aria-label={t('engine.list.invalidTitle', locale)}
                  title={`${tFormat('engine.list.invalidCount', locale, { count: errorList.length })}\n${lines(errorList)}`}
                >
                  <AlertTriangle className="w-3.5 h-3.5 text-destructive shrink-0" />
                </span>
              )}
              {info.warnOnly && (
                <span
                  className="inline-flex"
                  aria-label={t('engine.list.warnTitle', locale)}
                  title={`${tFormat('engine.list.warnCount', locale, { count: warnList.length })}\n${lines(warnList)}`}
                >
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                </span>
              )}
              {rowLock(row)}
              {pairBase && (
                <CustomizationMark kind="customizationOf" baseName={pairBase} pairId={info.rowPkg} locale={locale} />
              )}
            </span>
            {hasLabel && (
              <span className="block truncate font-mono text-xs font-normal text-muted-foreground" data-testid="metadata-row-api-name">
                {cell}
              </span>
            )}
          </span>
        </span>
      );
    }
    return (
      <span
        className={cn('inline-flex items-center gap-1.5', cellClass)}
        data-testid={`metadata-row-${info.name}`}
      >
        {info.invalid && (
          <span
            className="inline-flex"
            aria-label={t('engine.list.invalidTitle', locale)}
            title={`${tFormat('engine.list.invalidCount', locale, { count: errorList.length })}\n${lines(errorList)}`}
          >
            <AlertTriangle className="w-3.5 h-3.5 text-destructive shrink-0" />
          </span>
        )}
        {info.warnOnly && (
          <span
            className="inline-flex"
            aria-label={t('engine.list.warnTitle', locale)}
            title={`${tFormat('engine.list.warnCount', locale, { count: warnList.length })}\n${lines(warnList)}`}
          >
            <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
          </span>
        )}
        {labelColumn && hasLabel ? (
          <span className="min-w-0">
            <Link to={info.href} className="text-primary hover:underline">
              {labelColumn.render ? labelColumn.render(labelValue, row.item) : defaultCell(labelValue)}
            </Link>
            <span className="block font-mono text-xs font-normal text-muted-foreground" data-testid="metadata-row-api-name">
              {cell}
            </span>
          </span>
        ) : (
          <Link to={info.href} className="text-primary hover:underline font-mono">
            {cell}
          </Link>
        )}
        {mark && customizations.status === 'read' ? (
          <CustomizationMark
            kind={mark}
            baseName={customizations.baseName}
            pairId={customizations.index.pairId}
            locale={locale}
          />
        ) : pairBase ? (
          <CustomizationMark kind="customizationOf" baseName={pairBase} pairId={info.rowPkg} locale={locale} />
        ) : null}
      </span>
    );
  };
  const cellDraws: Record<string, (value: unknown, rec: unknown) => React.ReactNode> = {};
  if (looseSelecting) cellDraws[metadataGridField(0)] = (_value, rec) => {
    const info = rowInfoOf(rec);
    if (!info) return null;
    const item = looseItemOf(info.row);
    return (
      <span className="inline-flex items-center">
        <Checkbox
          checked={looseSelected.has(looseItemKey(item))}
          onCheckedChange={(on) => toggleLoose(item, on === true)}
          // The row's click opens the item; the box only selects it.
          onClick={(e) => e.stopPropagation()}
          aria-label={tFormat('engine.looseMove.select', locale, { name: info.name })}
          data-testid={`loose-select-${info.name}`}
        />
      </span>
    );
  };
  shownColumns.forEach((c, ci) => {
    cellDraws[metadataGridField(ci + leadColumns)] = (_value, rec) => {
      const info = rowInfoOf(rec);
      if (!info) return null;
      if (ci === 0) return firstCell(info, c);
      const value = info.row.item[c.key];
      const cell = c.render ? c.render(value, info.row.item) : defaultCell(valueAtPath(info.row.item, c.key));
      // objectstack#27356 — two lines at most, so a row stays a row on a
      // phone; the whole text on hover. Not in the Studio list
      // (objectstack#37918): its rows stay one line, and the grid's own
      // one-line truncation ends a long description with an ellipsis, which
      // a clamp inside that no-wrap cell would cut off mid-glyph.
      return inSetup && c.key === 'description' && typeof value === 'string' && value !== '' ? (
        <span className="line-clamp-2" title={value}>
          {cell}
        </span>
      ) : (
        cell
      );
    };
  });
  // The page's own columns are drawn under their place in `gridColumns`.
  const pageField = (key: string) => metadataGridField(gridColumns.findIndex((c) => c.key === key));
  if (showChangedColumn) cellDraws[pageField(CHANGED_COLUMN)] = (_value, rec) => {
    const info = rowInfoOf(rec);
    if (!info) return null;
    return (
      <ListChangedCell
        changedAt={changedAtOf(info.row)}
        draft={drafts.markOf({ name: info.name, packageId: info.rowPkg, member: info.member })}
        unpublished={!!info.row.unpublished}
        locale={locale}
      />
    );
  };
  if (showSourceColumn) cellDraws[pageField(SOURCE_COLUMN)] = (_value, rec) => {
    const info = rowInfoOf(rec);
    if (!info) return null;
    const { row } = info;
    if (studioList) return <StudioSourceBadge kind={studioKindOf(row)} title={studioSourceTitle(row)} locale={locale} />;
    const sourceDesc = provenanceDesc(row);
    return (
      <span className="inline-flex items-center">
        {rowLock(row)}
        {inSetup ? (
          // Under Setup the source is plain text with its explanation in a
          // tooltip, not a chip on every row (objectui#12606).
          <TooltipProvider delayDuration={200}>
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="cursor-help text-xs text-muted-foreground" data-testid="metadata-row-source">
                  {t(`engine.list.source.${row.source}`, locale)}
                </span>
              </TooltipTrigger>
              <TooltipContent side="left" className="max-w-xs text-xs">
                {sourceDesc}
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
        ) : (
          <Badge
            variant="outline"
            className={
              'text-[10px] ' +
              (row.source === 'artifact'
                ? 'border-sky-500/50 text-sky-700 dark:text-sky-300'
                : 'border-emerald-500/50 text-emerald-700 dark:text-emerald-300')
            }
            title={sourceDesc}
          >
            {t(`engine.list.source.${row.source}`, locale)}
          </Badge>
        )}
      </span>
    );
  };
  if (activation || CloneDialog || newSimilarRows) {
    cellDraws[pageField(CONTROLS_COLUMN)] = (_value, rec) => {
      const info = rowInfoOf(rec);
      // Nothing to switch or copy yet where nothing is published.
      if (!info || info.row.unpublished) return null;
      const newSimilar = newSimilarRows && (!info.rowPkg || info.rowPkg === host?.packageId);
      return (
        <span className="inline-flex items-center gap-2">
          {newSimilar && (
            <Button
              size="sm"
              variant="ghost"
              className="h-7 max-w-[120px] px-2 text-xs"
              onClick={() => setNewSimilarFrom({ name: info.name, sourcePackage: holdingPackage(info.holding) })}
              title={t('perm.clone.hint', locale)}
              data-testid={`list-new-similar-${info.name}`}
            >
              <Copy className="h-3.5 w-3.5 me-1" />
              <span className="truncate">{t('perm.clone.action', locale)}</span>
            </Button>
          )}
          {activation && (
            <CatalogActiveCell
              itemName={info.name}
              holding={info.holding}
              ledger={ledger}
              refusal={ledgerRefusal}
              canSwitch={canAuthor && !walled}
              busy={switching === switchKeyOf(info.name, info.holding)}
              locale={locale}
              onToggle={(itemName, enabled) => toggleActive(itemName, enabled, info.holding)}
            />
          )}
          {CloneDialog && (
            <Button
              size="sm"
              variant="ghost"
              className="h-7 max-w-[88px] px-2 text-xs"
              onClick={() => setCloning(info.row.item)}
              title={t('engine.sharingRule.clone.action', locale)}
              data-testid={`catalog-clone-${info.name}`}
            >
              <Copy className="h-3.5 w-3.5 me-1" />
              <span className="truncate">{t('engine.sharingRule.clone.action', locale)}</span>
            </Button>
          )}
        </span>
      );
    };
  }

  // The grid keeps the cells it was handed as table state, re-seeded a commit
  // after they change; so the cells it holds are stable and draw through the
  // latest render's drawers, and a ledger or mark that changes redraws at once.
  const cellDrawsRef = React.useRef(cellDraws);
  cellDrawsRef.current = cellDraws;
  const cellKeys = Object.keys(cellDraws).join(',');
  const hostCells = React.useMemo(
    () =>
      Object.fromEntries(
        cellKeys.split(',').map((key) => [key, (value: unknown, rec: unknown) => cellDrawsRef.current[key]?.(value, rec) ?? null]),
      ),
    [cellKeys],
  );

  // objectstack#37918 (decision 7) — the Studio list's toolbar: the source
  // dropdown (all / modified and new / system-shipped, each with its count)
  // and the search box; the activation status beside them where the scope
  // has one. No "only customizations" (the dropdown holds it) and no sort
  // control (the column headers sort).
  const studioToolbar = (
    <div className="flex flex-wrap items-center gap-2" data-testid="studio-list-toolbar">
      <Select value={sourceFilter} onValueChange={(v) => updateListState({ source: v as MetadataListState['source'] })}>
        <SelectTrigger className="h-8 w-auto gap-1.5 text-sm" data-testid="metadata-source-filter">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">{tFormat('engine.list.sourceFilter.all', locale, { count: sourceCounts.all })}</SelectItem>
          <SelectItem value="runtime">
            {tFormat('engine.list.sourceFilter.changed', locale, { count: sourceCounts.runtime })}
          </SelectItem>
          <SelectItem value="artifact">
            {tFormat('engine.list.sourceFilter.system', locale, { count: sourceCounts.artifact })}
          </SelectItem>
          {looseOffered && (
            <SelectItem value="loose" data-testid="metadata-source-filter-loose">
              {tFormat('engine.list.sourceFilter.loose', locale, { count: sourceCounts.loose })}
            </SelectItem>
          )}
        </SelectContent>
      </Select>
      <div className="relative w-full max-w-xs">
        <Search className="absolute start-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
        <Input
          className="h-8 ps-8"
          placeholder={t('engine.list.search', locale)}
          aria-label={t('engine.list.search', locale)}
          value={query}
          onChange={(e) => {
            setQueryDraft(e.target.value);
            updateListState({ query: e.target.value });
          }}
          data-testid="metadata-list-search"
        />
      </div>
      {targetObjectChip}
      {activation && (
        <Select value={statusFilter} onValueChange={(v) => updateListState({ status: v as typeof statusFilter })}>
          <SelectTrigger className="h-8 w-auto gap-1.5 text-sm" data-testid="catalog-status-filter">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t('engine.catalog.status.all', locale)}</SelectItem>
            <SelectItem value="active">{t('engine.catalog.status.active', locale)}</SelectItem>
            <SelectItem value="inactive">{t('engine.catalog.status.inactive', locale)}</SelectItem>
          </SelectContent>
        </Select>
      )}
    </div>
  );

  const body = (
      <div className={studioList ? 'px-6 pb-6 space-y-4' : 'p-6 space-y-4'} ref={scrollAnchorRef}>
        {createInDialog && host?.packageId && (
          <MetadataListCreateDialog
            type={type}
            open={createOpen}
            onOpenChange={setCreateOpen}
            packageId={host.packageId}
            inPair={createInPair}
            locale={locale}
            onOpenExisting={(path) => {
              setCreateOpen(false);
              navigate(path);
            }}
            onCreated={({ name, packageId, tab }) => {
              setCreateOpen(false);
              refresh();
              navigate(`./${encodeURIComponent(name)}?package=${encodeURIComponent(packageId)}${tab ? `&tab=${tab}` : ''}`);
            }}
          />
        )}
        {packageAskDialog}
        {type === 'skill' && <SkillTextCapTotals items={scopedItems.filter((row) => !row.unpublished).map((row) => row.item)} locale={locale} />}
        {/* Filter row */}
        {!studioList && (
        <div className="flex items-center gap-3 flex-wrap">
          <div className="relative flex-1 min-w-[200px] max-w-md">
            <Search className="absolute start-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
            <Input
              className={cn('ps-8', inSetup && 'h-8')}
              placeholder={t('engine.list.search', locale)}
              value={query}
              onChange={(e) => {
                setQueryDraft(e.target.value);
                updateListState({ query: e.target.value });
              }}
              data-testid="metadata-list-search"
            />
          </div>
          {targetObjectChip}
          <Select value={sourceFilter} onValueChange={(v) => updateListState({ source: v as MetadataListState['source'] })}>
            {/* Under Setup the source select is a filter chip (objectui#12606). */}
            <SelectTrigger
              className={inSetup ? 'h-8 w-auto gap-1.5 rounded-full px-3 text-xs' : 'w-[180px]'}
              data-testid="metadata-source-filter"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t('engine.list.allSources', locale)} ({sourceCounts.all})</SelectItem>
              <SelectItem value="artifact">{t('engine.list.source.artifact', locale)} ({sourceCounts.artifact})</SelectItem>
              <SelectItem value="runtime">{t('engine.list.source.runtime', locale)} ({sourceCounts.runtime})</SelectItem>
              {looseOffered && (
                <SelectItem value="loose" data-testid="metadata-source-filter-loose">
                  {tFormat('engine.list.sourceFilter.loose', locale, { count: sourceCounts.loose })}
                </SelectItem>
              )}
            </SelectContent>
          </Select>
          {activation && (
            <Select value={statusFilter} onValueChange={(v) => updateListState({ status: v as typeof statusFilter })}>
              <SelectTrigger
                className={inSetup ? 'h-8 w-auto gap-1.5 rounded-full px-3 text-xs' : 'w-[150px]'}
                data-testid="catalog-status-filter"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t('engine.catalog.status.all', locale)}</SelectItem>
                <SelectItem value="active">{t('engine.catalog.status.active', locale)}</SelectItem>
                <SelectItem value="inactive">{t('engine.catalog.status.inactive', locale)}</SelectItem>
              </SelectContent>
            </Select>
          )}
          {showCustomizedFilter && (
            <Button
              size="sm"
              variant={filteringCustomized ? 'default' : 'outline'}
              className={inSetup ? 'h-8 rounded-full px-3 text-xs' : undefined}
              aria-pressed={filteringCustomized}
              onClick={() => updateListState({ customizedOnly: !onlyCustomized })}
              data-testid="metadata-only-customizations"
            >
              {tFormat('engine.list.customizations.only', locale, { marked: markedCount })}
            </Button>
          )}
          {/* objectstack#36896 — the sort; by API name, A to Z, by default. */}
          <Select
            value={encodeSortOption(listState.sort)}
            onValueChange={(v) => updateListState({ sort: decodeListSort(v) })}
          >
            <SelectTrigger
              className={inSetup ? 'h-8 w-auto gap-1.5 rounded-full px-3 text-xs' : 'w-[180px]'}
              aria-label={t('engine.list.sort', locale)}
              data-testid="metadata-list-sort"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SORT_OPTIONS.map((o) => (
                <SelectItem key={o.value} value={o.value}>
                  {t(`engine.list.sort.${o.key}.${o.dir}`, locale)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        )}
        {customizations.status === 'failed' && (
          <div className="text-xs text-muted-foreground" data-testid="metadata-customizations-failed">
            {tFormat('engine.customizationMark.readFailed', locale, { message: customizations.message })}
          </div>
        )}

        {/* objectstack#43585 — over a list with rows; an empty one says it in its empty state. */}
        {extensionDoor && !loading && scopedItems.length > 0 && (
          <div
            role="note"
            data-testid="metadata-list-extension-hint"
            className="rounded-md border bg-muted/30 px-3 py-2.5 text-xs text-muted-foreground"
          >
            {extensionDoor}
          </div>
        )}

        {/* objectui#7611 — the environment scope says WHY a caller cannot
            define here, in the posture's own terms (#22621 → A): under
            `single` the platform administrator defines and an organization
            administrator reads; under a wall the operator defines in Studio
            and tenants assign. objectui#12183 — and under a wall a tenant
            holding the capability is told the same thing, since the capability
            does not admit it there. */}
        {authoredObject && (
          <div
            data-testid="catalog-declared-only-hint"
            className="text-xs text-muted-foreground border rounded-md px-3 py-2.5 bg-muted/30 flex items-start gap-2"
          >
            <Lock className="h-3.5 w-3.5 mt-0.5 shrink-0" />
            <span>{t(`engine.catalog.declaredOnly.hint.${type}`, locale)}</span>
          </div>
        )}
        {((envScope && !canAuthor && !authoredObject) || walledDeciding) && (
          <div
            data-testid="catalog-readonly-reason"
            className="text-xs text-amber-800 border border-amber-300/70 bg-amber-50/70 rounded-md px-3 py-2.5 dark:text-amber-200 dark:border-amber-700/40 dark:bg-amber-950/20 flex items-start gap-2"
          >
            <Lock className="h-3.5 w-3.5 mt-0.5 shrink-0" />
            <span>
              {tFormat(
                postureHasOrgWall(posture) ? 'engine.catalog.readOnly.walled' : 'engine.catalog.readOnly.single',
                locale,
                { type: typeLabel },
              )}
            </span>
          </div>
        )}
        {authoredObject && !canAuthor && (
          <div
            data-testid="catalog-readonly-reason"
            className="text-xs text-amber-800 border border-amber-300/70 bg-amber-50/70 rounded-md px-3 py-2.5 dark:text-amber-200 dark:border-amber-700/40 dark:bg-amber-950/20 flex items-start gap-2"
          >
            <Lock className="h-3.5 w-3.5 mt-0.5 shrink-0" />
            <span>{t('engine.catalog.declaredOnly.switchReadOnly', locale)}</span>
          </div>
        )}
        {newSimilarFrom && (
          <PermissionSetCloneDialog
            source={newSimilarFrom.name}
            sourcePackage={newSimilarFrom.sourcePackage}
            locale={locale}
            onClose={() => setNewSimilarFrom(null)}
            onCloned={(copy) => {
              setNewSimilarFrom(null);
              const outcome = newSimilarOutcome(copy);
              if ('open' in outcome) {
                navigate(outcome.open.to, { state: outcome.open.state });
                return;
              }
              // Nothing to open: said where the person is, in the strip's words.
              toast.warning(
                outcome.strip.kind === 'noPackage'
                  ? tFormat('engine.studio.access.newSimilar.noPackage', locale, { name: outcome.strip.name })
                  : t('perm.clone.noName', locale),
                outcome.strip.notice
                  ? {
                      description: permissionSetCloneNoticeText(
                        { notice: outcome.strip.notice, noticeCode: outcome.strip.noticeCode, package: null },
                        locale,
                      ),
                    }
                  : undefined,
              );
            }}
          />
        )}
        {cloning && CloneDialog && (
          <CloneDialog
            declaration={cloning}
            declaredNames={scopedItems.map((r) => String(r.item.name ?? ''))}
            sourceActive={
              ledger && ledger !== 'error' ? isCatalogHolderActive(ledger, String(cloning.name ?? ''), undefined) : undefined
            }
            locale={locale}
            onClose={() => setCloning(null)}
            onSourceSwitched={recordSwitched}
          />
        )}
        {switchError && (
          <div className="text-xs text-destructive border border-destructive/30 rounded p-2 bg-destructive/5">
            {tFormat('engine.catalog.active.failed', locale, { message: switchError })}
          </div>
        )}
        <DeactivateConfirmDialog
          pending={pendingOff}
          locale={locale}
          onCancel={closeConfirm}
          onConfirm={(name) => {
            const holding = pendingOff?.holding;
            closeConfirm();
            void writeActive(name, true, holding);
          }}
        />
        <PermissionSetHolderPickDialog
          pending={pendingPick}
          locale={locale}
          busy={switching !== null}
          onPick={pickHolder}
          onCancel={() => setPendingPick(null)}
        />

        {/* Body */}
        {(loading || packagesPending || draftsAwaited) && (
          <div className="text-sm text-muted-foreground">{t('engine.edit.loading', locale)} {type}…</div>
        )}
        {error && (
          <div className="text-sm text-destructive border border-destructive/30 rounded p-3 bg-destructive/5">
            {error}
          </div>
        )}
        {!loading && !error && !envScope && !host && projectPackages !== null && projectPackages.length === 0 && (
          <Empty>
            <EmptyTitle>{t('engine.list.noProjectPackages', locale)}</EmptyTitle>
            <EmptyDescription>{t('engine.list.noProjectPackagesHint', locale)}</EmptyDescription>
          </Empty>
        )}
        {!loading && !error && !packagesPending && (envScope || !!host || (projectPackages?.length ?? 0) > 0) && filtered.length === 0 && !draftsAwaited && (
          <Empty>
            <EmptyTitle>
              {scopedItems.length === 0
                ? tFormat('engine.list.emptyType', locale, { type: typeLabel })
                : tFormat('engine.list.emptyQuery', locale, { query })}
            </EmptyTitle>
            {/* The hint is about a list with nothing in it. A search that matches
                nothing has items behind it, and its title says so (objectstack#42846). */}
            {scopedItems.length === 0 && emptyHint !== null && <EmptyDescription data-testid="metadata-list-empty-hint">{emptyHint}</EmptyDescription>}
            {scopedItems.length === 0 && canCreate && (
              <div className="mt-4">
                <Button onClick={() => void handleCreate()}>
                  <Plus className="h-4 w-4 me-1" />
                  {studioList ? tFormat('engine.list.createNamed', locale, { type: typeLabel }) : t('engine.list.create', locale)}
                </Button>
              </div>
            )}
            {scopedItems.length === 0 && planWithheld && canCreateHere && (
              <UpgradePlanButton locale={locale} className="mt-4" />
            )}
          </Empty>
        )}
        {/* objectstack#38150 — the "Loose" list's selection bar: select every
            row the filter shows, and move the selection into a package. */}
        {!loading && looseSelecting && filtered.length > 0 && (
          <div
            className="flex flex-wrap items-center gap-3 rounded-md border bg-muted/30 px-3 py-2"
            data-testid="loose-selection-bar"
          >
            <label className="flex items-center gap-2 text-sm">
              <Checkbox
                checked={looseAllSelected ? true : looseSomeSelected ? 'indeterminate' : false}
                onCheckedChange={(on) => toggleAllLoose(on === true)}
                data-testid="loose-select-all"
              />
              {tFormat('engine.looseMove.selectAll', locale, { count: filtered.length })}
            </label>
            <span className="text-sm text-muted-foreground" data-testid="loose-selected-count">
              {tFormat('engine.looseMove.selected', locale, { count: looseSelected.size })}
            </span>
            <Button
              size="sm"
              className="ms-auto"
              disabled={looseSelected.size === 0}
              onClick={() => void startLooseMove()}
              data-testid="loose-move-start"
            >
              <PackagePlus className="me-1.5 h-3.5 w-3.5" />
              {t('engine.looseMove.start', locale)}
            </Button>
          </div>
        )}
        <LooseMoveDialog
          target={looseMove?.target ?? null}
          items={looseMove?.items ?? EMPTY_LOOSE_ITEMS}
          locale={locale}
          onClose={() => setLooseMove(null)}
          onMoved={(answer) => {
            // The answer names the package as the confirm's title did: the
            // label the dialog was opened on, the id only when no name was read.
            const pkgLabel = looseMove?.target.label ?? answer.targetPackageId;
            setLooseMove(null);
            setLooseSelected(new Map());
            toast.success(tFormat('engine.looseMove.moved', locale, { count: answer.moved.length, package: pkgLabel }));
            refresh();
          }}
        />
        {!loading && filtered.length > 0 && (
          // objectstack#36897 — every type's list is the same table: the
          // record list's `ObjectGrid`, fed the rows above in their order
          // (`metadataListGrid.ts`), its cells drawn here by row key.
          // objectstack#37918 (decision 7) — full-bleed in the Studio list, no outer frame.
          <div
            className={studioList ? '-mx-6 border-t' : 'border rounded-lg overflow-hidden'}
            data-testid="metadata-list-scroller"
          >
            <ObjectGrid
              schema={gridSchema}
              dataSource={gridSource}
              data={gridPage.rows}
              manualPagination
              rowCount={filtered.length}
              page={gridPage.page}
              pageSize={LIST_PAGE_SIZE}
              onPageChange={setListPage}
              sort={gridSortOf(listState.sort, gridColumns, sortKeyOfColumn)}
              onSortChange={(next) => updateListState({ sort: listSortOfGrid(next, gridColumns, sortKeyOfColumn) ?? DEFAULT_LIST_SORT })}
              search={query}
              hostCells={hostCells}
              rowTint={(rec) => {
                const info = rowInfoOf(rec);
                return info?.invalid ? 'red' : info?.warnOnly ? 'amber' : null;
              }}
              rowOpensRecord={false}
              onRowClick={(rec, event) => {
                const info = rowInfoOf(rec);
                if (!info || (event && (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey))) return;
                navigate(info.href);
              }}
            />
          </div>
        )}
      </div>
  );

  // The validation tiers stay counted where the stat tiles went: beside the
  // kind chip under Setup, as tiles elsewhere.
  const diagnosticStats = [
        ...(invalidCount > 0
          ? [
              {
                label: t('engine.list.invalid', locale),
                value: (
                  <span className="inline-flex items-center gap-1 text-destructive">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    {invalidCount}
                  </span>
                ),
              },
            ]
          : []),
        ...(warnOnlyCount > 0
          ? [
              {
                label: t('engine.list.warnings', locale),
                value: (
                  <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    {warnOnlyCount}
                  </span>
                ),
              },
            ]
          : []),
  ];

  if (inSetup) {
    const count = scopedItems.length;
    return (
      <div className="flex flex-col h-full overflow-hidden">
        <PageHeader
          title={setupTitle}
          // `createElement`, not a JSX tag: the looked-up icon is a value
          // (the convention ObjectView set).
          icon={React.createElement(getIcon(config.iconName ?? 'layers'), { className: 'h-4 w-4' })}
          badge={
            <span className="inline-flex shrink-0 items-center gap-1.5">
              <WritabilityBadge entry={entry} readOnly={!!authoredObject} locale={locale} />
              {paidChip}
              {diagnosticStats.map((s, i) => (
                <span key={i} className="inline-flex items-center gap-1 text-xs" title={s.label}>
                  {s.value}
                </span>
              ))}
            </span>
          }
          subtitle={tFormat(count === 1 ? 'engine.list.itemCountOne' : 'engine.list.itemCount', locale, { count })}
          refresh={{ onRefresh: refresh, label: t('engine.list.refresh', locale), busy: reading }}
          actions={
            <>
              {typeActions}
              {createButton}
            </>
          }
          data-testid="metadata-list-setup-header"
        />
        <div className="flex-1 overflow-auto">{body}</div>
      </div>
    );
  }

  if (studioList) {
    return (
      <div className="flex flex-col h-full overflow-hidden">
        <StudioListHeader
          icon={React.createElement(studioTypeGlyph ?? getIcon(config.iconName ?? 'layers'), {
            className: 'h-4 w-4',
            'data-studio-type-icon': type,
          })}
          title={typeLabel}
          badge={
            paidChip || diagnosticStats.length > 0 ? (
              <span className="inline-flex shrink-0 items-center gap-1.5">
                {paidChip}
                {diagnosticStats.map((s, i) => (
                  <span key={i} className="inline-flex items-center gap-1 text-xs" title={s.label}>
                    {s.value}
                  </span>
                ))}
              </span>
            ) : undefined
          }
          actions={
            <>
              {typeActions}
              {createButton}
            </>
          }
          toolbar={studioToolbar}
        />
        <div className="flex-1 overflow-auto">{body}</div>
      </div>
    );
  }

  return (
    <PageShell
      entry={entry ?? { type, label: type }}
      stats={[
        { label: t('engine.list.items', locale), value: scopedItems.length },
        { label: t('engine.list.filtered', locale), value: filtered.length },
        ...diagnosticStats,
      ]}
      actions={
        <>
          {paidChip}
          {typeActions}
          <Button
            variant="ghost"
            size="sm"
            onClick={refresh}
            title={t('engine.list.refresh', locale)}
          >
            <RefreshCw className="h-4 w-4" />
          </Button>
          {createButton}
        </>
      }
    >
      {body}
    </PageShell>
  );
}

/** The page columns after the list's own (`metadataListGrid.ts` keys none of them as a field). */
const CHANGED_COLUMN = '__changed';
/** objectstack#38150 — the select column of the "Loose" list, first when drawn. */
const SELECT_COLUMN = '__select';
const EMPTY_LOOSE_ITEMS: readonly LooseItem[] = [];
const SOURCE_COLUMN = '__source';
const CONTROLS_COLUMN = '__controls';

/**
 * objectstack#37359 — the types whose rows name the object they serve in a
 * `targetObject` key, which `?targetObject=` narrows the list to.
 */
const TARGET_OBJECT_TYPES: ReadonlySet<string> = new Set(['mapping']);

/** Rows per page of the list. */
const LIST_PAGE_SIZE = 50;

/** What one row of the table draws, looked up by its row key (objectstack#36897). */
interface MetadataRowInfo {
  id: string;
  row: ItemRow;
  name: string;
  holding: PermissionSetHolding | undefined;
  rowPkg: string | undefined;
  /** The bundle member the row is (objectstack#26649), for its draft mark. */
  member: string | undefined;
  href: string;
  invalid: boolean;
  warnOnly: boolean;
}

/**
 * The Studio list's Source badge (objectstack#37918, decision 7): 系统自带 /
 * 已修改 / 新建. A system-shipped row is quiet; a modified or new one is
 * tinted, the two tints the customization marks already use.
 */
const STUDIO_SOURCE_TONE: Readonly<Record<StudioSourceKind, string>> = {
  system: 'bg-muted text-muted-foreground',
  modified: 'bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300',
  new: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300',
};

function StudioSourceBadge({ kind, title, locale }: { kind: StudioSourceKind; title: string; locale: string }) {
  return (
    <span
      className={cn('inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium', STUDIO_SOURCE_TONE[kind])}
      title={title}
      data-testid="metadata-row-source"
      data-source-kind={kind}
    >
      {t(STUDIO_SOURCE_KEY[kind], locale)}
    </span>
  );
}

/** A column value as the grid's row keeps it: a scalar as is, anything else as its JSON. */
function gridValue(value: unknown): string | number | boolean | null {
  if (value == null) return null;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

/**
 * objectstack#26649 — the member column of a type whose identity is a pair,
 * second after the primary key, unless the type's own columns already show it.
 * Its label is localised like every default column (`engine.list.col.<key>`).
 */
function withBundleMemberColumn(columns: ListColumns, field: string | undefined): ListColumns {
  if (!field || columns.some((c) => c.key === field)) return columns;
  return [...columns.slice(0, 1), { key: field, label: field }, ...columns.slice(1)];
}

/** The sort control's options: every sort key, each way (`metadataListState.ts`). */
const SORT_OPTIONS: ReadonlyArray<{ value: string; key: ListSortKey; dir: 'asc' | 'desc' }> = LIST_SORT_KEYS.flatMap(
  (key) => (['asc', 'desc'] as const).map((dir) => ({ value: `${dir === 'desc' ? '-' : ''}${key}`, key, dir })),
);

/** The sort control's value for a sort (`name`, `-label`). */
function encodeSortOption(sort: MetadataListState['sort']): string {
  return `${sort.dir === 'desc' ? '-' : ''}${sort.key}`;
}

/** `suffix` (`''` or `?a=b`) with one more `key=value` pair, when there is one. */
function withQueryParam(suffix: string, pair: string): string {
  if (!pair) return suffix;
  return suffix ? `${suffix}&${pair}` : `?${pair}`;
}

function defaultColumns(primaryKey: string): ListColumns {
  return [
    { key: primaryKey, label: primaryKey, width: '30%' },
    { key: 'label', label: 'Label', width: '30%' },
    { key: 'description', label: 'Description' },
  ];
}

function defaultCell(value: unknown): React.ReactNode {
  if (value == null || value === '') {
    return <EmptyValue />;
  }
  if (typeof value === 'boolean') return value ? '✓' : '✗';
  if (typeof value === 'object') {
    try {
      return (
        <code className="font-mono text-xs">
          {JSON.stringify(value).slice(0, 60)}
        </code>
      );
    } catch {
      return String(value);
    }
  }
  return String(value);
}
