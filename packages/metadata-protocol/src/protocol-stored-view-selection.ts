// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Two per-row judgements of the stored-metadata pass
 * (`ProtocolSaveFacet.migrateStoredMetadata`), kept beside it because that file
 * is past the size where a new concern goes into the file itself.
 *
 * ## 1. A stored view's `bulkActions`, judged with the actions the deployment declares
 *
 * The protocol-19 conversion `view-bulk-actions-to-action-selection` moves a
 * list's `bulkActions` onto the actions it names. The stored seam wraps a row
 * ALONE (`{ views: [row] }`), so the conversion sees no action and leaves every
 * stored list as a TODO saying its actions are "not declared as an action of
 * that object" — false wherever a package declares them, and the one line an
 * operator reads before upgrading.
 *
 * {@link judgeStoredViewBulkActions} runs THE SAME ENTRY again (one predicate,
 * read from `ALL_CONVERSIONS`, never restated here) over the row with the
 * deployment's declared objects and actions beside it, as the registry holds
 * them, and sorts what it answers into three cases:
 *
 * - **moves** — the entry rewrites the view row and nothing else (every action
 *   it names already carries `selection`, and an `actionLayout.selection` is
 *   either not needed or already declared in an arm that keeps the list's
 *   order): the row is the whole write, so the pass converts it like any other
 *   (`pending`, and `--apply` re-saves it);
 * - **declared** — the entry would also write the actions or the object, which
 *   are the package's and no stored row: the row stays as stored, and its TODO
 *   says the actions ARE declared and what the two ways out are;
 * - **left** — the entry, now able to see the actions, still leaves the list
 *   (an action really undeclared, two lists ordering it differently, a declared
 *   arm that does not keep the list's order): the entry's own reason replaces
 *   the one it gave blind.
 *
 * ## 2. Whether the runtime serves the row invalid
 *
 * {@link servedInvalidVerdict} asks the runtime's own question: the boot
 * hydration (`loadMetaFromDb`) converts each row through `convertStoredItem`
 * (the chain plus the page `type` default) and warns
 * `[metadata_spec_invalid]` when `computeMetadataDiagnostics` answers
 * `valid: false`; the reads badge the row with the same verdict. Nothing here
 * is a second rule.
 */

import { ALL_CONVERSIONS, type ConversionApplication, type ConversionTodoDetail } from '@objectstack/spec';
import { computeMetadataDiagnostics } from './metadata-diagnostics.js';
import { withDeclaredPageTypeDefault } from './protocol-view-normalization.js';
import type { StoredMigrationNotice, StoredMigrationTodo, StoredServedInvalid } from './stored-migration.js';

/** The conversion whose stored TODO this module re-judges. */
export const VIEW_BULK_ACTIONS_CONVERSION_ID = 'view-bulk-actions-to-action-selection';

/** The registry reads this module makes — `SchemaRegistry`'s own, as the runtime's action listing reads them. */
export interface DeclaredActionRegistry {
    getAllObjects?: () => unknown;
    listItems?: (type: string, packageId?: string, options?: { includeDisabledPackages?: boolean }) => unknown;
}

/** What the re-judgement decided for one stored view row. */
export type StoredViewBulkActionsJudgement =
    /** Nothing to re-judge: the row carries no TODO of the entry, or no registry can be read. */
    | { kind: 'unchanged' }
    /** The row alone is the write: convert it. */
    | { kind: 'moves'; item: unknown; notices: StoredMigrationNotice[]; todos: StoredMigrationTodo[] }
    /** The row stays as stored; its TODOs (of the entry) are replaced by these. */
    | { kind: 'declared' | 'left'; todos: StoredMigrationTodo[] };

type Dict = Record<string, unknown>;

function isDict(v: unknown): v is Dict {
    return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function stringOf(v: unknown): string | undefined {
    return typeof v === 'string' && v.length > 0 ? v : undefined;
}

/**
 * The deployment's declared objects (name, actions, `actionLayout` — the three
 * keys the entry reads) and its standalone actions bound to an object, as the
 * registry holds them: the shape a stack carries them in. `undefined` when the
 * registry cannot be read, so the caller keeps the answer it has.
 */
function declaredStack(registry: DeclaredActionRegistry | undefined): { objects: Dict[]; actions: Dict[] } | undefined {
    if (!registry || typeof registry.getAllObjects !== 'function' || typeof registry.listItems !== 'function') {
        return undefined;
    }
    const objects: Dict[] = [];
    const allObjects = registry.getAllObjects();
    for (const obj of Array.isArray(allObjects) ? allObjects : []) {
        if (!isDict(obj) || !stringOf(obj.name)) continue;
        objects.push({
            name: obj.name,
            ...(Array.isArray(obj.actions) ? { actions: obj.actions } : {}),
            ...(obj.actionLayout !== undefined ? { actionLayout: obj.actionLayout } : {}),
        });
    }
    const actions: Dict[] = [];
    const listed = registry.listItems('action', undefined, { includeDisabledPackages: true });
    for (const action of Array.isArray(listed) ? listed : []) {
        if (!isDict(action) || !stringOf(action.name)) continue;
        // A standalone action declares `objectName`; a bundle collector attaches
        // `object` (`standaloneActionOwnerKey`). The entry reads `objectName`.
        const owner = stringOf(action.objectName) ?? stringOf(action.object);
        if (!owner) continue;
        actions.push(action.objectName === owner ? action : { ...action, objectName: owner });
    }
    return { objects, actions };
}

/** The notice a conversion emits, in the chain's own words (`applyConversions`). */
function noticeOf(entry: { id: string; surface: string; toMajor: number }, d: ConversionApplication): StoredMigrationNotice {
    const retiresIn = entry.toMajor + 1;
    return {
        conversionId: entry.id,
        surface: entry.surface,
        from: d.from,
        to: d.to,
        path: d.path,
        message:
            `[protocol] converted ${entry.surface} at ${d.path}: '${d.from}' → '${d.to}' (deprecated; ADR-0087 `
            + `conversion '${entry.id}', retires from the load path in protocol ${retiresIn}). Update the source to '${d.to}'.`,
    };
}

/** The TODO a conversion reports, in the chain's own words (`applyConversions`). */
function todoOf(entry: { id: string; surface: string }, t: ConversionTodoDetail): StoredMigrationTodo {
    return {
        conversionId: entry.id,
        surface: entry.surface,
        from: t.from,
        path: t.path,
        reason: t.reason,
        message:
            `[protocol] left ${entry.surface} at ${t.path} as stored — ADR-0087 conversion '${entry.id}' has no `
            + `lossless rewrite for it: ${t.reason}`,
    };
}

/** The declared action a notice path writes `selection` onto, by name. */
function actionNameAt(stack: { objects: Dict[]; actions: Dict[] }, path: string): string | undefined {
    const top = /^actions\[(\d+)\]\.locations$/.exec(path);
    if (top) return stringOf(stack.actions[Number(top[1])]?.name);
    const inline = /^objects\[(\d+)\]\.actions\[(\d+)\]\.locations$/.exec(path);
    if (inline) {
        const obj = stack.objects[Number(inline[1])];
        const actions = Array.isArray(obj?.actions) ? obj.actions : [];
        return isDict(actions[Number(inline[2])]) ? stringOf((actions[Number(inline[2])] as Dict).name) : undefined;
    }
    return undefined;
}

/** The object a notice path writes `actionLayout.selection` onto, by name. */
function armObjectAt(stack: { objects: Dict[] }, path: string): string | undefined {
    const arm = /^objects\[(\d+)\]\.actionLayout\.selection$/.exec(path);
    return arm ? stringOf(stack.objects[Number(arm[1])]?.name) : undefined;
}

/**
 * Re-judge one stored `view` row's `bulkActions` TODOs with the deployment's
 * declared actions beside it. `item` is the row as the chain converted it (its
 * lists still carry `bulkActions`); `todos` are the TODOs the chain reported.
 * See the module header for the three answers.
 *
 * ⛔ Throws when the entry is gone from the registry: a stored list would then
 * be re-judged by nothing while the chain's blind answer stood.
 */
export function judgeStoredViewBulkActions(
    item: unknown,
    todos: readonly StoredMigrationTodo[],
    registry: DeclaredActionRegistry | undefined,
): StoredViewBulkActionsJudgement {
    if (!isDict(item) || !todos.some((t) => t.conversionId === VIEW_BULK_ACTIONS_CONVERSION_ID)) {
        return { kind: 'unchanged' };
    }
    const entry = ALL_CONVERSIONS.find((c) => c.id === VIEW_BULK_ACTIONS_CONVERSION_ID);
    if (!entry) {
        throw new Error(
            `the stored pass re-judges a view's bulkActions with the conversion '${VIEW_BULK_ACTIONS_CONVERSION_ID}', `
            + 'and the registry no longer carries it. Remove the re-judgement together with the conversion.',
        );
    }
    const declared = declaredStack(registry);
    if (!declared) return { kind: 'unchanged' };

    const stack = { views: [item], objects: declared.objects, actions: declared.actions };
    const applied: ConversionApplication[] = [];
    const left: ConversionTodoDetail[] = [];
    const out = entry.apply(stack, (d) => applied.push(d), { atRest: true, reportTodo: (t) => left.push(t) });
    const others = todos.filter((t) => t.conversionId !== VIEW_BULK_ACTIONS_CONVERSION_ID);

    if (left.length > 0) {
        return { kind: 'left', todos: [...others, ...left.map((t) => todoOf(entry, t))] };
    }
    const beyondRow = applied.filter((d) => !d.path.startsWith('views[0]'));
    if (beyondRow.length === 0) {
        const views = (out as { views?: unknown[] }).views;
        return {
            kind: 'moves',
            item: Array.isArray(views) ? views[0] : item,
            notices: applied.map((d) => noticeOf(entry, d)),
            todos: others,
        };
    }

    // The entry would also write the package's actions (or object): no stored
    // row carries that write, so the view row stays as stored and says why.
    const names = [...new Set(beyondRow.map((d) => actionNameAt(declared, d.path)).filter((n): n is string => !!n))];
    const arms = [...new Set(beyondRow.map((d) => armObjectAt(declared, d.path)).filter((n): n is string => !!n))];
    const owed: string[] = [];
    if (names.length > 0) {
        owed.push(`${names.map((n) => `\`${n}\``).join(', ')} ${names.length === 1 ? 'is' : 'are'} declared on its object `
            + 'and carr' + (names.length === 1 ? 'ies' : 'y') + ' no `\'selection\'` location yet');
    }
    if (arms.length > 0) {
        owed.push(`the bar's order needs \`actionLayout.selection\` on ${arms.map((n) => `\`${n}\``).join(', ')}`);
    }
    const blocked = todos
        .filter((t) => t.conversionId === VIEW_BULK_ACTIONS_CONVERSION_ID)
        .map((t) => ({
            ...t,
            reason: `This stored view still carries the retired \`bulkActions\`, which protocol 19 refuses, so the `
                + `view is served invalid. The actions it names are declared by the deployment: ${owed.join('; ')}. `
                + 'That write is the package\'s, not this row\'s, so no run of this pass makes it. Fix it one of two '
                + 'ways: add `\'selection\'` to the `locations` of those actions (and the order as the object\'s '
                + '`actionLayout.selection` where named) in the package source — `os migrate meta --from 18 --write` '
                + 'does it where the package\'s own views name them — then deploy it and re-run this pass, which then '
                + 'rewrites the row; or re-save the view without `bulkActions` (Studio: edit the view and save).',
        }))
        .map((t) => ({
            ...t,
            message:
                `[protocol] left ${t.surface} at ${t.path} as stored — ADR-0087 conversion '${t.conversionId}' has `
                + `no lossless rewrite for it: ${t.reason}`,
        }));
    return { kind: 'declared', todos: [...others, ...blocked] };
}

/**
 * The runtime's verdict on the body it serves for one stored row: `undefined`
 * when the runtime serves it valid (or its type has no schema), else the first
 * error the schema names — preferring one with a path, which is where the fix
 * goes. `served` is the row as `convertStoredItem` serves it, before the page
 * `type` default, which this applies exactly as that seam does.
 */
export function servedInvalidVerdict(type: string, served: unknown): StoredServedInvalid | undefined {
    const verdict = computeMetadataDiagnostics(type, withDeclaredPageTypeDefault(type, served));
    if (!verdict || verdict.valid) return undefined;
    const errors = verdict.errors ?? [];
    const first = errors.find((e) => typeof e.path === 'string' && e.path !== '') ?? errors[0];
    return {
        path: first?.path ?? '',
        message: first?.message ?? 'the document fails the current spec schema',
    };
}

/** {@link servedInvalidVerdict} as the row field it fills: `{}` when the runtime serves the row valid. */
export function servedInvalidOf(type: string, served: unknown): { servedInvalid?: StoredServedInvalid } {
    const verdict = servedInvalidVerdict(type, served);
    return verdict ? { servedInvalid: verdict } : {};
}
