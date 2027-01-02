// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Studio's "All metadata" area (objectstack ADR-0146 D1, #28561): the type
 * directory, the lists, the generic item page, history and diagnostics, per
 * package beside the four pillars and across packages for the environment
 * catalog.
 *
 * The pages are the metadata-admin pages Setup mounts today, MOUNTED here, not
 * copied, under the same route shapes (`metadataArea.ts` names the two legs):
 *
 *   <root>                     the type directory
 *   <root>/_diagnostics        diagnostics
 *   <root>/:type               a type's list
 *   <root>/:type/new           create (a writable package only)
 *   <root>/:type/:name         the generic item page, the item's pillar, the
 *                              flow designer full-screen (#36903), or the
 *                              form editor of an email template or a
 *                              translation (`StudioBundleItemEditor`, #28569),
 *                              and of a read-only package's dataset (#30064),
 *                              or an object's designer full-screen
 *                              (`DataPillar`, #36904)
 *   <root>/:type/:name/history the item's history: its History tab
 *                              (`?tab=history`), the old address redirected;
 *                              the history page for a type with an editor of
 *                              its own
 *
 * Mirroring Setup's shapes keeps every relative link the pages emit pointing
 * where it points there. What the area adds, it hands the pages through
 * {@link MetadataAreaHostContext}: the package, its read-only state and the
 * root. "No new write path": a writable package's pages save exactly as Setup's
 * do with `?package=`, through the same components and doors.
 *
 * A permission set and a position of a package have no page here: their item,
 * create and history addresses open the Access group's pages, where a save is
 * a draft (`studioAccessAreaAddress`, #45242). On the cross-package leg the
 * item's holder decides (`StudioAccessAreaItem`).
 *
 * Assignments are Setup's (D7): the pages read the host and link the Setup
 * assignment pages instead of drawing them. The datasource is Setup's runtime
 * configuration: its URLs here open Setup's Datasources page.
 */

import * as React from 'react';
import { Link, Navigate, Route, Routes, useLocation, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { Badge } from '@object-ui/components';
import { useMetadata } from '@object-ui/react';
import { StudioAreaAppGate, StudioAreaAppOpen } from './StudioAreaAppOpen.js';
import {
  MetadataAreaHostContext,
  setupDatasourcesPath,
  useMetadataAreaHost,
  type MetadataAreaHost,
} from '../metadata-admin/metadataAreaHost.js';
import { t, useMetadataLocale } from '../metadata-admin/i18n.js';
import { useMetadataClient } from '../metadata-admin/useMetadata.js';
import { fetchListedPackageSummaries } from './packageSummaryRead.js';
import {
  STUDIO_ALL_PACKAGES_SEGMENT,
  areaItemAsksGenericPage,
  areaItemOpensDesignerPage,
  areaItemOpensFormEditor,
  areaLocationRedirect,
  studioMetadataAreaPath,
} from './metadataArea.js';
import { holdsSetupAccess, studioAddressAfterSetupMove, studioAllLegSetupRedirect } from '../setup/accessDirectory.js';
import { useStudioEntryPermissions } from './studioEntryPermissions.js';
import { isSetupCounterpartType, readSetupArrival, setupCounterpartObject, setupCounterpartPath, type SetupCounterpartType } from './setupCounterpart.js';
import { isStudioSetupWrittenType, studioSetupWrittenTypePath } from './studioMenuData.js';
import { StudioBundleItemEditor } from './StudioBundleItemEditor.js';
import { AiServiceTypeGate } from '../metadata-admin/AiServiceTypeGate.js';
import { isMadeOnExtendedItem } from '../metadata-admin/extensionDoorTypes.js';
import { AutomationsPillar } from './AutomationsPillar.js';
import { DataPillar } from './DataPillar.js';
import { usePlatformObjectCustomization } from './platformObjectCustomization.js';
import { isPlatformObjectOfPackage } from './platformObjects.js';
import { studioMetadataItemAddress } from './studioAddress.js';
import { StudioAccessAreaCreate, StudioAccessAreaItem } from './access/StudioAccessAreaItem.js';
import { isStudioAccessItemType, studioAccessAreaAddress } from './access/studioAccessAddress.js';
import { FormItemPage } from './publicForm/PublicFormsDesigner.js';
import { BUNDLE_MEMBER_PARAM, getMetadataResource } from '../metadata-admin/registry.js';
import { ITEM_TOOL_TAB_PARAM } from '../item-tools/ItemToolTabs.js';
import { StudioDatasetAuthoringContext, type StudioDatasetAuthoring } from './datasetCreate.js';
import type { StudioBaseCustomization } from './StudioDesignSurface.js';
import type { StudioRefusal } from './metadataError.js';
import { emitMetadataRefresh } from '../../assistant/assistantBus.js';

/*
 * The pages load with the area, through the specifier `AppContent` loads them
 * by (`../metadata-admin/index.js`), so Studio and Setup share their one chunk
 * and the Studio builder's own chunk does not grow by them.
 */
const MetadataDirectoryPage = React.lazy(() =>
  import('../metadata-admin/index.js').then((m) => ({ default: m.MetadataDirectoryPage })),
);
const MetadataDiagnosticsPage = React.lazy(() =>
  import('../metadata-admin/index.js').then((m) => ({ default: m.MetadataDiagnosticsPage })),
);
const MetadataResourceListPage = React.lazy(() =>
  import('../metadata-admin/index.js').then((m) => ({ default: m.MetadataResourceListPage })),
);
const MetadataResourceEditPage = React.lazy(() =>
  import('../metadata-admin/index.js').then((m) => ({ default: m.MetadataResourceEditPage })),
);
const MetadataResourceHistoryPage = React.lazy(() =>
  import('../metadata-admin/index.js').then((m) => ({ default: m.MetadataResourceHistoryPage })),
);

/**
 * Is this package writable, as the package list says? `undefined` while
 * asking, `null` when the list could not say (the read failed, or it lists no
 * such id).
 *
 * Read from the listed summaries, which keep the kernel packages the
 * switcher's entries hide: the surface's own courtesy gate reads the switcher's
 * entries, so a kernel package reads as "unknown" there, and the generic item
 * page would then offer its overlay save on a package nobody may write. The
 * verdict rule is the one `parsePackages` applies. One request either way: the
 * readers of that list share it (`packageSummaryRead.ts`).
 */
function useListedPackageWritable(packageId: string | null): {
  writable: boolean | null | undefined;
  kernel: boolean;
  /** objectstack#40333 — the row's served `admittedTypes`, where it restricts the types it takes. */
  admittedTypes?: readonly string[];
} {
  const [answer, setAnswer] = React.useState<{ id: string; writable: boolean | null; kernel: boolean; admittedTypes?: readonly string[] } | null>(null);
  React.useEffect(() => {
    if (packageId === null) return;
    let cancelled = false;
    fetchListedPackageSummaries().then(
      (manifests) => {
        if (cancelled) return;
        const listed = manifests.get(packageId);
        // objectstack#36897 — a kernel package (manifest scope `system` or
        // `cloud`) has no pair: the ensure door refuses it (ADR-0146 D3).
        const scope = listed?.manifest?.scope;
        setAnswer({
          id: packageId,
          writable: listed?.writable ?? null,
          kernel: scope === 'system' || scope === 'cloud',
          ...(listed?.admittedTypes ? { admittedTypes: listed.admittedTypes } : {}),
        });
      },
      () => {
        // The surface reports the failure once (its package-list toast).
        if (!cancelled) setAnswer({ id: packageId, writable: null, kernel: false });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [packageId]);
  if (packageId === null) return { writable: null, kernel: false };
  return answer?.id === packageId
    ? { writable: answer.writable, kernel: answer.kernel, ...(answer.admittedTypes ? { admittedTypes: answer.admittedTypes } : {}) }
    : { writable: undefined, kernel: false };
}

function AreaLoading({ locale }: { locale: string }): React.ReactElement {
  return (
    <div role="status" className="p-6 text-sm text-muted-foreground">
      {t('engine.studio.loading', locale)}
    </div>
  );
}

/** What the Studio surface hands the area's editors (`StudioBundleItemEditor`, the flow designer). */
interface AreaEditorProps {
  customization: StudioBaseCustomization | null;
  publishNonce: number;
  onDraftSaved?: (saved?: { type: string; name: string }) => void;
  publishRefusalFor?: (type: string, name: string) => StudioRefusal | null;
  /** objectstack#36904, objectstack#36903 — the object and flow designers' held edit, reported to the surface. */
  onHeldEditChange?: (clause: string | null) => void;
  /** The object designer's copilot-changes line opens the surface's Changes. */
  onReviewChanges?: () => void;
}

/**
 * `<root>/:type/:name`: an object or a flow opens its designer full-screen
 * (`areaItemOpensDesignerPage`), an email template or a translation the form
 * editor (`areaItemOpensFormEditor`), a permission set or a position its
 * Access page, every other type the generic item page.
 *
 * Decided once per item, when it opens (the item is the key below): the item
 * page itself rewrites the query it opened with (it drops `?review=1` once the
 * review sheet is open), and that must not move an open review to the
 * designer.
 */
function AreaItem({ editor }: { editor: AreaEditorProps }): React.ReactElement {
  const { type = '', name = '' } = useParams<{ type: string; name: string }>();
  const [search] = useSearchParams();
  const { state } = useLocation();
  const host = useMetadataAreaHost();
  if (isStudioAccessItemType(type)) {
    if (host?.packageId) return <Navigate to={studioAccessAreaAddress(host.packageId, type, name, search)} replace state={state} />;
    return (
      <StudioAccessAreaItem key={`${type}/${name}`} type={type} name={name}>
        <MetadataResourceEditPage />
      </StudioAccessAreaItem>
    );
  }
  // One editor buffer per member: two locales of one template are two items.
  const member = search.get(BUNDLE_MEMBER_PARAM) ?? '';
  // A type never holds a `/`, so this names one item. objectstack#36906 — a
  // dashboard or a report opens in its app instead (`StudioAreaAppGate`).
  return (
    <StudioAreaAppGate key={`${type}/${name}/${member}`} type={type} name={name}>
      <AreaItemOpen type={type} name={name} editor={editor} />
    </StudioAreaAppGate>
  );
}

/** objectstack#44452 — a platform object opened from the organization customization package. */
function PlatformObjectDesigner({
  name,
  organizationPackageId,
  editor,
}: {
  name: string;
  organizationPackageId: string;
  editor: AreaEditorProps;
}): React.ReactElement {
  const locale = useMetadataLocale();
  const platform = usePlatformObjectCustomization(name, organizationPackageId);
  if (platform.status === 'loading') return <AreaLoading locale={locale} />;
  if (platform.status === 'failed') {
    return (
      <div role="alert" className="p-6 text-sm text-destructive">
        {platform.message}
      </div>
    );
  }
  return (
    <div className="h-full min-h-0" data-testid="studio-object-designer">
      <DataPillar
        packageId={platform.owner}
        objectName={name}
        readOnly
        customization={platform.customization}
        publishNonce={editor.publishNonce}
        onDraftSaved={editor.onDraftSaved}
        onHeldEditChange={editor.onHeldEditChange}
        onReviewChanges={editor.onReviewChanges}
      />
    </div>
  );
}

/**
 * objectstack#46873 — the package that owns object `name`, where that is
 * another than the writable package the area is open on, else `null`;
 * `undefined` while asking. An object that is only a draft is served by no
 * read, and one whose read fails or whose owner is not listed has nowhere to
 * go, so each of these opens where it was asked for.
 */
function useForeignObjectOwner(name: string, packageId: string | null): string | null | undefined {
  const client = useMetadataClient();
  const at = `${packageId}/${name}`;
  const [answer, setAnswer] = React.useState<{ at: string; owner: string | null } | null>(null);
  React.useEffect(() => {
    if (packageId === null) return;
    let cancelled = false;
    Promise.all([client.get<Record<string, unknown>>('object', name, { packageId }), fetchListedPackageSummaries()]).then(
      ([object, packages]) => {
        const owner = object?._packageId;
        if (!cancelled) setAnswer({ at, owner: typeof owner === 'string' && owner !== packageId && packages.has(owner) ? owner : null });
      },
      () => {
        if (!cancelled) setAnswer({ at, owner: null });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [client, name, packageId, at]);
  if (packageId === null) return null;
  return answer?.at === at ? answer.owner : undefined;
}

/**
 * objectstack#36904 — the object designer, full-screen on the object's
 * address. objectstack#46873 — on a writable package that does not own the
 * object (an app's `.custom` pair, which holds only what is added to it, or a
 * person's own package), the server refuses every save of it, so the address
 * forwards to the object at its owner, its tab and arrival kept.
 */
function ObjectDesigner({ name, packageId, editor }: { name: string; packageId: string; editor: AreaEditorProps }): React.ReactElement {
  const locale = useMetadataLocale();
  const { search, state } = useLocation();
  const readOnly = useMetadataAreaHost()?.readOnly === true;
  const owner = useForeignObjectOwner(name, readOnly ? null : packageId);
  if (owner === undefined) return <AreaLoading locale={locale} />;
  if (owner !== null) {
    const query = new URLSearchParams(search);
    query.set('package', owner);
    return <Navigate to={studioMetadataItemAddress(owner, 'object', name, { query })} replace state={state} />;
  }
  return (
    <div className="h-full min-h-0" data-testid="studio-object-designer">
      <DataPillar
        packageId={packageId}
        objectName={name}
        readOnly={readOnly}
        customization={editor.customization}
        publishNonce={editor.publishNonce}
        onDraftSaved={editor.onDraftSaved}
        onHeldEditChange={editor.onHeldEditChange}
        onReviewChanges={editor.onReviewChanges}
      />
    </div>
  );
}

function AreaItemOpen({
  type,
  name,
  editor,
}: {
  type: string;
  name: string;
  editor: AreaEditorProps;
}): React.ReactElement {
  const [search] = useSearchParams();
  const host = useMetadataAreaHost();
  const [opens] = React.useState(() => {
    const at = { packageId: host?.packageId ?? null, type, search };
    // A review link (or the environment scope) asks the generic page, whose
    // draft review it opens (objectstack#36904: the object's, as a pillar's
    // did).
    const designer = areaItemOpensDesignerPage(at) && !areaItemAsksGenericPage(search);
    if (designer) return { designer: true, formEditor: false };
    if (areaItemOpensFormEditor({ ...at, readOnly: host?.readOnly === true })) return { designer: false, formEditor: true };
    return { designer: false, formEditor: false };
  });
  // objectstack#43258 — the flow designer reports each flow it wrote. One other
  // than the open one is a new flow (New similar): the menu counts it, so it is
  // announced as every other create is.
  const reportDraftSaved = editor.onDraftSaved;
  const onFlowSaved = React.useCallback(
    (saved?: { type: string; name: string }) => {
      reportDraftSaved?.(saved);
      if (saved && saved.name !== name) emitMetadataRefresh();
    },
    [reportDraftSaved, name],
  );
  if (opens.designer && host?.packageId && isPlatformObjectOfPackage(host.packageId, type, name)) {
    return <PlatformObjectDesigner name={name} organizationPackageId={host.packageId} editor={editor} />;
  }
  if (opens.designer && host?.packageId && type === 'object') {
    return <ObjectDesigner name={name} packageId={host.packageId} editor={editor} />;
  }
  if (opens.designer && host?.packageId && type === 'flow') {
    // objectstack#36903 — the flow designer, full-screen on the flow's address.
    return (
      <div className="h-full min-h-0" data-testid="studio-flow-designer">
        <AutomationsPillar
          packageId={host.packageId}
          flowName={name}
          readOnly={host.readOnly}
          customization={editor.customization}
          publishNonce={editor.publishNonce}
          onDraftSaved={onFlowSaved}
          onHeldEditChange={editor.onHeldEditChange}
        />
      </div>
    );
  }
  if (opens.formEditor && host?.packageId) {
    return (
      <StudioBundleItemEditor
        packageId={host.packageId}
        type={type}
        name={name}
        member={search.get(BUNDLE_MEMBER_PARAM) || undefined}
        readOnly={host.readOnly}
        customization={editor.customization}
        publishNonce={editor.publishNonce}
        onDraftSaved={editor.onDraftSaved}
        publishRefusal={editor.publishRefusalFor?.(type, name) ?? null}
        basePath={host.basePath}
      />
    );
  }
  // objectstack#37087 — a form opens Studio's form editor (its registered
  // `EditPage`), handed what only the area's surface holds: a read-only base's
  // customization, where a form the app ships is saved as a declared override.
  if (type === 'form' && host?.packageId) {
    return (
      <FormItemPage
        name={name}
        customization={editor.customization}
        publishNonce={editor.publishNonce}
        onDraftSaved={editor.onDraftSaved}
      />
    );
  }
  return <MetadataResourceEditPage />;
}

/**
 * `<root>/:type/:name/history`: the item's history is its page's History tab
 * (objectstack#36901, decision 8), so the standalone address opens the item
 * on that tab, its query kept (`?package=`, `?member=`, the list context).
 * Cut from the path as it is spelled, so an encoded name stays encoded.
 *
 * A type whose item page is an editor of its own (`registerMetadataResource`'s
 * `EditPage`: the permission set's matrix) has no tabs on the cross-package
 * leg, and its History button opens this address there: it keeps the
 * standalone history page. On a package's leg every designer page has the
 * tabs: the object's (objectstack#36904) and the flow's (objectstack#36903),
 * and so has a permission set's or a position's Access page, so their
 * `/history` opens that tab like every item's.
 */
function AreaHistoryRedirect(): React.ReactElement {
  const { type = '', name = '' } = useParams<{ type: string; name: string }>();
  const { pathname, search } = useLocation();
  const host = useMetadataAreaHost();
  const params = new URLSearchParams(search);
  if (host?.packageId && isStudioAccessItemType(type)) {
    params.set(ITEM_TOOL_TAB_PARAM, 'history');
    return <Navigate to={studioAccessAreaAddress(host.packageId, type, name, params)} replace />;
  }
  const designerPage = areaItemOpensDesignerPage({ packageId: host?.packageId ?? null, type });
  const ownEditor = !designerPage && !!getMetadataResource(type)?.EditPage;
  if (ownEditor) return <MetadataResourceHistoryPage />;
  params.set(ITEM_TOOL_TAB_PARAM, 'history');
  return <Navigate to={{ pathname: pathname.replace(/\/history\/?$/, ''), search: `?${params}` }} replace />;
}

/**
 * `<root>/:type/new`. A read-only package takes no new item of its own:
 * objectstack#36897 — on a read-only base the create is its `.custom` pair's
 * (ADR-0146 D3), asked of the ensure door and opened there; where the door
 * refuses this caller (`customization.walled`), the package is a kernel
 * package (which has no pair), or there is no base to pair,
 * the create URL lands on the list, as before.
 */
function AreaCreate({ customization }: { customization: StudioBaseCustomization | null }): React.ReactElement {
  const { type = '' } = useParams<{ type: string }>();
  const host = useMetadataAreaHost();
  // objectstack#36906, decision 13 — a report is made on its app's
  // new-report page, which saves it in the package, or in a read-only base's
  // pair. Where the pair door is closed, or with no app to open, the area's
  // own create (which on a read-only base goes back to the list).
  if (type === 'report' && host?.packageId && (!host.readOnly || host.pairCreate)) {
    return (
      <StudioAreaAppOpen packageId={host.packageId} target={{ kind: 'new-report' }} fallback={<AreaOwnCreate customization={customization} />} />
    );
  }
  // objectstack#36907 — a dashboard is made in its app's design mode, in the
  // 「Add menu item」 picker, so it hangs in a menu (objectstack#36359): the
  // app opens with the mode entered and the picker on its dashboards. What
  // the mode saves goes to the package, or a read-only base's pair. With no
  // app to open, or on a phone, the area's own create, as for a report; the
  // list offers no New in either case (`useStudioDashboardNew`).
  if (type === 'dashboard' && host?.packageId && (!host.readOnly || host.pairCreate)) {
    return (
      <StudioAreaAppOpen packageId={host.packageId} target={{ kind: 'new-dashboard' }} fallback={<AreaOwnCreate customization={customization} />} />
    );
  }
  return <AreaOwnCreate customization={customization} />;
}

/** The area's own create: in the package, in a read-only base's pair, or none. */
function AreaOwnCreate({ customization }: { customization: StudioBaseCustomization | null }): React.ReactElement {
  const { type = '' } = useParams<{ type: string }>();
  const { search } = useLocation();
  const host = useMetadataAreaHost();
  if (host?.readOnly) {
    // objectstack#43585 — a type made on the item it extends has no create, so no pair is asked for one.
    if (customization && host.pairCreate && !isMadeOnExtendedItem(type)) {
      return <AreaPairedCreate type={type} search={search} customization={customization} />;
    }
    return <Navigate to={`${host.basePath}/${encodeURIComponent(type)}${search}`} replace />;
  }
  // objectstack#45242 — a permission set or a position is made in the Access
  // group's create dialog, which saves a draft: the package's, or on the
  // cross-package leg the one the person picks.
  if (isStudioAccessItemType(type)) {
    if (host?.packageId) return <Navigate to={studioAccessAreaAddress(host.packageId, type, null, search)} replace />;
    return <StudioAccessAreaCreate type={type} listPath={`${host?.basePath ?? studioMetadataAreaPath(STUDIO_ALL_PACKAGES_SEGMENT)}/${type}${search}`} />;
  }
  // Keyed by type: the create page holds its draft for its own life, and one
  // type's half-filled create must never open as another's (objectstack#43258).
  return <MetadataResourceEditPage key={type} createMode />;
}

/** The create of a read-only base's pair: the ensure door names the pair (creating it on first use), then its create opens. */
function AreaPairedCreate({
  type,
  search,
  customization,
}: {
  type: string;
  search: string;
  customization: StudioBaseCustomization;
}): React.ReactElement {
  const locale = useMetadataLocale();
  const [answer, setAnswer] = React.useState<{ to: string } | { error: string } | null>(null);
  // Asked once per create: the surface may hand a new `customization` on any render.
  const ensureRef = React.useRef(customization.ensurePackage);
  ensureRef.current = customization.ensurePackage;
  React.useEffect(() => {
    let cancelled = false;
    ensureRef.current().then(
      (pair) => {
        if (cancelled) return;
        const query = new URLSearchParams(search);
        query.set('package', pair.packageId);
        setAnswer({ to: `${studioMetadataAreaPath(pair.packageId)}/${encodeURIComponent(type)}/new?${query.toString()}` });
      },
      (e: unknown) => {
        if (!cancelled) setAnswer({ error: e instanceof Error ? e.message : String(e) });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [type, search]);
  if (answer && 'to' in answer) return <Navigate to={answer.to} replace />;
  if (answer) {
    return (
      <div role="alert" className="p-6 text-sm text-destructive" data-testid="studio-area-pair-create-refused">
        {answer.error}
      </div>
    );
  }
  return <AreaLoading locale={locale} />;
}

/** The type an area address names (`<root>/:type/…`), decoded, or `null` at the root or on an undecodable segment. */
export function areaRouteType(pathname: string, basePath: string): string | null {
  if (pathname !== basePath && !pathname.startsWith(`${basePath}/`)) return null;
  const first = pathname.slice(basePath.length).split('/').filter(Boolean)[0];
  if (!first) return null;
  try {
    return decodeURIComponent(first);
  } catch {
    return null;
  }
}

/**
 * objectstack#42003 — above a Setup-written type's list and items: Studio
 * only lists them, and the way to change one is Setup's page, linked for
 * whoever may open Setup.
 */
function SetupWrittenStrip({ setupPath, locale }: { setupPath: string | null; locale: string }): React.ReactElement {
  return (
    <div
      role="note"
      data-testid="studio-area-setup-written"
      className="flex shrink-0 items-center gap-2 border-b bg-muted/40 px-4 py-2 text-xs text-muted-foreground"
    >
      <Badge variant="outline" className="font-normal text-muted-foreground">
        {t('engine.studio.pkg.readonly', locale)}
      </Badge>
      {setupPath && (
        <Link to={setupPath} className="font-medium text-foreground underline-offset-4 hover:underline" data-testid="studio-area-setup-written-link">
          {t('engine.studio.area.assignments.open', locale)}
        </Link>
      )}
    </div>
  );
}

/** What the Setup page of a type holds, in one sentence. */
const COUNTERPART_TEXT: Readonly<Record<SetupCounterpartType, string>> = {
  form: 'engine.studio.setupCounterpart.form',
  flow: 'engine.studio.setupCounterpart.flow',
  assignment_rule: 'engine.studio.setupCounterpart.assignmentRule',
};

/**
 * objectstack#47493 — above the list of a type that Setup administers: what
 * Setup's page holds, and the link there, which comes back to this list.
 * No sentence for a reader who may not open that page, or where the deployment
 * does not serve the object it lists (approvals not installed).
 *
 * A page that Setup opened, a list or an item, draws the way back to the Setup
 * page it was opened from, in the link's place.
 */
function SetupCounterpartStrip({ type, list, locale }: { type: SetupCounterpartType; list: boolean; locale: string }): React.ReactElement | null {
  const { pathname, search, state } = useLocation();
  const { objects } = useMetadata() as { objects?: Array<{ name?: unknown } | null> };
  const back = readSetupArrival(state);
  const page = setupCounterpartPath(type, useStudioEntryPermissions(), `${pathname}${search}`);
  const object = setupCounterpartObject(type);
  const to = list && (!object || objects?.some((o) => o?.name === object)) ? page : null;
  if (!to && !back) return null;
  const link = 'whitespace-nowrap font-medium text-primary underline-offset-4 hover:underline';
  return (
    <div
      role="note"
      data-testid="studio-area-setup-counterpart"
      className="flex shrink-0 items-start justify-between gap-3 border-b bg-muted/40 px-4 py-2 text-xs text-muted-foreground sm:px-6"
    >
      {to && (
        <p className="min-w-0">
          {t(COUNTERPART_TEXT[type], locale)}
          {!back && (
            <>
              {' '}
              <Link to={to} className={link} data-testid="studio-area-setup-counterpart-link">
                {t('engine.studio.setupCounterpart.open', locale)}
              </Link>
            </>
          )}
        </p>
      )}
      {back && (
        <Link to={back} className={`${link} inline-flex shrink-0 items-center gap-1`} data-testid="studio-area-setup-return">
          <ArrowLeft className="h-3 w-3" aria-hidden="true" />
          {t('engine.studio.setupCounterpart.back', locale)}
        </Link>
      )}
    </div>
  );
}

export interface StudioMetadataAreaProps {
  /** The package the area is open on, or `null` for the cross-package leg. */
  packageId: string | null;
  /**
   * objectstack#28569 — on a read-only base, what the surface customizes it
   * with (the Interfaces pillar's `StudioBaseCustomization`): the form editor
   * offers Customize from it. `null` otherwise.
   */
  customization?: StudioBaseCustomization | null;
  /** Bumped by the header's Publish: the form editor re-reads what is served. */
  publishNonce?: number;
  /** Told when the form editor saves a draft, so the header's pending count follows it. */
  onDraftSaved?: (saved?: { type: string; name: string }) => void;
  /**
   * objectstack#30064 — what the header's last Publish refused for an item,
   * kept until it is resolved (objectstack#26730): the form editor shows it
   * at the item it refused.
   */
  publishRefusalFor?: (type: string, name: string) => StudioRefusal | null;
  /** objectstack#36904, objectstack#36903 — handed to the object and flow designers (`AreaEditorProps`). */
  onHeldEditChange?: (clause: string | null) => void;
  onReviewChanges?: () => void;
}

export function StudioMetadataArea({
  packageId,
  customization = null,
  publishNonce = 0,
  onDraftSaved,
  publishRefusalFor,
  onHeldEditChange,
  onReviewChanges,
}: StudioMetadataAreaProps): React.ReactElement {
  const { pathname, search, state } = useLocation();
  const locale = useMetadataLocale();
  // objectstack#37565 — whoever may open Setup has the leg's directory there.
  const toSetup = holdsSetupAccess(useStudioEntryPermissions());
  const segment = packageId ?? STUDIO_ALL_PACKAGES_SEGMENT;
  const basePath = studioMetadataAreaPath(segment);
  // The courtesy gate the pillars apply, read for the area from the listed
  // manifests (see the hook). Unknown stays ungated, as on the pillars: the
  // server's write gate is the authority, and a failed probe must not lock an
  // author out of a writable package.
  const { writable, kernel, admittedTypes } = useListedPackageWritable(packageId);
  // objectstack#42003 — the type the address names (`<root>/:type/…`). A
  // Setup-written type (`STUDIO_SETUP_WRITTEN_TYPES`) is listed and opened
  // read-only on any package, its own pair included, and never created in the
  // pair: Setup is its one write door (rulings 7865852152, 7867516071).
  const routeType = areaRouteType(pathname, basePath);
  const setupWritten = isStudioSetupWrittenType(routeType ?? undefined);
  const onList = pathname.replace(/\/+$/, '') === `${basePath}/${routeType}`;
  const readOnly = (packageId !== null && writable === false) || setupWritten;
  // objectstack#36897 — the list offers a create exactly where `AreaCreate`
  // opens one in the pair; never on a kernel package, which has none.
  const pairCreate = readOnly && !setupWritten && !kernel && !!customization && !customization.walled;
  const host = React.useMemo<MetadataAreaHost>(
    () => ({
      packageId,
      readOnly,
      basePath,
      ...(pairCreate ? { pairCreate } : {}),
      // objectstack#40333 — the organization customization package's list
      // offers no create of a type it does not take.
      ...(admittedTypes ? { admittedTypes } : {}),
    }),
    [packageId, readOnly, basePath, pairCreate, admittedTypes],
  );
  // objectstack#27518 — Studio's New dataset beside a dataset picker (the
  // dashboard widget inspector the generic item page draws): offered on a
  // writable package, saving its draft there. A read-only package and the
  // cross-package leg have no package to save in, so no entry; nor does Setup,
  // which mounts the same pages with no area around them.
  const datasetAuthoring = React.useMemo<StudioDatasetAuthoring | null>(
    () => (packageId !== null && !readOnly ? { packageId, onDraftSaved } : null),
    [packageId, readOnly, onDraftSaved],
  );
  const editor: AreaEditorProps = {
    customization,
    publishNonce,
    onDraftSaved,
    publishRefusalFor,
    onHeldEditChange,
    onReviewChanges,
  };

  // The query names the leg (`areaLocationRedirect`). Settled before any page
  // mounts, so no page reads a scope the URL is about to change.
  const rest = pathname.startsWith(basePath) ? pathname.slice(basePath.length).replace(/^\/+/, '') : '';
  // objectstack#37565 — the cross-package leg's directory is Setup's page now
  // (ADR-0084, amended 2026-11-26): its addresses land there, once, whether
  // the URL is on the leg or the leg is where its query sends it. A principal
  // who may not open Setup keeps them here, on the leg.
  // objectstack#40005 — the redirect only settles the address, so a page's
  // arrival (a "New similar" copy's landing strip, riding the navigation's
  // state) crosses it: a replace with no state would land the page bare.
  const redirect = areaLocationRedirect(segment, rest, search);
  if (redirect) return <Navigate to={toSetup ? studioAddressAfterSetupMove(redirect) : redirect} replace state={state} />;
  const moved = toSetup && segment === STUDIO_ALL_PACKAGES_SEGMENT ? studioAllLegSetupRedirect(rest, search) : null;
  if (moved) return <Navigate to={moved} replace />;
  // A page must not offer a write before the package's state is known.
  if (packageId !== null && writable === undefined) return <AreaLoading locale={locale} />;

  return (
    <MetadataAreaHostContext.Provider value={host}>
      <StudioDatasetAuthoringContext.Provider value={datasetAuthoring}>
        <div className="flex h-full flex-col overflow-hidden" data-testid="studio-metadata-area">
          {setupWritten && (
            <SetupWrittenStrip setupPath={toSetup ? studioSetupWrittenTypePath(routeType ?? undefined) : null} locale={locale} />
          )}
          {isSetupCounterpartType(routeType) && <SetupCounterpartStrip type={routeType} list={onList} locale={locale} />}
          <div className="min-h-0 flex-1 overflow-hidden">
          <React.Suspense fallback={<AreaLoading locale={locale} />}>
            {/* objectstack#42404 — an AI-service type's address on a deployment with no AI service. */}
            <AiServiceTypeGate type={routeType}>
            <Routes>
              <Route index element={<MetadataDirectoryPage />} />
              <Route path="_diagnostics" element={<MetadataDiagnosticsPage />} />
              <Route path="datasource/*" element={<Navigate to={setupDatasourcesPath(packageId)} replace />} />
              <Route path=":type" element={<MetadataResourceListPage />} />
              <Route path=":type/new" element={<AreaCreate customization={customization} />} />
              <Route path=":type/:name" element={<AreaItem editor={editor} />} />
              <Route path=":type/:name/history" element={<AreaHistoryRedirect />} />
            </Routes>
            </AiServiceTypeGate>
          </React.Suspense>
          </div>
        </div>
      </StudioDatasetAuthoringContext.Provider>
    </MetadataAreaHostContext.Provider>
  );
}
