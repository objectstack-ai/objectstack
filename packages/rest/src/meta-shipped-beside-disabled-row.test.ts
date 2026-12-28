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
const ON_PAIR = `${ON}.custom`;
const NAME = 'qa_thing';

type Row = Record<string, unknown>;
/** One stored row: its label, state and package. */
type Seed = readonly [label: string, state: 'active' | 'draft', packageId: string | null];

const OFF_ROW: Seed = ['off row', 'active', OFF];
const PAIR_ROW: Seed = ['pair row', 'active', OFF_PAIR];
const ON_ROW: Seed = ['on row', 'active', ON];
const THIRD_ROW: Seed = ['third row', 'active', THIRD];
const ON_PAIR_ROW: Seed = ['on pair row', 'active', ON_PAIR];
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
    dashboard: { widgets: [] },
    email_template: { subject: 'x', bodyHtml: '<p>x</p>' },
    report: { dataset: 'qa_dataset', values: ['count'] },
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
    /**
     * `'restart'`: the package is disabled before the rows load. `'disabled after'`: they load while it is enabled.
     * `'disabled again'`: disabled before they load, then enabled and disabled, with no restart.
     */
    readonly when?: 'restart' | 'disabled after' | 'disabled again';
    /** The packages that ship the item in code. */
    readonly shippers?: readonly string[];
    /** The kernel's environment; `null` for the control plane, whose list loads the rows again. */
    readonly environment?: string | null;
    /** The items; each is shipped, and stored in every one of the rows. */
    readonly names?: readonly string[];
    /** The disabled package depends on the enabled one. */
    readonly dependent?: boolean;
    /** `false` for a server without the item cache, whose plain read states the item's `version`. */
    readonly enableCache?: boolean;
}

/** The rows stored in `seeds`' order, then loaded, as a boot does. */
async function boot(type: string, seeds: readonly Seed[], { when = 'restart', shippers = [ON], environment = 'env_test', names = [nameOf(type)], dependent = false, enableCache = true }: Arrangement = {}) {
    const registry = new SchemaRegistry({ multiTenant: false });
    (registry as any).logLevel = 'silent';
    for (const id of [OFF, ON, THIRD]) {
        registry.installPackage({ id, name: id, version: '1.0.0', type: 'app', ...(dependent && id === OFF ? { dependencies: { [ON]: '^1.0.0' } } : {}) } as any, 'code');
    }
    for (const [id, base] of [[OFF_PAIR, OFF], [ON_PAIR, ON]]) {
        registry.installPackage({ id, name: id, version: '1.0.0', type: 'app', dependencies: { [base]: '^1.0.0' } } as any, 'authored');
    }
    for (const name of names) for (const id of shippers) registry.registerItem(type, { ...bodyOf(type, `shipped by ${id}`), name } as any, 'name', id);
    if (when !== 'disabled after') registry.disablePackage(OFF);
    const rows: Row[] = names.flatMap((name, n) => seeds.map(([label, state, packageId], i) => ({
        id: `k${n * seeds.length + i}`, type, name, state, package_id: packageId, organization_id: null, bundle_member: null, version: 1,
        checksum: `sha-${label}`, metadata: JSON.stringify({ ...bodyOf(type, label), name }),
    })));
    const protocol = new ObjectStackProtocolImplementation(makeEngine(registry, rows), undefined, environment ?? undefined) as any;
    await protocol.loadMetaFromDb();
    if (when === 'disabled again') registry.enablePackage(OFF);
    if (when !== 'restart') registry.disablePackage(OFF);

    const rest: any = new RestServer(new Proxy({}, { get: () => () => undefined }) as any, protocol, { api: { requireAuth: false }, metadata: { enableCache } } as any);
    rest.resolveExecCtx = async () => ({ userId: 'u1', systemPermissions: ['manage_metadata'], isSystem: true });
    rest.metadataServiceProvider = async () => ({ getPublished: async () => undefined });
    rest.objectQLProvider = async () => ({ registry });
    rest.registerRoutes();
    const at = { type, name: nameOf(type) };
    const call = async (method: string, path: string, params: Record<string, string>, query: Record<string, string>, headers: Record<string, string>, sent: unknown) => {
        const route = rest.getRoutes().find((r: any) => r.method === method && r.path === `/api/v1/meta${path}`);
        const res: any = { statusCode: 200, body: undefined };
        for (const member of ['header', 'setHeader', 'write', 'end', 'send']) res[member] = () => res;
        res.status = (code: number) => { res.statusCode = code; return res; };
        res.json = (body: unknown) => { res.body = body; return res; };
        await route.handler({ method, path: route.path, params, query, body: sent, headers }, res);
        return { status: res.statusCode as number, body: res.body };
    };
    const get = (path: string, params: Record<string, string>, query: Record<string, string> = {}) => call('GET', path, params, query, {}, {});
    /** The save naming no package, sent back with the `version` a read gave. */
    const save = (label: string, version: string) => call('PUT', '/:type/:name', at, {}, { 'if-match': version }, bodyOf(type, label));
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
        await ask('?package= the third package', () => get('/:type/:name', at, { package: THIRD }));
        await ask('execution read', async () => (await protocol.getMetaItemForExecution(at))?.item);
        await ask('list', async () => named((await get('/:type', { type })).body));
        await ask('list ?preview=draft', async () => named((await get('/:type', { type }, { preview: 'draft' })).body));
        await ask('list of the enabled package', async () => named(await protocol.getMetaItems({ type, packageId: ON })));
        await ask('execution list', async () => named(await protocol.getMetaItemsForExecution({ type })));
        await ask('by name after the list', () => itemOf({}));
        return answers;
    };
    const stored = () => rows.map((r) => `${r.state}:${JSON.parse(String(r.metadata)).label}@${r.package_id ?? 'null'}`).sort();
    return { registry, protocol, at, get, save, doors, stored, itemOf, list: async () => named(await protocol.getMetaItems({ type })) };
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
        for (const seeds of [[ENV_ROW], [THIRD_ROW], [ENV_ROW, THIRD_ROW], [THIRD_ROW, ENV_ROW]]) {
            const without = await boot(type, seeds);
            expect(seeds.map(([label]) => label)).toContain((await without.itemOf({})).label);
            const expected = await without.doors();
            for (const order of withOff(seeds)) expect(await (await boot(type, order)).doors(), spelled(order)).toEqual(expected);
        }
    }, 30_000);

    it.each(['position', 'capability', 'translation', 'seed'])('%s: the disabled package\'s customization package is hidden with it', async (type) => {
        const without = await (await boot(type, [])).doors();
        for (const order of [[OFF_ROW, PAIR_ROW], [PAIR_ROW, OFF_ROW]]) {
            expect(await (await boot(type, order)).doors(), spelled(order)).toEqual(without);
        }
    });
});

describe('arrangements where the disabled package has more to do with the item than its row', () => {
    // `/layers` reports a dependent's row as a shadowed layer over the item its base ships, and `/published` answers that layer.
    it.each(['position', 'translation', 'view', 'form', 'dashboard', 'email_template', 'report', 'permission'])('%s: it depends on the enabled package that ships the item: its row is no layer of the item', async (type) => {
        const without = await (await boot(type, [], { dependent: true })).doors();
        const d = await boot(type, [OFF_ROW], { dependent: true });
        expect(await d.doors()).toEqual(without);
        expect((await d.get('/:type/:name/published', d.at)).body).toMatchObject({ label: `shipped by ${ON}` });
        const naming = await d.get('/:type/:name/layers', d.at, { package: ON });
        expect(naming.status).toBe(200);
        expect(JSON.stringify(naming.body)).not.toContain('off row');
        d.registry.enablePackage(OFF);
        expect(await d.get('/:type/:name/layers', d.at, { package: ON })).toMatchObject({ status: 200, body: { overlay: { label: 'off row' } } });
        // A `permission` two enabled packages hold is refused where the request names neither.
        expect(await d.get('/:type/:name/layers', d.at)).toMatchObject(type === 'permission' ? { status: 409 } : { status: 200, body: { overlay: { label: 'off row' } } });
    });

    // The slot's entry is then stamped with the disabled package, and the registry lists neither it nor the row it was loaded over.
    // Where that package registered first, the reads withhold its item, the answer without the row included.
    describe('it ships the item too, beside two enabled packages that do', () => {
        const ORDERS = { first: [OFF, ON, THIRD], 'in the middle': [THIRD, OFF, ON], last: [ON, THIRD, OFF] };
        const TYPES = ['translation', 'seed', 'theme', 'validation', 'queue', 'sharing_rule', 'assignment_rule', 'form', 'view'];

        it.each(TYPES.flatMap((type) => Object.keys(ORDERS).map((at) => [type, at as keyof typeof ORDERS] as const)))('%s, registered %s: every read door, whichever row was loaded first', async (type, at) => {
            const shippers = ORDERS[at];
            for (const environment of ['env_test', null]) for (const seeds of [[], [ON_ROW], [THIRD_ROW]]) {
                const without = await (await boot(type, seeds, { shippers, environment })).doors();
                for (const order of withOff(seeds)) expect(await (await boot(type, order, { shippers, environment })).doors(), `${environment}: ${spelled(order)}`).toEqual(without);
            }
        }, 30_000);

        // `/layers` and `/published` answer `404` where the by-name read has no item, and would show the item registered first where it has one.
        it.each(TYPES.filter((type) => type !== 'form' && type !== 'view'))('%s, registered first: no item, by name, at /published and at /layers', async (type) => {
            const d = await boot(type, [OFF_ROW], { shippers: ORDERS.first });
            for (const path of ['', '/published', '/layers']) expect(await d.get(`/:type/:name${path}`, d.at), path).toMatchObject({ status: 404 });
        });

        it.each(TYPES.filter((type) => type !== 'view'))('%s, registered in the middle: by name, the item of the enabled package registered first, not the first by id', async (type) => {
            const d = await boot(type, [OFF_ROW], { shippers: ORDERS['in the middle'] });
            expect(await d.get('/:type/:name', d.at)).toMatchObject({ status: 200, body: { item: { label: `shipped by ${THIRD}`, _packageId: THIRD } } });
        });
    });

    // The disable takes the row of no package out of the slot, and leaves it empty: the enabled package's row loaded before is not served from the record.
    it('doc: it ships the item too, and is disabled after the load: a row of no package that left the slot uncovers no other', async () => {
        for (const shippers of [[ON, OFF], [OFF, ON]]) for (const seeds of [[ENV_ROW], [ON_ROW, ENV_ROW], [ENV_ROW, ON_ROW]]) {
            const at = { shippers, when: 'disabled after' } as const;
            const without = await (await boot('doc', seeds, at)).doors();
            const d = await boot('doc', [...seeds, OFF_ROW], at);
            expect(await d.doors(), `${shippers.join()}: ${spelled(seeds)}`).toEqual(without);
        }
    });

    // The answer without the disabled package's row is the shipped item here, so the comparison is with a restart.
    it('doc: it ships the item too, and is disabled again with no restart: the enabled package\'s row loaded first, as after a restart', async () => {
        const rows = [ON_ROW, ENV_ROW, OFF_ROW];
        for (const shippers of [[ON, OFF], [OFF, ON]]) {
            const d = await boot('doc', rows, { shippers, when: 'disabled again' });
            expect(await d.get('/:type/:name', d.at), shippers.join()).toMatchObject({ status: 200, body: { item: { label: 'on row' } } });
            expect((await d.list()).map((item: any) => item.label), shippers.join()).toEqual(['on row']);
            expect(await d.doors(), shippers.join()).toEqual(await (await boot('doc', rows, { shippers })).doors());
        }
    });

    it('doc: beside a row of no package, the list is answered, as with nothing disabled', async () => {
        const d = await boot('doc', [ENV_ROW, OFF_ROW], { shippers: [ON, THIRD, OFF] });
        expect((await d.get('/:type', { type: 'doc' })).status).toBe(200);
    });

    it.each(['position', 'view', 'dashboard', 'doc'])('%s: no package ships the item: the list shows the enabled package\'s row, and no row of the disabled package\'s customization package', async (type) => {
        for (const order of withOff([ON_ROW, PAIR_ROW])) {
            const d = await boot(type, order, { shippers: [] });
            expect((await d.list()).map((item: any) => item.label), spelled(order)).toEqual(['on row']);
        }
    });
});

describe('two or more enabled packages ship the item: a disabled package\'s stored row changes no read either', () => {
    // A `position` and a `capability` have one definition per name: a second shipper is refused at registration.
    const TWO_SHIPPER_TYPES = ONE_SLOT_TYPES.filter((type) => type !== 'position' && type !== 'capability');
    /** The other rows stored: of either shipper, of both, of the first one's customization package, of no package. */
    const BESIDE: ReadonlyArray<readonly Seed[]> = [
        [], [ON_ROW], [THIRD_ROW], [ENV_ROW], [ON_ROW, THIRD_ROW], [ON_ROW, ON_PAIR_ROW], [ENV_ROW, ON_ROW], [ENV_ROW, THIRD_ROW, ON_ROW], [ON_ROW, ON_DRAFT],
    ];

    /** An action's refusal beside the row is worded shorter and names its packages in another order: compared by its code and who they are. */
    const compared = (type: string, answers: unknown) => JSON.parse(JSON.stringify(answers, (key, v) => {
        if (type !== 'action') return v;
        return key === 'error' || key === 'message' ? undefined : key === 'candidates' ? v.map((c: any) => c.packageId).sort() : v;
    }));

    // `dashboard`, `email_template` and `report` are read by package; a row of no package is one more item of the name there.
    it.each([...TWO_SHIPPER_TYPES, 'dashboard', 'email_template', 'report'])('%s: every read door, whichever package registered and whichever row was loaded first', async (type) => {
        for (const shippers of [[ON, THIRD], [THIRD, ON]]) {
            for (const seeds of BESIDE) {
                const without = compared(type, await (await boot(type, seeds, { shippers })).doors());
                for (const order of withOff(seeds)) {
                    expect(compared(type, await (await boot(type, order, { shippers })).doors()), `${shippers.join()}: ${spelled(order)}`).toEqual(without);
                }
            }
        }
    }, 60_000);

    it.each(['form', 'queue', 'sharing_rule', 'assignment_rule', 'translation'])('%s: /layers beside one enabled package\'s row answers that row, on both kernels', async (type) => {
        for (const environment of ['env_test', null]) for (const order of withOff([ON_ROW])) {
            const d = await boot(type, order, { shippers: [ON, THIRD], environment });
            const answer = await d.get('/:type/:name/layers', d.at);
            expect(answer, spelled(order)).toMatchObject({ status: 200, body: { overlay: { label: 'on row' } } });
            expect(JSON.stringify(answer.body)).not.toContain(OFF);
        }
    });

    it('translation: by name, previewed and through _env, the enabled package\'s row', async () => {
        for (const order of withOff([ON_ROW])) {
            const d = await boot('translation', order, { shippers: [ON, THIRD] });
            for (const answer of [await d.get('/:type/:name', d.at), await d.get('/:type/:name', d.at, { preview: 'draft' }), await d.get('/:type/:ns/:name', { ...d.at, ns: '_env' })]) {
                expect(answer, spelled(order)).toMatchObject({ status: 200, body: { item: { label: 'on row', _packageId: ON } } });
            }
        }
    });

    it.each(['translation', 'view', 'dashboard', 'email_template'])('%s: the row of the disabled package\'s customization package is hidden with it, in the list too', async (type) => {
        for (const seeds of [[], [ON_ROW]]) {
            const without = await (await boot(type, seeds, { shippers: [ON, THIRD] })).doors();
            for (const order of withOff([...seeds, PAIR_ROW])) {
                expect(await (await boot(type, order, { shippers: [ON, THIRD] })).doors(), spelled(order)).toEqual(without);
            }
        }
    });

    it.each(['dashboard', 'email_template', 'report'])('%s: beside the disabled package\'s row, the row of no package is still the item of the name', async (type) => {
        for (const order of withOff([ENV_ROW])) {
            const d = await boot(type, order, { shippers: [ON, THIRD] });
            expect(await d.get('/:type/:name', d.at), spelled(order)).toMatchObject({ status: 200, body: { item: { label: 'env row' } } });
            expect(await d.get('/:type/:name/layers', d.at), spelled(order)).toMatchObject({ status: 200, body: { overlay: { label: 'env row' } } });
        }
    });

    it('CONTROL: a /layers refused between two enabled packages\' rows is refused in the same words, and names those two alone', async () => {
        for (const type of ['form', 'translation', 'view']) {
            const without = await (await boot(type, [ON_ROW, THIRD_ROW], { shippers: [ON, THIRD] })).get('/:type/:name/layers', { type, name: nameOf(type) });
            expect(without).toMatchObject({ status: 409, body: { code: 'RESOURCE_CONFLICT' } });
            for (const order of withOff([ON_ROW, THIRD_ROW])) {
                const answer = await (await boot(type, order, { shippers: [ON, THIRD] })).get('/:type/:name/layers', { type, name: nameOf(type) });
                expect(answer, spelled(order)).toEqual(without);
                expect(JSON.stringify(answer.body)).not.toContain(OFF);
            }
        }
    });
});

describe('the `version` a read gives is the one of the row the save writes', () => {
    /** The rows that count, the disabled package's, who ships the item, and the row a save naming no package writes. */
    type Case = readonly [type: string, counts: readonly Seed[], off: readonly Seed[], shippers: readonly string[], written: Seed];
    const CASES: readonly Case[] = [
        // FROM (`main` c1ee52aa): by name, the version of another row, and the save that sent it back `409 METADATA_CONFLICT`; `/layers` was refused.
        ...['translation', 'dashboard', 'email_template', 'report'].flatMap((type): Case[] => [
            [type, [ENV_ROW, THIRD_ROW], [OFF_ROW], [ON], THIRD_ROW],
            [type, [ENV_ROW, ON_ROW], [OFF_ROW, PAIR_ROW], [ON], ON_ROW],
        ]),
        ['translation', [ENV_ROW, ON_ROW], [OFF_ROW, PAIR_ROW], [ON, THIRD], ON_ROW],
        // FROM: `/layers` was refused, naming the disabled package.
        ['translation', [ON_ROW], [OFF_ROW], [ON], ON_ROW],
        ['dashboard', [ON_ROW], [OFF_ROW], [ON], ON_ROW],
        // FROM: both were refused, naming the two shippers.
        ['dashboard', [ENV_ROW], [OFF_ROW], [ON, THIRD], ENV_ROW],
        ['email_template', [ENV_ROW], [OFF_ROW], [ON, THIRD], ENV_ROW],
        ['report', [ENV_ROW], [OFF_ROW], [ON, THIRD], ENV_ROW],
    ];
    const DOORS = { 'by name': ['', 'version'], '/layers': ['/layers', 'overlayVersion'] } as const;
    const titled = CASES.flatMap(([type, counts, off, shippers, written]) => (['by name', '/layers'] as const).map((door) => [type, spelled([...counts, ...off]), shippers.length, door, { counts, off, shippers, written }] as const));

    it.each(titled)('%s, stored: %s; enabled shippers: %i; %s', async (type, _stored, _shippers, door, { counts, off, shippers, written }) => {
        const [path, member] = DOORS[door];
        const at = { shippers, enableCache: false };
        const versionOf = async (d: Awaited<ReturnType<typeof boot>>) => {
            const read = await d.get(`/:type/:name${path}`, d.at);
            expect(read.status).toBe(200);
            return read.body[member];
        };
        const without = await versionOf(await boot(type, counts, at));
        expect(without).toEqual(expect.any(String));
        const orders = off.reduce<Seed[][]>((all, row) => all.flatMap((seeds) => [...seeds, row].map((_, i) => [...seeds.slice(0, i), row, ...seeds.slice(i)])), [[...counts]]);
        for (const order of orders) {
            const d = await boot(type, order, at);
            // The save of a `report` asks for its dataset.
            if (type === 'report') d.registry.registerItem('dataset', { name: 'qa_dataset', object: 'qa_object', dimensions: [], measures: [{ name: 'count', aggregate: 'count' }] } as any, 'name', ON);
            const version = await versionOf(d);
            expect(version, spelled(order)).toBe(without);
            expect(await d.save('saved', version), spelled(order)).toMatchObject({ status: 200 });
            const saved = order.map((row) => `active:${row === written ? 'saved' : row[0]}@${row[2] ?? 'null'}`).sort();
            expect(d.stored(), spelled(order)).toEqual(saved);
            // CONTROL: the row has moved on, so the same version is stale now.
            expect(await d.save('saved again', version), spelled(order)).toMatchObject({ status: 409, body: { code: 'METADATA_CONFLICT' } });
            expect(d.stored(), spelled(order)).toEqual(saved);
        }
    });
});

describe('?package= naming an enabled package that does not hold the item', () => {
    const naming = async (type: string, seeds: readonly Seed[], arrangement: Arrangement = {}) => {
        const d = await boot(type, seeds, arrangement);
        return withoutTimes(await d.get('/:type/:name', d.at, { package: THIRD })) as { status: number; body: any };
    };

    it.each(['position', 'capability'])('%s: the shipped item', async (type) => {
        for (const environment of ['env_test', null]) for (const when of ['restart', 'disabled after'] as const) {
            const answer = await naming(type, [OFF_ROW], { environment, when });
            expect(answer).toMatchObject({ status: 200, body: { item: { label: `shipped by ${ON}`, _packageId: ON } } });
            expect(answer).toEqual(await naming(type, [], { environment, when }));
        }
    });

    it.each(['translation', 'seed', 'theme'])('%s: refused, naming the package that ships it', async (type) => {
        for (const environment of ['env_test', null]) for (const when of ['restart', 'disabled after'] as const) {
            const answer = await naming(type, [OFF_ROW], { environment, when });
            expect(answer).toMatchObject({ status: 409, body: { code: 'RESOURCE_CONFLICT', details: { candidates: [{ kind: 'package', packageId: ON }] } } });
            expect(answer).toEqual(await naming(type, [], { environment, when }));
        }
    });

    // A `doc` row of no package leaves the slot when the disable leaves one enabled holder; loaded over, it is not served from the record of it.
    it.each(['form', 'doc'])('%s the disabled package ships too: refused, naming the enabled one, beside a row of no package too', async (type) => {
        for (const shippers of [[ON, OFF], [OFF, ON]]) for (const seeds of [[], [ENV_ROW]]) for (const when of ['restart', 'disabled after'] as const) {
            const without = await naming(type, seeds, { shippers, when });
            expect(without).toMatchObject({ status: 409, body: { code: 'RESOURCE_CONFLICT', details: { candidates: [{ kind: 'package', packageId: ON }] } } });
            for (const order of withOff(seeds)) expect(await naming(type, order, { shippers, when }), `${shippers.join()}, ${when}: ${spelled(order)}`).toEqual(without);
        }
    });
});

describe('the list', () => {
    const NAMES = Array.from({ length: 6 }, (_, i) => `qa_thing_${i}`);
    const labels = (items: any) => (items.items ?? items).filter((item: any) => NAMES.includes(item?.name)).map((item: any) => item.label);

    it('lists that run at the same time on the control plane, which registers the rows again, list no disabled package\'s row', async () => {
        const d = await boot('seed', [OFF_ROW], { environment: null, names: NAMES });
        const engine = d.protocol.engine;
        const find = engine.find;
        let n = 0;
        engine.find = async (...a: unknown[]) => { await new Promise((done) => setTimeout(done, 1 + (n++ % 5))); return find(...a); };
        const lists = await Promise.all(Array.from({ length: 5 }, () => d.protocol.getMetaItems({ type: 'seed' })));
        for (const list of lists) expect(labels(list)).toEqual(NAMES.map(() => `shipped by ${ON}`));
    });

    it('reads the stored rows once for all the names together, as it does with nothing disabled', async () => {
        const reads = async (disabled: boolean, request: Row) => {
            const d = await boot('seed', [OFF_ROW], { names: NAMES });
            if (!disabled) d.registry.enablePackage(OFF);
            const engine = d.protocol.engine;
            const find = engine.find;
            const wheres: string[] = [];
            engine.find = async (table: string, opts: any) => { if (table === 'sys_metadata') wheres.push(JSON.stringify(opts.where)); return find(table, opts); };
            const list = await d.protocol.getMetaItems({ type: 'seed', ...request });
            return { wheres, labels: labels(list) };
        };
        for (const request of [{}, { packageId: ON }, { names: [NAMES[0]] }, { names: [] }]) {
            const enabled = await reads(false, request);
            const disabled = await reads(true, request);
            expect(disabled.wheres.sort(), JSON.stringify(request)).toEqual(enabled.wheres.sort());
        }
        expect((await reads(true, {})).labels).toEqual(NAMES.map(() => `shipped by ${ON}`));
        expect((await reads(true, { names: [NAMES[0]] })).labels).toEqual([`shipped by ${ON}`]);
    });

    // The disabled package's row carries the envelope of the package that shipped first, the third package's row its own.
    it.each(['translation', 'seed'])('%s: scoped to an enabled package, it never takes the row of the other enabled shipper', async (type) => {
        for (const order of withOff([THIRD_ROW])) {
            const d = await boot(type, order, { shippers: [ON, THIRD] });
            const listed = (await d.protocol.getMetaItems({ type, packageId: ON })).items.filter((item: any) => item.name === d.at.name);
            expect(listed.map((item: any) => item.label), spelled(order)).toEqual([`shipped by ${ON}`]);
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
