// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** The object a seed load records the rows it created in (#47862). */
export const LANDED_KEY_OBJECT = 'sys_seed_landed_key';

/**
 * What {@link LANDED_KEY_OBJECT} holds when a seed load created the rows of
 * `tables` that `seeded` admits: what a suite whose loader is a double, or whose
 * rows were there before the test began, answers the purge's read with.
 */
export function landedSeedRows(
    tables: Record<string, ReadonlyArray<Record<string, unknown>>>,
    seeded: (row: Record<string, unknown>) => boolean = () => true,
): Array<Record<string, unknown>> {
    return Object.entries(tables).flatMap(([object, rows]) => rows.filter(seeded).map((row) => ({
        id: `landed-${String(row.id)}`,
        object_name: object,
        seed_key: JSON.stringify([['id', String(row.id)]]),
        record_id: row.id,
        organization_id: row.organization_id,
    })));
}
