/**
 * The list's URL state on the Console `ObjectView` (`./ObjectView.tsx`): the
 * Filter panel, search, sort and grouping under the `uf_` family (the seed a
 * list opens with, its write-back, and "Reset view"), and the `filter[...]`
 * equality filters with the end-user filter selections restored from the URL,
 * moved out of `ObjectViewInner` verbatim (objectstack#25992, slice 8). Every
 * input is passed in; the component reads the returned values.
 */

import { useState, useRef, useMemo, useCallback, useEffect } from 'react';
import { useLocation, useNavigationType, type SetURLSearchParams } from 'react-router-dom';
import type { useAuth } from '@object-ui/auth';
import type { usePermissions } from '@object-ui/permissions';
import { useObjectTranslation } from '@object-ui/i18n';
import { parentRelationshipFieldDef, type FieldContainerLike } from '@object-ui/core';
import { toast } from 'sonner';
import {
    LIST_FILTER_PARAM,
    LIST_PAGE_PARAM,
    parseUserFilterParams,
    applyUserFilterParams,
    parseListStateParams,
    applyListStateParams,
    parseListPageParam,
    userFilterParamsKey,
    acceptGroupingConfig,
    acceptsFilterRule,
    type ListStatePatch,
    listFieldGate,
    type ListUrlFieldGate,
    type ListUrlState,
    type ListUrlStateSchemas,
    type ListSortRule,
} from './userFilterUrlState.js';
import {
    claimListDraft,
    discardListDraft,
    listDraftScope,
    pendingReloadAddress,
    readListDraft,
    settleDocumentReload,
    type ListDraft,
    type ListFilterGroupPreference,
    type ListSortPreference,
} from './listDraftStore.js';
import { parseUrlEqualityFilterTriples } from './drillUrlFilters.js';
import { selectFilterParams } from './objectViewHelpers.js';
import type { buildViewTabs } from './objectViewTabs.js';
import type { ConsoleObjectViewProps } from './ObjectView.js';
import type { ListPersonalizationPart } from './ListDraftActions.js';

const isRecord = (v: unknown): v is Record<string, unknown> =>
    !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * objectstack#28950 — the params with the reader's whole `uf_*` list state
 * removed: the Filter panel, search, sort and grouping, and every user-filter
 * chip, and (objectstack#30850) the page. Through the owning module's own writers, so the family has one
 * definition. Every other param (`filter[...]` drill scope, `recordId`, ...)
 * is kept.
 */
export function withoutListStateParams(prev: URLSearchParams): URLSearchParams {
    const chips = parseUserFilterParams(prev);
    const cleared = chips
        ? applyUserFilterParams(prev, Object.fromEntries(Object.keys(chips).map(field => [field, []])))
        : new URLSearchParams(prev);
    return applyListStateParams(cleared, { filters: null, search: null, sort: null, grouping: null, page: null });
}

/** The object and the view (its short name) a list's address names; the app segment and the mount are not read. */
function listNamedBy(pathname: string, searchParams: URLSearchParams): { object: string | undefined; view: string | undefined } {
    const segments = pathname.split('/').filter(Boolean);
    const count = segments.length;
    const viewAt = [count - 1, count - 2].find(at => segments[at] === 'view') ?? count;
    const decode = (segment: string | undefined): string | undefined => {
        try { return segment && decodeURIComponent(segment); } catch { return segment; }
    };
    const object = decode(segments[viewAt - 1]);
    const view = decode(segments[viewAt + 1]) || searchParams.get('view') || undefined;
    return { object, view: object && view?.startsWith(`${object}.`) ? view.slice(object.length + 1) : view };
}

/** The whole `uf_*` state of an address, the page included; `''` when it carries none. */
const listStateKey = (searchParams: URLSearchParams): string =>
    [userFilterParamsKey(searchParams), searchParams.get(LIST_PAGE_PARAM)].filter(Boolean).join('&');

/**
 * objectstack#44701 — is the address the page is on (the router's) still the
 * list this document reloaded, with the `uf_*` state the reload carried?
 *
 * The LIST is compared, not the address: a page may move a reloaded list onto
 * its canonical address before the list is drawn (an app's name alias, a
 * short view name, the view filled in where the address named none), and that
 * is the same list. Another object, or another view than the one named, is not.
 */
export function isReloadedList(reloaded: URL | undefined, pathname: string, searchParams: URLSearchParams): boolean {
    if (!reloaded) return false;
    const state = listStateKey(searchParams);
    if (!state || state !== listStateKey(reloaded.searchParams)) return false;
    const was = listNamedBy(reloaded.pathname, reloaded.searchParams);
    const now = listNamedBy(pathname, searchParams);
    return was.object === now.object && (was.view === undefined || was.view === now.view);
}

/**
 * objectstack#28949 — the stored sort through the seed's field gate: a level
 * naming a refused field is dropped and the levels around it keep their order.
 * An empty stored sort is a sort the user cleared, and it is kept; one whose
 * every level was dropped is no sort at all, so the view's own sort applies.
 */
export function acceptStoredSort(
    sort: readonly ListSortPreference[] | undefined,
    acceptField: ListUrlFieldGate,
): ListSortRule[] | undefined {
    if (!sort) return undefined;
    const kept = sort.filter(level => acceptField(level.field, 'sort'));
    return sort.length === 0 || kept.length > 0 ? kept : undefined;
}

/**
 * objectstack#28949 — the stored Filter panel group through the seed's field
 * gate, at any nesting: a condition naming a refused field, as its own or as
 * the second field it compares with (objectstack#45477), is dropped, a
 * nested group left with no condition is dropped with it, and every other
 * entry is kept exactly as stored (ids included: the panel rehydrates them).
 * A group nothing was dropped from is returned as is; one left with no
 * condition at all is no filter, and the list opens unfiltered.
 */
export function acceptStoredFilters(
    group: ListFilterGroupPreference | undefined,
    acceptField: ListUrlFieldGate,
): ListFilterGroupPreference | undefined {
    if (!group || !Array.isArray(group.conditions)) return group;
    let dropped = false;
    const conditions: unknown[] = [];
    for (const entry of group.conditions) {
        if (isRecord(entry) && Array.isArray(entry.conditions)) {
            const nested = acceptStoredFilters(entry as ListFilterGroupPreference, acceptField);
            if (nested !== entry) dropped = true;
            if (nested) conditions.push(nested);
        } else if (isRecord(entry) && typeof entry.field === 'string' && entry.field
            && !acceptsFilterRule({ field: entry.field, value: entry.value }, acceptField)) {
            dropped = true;
        } else {
            conditions.push(entry);
        }
    }
    if (!dropped) return group;
    return conditions.length > 0 ? { ...group, conditions } : undefined;
}

/**
 * objectstack#31869 — how many conditions a link's `uf__filter` carries, read
 * from the envelope itself, before any check: `0` for no param, or for a
 * value that is not the `{ logic, conditions }` envelope at all (that link
 * carries no filter to refuse, and opens as it always did).
 */
function linkFilterConditionCount(searchParams: URLSearchParams): number {
    const raw = searchParams.get(LIST_FILTER_PARAM);
    if (!raw) return 0;
    let parsed: unknown;
    try {
        parsed = JSON.parse(raw);
    } catch {
        return 0;
    }
    if (!isRecord(parsed) || (parsed.logic !== 'and' && parsed.logic !== 'or')) return 0;
    return Array.isArray(parsed.conditions) ? parsed.conditions.length : 0;
}

/**
 * objectstack#35955 — parts the list reports that are no unsaved change to
 * the view: the row height is remembered for the reader, and a search term
 * alone is not something a view stores.
 */
/**
 * objectui#11860 — the `uf_*` params as this page's last own write left them
 * (`current`), and objectstack#43421 — `written`, the `uf_*` keys an address
 * may show without being an arrival: the one the list was seeded from, and
 * each one this page put in the address ({@link putListParams}) until a newer
 * one has replaced it on screen ({@link forgetReplacedListParams}).
 */
export interface OwnListParamsRef {
    current: string | undefined;
    readonly written: Set<string>;
    /** The key put in the address last; the router may not have committed it yet. */
    newest: string | undefined;
}

/** Record a `uf_*` key this page is putting in the address. */
function putListParams(own: OwnListParamsRef, key: string): void {
    own.written.add(key);
    own.newest = key;
}

/**
 * objectstack#45141 — once the address on screen is the last one this page
 * put there, every state before it is replaced and no longer this page's: a
 * link that brings one back is an arrival. Not sooner: until then a render
 * can still read an older write.
 */
function forgetReplacedListParams(own: OwnListParamsRef, onScreen: string): void {
    if (onScreen !== own.newest || own.written.size === 1) return;
    own.written.clear();
    own.written.add(onScreen);
}

const NOT_DRAFT_PARTS: ReadonlySet<ListPersonalizationPart> = new Set<ListPersonalizationPart>(['density', 'search']);

export function useObjectViewListUrlState({
    objectName,
    objectDef,
    activeView,
    viewResolving,
    listDraft,
    perms,
    sortGate,
    keptFilterFields,
    user,
    searchParams,
    setSearchParams,
    listUrlSchemas,
}: {
    objectName: string | undefined;
    objectDef: ConsoleObjectViewProps['objects'][number];
    activeView: ReturnType<typeof buildViewTabs>[number];
    /**
     * objectstack#30034 — the view the address (or the reader's pin) names is
     * still being resolved (`ObjectView`'s `awaitingPersonalViews`), so
     * `activeView` is only the view the page falls back to meanwhile.
     */
    viewResolving: boolean;
    /** objectstack#35955 — the open list's unsaved changes (`./listDraftStore.ts`). */
    listDraft: ListDraft;
    perms: ReturnType<typeof usePermissions>;
    /**
     * What a sort is judged by (`listFieldGate`): the reader's own answer, also
     * while a shared view is designed, and the levels the open view stores, so
     * that a save keeps each of them however the list was opened.
     */
    sortGate?: Parameters<typeof listFieldGate>[2];
    /** The fields the open view's own filter uses, where the Filter panel holds it (`listFieldGate`), else none. */
    keptFilterFields?: ReadonlySet<string>;
    user: ReturnType<typeof useAuth>['user'];
    searchParams: URLSearchParams;
    setSearchParams: SetURLSearchParams;
    /**
     * The spec schemas the URL's list state and the draft's grouping are judged
     * by, read by the caller through `useSpecUiRenderSchemasWhen` (#40029):
     * `undefined` when neither carries a piece they judge.
     */
    listUrlSchemas: ListUrlStateSchemas | undefined;
}) {
    /**
     * objectui#11860 — the list's toolbar state in the URL: the Filter panel's
     * conditions, the search term, the sort and the grouping, under the `uf_`
     * family `userFilterUrlState` owns (its header names the params and their
     * shapes). Panels and dialogs stay out of it.
     *
     * The SEED — what the list opens with — is decided once per list identity
     * (object + view, the same identity `renderListView` keys the list on;
     * `ListView` reads its initial filters and search once, at mount):
     *
     * 1. The URL, when it carries any `uf_*` state this page did not write
     *    itself — an opened link, a reload, Back. It is then the WHOLE state:
     *    the per-browser cache is not consulted, so a shared link opens the
     *    same list for everyone who may read it. A piece the URL lacks is
     *    absent, not filled from storage.
     * 2. Otherwise the list's DRAFT (objectstack#35955, `./listDraftStore.ts`):
     *    the Filter panel's conditions, the search term, the sort and the
     *    grouping the reader changed and has not saved, kept while they open
     *    a record and come back; the view's own for every part the draft
     *    lacks. Nothing the reader stored earlier is read.
     *
     * A RELOAD is neither (objectstack#35955): the list a reload asked for
     * opens as its view declares it, and the write-back strips the `uf_*`
     * params the reload carried. A link opened in a new tab is not a reload,
     * and still opens the list it names. The answer holds for every seed taken
     * while the router's address still carries that state (objectstack#44701):
     * React may throw the first render away, and the identity may move before
     * the stripped address is committed. The commit that no longer shows it
     * settles the reload: a link to the same list applies from then on.
     *
     * Neither seed is taken, and nothing is written, while the view the
     * address names is still being resolved (`viewResolving`, objectstack#30034):
     * the view on hand then is the fall-back, not the one asked for, and its
     * stored state written into the address would outlive it. The location
     * the router hands this page moves in a transition, so a read that lands
     * between that write and its commit renders against the old address,
     * finds nothing to change for the resolved view, and the fall-back's
     * filter and sort stay in a link that a reload or a colleague then opens.
     *
     * Both seeds pass the same field gate (`acceptField`, objectstack#28949):
     * a field stored before it was deleted, or before this user lost read on
     * it, is dropped, and the rest of the stored state opens as stored.
     *
     * A LINK's filter is judged whole (objectstack#31869): when the gate or
     * the spec's rule schema drops any of the conditions its `uf__filter`
     * carries, the whole filter is refused — the list opens on the view's own
     * filter, the address bar loses `uf__filter`, and one notice says so.
     * Keeping the rest would answer a different question than the link asked:
     * dropping an AND condition widens the list, dropping an OR one narrows
     * it, and the reader could not tell. The server's predicate guard takes
     * the same posture (reject, never rewrite). The link's search, sort and
     * grouping still apply. The stored state keeps the per-entry drop above:
     * it is the reader's own state, gone stale.
     *
     * The gate reads field permissions only once they are loaded, the same
     * gate `ListView` puts on its columns. A link opened before then is judged
     * on the declaration alone, and a condition on a field this reader cannot
     * read reaches the server, whose predicate guard refuses the query (403):
     * loud, never a wider list. The seed does not wait for permissions:
     * `isLoaded` has no loading-or-failed partner, so a wait could never end
     * on a host whose permission read failed.
     *
     * Then the seed is written back into the URL (replace, never a new history
     * entry), so the address bar shows the list on screen: a restored filter
     * is in the link a user copies, and an entry dropped on load (a field the
     * object does not declare or the user cannot read, a condition the spec
     * refuses) leaves the address bar too.
     *
     * "Did this page write it" is `ownListParamsRef`: the `uf_*` params as the
     * last write by this page left them. It matters when the identity moves
     * WITHOUT a navigation — the saved views arrive after the first render and
     * the active view resolves to another one — where params this page wrote
     * for the first view would otherwise read as a link to the second. A real
     * view switch navigates to a path with no query string, so it starts from
     * the cache, and the ad-hoc params never follow the user into another view.
     *
     * An ARRIVAL reseeds the list on screen (objectstack#43421): a navigation
     * that keeps the object and the view but brings `uf_*` state this page did
     * not put in the address — a link to the list already open (the
     * assistant's "Open all N in the list"), or Back and Forward between such
     * entries. The identity takes one more generation, so the list remounts
     * and seeds from that address exactly as a freshly opened link does: the
     * whole state, the whole-filter refusal and its notice included. An
     * address with no `uf_*` state is the whole state too, there (the view's
     * own): every list on screen mirrors its state into the address, so the
     * entry Back lands on says what that list showed. "Not this page's" is
     * {@link OwnListParamsRef}`.written`: the seed's own `uf_*` key and the
     * ones this page put in the address since. A set and not only the last
     * write, because the router hands this page a location that moves in a
     * transition: a render can still read a write that a newer one has
     * replaced. Once the newest is on screen the older ones are forgotten
     * (objectstack#45141), so the same link applies again after the reader
     * changed the list it opened.
     */
    // objectui#12418 — "Reset view" opens the list again as the view declares
    // it: the identity moves, so the list remounts and re-seeds. A reset is the
    // one case that WANTS the list's own state thrown away (AGENTS.md #8 is
    // about refreshing data, which never does).
    const [listResetGeneration, setListResetGeneration] = useState(0);
    // objectstack#43421 — one more for each arrival (see above).
    const arrivalGenerationRef = useRef(0);
    const identityKeyFor = (arrivals: number) => activeView?.id
        ? `${objectName}-${activeView.id}${listResetGeneration ? `~${listResetGeneration}` : ''}${arrivals ? `@${arrivals}` : ''}`
        : undefined;
    let listIdentityKey = identityKeyFor(arrivalGenerationRef.current);
    const listSeedRef = useRef<{
        key: string;
        source: 'url' | 'storage';
        state: ListUrlState;
        reset?: boolean;
        /** objectstack#31869 — the link's `uf__filter` was refused whole; the notice is owed once. */
        refusedLinkFilter?: boolean;
        /** objectstack#46825 — the address's quick filters on a field closed to the reader, not restored. */
        closedChips?: string[];
    } | undefined>(undefined);
    const { t } = useObjectTranslation();
    // A list the reader navigated to (PUSH) is a link's, whatever was reloaded.
    const { pathname } = useLocation();
    const navigated = useNavigationType() === 'PUSH';
    const reloadedList = !navigated && isReloadedList(pendingReloadAddress(), pathname, searchParams);
    const [ownListParamsRef] = useState<OwnListParamsRef>(() => ({ current: undefined, written: new Set(), newest: undefined }));
    // objectstack#28950 — set by Discard ("Reset to view" before
    // objectstack#35955) and taken by the next seed: that list opens from the
    // (just dropped) draft, never from the `uf_*` params, whoever wrote them,
    // and its write-back strips them all.
    const resetPendingRef = useRef(false);
    let arrival = false;
    if (
        listIdentityKey && !viewResolving && listSeedRef.current?.key === listIdentityKey
        && !ownListParamsRef.written.has(userFilterParamsKey(searchParams))
    ) {
        arrivalGenerationRef.current += 1;
        listIdentityKey = identityKeyFor(arrivalGenerationRef.current);
        arrival = true;
    }
    if (listIdentityKey && !viewResolving && listSeedRef.current?.key !== listIdentityKey) {
        // objectstack#35955 — this list is the one on screen: a draft held
        // for another view or object goes.
        const draftScope = listDraftScope(user?.id, objectName ?? '', String(activeView.id));
        claimListDraft(draftScope);
        const seedDraft = readListDraft(draftScope);
        // A field the object does not declare (a stale link, or a stored state
        // older than the field's deletion) or one this user cannot read is
        // dropped. Field-level permissions gate only once loaded — the same
        // gate `ListView` puts on its columns.
        const acceptField = listFieldGate(objectDef, perms, sortGate, keptFilterFields);
        // objectstack#46825 — a quick filter picked while a shared view was
        // designed stays in the address: a list opened from it outside the
        // design does not take it, as it does not take such a condition.
        const closedChips = perms.isLoaded
            ? Object.keys(parseUserFilterParams(searchParams) ?? {}).filter(field =>
                parentRelationshipFieldDef(objectDef.fields as FieldContainerLike, field) !== undefined
                && !perms.checkField(objectDef.name, field, 'read'))
            : [];
        const carried = userFilterParamsKey(searchParams);
        // An arrival is no reload, and no Discard: the address it brought is
        // the list asked for.
        const reset = !arrival && (resetPendingRef.current || reloadedList);
        resetPendingRef.current = false;
        ownListParamsRef.written.clear();
        putListParams(ownListParamsRef, carried);
        if (arrival || (carried && carried !== ownListParamsRef.current && !reset)) {
            const state = parseListStateParams(searchParams, acceptField, listUrlSchemas);
            const carriedConditions = linkFilterConditionCount(searchParams);
            const refusedConditions = carriedConditions > 0
                && (state.filters?.conditions.length ?? 0) < carriedConditions;
            if (refusedConditions) delete state.filters;
            listSeedRef.current = {
                key: listIdentityKey,
                source: 'url',
                state,
                refusedLinkFilter: refusedConditions || closedChips.length > 0,
                closedChips,
            };
        } else {
            listSeedRef.current = {
                key: listIdentityKey,
                source: 'storage',
                state: {
                    filters: acceptStoredFilters(seedDraft.filters, acceptField) as ListUrlState['filters'],
                    search: seedDraft.search || undefined,
                    sort: acceptStoredSort(seedDraft.sort, acceptField),
                    grouping: acceptGroupingConfig(seedDraft.grouping, acceptField, listUrlSchemas),
                },
                reset,
                closedChips,
            };
        }
    }
    useEffect(() => {
        const seed = listSeedRef.current;
        if (!seed || seed.key !== listIdentityKey) return;
        const opened = seed.reset
            ? withoutListStateParams(searchParams)
            : applyUserFilterParams(searchParams, Object.fromEntries((seed.closedChips ?? []).map(field => [field, []])));
        const next = applyListStateParams(opened, {
            filters: seed.state.filters ?? null,
            search: seed.state.search ?? null,
            sort: seed.state.sort ?? null,
            grouping: seed.state.grouping ?? null,
        });
        // Only a mirror of the CACHE is this page's own write. A link's params,
        // even rewritten, stay the link's: the identity can still move to the
        // view the link names once the saved views arrive.
        if (seed.source === 'storage') ownListParamsRef.current = userFilterParamsKey(next);
        if (next.toString() !== searchParams.toString()) {
            // objectstack#43421 — a link's rewritten params are not an arrival
            // either. Recorded only when they are written: the list, whose
            // effects run first, may have a newer write on its way.
            putListParams(ownListParamsRef, userFilterParamsKey(next));
            setSearchParams(next, { replace: true });
        }
        // objectstack#31869 — once per refused link, whatever replays this effect.
        if (seed.refusedLinkFilter) {
            seed.refusedLinkFilter = false;
            toast.warning(t('console.objectView.linkFilterRefused'));
        }
        // Once per list identity, by design: later URL writes are the list's
        // own changes, already on screen. (`viewResolving` because the seed is
        // taken only once the view the address names is resolved; a
        // resolution that ends on the fall-back keeps the identity unchanged.)
        // eslint-disable-next-line react-hooks/exhaustive-deps -- see above
    }, [listIdentityKey, viewResolving]);
    // objectstack#44701 — the reload is dealt with once a list is on screen
    // whose address is not the reloaded one, or the reader navigated.
    useEffect(() => {
        const drawn = !!listIdentityKey && listSeedRef.current?.key === listIdentityKey;
        if (reloadedList || !(drawn || navigated)) return;
        if (pendingReloadAddress()) settleDocumentReload();
    });
    // objectstack#45141 — on every commit: the address and the last write can
    // each be the one that moved.
    useEffect(() => {
        forgetReplacedListParams(ownListParamsRef, userFilterParamsKey(searchParams));
    });
    /**
     * objectstack#30073 — the Filter panel's group as the list last reported
     * it, held with the list identity it came from. The address cannot say
     * this alone: a panel the reader emptied leaves no `uf_*` param, exactly as
     * an untouched one does, and a group the URL form cannot carry is dropped
     * from it. A save reads the panel here ({@link readPanelFilters}).
     */
    const listIdentityKeyRef = useRef(listIdentityKey);
    listIdentityKeyRef.current = listIdentityKey;
    const reportedPanelFiltersRef = useRef<{ key: string | undefined; filters: ListStatePatch['filters'] } | undefined>(undefined);
    /** Write the list's own change into the URL — replace, never a history entry per keystroke. */
    const writeListUrlState = useCallback(
        (patch: ListStatePatch) => {
            if ('filters' in patch) {
                reportedPanelFiltersRef.current = { key: listIdentityKeyRef.current, filters: patch.filters };
            }
            setSearchParams(prev => {
                const next = applyListStateParams(prev, patch);
                ownListParamsRef.current = userFilterParamsKey(next);
                putListParams(ownListParamsRef, ownListParamsRef.current);
                return next;
            }, { replace: true });
        },
        [setSearchParams],
    );

    /**
     * objectstack#35955 — what of the reader's list is an unsaved change (its
     * DRAFT parts: Discard and Save are drawn while there is one), as the list
     * reports it (`ListView`'s `onPersonalizationChange`, objectstack#28950),
     * held with the list identity it came from so a report never outlives its
     * list. Two parts the list reports are not a change to the view: the row
     * height (`density`), which is remembered for the reader, and the search
     * term alone, which a view does not store. The column order and the added
     * fields (objectstack#30077) are the one part only this page knows: they
     * are the draft's.
     */
    const [reportedPersonalization, setReportedPersonalization] = useState<{
        key: string;
        parts: ReadonlyArray<ListPersonalizationPart>;
    } | undefined>(undefined);
    const handleListPersonalizationChange = useCallback(
        (key: string, parts: ReadonlyArray<ListPersonalizationPart>) => {
            setReportedPersonalization(prev =>
                prev && prev.key === key && prev.parts.join(',') === parts.join(',') ? prev : { key, parts });
        },
        [],
    );
    const listDraftParts: ListPersonalizationPart[] = (
        reportedPersonalization && reportedPersonalization.key === listIdentityKey
            ? reportedPersonalization.parts
            : []
    ).filter((part) => !NOT_DRAFT_PARTS.has(part));
    if ((listDraft.columnOrder || listDraft.addedFields?.length) && !listDraftParts.includes('columns')) {
        listDraftParts.push('columns');
    }
    // objectstack#36194 — so are the footer's calculations: one part, however
    // many columns it holds.
    if (listDraft.summaries && Object.keys(listDraft.summaries).length > 0) {
        listDraftParts.push('summaries');
    }
    // objectstack#36370 — and a board's settings: one part, however many keys.
    if (listDraft.kanban && Object.keys(listDraft.kanban).length > 0) {
        listDraftParts.push('kanban');
    }

    /**
     * objectstack#35955 — Discard (objectstack#28950's "Reset to view" before
     * it): the list returns to the view's own. Its draft goes (sort, filters,
     * grouping, search, columns shown and their order, layout, row colour),
     * and the list opens again from the view (the identity moves, so it
     * remounts and re-seeds; a discard is the one case that WANTS the list's
     * own state thrown away). The new seed ignores the `uf_*` params and its
     * write-back strips them, chips included, so neither a reload nor Back
     * brings the old list back. The remount puts row numbers, inline edit and
     * the "In a queue" toggle back to the view's too.
     *
     * Not a change to the view, so untouched: the column widths and the row
     * height (remembered for the reader), the record-open preference, the tab
     * order (pinned views), favorites and a `filter[...]` scope a "View all"
     * link opened the list with.
     */
    const handleResetView = useCallback(() => {
        if (!activeView?.id) return;
        discardListDraft(listDraftScope(user?.id, objectName ?? '', String(activeView.id)));
        resetPendingRef.current = true;
        setListResetGeneration(g => g + 1);
    }, [activeView?.id, user?.id, objectName]);
    /**
     * objectstack#30073 — the list the reader just saved as a view of its own
     * leaves the view it came from: that view's draft (objectstack#35955)
     * goes, and the address the page is leaving loses its `uf_*` params, so
     * neither Back nor the next open of that view brings the conditions back,
     * nor draws Discard and Save on it. The caller navigates to the saved view
     * next.
     */
    /**
     * objectstack#30073 — the Filter panel's group on screen: the list's last
     * report for this list, else the group the list opened with (its seed).
     * `undefined` means the panel holds what the view hands it untouched; a
     * panel the reader emptied is an empty group, never `undefined`.
     */
    const readPanelFilters = useCallback((): ListUrlState['filters'] => {
        const reported = reportedPanelFiltersRef.current;
        if (reported && reported.key === listIdentityKeyRef.current) {
            return reported.filters ?? { id: 'root', logic: 'and', conditions: [] };
        }
        const seed = listSeedRef.current;
        return seed && seed.key === listIdentityKeyRef.current ? seed.state.filters : undefined;
    }, []);
    const clearSourceListState = useCallback((viewId: string) => {
        discardListDraft(listDraftScope(user?.id, objectName ?? '', viewId));
        setSearchParams(prev => {
            const next = withoutListStateParams(prev);
            // objectstack#43421 — this page's own write, never an arrival.
            putListParams(ownListParamsRef, userFilterParamsKey(next));
            return next;
        }, { replace: true });
    }, [user?.id, objectName, setSearchParams, ownListParamsRef]);
    /**
     * objectstack#30850 — the page the list shows, read from the address on
     * every render: `ListView` takes it as a controlled `page`, and its every
     * move comes back through `writeListUrlState({ page })`, replacing the
     * entry. So Back from a record opened as a full page and a copied link land
     * on the page the reader left; the list's own reset to page 1 deletes the
     * param, and Discard and a reload strip it with the rest.
     */
    const listPage = parseListPageParam(searchParams);
    return {
        clearSourceListState,
        readPanelFilters,
        listPage,
        listIdentityKey,
        listSeedRef,
        ownListParamsRef,
        writeListUrlState,
        handleListPersonalizationChange,
        listDraftParts,
        handleResetView,
    };
}

export function useObjectViewUrlFilters({
    searchParams,
    setSearchParams,
    listIdentityKey,
    ownListParamsRef,
    listSeedRef,
}: {
    searchParams: URLSearchParams;
    setSearchParams: SetURLSearchParams;
    listIdentityKey: ReturnType<typeof useObjectViewListUrlState>['listIdentityKey'];
    ownListParamsRef: ReturnType<typeof useObjectViewListUrlState>['ownListParamsRef'];
    listSeedRef?: ReturnType<typeof useObjectViewListUrlState>['listSeedRef'];
}) {
    /**
     * URL-derived equality filters in the form `?filter[<field>]=<value>`.
     * Used by related-list "View All" buttons to scope the destination list
     * to a single parent record. Emitted as ObjectQL triples (`[field, '=', value]`)
     * which matches the shape consumed by the list view's data fetcher when
     * merging base filters.
     *
     * Read through `drillUrlFilters` — the ONE module that owns this URL family
     * — rather than a private regex here (objectui#9196). This route implements
     * the EQUALITY arm only: an operator suffix it cannot execute
     * (`?filter[amount][gte]=100`) is DROPPED, never downgraded to equality and
     * never swallowed into the field name. The greedy capture this replaced did
     * the last of those, emitting a condition against a field literally named
     * `amount][gte` that no object declares — a silently wrong query, not an
     * ignored parameter. Range operators live on the ADR-0055 `/data` surface
     * (`parseUrlFilterTriples`); giving them to this route would widen an
     * addressable public surface and is deliberately not done here.
     */
    // Dep on the serialized `filter[...]` entries only — `uf_*` user-filter
    // params also live in the URL and must not invalidate this memo (a new
    // array identity here rebuilds the whole list schema and refetches).
    const filterParams = selectFilterParams(searchParams);
    const filterParamsKey = filterParams.toString();
    const urlFilters = useMemo(
        // The params object is read DIRECTLY — nothing is serialized here and
        // parsed back, so there is no round trip left for a character to be
        // lost in (objectui#9287). `filterParamsKey` is the memo's identity
        // only.
        () => parseUrlEqualityFilterTriples(filterParams),
        // Keyed on the SERIALIZED params, not on the object's identity:
        // `filterParams` is rebuilt every render, so listing it would
        // invalidate this memo on every unrelated `uf_*` write — the churn
        // this key exists to prevent. Equal keys imply equal contents, so the
        // captured object is never stale.
        // eslint-disable-next-line react-hooks/exhaustive-deps -- see above
        [filterParamsKey],
    );

    /**
     * End-user filter selections restored from `uf_*` URL params (ADR-0047
     * persistence), read from the CURRENT location once per list identity —
     * the identity `listSeedRef` seeds on and `renderListView` keys the list
     * on (objectui#11992). A view switch keeps this page mounted and remounts
     * the list, whose `UserFilters` read these once, at that mount. So each
     * view starts from the selections its own URL carries: none on the bare
     * path a view tab navigates to, the link's on a link, the entry's own on
     * Back. A capture once per PAGE mount restored the first view's selections
     * on every view after it, while their address bar showed none.
     *
     * Held per identity rather than re-read every render: the list's own
     * writes (below) reach the URL after the list already shows them, and a
     * new object here would rebuild the list's schema on every chip click.
     * The router's location is read, not `window.location`: it is the one this
     * page writes to and the one `listSeedRef` reads.
     */
    const ufSelectionsRef = useRef<{ key: string; selections: Record<string, string[]> | undefined } | undefined>(undefined);
    // Taken with the list's seed, never before it (objectstack#44701): while the
    // view the address names is still being resolved there is no seed, and no
    // list, yet, and the seed is what says that this list opens reset.
    const seeded = !listSeedRef || listSeedRef.current?.key === listIdentityKey;
    if (listIdentityKey && seeded && ufSelectionsRef.current?.key !== listIdentityKey) {
        // objectstack#28950 — the list Discard opened, and the one a reload
        // opened (objectstack#44701), starts with no chip selected: its seed
        // strips their params from the address bar.
        const seed = listSeedRef?.current;
        const selections = seed?.reset ? undefined : parseUserFilterParams(searchParams);
        for (const field of seed?.closedChips ?? []) delete selections?.[field];
        ufSelectionsRef.current = { key: listIdentityKey, selections };
    }
    const initialUfSelections = listIdentityKey && ufSelectionsRef.current?.key === listIdentityKey
        ? ufSelectionsRef.current.selections
        : undefined;
    const handleUserFilterSelectionsChange = useCallback(
        (selections: Record<string, Array<string | number | boolean>>) => {
            setSearchParams(prev => {
                const next = applyUserFilterParams(prev, selections);
                // objectui#11860 — this page's own write (see `ownListParamsRef`).
                ownListParamsRef.current = userFilterParamsKey(next);
                putListParams(ownListParamsRef, ownListParamsRef.current);
                return next;
            }, { replace: true });
        },
        [setSearchParams],
    );
    return { urlFilters, initialUfSelections, handleUserFilterSelectionsChange };
}
