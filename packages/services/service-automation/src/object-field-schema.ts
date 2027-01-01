// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { isMultiValueField } from '@objectstack/spec/data';

/**
 * #1928 — normalize an ObjectQL object's `fields` (a name-keyed map, or an
 * array of `{name, type}`) into the `{ fields, fieldTypes }` shape the flow
 * condition validator consumes. Fields whose `type` isn't a string are still
 * listed (so existence checks work) but contribute no type (→ treated as `dyn`).
 * Returns `undefined` when there is nothing usable. Exported for unit testing.
 *
 * [#36167] `multiValueFields`: the fields whose stored value is a list, read
 * through `isMultiValueField` (`@objectstack/spec/data`) — an inherently-multi
 * option type, or a multi-capable type declared `multiple: true`, which the
 * type alone does not say. The validator's `ExprSchemaHint.multiValueFields`,
 * so a `==` / `!=` between such a field and a scalar is reported.
 */
export function parseObjectFieldSchema(
    fieldsDef: unknown,
): { fields: string[]; fieldTypes: Record<string, string>; multiValueFields: string[] } | undefined {
    if (!fieldsDef || typeof fieldsDef !== 'object') return undefined;
    const fields: string[] = [];
    const fieldTypes: Record<string, string> = {};
    const multiValueFields: string[] = [];
    const add = (n: string, def: unknown): void => {
        fields.push(n);
        const { type: t, multiple } = (def ?? {}) as { type?: unknown; multiple?: unknown };
        if (typeof t !== 'string') return;
        fieldTypes[n] = t;
        if (isMultiValueField({ type: t, multiple: multiple === true })) multiValueFields.push(n);
    };
    if (Array.isArray(fieldsDef)) {
        for (const f of fieldsDef as Array<Record<string, unknown>>) {
            const n = (f as { name?: unknown })?.name;
            if (typeof n !== 'string') continue;
            add(n, f);
        }
    } else {
        for (const [n, def] of Object.entries(fieldsDef as Record<string, unknown>)) add(n, def);
    }
    return { fields, fieldTypes, multiValueFields };
}
