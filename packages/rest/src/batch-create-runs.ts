// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The creates of `POST {basePath}/batch` that one insert may store (#32500).
 *
 * A document saved with ten lines sends ten creates in a row on one object.
 * Stored one by one, each pays its own reference check, statement, hooks and
 * roll-up, one after the other, while on a remote database every other save
 * waits for the same lock. Where the engine says that nothing can tell
 * (`IObjectQLEngine.rowsSavedTogether`), the route hands them over at once.
 */

/** A create of the batch, as far as this module reads one. */
interface BatchCreate {
    object: string;
    action: string;
    data?: Record<string, unknown>;
}

/** What the engine is told of the other writes of the save. */
type WriteBeside = { object: string; action: 'create' | 'update' | 'delete' };

/** The fields the rows of one insert must agree on, or `undefined` to store them one by one. */
type RowsTogether = (object: string) => readonly string[] | undefined;

const refIndexOf = (value: unknown): unknown => (value && typeof value === 'object' ? (value as { $ref?: unknown }).$ref : undefined);

/** Do two values name the same parent: the same id, or the same earlier operation? */
function sameParent(a: unknown, b: unknown): boolean {
    return a === b || (refIndexOf(a) !== undefined && refIndexOf(a) === refIndexOf(b));
}

/** Ask once for each object the batch creates two rows of in a row. */
export function rowsTogetherOf(ops: readonly BatchCreate[], ask: (object: string, beside: WriteBeside[]) => readonly string[] | undefined): RowsTogether {
    const beside = [...new Map(ops.map(({ object, action }) => [`${action} ${object}`, { object, action } as WriteBeside])).values()];
    const answers = new Map<string, readonly string[] | undefined>();
    ops.forEach((op, i) => {
        if (op.action === 'create' && ops[i - 1]?.action === 'create' && ops[i - 1]?.object === op.object && !answers.has(op.object)) answers.set(op.object, ask(op.object, beside));
    });
    return (object) => answers.get(object);
}

/**
 * How many operations from `from` on one insert may store: creates of one
 * object that follow one another, name no operation among themselves, and
 * agree on the fields the engine asks for. 1 when they go one by one.
 */
export function createRunLength(ops: readonly BatchCreate[], from: number, together: RowsTogether | undefined): number {
    const first = ops[from]!;
    if (!together || first.action !== 'create' || ops[from + 1]?.action !== 'create' || ops[from + 1]?.object !== first.object) return 1;
    const alike = together(first.object);
    if (!alike) return 1;
    let end = from + 1;
    for (; end < ops.length; end++) {
        const op = ops[end]!;
        if (op.action !== 'create' || op.object !== first.object) break;
        if (alike.some((field) => !sameParent(op.data?.[field], first.data?.[field]))) break;
        if (Object.values(op.data ?? {}).some((value) => { const ref = refIndexOf(value); return typeof ref === 'number' && ref >= from; })) break;
    }
    return end - from;
}
