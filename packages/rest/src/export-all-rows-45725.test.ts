// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45725] An export holds every row that matches, or it is no file.
 *
 *  - Without `limit` the door stopped at 10,000 rows and told the audit log
 *    only. It now goes on to `EXPORT_MAX_ROWS`.
 *  - Pages by offset repeated a record for each one that was added in front of
 *    them meanwhile. The rest after the first page is now read by id.
 *  - A read that failed after rows had been written answered a 200 with the
 *    rows so far, on a stream that never ended. It now answers its error.
 *
 * Over the real HTTP server, because what a handler that throws after a write
 * answers is the server's to decide.
 */

import { afterEach, describe, it, expect, vi } from 'vitest';
import { HonoHttpServer } from '@objectstack/plugin-hono-server';
import { EXPORT_MAX_ROWS } from '@objectstack/spec/api';
import { planQueryReadWindow, resolveQueryReadLimits } from '@objectstack/types';
import { RestServer } from './rest-server';
// The server reaches `@objectstack/objectql` only through a dynamic import inside a
// handler; paid here at module scope so the first load lands during collection,
// not inside a clocked window (`pnpm check:test-source-alias`).
import '@objectstack/objectql';
import { loadXlsxWorkbook } from './xlsx-test-loader.js';

const TASK = {
    name: 'task',
    label: 'Task',
    fields: {
        id: { type: 'text', label: 'ID' },
        title: { type: 'text', label: 'Title' },
    },
};

interface Row { id?: string | null; title: string }
const rowsOf = (total: number): Row[] => Array.from({ length: total }, (_, i) => ({ id: String(i + 1), title: `t${i + 1}` }));

/** `failAt`: the read that fails, from 1. `between` runs after each read. `object`: what the definition adds.
 *  `counts`: whether the count of that read works; a failed one answers the total of the rows so far. */
function boot(table: Row[], { failAt = Infinity, failure = new Error('connection lost') as unknown, between = () => {}, object = {}, counts = (_read: number): boolean => true } = {}) {
    let reads = 0;
    const recordDataExport = vi.fn().mockResolvedValue(undefined);
    const protocol: any = {
        getMetaItems: vi.fn().mockResolvedValue({ items: [{ ...TASK, ...object }] }),
        getMetaItem: vi.fn().mockResolvedValue({ type: 'object', name: 'task', item: { ...TASK, ...object } }),
        findData: vi.fn(async ({ query: { offset = 0, limit, where, fields, count } }: any) => {
            reads += 1;
            // The deployment's read limits, judged as the platform's own `findData` judges them.
            planQueryReadWindow({ surface: 'list', object: 'task', limit, offset }, resolveQueryReadLimits());
            if (reads >= failAt) throw failure;
            const listed = where?.id ?? where?.$and?.[1].id;
            const ids = listed && new Set(listed.$in);
            // By id in no order, as a database answers without `orderBy`.
            const held = ids ? table.filter((row) => ids.has(row.id)).reverse() : table;
            const records = held.slice(offset, offset + limit).map((row) => (fields ? { ...('id' in row ? { id: row.id } : {}) } : row));
            const answer = count === false
                ? { object: 'task', records, hasMore: records.length === limit }
                : { object: 'task', records, ...(counts(reads)
                    ? { total: held.length, hasMore: offset + records.length < held.length }
                    : { total: offset + records.length, hasMore: false }) };
            between();
            return answer;
        }),
    };
    const server = new HonoHttpServer(0);
    const rest = new RestServer(server as any, protocol, { api: { requireAuth: false } } as any);
    (rest as any).resolveExecCtx = async () => ({ userId: 'u_export' });
    (rest as any).resolveAuditService = async () => ({ recordDataExport });
    rest.registerRoutes();
    const app = server.getRawApp();
    const get = async (query: string, page = 5_000): Promise<Response> =>
        app.fetch(new Request(`http://local/api/v1/data/task/export?page=${page}&${query}`));
    return { get, recordDataExport, findData: protocol.findData };
}

const lines = async (res: Response) => (await res.text()).trim().split('\r\n').slice(1);

describe('[#45725] an export without `limit` holds every matching row', () => {
    it('csv: 12,000 of 12,000, each once', async () => {
        const res = await boot(rowsOf(12_000)).get('format=csv');
        expect(res.status).toBe(200);
        const rows = await lines(res);
        expect(rows).toHaveLength(12_000);
        expect(rows).toEqual(rowsOf(12_000).map((row) => `${row.id},${row.title}`));
    });

    it.each([
        // The most rows a styled workbook had before, styled as before.
        [10_000, 'applied'],
        [12_000, 'dropped'],
    ])('xlsx: %i rows, colours %s', async (total, styles) => {
        const res = await boot(rowsOf(total)).get('format=xlsx');
        expect(res.headers.get('x-export-styles')).toBe(styles);
        const ws = (await loadXlsxWorkbook(Buffer.from(await res.arrayBuffer()))).worksheets[0];
        expect(ws.rowCount).toBe(total + 1);
    });

    it('asks for no more than the ceiling', async () => {
        const { get, findData } = boot(rowsOf(12_000));
        const res = await get('format=csv');
        expect(res.headers.get('x-export-limit')).toBe(String(EXPORT_MAX_ROWS));
        expect(Math.max(...findData.mock.calls.map(([{ query }]: any) => query.limit))).toBe(EXPORT_MAX_ROWS);
    });

    it('a limit of the caller is kept, and the audit log hears of it', async () => {
        const { get, recordDataExport } = boot(rowsOf(12_000));
        expect(await lines(await get('format=csv&limit=10000'))).toHaveLength(10_000);
        expect(recordDataExport).toHaveBeenCalledWith(expect.objectContaining({
            rowCount: 10_000, truncated: true, outcome: 'succeeded',
        }));
    });
});

describe('[#45725] the records that change while the file is written', () => {
    it('a record added in front of the others repeats none of them', async () => {
        const table = rowsOf(12_000);
        let added = 0;
        const { get, findData } = boot(table, { between: () => { table.unshift({ id: `new${++added}`, title: 'new' }); } });
        const rows = await lines(await get('format=csv'));
        expect(added).toBe(findData.mock.calls.length);
        expect(new Set(rows).size).toBe(rows.length);
        expect(rows.filter((row) => !row.startsWith('new'))).toEqual(rowsOf(12_000).map((row) => `${row.id},${row.title}`));
    });

    it('records deleted after they were listed are left out, and the ones behind them are there', async () => {
        const table = rowsOf(17_000);
        let reads = 0;
        // After the first page and the list of ids: all that the next read asks for.
        const { get } = boot(table, { between: () => { if (++reads === 2) table.splice(5_000, 5_000); } });
        const rows = await lines(await get('format=csv'));
        expect(rows).toHaveLength(12_000);
        expect(rows[5_000]).toBe('10001,t10001');
    });

    it('a record that no longer matches when it is read is left out', async () => {
        const { get, findData } = boot(rowsOf(12_000));
        await get(`format=csv&search=t&filter=${encodeURIComponent('{"title":{"$contains":"t"}}')}`);
        expect(findData.mock.calls.at(-1)?.[0].query).toMatchObject({
            search: 't',
            where: { $and: [{ title: { $contains: 't' } }, { id: { $in: expect.any(Array) } }] },
        });
    });

    it('an object whose records carry no id is read by offset', async () => {
        const { get, findData } = boot(rowsOf(12_000).map(({ title }) => ({ title })));
        expect(await lines(await get('format=csv&fields=title'))).toHaveLength(12_000);
        expect(findData.mock.calls.every(([{ query }]: any) => query.where === undefined)).toBe(true);
        // A table without the column is not asked for it.
        expect(findData.mock.calls.every(([{ query }]: any) => query.fields === undefined)).toBe(true);
    });

    it('records without an id behind the first page are read by offset too', async () => {
        const { get } = boot(rowsOf(12_000).map((row, i) => (i % 1_000 === 999 ? { ...row, id: null } : row)));
        expect(await lines(await get('format=csv', 500))).toHaveLength(12_000);
    });

    it('an object of an external datasource is read by offset: its service takes no long list of ids', async () => {
        const { get, findData } = boot(rowsOf(12_000), { object: { external: { remoteName: 'Tasks' } } });
        expect(await lines(await get('format=csv'))).toHaveLength(12_000);
        expect(findData.mock.calls.every(([{ query }]: any) => query.where === undefined)).toBe(true);
    });

    it('a read by id names at most 500 ids, whatever `page` says, and counts nothing', async () => {
        const { get, findData } = boot(rowsOf(12_000));
        await get('format=csv', 5_000);
        const byId = findData.mock.calls.map(([{ query }]: any) => query).filter((query: any) => query.where);
        expect(Math.max(...byId.map((query: any) => query.where.id.$in.length))).toBe(500);
        expect(byId.every((query: any) => query.count === false)).toBe(true);
    });

    it('a file from a list that was cut is not whole, also when a listed record is deleted', async () => {
        const table = rowsOf(12_000);
        let reads = 0;
        const { get, recordDataExport } = boot(table, { between: () => { if (++reads === 2) table.splice(9_000, 1); } });
        expect(await lines(await get('format=csv&limit=10000'))).toHaveLength(9_999);
        expect(recordDataExport).toHaveBeenCalledWith(expect.objectContaining({ rowCount: 9_999, truncated: true }));
    });
});

describe('[#45725] a deployment with read limits', () => {
    afterEach(() => { vi.unstubAllEnvs(); });

    it.each([
        ['a page size of 1,000', { OS_DATA_MAX_PAGE_SIZE: '1000' }],
        ['a page size below the 500 rows of a read', { OS_DATA_MAX_PAGE_SIZE: '300' }],
        ['a row budget as long as the list', { OS_DATA_QUERY_ROW_BUDGET: '12000' }],
        ['both', { OS_DATA_MAX_PAGE_SIZE: '1000', OS_DATA_QUERY_ROW_BUDGET: '12500' }],
    ])('%s: 12,000 of 12,000, each once', async (_name, env) => {
        for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
        const { get, recordDataExport } = boot(rowsOf(12_000));
        const res = await get('format=csv', 500);
        expect(res.status).toBe(200);
        expect(await lines(res)).toEqual(rowsOf(12_000).map((row) => `${row.id},${row.title}`));
        expect(recordDataExport).toHaveBeenCalledWith(expect.objectContaining({ truncated: false }));
    });

    it('a record added while the list is read page by page repeats none', async () => {
        vi.stubEnv('OS_DATA_MAX_PAGE_SIZE', '1000');
        const table = rowsOf(12_000);
        let added = 0;
        const { get } = boot(table, { between: () => { table.unshift({ id: `new${++added}`, title: 'new' }); } });
        const rows = (await lines(await get('format=csv', 500))).filter((row) => !row.startsWith('new'));
        expect(rows).toEqual(rowsOf(12_000).map((row) => `${row.id},${row.title}`));
    });

    // Records without an id, and an external object: 24 full pages, and no read past the budget.
    it.each(['12000', '12100'])('pages by offset: 12,000 records within a row budget of %s', async (budget) => {
        vi.stubEnv('OS_DATA_QUERY_ROW_BUDGET', budget);
        const { get } = boot(rowsOf(12_000), { object: { external: { remoteName: 'tasks' } } });
        const res = await get('format=csv', 500);
        expect(res.status).toBe(200);
        expect(await lines(res)).toHaveLength(12_000);
    });

    it('a source without a count: the whole file, or the refusal of the row budget', async () => {
        const source = () => boot(rowsOf(12_000), { object: { external: { remoteName: 'tasks' } }, counts: () => false });
        expect(await lines(await source().get('format=csv', 500))).toHaveLength(12_000);
        vi.stubEnv('OS_DATA_QUERY_ROW_BUDGET', '5000');
        const res = await source().get('format=csv', 500);
        expect(res.status).toBe(400);
        expect(await res.json()).toMatchObject({ code: 'QUERY_ROW_BUDGET_EXCEEDED' });
    });

    it.each([
        ['the page that ends at the budget', { external: { remoteName: 'tasks' } }, 10],
        ['the list of ids', {}, 2],
    ])('one failed count, of %s, ends no file at the row budget', async (_name, object, failed) => {
        vi.stubEnv('OS_DATA_QUERY_ROW_BUDGET', '5000');
        const { get, findData } = boot(rowsOf(12_000), { object, counts: (read) => read !== failed });
        const res = await get('format=csv', 500);
        expect(res.status).toBe(400);
        expect(await res.json()).toMatchObject({ code: 'QUERY_ROW_BUDGET_EXCEEDED' });
        // The failed count was the last read that the budget let through.
        expect(findData).toHaveBeenCalledTimes(failed + 1);
    });

    it.each([
        ['listed', {}],
        ['paged by offset', { external: { remoteName: 'tasks' } }],
    ])('%s: more records than the row budget are refused, also with a larger `limit`', async (_name, object) => {
        vi.stubEnv('OS_DATA_QUERY_ROW_BUDGET', '11999');
        for (const limit of ['', '&limit=100000']) {
            const res = await boot(rowsOf(12_000), { object }).get(`format=csv${limit}`, 500);
            expect(res.status).toBe(400);
            expect(await res.json()).toMatchObject({ code: 'QUERY_ROW_BUDGET_EXCEEDED' });
        }
    });

    it('a list longer than the row budget is refused in the budget\'s own words', async () => {
        vi.stubEnv('OS_DATA_QUERY_ROW_BUDGET', '5000');
        const res = await boot(rowsOf(12_000)).get('format=csv', 500);
        expect(res.status).toBe(400);
        expect(await res.json()).toMatchObject({ code: 'QUERY_ROW_BUDGET_EXCEEDED', error: expect.stringContaining('5000') });
    });

    it('a limit of the caller within the budget is served', async () => {
        vi.stubEnv('OS_DATA_QUERY_ROW_BUDGET', '5000');
        expect(await lines(await boot(rowsOf(12_000)).get('format=csv&limit=5000', 500))).toHaveLength(5_000);
    });
});

describe('[#45725] a file is bounded by its bytes', () => {
    it.each(['csv', 'json'])('%s: refused with the way out, and the reading stops', async (format) => {
        // 200 KB a record: 1,000 of them are more than the 150 MB.
        const long = 'x'.repeat(200_000);
        const { get, findData, recordDataExport } = boot(rowsOf(5_000).map((row) => ({ ...row, title: long })));
        const res = await get(`format=${format}`, 500);
        expect(res.status).toBe(413);
        expect(await res.json()).toMatchObject({ code: 'PAYLOAD_TOO_LARGE', error: expect.stringContaining('larger than 150 MB') });
        // The first page, the list of ids, and the page that went over.
        expect(findData).toHaveBeenCalledTimes(3);
        expect(recordDataExport).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'failed', status: 413 }));
        // The bound is reached only by writing over 150 MB: 0.8 s idle, 5.4 s on a busy CI runner.
    }, 30_000);
});

describe('[#45725] a read that fails after rows were written answers its error', () => {
    it.each(['csv', 'json', 'xlsx'])('%s', async (format) => {
        const { get, recordDataExport } = boot(rowsOf(12_000), { failAt: 3 });
        const res = await get(`format=${format}`);
        expect(res.status).toBe(500);
        const body = await res.text();
        expect(JSON.parse(body)).toHaveProperty('code');
        expect(body).not.toContain('t1');
        expect(recordDataExport).toHaveBeenCalledTimes(1);
        expect(recordDataExport).toHaveBeenCalledWith(expect.objectContaining({
            outcome: 'failed', rowCount: 5_000, status: 500,
        }));
    });

    it('with the status and the code it was refused with', async () => {
        const refusal = Object.assign(new Error('Not now'), { status: 403, code: 'PERMISSION_DENIED' });
        const res = await boot(rowsOf(12_000), { failAt: 3, failure: refusal }).get('format=csv');
        expect(res.status).toBe(403);
        expect(await res.json()).toMatchObject({ code: 'PERMISSION_DENIED' });
    });
});
