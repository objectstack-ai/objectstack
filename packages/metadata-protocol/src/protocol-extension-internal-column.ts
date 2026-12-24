// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44447, ADR-0146 D3, "The interface stage"] An administrator's extension of a
 * platform object names no column the platform declares `internal: true`.
 *
 * The value of such a column is never returned on a generic data exit. The
 * object's own formulas, defaults and rules are evaluated on the whole row, so
 * the author of an object decides what they read. Users and Organizations are
 * the platform's, and their extension is an administrator's: naming the column
 * is refused at the save, wherever in the body the name stands, so no reader of
 * expressions has to know every slot that takes one.
 *
 * Asked only where the organization customization package extends a kernel
 * object. Pure: no I/O, no throw.
 */

const isRecord = (v: unknown): v is Record<string, unknown> =>
    v !== null && typeof v === 'object' && !Array.isArray(v);

/** Where an extension names an internal column of the object it extends. */
export interface InternalColumnMention {
    /** The path in the item, e.g. `fields.note__c.expression.source`. */
    path: string;
    column: string;
}

/** The first place `item` names a column `owner` declares `internal: true`, or `undefined`. */
export function internalColumnMention(item: Record<string, unknown>, owner: unknown): InternalColumnMention | undefined {
    const fields = isRecord(owner) && isRecord(owner.fields) ? owner.fields : {};
    const columns = Object.keys(fields).filter((name) => isRecord(fields[name]) && fields[name].internal === true);
    if (columns.length === 0) return undefined;
    const names = new RegExp(`(?<![A-Za-z0-9_])(${columns.join('|')})(?![A-Za-z0-9_])`);

    const pending: Array<{ value: unknown; path: string }> = Object.entries(item).map(([key, value]) => ({ value, path: key }));
    const seen = new WeakSet<object>();
    while (pending.length > 0) {
        const { value, path } = pending.shift()!;
        const hit = typeof value === 'string' ? names.exec(value) : null;
        if (hit) return { path, column: hit[1]! };
        if (value === null || typeof value !== 'object' || seen.has(value)) continue;
        seen.add(value);
        for (const [key, inner] of Object.entries(value)) {
            pending.push({ value: inner, path: Array.isArray(value) ? `${path}[${key}]` : `${path}.${key}` });
        }
    }
    return undefined;
}
