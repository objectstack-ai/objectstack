// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// A check judges the row that is written: every later reader of a write reads
// one image of the row. A row that would present a readable column that is not
// its own is reduced to its own columns, so no check weighs a value the write
// never keeps; an ordinary row is left as it is.

import { describe, it, expect } from 'vitest';
import { ObjectQL } from './engine.js';
import { writePayloadOwnKeys, writeDataOwnKeys } from './write-payload-own-keys.js';

function recordingDriver() {
    const creates: Array<Record<string, unknown>> = [];
    const updates: Array<Record<string, unknown>> = [];
    const store = new Map<string, Record<string, unknown>>();
    let n = 0;
    const idOf = (where: any): string | undefined => (typeof where?.id === 'string' ? where.id : where?.id?.$eq);
    const driver: any = {
        name: 'recording', version: '0.0.0', supports: {},
        async connect() {}, async disconnect() {}, async checkHealth() { return true; }, async execute() { return null; },
        async find() { return [...store.values()]; },
        async findOne() { return [...store.values()][0] ?? null; },
        async create(_o: string, data: Record<string, unknown>) { creates.push({ ...data }); const id = (data.id as string) ?? `rec_${++n}`; const row = { ...data, id }; store.set(id, row); return { ...row }; },
        async update(_o: string, id: string, data: Record<string, unknown>) { updates.push({ ...data }); const row = { ...(store.get(id) ?? { id }), ...data, id }; store.set(id, row); return { ...row }; },
        async updateMany(_o: string, _ast: unknown, data: Record<string, unknown>) { updates.push({ ...data }); for (const [id, row] of store) store.set(id, { ...row, ...data }); return store.size; },
        async delete() { return true; }, async deleteMany() { return 0; }, async count() { return store.size; },
        async bulkCreate(o: string, rows: Record<string, unknown>[]) { return Promise.all(rows.map((r) => driver.create(o, r))); },
        async bulkUpdate() { return []; }, async bulkDelete() {},
        async beginTransaction() { return { __trx: true, commit: async () => {}, rollback: async () => {} }; },
        async commit() {}, async rollback() {},
    };
    return { driver, creates, updates, store };
}

const RESERVED = '__proto__';

describe('writePayloadOwnKeys — a row reduced to the keys that are its own', () => {
    it('leaves a plain row as the same reference', () => {
        const row = { a: 1, b: { nested: true } };
        expect(writePayloadOwnKeys(row)).toBe(row);
    });

    it('leaves a null-prototype row as the same reference', () => {
        const row = Object.assign(Object.create(null), { a: 1 });
        expect(writePayloadOwnKeys(row)).toBe(row);
    });

    it('leaves a class instance as the same reference (its methods are not enumerable data)', () => {
        class Token { readonly kind = 'token'; hex() { return 'ab'; } }
        const row = new Token();
        expect(writePayloadOwnKeys(row)).toBe(row);
    });

    it('copies to own columns when the row would present a readable column that is not its own, dropping that value', () => {
        const row: Record<string, unknown> = { code: 'a' };
        Object.setPrototypeOf(row, { owner_id: 'x' });
        const out = writePayloadOwnKeys(row) as Record<string, unknown>;
        expect(out).not.toBe(row);
        expect(Object.getPrototypeOf(out)).toBe(Object.prototype);
        expect(Object.keys(out)).toEqual(['code']);
        expect(out.owner_id).toBeUndefined();
    });

    it('keeps a column that is already the row\'s own, and shares nested values', () => {
        const nested = { deep: 1 };
        const row: Record<string, unknown> = {};
        Object.defineProperty(row, RESERVED, { value: { owner_id: 'x' }, enumerable: true, writable: true, configurable: true });
        Object.defineProperty(row, 'profile', { value: nested, enumerable: true, writable: true, configurable: true });
        Object.setPrototypeOf(row, { owner_id: 'x' });
        const out = writePayloadOwnKeys(row) as Record<string, unknown>;
        expect(Object.keys(out).sort()).toEqual([RESERVED, 'profile'].sort());
        expect(out.profile).toBe(nested); // shallow: nested value is the same reference
    });

    it('writeDataOwnKeys maps a batch row by row', () => {
        const a: Record<string, unknown> = { code: 'a' };
        Object.setPrototypeOf(a, { owner_id: 'x' });
        const out = writeDataOwnKeys([a, { code: 'b' }]) as Record<string, unknown>[];
        expect(out[0].owner_id).toBeUndefined();
        expect(Object.keys(out[0])).toEqual(['code']);
    });

    it('writeDataOwnKeys hands back the caller\'s own array when no row changed', () => {
        const batch = [{ code: 'a' }, { code: 'b' }];
        expect(writeDataOwnKeys(batch)).toBe(batch);
    });
});

describe('the engine reads a written row by its own columns', () => {
    async function engine() {
        const ql = new ObjectQL();
        const rec = recordingDriver();
        ql.registerDriver(rec.driver, true);
        await ql.init();
        ql.registry.registerObject({
            name: 'wpk_doc',
            fields: {
                id: { name: 'id', type: 'text', primaryKey: true },
                code: { name: 'code', type: 'text' },
                owner_id: { name: 'owner_id', type: 'text' },
            },
        } as never, 'test');
        return { ql, ...rec };
    }

    // A row whose `owner_id` column is not one of its own columns.
    const shadowed = (code: string) => { const r: Record<string, unknown> = { code }; Object.setPrototypeOf(r, { owner_id: 'x' }); return r; };
    const SYS = { context: { isSystem: true } } as const;
    const recordOwner = (ql: any, seen: unknown[]) => ql.registerMiddleware(async (opCtx: any, next: any) => {
        for (const row of (Array.isArray(opCtx.data) ? opCtx.data : [opCtx.data])) seen.push(row?.owner_id);
        await next();
    }, { object: 'wpk_doc' });

    it('insert: the middleware reading the column, and the row the driver writes, read one image', async () => {
        const { ql, creates } = await engine();
        const seen: unknown[] = [];
        recordOwner(ql, seen);
        await ql.insert('wpk_doc', shadowed('a'), SYS);
        expect(seen, 'the judge reads no column the write does not carry').toEqual([undefined]);
        expect((creates.at(-1) as any).owner_id ?? null, 'the driver writes no owner the write did not carry').toBeNull();
    });

    it('update by id: the middleware and the row the driver writes read one image', async () => {
        const { ql, updates } = await engine();
        await ql.insert('wpk_doc', { id: 'r1', code: 'a' }, SYS);
        const seen: unknown[] = [];
        recordOwner(ql, seen);
        await ql.update('wpk_doc', shadowed('b'), { where: { id: 'r1' }, context: { isSystem: true } });
        expect(seen).toEqual([undefined]);
        expect((updates.at(-1) as any).code, 'the driver records the written patch').toBe('b');
        expect((updates.at(-1) as any).owner_id ?? null, 'and no column the write did not carry').toBeNull();
    });

    it('update with multi: the middleware and the row the driver writes read one image', async () => {
        const { ql, updates } = await engine();
        await ql.insert('wpk_doc', { id: 'r1', code: 'a' }, SYS);
        const seen: unknown[] = [];
        recordOwner(ql, seen);
        await ql.update('wpk_doc', shadowed('b'), { multi: true, where: {}, context: { isSystem: true } });
        expect(seen).toEqual([undefined]);
        expect((updates.at(-1) as any).code, 'the driver records the written patch').toBe('b');
        expect((updates.at(-1) as any).owner_id ?? null, 'and no column the write did not carry').toBeNull();
    });

    it('batch insert: every row the middleware and the driver read is one image', async () => {
        const { ql, creates } = await engine();
        const seen: unknown[] = [];
        recordOwner(ql, seen);
        await ql.insert('wpk_doc', [shadowed('a'), shadowed('b')], SYS);
        expect(seen).toEqual([undefined, undefined]);
        expect(creates.slice(-2).every((c) => ((c as any).owner_id ?? null) === null)).toBe(true);
    });
});
