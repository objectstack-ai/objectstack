// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44447, ADR-0146 D3, "The interface stage"] What an administrator's extension
 * of Users or Organizations may read of the record.
 *
 * Users and Organizations are the platform's, and their extension is an
 * administrator's, while a formula, a default and a rule are evaluated on the
 * whole row. So the save asks two things of the body:
 *
 *  - it names no column declared `internal: true`, whose value is never
 *    returned on a generic data exit;
 *  - an expression is CEL and names each field it reads, as in `record.email`:
 *    another dialect, a source CEL cannot read, a computed member name, and
 *    `record` or `previous` used as a value, are refused.
 *
 * Asked wherever in the body it stands, so no reader has to know every slot
 * that takes an expression, and only where the organization customization
 * package extends a kernel object. Pure: no I/O, no throw.
 */

import { parseCelToAst } from '@objectstack/formula';

const isRecord = (v: unknown): v is Record<string, unknown> =>
    v !== null && typeof v === 'object' && !Array.isArray(v);

/** Where an extension reads what it may not. */
export interface ExtensionReadRefusal {
    /** The path in the item, e.g. `fields.note__c.expression.source`. */
    path: string;
    /** The internal column named there; `undefined` where the expression is not CEL that names its fields. */
    column: string | undefined;
}

/** The roots an extension's expression reads the row under. */
const ROW_ROOTS: ReadonlySet<unknown> = new Set(['record', 'previous']);

const isRowRoot = (node: unknown): boolean => isRecord(node) && node.op === 'id' && ROW_ROOTS.has(node.args);

/**
 * What `node`, a CEL syntax tree, reads that it may not: one of `columns`,
 * `true` where it does not name the field, or `undefined`.
 */
function rowRead(node: unknown, columns: ReadonlySet<string>): string | true | undefined {
    if (Array.isArray(node)) {
        for (const inner of node) {
            const hit = rowRead(inner, columns);
            if (hit !== undefined) return hit;
        }
        return undefined;
    }
    if (!isRecord(node)) return undefined;
    if (isRowRoot(node)) return true;
    const member = node.op === '.' || node.op === '.?';
    if (!member && node.op !== '[]' && node.op !== '[?]') return rowRead(node.args, columns);

    const [receiver, key] = node.args as [unknown, unknown];
    const literal = isRecord(key) && key.op === 'value';
    const name = member ? key : literal ? key.args : undefined;
    if (typeof name === 'string' && columns.has(name)) return name;
    // A list or a map written out in the expression is no record: `{'a': 'A'}[record.grade]`.
    const written = isRecord(receiver) && (receiver.op === 'list' || receiver.op === 'map');
    if (!member && !literal && !written) return true;
    return (isRowRoot(receiver) ? undefined : rowRead(receiver, columns)) ?? (member ? undefined : rowRead(key, columns));
}

/** Every value in `root`, breadth first, with its path and the keys that lead to it. */
export function* valuesOf(root: Record<string, unknown>): Generator<{ value: unknown; path: string; keys: string[] }> {
    const pending = Object.entries(root).map(([key, value]) => ({ value, path: key, keys: [key] }));
    const seen = new WeakSet<object>();
    while (pending.length > 0) {
        const next = pending.shift()!;
        yield next;
        const { value, path, keys } = next;
        if (value === null || typeof value !== 'object' || seen.has(value)) continue;
        seen.add(value);
        for (const [key, inner] of Object.entries(value)) {
            pending.push({ value: inner, path: Array.isArray(value) ? `${path}[${key}]` : `${path}.${key}`, keys: [...keys, key] });
        }
    }
}

/**
 * The first place `item` names a column one of `definitions` declares
 * `internal: true`, or holds an expression that is not CEL or does not name its
 * fields; else `undefined`.
 *
 * `parsed` is the item through its own schema, which writes every expression as
 * `{ dialect, source }`: the one reading of which strings are expressions.
 */
export function extensionReadRefusal(
    item: Record<string, unknown>,
    parsed: Record<string, unknown>,
    definitions: readonly unknown[],
): ExtensionReadRefusal | undefined {
    const columns = new Set<string>();
    for (const definition of definitions) {
        const fields = isRecord(definition) && isRecord(definition.fields) ? definition.fields : {};
        for (const [name, field] of Object.entries(fields)) if (isRecord(field) && field.internal === true) columns.add(name);
    }

    const names = new RegExp(`(?<![A-Za-z0-9_])(${[...columns].join('|') || '(?!)'})(?![A-Za-z0-9_])`);
    for (const { value, path } of valuesOf(item)) {
        const hit = typeof value === 'string' ? names.exec(value) : null;
        if (hit) return { path, column: hit[1]! };
    }

    for (const { value, path, keys } of valuesOf(parsed)) {
        if (!isRecord(value) || typeof value.source !== 'string') continue;
        // The test the engine tells an expression default by (`isExpressionDefault`): any dialect, not the declared ones.
        if (value.dialect && value.dialect !== 'cel') return { path: `${path}.dialect`, column: undefined };
        const tree = parseCelToAst(value.source);
        const read = tree === null && value.dialect ? true : rowRead(tree, columns);
        if (read === undefined) continue;
        const written = keys.reduce<unknown>((at, key) => (at as Record<string, unknown> | undefined)?.[key], item);
        return { path: typeof written === 'string' ? path : `${path}.source`, column: read === true ? undefined : read };
    }
    return undefined;
}
