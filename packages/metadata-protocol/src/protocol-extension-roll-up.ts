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
 * A save is judged on the package's roll-ups on the OTHER of the two objects as
 * well: one that is computed today and names a field this save takes away, or
 * changes so that it no longer fits, is refused at that field. A request that
 * writes both extensions (an install) states them, and each is judged with the
 * other in place, whichever is written first.
 *
 * The judgement of the declaration is `@objectstack/objectql`'s
 * (`SchemaRegistry#rollUpRefusal`), reached through the registry the doors hold;
 * a registry without the member leaves it unasked. No I/O.
 */

import { isUniqueDeclared } from '@objectstack/spec/data';
import { EXTENSIBLE_IDENTITY_OBJECTS } from '@objectstack/spec/system';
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

/** The fields `packageId` adds to `target` now. */
function addedNow(registry: ObjectExtensionRegistry, target: string, packageId: string): Record<string, unknown> {
    const added: Record<string, unknown> = {};
    for (const { packageId: by, definition } of registry.getObjectContributors?.(target) ?? []) {
        if (by === packageId && isRecord(definition) && isRecord(definition.fields)) Object.assign(added, definition.fields);
    }
    return added;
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
    for (const name of Object.keys(addedNow(registry, target, packageId))) delete kept[name];
    return { ...served, fields: { ...kept, ...fields } };
}

interface DeclaredRollUp { name: string; ops: { object: string; function: string; filter?: unknown } }

/** The roll-ups among `fields` that name a child object and a function. */
function rollUpsOf(fields: Record<string, unknown>): DeclaredRollUp[] {
    return Object.entries(fields).flatMap(([name, field]) => {
        const ops = isRecord(field) && field.type === 'summary' ? field.summaryOperations : undefined;
        return isRecord(ops) && typeof ops.object === 'string' && typeof ops.function === 'string'
            ? [{ name, ops: ops as DeclaredRollUp['ops'] }] : [];
    });
}

/** The added field of `target` whose own change in `fields`, or whose going, is enough for `refuses`; `undefined` when no single one is. */
function fieldThatBreaks(
    now: Record<string, unknown>,
    fields: Record<string, unknown>,
    refuses: (fields: Record<string, unknown>) => boolean,
): string | undefined {
    return Object.keys({ ...now, ...fields }).find((name) => {
        const { [name]: _before, ...others } = now;
        return refuses(name in fields ? { ...others, [name]: fields[name] } : others);
    });
}

/**
 * The first roll-up `packageId` has on an object of the two that the request does
 * not write (`written`), and that this save of `target` would leave uncomputable:
 * refused over the objects as saved (`schemaOf`), and not over them as served now.
 */
function rollUpElsewhereRefusal(
    target: string,
    written: ReadonlyMap<string, Record<string, unknown>>,
    packageId: string,
    registry: ObjectExtensionRegistry,
    schemaOf: (name: string) => unknown,
): { path: string; message: string } | undefined {
    for (const object of EXTENSIBLE_IDENTITY_OBJECTS) {
        if (written.has(object)) continue;
        for (const { packageId: by, definition } of registry.getObjectContributors?.(object) ?? []) {
            if (by !== packageId || !isRecord(definition) || !isRecord(definition.fields)) continue;
            for (const { name, ops } of rollUpsOf(definition.fields)) {
                const refused = registry.rollUpRefusal?.({ ...ops, parent: object }, schemaOf);
                if (!refused || registry.rollUpRefusal?.({ ...ops, parent: object }, (of) => registry.getObject?.(of))) continue;
                const at = fieldThatBreaks(addedNow(registry, target, packageId), written.get(target) ?? {}, (fields) =>
                    registry.rollUpRefusal?.({ ...ops, parent: object }, (of) =>
                        (of === target ? withFields(registry, target, packageId, fields) : schemaOf(of))) !== undefined);
                return {
                    path: at === undefined ? 'fields' : `fields.${at}`,
                    message: `roll-up '${name}' on '${object}' reads this object, and could no longer be computed: `
                        + `${refused.reason}. Take the roll-up away or correct it first, and publish that.`,
                };
            }
        }
    }
    return undefined;
}

/** The first roll-up `item` declares, or would break elsewhere, that is refused, with the path in the item and what is wrong; else `undefined`. */
export function extensionRollUpRefusal(
    item: Record<string, unknown>,
    target: string,
    packageId: string,
    registry: ObjectExtensionRegistry,
    requestExtensions: readonly unknown[] = [],
): { path: string; message: string } | undefined {
    const fields = isRecord(item.fields) ? item.fields : {};
    const written = new Map<string, Record<string, unknown>>();
    for (const extension of [...requestExtensions, { extend: target, fields }]) {
        if (!isRecord(extension) || typeof extension.extend !== 'string') continue;
        written.set(extension.extend, isRecord(extension.fields) ? extension.fields : {});
    }
    const schemaOf = (name: string): unknown => {
        const added = written.get(name);
        return added ? withFields(registry, name, packageId, added) : registry.getObject?.(name);
    };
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
        const ops = rollUpsOf({ [name]: field })[0]?.ops;
        if (!ops) continue;
        const refused = registry.rollUpRefusal?.({ ...ops, parent: target }, schemaOf);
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
    return rollUpElsewhereRefusal(target, written, packageId, registry, schemaOf);
}
