/**
 * The list renderer of the Console `ObjectView` (`./ObjectView.tsx`):
 * `renderListView`, the callback the plugin `ObjectView` calls to draw a view
 * through `ListView` (and the `type: 'chart'` face through `ObjectChart`), with
 * the relay of the view's keys onto the list schema, the held list identity
 * refs, and the column-declaration flags only it reads, moved out of
 * `ObjectViewInner` verbatim (objectstack#25992, slice 11a). Every input is
 * passed in; the component reads the returned callback.
 */

import type { ColumnSummary } from '@objectstack/spec/ui';
import { useCallback, useLayoutEffect, useRef, useState, useSyncExternalStore, lazy, Suspense, type ReactNode } from 'react';
import { DENSITY_MODE_TO_ROW_HEIGHT, columnIdentity, normalizeListViewSchema, parseRelatedColumn, servedPackageId, type FilterTokenScope } from '@object-ui/core';
import { layKanbanDraft, listDraftPreference, nextColumnOrderDraft, nextKanbanDraft, type useListDraft } from './listDraftStore.js';
import { columnSummaryOf, columnsWithSummaries, declaredColumnFields } from './columnSummaryWrite.js';
import type { useObjectListLayout } from './listLayoutStore.js';
import type { ListViewPreference } from './listDraftStore.js';
const ObjectChart = lazy(() =>
  import('@object-ui/plugin-charts').then((m) => ({ default: m.ObjectChart })),
);
import { ListView, type ListEffectiveFilter, type ListFieldCreation, type ListFieldEditing, type ListToolbarTrailingState } from '@object-ui/plugin-list';
import type { ListColumn, ListViewSchema, TreeViewConfig, UIActionSchema } from '@object-ui/types';
import type { FilterBuilderRowGroup } from '@object-ui/components';
import type { useAuth } from '@object-ui/auth';
import type { useActionTextLocalizer } from '@object-ui/react';
import { useLocalization, type useObjectLabel, type useObjectTranslation } from '@object-ui/i18n';
import { resolveManagedByEmptyState, safeFirstStep } from '../utils/managedByEmptyState.js';
import { ListHeaderActionBar } from './objectViewHeaderLaunchGate.js';
import { usePreviewDrafts } from '../preview/PreviewModeContext.js';
import { withUnpublishedObjectReads } from '../preview/unpublishedObjectReads.js';
import { stagedFieldsDataSource, type StagedFields } from './objectViewNewField.js';
import { ORGANIZATION_ROLE_COLUMN, useOrganizationRoleColumn } from './organizationRoleColumn.js';
import { useMetadata } from '../providers/MetadataProvider.js';
import type { DataSource } from '@object-ui/types';
import { actionRendersAt } from '@object-ui/types';
import { isSavedViewId } from '../utils/viewIdentity.js';
import { warnSuppressedListNav } from '../utils/warnSuppressedListNav.js';
import type { useObjectActions } from '../hooks/useObjectActions.js';
import { DesignModeRecords, designModeRecordSource } from './designModeRecords.js';
import { substituteFilterTokens } from './objectViewHelpers.js';
import type { buildViewTabs } from './objectViewTabs.js';
import {
    timelineViewOptions,
    calendarViewOptions,
    ganttViewOptions,
    galleryViewOptions,
    kanbanViewOptions,
    isSameOptionsValue,
} from './objectViewOptions.js';
import { useViewTabsFit } from './objectViewChrome.js';
import { ListRecordCountContext } from './objectViewTitleSwitcher.js';
import { OpenInSidePanelButton } from './objectViewOpenAsPage.js';
import { ServerReadScope } from '@object-ui/permissions';
import { useExportGrantLink } from './setup/exportGrantLink.js';
import { RowCommentDots, type RowCommentDotHandoff } from './objectViewRowCommentDot.js';
import type { useObjectViewIdentity } from './objectViewIdentity.js';
import type { useObjectViewRecordNavigation } from './objectViewRecordNavigation.js';
import type { useObjectViewToolbarAffordances } from './objectViewToolbarAffordances.js';
import type { useObjectViewListUrlState, useObjectViewUrlFilters } from './objectViewListUrlState.js';
import type { useSavedListState } from './listToolbarFilterFold.js';
import type { ConsoleObjectViewProps } from './ObjectView.js';

/**
 * objectstack#30077 — the view's columns with the fields this user added
 * appended, in the shape the view's own columns take (a bare name beside bare
 * names, `{ field }` beside column objects), and the added names that are not
 * already one of the view's columns. A name the view itself declares is the
 * view's column, not an addition: it is left out of both, so hiding it goes
 * through `hiddenFields` as before. With nothing added the columns are
 * returned as they came.
 */
export function withAddedListColumns(
    columns: ListViewSchema['columns'],
    added: readonly string[] | undefined,
): { columns: ListViewSchema['columns']; addedFields: string[] } {
    if (!added || added.length === 0) return { columns, addedFields: [] };
    const declared = Array.isArray(columns) ? (columns as unknown[]) : [];
    const names = new Set(declared.map((c) => columnIdentity(c)).filter((n): n is string => !!n));
    const addedFields = added.filter((name) => !names.has(name));
    if (addedFields.length === 0) return { columns, addedFields };
    const asObjects = declared.some((c) => typeof c !== 'string');
    const appended = addedFields.map((field) => (asObjects ? { field } : field));
    return { columns: [...declared, ...appended] as ListViewSchema['columns'], addedFields };
}

/** The columns a view declares `hidden: true`, by name (objectstack#48000). */
function declaredHiddenColumns(columns: ListViewSchema['columns']): string[] {
    return ((columns ?? []) as unknown[])
        .filter((column) => (column as { hidden?: unknown } | null)?.hidden === true)
        .map((column) => columnIdentity(column))
        .filter((name): name is string => !!name);
}

/**
 * A view's `addRecord` as the object's own list hands it to `ListView`. On a
 * phone the page floats a round 「+」 on the same create (`ObjectView`), so the
 * top button, which the phone draws as a chip, is dropped there. The bottom
 * button and a switched-off block go through unchanged.
 */
function addRecordBesideOwnCreate(
    addRecord: ListViewSchema['addRecord'],
    phone: boolean,
): ListViewSchema['addRecord'] {
    if (!phone || addRecord?.enabled !== true || addRecord.position === 'bottom') return addRecord;
    return addRecord.position === 'both' ? { ...addRecord, position: 'bottom' } : undefined;
}

const NO_OBJECTS: readonly string[] = [];

/**
 * The objects whose definitions a designed list's field lists are made of: its
 * own, and the ones its lookups point at (a related record's field is a column
 * to add and a condition too).
 */
function designedObjects(objectDef: { name: string; fields?: unknown }): string[] {
    const fields = objectDef.fields as Parameters<typeof parseRelatedColumn>[1];
    return [objectDef.name, ...Object.keys(objectDef.fields ?? {})
        .flatMap((name) => parseRelatedColumn(`${name}.id`, fields)?.target ?? [])];
}

export function useObjectViewListRenderer({
    objectName,
    t,
    viewEmptyState,
    localizeActionTexts,
    viewDraft,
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
    rowOpensRecord,
    phoneTitle,
    viewBarTrailing,
    conditionRowEnd,
    handleListPersonalizationChange,
    handleToolbarFiltersChange,
    urlFilters,
    initialUfSelections,
    handleUserFilterSelectionsChange,
    viewPanelFilters,
    activeIsPersonal,
    listViewActions,
    onBulkChangeOwner,
    bulkChangeOwnerOffered,
    onBulkMoveCompany,
    bulkMoveCompanyOffered,
    onEffectiveFilterChange,
    fieldCreation,
    fieldEditing,
    stagedFields,
    designModeRefusal,
    byDefinition,
}: {
    objectName: string | undefined;
    t: ReturnType<typeof useObjectTranslation>['t'];
    viewEmptyState: ReturnType<typeof useObjectLabel>['viewEmptyState'];
    localizeActionTexts: ReturnType<typeof useActionTextLocalizer>;
    viewDraft: Partial<ReturnType<typeof buildViewTabs>[number]> | null;
    user: ReturnType<typeof useAuth>['user'];
    objectDef: ConsoleObjectViewProps['objects'][number];
    refreshKey: number;
    listAddRecordOpensCreate: ReturnType<typeof useObjectViewToolbarAffordances>['listAddRecordOpensCreate'];
    pageOffersCreate: ReturnType<typeof useObjectViewToolbarAffordances>['pageOffersCreate'];
    managedUsers: ReturnType<typeof useObjectViewIdentity>['managedUsers'];
    managedUserMarker: ReturnType<typeof useObjectViewIdentity>['managedUserMarker'];
    savedViews: Parameters<typeof buildViewTabs>[0]['savedViews'];
    listLayout: ReturnType<typeof useObjectListLayout>;
    /** objectstack#35955 — the open list's unsaved changes, and their writer. */
    listDraft: ReturnType<typeof useListDraft>;
    derivedColumnViewIds: Set<string>;
    baseView: ReturnType<typeof buildViewTabs>[number];
    activeView: ReturnType<typeof buildViewTabs>[number];
    listIdentityKey: ReturnType<typeof useObjectViewListUrlState>['listIdentityKey'];
    listSeedRef: ReturnType<typeof useObjectViewListUrlState>['listSeedRef'];
    writeListUrlState: ReturnType<typeof useObjectViewListUrlState>['writeListUrlState'];
    /** objectstack#30850 — the page the address carries, for `ListView`'s controlled `page`. */
    listPage: ReturnType<typeof useObjectViewListUrlState>['listPage'];
    filterScope: FilterTokenScope;
    actions: ReturnType<typeof useObjectActions>;
    handleRowClick: ReturnType<typeof useObjectViewRecordNavigation>['handleRowClick'];
    /** objectstack#26679 — the rows the list shows, for the drawer's root `↑` `↓`. */
    handleListRowsChange: ReturnType<typeof useObjectViewRecordNavigation>['handleListRowsChange'];
    /** objectstack#35853 — the count the list matched, the M of the record's 「第 N 条，共 M 条」. */
    handleListTotalChange: ReturnType<typeof useObjectViewRecordNavigation>['handleListTotalChange'];
    handleListTotalDeclined: ReturnType<typeof useObjectViewRecordNavigation>['handleListTotalDeclined'];
    /** objectstack#35854 — the name cell's 「在侧边打开」 (`./objectViewOpenAsPage.tsx`), or `null` for none. */
    openInPanel: { label: string; open: (recordId: string | number) => void } | null;
    /** objectstack#36015 — a lookup chip's record in the side drawer, or `undefined` where the list has none. */
    openReferencedRecord: ((objectName: string, recordId: string) => void) | undefined;
    /** objectstack#33317 — whether a row click opens the record: `false` for the `none` mode. */
    rowOpensRecord: boolean;
    /**
     * The view switcher, drawn at the start of the list's toolbar row — its
     * view bar (`ListView`'s `toolbarLeading`) — or above a chart, at every
     * width (objectstack#27058 on a phone, objectstack#35548 everywhere);
     * `null` with no view to switch.
     */
    phoneTitle: ReactNode;
    /**
     * objectstack#35878 — the right end of the view bar, given the list's own
     * tools there (its search): the page's create button and ⋮ More after
     * them. `null` ⇒ the list's search alone. Called afresh on every render
     * of the page, read through a store like the lead. Given, the list hands
     * it its export door too (objectstack#36113: 「Import / Export」 there).
     */
    viewBarTrailing: ((tools: ReactNode, state: ListToolbarTrailingState) => ReactNode) | null;
    /** objectstack#35878 — the condition row's right end: Discard and Save while the list holds a draft (objectstack#35955), or `null`. */
    conditionRowEnd: ReactNode;
    /** objectstack#28950 — what of the list differs from the view, keyed by the list identity. */
    handleListPersonalizationChange: ReturnType<typeof useObjectViewListUrlState>['handleListPersonalizationChange'];
    /** objectstack#43728 — the toolbar's quick filters a save keeps, keyed by the list identity. */
    handleToolbarFiltersChange: ReturnType<typeof useSavedListState>['handleToolbarFiltersChange'];
    urlFilters: ReturnType<typeof useObjectViewUrlFilters>['urlFilters'];
    initialUfSelections: ReturnType<typeof useObjectViewUrlFilters>['initialUfSelections'];
    handleUserFilterSelectionsChange: ReturnType<typeof useObjectViewUrlFilters>['handleUserFilterSelectionsChange'];
    /**
     * objectstack#30073 — the active view's own conditions when the Filter
     * panel holds them as rows (a personal view, `personalViewPanelFilters`):
     * the panel opens on them, they are not applied under the list a second
     * time, and the list judges its draft filters against them.
     */
    viewPanelFilters?: FilterBuilderRowGroup;
    /** The open view is one of the reader's own (`sys_personal_view`). */
    activeIsPersonal: boolean;
    /**
     * objectstack#35551 — the open view's rename, 保存 and full reset, for
     * the list's options menu (`ListView`'s `onRenameView` / `onSaveView` /
     * `onResetView`). Each is wired only when the reader may use it.
     */
    listViewActions?: {
        rename?: (label: string) => boolean | Promise<boolean>;
        save?: () => void;
        /** objectstack#42846 — why there is no `save` for a list that differs from its view (`ListView`'s `saveViewRefusal`); `null` says nothing. */
        saveRefusal?: string | null;
        reset?: () => void;
        /**
         * objectstack#36194 — the footer's calculation picks go into the list's
         * draft (`summaries`), on every column the saved body would carry:
         * set where the list holds a draft. Nothing a pick does writes.
         */
        draftsSummaries?: boolean;
    };
    /**
     * objectstack#35403 — the bulk Change Owner the grid's selection bar
     * offers, wired where the object offers the action (it makes the rows
     * selectable). It opens the page's Change Owner dialog over the selected
     * rows. Grid-only (objectstack#36395): a kanban, calendar, gallery or
     * other non-grid view takes no selection and offers no bulk entry.
     */
    onBulkChangeOwner?: (records: any[]) => void;
    /**
     * objectstack#35403 — whether the bar draws the entry now: the caller's
     * object-level transfer verdict (`useListChangeOwnerOffered`), asked once
     * a selection is open.
     */
    bulkChangeOwnerOffered?: boolean;
    /** objectstack#44086 — the bulk Move to Another Company, wired and held back as {@link onBulkChangeOwner} is. */
    onBulkMoveCompany?: (records: any[]) => void;
    bulkMoveCompanyOffered?: boolean;
    /**
     * objectstack#39085 — the list's effective filter (`ListView`'s
     * `onEffectiveFilterChange`), for the page's comments column, which reads
     * the threads of the records the view scopes. Given only while the column
     * is open: a closed column has the list build nothing for it.
     */
    onEffectiveFilterChange?: (report: ListEffectiveFilter) => void;
    /** objectstack#45521 — creating a field from 「Add column」, for a reader who may (`./objectViewNewField.tsx`). */
    fieldCreation?: ListFieldCreation;
    /** objectstack#45521 — editing a column's field from its header menu, for the same reader. */
    fieldEditing?: ListFieldEditing;
    /** objectstack#45521 — the fields created or edited and not saved yet: a created one is an empty column, never asked of the server. */
    stagedFields?: StagedFields;
    /** objectstack#46419 — why no record is written from the list, while the app is in Design mode; else `null`. */
    designModeRefusal: string | null;
    /** objectstack#46825 — a shared view is being designed (`designsSharedView`): the list's field lists follow the definition. */
    byDefinition: boolean;
}) {
    // objectstack#35551 — the host hands fresh closures every render; the list
    // reads the latest through a ref, and re-renders only when one appears or goes.
    const listViewActionsRef = useRef(listViewActions);
    listViewActionsRef.current = listViewActions;
    // objectstack#35403 — read through a ref like the view's acts above: the
    // list re-renders only when the offer appears or goes.
    const bulkChangeOwnerRef = useRef(onBulkChangeOwner);
    bulkChangeOwnerRef.current = onBulkChangeOwner;
    const offersBulkChangeOwner = !!onBulkChangeOwner;
    const bulkMoveCompanyRef = useRef(onBulkMoveCompany);
    bulkMoveCompanyRef.current = onBulkMoveCompany;
    const offersBulkMoveCompany = !!onBulkMoveCompany;
    // objectstack#39085 — read through a ref too: the list re-renders only
    // when the column opens or closes.
    const effectiveFilterRef = useRef(onEffectiveFilterChange);
    effectiveFilterRef.current = onEffectiveFilterChange;
    const reportsEffectiveFilter = !!onEffectiveFilterChange;
    const offersRename = !!listViewActions?.rename;
    const offersSave = !!listViewActions?.save;
    const saveRefusal = listViewActions?.saveRefusal ?? null;
    const offersReset = !!listViewActions?.reset;
    const offersSummaryPick = !!listViewActions?.draftsSummaries;
    // objectstack#27058 — below `sm` the title switcher is the phone's one
    // view control, so the list offers no layout switcher of its own there.
    const wideViewport = useViewTabsFit();
    // objectstack#35548 — the switcher leads the view bar at every width. The
    // page builds a new switcher element on every render; read through this
    // store, it re-draws itself without re-rendering the list (a `?recordId=`
    // step must leave the list alone, objectstack#27545 Target 5). The relay
    // keys only on whether there is one.
    const [leadStore] = useState(() => createLeadStore(phoneTitle));
    useLayoutEffect(() => {
        leadStore.set(phoneTitle);
    });
    const hasPhoneTitle = phoneTitle != null;
    // objectstack#35878 — the view bar's right end and the condition row's,
    // read through stores the same way, so a change in them redraws only them.
    const [trailStore] = useState(() => createLeadStore<((tools: ReactNode, state: ListToolbarTrailingState) => ReactNode) | null>(viewBarTrailing));
    const [rowEndStore] = useState(() => createLeadStore<ReactNode>(conditionRowEnd));
    useLayoutEffect(() => {
        trailStore.set(viewBarTrailing);
        rowEndStore.set(conditionRowEnd);
    });
    const hasViewBarTrailing = viewBarTrailing != null;
    const exportGrantLink = useExportGrantLink();
    // objectui#10694 — does the active view, as AUTHORED, declare a non-empty
    // `columns`? Booleans, so the relay keys on values and not on the memo's
    // Set (AGENTS.md #10).
    //
    // The TAB answers from its stored body: its own non-empty `columns`, never
    // the defaults the views memo drew into it.
    const activeTabDeclaresColumns = !!baseView && !derivedColumnViewIds.has(baseView.id)
        && Array.isArray(baseView.columns) && baseView.columns.length > 0;
    // A config-panel DRAFT answers only with `columns` the admin changed. The
    // panel seeds its draft from `activeView` and relays every field on every
    // edit (and again on Discard), so an untouched draft carries the tab's
    // columns verbatim — on an unprojected tab, the memo's drawn defaults.
    // Compared by content, never by identity (AGENTS.md #10).
    const draftColumnsEdited = !!viewDraft && viewDraft.id === baseView?.id && 'columns' in viewDraft
        && !isSameOptionsValue(viewDraft.columns, baseView?.columns);
    const activeViewDeclaresColumns = draftColumnsEdited
        ? Array.isArray(viewDraft!.columns) && viewDraft!.columns.length > 0
        : activeTabDeclaresColumns;
    // objectui#12505 — is the active tab a SAVED view (a row the adapter's
    // `listViews` serves), by the classifier every mutating handler asks
    // (`isSavedViewId`)? It decides where the user's own Hide Fields choice
    // applies on a tab that declares no projection (see `persistHiddenFields`).
    // A boolean, so the relay keys on a value (AGENTS.md #10).
    const activeViewIsSaved = !!baseView && isSavedViewId(savedViews, baseView.id);

    // objectui#10046 — the last per-kind blocks handed to `ListView` (the
    // `options` bag until #25923), so an equal-content rebuild keeps their
    // identities (see `isSameOptionsValue`).
    // A ref, not a `useMemo`: React may discard a memo cache and hand back a
    // fresh object (AGENTS.md #10); a ref survives every re-render, and the
    // value comparison — not the ref — is what decides a real change.
    const heldListOptions = useRef<Record<string, unknown>>({});
    // objectui#7237 — the same hold for the resolved `filter`, same reason:
    // token substitution hands back a NEW array of identical content on every
    // call, and `ListView` names `schema.filter` by identity in its fetch
    // effect, so each host re-render re-issued the identical list query.
    const heldListFilter = useRef<unknown>(undefined);

    // Render multi-view content via ListView plugin (for kanban, calendar, etc.)
    // The record actions, read when a handler runs: `useObjectActions` hands
    // back a new object on every render of the page, and a `?recordId=` change
    // must not re-render the list (objectstack#27545).
    const actionsRef = useRef(actions);
    actionsRef.current = actions;
    const createRecord = useCallback(() => actionsRef.current.create(), []);
    // The workspace zone the authored filter's date macros resolve in
    // (`resolveDateMacros` reads it from core); on a host that declares
    // `viewerTimeZone` it is the viewer's (objectstack#42495). It is served after the first
    // render, so it is a dependency of the callback below: when it lands, the
    // view's filter is resolved again and a changed day reaches the list.
    const { timezone: workspaceTimeZone } = useLocalization();

    // objectstack#32984 — in the draft preview, a list of an object the build
    // only drafted reads `OBJECT_NOT_FOUND` (not registered until its first
    // publish). That is an empty list, not a fault: the wrapper answers it
    // empty and names the object, and the list says why it is empty. One
    // wrapper per source, so the list's fetch never sees a new data source.
    //
    // objectstack#34807 — the same wrapper answers the list's object definition
    // with the draft-only fields marked (`readDraftPreviewObjectSchema`, read
    // through the provider's overlay), so `ListView` keeps them out of the
    // query and draws their columns empty. A new draft-aware `objectDef` (a
    // field drafted) makes a new wrapper, so the list re-reads its definition.
    const previewDrafts = usePreviewDrafts();
    const { getItem: getMetadataItem } = useMetadata();
    const getMetadataItemRef = useRef(getMetadataItem);
    getMetadataItemRef.current = getMetadataItem;
    const [unpublishedObjects, setUnpublishedObjects] = useState<ReadonlySet<string>>(() => new Set());
    const unpublishedReadsRef = useRef(new WeakMap<object, { revision: unknown; wrapped: DataSource }>());
    const previewDataSource = useCallback((ds: DataSource): DataSource => {
        const cached = unpublishedReadsRef.current.get(ds);
        if (cached && cached.revision === objectDef) return cached.wrapped;
        const wrapped = withUnpublishedObjectReads(
            ds,
            (name) => setUnpublishedObjects((prev) => (prev.has(name) ? prev : new Set(prev).add(name))),
            (name) => getMetadataItemRef.current('object', name),
        );
        unpublishedReadsRef.current.set(ds, { revision: objectDef, wrapped });
        return wrapped;
    }, [objectDef]);

    // objectstack#45521 — a field created here and not saved yet is a field
    // only a draft has, so the list reads it the way the preview's drafts are
    // read; an edited one is read as it will be saved. One wrapper per source and staged set, as above.
    const stagedReadsRef = useRef<{ ds: DataSource; fields: unknown; wrapped: DataSource } | null>(null);
    const stagedReads = useCallback((ds: DataSource): DataSource => {
        if (!stagedFields) return ds;
        const held = stagedReadsRef.current;
        if (held && held.ds === ds && held.fields === stagedFields) return held.wrapped;
        const wrapped = stagedFieldsDataSource(ds, objectDef.name, stagedFields);
        stagedReadsRef.current = { ds, fields: stagedFields, wrapped };
        return wrapped;
    }, [stagedFields, objectDef.name]);

    // objectstack#48186 — the Users list's "Organization role" column.
    const organizationRole = useOrganizationRoleColumn(objectDef.name);

    const renderListView = useCallback(({ schema: listSchema, dataSource: rawDs, onEdit: editHandler, className, refreshKey: pluginRefreshKey }: any) => {
        const shownDs = previewDrafts && rawDs ? previewDataSource(rawDs) : rawDs;
        const ownDs = shownDs && organizationRole ? organizationRole.reads(shownDs, activeIsPersonal) : shownDs;
        const ds = designModeRecordSource(ownDs ? stagedReads(ownDs) : ownDs, designModeRefusal);
        // Combine local refreshKey with the plugin ObjectView's refreshKey for full propagation
        const combinedRefreshKey = refreshKey + (pluginRefreshKey || 0);
        // objectui#10035 — AGENTS.md #8's corollary: refresh data, don't
        // rebuild UI. The counter above is a DATA signal, and it used to ride
        // in the `key` of everything below, so every save, delete, import or
        // realtime event threw the list away — its search box, open popovers,
        // scroll, selection and in-list visualization choice with it.
        // `identityKey` is what a remount is for (another object, another
        // view), and it is the whole key: `ListView` receives the counter as
        // `refreshTrigger`, which its fetch effect names, and the
        // visualizations that query for themselves (`gantt`, `chart`) refetch
        // in place on the data-invalidation bus (see `refreshData`). ⛔ Do not
        // put the counter back in the key.
        // `listIdentityKey` is this same identity plus the "Reset view"
        // generation (objectui#12418), which is the one other remount.
        const identityKey = listIdentityKey ?? `${objectName}-${activeView.id}`;
        const viewDef = activeView;

        // objectstack#35955 — the list's DRAFT (`./listDraftStore.ts`): its
        // sort, filters, grouping and search arrive through the seed below,
        // its columns and their order here. The column widths and the row
        // height are the reader's layout in this browser (`listLayout`), never
        // a draft.
        const viewOwnRowColor = viewDef.rowColor ?? listSchema.rowColor;
        const viewPref: ListViewPreference | undefined = listDraftPreference(
            listDraft.draft,
            listLayout.layout.perView?.[viewDef.id],
        );
        const persistListSort = (sort: Array<{ field: string; order?: string }>) => {
            listDraft.patch({ sort: sort as ListViewPreference['sort'] });
        };
        // One report carries the order and the widths: the order is a draft,
        // the widths are the reader's layout (a drag that changed only a width
        // hands back the order the draft already holds).
        // objectstack#47052 — a header drag names the columns drawn. The hidden
        // ones follow, where the list draws them once shown again, so a column
        // the order leaves out is one the list does not know, and a save keeps
        // its place (`layListStateOverView`).
        // objectstack#47152 — columns moved back to the view's own order are no change.
        // objectstack#39768 — until the reader picks fields, a column declared
        // `hidden: true` is hidden too; their pick is the whole list of hidden names.
        const persistListColumnState = (state: { order?: string[]; widths?: Record<string, number> }) => {
            listDraft.patch({
                columnOrder: nextColumnOrderDraft(state.order ?? [], {
                    columns: listColumns.columns,
                    fieldOrder: activeViewDeclaresColumns ? (viewDef.fieldOrder ?? listSchema.fieldOrder) : undefined,
                    hidden: viewPref?.hiddenFields ?? [...(viewHiddenFields ?? []), ...declaredHiddenColumns(listColumns.columns)],
                }),
            });
            const keptWidths = listLayout.layout.perView?.[viewDef.id]?.widths;
            if (JSON.stringify(state.widths ?? {}) !== JSON.stringify(keptWidths ?? {})) {
                listLayout.patchView(viewDef.id, { widths: state.widths ?? null });
            }
        };
        // objectui#11860 — what the list opens with: the URL's state, else this
        // cache (see `listSeedRef`). Same identity as the list's `key`.
        const listSeed = listSeedRef.current?.key === identityKey ? listSeedRef.current.state : undefined;

        // Warn in dev mode if flat properties are used instead of nested spec format.
        // ⛔ Only keys some spec per-kind block DECLARES (objectui#6152 round 15).
        // This list also named `dateField`, `groupBy`, `groupField`, `imageField`,
        // `xAxisField`, `subjectField`, `endField`, `cardFields`, `subtitleField`,
        // `yAxisFields`, `aggregation` and `series`, and told an author to move
        // them into the block, where every door refuses them by name and no
        // reader reads them (objectui#6152 rounds 14 and 15).
        if (process.env.NODE_ENV === 'development') {
            const flatKeys = ['startDateField', 'endDateField', 'locationField', 'chartType',
                'dependenciesField', 'progressField', 'colorField', 'allDayField',
                'latitudeField', 'longitudeField', 'zoom', 'center', 'descriptionField'];
            const nestedConfig = (viewDef as any)[viewDef.type] || {};
            const found = flatKeys.filter(k => k in viewDef && !(k in nestedConfig));
            if (found.length > 0) {
                console.warn(
                    `[Spec Compliance] View "${viewDef.id}" uses flat properties ${JSON.stringify(found)}. ` +
                    `Move them under viewDef.${viewDef.type || '<type>'} per @objectstack/spec protocol.`
                );
            }
        }

        /**
         * objectui#7891 — this branch forwards the AUTHORED `chart:` block, and
         * `config` is NOT part of it. Do not add a `config:` rung back.
         *
         * `@objectstack/spec`'s `ListChartConfigSchema` is a `strictObject`
         * declaring exactly `chartType` / `dataset` / `dimensions` / `values`,
         * and objectui binds it BY REFERENCE (`chart` is absent from
         * `LIST_VIEW_LOCAL_OVERRIDES`), so a `config` written on this block is
         * refused BY NAME — `unrecognized_keys ["config"]` — by the same schema
         * the platform's metadata write door parses every save through
         * (`saveMetaItem` -> `getMetadataTypeSchema('view')` -> 422
         * INVALID_METADATA, draft and publish alike). No conforming author can
         * write the key, and no write path can store it.
         *
         * Why nothing ever caught the forward: `ObjectChart` is published as
         * `(props: any)`, so this literal is checked against nothing whatever.
         * The `as any` casts that used to sit on both literals were measured
         * INERT — `tsc --noEmit` is green without them — so they are gone too;
         * they read as load-bearing and were not.
         *
         * Losing the key is a DEGRADE, not a break: `ChartRenderer` generates a
         * container config from `series` plus a positional palette when none is
         * present, so any non-conforming row still renders, with series-derived
         * labels and default colours.
         *
         * Pinned by `ObjectView.chartConfigForward-7891.test.tsx`.
         */
        if (viewDef.type === 'chart') {
            const chartConfig = viewDef.chart || {};
            // The way back to the other views is the view switcher
            // (objectstack#27594), which heads the chart in a bar of the
            // list's view bar's height (objectstack#27058, objectstack#35548)
            // and the list's view bar's padding (`TOOLBAR_ROW` in
            // plugin-list's `listToolbarRow.ts`, objectstack#35729): from `sm`
            // up 10px on the left puts the switcher's 6px-padded icon on the
            // list page's 16px line (objectstack#35663), so switching between
            // the list and the chart does not move it; below `sm` both bars
            // keep `px-2`.
            const chartPage = (chartFace: ReactNode) => (
                <div className="h-full flex flex-col min-w-0">
                    {hasPhoneTitle && (
                        <div className="border-b px-2 py-1.5 sm:h-10 sm:ps-2.5 sm:pe-2 sm:py-0 flex items-center justify-between gap-2 min-w-0 bg-background">
                            <ViewBarLead store={leadStore} />
                            {/* objectstack#35878 — the page's acts end this bar too. */}
                            {hasViewBarTrailing && <ViewBarTrailing store={trailStore} tools={null} state={NO_LIST_TOOLS} />}
                        </div>
                    )}
                    {chartFace}
                </div>
            );
            // Both chart branches below are keyed on `identityKey` alone
            // (objectui#10035): `ObjectChart` runs its own query and refetches
            // in place on the data-invalidation bus (see `refreshData`).
            //
            // ADR-0021 (objectstack-ai/objectstack#1890): dataset-bound chart — the single author-facing
            // shape. Selects dimensions/measures BY NAME and runs through the
            // governed queryDataset path (numbers consistent across surfaces).
            if (chartConfig.dataset) {
                const dims: string[] = Array.isArray(chartConfig.dimensions) ? chartConfig.dimensions : [];
                const vals: string[] = Array.isArray(chartConfig.values) ? chartConfig.values : [];
                return chartPage(
                    <Suspense key={identityKey} fallback={<div className="p-4 text-sm text-muted-foreground">{t('chart.loading')}</div>}>
                        <ObjectChart
                            dataSource={ds}
                            // The view's own served package, never the object's or the
                            // app's, sent as the reader's package (`callerPackage`,
                            // ADR-0150 D3): a view with none queries bare.
                            packageId={servedPackageId(viewDef)}
                            schema={{
                                type: 'object-chart',
                                dataset: chartConfig.dataset,
                                dimensions: dims,
                                values: vals,
                                chartType: chartConfig.chartType || 'bar',
                                xAxisKey: dims[0],
                                series: vals.map((v: string) => ({ dataKey: v, label: v })),
                                // no `config` rung — see the block above (#7891)
                                className: 'h-[400px] w-full',
                            }}
                        />
                    </Suspense>
                );
            }
            // ⛔ NO LEGACY INLINE AGGREGATE (objectui#6152 round 15). A block
            // that names no `dataset` used to be translated here from the
            // pre-ADR-0021 axes (`xAxisField`, `yAxisFields[0]`, `aggregation`)
            // plus a `series` and a `filter` read off the block, floored at
            // `'name'` / `'value'` when it declared none. The spec's
            // `ListChartConfigSchema` refuses all five by name at every door, so
            // the path retired with them, floors included — the same retirement
            // as `ListView`'s `case 'chart'` and `generateViewSchema`'s.
            //
            // What is left is the UNBOUND chart: an object-bound node that names
            // no category, which `ObjectChart` refuses on screen (objectui#8168,
            // `chart-missing-category-axis`) instead of aggregating on a name
            // nobody wrote. ⛔ Do not restore a floor here.
            return chartPage(
                <Suspense key={identityKey} fallback={<div className="p-4 text-sm text-muted-foreground">{t('chart.loading')}</div>}>
                    <ObjectChart
                        dataSource={ds}
                        schema={{
                            type: 'object-chart',
                            objectName: objectDef.name,
                            chartType: chartConfig.chartType || 'bar',
                            // no `config` rung — see the block above (#7891)
                            className: 'h-[400px] w-full',
                        }}
                    />
                </Suspense>
            );
        }

        // ADR-0053 wrong-context authoring: userFilters/quickFilters on an
        // object list view are suppressed below — say so instead of letting
        // the author stare at a toolbar with nothing where their filter
        // controls should be (#2219).
        warnSuppressedListNav(objectDef.name, viewDef.id || viewDef.name || '', viewDef as any, listSchema as any);

        // objectui#7029: present only when the view actually declared one.
        const calendarOptions = calendarViewOptions(viewDef);

        /**
         * objectui#12474 — the Hide Fields popover's choice is the READER's,
         * never written into the shared view by the click, so one user's click
         * hides no column for everyone and a walled tenant member is not
         * refused. Since objectstack#35955 it is a DRAFT (`listDraft`), kept
         * only once the reader saves it into a view. It is a SUBTRACTION from the columns
         * the view declares: the popover offers only those (and, objectui#11984,
         * only the ones the caller may read), and the list draws `columns`
         * minus this list, so it can never add a column.
         *
         * On a view that declares no projection (objectui#10694: the views
         * memo DRAWS default columns into it, and the relay applies none of
         * the VIEW's `hiddenFields` there, see `activeViewDeclaresColumns`)
         * the rule splits by the kind of view:
         *
         * - A SAVED view (objectui#12505): the choice is stored all the same,
         *   and the relay's `hiddenFields` rung applies it — this user's list
         *   only, never the view's authored key — as a subtraction from the
         *   columns the view draws by default. It never adds a column: a
         *   stored name the drawn set lacks (a field since removed, a column
         *   the view later stops drawing) matches nothing and stays inert.
         *   Another user, with no list of their own, sees the defaults.
         * - A SYSTEM view, or the console-made fallback tab: session-only,
         *   per objectui#10694's ruling 5839344270 (B), whose operative
         *   sentence names "an object-route view that declares no projection
         *   and is not a saved view". `ListView` still hides the column in its
         *   own state, and nothing is stored. The author's remedy there is to
         *   declare `columns`.
         */
        const persistHiddenFields = (hidden: string[]) => {
            if (!activeViewDeclaresColumns && !activeViewIsSaved) return;
            listDraft.patch({ hiddenFields: hidden });
        };

        /**
         * objectstack#30077 (ruling 6631126993, option A) — the object's fields
         * this user ADDED to their list as columns with the same popover, held
         * in the list's draft beside their hidden fields (`addedFields`,
         * objectstack#35955): Save keeps them in a view, Discard drops them with
         * the rest of the draft. The `columns` rung below appends them to
         * the view's columns, so the list fetches, expands and draws them as it
         * does a declared column; `ListView` offers only fields the caller may
         * read. Offered where a Hide Fields choice is stored, never on the
         * system view or fallback tab whose hide is session-only (objectui#10694
         * ruling 5839344270): there the door is not wired, so the popover lists
         * the view's columns alone, as before.
         */
        const addedFieldsStored = activeViewDeclaresColumns || activeViewIsSaved;
        const listColumns = withAddedListColumns(
            listSchema.columns,
            addedFieldsStored ? viewPref?.addedFields : undefined,
        );
        /**
         * objectstack#36194 — the footer's calculations are part of the draft
         * too: a pick applies at once (the columns the list draws carry it)
         * and is written nowhere; Discard drops it, Save keeps it. The menu is
         * offered on the columns a saved body carries (the columns the list
         * draws, the reader's added ones included), the only columns the draft
         * can carry a calculation on, once their field is saved. A pick of the
         * view's own calculation drops the column from the draft.
         */
        const summaryColumns = columnsWithSummaries(listColumns.columns as ListColumn[] | string[] | undefined, listDraft.draft.summaries) as ListViewSchema['columns'];
        const summaryPickFields = offersSummaryPick
            ? declaredColumnFields(listColumns.columns as ListColumn[] | string[] | undefined)?.filter((field) => !stagedFields?.added?.[field] && !(organizationRole && field === ORGANIZATION_ROLE_COLUMN))
            : undefined;
        const pickDraftSummary = (field: string, summary: ColumnSummary | null): boolean => {
            const own = columnSummaryOf(listColumns.columns as ListColumn[] | string[] | undefined, field);
            const { [field]: _replaced, ...rest } = listDraft.draft.summaries ?? {};
            listDraft.patch({ summaries: (summary ?? null) === own ? rest : { ...rest, [field]: summary ?? null } });
            return true;
        };
        const persistAddedFields = (added: string[]) => {
            listDraft.patch({ addedFields: added.length > 0 ? added : undefined });
        };

        /**
         * objectui#12949 — the VIEW'S OWN density and hidden fields, before
         * this user's preference (objectui#12474) is laid over them by the
         * `rowHeight` and `hiddenFields` rungs below. `ListView` reads these
         * through its `viewDefaults` prop: the Display control's count and its
         * "Reset to view default" compare the user's list against the view's,
         * not against the user's own stored choice. On a view that declares no
         * `columns` the view's authored `hiddenFields` is never applied
         * (objectui#10694, objectui#12505), so the view hides nothing there.
         */
        const viewRowHeight: ListViewSchema['rowHeight'] =
            (normalizeListViewSchema(viewDef ?? {}) as Pick<ListViewSchema, 'rowHeight'>).rowHeight
            ?? listSchema.rowHeight;
        const viewHiddenFields: ListViewSchema['hiddenFields'] = activeViewDeclaresColumns
            ? ((viewDef as any).hiddenFields ?? listSchema.hiddenFields)
            : undefined;
        // objectstack#28948 — and the view's own sort, under the user's (the
        // `sort` rung below lays a link's or the user's stored sort over it).
        const viewSort: ListViewSchema['sort'] = (viewDef as any).sort ?? listSchema.sort;

        /**
         * objectstack#28948 — a reset to the view's own is not a choice. The
         * list's "Reset to view default" (the Display control's, the sort
         * popover's) names the parts it put back, and they are CLEARED from
         * the draft and the reader's layout rather than kept as the view's
         * values, so a later change to the view reaches them.
         * The sort leaves the URL too, which would otherwise seed it again.
         * A deliberate `sort: []` or `hiddenFields: []` still arrives through
         * `persistListSort` / `persistHiddenFields` and stays in the draft.
         */
        const restoreViewDefaults = (parts: ReadonlyArray<'sort' | 'hiddenFields' | 'rowHeight'>) => {
            // objectstack#35955 — the sort and the hidden fields leave the
            // draft; the row height leaves the reader's layout.
            if (parts.includes('sort')) listDraft.patch({ sort: undefined });
            if (parts.includes('hiddenFields')) listDraft.patch({ hiddenFields: undefined });
            if (parts.includes('rowHeight')) listLayout.patchView(viewDef.id, { rowHeight: null });
            if (parts.includes('sort')) writeListUrlState({ sort: null });
        };


        /**
         * ⚠️ THE RELAY. Every key below is a rung carrying the ACTIVE VIEW's
         * value into `ListView`; `...listSchema` carries the HOST's.
         *
         * A `ListViewSchema` member with NO rung here is invisible to tsc, to
         * lint and to the tests — `viewDef` is `Record<string, any>`, so
         * nothing REQUIRES a key to be written. That silence shipped the same
         * defect three times (objectui#7199 `description`, objectui#7218
         * `rowColor`, objectui#7516 `fieldOrder` — all three carry their rung
         * below now), and objectui#7559 ended it:
         * `ObjectView.relayRungCensus-7559.test.ts` re-derives the member set
         * from the zod mirror at test time and requires every member to have
         * either a rung here or a DECLARED absence with a reason.
         *
         * ⇒ Adding a member to `ListViewSchema` and not relaying it is fine —
         * but it must be said out loud, in that file's `ABSENCES` ledger. ⛔ The
         * ledger is not a place to record a rung you did not feel like adding:
         * the kinds carry evidence, and each one is checked.
         */
        // objectui#10046 — equal content keeps the identity `ListView`'s fetch
        // effect names for each per-kind block (it names each one by key); a
        // real change (any differing value) still hands over the new block and
        // still refetches. Pinned by `ObjectView.hostRerenderRefetch-10046.test.tsx`.
        const heldKindBlocks = heldListOptions.current;
        const holdBlock = <T,>(kind: string, block: T): T => {
            if (isSameOptionsValue(heldKindBlocks[kind], block)) return heldKindBlocks[kind] as T;
            heldKindBlocks[kind] = block;
            return block;
        };

        const fullSchema: ListViewSchema = {
            ...listSchema,
            // objectstack#27626 — `columns` is named by identity in `ListView`'s
            // fetch effect too, and opening or closing a record hands this page
            // new object documents of equal content: hold it like the blocks.
            // objectstack#30077 — plus the fields this user added (see
            // `withAddedListColumns`).
            // objectstack#36194 — and the footer calculations the draft holds,
            // drawn at once (`summaryColumns`).
            // objectstack#48186 — and, on the Users list, the organization role.
            columns: holdBlock('columns', organizationRole ? organizationRole.columns(activeView.id, summaryColumns) : summaryColumns),
            // objectui#10035 — the refresh signal, in place of the remount the
            // key used to force. The spread above carries only the plugin
            // ObjectView's counter; this page's own counter (actions, import,
            // realtime, view edits, the console's `externalRefreshKey`) reached
            // `ListView` through the key alone. Both counters only grow, so
            // their sum moves whenever either does.
            refreshTrigger: combinedRefreshKey,
            // The active view's display label (same string the title's view
            // switcher shows) — ListView appends it to export download filenames.
            label: viewDef.label ?? listSchema.label,
            /**
             * The active view's own description — the sentence the author wrote
             * to caveat THIS view (scope, staleness, "this lens is for
             * browsing, the dashboard is authoritative"), which is exactly the
             * text a per-view description is wanted for (objectui#7199).
             *
             * It was the one key of this relay's set with no rung, so
             * `schema.description` at the `ListView` end could only ever be the
             * object-level list's description and a per-view one was
             * unreachable — authored, validated, built and served, then
             * silently dropped here. Nothing errored: the value simply never
             * arrived, and the only symptom was a sentence missing from the
             * screen.
             *
             * ⚠️ NOT the object's own `objectDef.description`, which this page
             * renders as the `PageHeader` subtitle further down. Crossing the
             * two would put a view's caveat where the object's blurb belongs.
             * Same two-rung shape as `label` above.
             */
            description: viewDef.description ?? listSchema.description,
            // Propagate appearance/view-config properties for live preview.
            // objectui#7924 (ruling A′): the view's density is read THROUGH the
            // fold, view over list, the same route as the `userActions` rung
            // below. A stored view that still spells it `densityMode` arrives
            // here as `rowHeight`, and this relay never names the retired key.
            // objectui#12474 — the density this user chose is laid over it:
            // the view's own is the default for a user who has not chosen.
            // The fold stays spelled out on this rung, where the relay census
            // (`ObjectView.relayRungCensus-7559.test.ts`) reads it for the
            // retired `densityMode`; `viewRowHeight` above is the same value.
            rowHeight:
                viewPref?.rowHeight
                ?? (normalizeListViewSchema(viewDef ?? {}) as Pick<ListViewSchema, 'rowHeight'>).rowHeight
                ?? listSchema.rowHeight,
            // The sort, the column order and the hidden fields are the list's
            // draft; the widths and the density are the reader's layout in
            // this browser (`listLayout`). Neither writes `/meta/view`: no list
            // toolbar control writes the shared view; Save and the view
            // editor's explicit save do.
            //
            // objectui#11860 — a sort the URL carries is applied over the
            // view's: an opened link sorts as it was sorted. Without a link,
            // the seed carries the sort this user left the view with
            // (objectui#12418). The view's own is `viewDefaults.sort`
            // (objectstack#28948): the sort popover's "reset to default"
            // returns there and clears the stored sort, as "Reset view" does.
            sort: listSeed?.sort ?? (viewDef as any).sort ?? listSchema.sort,
            // objectui#11860 — and a grouping the URL carries is laid over the
            // view's, which the caller composed into `listSchema` (the census
            // declares `grouping` relayed upstream; this reads no `viewDef`).
            // `ListView` seeds its toolbar grouping from this value.
            grouping: listSeed?.grouping ?? listSchema.grouping,
            // The ONE place this view's effective filter is computed (#2890).
            // It used to be computed twice — once here as `filter` for the child
            // views, once further down as `filters` for ListView — with the two
            // copies subtly different (only this one fell back to
            // `listSchema.filter`; only that one ran token substitution over the
            // URL filters). Now: base ?? listSchema, concatenated with the URL
            // filters, and substituted as a whole.
            filter: (() => {
                // A view whose conditions the panel holds is filtered by the
                // panel (objectstack#30073), never by its stored list as well.
                const base = viewPanelFilters ? undefined : ((viewDef as any).filter ?? listSchema.filter);
                const baseArr = Array.isArray(base) ? base : base ? [base] : [];
                const combined = urlFilters.length ? [...baseArr, ...urlFilters] : base;
                const resolved = substituteFilterTokens(combined, filterScope);
                // objectui#7237 — equal content keeps the identity `ListView`
                // names (and hands the self-querying views); a real change —
                // another URL filter, another session scope, a date macro that
                // resolves differently (a new day, or the workspace zone
                // arriving) — still hands over the new value.
                if (isSameOptionsValue(heldListFilter.current, resolved)) {
                    return heldListFilter.current;
                }
                heldListFilter.current = resolved;
                return resolved;
            })(),
            /**
             * objectui#10694 — both composition keys apply only when the view
             * declares a non-empty `columns`. The views memo draws defaults
             * into an unprojected view, and `ListViewSchema.columns` (spec
             * source at objectstack `origin/main`, objectstack#19598) says an
             * empty list "declares no projection, so neither of them applies".
             * The same gate `InterfaceListPage` puts on a source view
             * (objectui#10638), so the two routes compose a view one way. The
             * value is set to `undefined`, not omitted: `...listSchema` above
             * already carries the host's echo of the view's keys.
             */
            hiddenFields: activeViewDeclaresColumns
                // objectui#12474 — this user's own hidden fields over the
                // view's (a subtraction from the same `columns`).
                ? (viewPref?.hiddenFields ?? viewHiddenFields)
                // objectui#12505 — on an unprojected SAVED view, this user's
                // own list alone, subtracted from the drawn defaults; the
                // view's authored key stays unapplied, as above. See
                // `persistHiddenFields` for why a system view gets none.
                : activeViewIsSaved
                    ? viewPref?.hiddenFields
                    : undefined,
            /**
             * The per-view ORDERING of the field composition
             * `columns` x `hiddenFields` x `fieldOrder` (objectui#7516) —
             * objectstack#15184 ruling B kept the key and wrote the
             * composition into the contract: `columns` projects,
             * `hiddenFields` (the rung above) subtracts, `fieldOrder` sorts
             * what survives, an unlisted survivor sorting last. `ListView`'s
             * `effectiveFields` memo runs those steps on `schema.fieldOrder`;
             * this rung only delivers the view's value into that slot, the
             * one the list-node spelling fills, so the two compose alike.
             *
             * View over list node — the precedence of the `hiddenFields` rung
             * above; a view that authors no order keeps the list node's. It
             * was the one per-view half of the composition with no rung:
             * authored, served, then dropped here.
             */
            fieldOrder: activeViewDeclaresColumns
                ? (viewDef.fieldOrder ?? listSchema.fieldOrder)
                : undefined,
            // The reader's draft column order and widths (a stored view row
            // carries no column layout since objectstack#36403).
            // `{}` when there is none: this host keeps the layout, so the
            // grid's own per-browser fallback must not stand in for it (and a
            // Discard must reach the grid).
            columnState: viewPref?.columnState ?? {},
            onDensityChange: (mode) => {
                // objectui#12474 — the reader's density, on their layout in
                // this browser, never the shared view. Kept as the
                // spec-canonical `rowHeight`, the vocabulary the rung above reads.
                listLayout.patchView(viewDef.id, {
                    rowHeight: DENSITY_MODE_TO_ROW_HEIGHT[mode],
                });
            },
            onSortChange: persistListSort,
            // NO `onFilterChange` (objectui#4155): the filter panel is session
            // state. ListView keeps it in `currentFilters` and applies it to the
            // live query; nothing about it reaches the stored view.
            onHiddenFieldsChange: persistHiddenFields,
            onColumnStateChange: persistListColumnState,
            // objectui#11013 — `inlineEdit` only. The `editRecordsInline`
            // spelling this also read has no producer: no console surface
            // writes it and the spec's view schema refuses it by name.
            inlineEdit: viewDef.inlineEdit ?? listSchema.inlineEdit,
            // ADR-0047 — spec `appearance` (incl. allowedVisualizations, the
            // runtime visualization whitelist) flows from the view metadata;
            // the legacy bare `showDescription` flag is folded in on top.
            appearance: viewDef.appearance
                ? (viewDef.showDescription != null
                    ? { ...viewDef.appearance, showDescription: viewDef.showDescription }
                    : viewDef.appearance)
                : (viewDef.showDescription != null
                    ? { showDescription: viewDef.showDescription }
                    : listSchema.appearance),
            // The author's INTENT to offer a visualization switcher: more than
            // one type whitelisted. Deliberately not the final predicate — this
            // face counts the whitelist, and the whitelist is not the offer.
            //
            // `ListView` intersects it with the capability gate and draws the
            // chrome only when the INTERSECTION has more than one entry
            // (objectui#7547, `viewSwitcherOffered`). It has to be decided
            // there: the gate that knows which types actually resolve lives in
            // that component, so a view whitelisting `['grid', 'timeline']`
            // with no timeline block reads as two here and one there. Counting
            // this number alone is what drew switcher chrome around a single
            // Grid entry.
            //
            // objectstack#27058 — not on a phone: the title switcher is the
            // phone's one view control, and the Display menu drops its Layout
            // row there.
            showViewSwitcher: (!hasPhoneTitle || wideViewport)
                && ((viewDef.appearance ?? listSchema.appearance)?.allowedVisualizations?.length ?? 0) > 1,
            // Toolbar policy — one vocabulary (#2890). Stored views may still
            // carry the legacy bare `show*` flags, so each side is run through
            // `normalizeListViewSchema` (the single fold) and merged, view over
            // list. This relay never names a legacy key itself.
            userActions: {
                ...(normalizeListViewSchema(listSchema ?? {}) as { userActions?: object }).userActions,
                ...(normalizeListViewSchema(viewDef ?? {}) as { userActions?: object }).userActions,
            },
            // objectui#11013 — no `allowExport` rung, and `exportOptions` is no
            // longer withheld on a view's `allowExport: false`. Nothing writes
            // `allowExport` onto a view: no console surface does, and the
            // spec's view schema refuses it by name (the seat's disposition on
            // objectstack#20456: no producer, no declared spelling). The
            // export gate `ListView` keeps reading is the HOST's, carried in
            // by `...listSchema` from the object-view node.
            exportOptions: viewDef.exportOptions ?? listSchema.exportOptions,
            color: viewDef.color ?? listSchema.color,
            /**
             * The spec-canonical row-colour CONFIGURATION the author put on
             * THIS view (objectui#7218) — `ListView` seeds `rowColorConfig`
             * from it and colours whole rows from the named field's value.
             *
             * It was the one key of this relay's set with no rung, so
             * `schema.rowColor` at the `ListView` end could only ever be what
             * the host put on the list schema, and a per-view colour was
             * unreachable — authored, validated, built and served, then
             * silently dropped here. Same two-rung shape as `description`
             * above, and the same shape the interface route has shipped all
             * along (`InterfaceListPage.tsx`, `rowColor: view.rowColor`).
             *
             * The bare `color` above is the LEGACY shorthand for this same
             * feature and already had a rung; this adds the canonical one.
             *
             * NOT `userActions.rowColor`, relayed above through the toolbar
             * fold — that is a boolean permission toggle sharing this name at
             * a different nesting level ('may the user open the colour panel'
             * versus 'what the colours are').
             */
            // objectstack#35955 — the reader's unsaved row colour (the list's
            // draft, `null` for "none") over the view's own; the view's own
            // goes to `viewDefaults` below, for Discard and Save.
            rowColor: listDraft.draft.rowColor !== undefined
                ? (listDraft.draft.rowColor ?? undefined)
                : viewOwnRowColor,
            // objectstack#35955 — and the reader's unsaved layout.
            viewType: listDraft.draft.viewType ?? listSchema.viewType,
            // objectui#11013 — the seven renderer flags this relay used to read
            // off the active view (`wrapHeaders`, `clickIntoRecordDetails`,
            // `addRecordViaForm`, `addDeleteRecordsInline`,
            // `collapseAllByDefault`, `fieldTextColor`, `prefixField`) have no
            // rung. No console surface writes one onto a view, no view in this
            // repository authors one, and the spec's view schema refuses each
            // by name, so a stored view never supplies them. What reaches
            // `ListView` is the host's value, carried by `...listSchema` from
            // the object-view node (the objectui#5097 host-composition keys).
            // The census answers each in `ObjectView.relayRungCensus-7559.test.ts`.
            //
            // ViewData source override (spec `data` key): a view authored with
            // `data: {provider:'value', items}` must survive this explicit
            // picklist, or ObjectGantt falls back to provider:'object'.
            data: (viewDef as any).data ?? (listSchema as any).data,
            // Propagate new spec properties (P0/P1/P2)
            navigation: viewDef.navigation ?? listSchema.navigation,
            selection: viewDef.selection ?? listSchema.selection,
            pagination: viewDef.pagination ?? listSchema.pagination,
            // objectstack#27626 — named by identity in the fetch effect too.
            searchableFields: holdBlock('searchableFields', viewDef.searchableFields ?? listSchema.searchableFields),
            resizable: viewDef.resizable ?? listSchema.resizable,
            rowActions: viewDef.rowActions ?? listSchema.rowActions,
            /**
             * Row-context action definitions derived from `objectDef.actions`
             * filtered by `actionRendersAt(action, 'record_row')`. These are full
             * `ActionDef` records (with label/icon/variant/params/recordIdParam
             * /bodyShape) the row menu renders with i18n-correct labels and
             * dispatches via the action runner; legacy `rowActions: string[]`
             * remains for back-compat where the action lives elsewhere.
             */
            rowActionDefs: (Array.isArray((objectDef as any)?.actions)
                ? (objectDef as any).actions
                    // `actionRendersAt`: a `record` action is on each row too.
                    .filter((a: any) => actionRendersAt(a, 'record_row'))
                    // Localize label / confirm / success the same way the
                    // record_page and list paths do — through the ONE
                    // shared resolver (objectui#4265), so this surface cannot
                    // drift back to a label-only resolution. The `visible` CEL
                    // is forwarded untouched (spread inside the localizer) and
                    // evaluated per-row at render time inside RowActionMenu.
                    .map((a: any) => localizeActionTexts(objectDef.name, a))
                : []),
            /**
             * Selection-bar defs. The bar's actions are the object's placed at
             * `selection` (objectstack#36496), which `ObjectGrid`, the single
             * convergence point of all three list callers, reads off the
             * object itself (`selectionBarActions`). What we pass through is
             * the view author's own inline defs.
             */
            bulkActionDefs: (viewDef as any).bulkActionDefs ?? (listSchema as any).bulkActionDefs,
            sharing: viewDef.sharing ?? listSchema.sharing,
            // objectui#13089 — the Add button `ListView` draws from
            // `addRecord.enabled` opens the header New's create (`onAddRecord`
            // below), so it follows the New's verdict: withheld, not drawn
            // dead, for a viewer who may not create or whose create is greyed.
            // Below `sm` the page floats its own round 「+」 on the same create,
            // so the top one stays out of the phone's row (objectstack#43732).
            addRecord: listAddRecordOpensCreate
                ? addRecordBesideOwnCreate(viewDef.addRecord ?? listSchema.addRecord, !wideViewport)
                : undefined,
            conditionalFormatting: viewDef.conditionalFormatting ?? listSchema.conditionalFormatting,
            // ADR-0047 (amended, objectui #2338): this is the object default
            // list = "views" mode. `dropdown` (value-chip) userFilters ARE
            // allowed here — they're the Airtable quick-filter pills. Only the
            // `tabs` preset style stays page-only (it would collide with the
            // title's view switcher, which owns view switching — use
            // `listViews` for named presets). `quickFilters` stays suppressed
            // entirely.
            quickFilters: undefined,
            userFilters: (() => {
                const uf = (viewDef.userFilters ?? listSchema.userFilters) as
                    | { element?: string; tabs?: unknown }
                    | undefined;
                return uf && uf.element !== 'tabs' && uf.tabs == null ? uf : undefined;
            })(),
            showRecordCount: viewDef.showRecordCount ?? listSchema.showRecordCount,
            allowPrinting: viewDef.allowPrinting ?? listSchema.allowPrinting,
            emptyState: previewDrafts && objectDef?.name && unpublishedObjects.has(objectDef.name)
                ? {
                    title: t('preview.unpublishedList.title', {
                        defaultValue: 'Records appear here once you publish',
                    }),
                    message: t('preview.unpublishedList.message', {
                        defaultValue: 'You are previewing an object that is not published yet, so it has no records. Publish to start adding records, or to load its sample data.',
                    }),
                }
                : viewEmptyState(
                    objectDef.name,
                    viewDef.name || viewDef.id || '',
                    viewDef.emptyState
                        ?? listSchema.emptyState
                        ?? resolveManagedByEmptyState((objectDef as any)?.managedBy, t, objectDef.name, (objectDef as any)?.userActions, pageOffersCreate),
                ),
            aria: viewDef.aria ?? listSchema.aria,
            // (the legacy `filters` twin of the `filter` above lived here until
            // #2890 — see the note at its single remaining computation)
            //
            // objectui#11860 — and a second `sort` write lived here, the view's
            // own sort spread in AFTER the `sort` rung above. Redundant with
            // that rung while it read the view alone; once the rung put a
            // URL-carried sort first, this spread overrode it on every view
            // that declares a sort, so a link's sort reached the address bar
            // and never the query. The rung is the one `sort` write.
            // [#25923] The eight per-kind blocks go out at the TOP level, the
            // one place `ListView` reads them. They rode the legacy `options`
            // bag until the spec retired it; a stored row's own bag is folded
            // onto its top-level blocks by the server before it reaches this
            // page (the spec's D2 conversion `list-view-options-bag-folded`), so
            // `viewDef` is the row's whole declaration. All eight keys are set,
            // so a block `listSchema` carries for the host `views` entry never
            // outranks what this page relays (it never did through the bag).
            // The lane key is the spec's `groupByField`, not the legacy
            // `groupField` this used to write. See `kanbanViewOptions`.
            //
            // objectstack#36370 — with the board's settings the list's draft
            // holds laid over it (`layKanbanDraft`): a change in 视图设置 or in
            // a lane's menu draws at once and is kept by Save alone.
            kanban: holdBlock('kanban', layKanbanDraft(kanbanViewOptions(viewDef, objectDef), listDraft.draft.kanban)),
            // The calendar config the view DECLARED, or `undefined` — never
            // an invented field name (objectui#7029). With no block,
            // ListView's capability gate stops offering the
            // Calendar toggle for a view that configured none, and a view
            // forced onto the calendar renderer reaches its refusal screen.
            calendar: holdBlock('calendar', calendarOptions),
            // The date axis is resolved once, in ListView — this face only
            // forwards what the view declared, floored at 'name'
            // (objectui#3129, objectui#6557). See `timelineViewOptions`.
            timeline: holdBlock('timeline', timelineViewOptions(viewDef)),
            map: holdBlock('map', {
                locationField: viewDef.map?.locationField,
                titleField: viewDef.map?.titleField || 'name',
                latitudeField: viewDef.map?.latitudeField,
                longitudeField: viewDef.map?.longitudeField,
                zoom: viewDef.map?.zoom,
                center: viewDef.map?.center,
            }),
            // The gallery config the view DECLARED, title floored at
            // 'name', and no invented cover field (objectui#7547). With no
            // cover binding to forward, ListView's capability gate stops
            // offering the Gallery toggle to a view that configured none.
            // See `galleryViewOptions`.
            gallery: holdBlock('gallery', galleryViewOptions(viewDef)),
            // The gantt config the view DECLARED, title floored at 'name' —
            // never an invented date field (`5f4514f7b`). With no date
            // binding to forward, ListView's capability gate stops offering
            // the Gantt toggle to a view that configured none, and a view
            // forced onto the gantt renderer reaches its refusal screen.
            // See `ganttViewOptions`.
            gantt: holdBlock('gantt', ganttViewOptions(viewDef)),
            tree: holdBlock('tree', {
                // Self-referencing tree-grid config (plugin-tree). Spread the
                // full view-defined tree first so parentField/fields/
                // defaultExpandedDepth survive; labelField is floored at
                // 'name'. parentField auto-detects when omitted.
                //
                // Read AS `TreeViewConfig` (`@object-ui/types`, objectui#8253):
                // `viewDef` is `Record<string, any>`, so the canonical rung
                // below was an `any` property access and a misspelling was
                // invisible. This is the half of objectui#7559 a declaration CAN
                // close, on the one block that now has a declaration to close it
                // with — it does NOT make a missing rung visible, which is what
                // the census pin (`ObjectView.relayRungCensus-7559.test.ts`) is
                // for.
                //
                // ⚠️ The cast is repeated per rung rather than hoisted into a
                // local: objectui#6557's convergence pin reads these seam lines
                // out of this file and requires each to name `viewDef` itself.
                //
                // ⛔ No `titleField` rung (objectui#6152 round 14). `TreeViewConfig`
                // is the spec's `ListView.tree` block, which refuses `titleField`
                // by name (objectui#8841); the undeclared fallback that still
                // read it is retired here and in `ListView` alike, so a stored
                // `tree.titleField` labels nothing and the tree falls to 'name'.
                ...((viewDef.tree as TreeViewConfig | undefined) || {}),
                labelField: (viewDef.tree as TreeViewConfig | undefined)?.labelField || 'name',
            }),
            // The chart block the view DECLARED, forwarded WHOLE — a
            // pointer, not a copy of its key set (objectui#7823).
            //
            // This was a hand-listed projection of six keys (`chartType` /
            // `xAxisField` / `yAxisFields` / `aggregation` / `series` /
            // `config`): the PRE-ADR-0021 set, frozen. The whole ADR-0021
            // (objectstack-ai/objectstack#1890) authoring shape (`dataset` / `dimensions` / `values`)
            // and the legacy `categoryField` / `valueField` spelling had no
            // rung here, so an author who declared them reached `ListView`
            // with the binding stripped. Once objectui#7544 gave
            // `ListView.availableViews` a chart capability check, that gate
            // was handed six `undefined` keys and correctly answered
            // "nothing declared" about a view whose author declared
            // everything — the Chart toggle stayed hidden, with no
            // diagnostic, while the legacy `xAxisField` spelling (which the
            // projection did carry) went on resolving.
            //
            // ⛔ NOT widened to nine keys. A hand-listed projection is a
            // COPY of a schema's key set and copies rot silently: three more
            // keys would buy this ADR's correctness and re-arm the identical
            // trap for the next block key, with nothing to fire — `viewDef`
            // is `Record<string, any>`, so a missing rung is invisible to
            // tsc (objectui#7559 owns that mechanism and disclaims the
            // census this belongs to).
            //
            // Forwarding whole is safe because `ListView` never SPREADS this
            // block — `resolveListChartBinding` and `case 'chart'` both read
            // it BY NAME — so keys it does not consult are ignored exactly
            // as they are for the `gantt` / `timeline` / `tree` blocks above,
            // which are already relayed whole. Undeclared stays `undefined`
            // rather than the old permanently-truthy husk, which is what
            // keeps the gate from offering a chart nobody configured.
            chart: holdBlock('chart', viewDef.chart),
            // The timesheet binding the view DECLARED, forwarded whole for
            // the reason the chart block above is: `ListView`'s capability
            // gate and `case 'timesheet'` read its three keys by name
            // (objectstack#34382).
            timesheet: holdBlock('timesheet', viewDef.timesheet),

        };

        // objectstack#46419 — in Design mode no cell opens, and it says why
        // where the view itself allows editing.
        const editingHeld = designModeRefusal !== null && fullSchema.userActions?.editInline !== false && 'designMode';
        const shownSchema: ListViewSchema = editingHeld
            ? { ...fullSchema, userActions: { ...fullSchema.userActions, editInline: false } }
            : fullSchema;

        // objectstack#47492 — the toolbar's own action again, through the
        // toolbar's own renderer: same gates, same dialog.
        const firstStep = safeFirstStep(objectDef.name, objectDef.actions as UIActionSchema[] | undefined);
        const emptyStateAction = firstStep ? (
            <ListHeaderActionBar
                schema={{
                    type: 'action:bar',
                    location: 'list',
                    actions: [localizeActionTexts(objectDef.name, firstStep)],
                    size: 'sm',
                    variant: 'outline',
                }}
            />
        ) : undefined;

        const drawList = (dots: RowCommentDotHandoff) => (
            // objectstack#46825 — always mounted, naming no object outside
            // the design of a shared view: entering the mode keeps the list.
            <ServerReadScope objects={byDefinition ? designedObjects(objectDef) : NO_OBJECTS}>
            <ListView
                key={identityKey}
                schema={shownSchema}
                // objectui#12949 — the view's own values under the user's
                // preference, for the Display control's reset and count, and
                // (objectstack#28948) the sort popover's reset.
                // objectstack#28950 — and the view's own grouping, under a
                // grouping the URL carries (the `grouping` rung above), so the
                // list can tell the reader's from the view's.
                // objectstack#35955 — and the view's own layout and row colour,
                // under the draft's (`viewType` / `rowColor` above).
                viewDefaults={{ hiddenFields: viewHiddenFields, rowHeight: viewRowHeight, sort: viewSort, grouping: listSchema.grouping, ...(activeIsPersonal ? { filters: viewPanelFilters } : {}), viewType: listSchema.viewType, rowColor: viewOwnRowColor }}
                // objectstack#46825 — `filters` only in the reader's own view:
                // the key tells the list that what the view stores is theirs.
                // objectstack#28948 — those resets clear the user's state.
                onRestoreViewDefaults={restoreViewDefaults}
                // objectstack#28950 — what of the list differs from the view,
                // for Discard and Save (objectstack#35955), which then own the
                // one reset (the Display control draws none of its own).
                onPersonalizationChange={(parts) => handleListPersonalizationChange(identityKey, parts)}
                onToolbarFiltersChange={(report) => handleToolbarFiltersChange(identityKey, report)}
                // objectstack#35955 — the layout and the row colour the reader
                // picks are the list's draft; picking the view's own again
                // drops that part.
                onViewChange={(view: string) => listDraft.patch({ viewType: view === listSchema.viewType ? undefined : view })}
                // objectstack#36370 — a board's settings are the list's draft
                // too: each changed key of the view's kanban block, dropped
                // again once it is the view's own as the board draws it (an
                // auto-detected lane field picked back is no change).
                laneCollapseKey={activeView.id}
                onKanbanChange={(patch: Record<string, unknown>) => listDraft.patch({
                    kanban: nextKanbanDraft(listDraft.draft.kanban, patch, kanbanViewOptions(viewDef, objectDef)),
                })}
                onRowColorChange={(rowColor: { field: string; colors?: Record<string, string> } | null) => listDraft.patch({
                    rowColor: (rowColor?.field ?? '') === (viewOwnRowColor?.field ?? '') ? undefined : rowColor,
                })}
                // objectstack#35551 — the view's rename, 保存 and full reset in the options menu.
                onRenameView={offersRename ? (label: string) => listViewActionsRef.current?.rename?.(label) ?? false : undefined}
                onSaveView={offersSave ? () => listViewActionsRef.current?.save?.() : undefined}
                saveViewRefusal={saveRefusal}
                onResetView={offersReset ? () => listViewActionsRef.current?.reset?.() : undefined}
                onColumnSummaryPick={summaryPickFields && summaryPickFields.length > 0 ? pickDraftSummary : undefined}
                columnSummaryPickFields={summaryPickFields}
                className={className}
                onEdit={editHandler}
                // objectui#13089 — the view's Add button is the header New:
                // `onEdit(null)`, which the host routes to the record-form
                // overlay or an `editMode: 'page'` object's create route.
                onAddRecord={listAddRecordOpensCreate ? createRecord : undefined}
                emptyStateAction={emptyStateAction}
                onDelete={(record: any) => {
                    if (record?.id != null) {
                        // useObjectActions.deleteRecord wraps execute() which
                        // already shows a confirmation dialog + success toast
                        // and triggers onRefresh on success.
                        // Pass the row so the confirmation names the
                        // record (objectui#11695).
                        actionsRef.current.deleteRecord(String(record.id), record);
                    }
                }}
                onBulkDelete={(records: any[]) => {
                    const valid = records.filter((r: any) => r?.id != null);
                    if (valid.length === 0) return;
                    // `deleteRecords` confirms once for the whole batch, with the
                    // shared copy that counts it (objectui#11695), and the
                    // batch-aware delete handler handles refresh + toast.
                    actionsRef.current.deleteRecords(valid);
                }}
                onBulkChangeOwner={offersBulkChangeOwner
                    ? (records: any[]) => bulkChangeOwnerRef.current?.(records)
                    : undefined}
                bulkChangeOwnerOffered={offersBulkChangeOwner ? bulkChangeOwnerOffered === true : undefined}
                onBulkMoveCompany={offersBulkMoveCompany
                    ? (records: any[]) => bulkMoveCompanyRef.current?.(records)
                    : undefined}
                bulkMoveCompanyOffered={offersBulkMoveCompany ? bulkMoveCompanyOffered === true : undefined}
                onRowClick={(record: any, event?: any) => {
                    handleRowClick(record, event);
                }}
                onRowsChange={dots.onRowsChange}
                onTotalChange={handleListTotalChange}
                onTotalDeclined={handleListTotalDeclined}
                // objectstack#39085 — the filter the list applies, for the
                // comments column while it is open.
                onEffectiveFilterChange={reportsEffectiveFilter ? (report: ListEffectiveFilter) => effectiveFilterRef.current?.(report) : undefined}
                // objectstack#30850 — the page lives in the address (`uf__page`,
                // replace): the list reads it and reports every move back.
                page={listPage}
                onPageChange={(next: number) => writeListUrlState({ page: next })}
                onSortChange={(sort: any) => {
                    // objectui#12418 — this user's sort, not the view's.
                    persistListSort(sort);
                    writeListUrlState({ sort });
                }}
                // objectui#11860 — the URL only: nothing else stores the
                // toolbar grouping, and the view's own stays as authored.
                onGroupingChange={(grouping) => {
                    // objectstack#35955 — a draft, and the URL, so the list is a link.
                    listDraft.patch({ grouping: grouping ?? undefined });
                    writeListUrlState({ grouping: grouping ?? null });
                }}
                onFilterChange={(filter: any) => {
                    // A DRAFT (objectstack#35955), never the view's stored body
                    // (objectui#4155) — the draft keeps the BUILDER's group
                    // verbatim, read back into `initialFilters`, which needs
                    // `conditions` (and the row ids) to rehydrate the toolbar.
                    // The panel's own "Clear all" writes an empty group through
                    // this same handler.
                    listDraft.patch({ filters: filter });
                    // objectui#11860 — and the URL, so the list is a link.
                    writeListUrlState({ filters: filter });
                }}
                onSearchChange={(search: string) => {
                    // objectstack#35955 — the search lives as long as the draft.
                    listDraft.patch({ search: search || undefined });
                    writeListUrlState({ search });
                }}
                onHiddenFieldsChange={persistHiddenFields}
                // objectstack#30077 — the fields this user added as columns, and
                // the door that stores a change to them (see `persistAddedFields`).
                addedFields={listColumns.addedFields}
                onAddedFieldsChange={addedFieldsStored ? persistAddedFields : undefined}
                onColumnStateChange={persistListColumnState}
                userFilterSelections={initialUfSelections}
                onUserFilterSelectionsChange={handleUserFilterSelectionsChange}
                // objectstack#30073 — with no list state of the reader's own,
                // a personal view's panel opens on the view's own conditions.
                initialFilters={listSeed?.filters ?? viewPanelFilters}
                initialSearchTerm={listSeed?.search}
                // objectui#13330 — on a managed environment, the Users list
                // marks a user who holds nothing beyond the baseline. A host
                // prop the grid draws beside the row's title; objectstack#39082
                // composes the open-comment dot with it (`RowCommentDots`).
                rowAdornment={dots.rowAdornment}
                // objectstack#35854 — the name opens the full page; the icon
                // beside it, on hover, opens the record in the side drawer.
                recordLinkAdornment={openInPanel
                    ? (row: Record<string, unknown>) => {
                        const id = row?.id ?? row?._id;
                        return (typeof id === 'string' && id !== '') || typeof id === 'number'
                            ? <OpenInSidePanelButton recordId={id} label={openInPanel.label} onOpen={openInPanel.open} />
                            : null;
                    }
                    : undefined}
                // objectstack#36015 — a lookup chip in the grid opens the record it
                // names in the same side drawer.
                openReferencedRecord={openReferencedRecord}
                editingHeld={editingHeld}
                // objectstack#33317 — a row that opens nothing (the view
                // authored `navigation.mode: 'none'`, or a list-only object)
                // draws no record link and no Open in its context menu.
                rowOpensRecord={rowOpensRecord}
                // The toolbar row is the view bar: the view switcher, then the
                // filter / sort / options tools (objectstack#27058,
                // objectstack#35548). The switcher shows the list's own record
                // count and layout, which only the list knows.
                toolbarLeading={hasPhoneTitle ? ({ recordCount, layout }) => (
                    <ListRecordCountContext.Provider value={{ count: recordCount, layout }}>
                        <ViewBarLead store={leadStore} />
                    </ListRecordCountContext.Provider>
                ) : null}
                // objectstack#35878 — the bar's right end: the search, then
                // the page's acts; and the condition row's right end.
                toolbarTrailing={hasViewBarTrailing ? (tools, state) => <ViewBarTrailing store={trailStore} tools={tools} state={state} /> : undefined}
                conditionRowEnd={hasPhoneTitle ? <ViewBarLead store={rowEndStore} /> : undefined}
                exportGrantLink={exportGrantLink}
                fieldCreation={fieldCreation}
                fieldEditing={fieldEditing}
                dataSource={ds}
            />
            </ServerReadScope>
        );
        // objectstack#39082 — a record with an open comment thread shows a dot
        // after its name in the grid (`./objectViewRowCommentDot.tsx`): one
        // grouped read per page of rows, only where the object's discussion
        // is on, never for a board's cards.
        return (
            <RowCommentDots
                key={identityKey}
                dataSource={ds}
                objectName={objectName}
                feedsOn={objectDef?.enable?.feeds !== false}
                drawsBoard={fullSchema.viewType === 'kanban'}
                reloadKey={combinedRefreshKey}
                hostAdornment={managedUsers ? managedUserMarker : undefined}
                onRowsChange={handleListRowsChange}
                label={(count: number) => t('kanban.cardFooter.comments', { count })}
            >
                {(dots) => <DesignModeRecords refusal={designModeRefusal}>{drawList(dots)}</DesignModeRecords>}
            </RowCommentDots>
        );
    }, [organizationRole, fieldCreation, fieldEditing, stagedReads, designModeRefusal, byDefinition, hasViewBarTrailing, exportGrantLink, trailStore, rowEndStore, activeView, activeViewDeclaresColumns, activeViewIsSaved, objectDef, objectName, refreshKey, createRecord, urlFilters, initialUfSelections, handleUserFilterSelectionsChange, writeListUrlState, listPage, user?.id, pageOffersCreate, listAddRecordOpensCreate, listIdentityKey, listLayout.layout, listLayout.patchView, listDraft.draft, listDraft.patch, managedUsers, managedUserMarker, openInPanel, openReferencedRecord, rowOpensRecord, handleListRowsChange, handleListTotalChange, handleListTotalDeclined, hasPhoneTitle, leadStore, wideViewport, handleListPersonalizationChange, handleToolbarFiltersChange, workspaceTimeZone, viewPanelFilters, activeIsPersonal, offersRename, offersSave, saveRefusal, offersReset, offersSummaryPick, offersBulkChangeOwner, bulkChangeOwnerOffered, offersBulkMoveCompany, bulkMoveCompanyOffered, reportsEffectiveFilter, previewDrafts, previewDataSource, unpublishedObjects]);

    return { renderListView };
}

/** The page's current view-bar lead (the switcher), read by `ViewBarLead`; also its right ends. */
interface LeadStore<T = ReactNode> {
    get: () => T;
    set: (next: T) => void;
    subscribe: (listener: () => void) => () => void;
}

function createLeadStore<T = ReactNode>(initial: T): LeadStore<T> {
    let current = initial;
    const listeners = new Set<() => void>();
    return {
        get: () => current,
        set: (next) => {
            if (Object.is(next, current)) return;
            current = next;
            listeners.forEach((listener) => listener());
        },
        subscribe: (listener) => {
            listeners.add(listener);
            return () => listeners.delete(listener);
        },
    };
}

/** Draws the store's lead, re-rendering on its own when the page hands a new one. */
function ViewBarLead({ store }: { store: LeadStore }) {
    return <>{useSyncExternalStore(store.subscribe, store.get, store.get)}</>;
}

/** A chart heads its page with the view bar but draws no list: no export door. */
const NO_LIST_TOOLS: ListToolbarTrailingState = {};

/** Draws the view bar's right end from the store, around the list's own `tools`. */
function ViewBarTrailing({ store, tools, state }: { store: LeadStore<((tools: ReactNode, state: ListToolbarTrailingState) => ReactNode) | null>; tools: ReactNode; state: ListToolbarTrailingState }) {
    const render = useSyncExternalStore(store.subscribe, store.get, store.get);
    return <>{render ? render(tools, state) : tools}</>;
}
