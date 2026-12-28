// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46404, ADR-0150 D3] `DELETE /meta/:type/:name` of a code-only type
 * (`queue` and the others neither an overlay nor runtime creation is allowed
 * for) on a kernel with no `environmentId`. That delete runs the legacy
 * raw-engine path, which took the first stored row of the name whatever its
 * package and state. Three deletes removed a row they do not address:
 *
 *  - naming no package: the disabled package's row, missing when that package
 *    is enabled again;
 *  - `?state=draft`: a published row;
 *  - naming a package: another package's row, or the one of no package. An
 *    uninstall names its package the same way.
 *
 * Which row is found first depends on the store, so every arrangement is
 * stored in each order. The protocol, the registry and the route are the real
 * ones; `sys_metadata` is held in memory, in insertion order.
 */

import { describe, expect, it } from 'vitest';
import { assertEngineDeleteDispatch, assertEngineFindOnePredicate, assertEngineUpdateDispatch } from '@objectstack/metadata-core';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SchemaRegistry } from '@objectstack/objectql';
import { DEFAULT_METADATA_TYPE_REGISTRY } from '@objectstack/spec/kernel';
import { RestServer } from './rest-server.js';

const ITEM = '/api/v1/meta/:type/:name';
const NAME = 'support';
const OFF = 'com.demo.off';
const ON = 'com.demo.on';
const THIRD = 'com.demo.third';

/** The types this path serves, read from the registry: it allows them neither an overlay nor runtime creation. */
const CODE_ONLY_TYPES = DEFAULT_METADATA_TYPE_REGISTRY
    .filter((entry) => !entry.allowEnvironmentOverlay && !entry.allowRuntimeCreate)
    .map((entry) => entry.type as string)
    .sort();

/** One stored row: its package (`null`: none) and state. */
type Row = readonly [packageId: string | null, state: 'active' | 'draft'];
const label = ([packageId, state]: Row) => `${packageId ?? 'none'}:${state}`;

const matches = (row: Record<string, unknown>, where: Record<string, unknown> = {}) =>
    Object.entries(where).every(([key, want]) => {
        if (key.startsWith('$')) throw new Error(`fake driver: unsupported operator ${key}`);
        if (want === null) return row[key] === null || row[key] === undefined;
        const oneOf = (want as { $in?: unknown[] } | undefined)?.$in;
        return Array.isArray(oneOf) ? oneOf.includes(row[key]) : row[key] === want;
    });

function makeRes() {
    const res: any = { statusCode: 200, body: undefined };
    res.status = (code: number) => { res.statusCode = code; return res; };
    res.json = (body: unknown) => { res.body = body; return res; };
    for (const verb of ['header', 'setHeader', 'send', 'end', 'write']) res[verb] = () => res;
    return res;
}

/** A kernel with no `environmentId`, `rows` stored in that order and loaded, then `OFF` disabled. */
async function boot(type: string, rows: readonly Row[]) {
    const registry = new SchemaRegistry({ multiTenant: false });
    (registry as any).logLevel = 'silent';
    for (const id of [OFF, ON, THIRD]) registry.installPackage({ id, name: id, version: '1.0.0' } as any, 'authored');
    let stored: Array<Record<string, unknown>> = rows.map((row, index) => ({
        id: `row_${index}`, type, name: NAME, package_id: row[0], state: row[1], version: 1, checksum: `sha256_${index}`,
        metadata: JSON.stringify({ name: NAME, label: label(row) }),
    }));
    const engine: any = {
        registry,
        async find(table: string, o?: { where?: Record<string, unknown>; limit?: number }) {
            const rows = table === 'sys_metadata' ? stored.filter((row) => matches(row, o?.where)) : [];
            return typeof o?.limit === 'number' ? rows.slice(0, o.limit) : rows;
        },
        async findOne(table: string, o: { where: Record<string, unknown> }) {
            assertEngineFindOnePredicate(table, o);
            return table === 'sys_metadata' ? stored.find((row) => matches(row, o.where)) ?? null : null;
        },
        async insert() { return { id: 'side_effect' }; },
        async update(_table: string, data: Record<string, unknown>, o?: Record<string, unknown>) {
            assertEngineUpdateDispatch(data, o);
            return { id: null };
        },
        async delete(table: string, o?: { where?: Record<string, unknown> }) {
            assertEngineDeleteDispatch(o);
            if (table !== 'sys_metadata') return { deleted: 0 };
            const before = stored.length;
            stored = stored.filter((row) => !matches(row, o?.where));
            return { deleted: before - stored.length };
        },
    };
    const protocol: any = new ObjectStackProtocolImplementation(engine, undefined, undefined);
    await protocol.loadMetaFromDb();
    const events: unknown[] = [];
    protocol.onMetadataMutation((event: { packageId?: unknown }) => { events.push(event.packageId); });
    registry.disablePackage(OFF);

    const noop = () => {};
    const server = { get: noop, post: noop, put: noop, delete: noop, patch: noop, use: noop, listen: async () => {}, close: async () => {} };
    const rest: any = new RestServer(server as any, protocol, { api: { requireAuth: false }, metadata: { enableCache: false } } as any);
    rest.resolveExecCtx = async () => ({ userId: 'u_admin', systemPermissions: ['manage_metadata'] });
    rest.registerRoutes();
    const call = async (method: string, query: Record<string, string> = {}) => {
        const route = rest.getRoutes().find((r: any) => r.method === method && r.path === ITEM);
        const res = makeRes();
        await route.handler({ method, headers: {}, path: `/api/v1/meta/${type}/${NAME}`, params: { type, name: NAME }, query }, res);
        return { status: res.statusCode as number, body: res.body };
    };
    return {
        protocol, registry, events,
        remove: (query?: Record<string, string>) => call('DELETE', query),
        read: (query?: Record<string, string>) => call('GET', query),
        stored: () => stored.map((row) => label([row.package_id as string | null, row.state as 'active' | 'draft'])).sort(),
    };
}

/** Every order of `rows`. */
const orders = (rows: readonly Row[]): Row[][] => (rows.length < 2
    ? [[...rows]]
    : rows.flatMap((row, i) => orders(rows.filter((_, j) => j !== i)).map((rest) => [row, ...rest])));

describe.each(CODE_ONLY_TYPES)('[#46404] DELETE /meta/%s/:name, no environmentId: a disabled package\'s rows stay', (type) => {
    // Beside each: the disabled package's published row alone, and with its draft.
    const BESIDE: Array<[string, Row[]]> = [
        ['nothing else', []],
        ['a row of no package', [[null, 'active']]],
        ['a draft of no package', [[null, 'draft']]],
        ['a row and a draft of no package', [[null, 'active'], [null, 'draft']]],
        ['an enabled package\'s row', [[ON, 'active']]],
        ['an enabled package\'s row and draft', [[ON, 'active'], [ON, 'draft']]],
    ];
    for (const [what, beside] of BESIDE) {
        for (const query of [{}, { state: 'draft' }] as Array<Record<string, string>>) {
            it(`${query.state === 'draft' ? 'the draft discard' : 'the delete'} beside ${what} answers and acts as without them`, async () => {
                const without = await boot(type, beside);
                const answer = await without.remove(query);
                expect(answer.status, JSON.stringify(answer.body)).toBe(200);
                for (const off of [[[OFF, 'active']], [[OFF, 'active'], [OFF, 'draft']], [[OFF, 'draft']]] as Row[][]) {
                    for (const rows of orders([...off, ...beside])) {
                        const host = await boot(type, rows);
                        const at = rows.map(label).join(' > ');
                        expect(await host.remove(query), at).toEqual(answer);
                        expect(host.stored(), at).toEqual([...without.stored(), ...off.map(label)].sort());
                        // What follows the delete names the row that went; a miss is silent.
                        expect(host.events, at).toEqual(without.events);
                    }
                }
            });
        }
    }

    it('?state=draft removes no published row, with nothing disabled too', async () => {
        for (const rows of [[[null, 'active']], [[ON, 'active']], ...orders([[null, 'active'], [ON, 'active']])] as Row[][]) {
            for (const query of [{ state: 'draft' }, { state: 'draft', package: ON }] as Array<Record<string, string>>) {
                const host = await boot(type, rows);
                expect(await host.remove(query)).toEqual({
                    status: 200, body: { success: true, reset: false, message: `No pending draft for ${type}/${NAME}.` },
                });
                expect(host.stored()).toEqual(rows.map(label).sort());
                expect(host.events).toEqual([]);
            }
        }
    });

    it('?package= removes that package\'s row alone, a disabled one\'s included', async () => {
        for (const rows of orders([[OFF, 'active'], [ON, 'active'], [null, 'active']])) {
            for (const target of [OFF, ON]) {
                const host = await boot(type, rows);
                expect(await host.remove({ package: target })).toMatchObject({ status: 200, body: { success: true, reset: true } });
                expect(host.stored(), rows.map(label).join(' > ')).toEqual(rows.map(label).filter((row) => row !== `${target}:active`).sort());
                expect(host.events).toEqual([target]);
            }
        }
    });

    it('?package= of a package with no row removes nothing; the row of no package goes with the delete naming none', async () => {
        const host = await boot(type, [[null, 'active']]);
        const refused = await host.remove({ package: ON });
        expect(refused).toEqual({ status: 200, body: {
            success: true, reset: false,
            message: `No row of ${type}/${NAME} is bound to package '${ON}', so nothing was deleted: its package-less row remains.`,
        } });
        expect(host.stored()).toEqual(['none:active']);
        expect(host.events).toEqual([]);

        expect(await host.remove()).toMatchObject({ status: 200, body: { success: true, reset: true } });
        expect(host.stored()).toEqual([]);
        expect(host.events).toEqual([null]);
    });

    it('an uninstall removes its own package\'s rows and leaves the others', async () => {
        const own: Row[] = [[ON, 'active'], [ON, 'draft']];
        for (const others of [[[THIRD, 'active']], [[OFF, 'active']], [[null, 'active']]] as Row[][]) {
            for (const rows of orders([...own, ...others])) {
                const host = await boot(type, rows);
                const receipt = await host.protocol.deletePackage({ packageId: ON });
                expect(receipt, JSON.stringify(receipt)).toMatchObject({ success: true, deletedCount: 2, failedCount: 0 });
                expect(host.stored(), rows.map(label).join(' > ')).toEqual(others.map(label));
            }
        }
    });
});

describe('[#46404] DELETE /meta/queue/:name, no environmentId', () => {
    it('the disabled package\'s definition is read again once it is enabled', async () => {
        for (const beside of [[], [[null, 'active']], [[ON, 'active']]] as Row[][]) {
            for (const query of [{}, { state: 'draft' }] as Array<Record<string, string>>) {
                for (const rows of orders([[OFF, 'active'], ...beside])) {
                    const host = await boot('queue', rows);
                    await host.remove(query);
                    host.registry.enablePackage(OFF);
                    const read = await host.read({ package: OFF });
                    expect(read.status, JSON.stringify(read.body)).toBe(200);
                    expect(read.body.item).toMatchObject({ name: NAME, label: `${OFF}:active` });
                }
            }
        }
    });

    it('of two enabled packages\' rows a delete naming none still removes the one found first', async () => {
        for (const rows of orders([[ON, 'active'], [THIRD, 'active']])) {
            const host = await boot('queue', rows);
            expect(await host.remove()).toEqual({
                status: 200, body: { success: true, reset: true, message: `Deleted queue '${NAME}' — it no longer exists.` },
            });
            expect(host.stored()).toEqual([label(rows[1]!)]);
        }
    });

    it('a delete naming none still removes a draft that is all there is', async () => {
        const host = await boot('queue', [[null, 'draft']]);
        expect(await host.remove()).toMatchObject({ status: 200, body: { success: true, reset: true } });
        expect(host.stored()).toEqual([]);
    });

    it('the receipts name what was removed and what remains', async () => {
        const both = await boot('queue', [[ON, 'active'], [ON, 'draft'], [null, 'active']]);
        expect((await both.remove({ state: 'draft' })).body.message).toBe(`Draft discarded (package=${ON}) — queue/${NAME}.`);
        expect((await both.remove({ package: ON })).body.message)
            .toBe(`Deleted queue '${NAME}' (package=${ON}), and it still exists: its package-less row remains.`);
        expect((await both.remove()).body.message).toBe(`Deleted queue '${NAME}' — it no longer exists.`);
    });
});

/** The repository path, in the same arrangements: it answered right before, and is what the path above is held to. */
describe.each(['form', 'dashboard'])('[#46404] CONTROL: DELETE /meta/%s/:name, no environmentId', (type) => {
    it('beside a disabled package\'s row: each delete removes the row it addresses, or nothing', async () => {
        for (const rows of orders([[OFF, 'active'], [ON, 'active']])) {
            for (const [query, left] of [
                [{}, [`${OFF}:active`]],
                [{ state: 'draft' }, [`${OFF}:active`, `${ON}:active`]],
                [{ package: OFF }, [`${ON}:active`]],
                [{ package: ON }, [`${OFF}:active`]],
            ] as Array<[Record<string, string>, string[]]>) {
                const host = await boot(type, rows);
                const answer = await host.remove(query);
                expect(answer.status, JSON.stringify(answer.body)).toBe(200);
                expect(host.stored(), `${rows.map(label).join(' > ')} ${JSON.stringify(query)}`).toEqual(left);
            }
        }
    });

    it('?package= naming the disabled package removes its row beside one of no package, as a queue\'s', async () => {
        for (const rows of orders([[OFF, 'active'], [null, 'active']])) {
            const host = await boot(type, rows);
            expect(await host.remove({ package: OFF })).toMatchObject({ status: 200, body: { success: true, reset: true } });
            expect(host.stored()).toEqual(['none:active']);
        }
    });
});
