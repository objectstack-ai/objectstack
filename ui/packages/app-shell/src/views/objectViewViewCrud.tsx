/**
 * The view management handlers of the Console `ObjectView` (`./ObjectView.tsx`):
 * the view-config panel's save and create doors, the draft field update, view
 * switching, and the view-tab CRUD
 * callbacks (rename, delete, pin, set default, reorder, configure, add), moved
 * out of `ObjectViewInner` verbatim (objectstack#25992, slice 11b). The panel and
 * dialog state stays in the component; every input is passed in, and the
 * component reads the returned handlers.
 */

import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type ReactElement, type SetStateAction } from 'react';
import { useParams, type useNavigate } from 'react-router-dom';
import { formatMetadataError } from '@object-ui/data-objectstack';
import { viewSaveRefusalText } from './viewSaveRefusal.js';
import { toast } from 'sonner';
import { useObjectLabel, useObjectTranslation } from '@object-ui/i18n';
import type { useObjectListLayout } from './listLayoutStore.js';
import { PREVIEW_QUERY_FLAG, PREVIEW_QUERY_VALUE } from '../preview/PreviewModeContext.js';
import type { usePreviewDrafts } from '../preview/PreviewModeContext.js';
import { fetchListedPackageSummaries } from './studio-design/packageSummaryRead.js';
import { defaultListViewId, isSavedViewId, viewRowId } from '../utils/viewIdentity.js';
import type { useConsoleActionRuntime } from '../hooks/useConsoleActionRuntime.js';
import { servedObjectPluralLabel } from '../hooks/servedObjectLabel.js';
import { useServedViewItems } from '../hooks/useServedViewItems.js';
import { viewTabLabel } from './viewTabLabel.js';
import type { useMetadataClient } from './metadata-admin/useMetadata.js';
import { isRuntimeCreateTaken, runtimeCreateTakenText } from './runtimeCreateTaken.js';
import { persistRuntimeMetadata, createRuntimeMetadata, isRuntimeCreateNotSaved, viewEnvelope } from './runtime-metadata-persistence.js';
import type { PackageAskRequest } from './metadata-admin/PackageCreateAsk.js';
import type { RuntimeCreateApp, SaveAndPublishOutcome } from './runtime-metadata-persistence.js';
import type { DraftVersionGuard } from './metadata-admin/draftVersionGuard.js';
import { saveSharedView, type SharedViewSource } from './sharedViewInPlaceEdit.js';
import { designModeChangedElsewhere } from '../layout/designMode.js';
import { sayOnAppPage, type AskClash } from './metadata-admin/liveMerge.js';
import { draftBarPackageOf } from '../preview/DraftPreviewBar.js';
import { useMetadata } from '../providers/MetadataProvider.js';
import { ALL_RECORDS_VIEW_ID, buildAddViewSpec, buildViewTabs, setDefaultViewPatches, buildViewConfigSaveBody } from './objectViewTabs.js';
import { dispatchViewPatches } from './objectViewOptions.js';
import type { ConsoleObjectViewProps } from './ObjectView.js';
import type { InPlaceViewRequest } from './CreateViewDialog.js';
import { buildInPlaceViewConfig, type PersonalViewListState } from './personalViews.js';
import { FILTER_FOLD_REFUSAL_KEYS } from './viewFilterFold.js';
import { withoutUserFilterDefaults } from './listToolbarFilterFold.js';

/**
 * objectstack#37444 — the package ask's dialog, loaded the first time it is asked.
 *
 * `usePackageCreateAsk` (`./metadata-admin/PackageCreateAsk.tsx`) renders its
 * dialog closed on every render, and that module imports the package page's
 * create dialog, `SchemaForm` and the Studio catalogue. Imported here it put
 * all of them in the object list route's graph, before the first screen of a
 * page that almost never asks. This is the same promise contract (`ask()`
 * opens and resolves with the chosen or created id, or `null` on Cancel; a
 * second `ask()` answers the first `null`; an unmount answers an open ask)
 * with the dialog behind `lazy()`: nothing of it loads until the first ask,
 * and once loaded it stays mounted so it closes the way it always did.
 */
const PackageCreateAskDialog = lazy(() =>
    import('./metadata-admin/PackageCreateAsk.js').then((m) => ({ default: m.PackageCreateAskDialog })),
);

function useDeferredPackageCreateAsk(): {
    ask: (request?: PackageAskRequest) => Promise<string | null>;
    dialog: ReactElement;
} {
    const [pending, setPending] = useState<(PackageAskRequest & { resolve: (id: string | null) => void }) | null>(null);
    const [asked, setAsked] = useState(false);
    const pendingRef = useRef(pending);
    pendingRef.current = pending;
    const ask = useCallback(
        (request: PackageAskRequest = {}) =>
            new Promise<string | null>((resolve) => {
                pendingRef.current?.resolve(null);
                setAsked(true);
                setPending({ ...request, resolve });
            }),
        [],
    );
    useEffect(() => () => pendingRef.current?.resolve(null), []);
    const onAnswer = useCallback((id: string | null) => {
        pendingRef.current?.resolve(id);
        setPending(null);
    }, []);
    const dialog = asked ? (
        <Suspense fallback={null}>
            <PackageCreateAskDialog
                open={!!pending}
                preselect={pending?.preselect ?? null}
                typeLabel={pending?.typeLabel}
                type={pending?.type}
                onAnswer={onAnswer}
            />
        </Suspense>
    ) : <></>;
    return { ask, dialog };
}

/**
 * objectstack#35624 — the app a view created here is saved into
 * (`RuntimePersistCtx.app`): the routed app's package by the draft preview
 * bar's own rule (`draftBarPackageOf`), so the bar counts and publishes the
 * view the create wrote. objectstack#38149 — when no package of the app can
 * be had, the author is asked to pick or create one (`askPackage`); the
 * caller renders `askDialog`.
 */
export function useRuntimeCreateApp(): RuntimeCreateApp & { askDialog: ReactElement } {
    const { appName } = useParams();
    const { apps } = useMetadata();
    const packageId = draftBarPackageOf(appName, apps as Parameters<typeof draftBarPackageOf>[1]);
    const { ask, dialog } = useDeferredPackageCreateAsk();
    // Memoised for cost only: the create reads the fields, never the identity.
    return useMemo(
        () => ({
            packageId,
            askPackage: ({ preselect, type }) => ask({ preselect, type }),
            askDialog: dialog,
        }),
        [packageId, ask, dialog],
    );
}

/**
 * objectstack#38149 — a view create that was not saved: a cancelled ask says
 * nothing and keeps the dialog open; a refused one says why and where to go.
 * `true` when `err` was such a create (the caller answers "not saved").
 *
 * `locale` is the session's i18n language or a designer locale already
 * derived from it (`designerLocaleOf` answers both the same). objectstack#37444:
 * the refusal's words live in the Studio catalogue, so they are loaded here, on
 * the refusal, rather than with the list page; the toast follows once they land.
 */
export function reportViewNotSaved(err: unknown, locale: string): boolean {
    if (!isRuntimeCreateNotSaved(err)) return false;
    void Promise.all([
        import('./metadata-admin/PackageCreateAsk.js'),
        import('./metadata-admin/i18n.js'),
        import('@object-ui/i18n/namespaces/studio'),
    ]).then(async ([{ runtimeCreateRefusalText }, { designerLocaleOf }, { loadStudioCatalogue }]) => {
        const designerLocale = designerLocaleOf(locale);
        // A catalogue that fails to load leaves the built-in English answer.
        await loadStudioCatalogue(designerLocale).catch(() => undefined);
        const text = runtimeCreateRefusalText(err, designerLocale);
        if (text) toast.error(text);
    });
    return true;
}

/**
 * The view an object's list opens on for a reader who pinned none and whose
 * address names none: the view marked as the default, else the first in the
 * authored order. `ObjectView` resolves the same two last steps over the views
 * of ONE reader; this answers for everyone, so the reader's own views and the
 * order they dragged the views into in this browser are left out.
 *
 * `without` asks it as if that view were deleted. Nothing here marks a view as
 * the default.
 *
 * The authored order is `buildViewTabs`' order with an explicit `sortOrder`
 * first, the rule `ObjectView`'s views memo sorts by after the reader's own
 * order.
 */
export function listOpensOnView({
    objectDef,
    savedViews,
    views,
    without,
}: {
    objectDef: Record<string, any> | undefined;
    savedViews: Parameters<typeof buildViewTabs>[0]['savedViews'];
    /** The views on screen: the merged entry of each, its default mark included. */
    views: ReturnType<typeof buildViewTabs>;
    without?: string;
}): ReturnType<typeof buildViewTabs>[number] {
    const saved = savedViews.filter((sv) => viewRowId(sv) !== without);
    const primaryId = objectDef ? defaultListViewId(objectDef.name, objectDef.list) : undefined;
    const definedViews = Object.fromEntries(
        Object.entries((objectDef?.listViews || objectDef?.list_views || {}) as Record<string, any>).filter(([id]) => id !== without),
    );
    const authored = buildViewTabs({
        definedViews,
        ...(primaryId && primaryId !== without ? { primary: objectDef?.list, primaryId } : {}),
        savedViews: saved,
        viewOverrides: {},
        fallbackTab: () => ({ id: ALL_RECORDS_VIEW_ID, type: 'grid' }),
        onlyAddedListsOf: objectDef?._onlyAddedLists ? objectDef.name : undefined,
    }).map((tab) => views.find((view) => view.id === tab.id) ?? tab);
    const rowOf = new Map(saved.map((sv) => [viewRowId(sv), sv]));
    const orderOf = (id: string): number | undefined => {
        const order = rowOf.get(id)?.sortOrder;
        return typeof order === 'number' ? order : undefined;
    };
    authored.sort((a, b) => {
        const left = orderOf(a.id);
        const right = orderOf(b.id);
        if (left === undefined || right === undefined) return left === right ? 0 : left === undefined ? 1 : -1;
        return left - right || String(rowOf.get(a.id)?.created_at ?? '').localeCompare(String(rowOf.get(b.id)?.created_at ?? ''));
    });
    return authored.find((view) => view.isDefault) ?? authored[0];
}

/** Every list on screen: see {@link announceStagedViewSaved}. */
const stagedViewListeners = new Set<() => void>();

/**
 * objectstack#45521 — a view staged under the design mode was saved from its
 * bar: the lists on screen read the views again. The page that staged it may
 * be gone by then, so every list is told.
 */
export function announceStagedViewSaved(): void {
    for (const readAgain of Array.from(stagedViewListeners)) readAgain();
}

export function useObjectViewViewCrud({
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
}: {
    dataSource: ConsoleObjectViewProps['dataSource'];
    objects: ConsoleObjectViewProps['objects'];
    navigate: ReturnType<typeof useNavigate>;
    objectName: string | undefined;
    viewId: string | undefined;
    t: ReturnType<typeof useObjectTranslation>['t'];
    metadataClient: ReturnType<typeof useMetadataClient>;
    previewDrafts: ReturnType<typeof usePreviewDrafts>;
    setShowViewConfigPanel: Dispatch<SetStateAction<boolean>>;
    setViewConfigPanelMode: Dispatch<SetStateAction<'create' | 'edit'>>;
    setShowCreateViewDialog: Dispatch<SetStateAction<boolean>>;
    setViewDraft: Dispatch<SetStateAction<Partial<ReturnType<typeof buildViewTabs>[number]> | null>>;
    setRefreshKey: Dispatch<SetStateAction<number>>;
    confirmHandler: ReturnType<typeof useConsoleActionRuntime>['confirmHandler'];
    savedViews: Parameters<typeof buildViewTabs>[0]['savedViews'];
    listLayout: ReturnType<typeof useObjectListLayout>;
    views: ReturnType<typeof buildViewTabs>;
    activeViewId: string | undefined;
    baseView: ReturnType<typeof buildViewTabs>[number];
}) {
    const createApp = useRuntimeCreateApp();
    const { language: locale } = useObjectTranslation();
    const { objectPluralLabel, viewLabel: bundleViewLabel } = useObjectLabel();
    const servedViews = useServedViewItems();
    // objectui#12504 — no toolbar control writes the shared view. The sort and
    // the columns are the list's draft (`./listDraftStore.ts`), the widths and
    // the density the reader's layout in this browser (`listLayout`), and
    // the shared view is written only by an explicit save
    // (`handleViewConfigSave`, below). The toolbar-to-view writer that lived
    // here, `persistViewPatch`, retired with the adapter method it was the last
    // caller of. ⛔ Do not bring one back: `ObjectView.overlayPatchOnly.test.ts`
    // pins its absence.

    /*
     * There is deliberately NO `persistViewFilter` here (objectui#4155).
     *
     * The list toolbar's filter panel is the USER's state — it belongs to the
     * session and to the list's draft (`./listDraftStore.ts`),
     * not to the view's stored body. It used to persist: every `onFilterChange` the panel
     * emitted was folded and written to the view overlay, so merely opening the
     * panel and clicking `Add filter` wrote an incomplete `field equals ''`
     * condition into `sys_metadata` — which then REPLACED the source-declared
     * `filter` for every user of that view and emptied the list, unrecoverably
     * from the panel itself.
     *
     * The threshold for writing a view overlay is an EXPLICIT save:
     * `handleViewConfigSave` (the view config panel) and `handleSaveAsView`
     * (`ObjectDataPage`). `ObjectDataPage` already made this choice for the
     * sibling surface — "Deliberately NO onSortChange/onFilterChange
     * persistence hooks: this surface never writes back to any saved view"
     * (#2251) — and this surface was the outlier.
     *
     * `foldFilterGroupToSpecRules` (objectstack#5159) is still the one dialect
     * for those explicit paths — the Studio inspector's `FilterBuilderField`
     * folds through it. What is gone is the automatic write, not the fold.
     */

    /**
     * The view-config panel's edit Save. Resolves whether the draft was staged,
     * so the panel stays dirty, and announces no draft, on anything but `true`
     * (objectui#11583).
     *
     * objectstack#36137 — `saveDraft` is the panel's draft-version guard: the
     * write is pinned to the draft the panel loaded, so a save that would
     * cross another admin's 「Save to this view」 between its draft write and
     * its publish is refused and asked about, never published with it.
     */
    const handleViewConfigSave = useCallback(async (
        draft: Record<string, any>,
        saveDraft?: DraftVersionGuard['save'],
    ): Promise<boolean> => {
        setViewDraft(draft);
        setRefreshKey(k => k + 1);

        // ADR-0034: stage a per-item draft via the metadata seam; an explicit
        // Publish (RuntimeDraftBar) promotes it + records a version.
        const vid = draft.id;
        if (!metadataClient || !vid) {
            console.warn('[ViewConfigPanel] Cannot persist view config: missing metadataClient or viewId.');
            return false;
        }
        try {
            // `dataSource` + `objectName` let the seam drop this object's view
            // cache keys (#4373) — the adapter owns which keys those are.
            const outcome = await persistRuntimeMetadata('view', vid, buildViewConfigSaveBody(objectName, draft), {
                metadataClient,
                dataSource,
                objectName,
            }, saveDraft);
            // `'reloaded'`: the author chose the saved version, and the panel reads it again.
            return outcome === 'saved';
        } catch (err) {
            console.error('[ViewConfigPanel] Failed to persist view config:', err);
            // objectui#11583: a refused save is SAID, as the Create View doors
            // do (objectui#11578), with the door's own message;
            // objectstack#36195: a package's view in the reader's words
            // (`viewSaveRefusalText`).
            toast.error(t('form.saveError'), {
                description: viewSaveRefusalText(err, t),
                classNames: { description: 'whitespace-pre-line' },
            });
            return false;
        }
    }, [metadataClient, dataSource, objectName, t]);

    /**
     * objectstack#35932 — the draft bar's Publish or Discard changed what is
     * stored. The saved views are read again, and the local copy of the draft
     * (`viewDraft`, what a save put on screen) goes once that read has landed,
     * so the list shows what is now stored without first falling back to the
     * read from before. The list stays mounted across a draft save, so this
     * copy is not dropped by anything else.
     */
    const dropViewDraftOnRead = useRef(false);
    const handleDraftBarChange = useCallback(() => {
        dropViewDraftOnRead.current = true;
        setRefreshKey(k => k + 1);
    }, [setRefreshKey]);
    useEffect(() => {
        const readAgain = () => setRefreshKey(k => k + 1);
        stagedViewListeners.add(readAgain);
        return () => {
            stagedViewListeners.delete(readAgain);
        };
    }, [setRefreshKey]);
    useEffect(() => {
        if (!dropViewDraftOnRead.current) return;
        dropViewDraftOnRead.current = false;
        setViewDraft(null);
    }, [savedViews, setViewDraft]);

    /**
     * objectstack#39377 — the design mode's write of a shared view staged
     * under it (`useSharedViewStaging`), run by 「Save」 on the bar: the body
     * is saved and published at once, as 「Save to this view」 was (ruling
     * record 7058616478). It says nothing itself and THROWS, with the reason in
     * the reader's words, when the view is not saved, so the bar lists it as
     * failed and keeps it staged: over a pending draft nothing is written (that
     * draft is never published on its saver's behalf), and a refusal is said
     * with the door's own message (`viewSaveRefusalText`). Once published,
     * the list shows the saved body at once and keeps it until the saved views
     * have been read again ({@link handleDraftBarChange}). objectstack#39372 —
     * the publish is pinned to `source.pin`, the published row read when the
     * view was first staged: what another admin published since is saved with
     * it (ADR-0171 D5), and where both changed the same part nothing is written
     * over theirs and it throws that reason. objectstack#45521 —
     * the body written is `source.body`, the view as its author wrote it with
     * what was changed, and a read-only package's view is written into that
     * package's customization.
     */
    const handleViewCommit = useCallback(async (view: Record<string, any>, source: SharedViewSource, askClash?: AskClash): Promise<void> => {
        const vid = view.id;
        if (!metadataClient || !vid) throw new Error(t('form.saveError'));
        let outcome: SaveAndPublishOutcome;
        try {
            outcome = await saveSharedView(vid, source, {
                metadataClient,
                dataSource,
                objectName,
                askClash,
                cameIn: (edit, saved, refused) => void sayOnAppPage('view', edit, saved, locale, refused),
            }, { noVersion: t('console.objectView.designMode.viewNotWritable') });
        } catch (err) {
            throw Object.assign(new Error(viewSaveRefusalText(err, t)), { cause: err });
        }
        if (outcome === 'pending-draft') {
            throw new Error(t('console.objectView.designMode.viewPendingDraft'));
        }
        if (outcome === 'published-moved') throw new Error(designModeChangedElsewhere(t));
        setViewDraft(view);
        handleDraftBarChange();
        announceStagedViewSaved();
    }, [metadataClient, dataSource, objectName, t, locale, setViewDraft, handleDraftBarChange]);

    /**
     * Create a new view: the Create View dialog's door and the view-config
     * panel's create mode. Resolves whether the view was saved, so the dialog
     * closes only on `true` (objectui#11578).
     */
    const handleViewCreate = useCallback(async (config: Record<string, any>): Promise<boolean> => {
        try {
            let createdId: string | undefined;
            if (metadataClient) {
                // ADR-0005 overlay path — write the full spec under a unique
                // `name` via the metadata customization API instead of into
                // the physical `sys_view` table (whose columns no longer
                // accommodate the spec shape: arrays, nested objects, etc.).
                // The spec comes from the builder "Save as view" also uses
                // (`buildAddViewSpec` → `buildNewViewSpec`, objectui#11581):
                // this door supplies only its default business columns.
                const objectDef = objects?.find?.((o: any) => o.name === objectName);
                const spec = buildAddViewSpec(config, objectDef);
                // ADR-0034: a new view is created as an invisible per-item
                // draft via the metadata seam; an explicit Publish promotes it.
                // The auto-activation below stays here; the canonical ViewItem
                // envelope + qualified-name identity live in the seam.
                //
                // #2767 P1: the qualified name `<object>.<key>` is used as BOTH
                // the URL segment and `body.name`, so the sys_metadata row key,
                // the ViewTabBar tab id, and the body identity all agree and the
                // draft → read → publish loop resolves.
                const env = viewEnvelope(objectName, spec, {
                    name: (config as any)?.name,
                    label: config.label,
                });
                createdId = await createRuntimeMetadata('view', env.name, env, {
                    metadataClient,
                    // #4373: this flow is the second door into the same rows the
                    // adapter caches. Hand it the adapter (the `dataSource` prop
                    // IS the `ObjectStackAdapter`, via `AppContent`'s
                    // `useAdapter()`) so the seam can drop the object's view keys.
                    dataSource,
                    objectName,
                    // objectstack#35624 — saved into the app it was made in.
                    app: createApp,
                });
            }
            setShowViewConfigPanel(false);
            setViewConfigPanelMode('edit');
            setRefreshKey(k => k + 1);
            // Auto-activate the newly created view (Airtable parity), and close
            // the main-path loop (#2767 P4): a fresh view is a DRAFT, invisible
            // to a normal (published-only) read, so navigating there plainly
            // would land on "view not found". Enter draft-preview mode
            // (`?preview=draft`) instead — the DraftPreviewBar then lets the
            // user verify and Publish in one click. If already in preview, the
            // sticky provider keeps the flag, so no suffix is needed.
            if (createdId) {
                const previewSuffix = previewDrafts
                    ? ''
                    : `?${PREVIEW_QUERY_FLAG}=${PREVIEW_QUERY_VALUE}`;
                if (viewId) {
                    navigate(`../${createdId}${previewSuffix}`, { relative: 'path' });
                } else {
                    navigate(`view/${createdId}${previewSuffix}`);
                }
            }
            return true;
        } catch (err) {
            // objectstack#38149 — no package took it: nothing was written.
            if (reportViewNotSaved(err, locale)) return false;
            // objectstack#40125 — the name is taken in its package: nothing was written.
            if (isRuntimeCreateTaken(err) && metadataClient) {
                toast.error(t('form.saveError'), { description: await runtimeCreateTakenText(err, metadataClient, locale) });
                return false;
            }
            console.error('[ViewConfigPanel] Failed to create view:', err);
            // objectui#11578: a refused save is SAID, with the door's own
            // message (the field-anchored issues of a 422, or the refusal's
            // text), and reported to the dialog as unsaved so it stays open.
            toast.error(t('form.saveError'), {
                description: viewSaveRefusalText(err, t),
                classNames: { description: 'whitespace-pre-line' },
            });
            return false;
        }
    }, [dataSource, objectName, objects, navigate, viewId, metadataClient, previewDrafts, t, createApp, locale]);

    /** Real-time draft field update — propagates each toggle/input change immediately */
    const handleViewUpdate = useCallback((field: string, value: any) => {
        setViewDraft(prev => ({
            ...(prev || {}),
            id: baseView?.id,
            [field]: value,
        }));
    }, [baseView?.id]);

    const handleViewChange = (newViewId: string) => {
        // The plugin ObjectView returns the view ID directly via onViewChange
        const matchedView = views.find((v: any) => v.id === newViewId);
        if (!matchedView) return;
        // Auto-close the config panel only when actually switching to a
        // different view. Same-view clicks (e.g., bubbling from the actions
        // dropdown menu item) must not stomp on a freshly-opened panel.
        if (matchedView.id !== activeViewId) {
            setShowViewConfigPanel(false);
        }
        if (viewId) {
             navigate(`../${matchedView.id}`, { relative: "path" });
        } else {
             navigate(`view/${matchedView.id}`);
        }
    };

    // ViewSwitcher callbacks — wired to both PluginObjectView instances
    const handleCreateView = useCallback(() => {
        setShowCreateViewDialog(true);
    }, []);

    const handleViewAction = useCallback((actionType: string, viewType: string) => {
        if (actionType === 'settings') {
            // `type` is optional on a view entry until the grid-like default
            // pass fills it in, so the predicate must tolerate its absence.
            const matchedView = views.find((v: { id: string; type?: string }) => v.type === viewType);
            if (matchedView) handleViewChange(matchedView.id);
            setViewConfigPanelMode('edit');
            setShowViewConfigPanel(true);
        }
    }, [views, handleViewChange]);

    // ─── ViewTabBar CRUD callbacks (Phase 2) ────────────────────────────
    /** Returns true if the view is backed by a sys_view record (mutable). */
    const isSavedView = useCallback((vid: string) => {
        return isSavedViewId(savedViews, vid);
    }, [savedViews]);

    const renaming = useRef<string | null>(null);
    const handleRenameView = useCallback(async (vid: string, newName: string) => {
        if (!isSavedView(vid)) {
            toast.error(t('console.objectView.cannotEditMetaView'));
            return;
        }
        // View settings commits a name on Enter and again as its box loses the
        // focus: the second, sent beside the first, was refused for its draft.
        const asked = JSON.stringify([vid, newName]);
        if (renaming.current === asked) return;
        renaming.current = asked;
        try {
            // objectstack#47973 — a package that can be written may store a
            // translation of the name, which readers are served ahead of it.
            const saved = savedViews.find((sv) => viewRowId(sv) === vid) as { _packageId?: unknown } | undefined;
            const packageId = typeof saved?._packageId === 'string' ? saved._packageId : undefined;
            const held =
                metadataClient && packageId && objectName && (await fetchListedPackageSummaries()).get(packageId)?.writable
                    ? await (await import('./ownItemTexts.js')).renameOfHeld(
                        metadataClient,
                        { type: 'view', name: vid, packageId, language: locale, doc: { object: objectName } },
                        { pendingDraft: t('designMode.menu.translationPendingDraft') },
                    )
                    : null;
            // The view's own draft would take the new name while its translation went live.
            if (held?.ownToo && (await metadataClient.getDraft('view', vid, { packageId }))) {
                throw new Error(t('console.objectView.designMode.viewPendingDraft'));
            }
            // The translation first: refused, it leaves the view's own name as it was.
            await held?.translate(newName);
            // Metadata overlay path — `vid` is the view's `name` field.
            if (held?.ownToo !== false && typeof (dataSource as any)?.updateView === 'function') {
                await (dataSource as any).updateView(objectName, vid, { label: newName });
            }
            if (held) (dataSource as any)?.invalidateViewKeys?.(objectName, vid);
            setRefreshKey(k => k + 1);
        } catch (err) {
            console.error('[ViewTabBar] Failed to rename view:', err);
            // objectui#12417: a refused rename is said with the door's own
            // message, through the channel objectui#11583 gave the view saves
            // and objectui#12398 gave Delete view.
            toast.error(t('objectViewActions.renameFailed'), {
                description: viewSaveRefusalText(err, t),
                classNames: { description: 'whitespace-pre-line' },
            });
        } finally {
            if (renaming.current === asked) renaming.current = null;
        }
    }, [dataSource, objectName, isSavedView, savedViews, metadataClient, locale, t]);

    const handleDeleteView = useCallback(async (vid: string) => {
        if (!dataSource) return;
        if (!isSavedView(vid)) {
            toast.error(t('console.objectView.cannotDeleteMetaView'));
            return;
        }
        const objectDef = objects?.find?.((o: any) => o.name === objectName);
        // A view is named in the question as the switcher and Manage views name it.
        const nameOf = (view: ReturnType<typeof buildViewTabs>[number]): string =>
            !objectDef || (view.id === ALL_RECORDS_VIEW_ID && !view.label)
                ? String(view.label || t('console.objectView.allRecords'))
                : viewTabLabel(view, objectDef.name, servedViews, bundleViewLabel, servedObjectPluralLabel(objectDef, locale, objectPluralLabel), locale);
        const targetView = views.find((v: any) => v.id === vid);
        const viewLabel = targetView ? nameOf(targetView) : vid;
        // The view everyone's list opens on: the question says so, and names
        // the one it opens on once this one is gone.
        const isOpenedByDefault = listOpensOnView({ objectDef, savedViews, views }).id === vid;
        const confirmed = await confirmHandler(
            isOpenedByDefault
                ? t('console.objectView.deleteDefaultViewConfirm', {
                    name: viewLabel,
                    next: nameOf(listOpensOnView({ objectDef, savedViews, views, without: vid })),
                })
                : t('console.objectView.deleteViewConfirm', { name: viewLabel }),
            {
                title: t('console.objectView.deleteViewTitle'),
                confirmText: t('console.objectView.delete'),
                cancelText: t('console.objectView.cancel'),
            },
        );
        if (!confirmed) return;
        try {
            if (typeof (dataSource as any)?.deleteView === 'function') {
                await (dataSource as any).deleteView(objectName, vid);
            }
            // If we deleted the active view, fall back to the first remaining view.
            if (vid === activeViewId) {
                const fallback = views.find((v: any) => v.id !== vid);
                if (fallback) navigate(viewId ? `../${fallback.id}` : `view/${fallback.id}`, viewId ? { relative: 'path' } : undefined);
            }
            setRefreshKey(k => k + 1);
        } catch (err) {
            console.error('[ViewTabBar] Failed to delete view:', err);
            // objectui#12398: a refused delete is said with the door's own
            // message, through the channel objectui#11583 gave the view saves
            // (a 409 for a view two packages hold names its remedy there).
            toast.error(t('objectViewActions.deleteFailed'), {
                description: formatMetadataError(err),
                classNames: { description: 'whitespace-pre-line' },
            });
        }
    }, [dataSource, objects, objectName, savedViews, isSavedView, activeViewId, views, viewId, navigate, t, locale, servedViews, bundleViewLabel, objectPluralLabel, confirmHandler]);

    /**
     * objectstack#36011 — "Restore factory version" on a customized view of a
     * read-only package (`ViewTabItem.customized`): after one confirm saying
     * every user of the view sees the factory version again, the override
     * the package's customization holds is removed
     * (`restoreFactoryView`), and the views are read again. A refusal is
     * said with the door's own message.
     */
    const handleRestoreFactoryView = useCallback(async (vid: string) => {
        if (!dataSource || !objectName) return;
        if (typeof (dataSource as any)?.restoreFactoryView !== 'function') return;
        const targetView = views.find((v: any) => v.id === vid);
        const viewLabel = targetView?.label || vid;
        const confirmed = await confirmHandler(
            t('console.objectView.restoreFactoryConfirm', { name: viewLabel }),
            {
                title: t('console.objectView.restoreFactoryTitle'),
                confirmText: t('console.objectView.restoreFactory'),
                cancelText: t('console.objectView.cancel'),
            },
        );
        if (!confirmed) return;
        try {
            await (dataSource as any).restoreFactoryView(objectName, vid);
            setRefreshKey(k => k + 1);
            toast.success(t('console.objectView.restoreFactoryDone', { name: viewLabel }));
        } catch (err) {
            console.error('[ManageViews] Failed to restore the factory view:', err);
            toast.error(t('objectViewActions.restoreFactoryFailed'), {
                description: formatMetadataError(err),
                classNames: { description: 'whitespace-pre-line' },
            });
        }
    }, [dataSource, objectName, views, t, confirmHandler, setRefreshKey]);

    const handlePinView = useCallback(async (vid: string, pinned: boolean) => {
        if (!dataSource) return;
        if (!isSavedView(vid)) {
            toast.error(t('console.objectView.cannotEditMetaView'));
            return;
        }
        try {
            if (typeof (dataSource as any)?.updateView === 'function') {
                await (dataSource as any).updateView(objectName, vid, { isPinned: pinned });
            }
            setRefreshKey(k => k + 1);
        } catch (err) {
            console.error('[ViewTabBar] Failed to pin view:', err);
            // objectui#11583: a refused pin is said, with the door's message.
            toast.error(t('form.saveError'), {
                description: viewSaveRefusalText(err, t),
                classNames: { description: 'whitespace-pre-line' },
            });
        }
    }, [dataSource, objectName, isSavedView, t]);

    const handleSetDefaultView = useCallback(async (vid: string) => {
        // `objectName` is narrowed here for the same reason the override effect
        // above narrows it: the adapter keys its cache invalidation on a real
        // object name, so passing `undefined` through would write to the server
        // and then fail to invalidate what it just changed.
        if (!dataSource || !objectName) return;
        if (!isSavedView(vid)) {
            toast.error(t('console.objectView.cannotEditMetaView'));
            return;
        }
        try {
            // Clear `isDefault` on every other saved view, then set this one,
            // ONE WRITE AT A TIME, in the list's order (the clears first, the
            // set last). The first refusal stops the run, so a clear the server
            // refuses never leaves the new default applied beside the old one:
            // the click ends with exactly one default, or with this view not
            // made the default and the refusal said below. Fired together, a
            // refused clear of a shipped default still let the set land, and the
            // object had two defaults.
            if (typeof (dataSource as any)?.updateView !== 'function') return;
            for (const step of setDefaultViewPatches(savedViews, vid)) {
                await Promise.all(dispatchViewPatches(dataSource, objectName, [step]));
            }
            setRefreshKey(k => k + 1);
        } catch (err) {
            console.error('[ViewTabBar] Failed to set default view:', err);
            // objectui#11583: said like its siblings, with the door's message.
            toast.error(t('form.saveError'), {
                description: viewSaveRefusalText(err, t),
                classNames: { description: 'whitespace-pre-line' },
            });
        }
    }, [dataSource, objectName, savedViews, isSavedView, t]);

    /**
     * A drag in Manage Views reorders the tabs FOR THIS READER, in this
     * browser (`listLayout`, `./listLayoutStore.ts`). Nothing here writes
     * `/meta/view` or any other server row: the authored order — the declared
     * sequence, then a stored `sortOrder` — stays every user's default, and
     * the view editor is where an author changes it.
     */
    const setViewOrder = listLayout.setViewOrder;
    const handleReorderViews = useCallback((orderedIds: string[]) => {
        setViewOrder(orderedIds);
    }, [setViewOrder]);

    const handleConfigView = useCallback((vid: string) => {
        // System (metadata-defined) views are read-only — opening the
        // ViewConfigPanel against one would let the user save changes that
        // never persist.
        if (!isSavedView(vid)) {
            toast.error(t('console.objectView.cannotEditMetaView'));
            return;
        }
        if (vid !== activeViewId) handleViewChange(vid);
        setViewConfigPanelMode('edit');
        setShowViewConfigPanel(true);
    }, [activeViewId, handleViewChange, isSavedView, t]);

    const handleAddView = useCallback(() => {
        setShowCreateViewDialog(true);
    }, []);

    return {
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
        // objectstack#38149 — the package ask a view create opens; the component renders it.
        packageAskDialog: createApp.askDialog,
    };
}

/**
 * Does a view open narrowed or ordered by itself: a filter or a sort of its
 * own, or a quick filter its author turned on. The create card offers 「Include
 * the current filters and sort」 for these as for the reader's unsaved ones,
 * since the new view starts from the open one (objectstack#42846).
 */
export function viewHoldsConditions(view: Record<string, any> | undefined): boolean {
    return [view?.filter, view?.sort].some((rules) => Array.isArray(rules) && rules.length > 0)
        || withoutUserFilterDefaults(view?.userFilters) !== view?.userFilters;
}

/** A view without what {@link viewHoldsConditions} asks about: what a new view starts from when they are not included. */
function withoutViewConditions(view: Record<string, any>): Record<string, any> {
    const { filter: _filter, sort: _sort, ...rest } = view;
    return { ...rest, userFilters: withoutUserFilterDefaults(view.userFilters) };
}

/**
 * The switcher's in-place create (the create card's `onCreate`): build the new
 * view's body from the open view ({@link buildInPlaceViewConfig}), then
 *
 * - `personal` — save it as one of the reader's own views (`sys_personal_view`)
 *   and open it;
 * - `shared` — hand it to the add-view door (`createShared`, the view-config
 *   panel's create: an invisible draft opened in draft preview, published
 *   explicitly), under the machine key the card generated. The draft and
 *   publish rules are that door's, unchanged.
 *
 * Resolves `true` once the view exists; on a refusal it says why (a toast with
 * the door's own words) and resolves `false`, so the card keeps its input.
 */
export function useCreateViewInPlace({
    objectName,
    activeView,
    readListState,
    savePersonal,
    openPersonal,
    createShared,
    clearSourceListState,
    t,
}: {
    objectName: string;
    /** The open view, the new view's starting point. */
    activeView: Record<string, any> | undefined;
    /** The list on screen, read at create time (the address's toolbar state, the panel, the reader's state). */
    readListState: () => PersonalViewListState;
    /** Save one of the reader's own views; resolves its id. */
    savePersonal: (label: string, config: Record<string, unknown>) => Promise<string>;
    /** Open one of the reader's own views by id. */
    openPersonal: (id: string) => void;
    /** The add-view door for a shared view (`handleViewCreate`). */
    createShared: (config: Record<string, any>) => Promise<boolean>;
    /**
     * Clear the reader's temporary list state on the view the new one came
     * from, once a personal view took it over (as Save as my view does,
     * objectstack#30073): that view then opens as its own again.
     */
    clearSourceListState?: (viewId: string) => void;
    t: ReturnType<typeof useObjectTranslation>['t'];
}) {
    return useCallback(async ({ config, scope, includeCurrent, requiredPermissions }: InPlaceViewRequest): Promise<boolean> => {
        const { type, label, name } = config;
        const block = config[type];
        const listState = readListState();
        const built = buildInPlaceViewConfig(
            objectName,
            includeCurrent ? activeView ?? {} : withoutViewConditions(activeView ?? {}),
            { type, ...(block && typeof block === 'object' ? { block } : {}) },
            includeCurrent ? listState : { preference: listState.preference },
        );
        if (!built.ok) {
            toast.error(t('form.saveError'), { description: t(FILTER_FOLD_REFUSAL_KEYS[built.reason]) });
            return false;
        }
        if (scope === 'shared') {
            // The body's own identity is the open view's; the new view's is
            // the name and key the card gave it.
            const body: Record<string, unknown> = { ...built.config, type, label, name };
            delete body.id;
            // objectstack#34908 — the card's 「Who sees this view」, when it
            // offered one, decides the gate: the open view's own gate (copied
            // over with its other keys) is replaced, and an empty pick is no
            // gate, so no key is written.
            if (requiredPermissions) {
                delete body.requiredPermissions;
                if (requiredPermissions.length > 0) body.requiredPermissions = [...requiredPermissions];
            }
            return createShared(body);
        }
        try {
            const id = await savePersonal(label, built.config);
            if (includeCurrent && activeView?.id) clearSourceListState?.(String(activeView.id));
            openPersonal(id);
            return true;
        } catch (err) {
            console.error('[ObjectView] Failed to create a personal view:', err);
            toast.error(t('form.saveError'), {
                description: viewSaveRefusalText(err, t),
                classNames: { description: 'whitespace-pre-line' },
            });
            return false;
        }
    }, [objectName, activeView, readListState, savePersonal, openPersonal, createShared, clearSourceListState, t]);
}
