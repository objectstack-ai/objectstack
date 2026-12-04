// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The object save door refuses a field whose inline `options` declare one
 * `value` twice, the verdict a shared `picklist` with a repeated value meets
 * at registration. The rule lives in the field's spec parse
 * (`findRepeatedOptionValue`), and `saveMetaItem` parses with `ObjectSchema`,
 * so the door answers `422 INVALID_METADATA` located at the repeated entry and
 * stores nothing: the same refusal `os validate` and `os build` meet, from the
 * same rule.
 */
// Pays the lint root's first load at collection, never inside a clocked case.
import './lint-root-preload.testkit.js';
import { describe, expect, it } from 'vitest';
import { assertEngineDeleteDispatch, assertEngineUpdateDispatch, assertEngineFindOnePredicate, type EngineFindOneQueryInput } from '@objectstack/metadata-core';
import { ObjectStackProtocolImplementation } from './protocol.js';

const TEST_PKG = 'test_pkg';

/** The engine surface the repository write path touches (as the container-issue-descent harness). */
function makeProtocol() {
    const rows = new Map<string, Record<string, unknown>>();
    let nextId = 0;
    const engine: any = {
        async findOne(object: string, query?: EngineFindOneQueryInput) {
            assertEngineFindOnePredicate(object, query); return null; },
        async find() { return []; },
        async insert(table: string, data: Record<string, unknown>) {
            nextId += 1;
            if (table === 'sys_metadata') rows.set(`${data.type}|${data.name}`, data);
            return { id: `r_${nextId}` };
        },
        async update(_t: string, data: Record<string, unknown>, opts?: Record<string, unknown>) {
            assertEngineUpdateDispatch(data, opts);
            return { id: null };
        },
        async delete(_t: string, opts?: Record<string, unknown>) {
            assertEngineDeleteDispatch(opts);
            return { deleted: 0 };
        },
        // [#38174] a create names an installed writable package (ADR-0070 D1).
        registry: { registerItem: () => {}, registerObject: () => {}, getPackage: (id: string) => (id === TEST_PKG ? { manifest: { id } } : undefined) },
    };
    const protocol: any = new ObjectStackProtocolImplementation(engine, () => new Map());
    return { protocol, rows };
}

async function rejection(promise: Promise<unknown>): Promise<any> {
    try {
        await promise;
    } catch (err) {
        return err;
    }
    throw new Error('expected the save to be rejected, but it resolved');
}

const objectWith = (options: Array<Record<string, unknown>>) => ({
    name: 'repairs_probe_dup',
    label: 'Dup',
    sharingModel: 'private',
    fields: {
        name: { type: 'text', label: 'Name' },
        s: { type: 'select', label: 'S', options },
    },
});

describe('the save door refuses inline options that repeat a value', () => {
    it.each(['publish', 'draft'] as const)('a %s save of the card repro answers 422 INVALID_METADATA at the repeated entry, and nothing is stored', async (mode) => {
        const { protocol, rows } = makeProtocol();

        const err = await rejection(protocol.saveMetaItem({
            type: 'object',
            name: 'repairs_probe_dup',
            packageId: TEST_PKG,
            mode,
            item: objectWith([{ value: 'a', label: 'A' }, { value: 'a', label: 'A2' }]),
        }));

        expect(err.code).toBe('INVALID_METADATA');
        expect(err.status).toBe(422);
        expect(err.issues).toEqual([expect.objectContaining({ path: 'fields.s.options.1.value', code: 'custom' })]);
        expect(err.issues[0].message.startsWith("This field's `options` would carry the value 'a' twice")).toBe(true);
        expect(rows.size).toBe(0);
    });

    it('control: the same object with distinct values saves', async () => {
        const { protocol, rows } = makeProtocol();

        const result = await protocol.saveMetaItem({
            type: 'object',
            name: 'repairs_probe_dup',
            packageId: TEST_PKG,
            item: objectWith([{ value: 'a', label: 'A' }, { value: 'b', label: 'A2' }]),
        });

        expect(result.success).toBe(true);
        expect(rows.size).toBe(1);
    });
});
