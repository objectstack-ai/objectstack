// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44447, ADR-0146 D3, "The interface stage"] The roll-up `summary` fields of an
 * administrator's extension of Users or Organizations.
 *
 * A roll-up is recomputed by the writes of its child records, where the
 * author of the field sees no error. So the save refuses one that names
 * a column the platform never returns, one the engine could not compute, and one
 * declared unique, on the field or in an index: the value is computed, two
 * people reach the same one, and the write that computes it fails.
 *
 * The judgement of the declaration is `@objectstack/objectql`'s
 * (`SchemaRegistry#rollUpRefusal`), reached through the registry the doors hold;
 * a registry without the member leaves it unasked. No I/O.
 */

import { isUniqueDeclared } from '@objectstack/spec/data';
import { valuesOf } from './protocol-extension-internal-column.js';
import type { ObjectExtensionRegistry } from './protocol-object-extension-item.js';

const isRecord = (v: unknown): v is Record<string, unknown> =>
    v !== null && typeof v === 'object' && !Array.isArray(v);

const head = (name: unknown): unknown => (typeof name === 'string' ? name.split('.')[0] : name);

/** The path of the first place `filter` names `column`, as a key or as a `{ $field }` comparand; `''` when none is found. */
function pathInFilter(filter: unknown, column: string | undefined): string {
    if (column === undefined || !isRecord(filter)) return '';
    for (const { value, path, keys } of valuesOf(filter)) {
        const key = keys[keys.length - 1];
        if (head(key) === column || (key === '$field' && head(value) === column)) return `.${path}`;
    }
    return '';
}

/** The path of `unique` in the first unique index of `item` that names `field`. */
function uniqueIndexOver(item: Record<string, unknown>, field: string): string | undefined {
    const indexes = Array.isArray(item.indexes) ? item.indexes : [];
    const at = indexes.findIndex((index) =>
        isRecord(index) && isUniqueDeclared(index.unique) && Array.isArray(index.fields) && index.fields.includes(field));
    return at === -1 ? undefined : `indexes[${at}].unique`;
}

/** `target` as it would be served with `fields` in place of what `packageId` adds to it now. */
function withFields(
    registry: ObjectExtensionRegistry,
    target: string,
    packageId: string,
    fields: Record<string, unknown>,
): unknown {
    const served = registry.getObject?.(target);
    if (!isRecord(served) || !isRecord(served.fields)) return served;
    const kept = { ...served.fields };
    for (const { packageId: by, definition } of registry.getObjectContributors?.(target) ?? []) {
        if (by !== packageId || !isRecord(definition) || !isRecord(definition.fields)) continue;
        for (const name of Object.keys(definition.fields)) delete kept[name];
    }
    return { ...served, fields: { ...kept, ...fields } };
}

/** The first roll-up field of `item` that is refused, with the path in the item and what is wrong; else `undefined`. */
export function extensionRollUpRefusal(
    item: Record<string, unknown>,
    target: string,
    packageId: string,
    registry: ObjectExtensionRegistry,
): { path: string; message: string } | undefined {
    const fields = isRecord(item.fields) ? item.fields : {};
    const schemaOf = (name: string): unknown =>
        (name === target ? withFields(registry, target, packageId, fields) : registry.getObject?.(name));
    for (const [name, field] of Object.entries(fields)) {
        if (!isRecord(field) || field.type !== 'summary') continue;
        const unique = isUniqueDeclared(field.unique) ? `fields.${name}.unique` : uniqueIndexOver(item, name);
        if (unique !== undefined) {
            return {
                path: unique,
                message: `roll-up '${name}' cannot be unique, on the field or in an index: its value is computed, and two records `
                    + 'with the same value would refuse the write that computes it. Remove `unique`.',
            };
        }
        const ops = field.summaryOperations;
        if (!isRecord(ops) || typeof ops.object !== 'string' || typeof ops.function !== 'string') continue;
        const refused = registry.rollUpRefusal?.({ ...(ops as { object: string; function: string }), parent: target }, schemaOf);
        if (!refused) continue;
        const at = `fields.${name}.summaryOperations.${refused.key}`;
        return {
            path: refused.key === 'filter' ? `${at}${pathInFilter(ops.filter, refused.column)}` : at,
            message: refused.withheld
                ? `roll-up '${name}' is refused: ${refused.reason}. Use another field.`
                : `roll-up '${name}' cannot be computed: ${refused.reason}. Each write of a '${ops.object}' record would then `
                    + 'fail. Correct the roll-up.',
        };
    }
    return undefined;
}
