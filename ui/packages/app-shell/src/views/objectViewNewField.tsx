// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Creating a field of an object on its own list, and editing one from its
 * column's menu (objectstack#45521): the light half, which the list page
 * carries. It decides who is offered them, names what is staged, and adds the
 * new column to the open view. The forms (`./ListNewFieldForm.tsx`,
 * `./ListEditFieldForm.tsx`) and what they write with are fetched when one is
 * opened.
 *
 * A field is the object's: everyone gets it. So the entry (the last row of
 * 「Add column」) enters the design mode, where every change everyone sees is
 * made, and 「Add」 stages two things for the mode's one 「Save」:
 *
 * - the field, as a part of the object's one change (`ObjectNewFieldsPart`);
 * - its column, at the end of the open view: a shared view's own change
 *   (`useSharedViewStaging`), or one of the reader's own views (the field is
 *   still everyone's, the column is theirs, and the bar says so). The view is
 *   sent after the object, so a refused field never leaves a column over
 *   nothing.
 *
 * Offered on a grid only, where a column is what a field is. A column added on
 * the built-in 「All records」, which nothing stores yet, keeps that list as a
 * shared view (`useBuiltInListStaging`).
 */

import { Suspense, createContext, lazy, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Badge } from '@object-ui/components';
import { attachObjectSortability, readObjectSortability } from '@object-ui/core';
import { useObjectTranslation } from '@object-ui/i18n';
import { useListFieldsNamespace } from '@object-ui/i18n/namespaces/list-fields';
import type { ListFieldCreation, ListFieldEditing } from '@object-ui/plugin-list';
import type { DataSource } from '@object-ui/types';
import { FIELD_GROUP_SYSTEM_FIELDS } from '@objectstack/spec/browser-safe';
import { designModeItemKey, useDesignMode, useDesignModeChange } from '../layout/designMode.js';
import { withFieldEdit } from '../layout/designModeFieldEdits.js';
import { objectChangeKey, type ObjectChange, type ObjectFieldEditsPart, type ObjectNewFieldsPart } from '../layout/designModeObjectChange.js';
import { useStudioEntryGate } from '../hooks/useStudioDesignGate.js';
import { studioPackageId } from '../utils/appRoute.js';
import { createPreviewFormDataSource } from '../utils/previewFormDataSource.js';
import { studioItemPath } from './studio-design/studioAddress.js';
import { useCustomizeDoorWalled } from './studio-design/customizeOverride.js';
import type { KanbanDraft } from './listDraftStore.js';
import type { PersonalViewListState } from './personalViews.js';

const ListNewFieldForm = lazy(() => import('./ListNewFieldForm.js'));
const ListEditFieldForm = lazy(() => import('./ListEditFieldForm.js'));

type ViewBody = Record<string, any>;

/** The name a column entry is under: a bare name, or `{ field }`. */
function columnName(column: unknown): string | undefined {
    if (typeof column === 'string') return column;
    const field = (column as { field?: unknown } | null)?.field;
    return typeof field === 'string' ? field : undefined;
}

/**
 * `view` with `name` shown: taken off its hidden fields, and added after its
 * columns, in the shape they have, when it is none of them.
 */
export function viewWithColumn(view: ViewBody, name: string): ViewBody {
    const columns: unknown[] = Array.isArray(view.columns) ? view.columns : [];
    const out: ViewBody = { ...view };
    if (!columns.some((column) => columnName(column) === name)) {
        out.columns = [...columns, columns.some((column) => typeof column !== 'string') ? { field: name } : name];
    }
    if (Array.isArray(view.hiddenFields) && view.hiddenFields.includes(name)) {
        const hidden = view.hiddenFields.filter((field: unknown) => field !== name);
        if (hidden.length > 0) out.hiddenFields = hidden;
        else delete out.hiddenFields;
    }
    return out;
}

/** Whether `name` is a field of `staged`, those created and not saved yet. */
const isStagedIn = (staged: object) => (name: unknown) => typeof name === 'string' && Object.prototype.hasOwnProperty.call(staged, name);

/** Whether the condition `node` names such a field, a group (`['or', …]`, or `{ or }` as a view stores it) through any of its own. */
const conditionNames = (node: unknown, isStaged: (name: unknown) => boolean): boolean => {
    if (!Array.isArray(node)) {
        const { and, or } = (node ?? {}) as { and?: unknown; or?: unknown };
        return isStaged(columnName(node)) || [and, or].some((group) => Array.isArray(group) && group.some((each) => conditionNames(each, isStaged)));
    }
    return isStaged(node[0]) || ((node[0] === 'and' || node[0] === 'or') && node.slice(1).some((each) => conditionNames(each, isStaged)));
};

/**
 * A setting without what names such a field, `undefined` when nothing is left
 * of it. An entry of a list goes alone; a block goes with the one field it
 * stands on (a lane field, a colour's). Only where a field is named: a value
 * or a direction can be spelled like one.
 */
function settingWithoutStaged(value: unknown, key: string, isStaged: (name: unknown) => boolean): unknown {
    if (typeof value === 'string') return /field$/i.test(key) && isStaged(value) ? undefined : value;
    if (Array.isArray(value)) {
        if (key === 'filter' && (value[0] === 'or' || isStaged(value[0]))) return conditionNames(value, isStaged) ? undefined : value;
        const kept = value
            .map((entry) => (typeof entry !== 'object' && !/(?:fields|columns|fieldOrder)$/i.test(key) ? entry
                : isStaged(entry) || (key === 'filter' && conditionNames(entry, isStaged)) ? undefined
                    : Array.isArray(entry) ? entry : settingWithoutStaged(entry, '', isStaged)))
            .filter((entry) => entry !== undefined);
        return kept.length === 0 && value.length > 0 ? undefined : kept;
    }
    if (typeof value !== 'object' || value === null) return value;
    const out: ViewBody = {};
    for (const [name, part] of Object.entries(value)) {
        const kept = settingWithoutStaged(part, name, isStaged);
        if (kept !== undefined) out[name] = kept;
        else if (typeof part === 'string' || (part !== undefined && name === 'fields')) return undefined;
    }
    return out;
}

/**
 * `view` as it may be stored now: without what it says of `staged`, the fields
 * created and not saved yet. A view of the reader's own is saved apart from
 * the design mode, and a cancelled field must leave nothing in it. A shared
 * view changed under the mode can name one anywhere: where nothing else is
 * left of a part it is `stored`'s again, a layout with its block. `lane` is
 * the lane field the reader has picked since: a board stands on it, not on the
 * field that is not saved.
 */
export function viewWithoutStaged<T extends ViewBody | undefined>(
    given: T, staged: ObjectNewFieldsPart['added'] | undefined, stored: ViewBody = {}, lane?: unknown,
): T {
    if (!given || !staged) return given;
    const isStaged = isStagedIn(staged);
    const view: ViewBody = typeof lane === 'string' && !isStaged(lane) && isStaged(given.kanban?.groupByField)
        ? { ...given, kanban: { ...given.kanban, groupByField: lane, lanes: undefined } }
        : given;
    const out: ViewBody = { ...view };
    const put = (key: string, value: unknown) => {
        if (value === undefined) delete out[key];
        else out[key] = value;
    };
    for (const [key, value] of Object.entries(view)) {
        // The type goes back with its block below, wherever the body has the two.
        if (value === undefined || value === stored[key] || key === 'type') continue;
        const kept = settingWithoutStaged(value, key, isStaged);
        put(key, key === 'columns' ? kept ?? [] : kept ?? stored[key]);
        if (kept === undefined && key === view.type) put('type', stored.type);
    }
    return out as T;
}

/** `object` as served, with the fields `edited` as they are once saved: an option renamed or recoloured is drawn so in every cell. */
export function objectWithFieldEdits(object: unknown, edited: ObjectFieldEditsPart['edited']): unknown {
    const fields = (object as { fields?: Record<string, Record<string, unknown>> } | null)?.fields;
    if (!fields || typeof fields !== 'object' || Array.isArray(fields)) return object;
    const next = { ...fields };
    for (const [name, edit] of Object.entries(edited)) {
        const def = fields[name];
        if (!def) continue;
        const served = Array.isArray(def.options) ? (def.options as ViewBody[]) : [];
        // A field the app declares is patched: only the options renamed are listed, the others stay.
        const options = edit.own || !edit.options
            ? edit.options
            : served.map(({ value }) => edit.options?.find((option) => option.value === value) ?? { value });
        next[name] = withFieldEdit(def, { ...edit, options });
    }
    return attachObjectSortability({ ...(object as object), fields: next }, readObjectSortability(object));
}

/** What is staged for the fields of the list's object: created here, and edited here. */
export interface StagedFields {
    readonly added?: ObjectNewFieldsPart['added'];
    readonly edited?: ObjectFieldEditsPart['edited'];
}

/**
 * The reader's unsaved list `state` as it may be stored now: without what it
 * says of `staged` fields, for the reason {@link viewWithoutStaged} gives.
 */
export function listStateWithoutStaged<T extends Partial<PersonalViewListState>>(state: T, staged: ObjectNewFieldsPart['added'] | undefined): T {
    if (!staged) return state;
    const isStaged = isStagedIn(staged);
    const out: T = { ...state };
    if (state.preference?.addedFields) {
        out.preference = { ...state.preference, addedFields: state.preference.addedFields.filter((name) => !isStaged(name)) };
    }
    const grouping = state.url?.grouping;
    if (grouping?.fields.some(({ field }) => isStaged(field))) {
        const fields = grouping.fields.filter(({ field }) => !isStaged(field));
        out.url = { ...state.url, grouping: fields.length > 0 ? { ...grouping, fields } : undefined };
    }
    if (state.toolbarFilters) {
        out.toolbarFilters = { ...state.toolbarFilters, conditions: state.toolbarFilters.conditions.filter((node) => !conditionNames(node, isStaged)) };
    }
    if (state.display) {
        // A key left out is the view's own; one left empty would take the view's away.
        const { rowColor, ...display } = state.display;
        out.display = { ...display, ...(rowColor !== undefined && !isStaged(rowColor?.field) ? { rowColor } : {}) };
    }
    return out;
}

/**
 * A board's unsaved settings (`ListDraft.kanban`) as they may be stored now,
 * likewise. `lanes` are values of the lane field they were chosen on, the
 * draft's or else the `drawn` one, and go with it. Cleaned before
 * `kanbanDraftToSave` names the board's own lane.
 */
export function boardWithoutStaged(board: KanbanDraft | undefined, staged: ObjectNewFieldsPart['added'] | undefined, drawn?: unknown): KanbanDraft | undefined {
    if (!board || !staged) return board;
    const isStaged = isStagedIn(staged);
    const lane = 'groupByField' in board ? board.groupByField : drawn;
    const kept = Object.fromEntries(Object.entries(board)
        .map(([key, value]) => [key, key === 'lanes' && isStaged(lane) ? undefined : settingWithoutStaged(value, key, isStaged)])
        .filter(([, value]) => value !== undefined));
    return Object.keys(kept).length > 0 ? kept : undefined;
}

/**
 * `ds` as the list reads it while fields are `staged` and not saved yet: the
 * object is answered with the edited ones as they will be, and with the created
 * ones as read-only fields only a draft has (there is no value to write until
 * the field is saved), and no read asks the server for one. The list learns the
 * fields from the object it reads again, a render after their columns, so its
 * first read would name them.
 */
export function stagedFieldsDataSource(
    ds: DataSource,
    objectName: string,
    { added: staged = {}, edited }: StagedFields,
): DataSource {
    const fields = Object.fromEntries(Object.entries(staged).map(([name, def]) => [name, { ...def, readonly: true }]));
    const find: DataSource['find'] = (resource, params) => ds.find(
        resource,
        resource === objectName && Array.isArray(params?.$select)
            ? { ...params, $select: params.$select.filter((field) => !Object.prototype.hasOwnProperty.call(staged, field)) }
            : params,
    );
    const reads = new Proxy(ds, {
        get(target, prop) {
            if (prop === 'find') return find;
            if (prop === 'getObjectSchema' && edited) {
                return async (name: string) => {
                    const served = await target.getObjectSchema(name);
                    return name === objectName ? objectWithFieldEdits(served, edited) : served;
                };
            }
            const value: unknown = Reflect.get(target, prop, target);
            return typeof value === 'function' ? value.bind(target) : value;
        },
    });
    return createPreviewFormDataSource(reads, async (name) => (name === objectName ? { fields } : null));
}

/** The detail blocks anywhere in `node`, a record page's or a slot's content. */
function detailBlocks(node: unknown): ViewBody[] {
    if (Array.isArray(node)) return node.flatMap(detailBlocks);
    if (!node || typeof node !== 'object') return [];
    const block = node as ViewBody;
    if (block.type === 'record:details') return [block.properties ?? block];
    return Object.values(block).flatMap(detailBlocks);
}

/**
 * Whether the object's record page draws a field nobody placed on it. The
 * page the platform builds does, and so does a designed one whose detail
 * block takes the object's own field layout, or its remaining groups; one
 * that lists its fields does not.
 */
export function recordPageTakesNewFields({ page, slots }: { page: unknown; slots: unknown }): boolean {
    const designed = page ?? slots;
    if (!designed || typeof designed !== 'object') return true;
    if (!page && !('details' in designed) && !('tabs' in designed)) return true;
    return detailBlocks(designed).some(({ sections, fields }) =>
        (sections === undefined && fields === undefined)
        || (Array.isArray(sections) && sections.some((section) => section?.group === '*')));
}

/** What is staged for one of the reader's own views: the columns it gets once the fields are saved. */
interface PersonalColumns {
    readonly columns: readonly string[];
}

/** The key one of the reader's own views is staged under. */
function personalViewKey(viewId: string): string {
    return designModeItemKey('personal_view', viewId);
}

/** What is staged for the reader's own view `viewId`, laid over it; `view` itself when nothing is. */
export function useStagedPersonalColumns(viewId: string | null): readonly string[] | undefined {
    return useDesignModeChange<PersonalColumns>(viewId ? personalViewKey(viewId) : '').value?.columns;
}

/** What the forms read: the object, the open view, and what adding a column does. */
export interface NewFieldTarget {
    readonly objectName: string;
    readonly packageId: string;
    readonly dataSource: DataSource;
    /** The object is an installed app's: the field goes to its customization, under a suffixed name. */
    readonly installed: boolean;
    /** The object's fields as served, by name. */
    readonly fields: Readonly<Record<string, { label?: string; system?: boolean } | undefined>>;
    /** The app's segment in the address. */
    readonly appSegment: string | undefined;
    /** The open view is one of the reader's own. */
    readonly ownView: boolean;
    /** Whether the open view may be changed: still being read, or refused with a reason. */
    readonly view: { readonly checking: boolean; readonly reason: string | null };
    readonly isShown: (name: string) => boolean;
    /** Adds the column to the open view, staged; `created` when its field is new. */
    readonly showColumn: (name: string) => void;
}

const NewFieldTargetContext = createContext<NewFieldTarget | null>(null);

/** The list the form creates a field on. */
export function useNewFieldTarget(): NewFieldTarget | null {
    return useContext(NewFieldTargetContext);
}

export interface ObjectViewNewField {
    /** `ListView`'s `fieldCreation`: absent for a reader, or a list, it is not offered on. */
    readonly fieldCreation: ListFieldCreation | undefined;
    /** `ListView`'s `fieldEditing`, offered where `fieldCreation` is. */
    readonly fieldEditing: ListFieldEditing | undefined;
    /** The fields created or edited and not saved yet: the list draws the created ones empty. */
    readonly stagedFields: StagedFields | undefined;
    /** Wraps the list, so the form inside it reads the list's current state. */
    readonly provide: (list: ReactNode) => ReactNode;
}

/**
 * Fetches the words of creating a field, and answers whether they are there:
 * mounted only for a reader who is offered it, so nobody else fetches them.
 */
function NewFieldWords({ onReady }: { onReady: (ready: boolean) => void }) {
    const ready = useListFieldsNamespace().status === 'ready';
    useLayoutEffect(() => {
        onReady(ready);
    }, [ready, onReady]);
    return null;
}

export function useObjectViewNewField({
    objectDef,
    dataSource,
    appSegment,
    offered,
    layout,
    view,
    columnsShown,
    shared,
    personal,
    revealHidden,
}: {
    objectDef: Record<string, any>;
    dataSource: DataSource;
    appSegment: string | undefined;
    /** The reader may change what everyone sees, on an organization's published list. */
    offered: boolean;
    /** The layout the list is drawn in. */
    layout: string;
    /** The open view, with what is staged for it. */
    view: ViewBody | undefined;
    /** The columns on screen, the reader's unsaved picks included. */
    columnsShown: { readonly added?: readonly string[]; readonly hidden?: readonly string[] };
    /** The open shared view's staging, or `null` when the open view is no shared view this reader may change. */
    shared: { readonly stageable: boolean; readonly reason: string | null; readonly stage: (view: ViewBody) => void } | null;
    /** One of the reader's own views, which they may save, or `null`; `save` answers `false` when the view is gone. */
    personal: { readonly id: string; readonly label: string; readonly save: (columns: readonly string[]) => Promise<boolean> } | null;
    /** Takes a field off the columns this reader hid. */
    revealHidden: (name: string) => void;
}): ObjectViewNewField {
    const { t } = useObjectTranslation();
    const mode = useDesignMode();
    const active = mode?.active ?? false;
    const objectName = typeof objectDef.name === 'string' ? objectDef.name : '';
    const packageId = studioPackageId(objectDef);
    // The gate the object's other in-page editors have (its record tabs): a
    // package Studio lists writable is written itself, a read-only one through
    // its customization, unless the door that makes one refuses this caller.
    const asks = offered && !!mode?.available && !!objectName && !!packageId && !objectDef.external
        && layout === 'grid' && (shared !== null || personal !== null);
    const entry = useStudioEntryGate(asks && packageId ? studioItemPath(packageId, 'object', objectName) : null);
    const walled = useCustomizeDoorWalled();
    const allowed = asks && (entry?.posture === 'edit' || (entry?.posture === 'view' && !walled));

    const objectChange = useDesignModeChange<ObjectChange>(objectChangeKey(objectName)).value;
    const added = objectChange?.newFields?.added;
    const edited = objectChange?.fieldEdits?.edited;
    const stagedFields = useMemo(() => (added || edited ? { added, edited } : undefined), [added, edited]);
    const personalChange = useDesignModeChange<PersonalColumns>(personal ? personalViewKey(personal.id) : '');
    const stagedPersonal = personalChange.value?.columns;

    const isShown = (name: string): boolean => {
        const columns = Array.isArray(view?.columns) ? view.columns.map(columnName) : [];
        const hidden = columnsShown.hidden ?? (Array.isArray(view?.hiddenFields) ? view.hiddenFields : []);
        return (columns.includes(name) || !!columnsShown.added?.includes(name)) && !hidden.includes(name);
    };
    const showColumn = (name: string) => {
        if (columnsShown.hidden?.includes(name)) revealHidden(name);
        if (!view) return;
        const next = viewWithColumn(view, name);
        if (next.columns === view.columns && next.hiddenFields === view.hiddenFields) return;
        if (shared) {
            shared.stage(next);
        } else if (personal) {
            const { save, label: ownView } = personal;
            personalChange.stage(
                { columns: [...(stagedPersonal ?? []).filter((column) => column !== name), name] },
                async (staged) => {
                    if (!await save(staged.columns)) {
                        // Said once: kept, it would stop every later 「Save」 before what is staged after it.
                        personalChange.unstage();
                        throw new Error(t('list.newField.ownViewGone', { view: ownView, defaultValue: 'Your view "{{view}}" no longer exists, so the column was not added to it.' }));
                    }
                },
                {
                    label: ownView,
                    references: [objectChangeKey(objectName)],
                    note: t('list.newField.unsavedOwn', { view: ownView, defaultValue: 'Its column goes into your own view, {{view}}.' }),
                },
            );
        }
    };

    const target: NewFieldTarget | null = allowed && packageId
        ? {
            objectName,
            packageId,
            dataSource,
            installed: entry?.posture === 'view',
            fields: (objectDef.fields ?? {}) as NewFieldTarget['fields'],
            appSegment,
            ownView: shared === null,
            view: {
                checking: active && shared !== null && !shared.stageable && shared.reason === null,
                reason: shared?.reason ?? null,
            },
            isShown,
            showColumn,
        }
        : null;

    // The entry is drawn in the reader's language or not yet.
    const [worded, setWorded] = useState(false);
    const ready = allowed && worded;
    const enter = mode?.enter;
    const enterRef = useRef(enter);
    enterRef.current = enter;
    const onStart = useCallback(() => enterRef.current?.() ?? false, []);
    const label = ready ? t('list.newField.entry') : '';
    const editLabel = ready ? t('list.editField.entry') : '';
    const closeLabel = ready ? t('list.editField.close') : '';
    const note = ready ? t('list.newField.forEveryone') : '';
    const mark = stagedFields ? t('list.newField.mark') : '';
    const columnMarks = useMemo(
        () => (stagedFields
            ? Object.fromEntries(Object.keys({ ...stagedFields.added, ...stagedFields.edited }).map((name) => [
                name,
                <Badge key={name} variant="outline" className="ms-1.5 border-primary/40 px-1.5 py-0 text-xs font-normal text-primary" data-testid="new-field-unsaved">{mark}</Badge>,
            ]))
            : undefined),
        [stagedFields, mark],
    );
    // A column this view names on its own keeps that name.
    const viewColumns = view?.columns;
    const columnLabels = useMemo(() => {
        const named = new Set((Array.isArray(viewColumns) ? viewColumns : []).filter((column) => column?.label).map(columnName));
        const renamed = Object.entries(edited ?? {}).filter(([name, edit]) =>
            (edit.label !== undefined || edit.translation?.label !== undefined) && !named.has(name));
        return renamed.length > 0 ? Object.fromEntries(renamed.map(([name, edit]) => [name, edit.shown])) : undefined;
    }, [edited, viewColumns]);
    const fields = objectDef.fields as NewFieldTarget['fields'] | undefined;
    const fieldEditing = useMemo<ListFieldEditing | undefined>(
        () => (ready
            ? {
                label: editLabel,
                note,
                closeLabel,
                // The object's own fields, less the columns the platform keeps.
                offers: (name) => !!added?.[name] || (!!fields?.[name] && fields[name].system !== true && !FIELD_GROUP_SYSTEM_FIELDS.has(name)),
                onStart,
                renderForm: ({ field, close }) => (
                    <Suspense fallback={<div className="h-64" aria-busy="true" />}>
                        <ListEditFieldForm field={field} close={close} />
                    </Suspense>
                ),
            }
            : undefined),
        [ready, editLabel, note, closeLabel, onStart, added, fields],
    );
    // One identity while nothing it says changes: the list re-renders on a new one.
    const fieldCreation = useMemo<ListFieldCreation | undefined>(
        () => (ready
            ? {
                label,
                note,
                onStart,
                renderForm: ({ close }) => (
                    <Suspense fallback={<div className="h-64" aria-busy="true" />}>
                        <ListNewFieldForm close={close} />
                    </Suspense>
                ),
                atTableEnd: active,
                columnMarks,
                columnLabels,
            }
            : undefined),
        [ready, label, note, onStart, active, columnMarks, columnLabels],
    );
    const provide = (list: ReactNode) => (
        <NewFieldTargetContext.Provider value={target}>
            {allowed && <NewFieldWords onReady={setWorded} />}
            {list}
        </NewFieldTargetContext.Provider>
    );
    return { fieldCreation, fieldEditing, stagedFields, provide };
}
