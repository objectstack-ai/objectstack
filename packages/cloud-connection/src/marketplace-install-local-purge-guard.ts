// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Which sample rows a purge must leave in place, because deleting them would
 * delete a record the seed did not create.
 *
 * The purge deletes each sample row through the engine, and the engine's
 * delete CASCADES: a line item somebody added to a sample opportunity goes with
 * the opportunity. So before a sample row is deleted, {@link seedRowsToKeep}
 * asks what its delete would take along. It answers for a SET of matched seed
 * rows and deletes nothing, so any caller that is about to replace or remove
 * sample rows can ask it which of them hold records the seed did not create.
 *
 * ## The rule, and where each half of it is read
 *
 *   1. A sample row HOLDS A RECORD when the engine's own list of what its
 *      delete removes (`ObjectQL.inspectCascadeDelete`, the walk the delete
 *      itself runs) names a record that is neither one of these sample rows nor
 *      the platform's own bookkeeping (below). Depth, the object's package, the
 *      kind of relation and the default behaviours are the engine's answer.
 *      ⛔ No copy of "which relations cascade" lives here: a copy that drifted
 *      would delete somebody's records.
 *   2. A sample row IS NEEDED when a record that stays requires it: that
 *      record's reference refuses the delete (`deleteBehavior: 'restrict'`, or
 *      a required reference, which cannot be emptied), or the sample row's own
 *      delete would take a sample row that stays. Repeated until nothing
 *      changes, so a kept grandchild keeps the whole chain above it. The engine
 *      has no read-only answer for a refusal, so {@link refusesTargetDelete}
 *      reads it from the field. That half decides no deletion: the engine
 *      refuses the delete whatever it says, and it only makes the count before
 *      a purge and the answer after it agree. The guard's suite compares it
 *      with what a real engine deletes, one relation kind at a time.
 *
 * A plain lookup keeps nothing: deleting its target empties the reference, and
 * the record that held it stays.
 *
 * ## Whose record it is
 *
 * A row the seed did not create is somebody's record, unless its object is
 * declared `managedBy: 'engine-owned'` or `'append-only'`: rows the platform
 * writes as a consequence of other records (a ledger, a delivery log, a
 * history). Those exist because the sample row exists and go with it. It is the
 * line the engine draws for an organization's delete (`outlivesOrganization`),
 * read from the object's declaration, never from a list of names. Everything
 * else counts as a person's, a row a package's hook created included: one
 * sample row too many can be deleted later, while a record too many is gone
 * from the app, in the recycle bin at best.
 *
 * ## Scope
 *
 * Every read runs as the system, never through a person's visibility: a record
 * the caller may not see is still a record the delete would take. The purge's
 * deletes carry no organization, so the engine's cascade crosses the
 * organization wall, and so does this reading: a record of another organization
 * under a sample row keeps the row too.
 *
 * ## Cost
 *
 * An object nothing cascades into is asked nothing. A sample row found in the
 * reach of one that holds no record is not asked again, so an ordinary sample
 * set is one inspection per top-level row. The references of point 2 are read
 * in batches of {@link PROBE_BATCH} ids, one read per declared relation.
 */

import type { IObjectQLEngine } from '@objectstack/spec/contracts';
import { isMultiValueField, referenceTargetOf } from '@objectstack/spec/data';
import type { ObjectQL } from '@objectstack/objectql';
import { isMissingTableError } from '@objectstack/types';

/** One row, named the way the engine names it. */
export interface RowRef {
    object: string;
    id: string;
}

/**
 * What the guard asks of the engine. `inspectCascadeDelete` is `ObjectQL`'s own
 * and not on the engine contract, so it is optional here, and an engine that
 * declares objects without offering it gets every row kept
 * ({@link seedRowsToKeep}).
 */
export type SeedRowGuardEngine =
    Pick<IObjectQLEngine, 'find'>
    & Partial<Pick<IObjectQLEngine, 'registry' | 'getCascadeDeleteObjects'>>
    & Partial<Pick<ObjectQL, 'inspectCascadeDelete'>>;

/** Why a sample row stays: it holds a record the seed did not create, or a record that stays needs it. */
export type SeedRowKeepReason = 'holds-record' | 'needed';

export interface SeedRowGuardVerdict {
    /** The rows to leave in place, by {@link rowKey}, each with its reason. */
    keep: Map<string, SeedRowKeepReason>;
    /** Rows whose reach could not be read, by {@link rowKey}, each with the failure. To be left in place too. */
    unread: Map<string, string>;
}

/** `append-only` and `engine-owned`: the buckets whose rows the platform writes, not a person. */
const PLATFORM_WRITTEN_BUCKETS: ReadonlySet<unknown> = new Set(['append-only', 'engine-owned']);

/** How many ids one reference read asks about: the engine's own probe batch, inside every driver's bind limit. */
const PROBE_BATCH = 500;

/** The posture the matcher reads under: the system, with no organization. */
const READ_CONTEXT = { isSystem: true } as const;

/** One row as a map key. */
export function rowKey(row: RowRef): string {
    return JSON.stringify([row.object, String(row.id)]);
}

/** The name `object` is registered under. One the registry does not hold is left as it is: the engine refuses it. */
function registeredName(engine: SeedRowGuardEngine, object: string): string {
    return engine.registry?.getObject?.(object)?.name ?? object;
}

/**
 * `rows` with each object under its registered name. The registry answers a
 * prefixed object (`crm__account`) by its short name too, and the engine's walk
 * names the row it starts from by the short one and the rest by the registered
 * one. Rows are compared by name, so without this a sample row under its other
 * name reads as somebody's record.
 */
export function asRegistered(engine: SeedRowGuardEngine, rows: readonly RowRef[]): RowRef[] {
    return rows.map(({ object, id }) => ({ object: registeredName(engine, object), id }));
}

interface FieldDef {
    type?: unknown;
    reference?: unknown;
    deleteBehavior?: unknown;
    required?: unknown;
    multiple?: unknown;
}

interface ObjectDef {
    name?: string;
    managedBy?: unknown;
    fields?: Record<string, FieldDef>;
}

/**
 * Does a record holding `field` refuse the delete of the record it points at?
 *
 *   - `'always'`: an authored `restrict`, or a required reference (it cannot be
 *     emptied);
 *   - `'when-emptied'`: a required reference that holds a LIST, which refuses
 *     only the delete that would leave the list empty;
 *   - `undefined`: the delete takes the record along, empties the reference, or
 *     does not look at it (a `user` field that declares no `deleteBehavior`).
 *
 * The engine's reading (`cascadeRelationBehavior` and the required escalation
 * after it), which it offers no read-only door to. See point 2 of the header
 * for what depends on it, and what does not.
 */
export function refusesTargetDelete(field: FieldDef): 'always' | 'when-emptied' | undefined {
    const { type, deleteBehavior } = field;
    if (type === 'master_detail') return deleteBehavior === 'restrict' ? 'always' : undefined;
    if (type === 'user' ? deleteBehavior === undefined : type !== 'lookup' && type !== 'tree') return undefined;
    if (deleteBehavior === 'restrict') return 'always';
    if (deleteBehavior === 'cascade' || field.required !== true) return undefined;
    return isMultiValueField({ type: String(type), multiple: field.multiple === true }) ? 'when-emptied' : 'always';
}

/**
 * The records deleting `row` would delete that are not in `seedRows`: what a
 * delete of this one sample row takes from somebody. Read from the engine's own
 * walk. Empty when it takes only sample rows and platform bookkeeping.
 */
export async function recordsDeletedWith(
    engine: SeedRowGuardEngine,
    row: RowRef,
    seedRows: ReadonlySet<string>,
): Promise<RowRef[]> {
    return (await reachOf(engine, row)).filter(
        (member) => !seedRows.has(rowKey(member)) && !isPlatformWritten(engine, member.object),
    );
}

/** Everything a delete of `row` removes besides `row`, the engine's answer. Throws when the engine cannot read it. */
async function reachOf(engine: SeedRowGuardEngine, row: RowRef): Promise<RowRef[]> {
    // The object-level answer first: nothing cascades into it, so no row is read.
    if (engine.getCascadeDeleteObjects?.(row.object)?.length === 0) return [];
    if (typeof engine.inspectCascadeDelete !== 'function') {
        // An engine that declares no object declares no relation either.
        if (typeof engine.registry?.getAllObjects !== 'function') return [];
        throw new Error('this data engine cannot say which records a delete would take along');
    }
    const own = rowKey(row);
    return asRegistered(engine, await engine.inspectCascadeDelete(row.object, row.id)).filter((member) => rowKey(member) !== own);
}

/** Are the rows of `object` written by the platform as a consequence of other records? */
function isPlatformWritten(engine: SeedRowGuardEngine, object: string): boolean {
    return PLATFORM_WRITTEN_BUCKETS.has((engine.registry?.getObject?.(object) as ObjectDef | undefined)?.managedBy);
}

/**
 * Which of `rows` — a package's sample rows, parents first — must stay when the
 * others are deleted, and why. Reads only.
 *
 * Never throws for one row: a row whose reach cannot be read is reported in
 * `unread`, because "nothing hangs under it" is the one answer a failed read
 * must not be taken for.
 */
export async function seedRowsToKeep(input: {
    engine: SeedRowGuardEngine;
    rows: readonly RowRef[];
    /** Where a reference read that failed is reported. The engine then has the last word on those rows. */
    report?: (message: string) => void;
}): Promise<SeedRowGuardVerdict> {
    const { engine, rows, report } = input;
    const keep = new Map<string, SeedRowKeepReason>();
    const unread = new Map<string, string>();
    const seedRows = new Set(rows.map(rowKey));
    const stays = (key: string) => keep.has(key) || unread.has(key);

    // What each row's delete takes along. A row reached from one that takes no
    // record of anybody's takes none either (its reach is part of that one's),
    // so it is read only if the chain above it turns out to stay (below).
    const reach = new Map<string, RowRef[]>();
    const reachedFrom = new Map<string, string>();
    const inspect = async (row: RowRef): Promise<void> => {
        const key = rowKey(row);
        try {
            const members = await reachOf(engine, row);
            reach.set(key, members);
            if (members.some((m) => !seedRows.has(rowKey(m)) && !isPlatformWritten(engine, m.object))) {
                keep.set(key, 'holds-record');
            }
        } catch (err: any) {
            unread.set(key, String(err?.message ?? err));
        }
    };
    for (const row of rows) {
        const key = rowKey(row);
        if (reachedFrom.has(key)) continue;
        await inspect(row);
        if (stays(key)) continue;
        for (const member of reach.get(key)!) reachedFrom.set(rowKey(member), key);
    }

    const targets = new Map(rows.map((row) => [rowKey(row), row]));
    for (const members of reach.values()) for (const member of members) targets.set(rowKey(member), member);
    const refusals = await refusingReferences(engine, [...targets.values()], report);

    // A row is needed when a record that stays refuses its delete, or when its
    // delete would take a row that is needed. Keeping one row can keep another,
    // so repeat until a pass keeps nothing more.
    for (let changed = true; changed;) {
        changed = false;
        const leaving = new Set<string>();
        for (const row of rows) {
            const key = rowKey(row);
            if (stays(key)) continue;
            leaving.add(key);
            for (const member of reach.get(key) ?? []) leaving.add(rowKey(member));
        }
        for (const key of [...keep.keys(), ...unread.keys()]) leaving.delete(key);
        const refused = new Set<string>();
        for (const { holder, targets: held, whenEmptied } of refusals) {
            if (leaving.has(holder)) continue;
            if (!whenEmptied) {
                for (const target of held) refused.add(target);
            } else if (held.every((target) => leaving.has(target))) {
                // The list is emptied by the last of its targets to go: the
                // purge deletes `rows` in reverse, so the first in their order.
                const last = rows.map(rowKey).find((key) => held.includes(key));
                if (last) refused.add(last);
            }
        }
        const blocked = (member: RowRef) => stays(rowKey(member)) || refused.has(rowKey(member));
        for (const row of rows) {
            const key = rowKey(row);
            if (stays(key)) continue;
            const from = reachedFrom.get(key);
            if (!reach.has(key) && from !== undefined && (reach.get(from) ?? []).some(blocked)) await inspect(row);
            if (stays(key)) {
                changed = true;
            } else if (refused.has(key) || (reach.get(key) ?? []).some(blocked)) {
                keep.set(key, 'needed');
                changed = true;
            }
        }
    }
    return { keep, unread };
}

/** One record whose reference refuses the delete of the rows it points at. */
interface RefusingReference {
    /** The record holding the reference, by {@link rowKey}. */
    holder: string;
    /** Every row the reference names, by {@link rowKey}. */
    targets: string[];
    /** It refuses only the delete that empties it. */
    whenEmptied: boolean;
}

/** The records, of any registered object, whose reference refuses the delete of one of `targets`. */
async function refusingReferences(
    engine: SeedRowGuardEngine,
    targets: readonly RowRef[],
    report: ((message: string) => void) | undefined,
): Promise<RefusingReference[]> {
    const out: RefusingReference[] = [];
    const idsByObject = new Map<string, string[]>();
    for (const { object, id } of targets) idsByObject.set(object, [...(idsByObject.get(object) ?? []), id]);
    const objects = (typeof engine.registry?.getAllObjects === 'function' ? engine.registry.getAllObjects() : []) as ObjectDef[];
    for (const child of objects) {
        if (!child?.name || !child.fields) continue;
        for (const [fieldName, field] of Object.entries(child.fields)) {
            const refuses = refusesTargetDelete(field ?? {});
            if (!refuses) continue;
            try {
                const reference = referenceTargetOf(field);
                const target = reference && registeredName(engine, reference);
                const ids = target ? idsByObject.get(target) : undefined;
                if (!target || !ids) continue;
                const wanted = new Set(ids);
                const isList = isMultiValueField({ type: String(field.type), multiple: field.multiple === true });
                for (let i = 0; i < ids.length; i += PROBE_BATCH) {
                    const batch = ids.slice(i, i + PROBE_BATCH);
                    const holders = await engine.find(child.name, {
                        where: isList
                            ? { $or: batch.map((id) => ({ [fieldName]: { $contains: id } })) }
                            : { [fieldName]: { $in: batch } },
                        fields: ['id', fieldName],
                        context: READ_CONTEXT,
                    });
                    for (const holder of holders) {
                        const stored: unknown = holder?.[fieldName];
                        const held = (Array.isArray(stored) ? stored : [stored]).map(String);
                        if (!held.some((id) => wanted.has(id))) continue;
                        out.push({
                            holder: rowKey({ object: child.name, id: String(holder.id) }),
                            targets: held.map((id) => rowKey({ object: target, id })),
                            whenEmptied: refuses === 'when-emptied',
                        });
                    }
                }
            } catch (err: any) {
                // A table never provisioned holds no reference: the engine's own reading of it.
                if (isMissingTableError(err, child.name)) continue;
                report?.(`${child.name}.${fieldName}: the records that refer to a sample row could not be read `
                    + `(${err?.message ?? err}), so a sample row they need may be counted as one that goes`);
            }
        }
    }
    return out;
}
