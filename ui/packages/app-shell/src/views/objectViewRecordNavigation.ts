/**
 * Record navigation of the Console `ObjectView` (`./ObjectView.tsx`): how a
 * row opens its record, the drawer's `?recordId=` URL state, "expand to full
 * page", and the record links the list publishes, moved out of
 * `ObjectViewInner` verbatim (objectstack#25992, slice 6). Every input is
 * passed in; the component reads the returned values.
 *
 * ONE rule since objectstack#35854 (maintainer 2026-11-20: 「点击才从右侧打开，
 * 否则都是进全屏打开。这样就不需要任何设置」): the record's name opens the full
 * page (`handleRowClick`), and the name cell's hover icon 「在侧边打开」 opens the
 * side drawer over the list (`handleOpenRowInPanel`). No reader preference
 * and no authored `navigation.mode` picks between them: the key is deprecated
 * (maintainer 2026-11-20: 「废弃」), and a view or object that declares
 * `drawer`, `page` or `new_window` behaves as one that declares nothing. An
 * authored `none` (or `preventNavigation`) still opens nothing.
 *
 * The page a list opens knows that list (its provenance): the history state's
 * `from` carries the list's URL — its view, filters, sort, search and grouping
 * — its name, the rows it shows and the count it matched. History state
 * survives a reload of the tab, so the page's top bar keeps saying where it
 * came from, and its ✕ returns to that list, where the list's own per-URL
 * scroll memory puts the reader back where they were. A page opened any other
 * way (a link, a notification, a search, a new tab) carries no `from`.
 *
 * The drawer is a stack since objectstack#26679 (`./recordDrawerStack.tsx`):
 * `?recordId=` addresses its ROOT — the list row — and the levels a related
 * row or a lookup opens above it live in memory, so a reload shows the root.
 * Its one `⤢` opens the level shown as the full page (`handleOpenAsPage`).
 *
 * On a phone (objectstack#27058) none of that applies: a record that opens
 * always opens as a page. The spec's own rule says so (`deriveRecordSurface`
 * with `viewport: 'mobile'` answers `page`), a row tap navigates to the record
 * route with the list as its origin, and the pane is never mounted, so the
 * reader's Open records preference and the drawer's `?recordId=` state do not
 * apply: a `?recordId=` link opened on a phone lands on that record's page,
 * and the record form the link carries (`?form=`, `?formObject=`,
 * `?formLink=`) opens over that page (objectstack#32750). That rule decides
 * how a record opens, never whether: an authored `none` (or
 * `preventNavigation`) holds on a phone too (objectstack#33719) — a tap opens
 * nothing, the card is not drawn as tappable, and a `?recordId=` link opens
 * no page, as it opens no pane on a desktop.
 *
 * An object the server does not read one record of — its served operations
 * leave `get` out (`servesRecordRead`), a list-only object — has no record
 * surface at all: its rows resolve to the `none` mode on every viewport, a
 * modifier click opens no tab, its link column draws plain values, and a
 * `?recordId=` link opens nothing. Its row menu (`record_row` actions) is
 * untouched: it acts on the row the list already holds.
 */

import { useContext, useMemo, useCallback, useEffect, useRef, useState } from 'react';
import type { NavigateFunction, Location, SetURLSearchParams } from 'react-router-dom';
import { deriveRecordSurface } from '@object-ui/plugin-view/core';
import { MetadataCtx, useNavigationOverlay } from '@object-ui/react';
import { usePermissions } from '@object-ui/permissions';
import type { ViewNavigationConfig } from '@object-ui/types';
import { RECORD_DRAWER_PARAM, RECORD_DRAWER_OBJECT_PARAM, RECORD_FORM_PARAM, RECORD_FORM_OBJECT_PARAM, RECORD_FORM_LINK_PARAM } from '../urlParams.js';
import { RECORD_FORM_CREATE_VALUES_STATE } from '../utils/recordFormNavigation.js';
import { confirmUnsavedLeaveTo, hasUnsavedEdits } from '../chrome/unsavedEdits.js';
import { viewTabLabel } from './viewTabLabel.js';
import { listRecordDetailUrl, listRecordActionsValue } from './objectViewRecordLinks.js';
import { RECORD_PAGE_PUSHED_STATE } from './recordPagePush.js';
import { RECORD_LIST_ROW_STATE, listRowsById, recordListRowStateOf } from './recordListRowState.js';
import { recordPaneWidth, recordPreviewWidthKey } from './recordDrawerContext.js';
import { servesRecordRead } from '../utils/recordReadServed.js';
import { warmRecordRouteObjects } from '../console/appObjectScope.js';
import { createRecordOpenPrefetcher, type RecordOpenIntent, type RecordOpenPrefetcher, type RecordOpenPrefetchInputs } from './recordOpenPrefetch.js';
import {
    expandedRecordPath,
    useTakenRestore,
    type RecordDrawerLevel,
    useLeaveShownRecord,
} from './recordDrawerStack.js';
import type { useServedViewItems } from '../hooks/useServedViewItems.js';
import type { useObjectLabel, useObjectTranslation } from '@object-ui/i18n';
import type { buildViewTabs } from './objectViewTabs.js';
import type { ConsoleObjectViewProps } from './ObjectView.js';

/**
 * The rows a list shows, as the object page holds them (objectstack#26679):
 * their ids in order, and on a grouped grid or a board the groups they sit in
 * (objectstack#28461), each with its heading. `key` is the content's key.
 */
export interface ListShownRows {
    key: string;
    ids: readonly string[];
    groups: ReadonlyArray<{ label: string; ids: readonly string[] }> | null;
}

const NO_LIST_ROWS: ListShownRows = { key: '', ids: [], groups: null };

const rowIdsOf = (rows: ReadonlyArray<Record<string, unknown>>): string[] =>
    rows
        .map((row) => (row?.id ?? row?._id) as string | number | undefined)
        .filter((id): id is string | number => id != null && id !== '')
        .map(String);

/** `ListView`'s `onRowsChange` report, as {@link ListShownRows}. */
export function listShownRowsOf(
    rows: ReadonlyArray<Record<string, unknown>>,
    groups?: ReadonlyArray<{ label: string; rows: ReadonlyArray<Record<string, unknown>> }>,
): ListShownRows {
    const ids = rowIdsOf(rows);
    const held = groups ? groups.map((group) => ({ label: group.label, ids: rowIdsOf(group.rows) })) : null;
    return { key: JSON.stringify([ids, held]), ids, groups: held };
}

/**
 * The set a record's `↑` `↓` step through, and the name its counter's tooltip
 * says: on a grouped list the rows of the record's own group, named by the
 * group (objectstack#28461, 「Acme Corporation 中第 1 条，共 3 条」); otherwise
 * every row the list shows, and no name of its own — the host names the list.
 * `undefined` when the list does not show the record.
 */
export function listSiblingSetOf(
    rows: ListShownRows,
    recordId: string,
): { siblings: readonly string[]; scope?: string } | undefined {
    if (rows.groups) {
        const group = rows.groups.find((candidate) => candidate.ids.includes(recordId));
        return group ? { siblings: group.ids, scope: group.label } : undefined;
    }
    return rows.ids.includes(recordId) ? { siblings: rows.ids } : undefined;
}

/**
 * The list a record page knows it came from (objectstack#35854): the page's
 * history-state `from`, which `useRecordPageReturn` and the page's top bar
 * read — the list's URL for the ✕, its name, the rows it showed for ↑ ↓ and
 * the count it matched.
 */
export interface ListOriginState {
    pathname: string;
    label: string;
    siblings?: readonly string[];
    scope?: string;
    total?: number;
    /**
     * objectstack#39270 — the list declined its total (it loads as it scrolls
     * and hides its count): the rows it showed are windows, not the set, so
     * the page prints no 「共 M 条」 at all rather than their length.
     */
    totalUnknown?: true;
}

/**
 * The `from` state of the page a list opens for `recordId` (objectstack#35854),
 * one builder for every list that opens a record's page: the console's object
 * list (`useObjectViewRecordNavigation`) and the bare data page
 * (`ObjectDataPage`, objectstack#35875). `search` is the list's own search;
 * the side drawer's `?recordId=` / `?recordObject=` are no part of the list
 * the page returns to. The matched count goes along with an ungrouped set
 * only: on a grouped list the set is the record's group, counted by itself.
 */
export function listOriginOf({
    pathname,
    search,
    label,
    rows,
    total,
    recordId,
}: {
    pathname: string;
    search: string | URLSearchParams;
    label: string;
    rows: ListShownRows;
    /** The list's matched count; `null` when the list declined it (objectstack#39270). */
    total: number | null | undefined;
    recordId: string;
}): ListOriginState {
    const params = new URLSearchParams(search);
    params.delete(RECORD_DRAWER_PARAM);
    params.delete(RECORD_DRAWER_OBJECT_PARAM);
    const originSearch = params.toString();
    const set = listSiblingSetOf(rows, recordId);
    const matched = set && !set.scope && total != null && total >= set.siblings.length ? total : undefined;
    return {
        pathname: pathname + (originSearch ? `?${originSearch}` : ''),
        label,
        ...(set ?? {}),
        ...(matched !== undefined ? { total: matched } : {}),
        ...(set && !set.scope && total === null ? { totalUnknown: true as const } : {}),
    };
}

/** The URL parameters the record-form overlay reads (`AppContent`, `urlParams.ts`). */
const RECORD_FORM_PARAMS = [RECORD_FORM_PARAM, RECORD_FORM_OBJECT_PARAM, RECORD_FORM_LINK_PARAM] as const;

/**
 * The record-form task a list URL carries, split from the list
 * (objectstack#32750): `form` is the record-form overlay's search — the
 * reserved `form`, `formObject` and `formLink` parameters, in the URL's order
 * — and `origin` is the list's own search without them. A URL that carries no
 * form answers `form: ''` and its search unchanged.
 */
function splitRecordFormSearch(search: string): { form: string; origin: URLSearchParams } {
    const origin = new URLSearchParams(search);
    const form = new URLSearchParams();
    for (const [key, value] of origin) {
        if ((RECORD_FORM_PARAMS as readonly string[]).includes(key)) form.append(key, value);
    }
    for (const key of RECORD_FORM_PARAMS) origin.delete(key);
    return { form: form.toString(), origin };
}

export function useObjectViewRecordNavigation({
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
}: {
    /** The list's adapter: a record's first request is asked through it before the click (objectstack#42428). */
    dataSource?: unknown;
    activeView: ReturnType<typeof buildViewTabs>[number];
    objectDef: ConsoleObjectViewProps['objects'][number];
    objects: ConsoleObjectViewProps['objects'];
    appName: string | undefined;
    viewId: string | undefined;
    searchParams: URLSearchParams;
    setSearchParams: SetURLSearchParams;
    location: Location;
    navigate: NavigateFunction;
    routerRootHref: string;
    servedViews: ReturnType<typeof useServedViewItems>;
    viewLabel: ReturnType<typeof useObjectLabel>['viewLabel'];
    unlabelledViewText: string;
    language: ReturnType<typeof useObjectTranslation>['language'];
    /** The console is on a phone (`usePhoneViewport`, objectstack#27058): every record opens as a page. */
    phone: boolean;
}) {
    // Whether the server reads one record of this object at all: a list-only
    // object's record page and drawer could only answer
    // `OBJECT_API_METHOD_NOT_ALLOWED`, so its records open nowhere.
    const perms = usePermissions();
    const recordServed = servesRecordRead(objectDef.name, perms);
    // Navigation overlay for record detail: whether this list's rows open a
    // record at all, and the side drawer's width. `drawer` here means "the
    // record has both faces": the name opens the page and the hover icon the
    // drawer (objectstack#35854); `none` means rows open nothing.
    const detailNavigation: ViewNavigationConfig = useMemo(
        () => {
            // No record surface to open, on any viewport, whatever is authored.
            if (!recordServed) return { mode: 'none' };
            const authored = activeView?.navigation ?? objectDef.navigation;
            // `preventNavigation: true` ("Disable standard navigation
            // entirely") outranks every mode: the row resolves to `none`, so
            // no click opens it, a modifier click included, and the list
            // draws no link face for it (`rowOpensRecord`, objectstack#33549).
            // On every viewport: a phone included (objectstack#33719).
            if (authored?.preventNavigation) return { mode: 'none' };
            // An authored `none` is "No navigation (read-only list)": rows
            // open nothing (objectstack#33548). It outlives the deprecation of
            // `navigation.mode` as an open-mode switch (objectstack#35854),
            // and the phone rule below, which decides HOW a record opens,
            // never WHETHER it does (objectstack#33719).
            if (authored?.mode === 'none') return { mode: 'none' };
            // objectstack#27058 — on a phone the spec's rule decides how a
            // record opens, and it answers `page` whatever else is declared.
            if (phone) return { mode: deriveRecordSurface(objectDef, { viewport: 'mobile' }) as ViewNavigationConfig['mode'] };
            // objectstack#35854 — `navigation.mode` is deprecated: `drawer`,
            // `page` and `new_window` no longer pick how a record opens, so a
            // view that declares one behaves as one that declares nothing.
            // The drawer's width still reads the authored `size` bucket (or the
            // deprecated pixel `width`, objectstack-ai/objectstack#2578): `auto`
            // is the side preview's 460 (objectstack#36149), clamped to the viewport.
            // `openNewTab: true` stays live: the name opens the page in a new tab.
            return {
                mode: 'drawer',
                openNewTab: authored?.openNewTab,
                width: recordPaneWidth(authored, objectDef),
            };
        },
        [activeView?.navigation, objectDef, phone, recordServed]
    );
    // objectstack#36149 — where the drawer remembers a dragged width: the
    // shared preview key, or this object's own key when the view or the
    // object authors the drawer's width (`recordPreviewWidthKey`).
    const drawerWidthKey = recordPreviewWidthKey(objectDef.name, phone ? undefined : activeView?.navigation ?? objectDef.navigation);
    const drawerRecordId = searchParams.get(RECORD_DRAWER_PARAM);
    // objectstack#36015 — the root's object when a lookup chip opened a record
    // of another object; `null` for the listed object's own rows.
    const drawerObjectParam = searchParams.get(RECORD_DRAWER_OBJECT_PARAM);
    const drawerForeignObject = drawerObjectParam && drawerObjectParam !== objectDef.name ? drawerObjectParam : null;
    // A root of another object opens only when the console knows that object
    // and the server reads one record of it.
    const drawerRootServed = drawerForeignObject
        ? objects.some((o) => (o as { name?: unknown } | null)?.name === drawerForeignObject)
            && servesRecordRead(drawerForeignObject, perms)
        : recordServed;
    // The location as of the latest render, read when a handler runs: the
    // handlers below reach the list (its row click, its ↗, the record links it
    // publishes), which must not re-render when `?recordId=` changes
    // (objectstack#27545) — and the location changes with it.
    const locationRef = useRef(location);
    locationRef.current = location;
    // The rows the list shows (`handleListRowsChange` below), read when a
    // handler runs: a page this list opens steps through them
    // (objectstack#27524, Target 7).
    const listRowsRef = useRef<ListShownRows>(NO_LIST_ROWS);
    // objectstack#42428 — the same rows' values, by id: the row a record opens
    // from goes with the navigation (`recordListRowState.ts`), so its page
    // draws the title and the row's fields before its read answers.
    const listRowValuesRef = useRef<ReadonlyMap<string, Record<string, unknown>>>(new Map());
    // The count the list's query matched (`handleListTotalChange` below): the
    // M of the page's 「第 N 条，共 M 条」 (objectstack#35853). The shown rows
    // are the windows the list has loaded, which can be fewer.
    const listTotalRef = useRef<number | null | undefined>(undefined);
    // The list's name — its view's tab label: what the page's way back says,
    // and the set the pane's counter names (objectstack#27524, Target 7).
    const listLabel = useMemo(
        () => viewTabLabel({ id: activeView?.id, name: activeView?.name, label: activeView?.label }, objectDef.name, servedViews, viewLabel, unlabelledViewText, language),
        [activeView?.id, activeView?.name, activeView?.label, objectDef.name, servedViews, viewLabel, unlabelledViewText, language],
    );
    // Memoize onNavigate to prevent stale closure in useNavigationOverlay's handleClick
    const handleNavOverlayNavigate = useCallback(
        (recordId: string | number, action?: string, extraState?: Record<string, unknown>, replace?: boolean) => {
            if (action === 'new_window') {
                // Open record detail in a new browser tab with Console-correct URL.
                // Same builder the list's link column publishes as its href
                // (objectui#4490) — one record-route shape for this surface.
                window.open(listRecordDetailUrl(window.location.pathname, recordId), '_blank');
                return;
            }
            // Default: navigate to record detail page.
            // `action` is a navigation-MODE token — 'view' / 'page' / undefined
            // — and every non-`new_window` value lands on the record detail
            // route.
            //
            // ⛔ It is NOT a view name, and this comment used to say a custom
            // one could arrive here "forwarded from `navigation.view` (e.g.
            // 'detail_form')", resolved "by RecordDetailView from its own
            // config". No layer ever resolved a view by that name — which is
            // why `@objectstack/spec` 17.5.0 retired the key under ADR-0049,
            // and why `useNavigationOverlay` stopped forwarding it
            // (objectui#9874). Nothing here changes behaviour: this branch
            // already treated the name and the token identically, which is
            // exactly what made the substitution inaudible on this surface.
            const { pathname, search, state } = locationRef.current;
            // The drawer link a phone answers moves the record form it
            // carries onto the record's page, where the form opens over the
            // page as it opens over the drawer on a desktop (objectstack#32750),
            // with the seeded create values its history entry holds. The
            // list, as the page's origin, keeps no form of its own.
            const movesForm = phone && replace === true;
            const split = movesForm ? splitRecordFormSearch(search) : null;
            const formSearch = split?.form ? `?${split.form}` : '';
            const createValues = formSearch && state && typeof state === 'object'
                ? (state as Record<string, unknown>)[RECORD_FORM_CREATE_VALUES_STATE]
                : undefined;
            // The list as the page's origin, without the drawer's
            // `?recordId=` a phone redirect leaves behind (objectstack#27058).
            // The rows the list shows go along when the record is one of
            // them: the page's top bar counts and steps through them
            // (objectstack#27524, Target 7), with the list's matched count.
            const originState = {
              ...extraState,
              from: listOriginOf({
                pathname,
                search: split?.form ? split.origin : search,
                label: listLabel,
                rows: listRowsRef.current,
                total: listTotalRef.current,
                recordId: String(recordId),
              }),
              // A phone pushes the page over its list, so the page's 「‹」
              // goes back in the history to that list entry, as a page a
              // related row pushes does (objectstack#29074). Not on a
              // replace: the drawer link a phone answers takes the list's
              // place, so there is no list entry below to go back to.
              ...(phone && !replace ? { [RECORD_PAGE_PUSHED_STATE]: true } : {}),
              ...(createValues !== undefined ? { [RECORD_FORM_CREATE_VALUES_STATE]: createValues } : {}),
            };
            const listRow = recordListRowStateOf(listRowValuesRef.current, objectDef.name, String(recordId));
            if (listRow) (originState as Record<string, unknown>)[RECORD_LIST_ROW_STATE] = listRow;
            if (viewId) {
                navigate(`../../record/${encodeURIComponent(String(recordId))}${formSearch}`, { relative: 'path', state: originState, replace });
            } else {
                navigate(`record/${encodeURIComponent(String(recordId))}${formSearch}`, { state: originState, replace });
            }
        },
        [navigate, viewId, listLabel, phone, objectDef.name]
    );
    /**
     * The list surface's half of the record-link mechanism (objectui#4490):
     * publish this page's record-URL builder so the grid's `link: true` column
     * can render a real anchor instead of a click-only `span role="link"`.
     * See {@link listRecordActionsValue} for what this does and does NOT claim.
     *
     * The record drawer/overlay below mounts `RecordDetailView`, which brings
     * its own `RelatedRecordActionsBridge` around the whole detail body — that
     * nearer provider keeps owning the detail surface, exactly as before.
     */
    // objectstack#42428 — the record page's first request starts when a
    // pointer presses (or a mouse rests on) a record's link, not after the
    // click (`recordOpenPrefetch.ts`). Only where the name opens the page in
    // this tab: a list that opens nothing, or opens a new tab, asks nothing.
    // `drawer` above is "both faces": the NAME still opens the page (the
    // drawer opens from the row's hover icon, which anticipates nothing), and
    // a phone's `page` too, so every mode this gate admits is the page's ask.
    // Its inputs are read when it asks, never captured.
    const metadataStore = useContext(MetadataCtx);
    const warmRoute = () => warmRecordRouteObjects(metadataStore?.readObjectScope, objectDef.name);
    const prefetchInputsRef = useRef<RecordOpenPrefetchInputs>({ dataSource, objectName: objectDef.name, objectDef, perms, warmRoute });
    prefetchInputsRef.current = { dataSource, objectName: objectDef.name, objectDef, perms, warmRoute };
    const prefetcherRef = useRef<RecordOpenPrefetcher | null>(null);
    useEffect(() => {
        const prefetcher = createRecordOpenPrefetcher(() => prefetchInputsRef.current);
        prefetcherRef.current = prefetcher;
        return () => {
            prefetcher.dispose();
            if (prefetcherRef.current === prefetcher) prefetcherRef.current = null;
        };
    }, []);
    const anticipatesOpen = detailNavigation.mode !== 'none' && !detailNavigation.openNewTab;
    const anticipateOpen = useCallback(
        (recordId: string, intent: RecordOpenIntent) => prefetcherRef.current?.anticipate(recordId, intent),
        [],
    );
    const listRecordActions = useMemo(
        () =>
            listRecordActionsValue(objectDef.name, handleNavOverlayNavigate, undefined, {
                appName,
                objects,
                navigate,
                routerRootHref,
                perms,
            }, anticipatesOpen ? anticipateOpen : undefined),
        [objectDef.name, handleNavOverlayNavigate, appName, objects, navigate, routerRootHref, perms, anticipatesOpen, anticipateOpen],
    );
    const navOverlay = useNavigationOverlay({
        navigation: detailNavigation,
        objectName: objectDef.name,
        onNavigate: handleNavOverlayNavigate,
    });
    // A ⤢ return's stack, taken out of the history state once (objectstack#26679).
    const [drawerRestore, clearDrawerRestore] = useTakenRestore();
    const handleDrawerClose = () => {
        clearDrawerRestore();
        navOverlay.close();
        const newParams = new URLSearchParams(searchParams);
        newParams.delete(RECORD_DRAWER_PARAM);
        newParams.delete(RECORD_DRAWER_OBJECT_PARAM);
        setSearchParams(newParams);
    };
    /**
     * Row-click handler used by all list/grid/gallery/kanban surfaces inside
     * this object view — the record's NAME (objectstack#35854): it opens the
     * full page, with this list as the page's origin. A ⌘/Ctrl or middle click
     * opens that page in a new tab (the hook's own modifier branch). On a
     * phone the record is a page too (objectstack#27058).
     */
    // What the row click reads at click time. The handler itself never changes
    // (objectstack#27545): the list it is handed to must not re-render when
    // `?recordId=` changes, and the overlay state changes with it.
    const rowClickInputs = useRef({ navOverlay, handleNavOverlayNavigate, recordServed, newTab: detailNavigation.openNewTab });
    rowClickInputs.current = { navOverlay, handleNavOverlayNavigate, recordServed, newTab: detailNavigation.openNewTab };
    const handleRowClick = useCallback(
        (record: any, event?: React.MouseEvent | { metaKey?: boolean; ctrlKey?: boolean; button?: number }) => {
            const { navOverlay: overlay, handleNavOverlayNavigate: navigateTo, recordServed: served, newTab } = rowClickInputs.current;
            // No record surface: not even a modifier click opens one in a new tab.
            if (!served) return;
            // An authored `none` is no navigation (the spec's "No navigation
            // (read-only list)"): no click opens the record, a ⌘/Ctrl or
            // middle click included (objectstack#33548).
            if (overlay.mode === 'none') return;
            // Cmd/Ctrl/middle-click, or an authored `openNewTab: true` — let the
            // hook open the full page in a new tab. Matches browser link convention.
            const isModifier = !!(
                event && ((event as any).metaKey || (event as any).ctrlKey || (event as any).button === 1)
            );
            if (isModifier || newTab) {
                overlay.handleClick(record, event as any);
                return;
            }
            const id = (record?.id ?? record?._id) as string | number | undefined;
            if (id != null && id !== '') navigateTo(id);
        },
        []
    );
    /**
     * The name cell's hover icon 「在侧边打开」 (objectstack#35854): the record
     * in the side drawer over the list, which stays. The URL is the drawer's
     * source of truth: `?recordId=…` is pushed and the URL-sync effect below
     * opens it, so it is shareable, refresh-safe and walks with back/forward;
     * an icon clicked while the drawer is open swaps its root record.
     */
    const panelInputs = useRef({ searchParams, setSearchParams, recordServed, mode: navOverlay.mode, listRecordActions });
    panelInputs.current = { searchParams, setSearchParams, recordServed, mode: navOverlay.mode, listRecordActions };
    const leaveShownRecord = useLeaveShownRecord();
    // objectstack#48028 — another record in the panel: what the shown one holds
    // is saved or asked about first. `chipHref`: the address of the link that
    // names the record. A click on it was asked about as any link is, so that
    // answer counts here; the keyboard's way to it was not.
    const showInPanel = useCallback((recordId: string, foreignObject: string | null, chipHref?: string | null) => {
        const open = () => {
            const { searchParams: params, setSearchParams: setParams } = panelInputs.current;
            const next = new URLSearchParams(params);
            next.set(RECORD_DRAWER_PARAM, recordId);
            if (foreignObject) next.set(RECORD_DRAWER_OBJECT_PARAM, foreignObject);
            else next.delete(RECORD_DRAWER_OBJECT_PARAM);
            setParams(next);
        };
        const shown = panelInputs.current.searchParams;
        const shownId = shown.get(RECORD_DRAWER_PARAM);
        // No record is shown, or this one is and stays: nothing to lose.
        const leavesNone = !shownId || (shownId === recordId && shown.get(RECORD_DRAWER_OBJECT_PARAM) === foreignObject);
        if (leavesNone) open();
        else if (chipHref && hasUnsavedEdits()) setTimeout(() => confirmUnsavedLeaveTo(chipHref, open, { paneOnly: true }), 0);
        else leaveShownRecord(open);
    }, [leaveShownRecord]);
    const handleOpenRowInPanel = useCallback((recordId: string | number) => {
        const { recordServed: served, mode } = panelInputs.current;
        if (!served || mode !== 'drawer') return;
        showInPanel(String(recordId), null);
    }, [showInPanel]);
    /**
     * A lookup chip in the list's grid (objectstack#36015): the record it names
     * in the side drawer over the list, which stays — the same drawer and the
     * same URL state as the name cell's icon, its object beside `?recordId=`
     * when it is not the listed object. A chip clicked while the drawer is
     * open swaps its root record. The record the drawer already shows is not
     * pushed again, so one Back still closes it after a double-click.
     */
    const handleOpenReferencedRecord = useCallback((targetObjectName: string, recordId: string) => {
        const { searchParams: params, mode, recordServed: served, listRecordActions: links } = panelInputs.current;
        const own = targetObjectName === objectDef.name;
        const shownObject = params.get(RECORD_DRAWER_OBJECT_PARAM);
        if (params.get(RECORD_DRAWER_PARAM) === recordId && (own ? !shownObject || shownObject === objectDef.name : shownObject === targetObjectName)) return;
        if (mode !== 'drawer' || (own && !served)) return;
        showInPanel(recordId, own ? null : targetObjectName, links.recordHref?.(targetObjectName, recordId));
    }, [objectDef.name, showInPanel]);
    /**
     * The drawer's one `⤢` 「Open as full page」 at any level of the pane's
     * stack (objectstack#35854): closes the pane (which clears `?recordId=…`)
     * and router-pushes to the record's page. The root keeps its list-relative
     * route and the list as its origin — its counter, its ↓ ↑ and the ✕ back to
     * the list; a level above it opens `/apps/:app/:object/record/:id` with the
     * levels below it as its `?from=` trail.
     */
    const handleOpenAsPage = useCallback((path: RecordDrawerLevel[]) => {
        const target = path[path.length - 1];
        if (!target) return;
        if (path.length === 1 && target.objectName === objectDef.name) {
            handleDrawerClose();
            handleNavOverlayNavigate(target.recordId);
            return;
        }
        const to = expandedRecordPath(appName, objects, path);
        if (to === null) return;
        handleDrawerClose();
        navigate(to);
    }, [handleNavOverlayNavigate, appName, objects, navigate, handleDrawerClose, objectDef.name]);
    /**
     * The rows the list shows, in its order (`ListView`'s `onRowsChange`,
     * objectstack#26679), and on a grouped grid or a board its groups
     * (objectstack#28461): the root level's sibling set, which the drawer's
     * `↑` `↓` step through. Held with its content's key so an equal report
     * changes nothing.
     */
    const [listRows, setListRows] = useState<ListShownRows>(NO_LIST_ROWS);
    listRowsRef.current = listRows;
    const handleListRowsChange = useCallback((
        rows: ReadonlyArray<Record<string, unknown>>,
        groups?: ReadonlyArray<{ label: string; rows: ReadonlyArray<Record<string, unknown>> }>,
    ) => {
        listRowValuesRef.current = listRowsById(rows);
        const next = listShownRowsOf(rows, groups);
        setListRows((prev) => (prev.key === next.key ? prev : next));
    }, []);
    /**
     * The count the list's query matched (`ListView`'s `onTotalChange`): the M
     * of 「第 N 条，共 M 条」 on the drawer and on the page this list opens
     * (objectstack#35853), which can exceed the rows loaded so far. `null`:
     * the list declined its total (`onTotalDeclined`, objectstack#39270),
     * which also clears a count an earlier view of this list reported.
     */
    const [listTotal, setListTotal] = useState<number | null | undefined>(undefined);
    listTotalRef.current = listTotal;
    const handleListTotalChange = useCallback((total: number) => setListTotal(total), []);
    const handleListTotalDeclined = useCallback(() => setListTotal(null), []);
    /** `↑` `↓` at the root: the sibling becomes the row `?recordId=` names. */
    const handleRootStep = useCallback((recordId: string) => {
        setSearchParams((prev) => {
            const next = new URLSearchParams(prev);
            next.set(RECORD_DRAWER_PARAM, recordId);
            return next;
        }, { replace: true });
    }, [setSearchParams]);
    /**
     * The drawer's root — the list row `?recordId=` names — or `null`, with the
     * list's shown rows as its sibling set when the list reported any. Always
     * `null` for an object with no record surface.
     */
    const drawerRoot = useMemo<RecordDrawerLevel | null>(
        () => {
            if (!drawerRecordId || !drawerRootServed) return null;
            // A record of another object is no row of this list: it has no
            // sibling set to step through.
            if (drawerForeignObject) return { objectName: drawerForeignObject, recordId: drawerRecordId };
            const set = listSiblingSetOf(listRows, drawerRecordId);
            // The matched count belongs to the whole list, not to one group.
            const total = set && !set.scope && listTotal != null && listTotal >= set.siblings.length ? listTotal : undefined;
            return {
                objectName: objectDef.name,
                recordId: drawerRecordId,
                ...(set ?? {}),
                ...(total !== undefined ? { total } : {}),
                // objectstack#39270 — the list declined its total: its rows are
                // windows, so the stepper prints no 「N / M」 from their length.
                ...(set && !set.scope && listTotal === null ? { totalUnknown: true as const } : {}),
            };
        },
        [drawerRecordId, drawerForeignObject, drawerRootServed, objectDef.name, listRows, listTotal],
    );
    // Sync URL-based recordId to overlay state. On a phone there is no pane to
    // open: the drawer link is answered by the record's page, in its place in
    // the history (objectstack#27058).
    // A `?recordId=` link to an object with no record surface opens nothing.
    // Nor does one on a list whose rows open nothing (an authored `none` or
    // `preventNavigation`): the desktop draws no pane for it, and a phone
    // opens no page for it (objectstack#33719).
    useEffect(() => {
        const openedId = drawerRootServed ? drawerRecordId : null;
        if (phone) {
            if (!openedId || detailNavigation.mode === 'none') return;
            if (!drawerForeignObject) {
                handleNavOverlayNavigate(openedId, undefined, undefined, true);
                return;
            }
            // objectstack#36015 — a record of another object: its own page.
            const to = expandedRecordPath(appName, objects, [{ objectName: drawerForeignObject, recordId: openedId }]);
            if (to !== null) navigate(to, { replace: true });
            return;
        }
        if (openedId && !navOverlay.isOpen) {
            navOverlay.open({ id: openedId });
        } else if (!openedId && navOverlay.isOpen) {
            navOverlay.close();
        }
    }, [drawerRecordId, drawerForeignObject, phone, drawerRootServed, detailNavigation.mode]);
    return { listRecordActions, navOverlay, drawerWidthKey, handleDrawerClose, handleRowClick, handleOpenAsPage, handleOpenRowInPanel, handleOpenReferencedRecord, drawerRoot, drawerRestore, handleListRowsChange, handleListTotalChange, handleListTotalDeclined, handleRootStep, listLabel };
}
