/**
 * Console ObjectView
 *
 * Thin wrapper around the plugin-view ObjectView that adds:
 * - Multi-view resolution from objectDef.listViews
 * - MetadataInspector toggle
 * - Drawer for record detail preview
 * - useObjectActions for toolbar create button
 * - ListView delegation for non-grid view types (kanban, calendar, chart, etc.)
 */

import { useMemo, useState, useCallback, useEffect, useRef, lazy, Suspense, type ReactNode } from 'react';
import { useParams, useSearchParams, useNavigate, useLocation, useHref, createSearchParams } from 'react-router-dom';
import { resolveAffordance, type FilterTokenScope, type SchemaLike } from '@object-ui/core';
import { useObjectListLayout } from './listLayoutStore.js';
/**
 * objectstack#36395 — the list layouts that hold no selection of several
 * records, and so offer no bulk Change Owner: every layout `ListView` draws
 * with records as items except the grid. An unknown type is not here: the list
 * draws it as a grid, which does select.
 */
const LAYOUTS_WITHOUT_BULK_SELECTION: ReadonlySet<string> = new Set(['kanban', 'calendar', 'gallery', 'timeline', 'gantt', 'map', 'tree']);

const ImportWizard = lazy(() =>
  import('@object-ui/plugin-grid').then((m) => ({ default: m.ImportWizard })),
);
import { ObjectView as PluginObjectView, ManageViewsDialog } from '@object-ui/plugin-view';
// Plugin registration is handled by the host app (e.g. apps/console/src/main.tsx
// uses ComponentRegistry.registerLazy so heavy plugins stay code-split).
// Do NOT add eager `import '@object-ui/plugin-*'` side-effect imports here.
import { CheckSquare, Info, Plus } from 'lucide-react';
import { DropdownMenuItem, ObjectIconTile } from '@object-ui/components';
import { CalendarSubscribeButton } from './CalendarSubscribeDialog.js';
import { requestListSelection, useListPageSelectable, useListPageSelecting } from '@object-ui/plugin-grid';
import type { ListToolbarTrailingState } from '@object-ui/plugin-list';
import { usePublishPhonePageBar } from '../layout/PhonePageBar.js';
import { useObjectListFavorite } from '../layout/SidebarItemMenu.js';
import { useMetaItemRefusal } from '../hooks/useMetaItemRefusal.js';
import { useTenancyPosture } from '../hooks/useTenancyPosture.js';
import { useServedViewItems } from '../hooks/useServedViewItems.js';
import { servedObjectLabel, servedObjectPluralLabel } from '../hooks/servedObjectLabel.js';
import type { DataSource } from '@object-ui/types';
import { MetadataPanel, useMetadataInspector } from './MetadataInspector.js';
import { useObjectViewComments } from './objectViewComments.js';
// objectstack#33293: the view config panel loads with the first list, not with
// the console. Statically, it held the view-variant inspector, `SchemaForm` and
// the Studio form widgets in the EAGER closure, so a dashboard route downloaded
// them too. objectstack#37444: it mounts the first time it is opened, not with
// every list, so the list's first screen no longer fetches it (see
// `useOpenedOnce` below).
const ViewConfigPanel = lazy(() =>
  import('./ViewConfigPanel.js').then((m) => ({ default: m.ViewConfigPanel })),
);
import { useMetadataClient } from './metadata-admin/useMetadata.js';
import { dropPublishedViewList } from './metadata-admin/viewListDrop.js';
// objectstack#33582: the create-view dialog loads with the first list, as the
// view config panel above does. Statically, it held the dataset catalogue and,
// through it, the Studio `en` string namespace in the EAGER closure.
// objectstack#37444: like the panel, it mounts on its first opening.
const CreateViewDialog = lazy(() =>
  import('./CreateViewDialog.js').then((m) => ({ default: m.CreateViewDialog })),
);

import { useOpenedOnce } from '../hooks/useOpenedOnce.js';
import {
  usePreviewDrafts,
} from '../preview/PreviewModeContext.js';
import { IDENTITY_IMPORT_WRITE_MODES } from './identityImport.js';
import { IdentityImportOptions, IdentityImportResultExtra, IdentityImportUnitLabel, identityImportFields } from './IdentityImportPanels.js';
import { ManagedUsersInviteLine } from './managedEnvironmentUsers.js';
import { InstalledItemsNote } from './installedItemsNote.js';
import { ApprovalFlowsLine } from './setup/studioCounterpartLine.js';
import { importTargetFields } from './importTargetFields.js';
import { resolveViewId } from '../utils/resolveViewId.js';
import { usePhoneViewport } from '../hooks/usePhoneViewport.js';
import { studioPackageId } from '../utils/appRoute.js';
import { usePinnedListView } from './pinnedListView.js';
import { defaultListViewId, isSavedViewId, viewRowId } from '../utils/viewIdentity.js';
import { usePackageSaveRead } from '../hooks/useStudioDesignGate.js';
import { useCustomizeDoorWalled } from './studio-design/customizeOverride.js';
import { useObjectActions } from '../hooks/useObjectActions.js';
import { useObjectTranslation, useObjectLabel } from '@object-ui/i18n';
import { usePermissions } from '@object-ui/permissions';
import { useAuth, useWorkspaceAdminStatus } from '@object-ui/auth';
import { ActionProvider, useActionTextLocalizer, RelatedRecordActionsProvider, notifyDataChanged, usePredicateScope, useSpecUiRenderSchemasWhen, useDefinitionsRevision } from '@object-ui/react';
import { toast } from 'sonner';
import { useConsoleActionRuntime } from '../hooks/useConsoleActionRuntime.js';
import {
    VIEW_TYPE_ICONS,
    FALLBACK_USER,
} from './objectViewHelpers.js';
import {
    ALL_RECORDS_VIEW_ID,
    defaultListColumnsFromObject,
    loadViewOverrides,
    buildViewTabs,
} from './objectViewTabs.js';
import { ObjectNotFoundState } from './objectViewChrome.js';
import { useObjectViewLiveData } from './objectViewLiveData.js';
import { useObjectViewIdentity } from './objectViewIdentity.js';
import { useOrganizationRoleColumn } from './organizationRoleColumn.js';
import { useObjectViewRecordNavigation } from './objectViewRecordNavigation.js';
import { useObjectViewToolbarAffordances } from './objectViewToolbarAffordances.js';
import { useObjectViewHeaderToolbar } from './objectViewHeaderToolbar.js';
import { useObjectViewListUrlState, useObjectViewUrlFilters } from './objectViewListUrlState.js';
import { useObjectViewTitleSwitcher } from './objectViewTitleSwitcher.js';
import { useObjectViewPluginSchema } from './objectViewPluginSchema.js';
import { useObjectViewHeaderChrome } from './objectViewHeaderChrome.js';
import {
    ListViewBarHostContext,
    OBJECT_VIEW_PAGE_COLUMN_ATTR,
    ObjectViewBarTrailing,
    ObjectViewMoreMenu,
    ObjectViewMoreMenuEntries,
    useDescriptionResident,
    ObjectViewPageHeader,
    type ObjectViewPageBarProps,
} from './objectViewPageHeader.js';
import { ObjectViewRecordOverlay } from './objectViewRecordOverlay.js';
import { useObjectViewListRenderer } from './objectViewListRenderer.js';
import { ListDraftActions, useToolbarFocusAfterReset } from './ListDraftActions.js';
import { viewSaveRefusalText } from './viewSaveRefusal.js';
import { listDraftPreference, listDraftScope, useListDraft } from './listDraftStore.js';
import { useObjectViewViewCrud, useRuntimeCreateApp } from './objectViewViewCrud.js';
import { designsSharedView, mayManageViews, sharedViewItemKey, useBuiltInListStaging, useSharedViewStaging, useViewSharing } from './objectViewViewSharing.js';
import { useDesignModeActive, useDesignModeChange } from '../layout/designMode.js';
import { designModeRecordSource, useDesignModeRecordRefusal, useHeldInDesignMode } from './designModeRecords.js';
import { sharedMappingDoors } from './objectViewSharedMapping.js';
import { useObjectViewNewField, useStagedPersonalColumns, viewWithColumn, viewWithoutStaged, listStateWithoutStaged, boardWithoutStaged } from './objectViewNewField.js';
import { useCanAuthorMetadata } from '../hooks/useCanAuthorMetadata.js';
import {
    PERSONAL_VIEW_OBJECT,
    buildInPlaceViewConfig,
    buildPersonalViewConfig,
    changeStoredPersonalView,
    layListStateOverView,
    personalViewEntry,
    personalViewFilterFields,
    personalViewPanelFilters,
    withUnservedLevels,
    usePersonalViews,
    type PersonalViewListState,
} from './personalViews.js';
import { useSavedListState } from './listToolbarFilterFold.js';
import { PersonalViewNameDialog } from './PersonalViewNameDialog.js';
import { ChangeOwnerDialog } from './ChangeOwnerDialog.js';
import { MoveCompanyDialog } from './MoveCompanyDialog.js';
import { recordsHaveCompany, useListMoveCompanyOffered } from './moveCompany.js';
import { changeOwnerEligibleRows, changeOwnerObjectOffer, useListChangeOwnerOffered } from './changeOwner.js';
import { listFieldGate, listUrlNeedsSchemas, parseListStateParams } from './userFilterUrlState.js';
import { FILTER_FOLD_REFUSAL_KEYS } from './viewFilterFold.js';
import { kanbanDraftToSave } from './objectViewOptions.js';
import { loadCapabilityAudience } from './capabilityAudience.js';

// objectstack#25992 slice 1: these module-level helpers moved to the sibling
// `objectView*.ts` modules above. Every name this file exported stays
// exported from here, so imports by path keep resolving.
export { declaredPrimaryToolbarAction, selectFilterParams } from './objectViewHelpers.js';
export { listRecordDetailUrl, listRecordActionsValue } from './objectViewRecordLinks.js';
export type { ListRecordRoutes } from './objectViewRecordLinks.js';
export {
    defaultListColumnsFromObject,
    buildAddViewSpec,
    sanitizeViewOverride,
    loadViewOverrides,
    buildViewTabs,
    setDefaultViewPatches,
    buildViewConfigSaveBody,
} from './objectViewTabs.js';

// objectstack#25992 slice 2: the view-options family and `dispatchViewPatches`
// moved to `./objectViewOptions.ts`; every name exported here before stays
// exported from here, except `storedLegacyOptions`, retired with the `options`
// bag it read (#25923).
export {
    timelineViewOptions,
    calendarViewOptions,
    ganttViewOptions,
    galleryViewOptions,
    kanbanViewOptions,
    dispatchViewPatches,
} from './objectViewOptions.js';

// objectstack#25992 slice 3: `ObjectNotFoundState` moved to `./objectViewChrome.tsx`
// and stays exported from here (`AppContent` imports it by this path).
export { ObjectNotFoundState } from './objectViewChrome.js';

/**
 * Props of the Console `ObjectView`, the route-level object surface
 * `@object-ui/app-shell` exports (objectui#7483).
 *
 * The parameter used to be a bare `any`, which erased the prop NAMES as well as
 * their values: a misspelled prop compiled clean and was silently dropped. As an
 * object type, JSX excess-property checking now refuses a name that is not here,
 * and the two required members are refused when omitted.
 *
 * Named `ConsoleObjectViewProps` rather than `ObjectViewProps` because
 * `@object-ui/plugin-view` already owns that name for its schema-driven view,
 * a different shape (objectui#6172: one authority per exported type name).
 */
export interface ConsoleObjectViewProps {
    /** The host's data adapter — the published `DataSource` contract. */
    dataSource: DataSource;
    /**
     * The app's object definitions. The view resolves the route's
     * `:objectName` against this list and renders the "object not found"
     * state when it is absent.
     */
    objects: any[];
    /** Opens a record for editing (the toolbar's and the drawer's edit action). */
    onEdit: (record: Record<string, unknown>) => void;
    /**
     * Bumped by the host to refetch the list after a change made outside this
     * view (for example a record saved in a form the host owns).
     */
    externalRefreshKey?: number;
}

export function ObjectView({ dataSource, objects, onEdit, externalRefreshKey }: ConsoleObjectViewProps) {
    const { objectName } = useParams();

    // Resolve the object definition up front. When it's missing we render the
    // "object not found" empty state *here*, before the inner component mounts.
    // This is the key to keeping the Rules of Hooks satisfied: ObjectViewInner
    // holds ~50 hooks and must call them unconditionally, so the missing-object
    // branch lives in this thin wrapper instead of as a mid-component early
    // return. The inner subtree then mounts/unmounts as a whole (object exists
    // ↔ doesn't) rather than toggling the number of hooks executed per render.
    const objectDef = objects.find((o: any) => o.name === objectName);
    if (!objectDef) return <ObjectNotFoundState objectName={objectName} />;

    return (
      <ObjectViewInner
        dataSource={dataSource}
        objects={objects}
        onEdit={onEdit}
        externalRefreshKey={externalRefreshKey}
      />
    );
}

/** The saved views until they are read, and after a read that failed: another empty list says there are none. */
const VIEWS_NOT_READ: any[] = [];

/** No stored view override has been read, as one identity: the views memo keys on it. */
const NO_VIEW_OVERRIDES: Record<string, any> = {};

/**
 * Inner ObjectView body. Only mounted by {@link ObjectView} once the object
 * definition is known to exist, so every hook below runs unconditionally on
 * every render of this component — no early return sits between hook calls.
 */
function ObjectViewInner({ dataSource, objects, onEdit: openRecordForm, externalRefreshKey }: ConsoleObjectViewProps) {
    // objectstack#46438 — in Design mode no record form opens: New, a row's
    // Edit, an empty calendar day. The page's other ways to write past the
    // list's data source (Import, the two bulk dialogs) are held as they open.
    const onEdit = useHeldInDesignMode(openRecordForm);
    const navigate = useNavigate();
    // The router's root href, basename included: the join every console host
    // publishing `recordHref` uses (`documentHref`, objectui#12233).
    const routerRootHref = useHref('/');
    const { appName, objectName, viewId } = useParams();
    const [searchParams, setSearchParamsNow] = useSearchParams();
    // The router's setter is a new function whenever the search changes, and
    // every list handler built on it (the URL state write-backs, the row
    // click, the pane's step) would change with it: a `?recordId=` change —
    // a row click, a step — would re-render the whole list (objectstack#27545).
    // One setter for the page's life, calling the latest one.
    const setSearchParamsRef = useRef(setSearchParamsNow);
    setSearchParamsRef.current = setSearchParamsNow;
    const location = useLocation();
    // objectstack#30850 — the router hands a functional update the params it
    // last RENDERED, and its navigation commits in a transition. Two writes
    // before that commit (a search term, then the list's own page reset that
    // term causes) would each start from the same params, and the second
    // would drop the first. So each write starts from the one before it until
    // the location moves (a new `location.key`, which every navigation makes).
    const locationKeyRef = useRef(location.key);
    locationKeyRef.current = location.key;
    const pendingSearchRef = useRef<{ locationKey: string; params: URLSearchParams } | undefined>(undefined);
    const setSearchParams = useCallback<typeof setSearchParamsNow>(
        (next, options) => setSearchParamsRef.current((rendered) => {
            const pending = pendingSearchRef.current;
            const base = pending && pending.locationKey === locationKeyRef.current
                ? new URLSearchParams(pending.params)
                : rendered;
            const params = createSearchParams(typeof next === 'function' ? next(base) : next);
            pendingSearchRef.current = { locationKey: locationKeyRef.current, params };
            return params;
        }, options),
        [],
    );
    const { showDebug } = useMetadataInspector();
    const { t, language } = useObjectTranslation();
    const { objectLabel, objectPluralLabel, objectDescription: objectDesc, viewLabel, viewEmptyState, actionParamText, fieldLabel, fieldOptionLabel } = useObjectLabel();
    // The views a server read served — `/meta/view`, and the object document's
    // own `listViews` — already translated: their labels are drawn as given,
    // every other view's through `viewLabel` (objectui#11295, objectui#11336).
    const servedViews = useServedViewItems();
    // label + confirmText + successMessage through ONE call (objectui#4265).
    const localizeActionTexts = useActionTextLocalizer();
    // ADR-0105: under group posture default list columns get a trailing
    // organization_id attribution column (reads span all the user's orgs).
    const orgAttribution = useTenancyPosture() === 'group';
    // ADR-0034: runtime view edits persist via the metadata draft/publish
    // model (the `sys_view` table is retired).
    const metadataClient = useMetadataClient();
    // objectstack#34908 — the catalog behind a shared view's 「Who sees this
    // view」 in the create card: the capabilities the environment knows, the
    // permission sets granting each and the positions holding them. The card
    // reads it only once the reader picks Shared.
    const loadViewAudience = useCallback(() => loadCapabilityAudience(metadataClient), [metadataClient]);

    // ADR-0037: in draft-preview mode (`?preview=draft`), `listViews()` reads
    // the draft-overlaid world so a view just created via "Add View" shows up
    // in the ViewTabBar before it is published. Normal mode sees published
    // views only (the publish gate stays intact).
    const previewDrafts = usePreviewDrafts();

    // Inline view config panel state (Airtable-style right sidebar)
    const [showViewConfigPanel, setShowViewConfigPanel] = useState(false);
    const [viewConfigPanelMode, setViewConfigPanelMode] = useState<'create' | 'edit'>('edit');
    // Airtable-style "Create view" dialog (type picker + name input)
    const [showCreateViewDialog, setShowCreateViewDialog] = useState(false);
    // Manage Views dialog (vertical sortable list of all views)
    const [manageViewsOpen, setManageViewsOpen] = useState(false);
    
    // Draft state for view config edits — cached locally, saved on demand
    const [viewDraft, setViewDraft] = useState<Record<string, any> | null>(null);
    
    // Admin users automatically get design tools (no toggle needed)
    const { user, activeOrganization } = useAuth();
    const { isAdmin } = useWorkspaceAdminStatus();
    const perms = usePermissions();
    // objectstack#36448 — who is offered the object's views to change: an
    // administrator holding `manage_metadata`, the capability every `view`
    // metadata write asks (`./objectViewViewSharing.ts`). Manage views, the
    // view settings panel, Create View, a Shared new view, and a saved view's
    // rename and save in place all read this one answer, so an organization
    // administrator without it is offered none of the writes the server
    // refuses with 403. `isAdmin` alone still gates what only reads.
    const canAuthorMetadata = useCanAuthorMetadata();
    const canManageViews = mayManageViews(isAdmin, canAuthorMetadata);
    const viewConfigPanelMounted = useOpenedOnce(showViewConfigPanel && canManageViews);
    const createViewDialogMounted = useOpenedOnce(showCreateViewDialog && canManageViews);
    
    // Get Object Definition. The outer ObjectView wrapper already guards the
    // missing-object case, so this always resolves while this component is
    // mounted — every hook below can therefore run unconditionally.
    const objectDef = objects.find((o: any) => o.name === objectName);

    // objectstack#35403 — the list's bulk Change Owner: offered where the
    // object offers the action and the caller holds the object's transfer
    // grant; the rows the switch's `visibleWhen` excludes are left out and
    // counted, and the server judges and reports every row it is sent.
    // Asked once a selection is open in this page's list, never on first paint.
    const [pageColumnEl, setPageColumnEl] = useState<HTMLDivElement | null>(null);
    const listSelecting = useListPageSelecting(pageColumnEl);
    const bulkChangeOwnerOffered = useListChangeOwnerOffered(objectDef as any, listSelecting);
    // The rows take a selection wherever the object offers the action — facts 1
    // and 2, read client-side with no request — so the question above can be
    // asked at all; the verdict then decides whether the bar draws the entry.
    const bulkChangeOwnerReachable = useMemo(() => changeOwnerObjectOffer(objectDef as any).enabled, [objectDef]);
    const changeOwnerScope = usePredicateScope();
    const [bulkChangeOwner, setBulkChangeOwner] = useState<{ rows: Record<string, unknown>[]; skipped: number } | null>(null);
    const openBulkChangeOwner = useCallback((records: any[]) => {
        const { eligible, skipped } = changeOwnerEligibleRows(objectDef as any, records ?? [], changeOwnerScope);
        setBulkChangeOwner({ rows: eligible, skipped });
    }, [objectDef, changeOwnerScope]);
    const onBulkChangeOwner = useHeldInDesignMode(openBulkChangeOwner);
    // objectstack#44086 — the list's Move to Another Company, reached and asked
    // for as Change Owner is, where the records have a company to show.
    const bulkMoveCompanyReachable = recordsHaveCompany(objectDef);
    const bulkMoveCompanyOffered = useListMoveCompanyOffered(objectDef as any, listSelecting);
    const [bulkMoveCompany, setBulkMoveCompany] = useState<Record<string, unknown>[] | null>(null);
    const onBulkMoveCompany = useHeldInDesignMode(setBulkMoveCompany);

    // The page's favorites entry, in the header's overflow menu (objectui#12427):
    // it pins the app's own navigation entry for this list when the app has one,
    // and keeps an `object:` favorite only for an object the app does not list.
    // The entry the list is starred under is named with the plural the title
    // reads (objectui#11733).
    // What this list is titled: a served object's label is already translated
    // (objectstack#30311), so it is drawn as given; the bundle is asked only
    // when the definition carries none. The header, the favorite and an
    // unlabelled view's tab all read this one function, so they agree.
    const listTitleOf = useCallback(
        (def: { name: string; label?: unknown; pluralLabel?: unknown }) => servedObjectPluralLabel(def, language, objectPluralLabel),
        [language, objectPluralLabel],
    );
    const listFavorite = useObjectListFavorite({
        appSegment: appName,
        objectName,
        label: listTitleOf(objectDef),
    });
    // A view stored with no `label` is named by the object's plural label, on
    // its tab and on the record page's way back alike (objectui#12774).
    const unlabelledViewText = listTitleOf(objectDef);

    // Refresh trigger — bumped after view CRUD or this page's own data writes.
    const [ownRefreshKey, setRefreshKey] = useState(0);
    /**
     * objectui#10572 — the page's refresh signal: its own counter plus the
     * console's `externalRefreshKey` (record-form save, undo, redo), summed IN
     * THE RENDER that receives the prop. Both only grow, so the sum moves
     * whenever either does, and every reader below sees an external bump in the
     * same commit as the prop.
     *
     * It used to be MIRRORED instead: a passive effect copied each external
     * bump into this counter one commit later. The console declares the same
     * undo / redo on the data-invalidation bus in the same tick as the bump,
     * and `ListView` reads that bus, so the mirror split one write into two
     * list reads — the bus nonce in one commit, `refreshTrigger` in the next.
     * PR objectui#10494's contract is that a writer's two notices land in one
     * render; summing here keeps this host inside it. ⛔ Do not reintroduce the
     * mirror, and do not add `externalRefreshKey` on top of a value that still
     * mirrors it — either one reaches the list twice.
     */
    const refreshKey = ownRefreshKey + (typeof externalRefreshKey === 'number' ? externalRefreshKey : 0);

    /**
     * objectui#10035 — this page learned that the object's DATA changed by a
     * path that is not a data-source write the console's
     * `useMutationInvalidationBridge` announces: a server action, flow or API
     * action (raw HTTP), an import (`importRecords` emits no `onMutation`), a
     * realtime event (another user's write), an explicit refresh action, or a
     * delete this page ran. The counter reaches `ListView`'s own rows as
     * `refreshTrigger`; the renderers that query for themselves (`ObjectGrid`,
     * `ObjectGantt`, `ObjectChart`) read the data-invalidation bus instead, so
     * the change is declared there too — AGENTS.md #8's corollary. It used to
     * reach them only by remounting the whole list.
     *
     * View CRUD (rename, pin, reorder, config save) keeps bumping the counter
     * alone: it changes the view's metadata, not the object's data, and the new
     * view config reaches every renderer as props.
     *
     * objectui#13057 — a refresh also re-reads the saved views from the server.
     * The adapter answers `listViews` from the published view list it stored
     * for this open, so the refresh drops that list first; the counter bump
     * then re-runs the saved-views read below, which asks the server again.
     */
    const refreshData = useCallback(() => {
        dropPublishedViewList(dataSource);
        setRefreshKey((k) => k + 1);
        if (objectDef.name) notifyDataChanged({ objectName: objectDef.name });
    }, [dataSource, objectDef.name]);

    // Shared console action runtime: confirm/param/result dialogs, the
    // authenticated api/flow/server-action handlers, SPA navigation, and the
    // paused screen-flow runner. The same runtime PageView mounts (#1605).
    // ObjectView additionally feeds its confirm/toast handlers into
    // useObjectActions below, so it consumes the hook directly (rather than the
    // ConsoleActionRuntimeProvider wrapper).
    const actionRuntime = useConsoleActionRuntime({
        dataSource,
        objects,
        objectName: objectDef.name,
        onRefresh: refreshData,
        // A `type: 'form'` action on the list opens its form in this app's
        // shell (objectui#13433).
        routeAppSegment: appName,
    });
    const { confirmHandler, toastHandler } = actionRuntime;

    // Resolve which generic CRUD affordances belong in the toolbar for
    // this object's lifecycle bucket (`managedBy`).  config tables show
    // New/Edit/Delete but no CSV Import; system / append-only / better-auth
    // hide the lot — those flows go through purpose-built actions on the
    // source record (e.g. "Submit for Approval" on an Opportunity creates
    // an `sys_approval_request`).  Permissions still gate the buttons.
    // [objectstack#3391] Intersect the bucket affordances with the server's effective API
    // operation set for this object (from /me/permissions apiOperations), so the
    // toolbar never offers Import/Export/New/Edit/Delete the server would 405.
    // `undefined` (unrestricted object / old backend) leaves affordances as-is.
    // objectui#12082: New and Import are the `listNew` / `listImport` rows of
    // the affordance-to-grant map (`resolveAffordance` in `@object-ui/core`),
    // which ANDs the caller's create grant onto that intersection itself and
    // surfaces the row's `userActions` predicates only when all three allow it.
    // The identity-import bypass below is independent of the `listImport` row.
    const { newVerdict, importVerdict } = useMemo(() => {
      const source = { objectSchema: objectDef as SchemaLike, objectName: objectDef.name, perms };
      return {
        newVerdict: resolveAffordance('listNew', source),
        importVerdict: resolveAffordance('listImport', source),
      };
    }, [objectDef, perms]);

    // objectstack#25992 slice 7: environment entitlements, the list actions and the
    // create and import toolbar verdicts moved to `./objectViewToolbarAffordances.ts`.
    const {
        isEnvironmentList,
        environmentEntitlements,
        listActions,
        localizedToolbarActions,
        objectCanCreate,
        createVisible,
        createDisabled,
        listAddRecordOpensCreate,
        pageOffersCreate,
        objectCanImport,
        importVisible,
        importDisabled,
    } = useObjectViewToolbarAffordances({
        objectDef,
        dataSource,
        actionRuntime,
        refreshKey,
        perms,
        localizeActionTexts,
        newVerdict,
        importVerdict,
    });

    // Externally-triggered refreshes (e.g. global ModalForm submit, undo, redo)
    // reach every `refreshKey` reader through the sum declared with the counter
    // above (objectui#10572), not through a mirroring effect.

    // Import wizard open/close state — toolbar entry triggers it.
    const [showImport, setShowImport] = useState(false);
    const openImport = useHeldInDesignMode(setShowImport);

    // objectstack#25992 slice 5: identity import and the managed-environment Users
    // marker moved to `./objectViewIdentity.tsx`.
    const {
        identityImportEnabled,
        managedUsers,
        managedUserMarker,
        identityPasswordPolicy,
        setIdentityPasswordPolicy,
        identityDataSource,
    } = useObjectViewIdentity({ objectDef, isAdmin, dataSource, refreshKey, t, actionRuntime });

    // ─── User-defined views (metadata overlay) ──────────────────────────
    // Saved views created via the ViewConfigPanel ("Add View") live in the
    // metadata overlay (`/meta/view`). We fetch them via `listViews` and merge
    // into `views` so the ViewTabBar renders them alongside metadata-defined
    // listViews.
    //
    // objectstack#47154 — held WITH the object they were read for. One mounted
    // page walks from object to object, and the next object's answer lands after
    // its first list read: until then the previous object's rows are not read,
    // or its default view opens on the next object and asks it for the wrong
    // columns.
    const [savedViewsRead, setSavedViewsRead] = useState<{ of?: string; rows: any[] }>({ rows: VIEWS_NOT_READ });
    const savedViews = savedViewsRead.of === objectName ? savedViewsRead.rows : VIEWS_NOT_READ;

    // objectstack#29635 — the reader's own views of this object, My views
    // (`sys_personal_view` rows, `./personalViews.ts`). They join the list's
    // views below, so the switcher, the pin and the address resolve them like
    // any other view; a reader the server grants nothing reads none.
    const personalViews = usePersonalViews({ dataSource, objectName: objectDef.name, userId: user?.id, perms });
    const personalViewIds = useMemo(
        () => new Set(personalViews.views.map((v) => v.id)),
        [personalViews.views],
    );

    // objectstack#35955 — the reader's list LAYOUT for this object, in this
    // browser only (`./listLayoutStore.ts`): the tab order, and per view the
    // column widths and the row height. Never written to the server or into
    // the shared view: the view's authored values stay every other reader's.
    const listLayout = useObjectListLayout(objectName);
    // Content keys, not identities (AGENTS.md #10): the views memo and the list
    // relay re-run when the reader's tab order changes, and on nothing else.
    const prefViewOrderKey = JSON.stringify(listLayout.layout.viewOrder ?? []);
    // objectstack#48074 — a view published while the list is open is read again, in place.
    const definitionsRevision = useDefinitionsRevision();
    useEffect(() => {
        let cancelled = false;
        const setSavedViews = (rows: any[]) => setSavedViewsRead({ of: objectName, rows });
        if (!objectName) {
            setSavedViews(VIEWS_NOT_READ);
            return;
        }
        // Read saved views from the metadata overlay (`/meta/view`) via the
        // adapter's `listViews`. Adapters without it surface no saved views.
        if (typeof (dataSource as any)?.listViews === 'function') {
            (dataSource as any).listViews(objectName, { previewDrafts })
                .then((rows: any[]) => {
                    if (cancelled) return;
                    // Normalize: ensure each view has an `id` for ViewTabBar
                    // (which is name-keyed downstream).
                    //
                    // objectui#11013 — no `objectName` is stamped here any more.
                    // It was read `sv.objectName || sv.object`, the undeclared
                    // spelling first, and no reader of this array consumed the
                    // stamp: the handlers act on the route's `objectName`. What
                    // it did do was ride a saved view's whole-body toolbar save
                    // back into the stored row, an undeclared key the console
                    // itself minted. The row's bound object is its declared
                    // `object`, which `listViews()` carries.
                    const normalized = (rows || []).map((sv: any) => ({
                        ...sv,
                        // Overlay rows are keyed by `name`. Prefer that as the
                        // tab id so a duplicate's `id` field (which may have
                        // been copied verbatim from the source artifact) does
                        // not collide with the source's view id during dedup.
                        // `viewRowId` owns that rule for every consumer of this
                        // array too, so the key written here and the key read
                        // back cannot drift apart (objectui#4211).
                        id: viewRowId(sv),
                    }));
                    setSavedViews(normalized);
                })
                .catch((err: any) => {
                    console.error('[ObjectView] Failed to load overlay views:', err);
                    if (!cancelled) setSavedViews(VIEWS_NOT_READ);
                });
            return () => { cancelled = true; };
        }
        // No overlay API available (e.g. a minimal adapter / test mock) → no
        // saved views. The retired `sys_view` table is no longer read.
        setSavedViews(VIEWS_NOT_READ);
        return () => { cancelled = true; };
    }, [dataSource, objectName, refreshKey, previewDrafts, definitionsRevision]);

    // Persisted per-view config overrides: the rows stored under a view's id,
    // separately from `objectDef.listViews` (the embedded definition) — an
    // explicit save's, and the personalization overlays an earlier console's
    // toolbar wrote (that write retired in objectui#12504; the rows at rest are
    // still read). Org-wide shared settings (objectstack#7494's ruling), not a
    // per-user preference. Keyed by viewId → partial view config to merge.
    //
    // Reading strategy (batch first, per-view fallback) lives in the exported
    // `loadViewOverrides` above so it can be pinned directly — see its doc for
    // why an empty batch result is authoritative but a rejected one is not.
    //
    // Held with their object too (objectstack#47154): two objects may declare
    // a view under one id, and a row read for one never lies over the other's.
    const [viewOverridesRead, setViewOverridesRead] = useState<{ of?: string; map: Record<string, any> }>({ map: NO_VIEW_OVERRIDES });
    const viewOverrides = viewOverridesRead.of === objectName ? viewOverridesRead.map : NO_VIEW_OVERRIDES;
    useEffect(() => {
        let cancelled = false;
        const setViewOverrides = (map: Record<string, any>) => setViewOverridesRead({ of: objectName, map });
        if (!dataSource || !objectName) {
            setViewOverrides(NO_VIEW_OVERRIDES);
            return;
        }
        // `listViews` is canonical (#5362; @objectstack/spec declares only camelCase). The
        // `list_views` leg is a compatibility READ for stored pre-settlement documents
        // (that stock has never been censused: objectstack#7917). Never WRITE the snake key.
        const definedViews = (objectDef.listViews || objectDef.list_views || {}) as Record<string, any>;
        const ids = Object.keys(definedViews);
        // Include the primary view id so overrides apply to it too. Its identity
        // comes from the view composer (objectui#3770) — the same id the override
        // was persisted under, since a view's stored row is named by its view id.
        const primaryId = defaultListViewId(objectDef.name, (objectDef as any).list);
        if (primaryId && !ids.includes(primaryId)) ids.unshift(primaryId);
        if (ids.length === 0) {
            setViewOverrides(NO_VIEW_OVERRIDES);
            return;
        }

        loadViewOverrides(dataSource, objectName, ids).then((map) => {
            if (!cancelled) setViewOverrides(map);
        });
        return () => { cancelled = true; };
    }, [dataSource, objectName, objectDef.listViews, objectDef.list_views, (objectDef as any).list, refreshKey, definitionsRevision]);

    // Resolve Views from objectDef.listViews (camelCase per @objectstack/spec)
    const { list: views, derivedColumnViewIds } = useMemo(() => {
        // Default columns for the auto-generated "所有记录" view (and any saved
        // grid view with no explicit columns). `highlightFields` (ADR-0085) wins;
        // otherwise the first business fields — framework-injected system / audit
        // / ownership columns (notably the non-readonly `owner_id`) are excluded
        // by the shared classifier. #2702 applied this to ObjectGrid /
        // InterfaceListPage; this view resolves its columns here (#2777).
        const resolveDefaultColumns = (): string[] =>
            defaultListColumnsFromObject(objectDef, 5, { orgAttribution });

        const viewList = buildViewTabs({
            definedViews: objectDef.listViews || objectDef.list_views || {},
            primary: (objectDef as any).list,
            primaryId: defaultListViewId(objectDef.name, (objectDef as any).list),
            savedViews,
            viewOverrides,
            // No `columns` here: the fill below derives them, and records
            // the tab as one whose columns the author never declared.
            fallbackTab: () => ({
                id: ALL_RECORDS_VIEW_ID,
                label: t('console.objectView.allRecords'),
                type: 'grid',
            }),
            onlyAddedListsOf: (objectDef as any)._onlyAddedLists ? objectDef.name : undefined,
        });
        // The reader's own views, after the object's (objectstack#29635). A
        // row id never carries a `.`, so it never names a package view; one
        // that collides with a view id here is not added a second time.
        for (const personal of personalViews.views) {
            if (!viewList.some((v) => v.id === personal.id)) viewList.push(personalViewEntry(personal) as (typeof viewList)[number]);
        }

        // Apply default columns to any grid-like view that has no explicit
        // columns (e.g. saved views created via "Add View" before the user
        // configured fields). Without this, the grid renders an empty header
        // row and the data fetch omits a `select` clause.
        //
        // objectui#10694 — the fill DRAWS defaults; it does not DECLARE a
        // projection. `ListViewSchema.columns` (spec source at objectstack
        // `origin/main`, objectstack#19598): "An empty list declares no
        // projection, so neither of them applies" — `hiddenFields` and
        // `fieldOrder`. So every tab filled here is recorded, and the relay
        // applies neither key to it (see `activeViewDeclaresColumns`). An
        // ABSENT `columns` reads the same as an empty one: the spec requires
        // the key, so absence declares no projection either.
        const GRID_LIKE = new Set(['grid', 'list', 'table']);
        const derived = new Set<string>();
        for (const v of viewList) {
            if (!GRID_LIKE.has(v.type)) continue;
            if (!Array.isArray(v.columns) || v.columns.length === 0) {
                v.columns = resolveDefaultColumns();
                derived.add(v.id);
            }
        }

        // Stable sort: respect the user's own view-order preference (for both
        // metadata and saved views; `listLayout`). Falls back
        // to: metadata views first in declared order, then saved views by
        // `sortOrder` / created_at — the authored order, every user's default.
        const indexOf = new Map(viewList.map((v, i) => [v.id, i]));
        const userOrder: string[] = JSON.parse(prefViewOrderKey);
        const userOrderIndex = new Map(userOrder.map((id, i) => [id, i]));
        viewList.sort((a, b) => {
            const aUser = userOrderIndex.get(a.id);
            const bUser = userOrderIndex.get(b.id);
            if (aUser !== undefined && bUser !== undefined) return aUser - bUser;
            if (aUser !== undefined) return -1;
            if (bUser !== undefined) return 1;
            const aSaved = savedViews.find((sv: any) => viewRowId(sv) === a.id);
            const bSaved = savedViews.find((sv: any) => viewRowId(sv) === b.id);
            const aHasOrder = aSaved && typeof aSaved.sortOrder === 'number';
            const bHasOrder = bSaved && typeof bSaved.sortOrder === 'number';
            // Only an explicit user `sortOrder` should reorder views away from
            // the metadata-declared sequence. A bare overlay row (no sortOrder)
            // must not demote a metadata view: that would break primary-view
            // promotion (which relies on declared order) for objects whose
            // overlay seeded a baseline `sys_view` row without sort info.
            if (aHasOrder && bHasOrder) {
                if (aSaved.sortOrder !== bSaved.sortOrder) {
                    return aSaved.sortOrder - bSaved.sortOrder;
                }
                return (aSaved.created_at || '').localeCompare(bSaved.created_at || '');
            }
            if (aHasOrder) return -1;
            if (bHasOrder) return 1;
            return (indexOf.get(a.id) ?? 0) - (indexOf.get(b.id) ?? 0);
        });

        return { list: viewList, derivedColumnViewIds: derived };
    }, [objectDef, savedViews, viewOverrides, t, orgAttribution, prefViewOrderKey, personalViews.views]);

    // Active View State — merge saved draft if available for this view.
    // Resolution priority: URL viewId → ?view= → the reader's pinned view →
    // user-marked default → first.
    const defaultViewId = useMemo(() => {
        const def = views.find((v: any) => v.isDefault);
        return def?.id;
    }, [views]);
    // objectstack#27594 — the view this reader pinned for the object (📌 in the
    // title's view switcher), kept per object in the reader's workspace
    // preferences. A pin naming a view the list no longer offers is no pin.
    // Kept per organization (objectstack#36244): the pin can name a personal
    // view, which exists in one organization only.
    const [pinnedViewChoice, setPinnedViewChoice] = usePinnedListView(objectDef.name);
    const pinnedViewId = useMemo(
        () => resolveViewId(pinnedViewChoice, views.map((v: any) => v.id), objectDef.name) ?? null,
        [pinnedViewChoice, views, objectDef.name],
    );
    // Canonical view ids are fully qualified (`<object>.<viewKind>`, see
    // MetadataProvider), but nav items emit `viewName` verbatim — usually
    // the short form — and legacy embedded listViews carry bare keys (incl.
    // the `'all'` fallback). Resolve the URL-requested name in both
    // directions, and never swallow a miss silently (#2217).
    const requestedViewId = viewId || searchParams.get('view') || undefined;
    const resolvedViewId = useMemo(
        () => resolveViewId(requestedViewId, views.map((v: any) => v.id), objectDef.name),
        [requestedViewId, views, objectDef.name],
    );
    useEffect(() => {
        if (requestedViewId && !resolvedViewId) {
            console.warn(
                `[ObjectView] Requested view "${requestedViewId}" not found on object "${objectDef.name}"; ` +
                `falling back to the default view. Known views: ${views.map((v: any) => v.id).join(', ')}`,
            );
        }
    }, [requestedViewId, resolvedViewId, objectDef.name, views]);
    // objectui#12112 — a requested view that missed may be one the server
    // refuses this caller: `/meta/view` lists only the views they may open
    // (objectstack#22731), so the switcher never carries it, while a URL still
    // can. The by-name read tells a refusal from absence. It is asked by the
    // canonical `OBJECT.KEY` name that route addresses a view item by (a short
    // name is the key), and not in draft preview, whose list is the draft
    // world while the probe reads the published one. A refusal replaces the
    // list below; any other answer keeps the fall-back to the default view.
    // objectstack#29635 — while the reader's own views are being read, a
    // requested or pinned view the list does not hold yet may be one of them:
    // the list waits for that read (`awaitingPersonalViews`), and the refusal
    // probe is not asked. Any other open paints at once, and My views joins
    // the switcher when the read lands.
    const personalViewsLoading = personalViews.status === 'loading';
    const awaitingPersonalViews = personalViewsLoading
        && ((!!requestedViewId && !resolvedViewId) || (!!pinnedViewChoice && !pinnedViewId));
    const missedViewName = requestedViewId && !resolvedViewId && !previewDrafts && !personalViewsLoading
        ? (requestedViewId.includes('.') ? requestedViewId : `${objectDef.name}.${requestedViewId}`)
        : null;
    const viewAccess = useMetaItemRefusal('view', missedViewName);
    // objectstack#36409 — a view the address names that the server says is
    // gone (deleted, or never there): the list opens its default view, and
    // says why once per name.
    const goneViewNoticed = useRef<string | null>(null);
    useEffect(() => {
        if (!viewAccess.absent || !missedViewName || goneViewNoticed.current === missedViewName) return;
        goneViewNoticed.current = missedViewName;
        toast.info(t('view.switcher.viewGone', {
            defaultValue: 'The view you opened is no longer available, so the list shows its default view.',
        }));
    }, [viewAccess.absent, missedViewName, t]);
    const activeViewId = resolvedViewId || pinnedViewId || defaultViewId || views[0]?.id;
    const baseView = views.find((v: any) => v.id === activeViewId) || views[0];
    // objectstack#39377 — a shared view's structure is the design mode's: what
    // is staged for the open view under the mode (`useSharedViewStaging`,
    // below) is the view the list shows until 「Save」 or 「Cancel」 on the bar.
    const designModeActive = useDesignModeActive();
    // objectstack#46419 — and no record is written from the list meanwhile.
    const designModeRefusal = useDesignModeRecordRefusal();
    const sharedViewKey = baseView?.id && !personalViewIds.has(baseView.id) && isSavedViewId(savedViews, String(baseView.id))
        ? sharedViewItemKey(objectDef.name, String(baseView.id))
        : null;
    // objectstack#45521 — the generated list of an object nobody made a view of,
    // once the views are read: a failed read is no answer that there are none.
    const builtInListKey = baseView?.id === ALL_RECORDS_VIEW_ID && !sharedViewKey && savedViews !== VIEWS_NOT_READ
        && canManageViews && !previewDrafts && !objectDef.listViews?.[ALL_RECORDS_VIEW_ID]
        ? sharedViewItemKey(objectDef.name, ALL_RECORDS_VIEW_ID)
        : null;
    // objectstack#46825 — while a shared view is designed, its field lists and
    // the state they write follow the object's definition, not `perms`.
    const byDefinition = designsSharedView({
        designModeActive,
        mayManage: canManageViews && !isEnvironmentList,
        itemKey: sharedViewKey ?? builtInListKey,
    });
    const listFieldPerms = useMemo(() => (byDefinition ? { ...perms, isLoaded: false } : perms), [byDefinition, perms]);
    const stagedSharedView = useDesignModeChange<Record<string, any>>(sharedViewKey ?? builtInListKey ?? '').value;
    // objectstack#45521 — on one of the reader's own views the mode holds only
    // the columns of fields created on it, not saved yet (`./objectViewNewField.tsx`).
    const stagedOwnColumns = useStagedPersonalColumns(
        baseView?.id && personalViewIds.has(baseView.id) ? String(baseView.id) : null,
    );
    const stagedView: Record<string, any> | undefined = !designModeActive || !baseView
        ? undefined
        : (sharedViewKey || builtInListKey) && stagedSharedView
            ? stagedSharedView
            : stagedOwnColumns?.reduce<Record<string, any>>((view, name) => viewWithColumn(view, name), baseView);
    // The view's draft on screen: what is staged for it, over any local copy,
    // read wherever the local copy is (the list's columns, the plugin's views).
    // A staged body is the view as authored: on a tab whose columns the views
    // memo drew (objectui#10694), a body that declares none keeps the drawn
    // ones, as the stored view does.
    const stagedDeclaresColumns = Array.isArray(stagedView?.columns) && stagedView.columns.length > 0;
    const stagedShown = stagedView && !stagedDeclaresColumns && derivedColumnViewIds.has(baseView?.id)
        ? (({ columns: _drawn, ...rest }) => rest)(stagedView)
        : stagedView;
    const shownViewDraft = stagedShown
        ? { ...(viewDraft && viewDraft.id === baseView?.id ? viewDraft : {}), ...stagedShown, id: baseView.id }
        : viewDraft;
    const activeView = shownViewDraft && shownViewDraft.id === baseView?.id
        ? { ...baseView, ...shownViewDraft }
        : baseView;
    // The list's toolbar state is read through this field gate wherever it is
    // read (the seed, Save as my view, 保存): a field the object does not
    // declare, or one this reader cannot read, is no list state.
    // A sort asks `perms` in the design of a shared view too, and the levels
    // the view itself sorts by stay (objectstack#46825).
    const viewSort: unknown = (activeView as any)?.sort;
    const ownSortFields = new Set(Array.isArray(viewSort) ? viewSort.map((level) => level?.field) : []);
    const sortGate = {
        perms,
        kept: ownSortFields,
        keptGrouping: new Set<string>((activeView?.grouping?.fields ?? []).map((level: { field: string }) => level.field)),
    };
    // objectstack#30073 — a personal view's own conditions are Filter panel
    // rows (`personalViewPanelFilters`), edited there and saved back by 保存.
    // Keyed on the stored conditions' content (ui/AGENTS.md #10).
    // One on a field the reader may not use is such a row too, theirs to remove (objectstack#46825).
    const activeIsPersonal = !!activeView?.id && personalViewIds.has(activeView.id);
    const keptFilterFields = activeIsPersonal ? personalViewFilterFields(activeView) : undefined;
    const acceptListField = listFieldGate(objectDef, listFieldPerms, sortGate, keptFilterFields);
    const panelFiltersKey = activeIsPersonal ? JSON.stringify((activeView as any)?.filter ?? null) : '';
    const viewPanelFilters = useMemo(
        () => (panelFiltersKey ? personalViewPanelFilters(activeView, acceptListField) : undefined),
        // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on the content the fold reads
        [panelFiltersKey, objectDef, perms.isLoaded],
    );

    // objectstack#25992 slice 8: the header toolbar actions, the nav `runAction` deep link
    // and the `action:bar` node moved to `./objectViewHeaderToolbar.ts`.
    const { headerToolbarActions, toolbarActionsWithDeepLink, toolbarBar } = useObjectViewHeaderToolbar({
        activeView,
        localizedToolbarActions,
        isEnvironmentList,
    });
    // objectstack#35955 — the open list's DRAFT: what the reader changed and
    // has not saved (`./listDraftStore.ts`). It outlives this page while a
    // record is open as a page, and goes when another view or object opens.
    const listDraft = useListDraft(listDraftScope(user?.id, objectName ?? '', activeView?.id ? String(activeView.id) : ''));
    // objectstack#36395 — bulk Change Owner lives in the grid's selection bar.
    // On a layout that selects no rows (the reader's unsaved layout first, as
    // the list draws it), a reader the grid would offer it to is told so in one
    // line: the object offers the action and the object-level transfer verdict
    // allows it, asked only while such a layout is on screen.
    // The reader's private calendar link for a saved calendar view: offered
    // to a signed-in reader on an organization's list (never an environment
    // list), keyed by the saved view's id and labelled by its saved label.
    const calendarSubscription = user?.id && !isEnvironmentList && baseView?.id && (baseView as any)?.type === 'calendar'
        ? {
            objectName: objectDef.name,
            viewId: String(baseView.id),
            viewLabel: typeof (baseView as any).label === 'string' && (baseView as any).label
                ? String((baseView as any).label)
                : listTitleOf(objectDef),
        }
        : undefined;
    const listLayoutType = String(listDraft.draft.viewType ?? (activeView as any)?.type ?? 'grid');
    const bulkChangeOwnerGridOnly = useListChangeOwnerOffered(
        objectDef as any,
        bulkChangeOwnerReachable && LAYOUTS_WITHOUT_BULK_SELECTION.has(listLayoutType),
    );
    /** The list on screen in the reader-state shape the view builders read (draft + kept widths and row height). */
    const draftPreferenceOf = (id: string | undefined) =>
        id ? listDraftPreference(listDraft.draft, listLayout.layout.perView?.[id]) : undefined;
    /** The Display panel's layout and row colour the draft holds, for the view builders. */
    const draftDisplay = {
        ...(listDraft.draft.viewType ? { viewType: listDraft.draft.viewType } : {}),
        ...(listDraft.draft.rowColor !== undefined ? { rowColor: listDraft.draft.rowColor } : {}),
        // objectstack#36370 — and a board's changed settings, with the lane
        // field the board draws when the view declares none (`kanbanDraftToSave`).
        ...(listDraft.draft.kanban ? { kanban: kanbanDraftToSave(activeView, objectDef, listDraft.draft.kanban) } : {}),
    };
    // objectstack#25992 slice 8: the list's toolbar state in the URL (seed, write-back,
    // "Reset view") moved to `./objectViewListUrlState.ts`.
    // The spec schemas the list state a URL carries is judged by, loaded on
    // demand (#40029). Only a list that has a piece to judge waits for them: an
    // address with a filter, sort or grouping, or a draft that holds a grouping
    // (objectstack#42813).
    const listUrlSchemas = useSpecUiRenderSchemasWhen(
        listUrlNeedsSchemas(searchParams) || listDraft.draft.grouping !== undefined,
    );
    const {
        listIdentityKey,
        listSeedRef,
        ownListParamsRef,
        writeListUrlState: writeUrlState,
        handleListPersonalizationChange,
        listDraftParts,
        handleResetView: resetListToView,
        clearSourceListState,
        readPanelFilters: readReportedPanelFilters,
        listPage,
    } = useObjectViewListUrlState({
        listUrlSchemas,
        objectName,
        objectDef,
        activeView,
        viewResolving: awaitingPersonalViews,
        listDraft: listDraft.draft,
        perms: listFieldPerms,
        sortGate,
        keptFilterFields,
        user,
        searchParams,
        setSearchParams,
    });
    // objectstack#44064 — a reset builds the list anew: the new toolbar takes the focus it took.
    // objectstack#44351 — so does the toolbar of a view that opens after a save, a create or a delete.
    // A view the address names that is not read yet is not open.
    const { handleResetView, keepToolbarFocus, toolbarFocus } = useToolbarFocusAfterReset(
        resetListToView,
        activeView && (!requestedViewId || resolvedViewId) ? String(activeView.id) : undefined,
    );
    // objectstack#43728 — the toolbar's quick filters and a removed grouping,
    // which the address does not say, and the panel of THIS opening of the list.
    const {
        handleToolbarFiltersChange,
        writeListUrlState,
        readToolbarFilters,
        readGrouping,
        readPanelFilters,
    } = useSavedListState({ listIdentityKey, listSeedRef, writeUrl: writeUrlState, readReportedPanelFilters });
    /**
     * The list state every save of this list keeps, read in ONE place: Save to
     * this view, Update view under the design mode, Save as my view and the
     * switcher's create card. Each adds the layout parts that are its own.
     */
    const readSavedListState = (): Pick<PersonalViewListState, 'url' | 'toolbarFilters' | 'panelFilters' | 'summaries'> => {
        const carried = parseListStateParams(searchParams, acceptListField, listUrlSchemas);
        return {
            // The panel's group is the one the list shows (an emptied panel
            // included), not the address's copy of it.
            // A level on a field this reader may not read is not on their
            // list: it stays in the view (objectstack#46825).
            url: {
                ...carried,
                filters: readPanelFilters(),
                grouping: withUnservedLevels(activeView?.grouping, readGrouping(carried.grouping), (field) =>
                    !listFieldPerms.isLoaded || listFieldPerms.checkField(objectDef.name, field, 'read')),
            },
            toolbarFilters: readToolbarFilters(),
            panelFilters: viewPanelFilters,
            summaries: listDraft.draft.summaries,
        };
    };
    // objectstack#35955 — Discard and Save at the condition row's end (the
    // 「Personalized」 marker of objectstack#28950 before them): drawn only while
    // the reader's list holds a draft, and the one way back to the view.
    // objectstack#30073 — 保存: the list on screen written back into the open
    // personal view, through the body Save as my view builds (so the stored
    // shape is the same), then the reader's list state for it is cleared and
    // the list opens again on the saved view. A panel the fold cannot write
    // losslessly keeps the refusal Save as my view gives.
    // The reader's own `sys_personal_view` rows: one grant read for Save as my
    // view (create) and for Rename and 保存 (update).
    const personalViewsReady = personalViews.status === 'ready';
    const personalGrant = (action: 'create' | 'update') => !perms.isLoaded || perms.can(PERSONAL_VIEW_OBJECT, action);
    const canUpdatePersonalView = activeIsPersonal && personalViewsReady && personalGrant('update');
    /**
     * A board's changed settings as one of the reader's own views may store
     * them: none when the board itself was only staged on a field not saved yet.
     */
    const boardToStore = () => (listDraft.draft.kanban && (listDraft.draft.viewType || storableView?.type === activeView?.type)
        ? {
            kanban: kanbanDraftToSave(storableView, objectDef, boardWithoutStaged(
                listDraft.draft.kanban, newField.stagedFields?.added, (activeView as any)?.kanban?.groupByField,
            )),
        }
        : {});
    const handleSaveToPersonalView = async () => {
        if (!activeView || !activeIsPersonal) return;
        const built = buildPersonalViewConfig(objectDef.name, storableView, listStateWithoutStaged({
            ...readSavedListState(),
            preference: draftPreferenceOf(activeView.id),
            display: { ...draftDisplay, ...boardToStore() },
        }, newField.stagedFields?.added));
        if (!built.ok) {
            toast.error(t('form.saveError'), { description: t(FILTER_FOLD_REFUSAL_KEYS[built.reason]) });
            return;
        }
        try {
            await personalViews.update(activeView.id, built.config);
            // objectstack#35955 — the draft is the view now: Discard and Save
            // go, and the list opens again on the saved view (its sort and
            // filter chips stay, the view carries them).
            handleResetView();
            toast.success(t('console.objectView.draft.saved'));
        } catch (err) {
            console.error('[ObjectView] Failed to save a personal view:', err);
            toast.error(t('form.saveError'), {
                description: viewSaveRefusalText(err, t),
                classNames: { description: 'whitespace-pre-line' },
            });
        }
    };
    // objectstack#29635 — the one test for creating one of the reader's own
    // views, shared by Save as my view here and the view switcher's create
    // card: a reader who cannot read the list's own object has no list to keep.
    const listReadable = !perms.isLoaded || perms.can(objectDef.name, 'read');
    const canCreatePersonalView = personalViewsReady && personalGrant('create') && listReadable && !!activeView && !viewAccess.refusal;

    // objectstack#25992 slice 11b: the view-config save and create handlers, view switching
    // and the view-tab CRUD callbacks moved to `./objectViewViewCrud.tsx` (the mobile view
    // switcher it also registered retired with objectstack#27058).
    const {
        handleViewConfigSave,
        handleDraftBarChange,
        handleViewCommit,
        handleViewCreate,
        handleViewUpdate,
        handleViewChange,
        handleCreateView,
        handleViewAction,
        handleRenameView,
        handleDeleteView,
        handleRestoreFactoryView,
        handlePinView,
        handleSetDefaultView,
        handleReorderViews,
        handleConfigView,
        handleAddView,
        packageAskDialog,
    } = useObjectViewViewCrud({
        dataSource,
        objects,
        navigate,
        objectName,
        viewId,
        t,
        metadataClient,
        previewDrafts,
        setShowViewConfigPanel,
        setViewConfigPanelMode,
        setShowCreateViewDialog,
        setViewDraft,
        setRefreshKey,
        confirmHandler,
        savedViews,
        listLayout,
        views,
        activeViewId,
        baseView,
    });

    // objectstack#35955 — the shared view's save from the list is the reader's
    // who may edit it (an admin, on a view the metadata door stores, whose
    // package takes saves). It is saved and published at once (ruling record
    // 7058616478), and a view with a pending draft is not saved: that draft is
    // never published on its saver's behalf. The reader's row height is
    // theirs, never the view's: the view keeps its own.
    //
    // objectstack#36195 — whether the view's package takes saves is read
    // before the save is offered: the open saved view's own package (its
    // row's served `_packageId`, read for an admin only), and the save is not
    // offered while that package list is unread (on a slow boot the list
    // draws seconds before it lands) nor when it carries the package
    // read-only. A failed read and a package the list leaves out still offer
    // it, as before: the server's write gate refuses what it refuses, and
    // the refusal is said in the reader's words (`viewSaveRefusalText`).
    //
    // objectstack#39377 — and it is the design mode's: a shared view's
    // structure changes only under the mode, staged for the bar's 「Save」
    // (`useSharedViewStaging`), which commits it as above. Outside the mode a
    // shared view offers 「Reset」 and 「Save as my view」 alone.
    const activeSavedViewRow = activeView && isAdmin && !activeIsPersonal
        ? savedViews.find((sv: any) => viewRowId(sv) === activeView.id)
        : undefined;
    const activeViewPackageId = studioPackageId(activeSavedViewRow);
    const activeViewPackageSaveRead = usePackageSaveRead(activeViewPackageId);
    // objectstack#45521 — a view of an installed app is changed in that app's
    // customization, unless the door that makes one refuses this caller.
    const customizeWalled = useCustomizeDoorWalled();
    const activeStoredKey = useMemo(() => JSON.stringify(activeSavedViewRow ?? null), [activeSavedViewRow]);
    const sharedViewStaging = useSharedViewStaging({
        itemKey: sharedViewKey,
        viewId: activeView?.id ? String(activeView.id) : undefined,
        storedKey: activeStoredKey,
        objectName: objectDef.name,
        shown: activeView,
        mayChange: !isEnvironmentList && !activeIsPersonal && !!activeView && canManageViews
            && isSavedViewId(savedViews, String(activeView.id)),
        packageId: activeViewPackageId,
        packageSaveRead: activeViewPackageSaveRead,
        walled: customizeWalled,
        metadataClient,
        commit: handleViewCommit,
        texts: {
            notWritable: t('console.objectView.designMode.viewNotWritable'),
            pendingDraft: t('console.objectView.designMode.viewPendingDraft'),
            unreadable: t('console.objectView.designMode.viewUnreadable'),
        },
    });
    /** What the save's result list calls the open shared view: its name as its tab draws it. */
    const sharedViewItemLabel = () => t('console.objectView.designMode.viewItem', { name: listLabel });
    /**
     * 「Update view」 under the mode: the list on screen, laid over the open
     * view (what is already staged for it included), is staged for 「Save」,
     * and the list's draft goes: the list now shows the view as staged.
     */
    const handleStageToSharedView = () => {
        if (!activeView || !sharedViewStaging.stageable) return;
        const pref = draftPreferenceOf(activeView.id);
        const laid = layListStateOverView(activeView, {
            ...readSavedListState(),
            preference: pref ? { ...pref, rowHeight: undefined } : undefined,
            display: draftDisplay,
        });
        if (!laid.ok) {
            toast.error(t('form.saveError'), { description: t(FILTER_FOLD_REFUSAL_KEYS[laid.reason]) });
            return;
        }
        sharedViewStaging.stage(laid.view, sharedViewItemLabel());
        handleResetView();
    };
    // objectstack#36409 — only an administrator holding the shared view's write
    // capability (`canManageViews`, above) creates a shared view, and it is
    // published at once (`./objectViewViewSharing.ts`).
    const sharingApp = useRuntimeCreateApp();
    // objectstack#45521 — creating a field from 「Add column」: who is offered
    // it, what is staged, and the column it adds to the open view.
    const builtInListStaging = useBuiltInListStaging({
        itemKey: builtInListKey,
        objectDef,
        // Beside its object, whichever app the list is open in.
        persist: { metadataClient, dataSource, objectName: objectDef.name, app: { ...sharingApp, packageId: studioPackageId(objectDef) ?? sharingApp.packageId } },
        t,
    });
    const openShared = sharedViewKey && !activeIsPersonal ? sharedViewStaging : builtInListKey ? builtInListStaging : null;
    const newField = useObjectViewNewField({
        objectDef: objectDef as Record<string, any>,
        dataSource,
        appSegment: appName,
        offered: canManageViews && !isEnvironmentList && !previewDrafts,
        layout: listLayoutType,
        view: activeView,
        columnsShown: { added: listDraft.draft.addedFields, hidden: listDraft.draft.hiddenFields },
        shared: openShared
            ? {
                stageable: openShared.stageable,
                reason: openShared.reason,
                stage: (view) => openShared.stage(view, sharedViewItemLabel()),
            }
            : null,
        personal: canUpdatePersonalView && activeView
            ? {
                id: String(activeView.id),
                label: String((activeView as any).label ?? ''),
                // Asked by the bar's 「Save」, wherever the reader is by then.
                save: (columns) => changeStoredPersonalView(dataSource, String(activeView.id), (config) => columns.reduce<Record<string, unknown>>(
                    (view, name) => viewWithColumn(view, name),
                    Array.isArray(config.columns) && config.columns.length > 0 ? config : { ...config, columns: baseView?.columns },
                )),
            }
            : null,
        revealHidden: (name) => {
            const kept = (listDraft.draft.hiddenFields ?? []).filter((field) => field !== name);
            listDraft.patch({ hiddenFields: kept.length > 0 || (activeView as any)?.hiddenFields?.length ? kept : undefined });
        },
    });
    const storableView = viewWithoutStaged(activeView, newField.stagedFields?.added, baseView, listDraft.draft.kanban?.groupByField);
    // objectstack#35955 — Reset and Update view while the list holds a draft,
    // at the end of the condition row (the phone draws the same slot).
    // 「Save to this view」 writes one of the reader's own views, the design
    // mode on or off (objectstack#36737: it saves on its own, as Twenty's
    // 「Reset / Update view」 does); on a shared view it is offered only under
    // the mode, where it stages the list for the bar (objectstack#39377).
    // 「Save as my view」 asks a name.
    const saveToThisView = canUpdatePersonalView
        ? () => { void handleSaveToPersonalView(); }
        : sharedViewStaging.stageable
            ? handleStageToSharedView
            : undefined;
    const draftActions = !isEnvironmentList && listDraftParts.length > 0 ? (
        <>
            <ListDraftActions
                parts={listDraftParts}
                onDiscard={handleResetView}
                onSaveToView={saveToThisView}
                stagesToView={!canUpdatePersonalView && sharedViewStaging.stageable}
                saveToViewRefusal={sharedViewStaging.reason}
                onSaveAsMyView={canCreatePersonalView ? () => setPersonalViewDialog({ mode: 'saveAs' }) : undefined}
            />
            {toolbarFocus}
        </>
    ) : toolbarFocus;

    // objectstack#29635 — creating one of the reader's own views, and Rename
    // and Delete on them. Creating is offered to any reader the server lets
    // save one (`sys_personal_view` read and create), not to admins only, in
    // the view switcher's in-place create card (objectstack#35553, which
    // folded Save as my view into it); a rename's name is asked in
    // `PersonalViewNameDialog`. A reader who cannot read the list's own object
    // is offered no create: there is no list to keep (`listReadable`, above).
    const [personalViewDialog, setPersonalViewDialog] = useState<{ mode: 'rename'; viewId: string } | { mode: 'saveAs' } | null>(null);
    // objectstack#48186 — the Users list's "Organization role" goes with a copy the reader keeps.
    const organizationRole = useOrganizationRoleColumn(objectDef.name);
    const withOwnRoleColumn = (config: Record<string, unknown>) =>
        organizationRole?.inOwnView(activeView?.id, config, draftPreferenceOf(activeView?.id)) ?? config;
    const openPersonalView = (id: string) => {
        if (viewId) navigate(`../${id}`, { relative: 'path' });
        else navigate(`view/${id}`);
    };
    const handleRenamePersonalView = async (id: string, label: string): Promise<boolean> => {
        try {
            await personalViews.rename(id, label);
            return true;
        } catch (err) {
            console.error('[ObjectView] Failed to rename a personal view:', err);
            toast.error(t('objectViewActions.renameFailed'), {
                description: err instanceof Error ? err.message : String(err),
                classNames: { description: 'whitespace-pre-line' },
            });
            return false;
        }
    };
    /** Delete one of the reader's own views through the owner's door; the list falls back to the default view. */
    const handleDeletePersonalView = async (id: string) => {
        const target = personalViews.views.find((v) => v.id === id);
        if (!target) return;
        const confirmed = await confirmHandler(
            t('console.objectView.deleteViewConfirm', { name: target.label }),
            {
                title: t('console.objectView.deleteViewTitle'),
                confirmText: t('console.objectView.delete'),
                cancelText: t('console.objectView.cancel'),
            },
        );
        if (!confirmed) return;
        try {
            await keepToolbarFocus(() => personalViews.remove(id), { opensView: true });
            // The reader's pin on it goes with it, and an address naming it
            // gives way to the list's own default.
            if (pinnedViewChoice === id) setPinnedViewChoice(null);
            if (id === activeViewId && viewId) navigate('../..', { relative: 'path' });
        } catch (err) {
            console.error('[ObjectView] Failed to delete a personal view:', err);
            toast.error(t('objectViewActions.deleteFailed'), {
                description: err instanceof Error ? err.message : String(err),
                classNames: { description: 'whitespace-pre-line' },
            });
        }
    };
    const renamingPersonalView = personalViewDialog?.mode === 'rename'
        ? personalViews.views.find((v) => v.id === personalViewDialog.viewId)
        : undefined;
    /**
     * objectstack#35955 — 「Save as my view」: the list on screen (the open
     * view's body with the draft laid over it, `buildInPlaceViewConfig` as
     * the switcher's create card builds it) becomes one of the reader's own
     * views under the name they gave, and opens. The view it came from loses
     * the draft and opens as its own next time.
     */
    const handleSaveAsMyView = async (label: string): Promise<boolean> => {
        if (!activeView) return false;
        // objectstack#35955 — the draft's layout is the new view's type (so
        // the type's own field list is filled as the create card fills it),
        // and its row colour is laid over the body; objectstack#36370 — so are
        // a board's changed settings.
        const { kanban } = boardToStore();
        const type: string = listDraft.draft.viewType ?? String((storableView as any).type ?? 'grid');
        // objectstack#45521 — the copy's block lists the card fields, so it names
        // the lane field too: the one the board draws when neither the view nor
        // the draft does.
        const block = type === 'kanban' ? { ...kanbanDraftToSave(storableView, objectDef, {}), ...kanban } : kanban;
        const saveAsDisplay = {
            ...(listDraft.draft.rowColor !== undefined ? { rowColor: listDraft.draft.rowColor } : {}),
            ...(block && Object.keys(block).length > 0 ? { kanban: block } : {}),
        };
        const built = buildInPlaceViewConfig(
            objectDef.name,
            storableView,
            { type },
            listStateWithoutStaged({
                ...readSavedListState(),
                preference: draftPreferenceOf(activeView.id),
                ...(Object.keys(saveAsDisplay).length > 0 ? { display: saveAsDisplay } : {}),
            }, newField.stagedFields?.added),
        );
        if (!built.ok) {
            toast.error(t('form.saveError'), { description: t(FILTER_FOLD_REFUSAL_KEYS[built.reason]) });
            return false;
        }
        try {
            const id = await personalViews.save(label, withOwnRoleColumn(built.config));
            clearSourceListState(String(activeView.id));
            toast.success(t('console.objectView.draft.saved'));
            openPersonalView(id);
            return true;
        } catch (err) {
            console.error('[ObjectView] Failed to save a personal view:', err);
            toast.error(t('form.saveError'), {
                description: viewSaveRefusalText(err, t),
                classNames: { description: 'whitespace-pre-line' },
            });
            return false;
        }
    };

    // Current user — also used below for `{current_user_id}` filter-token
    // substitution. The schema-action handlers (toast/navigate/api/flow/server)
    // now live in the shared `useConsoleActionRuntime` hook (declared earlier).
    const currentUser = user
        ? { id: user.id, name: user.name, avatar: user.image }
        : FALLBACK_USER;

    // Session scope for filter placeholders. Memoised so the resolved filter
    // identity is stable across renders — it feeds view schemas below.
    const filterScope = useMemo<FilterTokenScope>(
        () => ({ currentUserId: currentUser.id, currentOrgId: activeOrganization?.id ?? null }),
        [currentUser.id, activeOrganization?.id],
    );

    // Action system for toolbar operations — refreshKey moved up (declared earlier).
    // Wired to confirmHandler/toastHandler so deletes use the Shadcn AlertDialog
    // and Sonner toast instead of native window.confirm.
    // objectstack#28472 — the objects a delete cascades into, named by label.
    const objectLabelOf = useCallback(
        (name: string) =>
            servedObjectLabel(objects.find((o: any) => o.name === name) ?? { name }, language, objectLabel, name),
        [objects, objectLabel, language],
    );
    const actions = useObjectActions({
        objectName: objectDef.name,
        // The label this page shows (its header and breadcrumb read the same
        // label), so the delete confirmation that names the record
        // (objectui#11695) and the delete toasts read it in the session's
        // language: the served label as given, the bundle only when none is
        // served (objectstack#30390).
        objectLabel: servedObjectLabel(objectDef, language, objectLabel),
        objectDef,
        dataSource: designModeRecordSource(dataSource, designModeRefusal),
        onEdit,
        onRefresh: refreshData,
        onConfirm: confirmHandler,
        objectLabelOf,
        // ToastHandler's `type` is a string-literal union — a subset of the
        // looser `{ type?: string }` useObjectActions declares; cast is sound.
        onToast: toastHandler as (message: string, options?: { type?: string }) => void,
    });

    // objectstack#25992 slice 4: the realtime refresh and conflict resolution
    // moved to `./objectViewLiveData.ts`. Its `$top: 0` count probe is gone
    // (objectstack#34207): the counts this page draws come from the list's answer.
    useObjectViewLiveData({ objectDef, refreshData });

    // objectstack#25992 slice 6: the record navigation overlay (drawer state in the
    // URL, row click, open as page, record links) moved to `./objectViewRecordNavigation.ts`.
    // objectstack#35854 — one rule, no setting: the record's name opens the
    // full page, the name cell's hover icon the side drawer over the list.
    // objectstack#27058 — on a phone the record is always a page: a row tap
    // navigates to it, and no pane is mounted beside or over the list.
    const phone = usePhoneViewport();
    const { listRecordActions, navOverlay, drawerWidthKey, handleDrawerClose, handleRowClick, handleOpenAsPage, handleOpenRowInPanel, handleOpenReferencedRecord, drawerRoot, drawerRestore, handleListRowsChange, handleListTotalChange, handleListTotalDeclined, handleRootStep, listLabel } = useObjectViewRecordNavigation({
        dataSource,
        activeView,
        objectDef,
        objects,
        appName,
        viewId,
        searchParams,
        setSearchParams,
        location,
        navigate,
        routerRootHref,
        servedViews,
        viewLabel,
        unlabelledViewText,
        language,
        phone,
    });
    // objectstack#35854 — the name cell's 「在侧边打开」 icon, for a row with a
    // record surface on a desktop; a phone opens every record as a page.
    const openInPanelLabel = t('console.objectView.openInSidePanel', { defaultValue: 'Open in side panel' });
    const openInPanel = useMemo(
        () => (navOverlay.mode === 'drawer' && !phone
            ? { label: openInPanelLabel, open: handleOpenRowInPanel }
            : null),
        [navOverlay.mode, phone, openInPanelLabel, handleOpenRowInPanel],
    );
    // objectstack#36015 — a lookup chip in the grid opens its record in the
    // same side drawer, where this list has one.
    const openReferencedRecord = navOverlay.mode === 'drawer' && !phone ? handleOpenReferencedRecord : undefined;

    // objectstack#25992 slice 8: the `filter[...]` URL equality filters and the `uf_*`
    // user-filter selections moved to `./objectViewListUrlState.ts`.
    const { urlFilters, initialUfSelections, handleUserFilterSelectionsChange } = useObjectViewUrlFilters({
        searchParams,
        setSearchParams,
        listIdentityKey,
        ownListParamsRef,
        listSeedRef,
    });

    const viewSharing = useViewSharing({
        objectName: objectDef.name,
        objectDef,
        metadataClient,
        dataSource,
        app: sharingApp,
        routeViewId: viewId,
        navigate,
        refresh: () => setRefreshKey((k) => k + 1),
        t,
    });

    // objectstack#27594: the list title is the view switcher, which replaced the
    // view tab strip; the view items `ManageViewsDialog` lists come with it.
    const { viewTabItems, titleSwitcher, refusingPackages } = useObjectViewTitleSwitcher({
        views,
        savedViews,
        objectDef,
        servedViews,
        viewLabel,
        unlabelledViewText,
        language,
        t,
        viewAccess,
        activeViewId,
        handleViewChange,
        canManageViews,
        handleAddView,
        setManageViewsOpen,
        pinnedViewId,
        setPinnedViewId: setPinnedViewChoice,
        appSegment: appName,
        personalViewIds,
        // objectstack#35553 — the dropdown's 「Add view」 creates in place.
        create: {
            activeView: storableView,
            readListState: () => listStateWithoutStaged({
                ...readSavedListState(),
                preference: draftPreferenceOf(activeView?.id),
            }, newField.stagedFields?.added),
            savePersonal: (label, config) => keepToolbarFocus(() => personalViews.save(label, withOwnRoleColumn(config)), { opensView: true }),
            openPersonal: openPersonalView,
            createShared: (config) => keepToolbarFocus(() => viewSharing.createShared(organizationRole?.inSharedView(config) ?? config), { opensView: true }),
            clearSourceListState,
            canCreatePersonal: canCreatePersonalView,
            canCreateShared: canManageViews,
            hasUnsavedConditions: listDraftParts.some((part) => part === 'filters' || part === 'sort'),
            loadAudience: loadViewAudience,
        },
        onRenamePersonalView: personalViewsReady && personalGrant('update')
            ? (id: string) => setPersonalViewDialog({ mode: 'rename', viewId: id })
            : undefined,
        onDeletePersonalView: personalViewsReady ? (id: string) => { void handleDeletePersonalView(id); } : undefined,
    });

    // objectstack#35974 — outside the design mode the view panel is read-only
    // on a view a read-only package ships, judged from the SAME answer that
    // drew its Manage views row (`refusingPackages`), so the row's "View
    // config" opens no panel whose save is refused. Under the mode the view is
    // changed in its customization (objectstack#45521). The view it was opened for counts as well as the open
    // one: a row of another view switches views in a transition, and the
    // panel opens before the switch lands.
    const [configTargetId, setConfigTargetId] = useState<string | null>(null);
    useEffect(() => {
        if (!showViewConfigPanel) setConfigTargetId(null);
    }, [showViewConfigPanel]);
    const viewRefusesSaves = (id: string | null | undefined): boolean => {
        if (!isAdmin || !id) return false;
        const packageId = studioPackageId(savedViews.find((sv: any) => viewRowId(sv) === id));
        return packageId !== null && refusingPackages.has(packageId);
    };
    const viewConfigPanelRefusesSaves = viewConfigPanelMode === 'edit'
        && (viewRefusesSaves(activeView?.id) || viewRefusesSaves(configTargetId));
    // objectstack#39377 — on a SHARED view the panel edits its structure,
    // which is the design mode's: under the mode each edit is staged for the
    // bar's 「Save」 (the panel draws no Save of its own); outside it, or for a
    // view the mode refuses, the panel shows the view read-only and says why.
    // Any other view (built in) keeps the panel it had.
    const isSharedViewId = (id: string | null | undefined): boolean =>
        !!id && !personalViewIds.has(id) && isSavedViewId(savedViews, id);
    // The view it was opened for counts too (a row of another view opens the
    // panel before the switch lands): read-only until that view is the open one.
    const viewConfigPanelOnShared = viewConfigPanelMode === 'edit'
        && (sharedViewKey !== null || isSharedViewId(configTargetId));
    const viewConfigPanelStaged = viewConfigPanelOnShared && sharedViewStaging.stageable
        && (!configTargetId || configTargetId === String(activeView?.id));
    const viewConfigPanelReadOnly = !viewConfigPanelStaged && (viewConfigPanelRefusesSaves || viewConfigPanelOnShared);
    const viewConfigPanelNotice = viewConfigPanelStaged
        ? null
        : viewConfigPanelRefusesSaves && (customizeWalled || isEnvironmentList)
            ? t('console.objectView.designMode.viewNotWritable')
            : !viewConfigPanelOnShared
                ? null
                : !designModeActive
                    ? t('console.objectView.designMode.outsideMode', { mode: t('designMode.title') })
                    : sharedViewStaging.reason;
    const handleConfigViewFromRow = (id: string) => {
        setConfigTargetId(id);
        handleConfigView(id);
    };

    // objectstack#35878 — the page bar's props, for the view bar's right end
    // (`viewBarTrailing` below). Filled on every render once the header chrome
    // is known; the end reads it when it draws, after this render.
    const pageBarPropsRef = useRef<ObjectViewPageBarProps | null>(null);
    // Whether a list's view bar draws the page's name and acts: then the page
    // bar above it is not drawn (`ListViewBarHostContext`).
    const [listBarHosted, setListBarHosted] = useState(false);

    // objectstack#39085 — the comments icon in the header's button group and
    // the column it opens at the page's right (`./objectViewComments.tsx`):
    // the threads on the records the list's filter selects.
    const viewComments = useObjectViewComments({
        dataSource,
        objectName,
        objectDef: objectDef as any,
        objects,
        layout: listLayoutType,
        phone,
        user,
        confirmHandler,
        t,
        onOpenRecord: (recordId: string) => handleRowClick({ id: recordId }),
    });

    // objectstack#25992 slice 11a: the column-declaration flags, the held list refs and
    // `renderListView` moved to `./objectViewListRenderer.tsx`.
    const { renderListView } = useObjectViewListRenderer({
        objectName,
        t,
        viewEmptyState,
        localizeActionTexts,
        viewDraft: shownViewDraft,
        user,
        objectDef,
        refreshKey,
        listAddRecordOpensCreate,
        pageOffersCreate,
        managedUsers,
        managedUserMarker,
        savedViews,
        listLayout,
        listDraft,
        derivedColumnViewIds,
        baseView,
        activeView,
        listIdentityKey,
        listSeedRef,
        writeListUrlState,
        listPage,
        filterScope,
        actions,
        handleRowClick,
        handleListRowsChange,
        handleListTotalChange,
        handleListTotalDeclined,
        openInPanel,
        openReferencedRecord,
        // objectstack#33317 — the resolved mode: `none` for an authored
        // `none` and for a list-only object (`servesRecordRead`).
        rowOpensRecord: navOverlay.mode !== 'none',
        // objectstack#35548 — the view switcher leads the list's view bar at
        // every width (on a phone since objectstack#27058); the page bar only
        // names the object.
        // objectstack#36113 — the object's name is the page bar's, the row
        // above (objectstack#35878 had led this bar with it).
        phoneTitle: titleSwitcher ? (
            <span className="flex min-w-0 max-w-full items-center gap-1.5" data-testid="list-phone-title">
                <span className="flex min-w-0">{titleSwitcher}</span>
            </span>
        ) : null,
        // The page's acts, after the list's search: read from the ref the page
        // fills once its header chrome is known (below). The list hands its
        // export door with the tools (objectstack#36113).
        viewBarTrailing: titleSwitcher
            ? (tools: ReactNode, state: ListToolbarTrailingState) => {
                // A saved calendar view is offered as a calendar subscription
                // (the server reads the view as saved, never the draft).
                const listTools = calendarSubscription
                    ? <>{tools}<CalendarSubscribeButton {...calendarSubscription} /></>
                    : tools;
                return pageBarPropsRef.current
                    ? <ObjectViewBarTrailing tools={listTools} exportDoor={state.export} {...pageBarPropsRef.current} />
                    : listTools;
            }
            : null,
        conditionRowEnd: draftActions,
        handleListPersonalizationChange,
        handleToolbarFiltersChange,
        urlFilters,
        initialUfSelections,
        handleUserFilterSelectionsChange,
        viewPanelFilters,
        activeIsPersonal,
        // objectstack#35551 — the Options menu names the view (renamed in
        // place by its owner or an admin on a saved shared view) and, while
        // the list differs from its view, offers 保存 and 恢复默认: the
        // personalization marker's two acts (objectstack#30073).
        listViewActions: {
            rename: activeView && activeIsPersonal && personalViewsReady && personalGrant('update')
                ? (label: string) => handleRenamePersonalView(String(activeView.id), label)
                // A read-only package's view is renamed too (objectstack#35974):
                // `updateView` writes the label into its customization pair.
                : activeView && canManageViews && savedViews.some((sv: any) => viewRowId(sv) === activeView.id)
                    ? async (label: string) => { await handleRenameView(String(activeView.id), label); return true; }
                    : undefined,
            save: !isEnvironmentList && listDraftParts.length > 0 ? saveToThisView : undefined,
            // objectstack#42846 — the reason the save menu beside the list gives.
            saveRefusal: !isEnvironmentList && listDraftParts.length > 0 ? sharedViewStaging.reason : null,
            reset: !isEnvironmentList && listDraftParts.length > 0 ? handleResetView : undefined,
            // objectstack#36194 — the footer's calculation is a draft part on
            // every list that holds a draft: it applies at once, writes
            // nothing, and Save keeps it where the reader may save (the Save
            // menu's own test; a view the reader cannot change in place offers
            // 「Save as my view」 alone).
            draftsSummaries: !isEnvironmentList && !!activeView,
        },
        onBulkChangeOwner: bulkChangeOwnerReachable ? onBulkChangeOwner : undefined,
        bulkChangeOwnerOffered,
        onBulkMoveCompany: bulkMoveCompanyReachable ? onBulkMoveCompany : undefined,
        bulkMoveCompanyOffered,
        onEffectiveFilterChange: viewComments.onEffectiveFilterChange,
        fieldCreation: newField.fieldCreation,
        fieldEditing: newField.fieldEditing,
        stagedFields: newField.stagedFields,
        designModeRefusal,
        byDefinition,
    });

    // objectstack#25992 slice 9: the merged views and the plugin's `ObjectViewSchema`
    // moved to `./objectViewPluginSchema.ts`.
    const { mergedViews, objectViewSchema } = useObjectViewPluginSchema({
        views,
        activeViewId,
        viewDraft: shownViewDraft,
        activeView,
        objectDef,
        onEdit,
        canManageViews,
        location,
        navigate,
        viewId,
        servedViews,
        viewLabel,
        unlabelledViewText,
        language,
    });

    // objectstack#25992 slice 9: the header's create button, folded actions menu and
    // the refused-view face moved to `./objectViewHeaderChrome.tsx`.
    const {
        showCreate,
        listFabClearance,
        createButton,
        importShown,
        foldedHeaderActions,
        phoneToolbar,
        refusedViewFace,
    } = useObjectViewHeaderChrome({
        objectCanCreate,
        createVisible,
        createDisabled,
        actions,
        t,
        listActions,
        toolbarActionsWithDeepLink,
        identityImportEnabled,
        objectCanImport,
        importVisible,
        importDisabled,
        setShowImport: openImport,
        listFavorite,
        isEnvironmentList,
        toolbarBar,
        viewAccess,
        titleSwitcher,
        createLabel: t('console.objectView.newObject', {
            object: servedObjectLabel(objectDef, language, objectLabel),
            defaultValue: 'New {{object}}',
        }),
    });

    const pageBarProps: ObjectViewPageBarProps = {
        objectDef,
        objectPluralLabel: listTitleOf,
        objectDesc,
        createButton,
        importShown,
        setShowImport: openImport,
        importDisabled,
        t,
        listActions,
        isEnvironmentList,
        headerToolbarActions,
        environmentEntitlements,
        toolbarBar,
        listFavorite,
        foldedHeaderActions,
    };
    pageBarPropsRef.current = pageBarProps;

    // objectstack#35883 — on a phone the page's top row is its own: 「‹」 (the
    // app bar's), the object's icon and name, then ⋮ More with 「Select」 first.
    // The app bar draws it in place of its pill, search, bell and avatar.
    // (`pageColumnEl` and `listSelecting` are declared above, beside the bulk
    // Change Owner gate that reads them first.)
    // 「Select」 is offered only where the list would open a selection: cards
    // whose rows take more than one tick (not a kanban, a calendar, or a list
    // with no or single selection).
    const listSelectable = useListPageSelectable(pageColumnEl);
    // Not where the page shows it all the time (objectstack#47492).
    const descriptionResident = useDescriptionResident(objectDef);
    const phoneDescription = objectDef.description && !descriptionResident ? objectDesc(objectDef) : undefined;
    const phoneMoreEntries = {
        description: phoneDescription,
        importShown,
        setShowImport: openImport,
        importDisabled,
        listFavorite,
        leading: listSelectable ? (
            <DropdownMenuItem onSelect={() => requestListSelection(pageColumnEl)} data-testid="object-view-select">
                <CheckSquare className="h-4 w-4" />
                <span>{t('console.objectView.select', { defaultValue: 'Select' })}</span>
            </DropdownMenuItem>
        ) : undefined,
        t,
    };
    const phoneMoreShown = listSelectable || !!phoneDescription || importShown || !!listFavorite;
    usePublishPhonePageBar(phone ? {
        // The object's colour tile, as the desktop page bar draws it (objectstack#35985).
        icon: <ObjectIconTile icon={(objectDef as any)?.icon} color={(objectDef as any)?.color} />,
        title: listTitleOf(objectDef),
        // objectstack#39086 — the comments icon, before ⋮, opens the view's
        // threads as a page over the list (`./objectViewComments.tsx`).
        // objectstack#41169 — the row is drawn by the app bar, outside this
        // page's `<ActionProvider>` below, so without this wrapper a toolbar
        // action pressed here ran through the console's page-less runtime: no
        // object, so Invite User's field-backed `email` param resolved against
        // `.email` and was refused, and Confirm stayed disabled. The row's
        // actions run through this list's runtime, as the desktop toolbar's do.
        end: (
            <ActionProvider {...actionRuntime.actionProviderProps}>
            {viewComments.phoneButton}
            {/* objectstack#40728 — a list with a toolbar carries it here, its
                ⋯ ending in these entries; else the ⋮ More alone. */}
            {phoneToolbar
                ? phoneToolbar(phoneMoreShown ? <ObjectViewMoreMenuEntries {...phoneMoreEntries} /> : null)
                : <ObjectViewMoreMenu {...phoneMoreEntries} triggerClassName="h-11 w-11 px-0 shadow-none" />}
            </ActionProvider>
        ),
    } : null);

    // The list itself: one element whether or not a record is open
    // (objectstack#27545), so a `?recordId=` change — a row click, a step —
    // hands React the same element and re-renders none of the list. Memoised
    // for that cost only: a discarded cache re-renders it once, nothing more.
    // The view handlers are rebuilt on every render of this page, so the list
    // is handed ones that call the latest.
    const listHandlers = useRef({ handleViewChange, handleCreateView, handleViewAction, onEdit });
    listHandlers.current = { handleViewChange, handleCreateView, handleViewAction, onEdit };
    const onListViewChange = useCallback<typeof handleViewChange>((...args) => listHandlers.current.handleViewChange(...args), []);
    const onListCreateView = useCallback<typeof handleCreateView>((...args) => listHandlers.current.handleCreateView(...args), []);
    const onListViewAction = useCallback<typeof handleViewAction>((...args) => listHandlers.current.handleViewAction(...args), []);
    const onListEdit = useCallback((record: any) => listHandlers.current.onEdit?.(record), []);
    const listView = useMemo(
        () => refusedViewFace ?? (viewAccess.checking || awaitingPersonalViews ? null : (
            <PluginObjectView
                schema={objectViewSchema}
                dataSource={dataSource}
                views={mergedViews}
                activeViewId={activeViewId}
                onViewChange={onListViewChange}
                onEdit={onListEdit}
                onRowClick={handleRowClick}
                renderListView={renderListView}
                onCreateView={onListCreateView}
                hideNamedViewTabs
                onViewAction={onListViewAction}
            />
        )),
        [refusedViewFace, viewAccess.checking, awaitingPersonalViews, objectViewSchema, dataSource, mergedViews, activeViewId, onListViewChange, onListEdit, handleRowClick, renderListView, onListCreateView, onListViewAction],
    );

    // The page column — header, list, panels — that the record drawer draws
    // over (objectstack#27545); it keeps its full width (objectstack#28915).
    const pageColumn = (
        <ListViewBarHostContext.Provider value={setListBarHosted}>
        <div ref={setPageColumnEl} className="h-full flex flex-col bg-background min-w-0 overflow-hidden" {...{ [OBJECT_VIEW_PAGE_COLUMN_ATTR]: '' }}>
             {/* 1. Header with breadcrumb + description.
                 The managed-by badge sits inline with the title so the
                 lifecycle bucket (system / config / append-only /
                 better-auth) is communicated at a glance to an authoring
                 caller — it draws for no one else (objectui#12194); the previous
                 full-width banner was deliberately removed because it
                 (a) leaked engine-internal terminology and (b) repeated
                 itself on list/detail/form for the same record.

                 Mobile: hide the entire PageHeader. The title is already
                 surfaced in the top bar (e.g. "线索"), so re-rendering
                 the icon-pill + title again wastes ~60px of viewport
                 chrome that real-app conventions (Gmail / Notion / Linear)
                 reclaim for content. The create / import / overflow
                 actions move to a floating action button (see below), and
                 the title's view switcher 「VIEW ▾」 leads the list's
                 toolbar row, beside its filter / sort / display tools
                 (objectstack#27058). */}
             {/* objectstack#25992 slice 10: the header moved to `./objectViewPageHeader.tsx`. */}
             {/* objectstack#36113 — the page's first row: while the list's
                 view bar carries the page's acts it draws the object's icon
                 and name alone, ended by the shell's button group. */}
             <ObjectViewPageHeader {...pageBarProps} hosted={listBarHosted} comments={viewComments.button} />

             {/* Floating "+" action button — phone-only counterpart to the
                 PageHeader's primary create action we just hid. Positioned
                 above the bottom mobile-nav (h-12 + safe-area) so it
                 doesn't collide with it. Hidden on tablets/desktops
                 because the inline header button is already visible.

                 [#5153] Second render point of the SAME affordance, so it
                 consumes the SAME `objectCanCreate && createVisible` /
                 `createDisabled` pair as the header button — a phone user and a
                 desktop user must not get different verdicts for one
                 `userActions.create` declaration.

                 DISABLED, on a control with no greyed form of its own: this is
                 a bare `<button>`, not the design system's `Button`, so it
                 carries none of the latter's `disabled:` treatment. Rather than
                 collapse the three states to two (which would map
                 `disabledWhen` onto "hidden" and lose the distinction the spec
                 draws between hidden and greyed), it takes the native
                 `disabled` — which is what conveys the state to assistive tech
                 — plus the same `disabled:opacity-50
                 disabled:pointer-events-none` utilities `Button` itself uses,
                 so the visual affordance matches the header button's.

                 objectui#13134 — the list it floats over leaves room at its
                 end while it is drawn (`listFabClearance`), and only then: the
                 same `showCreate` decides both. */}
             {/* objectstack#35883 — not while cards are being selected. */}
             {showCreate && !listSelecting && (
               <button
                 type="button"
                 onClick={actions.create}
                 disabled={createDisabled}
                 className="sm:hidden fixed right-4 bottom-36 z-40 h-12 w-12 rounded-full bg-primary text-primary-foreground shadow-lg active:scale-95 transition-transform inline-flex items-center justify-center disabled:opacity-50 disabled:pointer-events-none"
                 aria-label={t('console.objectView.new')}
                 data-testid="mobile-fab-create"
               >
                 <Plus className="h-5 w-5" />
               </button>
             )}

             {/* CSV Import wizard (lazy-loaded) — opened from the toolbar
                 button above. On completion we bump refreshKey to re-fetch
                 the list so newly-imported rows show up. */}
             {showImport && (
               <Suspense fallback={null}>
                 <IdentityImportUnitLabel>
                   {(businessUnitLabel) => (
                     <ImportWizard
                       open={showImport}
                       onOpenChange={setShowImport}
                       objectName={objectDef.name}
                       objectLabel={servedObjectLabel(objectDef, language, objectLabel)}
                       fields={identityImportEnabled
                         // Identity import has a curated target set — the generic
                         // writable-field filter below would drop phone_number
                         // (readonly for CRUD; identity writes go through
                         // better-auth, framework#2782).
                         ? identityImportFields(objectDef.fields, perms, businessUnitLabel)
                         // Writable fields as WRITE targets + storage-backed
                         // readonly/autonumber fields as MATCH-ONLY targets (so
                         // update/upsert can match on the record number, #020) —
                         // see importTargetFields for the full derivation.
                         : importTargetFields(objectDef.name, objectDef.fields, perms)}
                       dataSource={identityDataSource ?? dataSource}
                       {...(identityImportEnabled ? {
                         // Offer only the modes the identity door accepts — the
                         // same constant its refusal reads (objectui#12697).
                         writeModes: IDENTITY_IMPORT_WRITE_MODES,
                         extraOptionsContent: (
                           <IdentityImportOptions
                             policy={identityPasswordPolicy}
                             onPolicyChange={setIdentityPasswordPolicy}
                             objectFields={objectDef.fields}
                           />
                         ),
                         renderResultExtra: (res: any) => (
                           <IdentityImportResultExtra serverResult={res?.serverResult} objectFields={objectDef.fields} />
                         ),
                       } : {})}
                       {...sharedMappingDoors({
                         // objectstack#37359 — a shared mapping is metadata every
                         // importer of the object picks: only the reader who may
                         // share a view saves one, into a package of the app or
                         // the one they pick when asked (a cancelled ask writes
                         // nothing), and Manage opens the object's mapping list.
                         canManageViews,
                         identityImport: identityImportEnabled,
                         metadataClient,
                         dataSource,
                         objectName: objectDef.name,
                         app: sharingApp,
                         t,
                         navigate,
                         closeWizard: () => setShowImport(false),
                       })}
                       onComplete={(result) => {
                         refreshData();
                         const ok = result.importedRows;
                         const skip = result.skippedRows;
                         if (skip > 0) {
                           toast.warning(t('console.objectView.importedWithSkipped', { ok, skipped: skip }));
                         } else if (ok > 0) {
                           toast.success(t('console.objectView.importedToast', { count: ok }));
                         }
                       }}
                     />
                   )}
                 </IdentityImportUnitLabel>
               </Suspense>
             )}

             {/* Views are switched from the page title (`titleSwitcher`,
                 objectstack#27594), on every face: a list, a chart and a view
                 the server refused alike. Its Manage views opens the dialog
                 below. On a phone the same switcher leads the list's toolbar
                 row (objectstack#27058). */}
             {canManageViews && views.length >= 1 && (
               <ManageViewsDialog
                 open={manageViewsOpen}
                 onOpenChange={setManageViewsOpen}
                 views={viewTabItems}
                 activeViewId={activeViewId}
                 viewTypeIcons={VIEW_TYPE_ICONS}
                 onRename={handleRenameView}
                 onDelete={handleDeleteView}
                 onSetDefault={handleSetDefaultView}
                 onSetPinned={handlePinView}
                 onReorder={handleReorderViews}
                 onAddView={handleAddView}
                 onConfigView={handleConfigViewFromRow}
                 onRestoreFactory={(id) => { void handleRestoreFactoryView(id); }}
               />
             )}

             {/* objectui#13330 — where people are added on a managed environment. */}
             {managedUsers && <ManagedUsersInviteLine t={t} actions={listActions} />}

             {/* objectstack#44746 — the queues and rules installed apps have in force, which this list does not hold. */}
             <InstalledItemsNote objectName={objectDef.name} metadata={metadataClient} data={dataSource} refreshKey={refreshKey} t={t} />
             {/* objectstack#47493 — the approval lists' link to the flows that make them. */}
             <ApprovalFlowsLine objectName={objectDef.name} t={t} />

             {/* objectstack#36395 — where bulk Change Owner is, on a layout that selects no rows. */}
             {bulkChangeOwnerGridOnly && (
               <p
                 className="flex items-center gap-2 border-b px-3 sm:px-4 py-1.5 text-xs text-muted-foreground"
                 data-testid="object-view-bulk-change-owner-grid-only"
               >
                 <Info className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                 <span className="min-w-0">{t('console.changeOwner.gridOnly')}</span>
               </p>
             )}

             {/* 2. Content — Plugin ObjectView with ViewSwitcher + Filter + Sort */}
             <div className="flex-1 overflow-hidden relative flex flex-row">
                <div className="flex-1 min-w-0 relative h-full flex flex-col">
                    <div className="flex-1 relative overflow-hidden">
                        {/* objectui#13134 — `listFabClearance`: room at the
                            end of the card list's scroller for the phone FAB. */}
                        <div className={['h-full overflow-auto', listFabClearance].filter(Boolean).join(' ')}>
                            {newField.provide(listView)}
                        </div>
                    </div>
                </div>
                {/* objectstack#39085 — the comments column narrows the list. */}
                {viewComments.column}
                {/* objectstack#39086 — the phone's comments page, over the list. */}
                {viewComments.page}
                {/* Metadata panel only shows for admin users */}
                <MetadataPanel
                    open={showDebug && isAdmin}
                    sections={[
                        { title: 'View Configuration', data: activeView },
                        { title: 'Object Definition', data: objectDef },
                    ]}
                />
                {/* Inline View Config Panel — Airtable-style right sidebar with slide animation */}
                <div
                    data-testid="view-config-panel-wrapper"
                    className={`transition-[max-width,opacity] duration-300 ease-in-out overflow-hidden ${
                        showViewConfigPanel && canManageViews ? 'max-w-[280px] opacity-100' : 'max-w-0 opacity-0'
                    }`}
                >
                    {viewConfigPanelMounted && <Suspense fallback={null}>
                        <ViewConfigPanel
                            open={showViewConfigPanel && canManageViews}
                            onClose={() => { setShowViewConfigPanel(false); setViewConfigPanelMode('edit'); }}
                            mode={viewConfigPanelMode}
                            activeView={activeView}
                            objectDef={objectDef}
                            onSave={handleViewConfigSave}
                            onViewUpdate={viewConfigPanelStaged ? undefined : handleViewUpdate}
                            onCreate={handleViewCreate}
                            metadataClient={metadataClient}
                            dataSource={dataSource}
                            onAfterChange={handleDraftBarChange}
                            readOnly={viewConfigPanelReadOnly}
                            notice={viewConfigPanelNotice}
                            staged={viewConfigPanelStaged ? {
                                value: stagedView,
                                stage: (view) => sharedViewStaging.stage(view, sharedViewItemLabel()),
                            } : undefined}
                        />
                    </Suspense>}
                </div>
                {createViewDialogMounted && <Suspense fallback={null}>
                    <CreateViewDialog
                        open={showCreateViewDialog && canManageViews}
                        onOpenChange={setShowCreateViewDialog}
                        existingLabels={views.map((v: any) => v.label).filter(Boolean)}
                        objectDef={objectDef}
                        onCreate={(cfg) => handleViewCreate(cfg)}
                    />
                </Suspense>}
                <PersonalViewNameDialog
                    open={!!personalViewDialog}
                    onOpenChange={(open) => { if (!open) setPersonalViewDialog(null); }}
                    title={personalViewDialog?.mode === 'saveAs'
                        ? t('console.objectView.draft.saveAsMyView')
                        : t('view.rename', { defaultValue: 'Rename' })}
                    initialName={personalViewDialog?.mode === 'saveAs'
                        ? t('console.objectView.draft.copyName', { name: listLabel })
                        : renamingPersonalView?.label ?? ''}
                    onSubmit={(name) => (personalViewDialog?.mode === 'rename'
                        ? keepToolbarFocus(() => handleRenamePersonalView(personalViewDialog.viewId, name))
                        : personalViewDialog?.mode === 'saveAs'
                            ? keepToolbarFocus(() => handleSaveAsMyView(name), { opensView: true })
                            : Promise.resolve(false))}
                    t={t}
                />
                {bulkChangeOwner && objectDef && (
                    <ChangeOwnerDialog
                        open
                        onOpenChange={(open) => { if (!open) setBulkChangeOwner(null); }}
                        objectDef={objectDef as any}
                        records={bulkChangeOwner.rows}
                        skipped={bulkChangeOwner.skipped}
                    />
                )}
                {bulkMoveCompany && objectDef && (
                    <MoveCompanyDialog
                        open
                        onOpenChange={(open) => { if (!open) setBulkMoveCompany(null); }}
                        objectDef={objectDef as any}
                        records={bulkMoveCompany}
                    />
                )}
             </div>
        </div>
        </ListViewBarHostContext.Provider>
    );

    return (
        <ActionProvider {...actionRuntime.actionProviderProps}>
        <RelatedRecordActionsProvider value={listRecordActions}>
        {/* objectstack#38149 — the package ask a view create opens. */}
        {packageAskDialog}
        {sharingApp.askDialog}
        {/* objectstack#25992 slice 10: the record pane moved to `./objectViewRecordOverlay.tsx`.
            On a phone no pane is mounted: a row opens the record's page
            (objectstack#27058). */}
        {phone ? pageColumn : (
        <ObjectViewRecordOverlay
            navOverlay={navOverlay}
            mode={navOverlay.mode}
            widthKey={drawerWidthKey}
            list={pageColumn}
            handleDrawerClose={handleDrawerClose}
            objectDef={objectDef}
            handleOpenAsPage={handleOpenAsPage}
            drawerRoot={drawerRoot}
            drawerRestore={drawerRestore}
            handleRootStep={handleRootStep}
            stepScope={listLabel}
            dataSource={dataSource}
            objects={objects}
            onEdit={onEdit}
        />
        )}
        {actionRuntime.dialogs}
        </RelatedRecordActionsProvider>
        </ActionProvider>
    );
}