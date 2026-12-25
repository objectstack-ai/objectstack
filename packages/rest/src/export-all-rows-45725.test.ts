// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45725] An export holds every row that matches, or it is no file.
 *
 *  - Without `limit` the door stopped at 10,000 rows and told the audit log
 *    only. It now goes on to `EXPORT_MAX_ROWS`.
 *  - A read that failed after rows had been written answered a 200 with the
 *    rows so far, on a stream that never ended. It now answers its error.
 *
 * Over the real HTTP server, because what a handler that throws after a write
 * answers is the server's to decide.
 */

import { describe, it, expect, vi } from 'vitest';
import { HonoHttpServer } from '@objectstack/plugin-hono-server';
import { EXPORT_MAX_ROWS } from '@objectstack/spec/api';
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

function boot(total: number, failAt = Infinity, failure: unknown = new Error('connection lost')) {
    const recordDataExport = vi.fn().mockResolvedValue(undefined);
    const protocol: any = {
        getMetaItems: vi.fn().mockResolvedValue({ items: [TASK] }),
        getMetaItem: vi.fn().mockResolvedValue({ type: 'object', name: 'task', item: TASK }),
        findData: vi.fn(async ({ query: { offset = 0, limit } }: any) => {
            if (offset >= failAt) throw failure;
            const records = Array.from({ length: Math.max(0, Math.min(limit, total - offset)) },
                (_, i) => ({ id: String(offset + i + 1), title: `t${offset + i + 1}` }));
            return { object: 'task', records, total, hasMore: offset + records.length < total };
        }),
    };
    const server = new HonoHttpServer(0);
    const rest = new RestServer(server as any, protocol, { api: { requireAuth: false } } as any);
    (rest as any).resolveExecCtx = async () => ({ userId: 'u_export' });
    (rest as any).resolveAuditService = async () => ({ recordDataExport });
    rest.registerRoutes();
    const app = server.getRawApp();
    const get = async (query: string): Promise<Response> =>
        app.fetch(new Request(`http://local/api/v1/data/task/export?page=5000&${query}`));
    return { get, recordDataExport };
}

const lines = async (res: Response) => (await res.text()).trim().split('\r\n').slice(1);

describe('[#45725] an export without `limit` holds every matching row', () => {
    it('csv: 12,000 of 12,000, each once', async () => {
        const res = await boot(12_000).get('format=csv');
        expect(res.status).toBe(200);
        const rows = await lines(res);
        expect(rows).toHaveLength(12_000);
        expect(new Set(rows).size).toBe(12_000);
    });

    it.each([
        // The most rows a styled workbook had before, styled as before.
        [10_000, 'applied'],
        [12_000, 'dropped'],
    ])('xlsx: %i rows, colours %s', async (total, styles) => {
        const res = await boot(total).get('format=xlsx');
        expect(res.headers.get('x-export-styles')).toBe(styles);
        const ws = (await loadXlsxWorkbook(Buffer.from(await res.arrayBuffer()))).worksheets[0];
        expect(ws.rowCount).toBe(total + 1);
    });

    it('stops at the ceiling, and the audit log hears of it', async () => {
        const { get, recordDataExport } = boot(EXPORT_MAX_ROWS + 1);
        const res = await get('format=csv');
        expect(res.headers.get('x-export-limit')).toBe(String(EXPORT_MAX_ROWS));
        expect(await lines(res)).toHaveLength(EXPORT_MAX_ROWS);
        expect(recordDataExport).toHaveBeenCalledWith(expect.objectContaining({
            rowCount: EXPORT_MAX_ROWS, truncated: true, outcome: 'succeeded',
        }));
    });

    it('a limit of the caller is kept', async () => {
        expect(await lines(await boot(12_000).get('format=csv&limit=10000'))).toHaveLength(10_000);
    });
});

describe('[#45725] a read that fails after rows were written answers its error', () => {
    it.each(['csv', 'json', 'xlsx'])('%s', async (format) => {
        const { get, recordDataExport } = boot(12_000, 5_000);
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
        const res = await boot(12_000, 5_000, refusal).get('format=csv');
        expect(res.status).toBe(403);
        expect(await res.json()).toMatchObject({ code: 'PERMISSION_DENIED' });
    });
});
