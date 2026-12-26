// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The ONE reading of "which names does this object resolve a field for" — the
 * set the data door's field-existence checks judge every query position
 * against, kept here (a pure schema derivation, the kind this module already
 * holds) so the engine's own read path can ask the SAME question without a
 * second list of names. This is a shape derivation, not business logic: it
 * reads an object schema's declared field names and the three the registry
 * resolves without declaring.
 *
 * Why it must be shared, not re-derived. The data door
 * (`POST /data/:object/query`, the analytics door) refuses a query name the
 * object does not declare with `INVALID_FIELD` / 400, by matching this set. The
 * engine applies the same rule at its own read path by asking THIS function.
 * One reading, so the two doors decide a name the one way.
 *
 * The set is the object's own declared field names (the MERGED schema the
 * registry serves, so the system columns `applySystemFields` materialises —
 * `owner_id`, the audit stamps, `organization_id` where provisioned — are
 * members) plus the three the registry resolves without declaring: `id`,
 * `created_at`, `updated_at`. A name without a dot is a member or it is out. A
 * dotted name (`owner_id.name`) is a path: it starts at a member, every segment
 * of it is made of letters, combining marks and digits of any script, `_` and
 * `-`, a segment that can qualify a column is plain ASCII, and the path leads
 * away from the object. This function answers the members; the reader that takes
 * a path judges the rest of it.
 */

/** What {@link resolveDeclaredFieldSet} answers, or `null` when nothing can be judged. */
export interface DeclaredFieldSet {
    /** Every name the object resolves a field for — declared names plus `id` / `created_at` / `updated_at`. */
    readonly known: ReadonlySet<string>;
    /** The object's declared field names, in declaration order (for a did-you-mean suggestion). */
    readonly declared: readonly string[];
    /** The object's field map, as declared. */
    readonly fields: Record<string, any>;
    /** The schema the set was read off. */
    readonly schema: any;
}

/**
 * The declared/resolvable field set of `schema`, or `null` when there is
 * nothing to judge a name with — no field map, a legacy ARRAY field map (whose
 * `Object.keys` are '0', '1', … and would reject every real name), or an empty
 * one. A `null` answer is the caller's to act on: the data door lets the query
 * through (it has already refused an unregistered object), while the engine's
 * MCP-facing guard refuses it (nothing can be judged, so nothing is served).
 */
export function resolveDeclaredFieldSet(schema: unknown): DeclaredFieldSet | null {
    const declared = (schema as { fields?: unknown } | null | undefined)?.fields;
    if (!declared || typeof declared !== 'object') return null;
    if (Array.isArray(declared)) return null;
    const fieldNames = Object.keys(declared as Record<string, unknown>);
    if (fieldNames.length === 0) return null;
    const known = new Set(fieldNames);
    known.add('id');
    known.add('created_at');
    known.add('updated_at');
    return { known, declared: fieldNames, fields: declared as Record<string, any>, schema };
}
