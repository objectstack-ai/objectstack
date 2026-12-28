// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44286] The export refuses the `filter` the list refuses, by the list's own
 * rule.
 *
 * `null`, `0`, `false` and `""` are valid JSON and falsy, and the export spread
 * the parsed filter into its query only when it was truthy. So
 * `?filter=null` read no filter at all: `200`, and a file of every record the
 * caller may see, where `GET /data/:object` answers `400 INVALID_FILTER`.
 *
 * Each refusal case asks the LIST door first and compares the export with that
 * answer, status and body, so the two cannot drift apart. The file is read as
 * well: a refusal that still wrote rows would not be one.
 *
 * Driven through the real `HonoHttpServer`, protocol, engine and SQLite: the
 * rule lives in the protocol, so a `findData` double would refuse nothing.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { HonoHttpServer } from '@objectstack/plugin-hono-server';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { RestServer } from './rest-server.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

const OBJECT = 'rest_export_filter_44286';
const LIST = `/api/v1/data/${OBJECT}`;
const EXPORT = `${LIST}/export`;
const FORMATS = ['csv', 'json', 'xlsx'] as const;

/** `filter` text that is JSON and holds no filter. */
const NO_FILTER_IN_IT: ReadonlyArray<readonly [string, string]> = [
    ['null', 'null'],
    ['zero', '0'],
    ['a number', '5'],
    ['false', 'false'],
    ['true', 'true'],
    ['an empty string', '""'],
    ['a string', '"open"'],
    ['a filter encoded twice', JSON.stringify(JSON.stringify({ label: 'a' }))],
];

/** `filter` text both doors serve, and the labels it selects. */
const SERVED: ReadonlyArray<readonly [string, string, readonly string[]]> = [
    ['empty text', '', ['a', 'b', 'c']],
    ['an empty array', '[]', ['a', 'b', 'c']],
    ['an empty object', '{}', ['a', 'b', 'c']],
    ['a filter object', '{"label":"a"}', ['a']],
    ['a filter array', '["label","=","b"]', ['b']],
    ['a filter no row meets', '{"label":"z"}', []],
];

describe('[#44286] export: a filter the list refuses is refused, never dropped — sqlite', () => {
    let engine: ObjectQL;
    let app: { fetch: (request: Request) => Response | Promise<Response> };
    const audit: any[] = [];

    beforeAll(async () => {
        engine = new ObjectQL();
        engine.registerDriver(new SqlDriver({
            client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true,
        }), true);
        await engine.init();
        engine.registry.registerObject({
            name: OBJECT,
            label: 'Items 44286',
            fields: { label: { name: 'label', type: 'text' } },
        } as any);
        await engine.syncSchemas();
        await installDefaultOrganization(engine);
        for (const label of ['a', 'b', 'c']) await engine.insert(OBJECT, { id: `r${label}`, label });

        const server = new HonoHttpServer(0);
        const rest = new RestServer(
            server as any,
            new ObjectStackProtocolImplementation(engine as any) as any,
            { api: { requireAuth: false } } as any,
        );
        (rest as any).resolveExecCtx = async () => ({ userId: 'u_export_filter' });
        (rest as any).resolveAuditService = async () => ({
            recordDataExport: async (event: unknown) => { audit.push(event); },
        });
        rest.registerRoutes();
        app = server.getRawApp();
    });

    afterAll(async () => {
        await engine?.destroy();
    });

    const get = async (path: string, query: Record<string, string>) =>
        app.fetch(new Request(`http://local${path}?${new URLSearchParams(query)}`));
    const post = async (body: Record<string, unknown>) =>
        app.fetch(new Request(`http://local${EXPORT}`, {
            method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
        }));
    const read = async (response: Response) => ({ status: response.status, text: await response.text() });
    const labels = (rows: Array<{ label: string }>) => rows.map((row) => row.label).sort();

    describe.each(NO_FILTER_IN_IT)('filter is %s: %s', (_name, filter) => {
        it.each(FORMATS)('GET and POST answer the list\'s own 400, format=%s', async (format) => {
            const list = await read(await get(LIST, { filter }));
            expect(list.status).toBe(400);
            expect(JSON.parse(list.text)).toMatchObject({ code: 'INVALID_FILTER' });

            audit.length = 0;
            const viaGet = await read(await get(EXPORT, { format, filter }));
            expect(viaGet.status, viaGet.text.slice(0, 200)).toBe(400);
            expect(JSON.parse(viaGet.text)).toEqual(JSON.parse(list.text));

            const viaPost = await read(await post({ format, filter }));
            expect(viaPost.status, viaPost.text.slice(0, 200)).toBe(400);
            expect(JSON.parse(viaPost.text)).toEqual(JSON.parse(list.text));

            // The ledger records two exports that failed, and no row in either.
            expect(audit.map((event) => [event.outcome, event.errorCode, event.rowCount])).toEqual([
                ['failed', 'INVALID_FILTER', 0],
                ['failed', 'INVALID_FILTER', 0],
            ]);
        });
    });

    it.each(SERVED)('%s still exports the rows the list serves', async (_name, filter, expected) => {
        const list = await read(await get(LIST, { filter }));
        expect(list.status, list.text).toBe(200);
        expect(labels(JSON.parse(list.text).records)).toEqual(expected);

        const viaGet = await read(await get(EXPORT, { format: 'json', filter }));
        expect(viaGet.status, viaGet.text).toBe(200);
        expect(labels(JSON.parse(viaGet.text))).toEqual(expected);

        const viaPost = await read(await post({ format: 'json', filter }));
        expect(viaPost.status, viaPost.text).toBe(200);
        expect(labels(JSON.parse(viaPost.text))).toEqual(expected);
    });

    it('no filter at all still exports every row', async () => {
        const viaGet = await read(await get(EXPORT, { format: 'json' }));
        expect(viaGet.status, viaGet.text).toBe(200);
        expect(labels(JSON.parse(viaGet.text))).toEqual(['a', 'b', 'c']);
    });
});
