// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** The one order key an engine stand-in honours, as `SysMetadataRepository` spells it. */
export type EngineOrder = ReadonlyArray<{ field: string; order: 'asc' | 'desc' }>;

/**
 * Sort `rows` in place into the order the caller asked for, by numeric keys.
 *
 * [#44844] The history counters ask for the newest row alone (`orderBy`
 * descending, `limit: 1`), so a stand-in that honours the bound and not the
 * order answers the oldest row and numbers every save alike. A key that is not
 * a number is refused, never guessed at.
 *
 * In place, so a stand-in still answers the rows IT filtered: what the
 * `limit` gate (`check:objectql-double-limit`) drives, which cannot see through
 * a value this module hands back.
 */
export function sortAsAsked(rows: object[], orderBy: EngineOrder | undefined): void {
    const valueOf = (row: object, field: string): number => {
        const value = (row as Record<string, unknown>)[field];
        if (typeof value !== 'number') throw new Error(`stand-in engine: ordering by the non-numeric '${field}' is not implemented`);
        return value;
    };
    for (const { field, order } of [...(orderBy ?? [])].reverse()) {
        rows.sort((a, b) => (valueOf(a, field) - valueOf(b, field)) * (order === 'desc' ? -1 : 1));
    }
}
