// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44103] `POST /data/:object/export`: the export's parameters in a JSON body.
 *
 * A filter that names 1,000 records does not fit in an address, so the GET is
 * refused before any handler runs. The POST is a second transport of the same
 * request, and that is what is pinned here: whatever the GET answers, a file or
 * a refusal, the POST answers too, for the same caller and the same parameters.
 * Each parity case drives BOTH doors and compares them, so a rule added to one
 * and not the other turns it red.
 *
 * The one thing the POST has of its own is the reading of a JSON value. A value
 * the GET could not carry is refused, never dropped: a dropped filter is an
 * export of every row, and looks like a good one.
 */

import { describe, it, expect, vi } from 'vitest';
import { HonoHttpServer } from '@objectstack/plugin-hono-server';
import { RestServer, DATA_EXPORT_PARAMS } from './rest-server.js';
import { DATA_EXPORT_POST_PARAMS } from './export-request-body.js';
// Pays `@objectstack/objectql`'s first load at collection, never inside a clocked case.
import '@objectstack/objectql';

const TASK = {
    name: 'task',
    label: 'Task',
    fields: {
        id: { name: 'id', type: 'text', label: 'ID' },
        title: { name: 'title', type: 'text', label: 'Title' },
        done: { name: 'done', type: 'boolean', label: 'Done' },
    },
};
const ROWS = [{ id: '1', title: 'alpha', done: true }, { id: '2', title: 'beta', done: false }];
const EXPORT = '/api/v1/data/:object/export';

interface BootOptions {
    enable?: Record<string, unknown>;
    canExport?: boolean;
    requireAuth?: boolean;
    /** `null` is an anonymous caller. */
    context?: Record<string, unknown> | null;
    /** The transport the routes are mounted on. Without one they are driven directly. */
    server?: unknown;
}

function boot({ enable, canExport = true, requireAuth = false, context = { userId: 'u1' }, server: transport }: BootOptions = {}) {
    const noop = () => { /* routes are driven directly, never through the adapter */ };
    const object = enable ? { ...TASK, enable } : TASK;
    const findData = vi.fn(async (_request: any) => ({ object: 'task', records: ROWS, total: ROWS.length }));
    const recordDataExport = vi.fn(async (_event: any) => { /* the audit slot */ });
    const rest = new RestServer(
        (transport ?? { get: noop, post: noop, put: noop, delete: noop, patch: noop, use: noop, listen: async () => {}, close: async () => {} }) as any,
        {
            getMetaItems: vi.fn().mockResolvedValue({ items: [object] }),
            getMetaItem: vi.fn().mockResolvedValue({ type: 'object', name: 'task', item: object }),
            findData,
        } as any,
        { api: { requireAuth } } as any,
    );
    const server = rest as any;
    // The real assembler puts the request's locale on the context; so does this one.
    server.resolveExecCtx = async (_environmentId: unknown, req: any) =>
        (context ? { ...context, locale: server.extractLocale(req) } : undefined);
    server.resolveSecurityService = async () => ({ canExport: async () => canExport });
    server.resolveAuditService = async () => ({ recordDataExport });
    rest.registerRoutes();

    const drive = async (method: 'GET' | 'POST', request: Record<string, unknown>) => {
        const route = rest.getRoutes().find((r: any) => r.method === method && r.path === EXPORT);
        if (!route) throw new Error(`route not registered: ${method} ${EXPORT}`);
        const chunks: string[] = [];
        const headers: Record<string, unknown> = {};
        const answer: { status: number; body: any } = { status: 200, body: undefined };
        const res: any = {
            write: (chunk: unknown) => { chunks.push(String(chunk)); return true; },
            end: () => res,
            header: (name: string, value: unknown) => { headers[name] = value; return res; },
            status: (code: number) => { answer.status = code; return res; },
            json: (body: unknown) => { answer.body = body; return res; },
        };
        findData.mockClear();
        recordDataExport.mockClear();
        const req = Object.defineProperties(
            { method, path: EXPORT, params: { object: 'task' }, query: {}, headers: {} },
            Object.getOwnPropertyDescriptors(request),
        );
        await (route.handler as any)(req, res);
        // The file name carries the second it was written in.
        const disposition = headers['Content-Disposition'] as string | undefined;
        delete headers['Content-Disposition'];
        return {
            ...answer,
            fileName: disposition?.replace(/\d{8}-\d{6}/g, 'NOW'),
            headers,
            file: chunks.join(''),
            reads: findData.mock.calls.map(([request_]) => request_),
            audit: recordDataExport.mock.calls.map(([event]) => event),
        };
    };
    return {
        get: (query: Record<string, unknown> = {}) => drive('GET', { query, body: {} }),
        post: (body: unknown = {}, query: Record<string, unknown> = {}) => drive('POST', { body, query }),
        drive,
    };
}

const FILTER = [['title', '!=', 'gamma'], 'and', ['done', '=', true]];

describe('[#44103] POST /data/:object/export answers what the GET answers', () => {
    it('every parameter as plain JSON reads the same rows into the same file, with the same audit event', async () => {
        const doors = boot();
        const viaGet = await doors.get({
            format: 'csv', header: 'false', limit: '150', page: '50',
            filter: JSON.stringify(FILTER), search: 'a', searchFields: 'title',
            orderby: '{"title":"desc"}', fields: 'title,done', locale: 'zh-CN',
        });
        const viaPost = await doors.post({
            format: 'csv', header: false, limit: 150, page: 50,
            filter: FILTER, search: 'a', searchFields: ['title'],
            orderby: { title: 'desc' }, fields: ['title', 'done'], locale: 'zh-CN',
        });

        // The control: the GET did narrow, order and translate.
        expect(viaGet.status).toBe(200);
        expect(viaGet.reads[0].query).toMatchObject({ where: FILTER, search: 'a', limit: 50 });
        expect(viaGet.reads[0].context.locale).toBe('zh-CN');
        expect(viaGet.file).toContain('是');
        expect(viaGet.audit).toHaveLength(1);

        expect(viaPost).toEqual(viaGet);
    });

    it('the GET\'s own text values are read as the GET reads them', async () => {
        const doors = boot();
        const asText = {
            format: 'json', header: 'true', limit: '2', page: '50', filter: JSON.stringify(FILTER),
            search: 'a', searchFields: 'title,id', orderby: 'title:desc,id:asc', fields: 'title', locale: 'en',
        };
        const viaGet = await doors.get(asText);
        expect(viaGet.status).toBe(200);
        expect(await doors.post(asText)).toEqual(viaGet);
    });

    it('no body, and an empty one, ask for the defaults a bare GET asks for', async () => {
        const doors = boot();
        const viaGet = await doors.get();
        expect(viaGet.status).toBe(200);
        expect(await doors.post({})).toEqual(viaGet);
        expect(await doors.post(undefined)).toEqual(viaGet);
    });

    it('a filter that names 1,000 ids reaches the read whole', async () => {
        const doors = boot();
        const filter = ['id', 'not in', Array.from({ length: 1000 }, (_, i) => `usr_${String(i).padStart(28, '0')}`)];
        const answer = await doors.post({ filter });
        expect(answer.status).toBe(200);
        expect(answer.reads[0].query.where).toEqual(filter);
        expect(answer.file).toContain('alpha');
    });
});

describe('[#46199] fileNamePrefix names the file on both doors', () => {
    const header = (plain: string, full: string) => `attachment; filename="${plain}"; filename*=UTF-8''${full}`;

    it.each<[string, Record<string, unknown>, string]>([
        ['no name', {}, header('task-NOW.csv', 'Task-NOW.csv')],
        ['a name', { fileNamePrefix: 'bills 2026-11' }, header('bills_2026-11-NOW.csv', 'bills%202026-11-NOW.csv')],
        ['a name and a format', { fileNamePrefix: 'bills', format: 'json' }, header('bills-NOW.json', 'bills-NOW.json')],
        ['a non-ASCII name', { fileNamePrefix: '账单' }, header('task-NOW.csv', '%E8%B4%A6%E5%8D%95-NOW.csv')],
        ['a hostile name', { fileNamePrefix: 'a"\r\nX: 1/b' }, header('a_X__1_b-NOW.csv', 'a_X_%201_b-NOW.csv')],
        ['an empty name', { fileNamePrefix: '' }, header('task-NOW.csv', 'Task-NOW.csv')],
    ])('%s', async (_what, params, expected) => {
        const doors = boot();
        const viaGet = await doors.get(params);
        const viaPost = await doors.post(params);
        for (const answer of [viaGet, viaPost]) {
            expect(answer.status).toBe(200);
            expect(answer.fileName).toBe(expected);
        }
    });

    it('changes the name and nothing else', async () => {
        const doors = boot();
        const bare = await doors.get();
        const named = await doors.get({ fileNamePrefix: 'bills' });
        expect({ ...named, fileName: undefined }).toEqual({ ...bare, fileName: undefined });
    });

    it('a hostile name crosses the real adapter as one header', async () => {
        const server = new HonoHttpServer(0);
        boot({ server });
        const answer = await (server.getRawApp() as any).fetch(new Request(
            `http://local/api/v1/data/task/export?fileNamePrefix=${encodeURIComponent('账单"\r\nX-Injected: 1')}`,
        ));
        expect(answer.status).toBe(200);
        expect(answer.headers.get('x-injected')).toBeNull();
        expect(answer.headers.get('content-disposition')?.replace(/\d{8}-\d{6}/g, 'NOW'))
            .toBe(header('task-NOW.csv', `${encodeURIComponent('账单_X-Injected_ 1')}-NOW.csv`));
    });

    it('a name given twice is refused, not picked from', async () => {
        const answer = await boot().get({ fileNamePrefix: ['bills', 'tax'] });
        expect(answer.status).toBe(400);
        expect(answer.body?.error?.code).toBe('VALIDATION_ERROR');
        expect(answer.reads).toEqual([]);
    });
});

describe('[#44103] POST /data/:object/export refuses what the GET refuses', () => {
    it.each<[string, BootOptions, Record<string, unknown>, number]>([
        ['a caller without the export permission', { canExport: false }, { format: 'csv' }, 403],
        ['an object that exposes no export', { enable: { apiMethods: ['get'] } }, { format: 'csv' }, 405],
        ['an anonymous caller', { requireAuth: true, context: null }, { format: 'csv' }, 401],
        ['a parameter it does not know', {}, { format: 'csv', bogus: '1' }, 400],
        ['a parameter named like an object internal', {}, JSON.parse('{"__proto__":"1"}'), 400],
        ['a format it does not serve', {}, { format: 'pdf' }, 400],
        ['a filter that is not JSON', {}, { filter: '{not json' }, 400],
        ['a sort that is not JSON', {}, { orderby: '{not json' }, 400],
        ['a limit that is not a number', {}, { limit: 'abc' }, 400],
        ['a template mode it does not know', {}, { template: 'maybe' }, 400],
        ['a row parameter on a template', {}, { template: 'true', limit: '5' }, 400],
    ])('refuses %s, with the same answer', async (_name, options, params, status) => {
        const doors = boot(options);
        const viaGet = await doors.get(params);
        const viaPost = await doors.post(params);

        expect(viaGet.status).toBe(status);
        expect(viaGet.body?.error?.code ?? viaGet.body?.code).toEqual(expect.any(String));
        expect(viaPost).toEqual(viaGet);
        for (const answer of [viaGet, viaPost]) {
            expect(answer.reads).toEqual([]);
            expect(answer.audit).toEqual([]);
            expect(answer.file).toBe('');
        }
    });

    it('a template request is judged by the import door on both, whatever spelling asks for it', async () => {
        // Export is open and import is not, so the 405 can only be the import door's.
        const doors = boot({ enable: { apiMethods: ['get', 'list', 'export'] } });
        const viaGet = await doors.get({ template: 'true' });
        expect(viaGet.status).toBe(405);
        expect(await doors.post({ template: true })).toEqual(viaGet);
        expect((await doors.get()).status).toBe(200);
    });
});

describe('[#44103] a JSON value the GET could not carry is refused, never dropped', () => {
    const expectRefused = (answer: { status: number; body: any; reads: unknown[]; audit: unknown[] }, named: string) => {
        expect(answer.status).toBe(400);
        expect(answer.body?.error?.code).toBe('VALIDATION_ERROR');
        expect(answer.body?.error?.message).toContain(named);
        expect(answer.reads).toEqual([]);
        expect(answer.audit).toEqual([]);
    };

    it.each<[string, unknown]>([
        ['filter', 5], ['filter', true], ['filter', null],
        ['orderby', 1], ['orderby', null],
        ['search', 5], ['search', ['a']],
        ['searchFields', { title: true }], ['searchFields', ['title', 5]],
        ['fields', 5], ['fields', ['title', null]],
        ['format', ['csv', 'json']], ['format', null],
        ['limit', [1, 2]], ['limit', null], ['page', {}],
        ['header', 0], ['template', 1], ['locale', 5], ['fileNamePrefix', 5], ['fileNamePrefix', ['a']],
    ])('%s: %j', async (name, value) => {
        expectRefused(await boot().post({ [name]: value }), `"${name}"`);
    });

    it.each<[string, unknown]>([
        ['a list', [{ format: 'csv' }]], ['text', 'format=csv'], ['null', null], ['a number', 5],
    ])('a body that is %s', async (_name, body) => {
        expectRefused(await boot().post(body), 'JSON object');
    });

    it('a parameter in the address of the POST', async () => {
        expect(DATA_EXPORT_POST_PARAMS).toEqual([]);
        const answer = await boot().post({ format: 'csv' }, { filter: JSON.stringify(FILTER) });
        expectRefused(answer, '"filter"');
        expect(answer.body.error.message).toContain('JSON body');
    });

    it('a caller without the permission is told that, not what is wrong with the body', async () => {
        const answer = await boot({ canExport: false }).post({ filter: 5 });
        expect(answer.status).toBe(403);
        expect(answer.body).toMatchObject({ code: 'EXPORT_NOT_PERMITTED' });
    });

    it('a body the transport refuses to hand over exports nothing', async () => {
        const answer = await boot().drive('POST', {
            get body() { throw Object.assign(new Error('Malformed JSON'), { status: 400, code: 'INVALID_REQUEST' }); },
        });
        expect(answer.status).toBe(400);
        expect(answer.reads).toEqual([]);
        expect(answer.audit).toEqual([]);
    });

    // The adapter answers its own refusal once a handler has touched a body it
    // refused, whatever the handler answered. So only the real one can show
    // that the door settles who is asking before it reads the body.
    it.each([
        ['an anonymous caller', null, 401, 'UNAUTHENTICATED'],
        ['a signed-in caller', { userId: 'u1' }, 400, 'INVALID_REQUEST'],
    ])('malformed JSON from %s, through the real adapter', async (_who, context, status, code) => {
        const server = new HonoHttpServer(0);
        boot({ requireAuth: true, context, server });
        const answer = await (server.getRawApp() as any).fetch(new Request('http://local/api/v1/data/task/export', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{',
        }));
        expect(answer.status).toBe(status);
        expect(JSON.stringify(await answer.json())).toContain(code);
    });

    it('every parameter the export knows has a JSON form', async () => {
        // A parameter added to the closed set and forgotten here still reads as text.
        for (const name of DATA_EXPORT_PARAMS) {
            const text = { format: 'csv', limit: '5', page: '50', filter: '{}', orderby: 'id:asc', template: 'false' }[name] ?? 'title';
            // [#44963] `mappingName` is read, and refused without `template=true` beside it.
            expect((await boot().post({ [name]: text })).status, name).toBe(name === 'mappingName' ? 400 : 200);
        }
    });
});
