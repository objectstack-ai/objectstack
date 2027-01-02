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

import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useObjectTranslation } from '@object-ui/i18n';
import { ALL_RECORDS_VIEW_ID, buildAddViewSpec } from './objectViewTabs.js';
import { saveAndPublishRuntimeMetadata, unwrapDraftBody, viewEnvelope } from './runtime-metadata-persistence.js';
import { isRuntimeCreateTaken, runtimeCreateTakenText } from './runtimeCreateTaken.js';
import { designModeItemKey, useDesignMode, useDesignModeActive, useDesignModeChange, useDesignModeRefusal } from '../layout/designMode.js';
import { objectChangeKey } from '../layout/designModeObjectChange.js';
import { announceStagedViewSaved, reportViewNotSaved } from './objectViewViewCrud.js';
import type { RuntimeCreateApp, RuntimePersistCtx } from './runtime-metadata-persistence.js';
import { viewSaveRefusalText } from './viewSaveRefusal.js';
import { publishedPinAt } from './inPlacePublishPin.js';
import type { AskClash } from './metadata-admin/liveMerge.js';
import { loadDraftPinSchemas } from './metadata-admin/draftVersionGuard.js';
import { openItemInPlace, type InPlaceItemReader, type InPlaceItemRefusal } from './inPlaceItemOpening.js';
import { sameStoredView, sharedViewBody, type SharedViewSource } from './sharedViewInPlaceEdit.js';
import { authoredBuffer, type AuthoredLayers } from '@object-ui/data-objectstack';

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

/**
 * objectstack#46825 — whether the open view's field lists are read from the
 * object's definition, as Studio reads them, and not from the reader's
 * permission answer: a SHARED view is being designed, so who edits it may
 * place a field that they may not read themselves. It takes the mode on, a
 * reader who may change shared views, and a key the open view is staged under:
 * a stored shared view's ({@link sharedViewItemKey}) or the generated list's.
 * One of the reader's own views has neither key, so it follows the permission
 * answer with the mode on as well.
 */
export function designsSharedView({ designModeActive, mayManage, itemKey }: {
    designModeActive: boolean;
    mayManage: boolean;
    /** The key the open view is staged under as a shared one, or `null`. */
    itemKey: string | null;
}): boolean {
    return designModeActive && mayManage && itemKey !== null;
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
    /** The view's package is read-only, and it has no customization this reader may write. */
    readonly notWritable: string;
    /** A draft of the view is pending (in Studio). */
    readonly pendingDraft: string;
    /** The view as its author wrote it could not be read. */
    readonly unreadable: string;
}

/** Why an installed app's shared view cannot be changed here, in the sentences above. */
function installedViewRefusal(refused: InPlaceItemRefusal, texts: SharedViewRefusalTexts): string {
    if (refused.reason === 'pending-draft') return texts.pendingDraft;
    // The package list that could not be read says nothing about the package.
    if (refused.reason === 'load-failed' || refused.reason === 'unserved' || refused.reason === 'no-package') return texts.unreadable;
    return texts.notWritable;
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
 * objectstack#45521 — a view of an installed (read-only) package is changed
 * the same way, and its commit goes to that package's customization
 * (`openItemInPlace` answers where, as for a report); the package itself is
 * never written. What is stored is the view as its author wrote it with the
 * parts the edit changed (`sharedViewBody`), never the translated view on
 * screen.
 *
 * Refused at selection, never at 「Save」 alone: a view of a read-only package
 * whose customization this reader may not write, a view whose stored body
 * could not be read (the translated view on screen is never stored in its
 * place), and a view with a pending draft (that draft is never published on
 * its saver's behalf, ruling record 7058616478). While the package list is
 * unread, the view is `checking`, and nothing is offered. Outside the mode, or
 * for a view the reader may not change (`mayChange`), nothing is selected.
 *
 * objectstack#39372 — the selection's check also reads the view's published
 * row (`layered`, at the address its commit publishes to), and the commit is
 * handed the pin read when the view was first staged: when another admin
 * published the view since, its publish is refused, nothing is written over
 * theirs, and it stays staged. The check is made again when the list reads
 * another stored view than the one it was made on (`storedKey`: a restore of
 * the factory view, a publish from elsewhere), unless a change is staged,
 * whose pin is what says that somebody else changed the view.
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
 * What each staged shared view is stored over ({@link SharedViewSource}: the
 * published-row pin of its first stage, objectstack#39372, and the stored
 * view with the changes so far), keyed by the staged value itself (the mode
 * holds it, so it outlives the list page that staged it).
 */
const STAGED_VIEW_SOURCES = new WeakMap<object, SharedViewSource>();

export function useSharedViewStaging({
    itemKey,
    viewId,
    storedKey,
    objectName,
    shown,
    mayChange,
    packageId,
    packageSaveRead,
    walled,
    metadataClient,
    commit,
    texts,
}: {
    /** {@link sharedViewItemKey} of the open view. */
    itemKey: string | null;
    viewId: string | undefined;
    /** The content of the stored row the list reads the open view from, as text. */
    storedKey: string;
    objectName: string;
    /** The open view as it is on screen, what is staged for it included: what an edit is compared with. */
    shown: Record<string, any> | undefined;
    /** The reader may change the open shared view (an admin with metadata authoring, a stored shared view). */
    mayChange: boolean;
    /** The package the view is served from. */
    packageId: string | null;
    /** Whether the view's package takes saves (`usePackageSaveRead`). */
    packageSaveRead: 'unread' | 'refuses' | 'takes';
    /** The door that makes an installed package's customization refuses this caller (`useCustomizeDoorWalled`). */
    walled: boolean;
    metadataClient: Partial<InPlaceItemReader> | null | undefined;
    /**
     * The write 「Save」 makes: save and publish the view over `source` (the
     * published row read when it was first staged, objectstack#39372, the body
     * to store and where); throws, with the reason, when it is not saved.
     */
    commit: (view: Record<string, any>, source: SharedViewSource, askClash: AskClash) => Promise<void>;
    texts: SharedViewRefusalTexts;
}): SharedViewStaging {
    const item = mayChange && itemKey && viewId ? itemKey : null;
    // A commit that landed is read again: the next change is made over it.
    const [generation, setGeneration] = useState(0);
    const change = useDesignModeChange<Record<string, any>>(itemKey ?? '');
    const staged = change.value;
    // So is another stored view than the one the check was made on, once
    // nothing is staged over that one.
    const [checkedKey, setCheckedKey] = useState(storedKey);
    if (checkedKey !== storedKey && !staged) setCheckedKey(storedKey);
    const asked = item && packageSaveRead !== 'unread' ? `${item}#${packageId}#${walled}#${generation}#${checkedKey}` : null;
    // What the selection read, for the first stage of the view. An answer that
    // lands after another view was selected is dropped.
    const [opened, setOpened] = useState<{ asked: string; source: SharedViewSource } | null>(null);
    const askedRef = useRef(asked);
    useLayoutEffect(() => {
        askedRef.current = asked;
    });
    const read = opened?.asked === asked ? opened?.source : undefined;
    const check = async (): Promise<string | null> => {
        if (!asked || !viewId || typeof metadataClient?.getDraft !== 'function') return null;
        const hold = (source: SharedViewSource) => {
            if (askedRef.current === asked) setOpened({ asked, source });
        };
        if (packageSaveRead === 'refuses') {
            if (typeof metadataClient.layered !== 'function') return texts.notWritable;
            const answer = await openItemInPlace('view', viewId, packageId, metadataClient as InPlaceItemReader, { walled });
            if (answer.kind === 'refused') return installedViewRefusal(answer, texts);
            hold({ pin: answer.publishPin, stored: answer.body, body: answer.body, target: answer.target });
            return null;
        }
        let draft: unknown;
        let layers: unknown;
        let schemas: Awaited<ReturnType<typeof loadDraftPinSchemas>>;
        try {
            [draft, layers, schemas] = await Promise.all([
                metadataClient.getDraft('view', viewId),
                typeof metadataClient.layered === 'function' ? metadataClient.layered('view', viewId) : null,
                loadDraftPinSchemas(),
            ]);
        } catch {
            return texts.unreadable;
        }
        if (unwrapDraftBody(draft)) return texts.pendingDraft;
        const authored = authoredBuffer('view', layers as AuthoredLayers, null);
        if (authored.kind === 'unserved' || Object.keys(authored.body).length === 0) return texts.unreadable;
        const stored = authored.body as Record<string, unknown>;
        hold({ pin: publishedPinAt(schemas, layers), stored, body: stored });
        return null;
    };
    const refusal = useDesignModeRefusal(asked, check);
    const { stage: changeStage, unstage } = change;
    const saving = useDesignMode()?.saving ?? false;
    const selected = useDesignModeActive() && item !== null;
    const reason = selected && asked ? refusal.reason : null;
    // A view is written over what the selection read, or not at all.
    const stageable = selected && asked !== null && !refusal.checking && reason === null && read !== undefined;
    const stage = useCallback((view: Record<string, any>, label: string) => {
        if (!stageable) return;
        // The source of the view's first stage travels with every later one.
        const over = (staged && STAGED_VIEW_SOURCES.get(staged)) ?? read;
        if (!over) return;
        const source = { ...over, body: sharedViewBody(objectName, over.body, shown ?? {}, view) };
        // Changed back to what is stored: there is nothing to save, unless a
        // save is already on its way with what is staged.
        if (!saving && sameStoredView(source.body, over.stored)) {
            unstage();
            return;
        }
        STAGED_VIEW_SOURCES.set(view, source);
        changeStage(view, async (value, askClash) => {
            await commit(value, source, askClash);
            setGeneration((n) => n + 1);
        }, {
            label,
            // objectstack#45521 — a view may show a field created with it: the
            // object is sent first, so a field that is refused leaves no column.
            references: [objectChangeKey(objectName)],
        });
    }, [stageable, changeStage, unstage, saving, commit, staged, read, objectName, shown]);
    return { selected, stageable, reason, stage };
}

/**
 * objectstack#45521 — the generated 「All records」 list, changed under the
 * design mode. Nothing stores it, so its first change creates it: a shared
 * view under the list's own key ({@link builtInListName}), with the columns
 * it draws and the change, which takes the generated list's place for
 * everyone. A view of that name made meanwhile is refused, never written over.
 */
export function useBuiltInListStaging({ itemKey, objectDef, persist, t }: {
    /** The key it is staged under; `null` when the open list is stored, or this reader may not keep it. */
    itemKey: string | null;
    objectDef: Record<string, any>;
    persist: Omit<RuntimePersistCtx, 'metadataClient'> & { metadataClient: RuntimePersistCtx['metadataClient'] | null | undefined };
    t: TFn;
}): SharedViewStaging {
    const { language } = useObjectTranslation();
    const { stage: changeStage } = useDesignModeChange<Record<string, any>>(itemKey ?? '');
    const selected = useDesignModeActive() && itemKey !== null && !!persist.metadataClient;
    const commit = async (view: Record<string, any>) => {
        const { metadataClient } = persist;
        if (!metadataClient) throw new Error(t('form.saveError'));
        const { id: _id, isDefault: _isDefault, ...config } = view;
        const env = viewEnvelope(objectDef.name, buildAddViewSpec(config, objectDef), { name: ALL_RECORDS_VIEW_ID, label: view.label });
        try {
            const outcome = await saveAndPublishRuntimeMetadata('view', env.name, env, { ...persist, metadataClient, createOnly: true });
            if (outcome !== 'published') throw new Error(t('console.objectView.designMode.viewPendingDraft'));
        } catch (err) {
            if (isRuntimeCreateTaken(err)) throw Object.assign(new Error(await runtimeCreateTakenText(err, metadataClient, language)), { cause: err });
            throw Object.assign(new Error(viewSaveRefusalText(err, t)), { cause: err });
        }
        announceStagedViewSaved();
    };
    return {
        selected,
        stageable: selected,
        reason: null,
        stage: (view, label) => {
            if (selected) changeStage(view, commit, { label, references: [objectChangeKey(objectDef.name)] });
        },
    };
}
