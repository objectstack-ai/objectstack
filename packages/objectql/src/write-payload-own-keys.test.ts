// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// A check judges the row that is written: every later reader of a write reads
// one image of the row. A row that would present a readable column that is not
// its own is reduced to its own columns, so no check weighs a value the write
// never keeps. The row is always the write's own copy, so nothing the write puts
// into it comes back as the caller's value when the caller sends the row again.

import { describe, it, expect } from 'vitest';
import { ObjectQL } from './engine.js';
import { writePayloadOwnKeys, writeDataOwnKeys } from './write-payload-own-keys.js';

function recordingDriver() {
    const creates: Array<Record<string, unknown>> = [];
    const updates: Array<Record<string, unknown>> = [];
    const store = new Map<string, Record<string, unknown>>();
    let n = 0;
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
    it('copies a plain row, so that what the write puts into it stays out of the caller\'s', () => {
        const row = { a: 1, b: { nested: true } };
        const out = writePayloadOwnKeys(row);
        expect(out).not.toBe(row);
        expect(out).toEqual(row);
        expect(out.b).toBe(row.b);
    });

    it('copies a null-prototype row to a plain record', () => {
        const row = Object.assign(Object.create(null), { a: 1 });
        const out = writePayloadOwnKeys(row);
        expect(out).not.toBe(row);
        expect(Object.getPrototypeOf(out)).toBe(Object.prototype);
        expect(out).toEqual({ a: 1 });
    });

    it('reduces a class instance to a plain record, keeping its own data and dropping what it reads through its prototype', () => {
        class Token { readonly kind = 'token'; get owner_id() { return 'x'; } hex() { return 'ab'; } }
        const row = new Token() as unknown as Record<string, unknown>;
        const out = writePayloadOwnKeys(row) as Record<string, unknown>;
        expect(out).not.toBe(row);
        expect(Object.getPrototypeOf(out)).toBe(Object.prototype);
        expect(Object.keys(out)).toEqual(['kind']);
        expect(out.owner_id, 'a value read only through the prototype is not carried').toBeUndefined();
    });

    it('reduces a row to its own columns when its prototype is not a plain object', () => {
        const row: Record<string, unknown> = { code: 'a' };
        Object.setPrototypeOf(row, []);
        const out = writePayloadOwnKeys(row) as Record<string, unknown>;
        expect(out).not.toBe(row);
        expect(Object.getPrototypeOf(out)).toBe(Object.prototype);
        expect(Object.keys(out)).toEqual(['code']);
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

    it('writeDataOwnKeys hands back a new batch of new rows, in the same order', () => {
        const batch = [{ code: 'a' }, { code: 'b' }];
        const out = writeDataOwnKeys(batch);
        expect(out).toEqual(batch);
        expect(out).not.toBe(batch);
        out.forEach((row, i) => expect(row).not.toBe(batch[i]));
    });

    it('writeDataOwnKeys returns a value that is no row as it is', () => {
        for (const value of [null, undefined, 'x', 7]) expect(writeDataOwnKeys(value)).toBe(value);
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

    // A row that carries `owner_id` only through its prototype (a getter, not an
    // own column).
    class Shadow { get owner_id() { return 'x'; } }
    const instanceRow = (code: string) => Object.assign(new Shadow(), { code }) as unknown as Record<string, unknown>;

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

    it('insert: a row that reads its owner only through its prototype reaches the judge and the driver as its own columns', async () => {
        const { ql, creates } = await engine();
        const seen: unknown[] = [];
        recordOwner(ql, seen);
        await ql.insert('wpk_doc', instanceRow('a'), SYS);
        expect(seen).toEqual([undefined]);
        expect((creates.at(-1) as any).owner_id ?? null).toBeNull();
    });

    it('update by id: the same, through the update door', async () => {
        const { ql, updates } = await engine();
        await ql.insert('wpk_doc', { id: 'r1', code: 'a' }, SYS);
        const seen: unknown[] = [];
        recordOwner(ql, seen);
        await ql.update('wpk_doc', instanceRow('b'), { where: { id: 'r1' }, context: { isSystem: true } });
        expect(seen).toEqual([undefined]);
        expect((updates.at(-1) as any).code).toBe('b');
        expect((updates.at(-1) as any).owner_id ?? null).toBeNull();
    });

    // [#48146] A middleware fills the owner into the row it is handed, as the security
    // plugin does. The caller's object must not keep it: an import sends it again.
    const stampOwner = (ql: any) => ql.registerMiddleware(async (opCtx: any, next: any) => {
        for (const row of (Array.isArray(opCtx.data) ? opCtx.data : [opCtx.data])) row.owner_id = 'platform';
        await next();
    }, { object: 'wpk_doc' });
    const doors: Array<[string, (ql: any, row: Record<string, unknown>) => Promise<unknown>]> = [
        ['insert, one row', (ql, row) => ql.insert('wpk_doc', row, SYS)],
        ['insert, several rows', (ql, row) => ql.insert('wpk_doc', [row], SYS)],
        ['insertMany', (ql, row) => ql.insertMany('wpk_doc', [row], SYS)],
        ['update by id', (ql, row) => ql.update('wpk_doc', row, { where: { id: 'r1' }, ...SYS })],
        ['update with multi', (ql, row) => ql.update('wpk_doc', row, { multi: true, where: {}, ...SYS })],
    ];
    for (const [door, write] of doors) {
        it(`what a middleware puts into the row is stored and is not in the caller's row: ${door}`, async () => {
            const { ql, creates, updates } = await engine();
            await ql.insert('wpk_doc', { id: 'r1', code: 'a' }, SYS);
            stampOwner(ql);
            const row = { code: 'b' };
            await write(ql, row);
            expect(row).toEqual({ code: 'b' });
            expect(((door.startsWith('update') ? updates : creates).at(-1) as any).owner_id).toBe('platform');
        });
    }
});
