// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** The one order key an engine stand-in honours, as `SysMetadataRepository` spells it. */
export type EngineOrder = ReadonlyArray<{ field: string; order: 'asc' | 'desc' }>;

/**
 * The rows in the order the caller asked for, by numeric keys.
 *
 * [#44844] The history counters ask for the newest row alone (`orderBy`
 * descending, `limit: 1`), so a stand-in that honours the bound and not the
 * order answers the oldest row and numbers every save alike. A key that is not
 * a number is refused, never guessed at.
 */
export function inOrder<T extends object>(rows: readonly T[], orderBy: EngineOrder | undefined): T[] {
    const valueOf = (row: T, field: string): number => {
        const value = (row as Record<string, unknown>)[field];
        if (typeof value !== 'number') throw new Error(`stand-in engine: ordering by the non-numeric '${field}' is not implemented`);
        return value;
    };
    const ordered = [...rows];
    for (const { field, order } of [...(orderBy ?? [])].reverse()) {
        ordered.sort((a, b) => (valueOf(a, field) - valueOf(b, field)) * (order === 'desc' ? -1 : 1));
    }
    return ordered;
}
