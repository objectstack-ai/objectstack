// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** The objects that tell which rows a seed load created (#47862): its own record, and the audit log. */
export const SEED_HISTORY_OBJECTS: readonly string[] = ['sys_seed_landed_key', 'sys_audit_log'];

/**
 * What one of {@link SEED_HISTORY_OBJECTS} holds when a seed load created the
 * rows of `tables` that `seeded` admits: what a suite whose loader is a double,
 * or whose rows were there before the test began, answers the purge's reads
 * with. `undefined` for any other object.
 */
export function seedLoadHistory(
    object: string,
    query: { where?: Record<string, unknown> } | undefined,
    tables: Record<string, ReadonlyArray<Record<string, unknown>>>,
    seeded: (row: Record<string, unknown>) => boolean = () => true,
): Array<Record<string, any>> | undefined {
    if (!SEED_HISTORY_OBJECTS.includes(object)) return undefined;
    const { object_name: of, organization_id: organization } = query?.where ?? {};
    return (tables[String(of)] ?? [])
        .filter((row) => seeded(row) && (organization === undefined || row.organization_id === organization))
        .map((row) => (object === 'sys_audit_log'
            ? { id: `created-${String(row.id)}`, object_name: of, action: 'create', record_id: row.id, user_id: null }
            : {
                id: `landed-${String(row.id)}`, object_name: of, seed_key: JSON.stringify([['id', String(row.id)]]),
                record_id: row.id, organization_id: row.organization_id,
            }));
}
