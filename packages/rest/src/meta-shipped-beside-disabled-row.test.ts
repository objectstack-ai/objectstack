// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46317, ADR-0150 D3] A disabled package stores a published row of an item
 * an ENABLED package ships in code. Every read door answers what it answers
 * with that row not stored, of every type the registry keeps one entry per
 * name for, on the real protocol, registry and REST routes over an in-memory
 * store.
 *
 * FROM (`main` cfe5b20c): for `position`, `capability`, `translation`, `seed`
 * and nine more types the by-name read, `_env`, the preview, the list and the
 * runtime's reads answered the disabled package's body as the enabled
 * package's item; and `/layers` was refused `409`, naming the disabled
 * package, where the enabled package stores a row too.
 *
 * Each case is a COMPARISON: the same boot with and without the disabled
 * package's rows. A pinned label beside it says which item that is.
 */

import { describe, expect, it } from 'vitest';
import { assertEngineDeleteDispatch, assertEngineFindOnePredicate, assertEngineUpdateDispatch } from '@objectstack/metadata-core';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SchemaRegistry } from '@objectstack/objectql';
import { DEFAULT_METADATA_TYPE_REGISTRY } from '@objectstack/spec/kernel';
import { RestServer } from './rest-server.js';

const OFF = 'app.disabled';
const ON = 'app.healthy';
const THIRD = 'app.third';
/** The disabled package's paired customization package; never disabled itself. */
const OFF_PAIR = `${OFF}.custom`;
const NAME = 'qa_thing';

type Row = Record<string, unknown>;
/** One stored row: its label, state and package. */
type Seed = readonly [label: string, state: 'active' | 'draft', packageId: string | null];

const OFF_ROW: Seed = ['off row', 'active', OFF];
const PAIR_ROW: Seed = ['pair row', 'active', OFF_PAIR];
const ON_ROW: Seed = ['on row', 'active', ON];
const THIRD_ROW: Seed = ['third row', 'active', THIRD];
const ENV_ROW: Seed = ['env row', 'active', null];
const ON_DRAFT: Seed = ['on draft', 'draft', ON];

const EXTRA: Record<string, Row> = {
    capability: { scope: 'platform' },
    translation: { locale: 'en', messages: {} },
    seed: { object: 'qa_object', records: [] },
    view: { object: 'qa_object', viewKind: 'list', config: { type: 'grid', columns: ['name'] } },
    action: { type: 'url', target: 'https://example.com' },
    doc: { content: '# x' },
    form: { object: 'qa_object', type: 'simple', sections: [] },
    datasource: { driver: 'memory' },
};
const nameOf = (type: string) => (type === 'view' ? `qa_object.${NAME}` : NAME);
const bodyOf = (type: string, label: string): Row => ({ name: nameOf(type), ...EXTRA[type], label });

/**
 * Every type the registry keeps one entry per name for, by its own answer and
 * not by a list; `theme` and `validation` are registered with no declaration.
 * An `object` and a `package` are not addressed by package at all.
 */
const ONE_SLOT_TYPES = (() => {
    const registry = new SchemaRegistry({ multiTenant: false });
    const types = new Set([...DEFAULT_METADATA_TYPE_REGISTRY.map((t) => t.type as string), 'theme', 'validation']);
    // A field and an extension are no items of their own name.
    return [...types].filter((type) => !['object', 'package', 'field'].includes(type) && !type.endsWith('_extension')
        && registry.readsByPackage(type) === false);
})();

function makeEngine(registry: SchemaRegistry, rows: Row[]) {
    const matches = (row: Row, where: Row | undefined) => Object.entries(where ?? {}).every(([k, v]) => {
        if (k.startsWith('$')) throw new Error(`fake driver: unsupported operator ${k}`);
        if (v === null) return row[k] == null;
        if (typeof v !== 'object') return row[k] === v;
        const { $in: member, ...rest } = v as { $in?: unknown };
        if (!Array.isArray(member) || Object.keys(rest).length > 0) throw new Error(`fake driver: unsupported filter on ${k}`);
        return member.includes(row[k]);
    });
    let n = 0;
    return {
        registry,
        async findOne(table: string, opts: any) {
            assertEngineFindOnePredicate(table, opts);
            return table === 'sys_metadata' ? rows.find((r) => matches(r, opts.where)) ?? null : null;
        },
        async find(table: string, opts: any) {
            const found = table === 'sys_metadata' ? rows.filter((r) => matches(r, opts.where)) : [];
            return typeof opts?.limit === 'number' ? found.slice(0, opts.limit) : found;
        },
        async insert(table: string, data: Row) {
            const row: Row = { id: `r${++n}`, ...data };
            if (table === 'sys_metadata') rows.push(row);
            return { id: row.id };
        },
        async update(table: string, data: Row, opts: any) {
            assertEngineUpdateDispatch(data, opts);
            const row = table === 'sys_metadata' ? rows.find((r) => matches(r, opts.where)) : undefined;
            return row ? { id: Object.assign(row, data).id } : { id: null };
        },
        async delete(table: string, opts: any) {
            assertEngineDeleteDispatch(opts);
            const at = table === 'sys_metadata' ? rows.findIndex((r) => matches(r, opts.where)) : -1;
            if (at < 0) return { deleted: 0 };
            rows.splice(at, 1);
            return { deleted: 1 };
        },
        async syncObjectSchema() {},
    } as any;
}

interface Arrangement {
    /** `'restart'`: the package is disabled before the rows load. `'disabled after'`: they load while it is enabled. */
    readonly when?: 'restart' | 'disabled after';
    /** The packages that ship the item in code. */
    readonly shippers?: readonly string[];
    /** The kernel's environment; `null` for the control plane, whose list loads the rows again. */
    readonly environment?: string | null;
}

/** The rows stored in `seeds`' order, then loaded, as a boot does. */
async function boot(type: string, seeds: readonly Seed[], { when = 'restart', shippers = [ON], environment = 'env_test' }: Arrangement = {}) {
    const registry = new SchemaRegistry({ multiTenant: false });
    (registry as any).logLevel = 'silent';
    for (const id of [OFF, ON, THIRD]) registry.installPackage({ id, name: id, version: '1.0.0', type: 'app' } as any, 'code');
    registry.installPackage({ id: OFF_PAIR, name: OFF_PAIR, version: '1.0.0', type: 'app', dependencies: { [OFF]: '^1.0.0' } } as any, 'authored');
    for (const id of shippers) registry.registerItem(type, bodyOf(type, `shipped by ${id}`) as any, 'name', id);
    if (when === 'restart') registry.disablePackage(OFF);
    const rows: Row[] = seeds.map(([label, state, packageId], i) => ({
        id: `k${i}`, type, name: nameOf(type), state, package_id: packageId, organization_id: null, bundle_member: null, version: 1,
        checksum: `sha-${label}`, metadata: JSON.stringify(bodyOf(type, label)),
    }));
    const protocol = new ObjectStackProtocolImplementation(makeEngine(registry, rows), undefined, environment ?? undefined) as any;
    await protocol.loadMetaFromDb();
    if (when === 'disabled after') registry.disablePackage(OFF);

    const rest: any = new RestServer(new Proxy({}, { get: () => () => undefined }) as any, protocol, { api: { requireAuth: false } } as any);
    rest.resolveExecCtx = async () => ({ userId: 'u1', systemPermissions: ['manage_metadata'], isSystem: true });
    rest.metadataServiceProvider = async () => ({ getPublished: async () => undefined });
    rest.objectQLProvider = async () => ({ registry });
    rest.registerRoutes();
    const at = { type, name: nameOf(type) };
    const get = async (path: string, params: Record<string, string>, query: Record<string, string> = {}) => {
        const route = rest.getRoutes().find((r: any) => r.method === 'GET' && r.path === `/api/v1/meta${path}`);
        const res: any = { statusCode: 200, body: undefined };
        for (const method of ['header', 'setHeader', 'write', 'end', 'send']) res[method] = () => res;
        res.status = (code: number) => { res.statusCode = code; return res; };
        res.json = (body: unknown) => { res.body = body; return res; };
        await route.handler({ method: 'GET', path: route.path, params, query, body: {}, headers: {} }, res);
        return { status: res.statusCode as number, body: res.body };
    };
    const named = (items: any) => (items?.items ?? items ?? []).filter((item: any) => item?.name === at.name);
    const settled = (run: () => Promise<unknown>) => run().catch((error: any) => ({ status: error?.status, code: error?.code }));
    const itemOf = async (request: Row) => (await protocol.getMetaItem({ ...at, ...request }))?.item;
    /** Every read door's answer. The lists come last: a control-plane list loads the rows again. */
    const doors = async (): Promise<Record<string, unknown>> => {
        const answers: Record<string, unknown> = {};
        const ask = async (door: string, run: () => Promise<unknown>) => { answers[door] = withoutTimes(await settled(run)); };
        await ask('by name', () => get('/:type/:name', at));
        await ask('_env', () => get('/:type/:ns/:name', { ...at, ns: '_env' }));
        await ask('?preview=draft', () => get('/:type/:name', at, { preview: 'draft' }));
        await ask('?state=draft', () => get('/:type/:name', at, { state: 'draft' }));
        await ask('/published', () => get('/:type/:name/published', at));
        await ask('/layers', () => get('/:type/:name/layers', at));
        await ask('naming the enabled package', () => itemOf({ packageId: ON }));
        await ask('execution read', async () => (await protocol.getMetaItemForExecution(at))?.item);
        await ask('list', async () => named((await get('/:type', { type })).body));
        await ask('list ?preview=draft', async () => named((await get('/:type', { type }, { preview: 'draft' })).body));
        await ask('list of the enabled package', async () => named(await protocol.getMetaItems({ type, packageId: ON })));
        await ask('execution list', async () => named(await protocol.getMetaItemsForExecution({ type })));
        await ask('by name after the list', () => itemOf({}));
        return answers;
    };
    const stored = () => rows.map((r) => `${r.state}:${JSON.parse(String(r.metadata)).label}@${r.package_id ?? 'null'}`).sort();
    return { registry, protocol, at, get, doors, stored, itemOf, list: async () => named(await protocol.getMetaItems({ type })) };
}

/** `value` less the times and versions a row carries, which two boots do not share. */
function withoutTimes(value: unknown): unknown {
    return JSON.parse(JSON.stringify(value ?? null, (key, v) => (['changedAt', 'lastModified', 'version'].includes(key) ? undefined : v)));
}

/** `seeds` with the disabled package's row at every place among them. */
const withOff = (seeds: readonly Seed[]): Seed[][] => [...seeds, null].map((_, i) => [...seeds.slice(0, i), OFF_ROW, ...seeds.slice(i)]);
const spelled = (seeds: readonly Seed[]) => seeds.map(([label]) => label).join(', ');

describe('beside an enabled package that ships the item, a disabled package\'s stored row changes no read', () => {
    it('the types are the ones the registry keeps one entry per name for, the four of the report and the four already right among them', () => {
        expect(ONE_SLOT_TYPES).toEqual(expect.arrayContaining(['position', 'capability', 'translation', 'seed', 'view', 'action', 'doc', 'form']));
        expect(ONE_SLOT_TYPES).not.toContain('dashboard');
    });

    it.each(ONE_SLOT_TYPES)('%s: every read door answers as with that row not stored, whether it was loaded before the disable or after', async (type) => {
        for (const environment of ['env_test', null]) {
            const without = await (await boot(type, [], { environment })).doors();
            expect((without['naming the enabled package'] as Row).label).toBe(`shipped by ${ON}`);
            for (const when of ['restart', 'disabled after'] as const) {
                const d = await boot(type, [OFF_ROW], { when, environment });
                expect(await d.doors(), `${when}, ${environment}`).toEqual(without);
            }
        }
    }, 30_000);

    it.each(ONE_SLOT_TYPES.filter((type) => type !== 'action'))('%s: the same beside a draft or a row of the enabled package, whichever row was loaded first', async (type) => {
        for (const seeds of [[ON_DRAFT], [ON_ROW]]) {
            const without = await (await boot(type, seeds)).doors();
            for (const order of withOff(seeds)) expect(await (await boot(type, order)).doors(), spelled(order)).toEqual(without);
        }
    }, 30_000);

    // The slot held one of these rows before the disabled package's was loaded over it.
    it.each(['position', 'capability', 'translation', 'seed'])('%s: a row that counts is still the one served, wherever the disabled package\'s row is loaded among them', async (type) => {
        // The version `/layers` gives beside a third package's row is another judgment's, and is left out.
        const answersOf = async (d: Awaited<ReturnType<typeof boot>>) => {
            const answers = await d.doors();
            delete (answers['/layers'] as { body: Row }).body.overlayVersion;
            return answers;
        };
        for (const seeds of [[ENV_ROW], [THIRD_ROW], [ENV_ROW, THIRD_ROW], [THIRD_ROW, ENV_ROW]]) {
            const without = await boot(type, seeds);
            expect(seeds.map(([label]) => label)).toContain((await without.itemOf({})).label);
            const expected = await answersOf(without);
            for (const order of withOff(seeds)) expect(await answersOf(await boot(type, order)), spelled(order)).toEqual(expected);
        }
    }, 30_000);

    it.each(['position', 'capability', 'translation', 'seed'])('%s: the disabled package\'s customization package is hidden with it', async (type) => {
        const without = await (await boot(type, [])).doors();
        for (const order of [[OFF_ROW, PAIR_ROW], [PAIR_ROW, OFF_ROW]]) {
            expect(await (await boot(type, order)).doors(), spelled(order)).toEqual(without);
        }
    });
});

describe('position and capability, by door', () => {
    const item = (label: string) => ({ label, _packageId: ON });

    it.each(['position', 'capability'])('%s: by name, listed and previewed, the enabled package\'s item', async (type) => {
        const d = await boot(type, [OFF_ROW]);
        const read = await d.get('/:type/:name', d.at);
        expect(read).toMatchObject({ status: 200, body: { item: item(`shipped by ${ON}`) } });
        expect(await d.get('/:type/:name', d.at, { preview: 'draft' })).toMatchObject({ status: 200, body: { item: item(`shipped by ${ON}`) } });
        expect(await d.list()).toEqual([expect.objectContaining(item(`shipped by ${ON}`))]);
    });

    it.each(['position', 'capability'])('%s: a save of what the read served is refused, as with nothing disabled, and stores nothing', async (type) => {
        const d = await boot(type, [OFF_ROW]);
        const before = d.stored();
        const read = await d.itemOf({});
        expect(read.label).toBe(`shipped by ${ON}`);
        const error = await d.protocol.saveMetaItem({ ...d.at, item: { ...read, description: 'edited' } }).then(() => undefined, (e: any) => e);
        expect(error).toMatchObject({ status: 403, code: 'NOT_OVERRIDABLE' });
        expect(d.stored()).toEqual(before);
    });

    it('translation, which takes the save: what the read served is stored for the enabled package, never the disabled package\'s content', async () => {
        const d = await boot('translation', [OFF_ROW]);
        await d.protocol.saveMetaItem({ ...d.at, item: await d.itemOf({}) });
        expect(d.stored()).toEqual([`active:off row@${OFF}`, `active:shipped by ${ON}@${ON}`]);
    });
});

describe('CONTROLS', () => {
    const REPORTED = ['position', 'capability', 'translation', 'seed'];

    it.each(REPORTED)('%s: with the package enabled again, and no restart, its row is served as before', async (type) => {
        const d = await boot(type, [OFF_ROW]);
        expect(await d.itemOf({})).toMatchObject({ label: `shipped by ${ON}` });
        d.registry.enablePackage(OFF);
        expect(await d.itemOf({})).toMatchObject({ label: 'off row' });
        expect((await d.list()).map((i: any) => i.label)).toEqual(['off row']);
        d.registry.disablePackage(OFF);
        expect(await d.itemOf({})).toMatchObject({ label: `shipped by ${ON}` });
    });

    it.each([...REPORTED, 'view', 'doc', 'form'])('%s: every holder disabled: no item by name, none listed', async (type) => {
        const d = await boot(type, [OFF_ROW]);
        d.registry.disablePackage(ON);
        expect((await d.get('/:type/:name', d.at)).status).toBe(404);
        expect(await d.list()).toEqual([]);
    });

    it.each(REPORTED)('%s: no enabled package holds the name: no item; an enabled package\'s own row is that package\'s item', async (type) => {
        const alone = await boot(type, [OFF_ROW], { shippers: [] });
        expect((await alone.get('/:type/:name', alone.at)).status).toBe(404);
        expect(await alone.list()).toEqual([]);
        for (const order of withOff([ON_ROW])) {
            const d = await boot(type, order, { shippers: [] });
            expect(await d.itemOf({}), spelled(order)).toMatchObject({ label: 'on row', _packageId: ON });
        }
    });

    // A `position` and a `capability` have one definition per name: the second package's is refused at registration.
    it.each(['translation', 'seed'])('%s: the disabled package ships the item too: the enabled package\'s item, as before', async (type) => {
        for (const shippers of [[ON, OFF], [OFF, ON]]) {
            const d = await boot(type, [OFF_ROW], { shippers });
            expect(await d.itemOf({}), shippers.join()).toMatchObject({ label: `shipped by ${ON}` });
            expect((await d.list()).map((i: any) => i.label)).toEqual([`shipped by ${ON}`]);
        }
    });

    it('a row deleted since it was loaded is not served from the record of what the slot held', async () => {
        const d = await boot('translation', [ENV_ROW, OFF_ROW]);
        expect(await d.itemOf({})).toMatchObject({ label: 'env row' });
        await d.protocol.engine.delete('sys_metadata', { where: { id: 'k0' } });
        expect(await d.itemOf({})).toMatchObject({ label: `shipped by ${ON}` });
        expect(d.stored()).toEqual([`active:off row@${OFF}`]);
        expect((await d.list()).map((i: any) => i.label)).toEqual([`shipped by ${ON}`]);
    });
});

describe('/layers, where the enabled package that ships the item stores a row too', () => {
    it.each(['position', 'translation', 'view', 'dashboard'])('%s: it answers, and never names the disabled package', async (type) => {
        const without = await (await boot(type, [ON_ROW])).get('/:type/:name/layers', { type, name: nameOf(type) });
        expect(without.status).toBe(200);
        for (const order of withOff([ON_ROW])) {
            const answer = await (await boot(type, order)).get('/:type/:name/layers', { type, name: nameOf(type) });
            expect(withoutTimes(answer), spelled(order)).toEqual(withoutTimes(without));
        }
    });

    it('CONTROL: two enabled packages\' rows are still refused, and the refusal names those two alone', async () => {
        const d = await boot('translation', [ON_ROW, OFF_ROW, THIRD_ROW]);
        const answer = await d.get('/:type/:name/layers', d.at);
        expect(answer).toMatchObject({ status: 409, body: { code: 'RESOURCE_CONFLICT' } });
        expect(JSON.stringify(answer.body)).not.toContain(OFF);
        expect(answer.body.details.candidates.map((c: any) => c.packageId)).toEqual([ON, THIRD]);
    });
});
