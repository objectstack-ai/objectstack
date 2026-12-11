// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#32451, ADR-0150 D4; epic ruling 6819919065] Two replicas converge to the
 * same per-package answer for a type the metadata service stores per
 * `(package, name)`, because the cluster signal names the row's package.
 *
 * Two `ObjectStackProtocolImplementation` replicas over ONE shared
 * `sys_metadata` store, each with its OWN real `SchemaRegistry` (the registry
 * decides what each exact address serves, so a double cannot stand in for it)
 * and its own `MetadataManager`, joined on the real `metadata.mutated` lane by
 * a bus that delivers every publish to every subscriber. Packages alpha and
 * beta are installed as authored on both. Every write goes through replica A's
 * doors, naming its package; after every step replica B must serve what A
 * serves at alpha's exact address, at beta's, and at the bare read.
 *
 * Measured at #32447's head `45f80780`, before the signal carried the package
 * (step 0 of the card): B re-read the first row the store returned, so after
 * A saved beta's row B still served alpha's at every address (steps 2, 3 and
 * 5 below diverged), and a removal converged only because B re-registered
 * whichever row was left.
 *
 * The protocol's own pins (absent versus `null`, the unstamped signal, the
 * resync ledger) live in `@objectstack/metadata-protocol`'s
 * `protocol.cluster-mutation-fanout.test.ts`.
 */
import './__fixtures__/lint-root-preload.testkit.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ObjectStackProtocolImplementation, METADATA_MUTATION_CLUSTER_CHANNEL } from '@objectstack/metadata-protocol';
import { MetadataManager } from '@objectstack/metadata';
import { assertEngineDeleteDispatch, assertEngineFindOnePredicate, assertEngineUpdateDispatch } from '@objectstack/metadata-core';
import { SchemaRegistry } from './registry.js';

const ALPHA = 'com.acme.alpha';
const BETA = 'com.acme.beta';
const NAME = 'digest';
const manifest = (id: string) => ({ id, name: id, version: '1.0.0', type: 'app', namespace: id.split('.').pop()! }) as never;

type Row = Record<string, unknown>;

/** Every publish to every subscription, the publisher's own included. */
function makeBus() {
    const subs: Array<{ channel: string; handler: (msg: unknown) => void }> = [];
    const events: Array<Record<string, unknown>> = [];
    const bus = {
        async publish(channel: string, payload: unknown) {
            events.push((payload as { event: Record<string, unknown> }).event);
            for (const s of [...subs]) if (s.channel === channel) s.handler({ channel, payload, publishedAt: Date.now() });
        },
        subscribe(channel: string, handler: (msg: never) => void) {
            const sub = { channel, handler: handler as (msg: unknown) => void };
            subs.push(sub);
            return () => { const i = subs.indexOf(sub); if (i >= 0) subs.splice(i, 1); };
        },
        async close() {},
    };
    return { bus, events };
}

/** The flow a package's probe tool record binds, declared by that package. */
const probeFlowOf = (packageId: string): string => `probe_flow_${packageId.split('.').pop()}`;

/**
 * One replica: its own registry and service over the shared rows. The engine
 * double reads equality and `$in` only; any other operator or combinator is
 * refused loudly rather than read as a field.
 */
function makeReplica(rows: Row[], type: string) {
    const registry = new SchemaRegistry({ multiTenant: false });
    for (const id of [ALPHA, BETA]) registry.installPackage(manifest(id), 'authored');
    // [ADR-0109 M2 publish half] Each package declares the flow its tool record
    // binds (`probeFlowOf`): a tool publish judges the binding against the
    // record's own package, so a record bound to a flow its package does not
    // declare is refused.
    for (const id of [ALPHA, BETA]) {
        registry.registerItem('flow', { name: probeFlowOf(id), label: 'Probe', type: 'autolaunched', nodes: [{ id: 'start', type: 'start', label: 'Start' }], edges: [] }, 'name', id);
    }
    const manager = new MetadataManager({ formats: ['json'], loaders: [] });
    const matches = (row: Row, where: Record<string, unknown> | undefined) =>
        Object.entries(where ?? {}).every(([k, v]) => {
            if (k.startsWith('$')) throw new Error(`engine double: logical operator ${k} is not implemented`);
            if (v !== null && typeof v === 'object') {
                const ops = Object.keys(v);
                if (ops.length !== 1 || ops[0] !== '$in' || !Array.isArray((v as { $in?: unknown }).$in)) {
                    throw new Error(`engine double: operator ${ops.join(', ')} is not implemented`);
                }
                return (v as { $in: unknown[] }).$in.includes(row[k] ?? null);
            }
            return (row[k] ?? null) === v;
        });
    const pick = (table: string, opts?: { where?: Record<string, unknown>; limit?: number }) => {
        if (table !== 'sys_metadata') return [];
        const hits = rows.filter((r) => matches(r, opts?.where));
        return typeof opts?.limit === 'number' ? hits.slice(0, opts.limit) : hits;
    };
    let inserted = 0;
    const engine: Record<string, unknown> = {
        registry,
        async find(table: string, opts?: { where?: Record<string, unknown>; limit?: number }) { return pick(table, opts); },
        async findOne(table: string, opts?: { where?: Record<string, unknown> }) {
            assertEngineFindOnePredicate(table, opts as never);
            return pick(table, opts)[0] ?? null;
        },
        async insert(table: string, data: Row) {
            if (table !== 'sys_metadata') return { id: 'side_effect_skip' };
            inserted += 1;
            const row = { ...data, id: `${type}_${String(data.package_id)}_${String(data.bundle_member ?? '')}_${inserted}` };
            rows.push(row);
            return { id: row.id };
        },
        async update(table: string, data: Row, options?: Record<string, unknown>) {
            assertEngineUpdateDispatch(data, options);
            if (table !== 'sys_metadata') return { id: null };
            const hit = rows.find((r) => r.id === (options as { where?: { id?: unknown } })?.where?.id);
            if (!hit) return { id: null };
            Object.assign(hit, data);
            return { id: hit.id };
        },
        async delete(_t: string, options?: Record<string, unknown>) {
            assertEngineDeleteDispatch(options);
            const at = rows.findIndex((r) => r.id === (options as { where?: { id?: unknown } })?.where?.id);
            if (at >= 0) rows.splice(at, 1);
            return { deleted: at >= 0 ? 1 : 0 };
        },
        async count(table: string, opts?: { where?: Record<string, unknown> }) { return pick(table, opts).length; },
        async transaction(fn: (ctx: unknown, info: unknown) => Promise<unknown>) { return fn(undefined, { owned: true }); },
        async execute() { return {}; },
        async syncObjectSchema() { return true; },
    };
    // A control-plane kernel, whose registry takes stored rows.
    const protocol = new ObjectStackProtocolImplementation(
        engine as never, () => new Map<string, unknown>([['metadata', manager]]) as never, undefined,
    ) as any;
    const label = (item: unknown) => (item as { label?: string } | undefined)?.label ?? null;
    /** `[alpha, beta, bare]`: what this replica serves at each address. */
    const serves = (member?: string) => [
        label(registry.getPackageScopedItem(type, NAME, ALPHA, member)),
        label(registry.getPackageScopedItem(type, NAME, BETA, member)),
        label(registry.getItem(type, NAME, undefined, member)),
    ];
    return { protocol, serves };
}

function makeCluster(type: string) {
    const rows: Row[] = [];
    const { bus, events } = makeBus();
    const a = makeReplica(rows, type);
    const b = makeReplica(rows, type);
    a.protocol.attachMetadataMutationPubSub(bus, 'node-a');
    b.protocol.attachMetadataMutationPubSub(bus, 'node-b');
    return { rows, bus, events, a, b };
}

const settle = () => new Promise((r) => setTimeout(r, 0));

const bodyOf = (type: string, label: string, extra: Record<string, unknown> = {}) => (type === 'action'
    ? { name: NAME, label, type: 'script', target: `${label}_impl`, ...extra }
    : type === 'email_template'
        ? { name: NAME, label, subject: `${label} subject`, bodyHtml: `${label} body`, ...extra }
        : { name: NAME, label, widgets: [], ...extra });

async function save(c: ReturnType<typeof makeCluster>, type: string, packageId: string, label: string, extra?: Record<string, unknown>) {
    const res = await c.a.protocol.saveMetaItem({ type, name: NAME, packageId, item: bodyOf(type, label, extra) });
    expect(res.success).toBe(true);
    await settle();
}

async function remove(c: ReturnType<typeof makeCluster>, type: string, packageId: string) {
    const res = await c.a.protocol.deleteMetaItem({ type, name: NAME, packageId });
    expect(res.success).toBe(true);
    await settle();
}

afterEach(() => { vi.restoreAllMocks(); });

describe('[#32451] two replicas converge to the same per-package answer for a slotted type (ADR-0150 D4)', () => {
    it.each([['action'], ['email_template']])('%s: after every one of the six measured steps, B serves what A serves at alpha\'s address, at beta\'s and at the bare read', async (type) => {
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        const c = makeCluster(type);
        const step = async (label: string, write: () => Promise<void>) => {
            await write();
            expect({ step: label, b: c.b.serves() }).toEqual({ step: label, b: c.a.serves() });
        };

        await step('1 save alpha-1', () => save(c, type, ALPHA, 'alpha-1'));
        await step('2 save beta-1', () => save(c, type, BETA, 'beta-1'));
        await step('3 save beta-2', () => save(c, type, BETA, 'beta-2'));
        await step('4 remove alpha', () => remove(c, type, ALPHA));
        await step('5 save alpha-3', () => save(c, type, ALPHA, 'alpha-3'));
        await step('6 remove beta', () => remove(c, type, BETA));

        // The step-2 answer the peer used to get wrong, by value: A serves
        // beta's row, and so does B (at 45f80780 B served alpha-1 here).
        expect(c.events.filter((e) => e.state === 'active').map((e) => e.packageId)).toEqual([ALPHA, BETA, BETA, ALPHA]);
        expect(c.events.filter((e) => e.state === 'deleted').map((e) => e.packageId)).toEqual([ALPHA, BETA]);
    });

    it('email_template: a member of one package\'s template converges at that member\'s address, beside the other package\'s template', async () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        const c = makeCluster('email_template');
        await save(c, 'email_template', ALPHA, 'alpha-1');
        await save(c, 'email_template', BETA, 'beta-1');

        await save(c, 'email_template', ALPHA, 'alpha-zh', { locale: 'zh-CN' });

        expect(c.events[c.events.length - 1]).toMatchObject({ member: 'zh-CN', packageId: ALPHA });
        expect(c.b.serves('zh-CN')).toEqual(c.a.serves('zh-CN'));
        expect(c.b.serves()).toEqual(c.a.serves());
        expect(c.b.serves('zh-CN')[0]).toBe('alpha-zh');
    });

    describe('CONTROLS', () => {
        it('a name one package holds converges as before, stamped and unstamped', async () => {
            vi.spyOn(console, 'warn').mockImplementation(() => {});
            const c = makeCluster('action');
            await save(c, 'action', ALPHA, 'alpha-1');
            expect(c.b.serves()).toEqual(c.a.serves());
            expect(c.b.serves()).toEqual(['alpha-1', null, 'alpha-1']);

            // An unstamped hint from a replica that predates the field, after a
            // write whose own hint was lost: the one stored binding converges.
            c.rows[0].metadata = JSON.stringify(bodyOf('action', 'alpha-2'));
            c.rows[0].checksum = 'sha256:alpha-2';
            await c.bus.publish(METADATA_MUTATION_CLUSTER_CHANNEL, {
                originNode: 'node-c',
                event: { type: 'action', name: NAME, state: 'active', organizationId: null },
            });
            await settle();
            expect(c.b.serves()).toEqual(['alpha-2', null, 'alpha-2']);
        });

        it('`dashboard`, a type converged by name, is unchanged: the peer still re-reads the name (the two-row residual the ruling carries to its own card)', async () => {
            vi.spyOn(console, 'warn').mockImplementation(() => {});
            const c = makeCluster('dashboard');
            await save(c, 'dashboard', ALPHA, 'alpha-1');
            expect(c.b.serves()).toEqual(c.a.serves());

            await save(c, 'dashboard', BETA, 'beta-1');

            // A by-name type is read by name, as at 45f80780: the first stored
            // row (alpha's), not the row the writer wrote…
            expect(c.a.serves()[2]).toBe('beta-1');
            expect(c.b.serves()[2]).toBe('alpha-1');
            // …though the signal is stamped for every type.
            expect(c.events[c.events.length - 1]).toMatchObject({ packageId: BETA });
        });
    });
});

/**
 * [#32663] The writer's own registry face, beside the peer's. Before this
 * change a stored row of a slotted type took the name's ONE bare slot, so
 * after alpha and beta each saved a row, both replicas answered the last
 * write at both packages' exact addresses in the registry (measured on main:
 * `[null, 'row-beta', 'row-beta']` after alpha then beta), while the protocol's
 * exact reads, row-served, answered each package's own row. Each row now lives
 * in its own package's overlay slot: the registry face matches the exact
 * reads on the writer and on the peer, in both save orders.
 */
describe('[#32663] each package\'s stored row is its own registry slot, on the writer and on the peer, in both save orders', () => {
    const read = async (protocol: any, type: string, packageId?: string) => {
        try {
            return (await protocol.getMetaItem({ type, name: NAME, ...(packageId ? { packageId } : {}) }))?.item?.label;
        } catch (e) {
            const err = e as { code?: string; status?: number };
            return `${err.status} ${err.code}`;
        }
    };
    for (const type of ['action', 'tool', 'email_template']) {
        for (const saved of [[ALPHA, BETA], [BETA, ALPHA]] as const) {
            it(`${type} (${saved[0] === ALPHA ? 'alpha' : 'beta'} saved first): alpha's and beta's slots are their own rows on both replicas, and the exact reads agree`, async () => {
                vi.spyOn(console, 'warn').mockImplementation(() => {});
                const c = makeCluster(type);
                const body = (label: string, id: string) => (type === 'tool' ? { name: NAME, label, description: label, parameters: { type: 'object', properties: {} }, binding: { type: 'flow', name: probeFlowOf(id) }, effect: 'write' } : bodyOf(type, label));
                for (const id of saved) {
                    const res = await c.a.protocol.saveMetaItem({ type, name: NAME, packageId: id, item: body(`row-${id.split('.').pop()}`, id) });
                    expect(res.success).toBe(true);
                    await settle();
                }
                // FROM (main): both replicas `[null, last, last]` at the two slots.
                expect(c.a.serves().slice(0, 2), 'the writer').toEqual(['row-alpha', 'row-beta']);
                expect(c.b.serves(), 'the peer').toEqual(c.a.serves());
                expect([await read(c.a.protocol, type, ALPHA), await read(c.a.protocol, type, BETA)]).toEqual(['row-alpha', 'row-beta']);
                // The read naming no package refuses (#32607). For `action`
                // this is a move: on main the last-hydrated row answered it 200.
                expect(await read(c.a.protocol, type)).toBe('409 RESOURCE_CONFLICT');
            });
        }
    }
    it('CONTROL — one package\'s row of a name: its slot, its exact read and the read naming no package, on both replicas, as before', async () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        const c = makeCluster('tool');
        const res = await c.a.protocol.saveMetaItem({ type: 'tool', name: NAME, packageId: BETA, item: { name: NAME, label: 'row-beta', description: 'row-beta', parameters: { type: 'object', properties: {} }, binding: { type: 'flow', name: probeFlowOf(BETA) }, effect: 'write' } });
        expect(res.success).toBe(true);
        await settle();
        expect([c.a.serves(), c.b.serves()]).toEqual([[null, 'row-beta', 'row-beta'], [null, 'row-beta', 'row-beta']]);
        expect([await read(c.a.protocol, 'tool', BETA), await read(c.a.protocol, 'tool')]).toEqual(['row-beta', 'row-beta']);
    });
});
