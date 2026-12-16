// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#36409 — who may create a shared view from a list's view dropdown,
 * and the act that creates one.
 *
 * The rule (the maintainer's): only an administrator makes a view everyone
 * sees. A shared view is `view` metadata, written through `PUT /meta/view/:name`,
 * which the server refuses any caller without `manage_metadata`; one of the
 * reader's own views is a `sys_personal_view` row (`./personalViews.ts`). So:
 *
 * - **who** ({@link mayManageViews}): an administrator whose session holds the
 *   capability that door asks. An organization administrator without it is not
 *   offered a Shared choice the server would answer `403`. objectstack#36448:
 *   the same answer gates every entry that leads to a `view` metadata write —
 *   Manage views, the view settings panel and Create View;
 * - **Create, shared** ({@link UseViewSharing.createShared}), from the add-view
 *   card: the new view is saved and published in one act
 *   (`saveAndPublishRuntimeMetadata`, the maintainer's 「保存即生效」), so
 *   everyone sees it on their next read; a refused save publishes nothing.
 *
 * Sharing or unsharing an existing view is not offered (the maintainer: not
 * now).
 */

import { useCallback, useRef } from 'react';
import { toast } from 'sonner';
import { useObjectTranslation } from '@object-ui/i18n';
import { buildAddViewSpec } from './objectViewTabs.js';
import { saveAndPublishRuntimeMetadata, unwrapDraftBody, viewEnvelope } from './runtime-metadata-persistence.js';
import { isRuntimeCreateTaken, runtimeCreateTakenText } from './runtimeCreateTaken.js';
import { designModeItemKey, useDesignModeActive, useDesignModeChange, useDesignModeRefusal } from '../layout/designMode.js';
import { reportViewNotSaved } from './objectViewViewCrud.js';
import type { RuntimeCreateApp, RuntimePersistCtx } from './runtime-metadata-persistence.js';
import { viewSaveRefusalText } from './viewSaveRefusal.js';
import { publishedPinAt } from './inPlacePublishPin.js';
import { type DraftPin, loadDraftPinSchemas } from './metadata-admin/draftVersionGuard.js';

type TFn = ReturnType<typeof useObjectTranslation>['t'];

/**
 * May this reader share and manage the object's views? An administrator
 * (`useWorkspaceAdminStatus`) whose session holds `manage_metadata`
 * (`useCanAuthorMetadata`, the capability every `view` metadata write door
 * asks). The server refuses every other caller regardless; this is the
 * presentational half, the ONE answer the list page reads for a Shared
 * choice, Manage views, the view settings panel, Create View and the saved
 * view's rename and save in place (objectstack#36448), so an organization
 * administrator without the capability is offered none of them.
 */
export function mayManageViews(isAdmin: boolean, canAuthorMetadata: boolean): boolean {
    return isAdmin && canAuthorMetadata;
}

export interface UseViewSharing {
    /** The add-view card's door for a shared view; resolves whether it was created. */
    createShared: (config: Record<string, any>) => Promise<boolean>;
}

export function useViewSharing({
    objectName,
    objectDef,
    metadataClient,
    dataSource,
    app,
    routeViewId,
    navigate,
    refresh,
    t,
}: {
    objectName: string;
    objectDef: unknown;
    metadataClient: RuntimePersistCtx['metadataClient'];
    dataSource: any;
    /** The app the list is in, so a new shared view is saved into its package. */
    app: RuntimeCreateApp;
    /** The route's view segment, when the address names one. */
    routeViewId: string | undefined;
    navigate: (to: string, options?: { relative?: 'path' }) => void;
    /** Read the saved views again. */
    refresh: () => void;
    t: TFn;
}): UseViewSharing {
    const { language } = useObjectTranslation();
    const openView = useCallback((id: string) => {
        if (routeViewId) navigate(`../${id}`, { relative: 'path' });
        else navigate(`view/${id}`);
    }, [routeViewId, navigate]);

    /** Save and publish a new shared view; `false` when nothing was written. */
    const publishNew = useCallback(async (name: string, env: Record<string, unknown>): Promise<boolean> => {
        const outcome = await saveAndPublishRuntimeMetadata('view', name, env, {
            metadataClient, dataSource, objectName, app,
            // objectstack#40125 — a new view: a name its package holds is refused, never published over.
            createOnly: true,
        });
        if (outcome === 'pending-draft') {
            toast.error(t('form.saveError'), {
                description: t('view.switcher.shareNameTaken', {
                    defaultValue: 'An unpublished draft already uses this view’s name, so nothing was shared. Give the view another name and try again.',
                }),
            });
            return false;
        }
        return true;
    }, [metadataClient, dataSource, objectName, app, t]);

    const createShared = useCallback(async (config: Record<string, any>): Promise<boolean> => {
        if (!metadataClient) return false;
        try {
            const spec = buildAddViewSpec(config, objectDef);
            const env = viewEnvelope(objectName, spec, { name: config?.name, label: config.label });
            if (!(await publishNew(env.name, env as unknown as Record<string, unknown>))) return false;
            refresh();
            openView(env.name);
            return true;
        } catch (err) {
            // objectstack#38149 — no package took it: nothing was written.
            if (reportViewNotSaved(err, language)) return false;
            // objectstack#40125 — the name is taken in its package: nothing was written.
            if (isRuntimeCreateTaken(err)) {
                toast.error(t('form.saveError'), { description: await runtimeCreateTakenText(err, metadataClient, language) });
                return false;
            }
            console.error('[ObjectView] Failed to create a shared view:', err);
            toast.error(t('form.saveError'), {
                description: viewSaveRefusalText(err, t),
                classNames: { description: 'whitespace-pre-line' },
            });
            return false;
        }
    }, [metadataClient, objectDef, objectName, publishNew, refresh, openView, t, language]);

    return { createShared };
}

/**
 * objectstack#39377 — the key the design mode stages a list's shared view
 * under: the whole item, `view/OBJECT.KEY` (`designModeItemKey`), the
 * spelling the menu's `references` name a view by (`menuTargets`: a view is
 * named `OBJECT.KEY`). `null` for a view that is not a shared view the mode
 * can hold (none open, one of the reader's own views, a view built in).
 */
export function sharedViewItemKey(objectName: string, viewId: string | null | undefined): string | null {
    if (!viewId) return null;
    return designModeItemKey('view', viewId.includes('.') ? viewId : `${objectName}.${viewId}`);
}

/** The sentences a shared view refused under the mode is said with. */
export interface SharedViewRefusalTexts {
    /** The view's package is read-only. */
    readonly notWritable: string;
    /** A draft of the view is pending (in Studio). */
    readonly pendingDraft: string;
}

/**
 * objectstack#39377 — whether the open shared view may be changed under the
 * design mode, asked when it is selected (the epic's invariant 3), and the
 * act that stages a change to it. A shared view's STRUCTURE (its type, the
 * columns and their order, its grouping, a board's lanes and cards, its
 * default filter and sort) is the mode's: what the view settings and the
 * list's 「Update view」 change is staged here, under {@link sharedViewItemKey},
 * and 「Save」 on the bar commits it. What is the reader's own (column widths,
 * an ad-hoc filter or sort, what is collapsed) is never staged.
 *
 * Refused at selection, never at 「Save」 alone: a view whose package is
 * read-only, and a view with a pending draft (that draft is never published
 * on its saver's behalf, ruling record 7058616478). While the package list is
 * unread, the view is `checking`, and nothing is offered. Outside the mode, or
 * for a view the reader may not change (`mayChange`), nothing is selected.
 *
 * objectstack#39372 — the selection's check also reads the view's published
 * row (`layered`, at the address its commit publishes to), and the commit is
 * handed the pin read when the view was first staged: when another admin
 * published the view since, its publish is refused, nothing is written over
 * theirs, and it stays staged.
 */
export interface SharedViewStaging {
    /** The mode is on and the open view is a shared view the reader may change through it. */
    readonly selected: boolean;
    /** It may be staged now: selected, checked and not refused. */
    readonly stageable: boolean;
    /** Why it may not be (shown where the view's settings are), or `null`. */
    readonly reason: string | null;
    /** Stage `view`, the whole view body, for the bar's 「Save」; `label` names it in the save's result list. */
    readonly stage: (view: Record<string, any>, label: string) => void;
}

/**
 * objectstack#39372 — the published-row pin each staged shared view was
 * first staged over, keyed by the staged value itself (the mode holds it,
 * so it outlives the list page that staged it).
 */
const STAGED_VIEW_PINS = new WeakMap<object, DraftPin | null>();

export function useSharedViewStaging({
    itemKey,
    viewId,
    mayChange,
    packageSaveRead,
    metadataClient,
    commit,
    texts,
}: {
    /** {@link sharedViewItemKey} of the open view. */
    itemKey: string | null;
    viewId: string | undefined;
    /** The reader may change the open shared view (an admin with metadata authoring, a stored shared view). */
    mayChange: boolean;
    /** Whether the view's package takes saves (`usePackageSaveRead`). */
    packageSaveRead: 'unread' | 'refuses' | 'takes';
    metadataClient:
        | {
              getDraft?: (type: string, name: string) => Promise<unknown>;
              layered?: (type: string, name: string, options?: { packageId?: string }) => Promise<unknown>;
          }
        | null
        | undefined;
    /**
     * The write 「Save」 makes: save and publish the view, its publish pinned
     * to `publishPin` (the published row read when it was first staged,
     * objectstack#39372; `null`, unpinned); throws, with the reason, when it
     * is not saved.
     */
    commit: (view: Record<string, any>, publishPin: DraftPin | null) => Promise<void>;
    texts: SharedViewRefusalTexts;
}): SharedViewStaging {
    const item = mayChange && itemKey && viewId ? itemKey : null;
    const pendingDraft = texts.pendingDraft;
    // objectstack#39372 — the published row the selection read, for the first stage of the view.
    const selectionPin = useRef<{ item: string; pin: DraftPin | null } | null>(null);
    const check = useCallback(async (): Promise<string | null> => {
        if (!viewId || typeof metadataClient?.getDraft !== 'function') return null;
        const [draft, layers] = await Promise.all([
            metadataClient.getDraft('view', viewId),
            typeof metadataClient.layered === 'function' ? metadataClient.layered('view', viewId).catch(() => undefined) : undefined,
        ]);
        if (item) selectionPin.current = { item, pin: layers === undefined ? null : publishedPinAt(await loadDraftPinSchemas(), layers) };
        return unwrapDraftBody(draft) ? pendingDraft : null;
    }, [metadataClient, viewId, pendingDraft, item]);
    const refusal = useDesignModeRefusal(item, check);
    const change = useDesignModeChange<Record<string, any>>(itemKey ?? '');
    const changeStage = change.stage;
    const staged = change.value;
    const selected = useDesignModeActive() && item !== null;
    const reason = !selected ? null : packageSaveRead === 'refuses' ? texts.notWritable : refusal.reason;
    const stageable = selected && packageSaveRead === 'takes' && !refusal.checking && reason === null;
    const stage = useCallback((view: Record<string, any>, label: string) => {
        if (!stageable) return;
        // The pin of the view's first stage travels with every later one.
        const pin = staged && STAGED_VIEW_PINS.has(staged)
            ? STAGED_VIEW_PINS.get(staged) ?? null
            : selectionPin.current?.item === item ? selectionPin.current.pin : null;
        STAGED_VIEW_PINS.set(view, pin);
        changeStage(view, (value) => commit(value, pin), { label });
    }, [stageable, changeStage, commit, staged, item]);
    return { selected, stageable, reason, stage };
}

