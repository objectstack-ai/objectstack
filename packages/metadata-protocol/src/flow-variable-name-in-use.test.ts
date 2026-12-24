// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #43647 — a flow that binds a variable under a name no `{{ }}` hole reads is
 * refused at save and publish, and a flow already in use with such a name is
 * still edited: the names its live body binds are advisories.
 *
 * Such a name is not a dead one (a CEL expression reads it as `vars["金额"]`), so
 * a flow published before the rule may rest on it. What the live flow is comes
 * from the row this write replaces, else from the package that ships the flow.
 */
// Pays the lint root's first load at collection, never inside a clocked case.
import './lint-root-preload.testkit.js';
import { describe, expect, it } from 'vitest';
import { assertEngineDeleteDispatch, assertEngineFindOnePredicate, assertEngineUpdateDispatch } from '@objectstack/metadata-core';
import { NO_PACKAGE_SCOPED_READS } from './no-package-scoped-reads.testkit.js';
import { ObjectStackProtocolImplementation } from './protocol.js';

type Rec = Record<string, any>;

const RULE = 'flow-variable-name-unreadable';
const APP = 'app.test';
/** A package that customizes {@link APP}: its flow overrides the shipped one. */
const CUSTOM = `${APP}.custom`;
const at = { type: 'flow', name: 'pay', packageId: APP };

/** A flow that declares each of `names`, and whose assignment sets each of `sets`. */
const pay = (names: string[], over: Rec = {}, sets: string[] = []): Rec => ({
    name: 'pay', label: 'Pay', type: 'autolaunched', runAs: 'user',
    variables: names.map((name) => ({ name, type: 'number' })),
    nodes: [
        { id: 'start', type: 'start', label: 'Start' },
        ...(sets.length ? [{ id: 'set', type: 'assignment', label: 'Set', config: { assignments: Object.fromEntries(sets.map((n) => [n, 1])) } }] : []),
        { id: 'end', type: 'end', label: 'End' },
    ],
    edges: sets.length
        ? [{ id: 'e1', source: 'start', target: 'set' }, { id: 'e2', source: 'set', target: 'end' }]
        : [{ id: 'e1', source: 'start', target: 'end' }],
    ...over,
});

const matches = (row: Rec, where: Rec = {}): boolean => Object.entries(where).every(([key, want]) => {
    if (want === undefined) return true;
    if (key === '$or') return (want as Rec[]).some((clause) => matches(row, clause));
    if (key === '$and') return (want as Rec[]).every((clause) => matches(row, clause));
    if (key.startsWith('$')) throw new Error(`this store reads no ${key} combinator`);
    if (Array.isArray(want?.$in)) return want.$in.includes(row[key]);
    return row[key] === want;
});

/**
 * The protocol over in-memory tables: `live` stored as the flow's live row,
 * `shipped` held by the registry for `APP`; `sealed`, as the artifact of a managed
 * package, which only an override in `CUSTOM` may replace.
 */
function protocolOver({ live, shipped, sealed }: { live?: Rec; shipped?: Rec; sealed?: boolean } = {}) {
    const tables = new Map<string, Rec[]>();
    const rowsOf = (table: string) => tables.get(table) ?? (tables.set(table, []), tables.get(table)!);
    let nextId = 0;
    if (live) {
        rowsOf('sys_metadata').push({
            id: 'row_live', type: 'flow', name: live.name, state: 'active', package_id: APP, metadata: JSON.stringify(live),
        });
    }
    const manifest = { manifest: { id: APP, type: 'app', version: '1.0.0', namespace: 'test', dependencies: {} } };
    const custom = { manifest: { id: CUSTOM, type: 'app', version: '1.0.0', namespace: 'custom', dependencies: { [APP]: '^1.0.0' } } };
    const served = (type: string, name: string) =>
        (type === 'flow' && shipped?.name === name ? { ...shipped, _packageId: APP, ...(sealed ? { _provenance: 'package' } : {}) } : undefined);
    const engine: Rec = {
        manifests: new Map(sealed ? [[APP, {}]] : []),
        registry: {
            ...NO_PACKAGE_SCOPED_READS,
            registerItem: () => {},
            registerObject: () => {},
            unregisterItem: () => {},
            getItem: served,
            getObject: () => undefined,
            listItems: (type: string) => (sealed && type === 'flow' && shipped ? [served(type, shipped.name)] : []),
            applyNavContributions: (x: unknown) => x,
            getObjectOwner: () => undefined,
            getPackage: (id: string) => (id === APP ? manifest : id === CUSTOM ? custom : undefined),
            getAllPackages: () => [manifest, custom],
            isPackageDisabled: () => false,
            getArtifactItem: (type: string, name: string) => (sealed ? served(type, name) : undefined),
        },
        async find(table: string, query?: Rec) {
            const hits = rowsOf(table).filter((row) => matches(row, query?.where));
            return typeof query?.limit === 'number' ? hits.slice(0, query.limit) : hits;
        },
        async findOne(table: string, query: Rec) {
            assertEngineFindOnePredicate(table, query as never);
            return rowsOf(table).find((row) => matches(row, query.where)) ?? null;
        },
        async insert(table: string, data: Rec) {
            nextId += 1;
            rowsOf(table).push({ ...data, id: `new_${nextId}` });
            return { id: `new_${nextId}` };
        },
        async update(table: string, data: Rec, query: Rec) {
            assertEngineUpdateDispatch(data, query as never);
            const row = rowsOf(table).find((r) => matches(r, query.where));
            return row ? { id: Object.assign(row, data).id } : { id: null };
        },
        async delete(table: string, query: Rec) {
            assertEngineDeleteDispatch(query as never);
            const i = rowsOf(table).findIndex((r) => matches(r, query.where));
            if (i < 0) return { deleted: 0 };
            rowsOf(table).splice(i, 1);
            return { deleted: 1 };
        },
        transaction: async (run: (ctx: unknown, info: { owned: boolean }) => unknown) => run(undefined, { owned: true }),
        syncObjectSchema: async () => true,
    };
    const protocol = new ObjectStackProtocolImplementation(engine as never, () => new Map(), 'env_1') as any;
    const stored = (state: string) => rowsOf('sys_metadata').filter((r) => r.state === state).map((r) => JSON.parse(r.metadata));
    const save = (item: Rec, mode?: string) => protocol.saveMetaItem({ ...at, item, ...(mode ? { mode } : {}) });
    return { protocol, stored, save, rowsOf };
}

const refusal = (write: Promise<unknown>): Promise<any> =>
    write.then(() => { throw new Error('the write was not refused'); }, (error) => error);
const ruled = (findings: Rec[] | undefined) => (findings ?? []).filter((f) => f.rule === RULE).map((f) => [f.path, f.severity]);

describe('#43647 — a new unreadable variable name is refused', () => {
    it.each(['金额', 'a b'])('a new flow declaring %j is not stored, and the refusal names it', async (name) => {
        const { save, stored } = protocolOver();
        const error = await refusal(save(pay([name])));
        expect(error).toMatchObject({ code: 'INVALID_METADATA', status: 422 });
        expect(ruled(error.issues)).toEqual([['flows[0].variables.0.name', 'error']]);
        expect(JSON.stringify(error.issues)).toContain(name);
        expect(stored('active')).toEqual([]);
    });

    it('CONTROL: `amount` saves with no finding', async () => {
        const { save } = protocolOver();
        expect(ruled((await save(pay(['amount']))).advisories)).toEqual([]);
    });

    it('a draft of one saves, and its publish is refused', async () => {
        const { protocol, save, stored } = protocolOver();
        await save(pay(['金额']), 'draft');
        expect(ruled((await refusal(protocol.publishMetaItem(at))).issues)).toEqual([['flows[0].variables.0.name', 'error']]);
        expect(stored('active')).toEqual([]);
    });
});

describe('#43647 — a flow in use with such a name is still edited', () => {
    it('a save of another key lands, with the name as an advisory', async () => {
        const { save, stored } = protocolOver({ live: pay(['金额']) });
        const res = await save(pay(['金额'], { label: 'Renamed' }));
        expect(ruled(res.advisories)).toEqual([['flows[0].variables.0.name', 'warning']]);
        expect(stored('active')).toEqual([expect.objectContaining({ label: 'Renamed' })]);
    });

    it('a draft over it publishes, with the name as an advisory', async () => {
        const { protocol, save, stored } = protocolOver({ live: pay(['金额']) });
        await save(pay(['金额'], { label: 'Edited' }), 'draft');
        const res = await protocol.publishMetaItem(at);
        expect(ruled(res.advisories)).toEqual([['flows[0].variables.0.name', 'warning']]);
        expect(stored('active')).toEqual([expect.objectContaining({ label: 'Edited' })]);
    });

    it.each([['under the package', at], ['naming none', { type: 'flow', name: 'pay' }]])(
        'a publish that names no package finds the live flow too: the draft saved %s', async (_how, address) => {
            const { protocol, stored } = protocolOver({ live: pay(['金额']) });
            await protocol.saveMetaItem({ ...address, item: pay(['金额'], { label: 'Edited' }), mode: 'draft' });
            const res = await protocol.publishMetaItem({ type: 'flow', name: 'pay' });
            expect(ruled(res.advisories)).toEqual([['flows[0].variables.0.name', 'warning']]);
            expect(stored('active')).toEqual([expect.objectContaining({ label: 'Edited' })]);
        });

    it('a draft stored with no package, beside the live flow in a package: the draft and its publish agree', async () => {
        const { protocol, stored, rowsOf } = protocolOver({ live: pay(['金额']) });
        rowsOf('sys_metadata').push({
            id: 'unbound', type: 'flow', name: 'pay', state: 'draft', package_id: null, metadata: JSON.stringify(pay(['金额'], { label: 'Edited' })),
        });
        const judged = await protocol.draftPublishJudgement({ type: 'flow', name: 'pay', packageId: null });
        expect(judged.refusals).toEqual([]);
        expect(ruled(judged.advisories)).toEqual([['flows[0].variables.0.name', 'warning']]);
        const draft = await protocol.getMetaItem({ ...at, state: 'draft' });
        expect(draft.item._diagnostics?.valid).not.toBe(false);
        expect(ruled((await protocol.publishMetaItem({ type: 'flow', name: 'pay' })).advisories)).toEqual([['flows[0].variables.0.name', 'warning']]);
        expect(stored('active')).toEqual([expect.objectContaining({ label: 'Edited' })]);
    });

    it('CONTROL: naming no package excuses no new name, in the draft or its publish', async () => {
        const { protocol, stored } = protocolOver({ live: pay(['金额']) });
        await protocol.saveMetaItem({ type: 'flow', name: 'pay', item: pay(['a b']), mode: 'draft' });
        const draft = await protocol.getMetaItem({ ...at, state: 'draft' });
        expect(draft.item._diagnostics?.valid).toBe(false);
        expect(ruled((await refusal(protocol.publishMetaItem({ type: 'flow', name: 'pay' }))).issues)).toEqual([['flows[0].variables.0.name', 'error']]);
        expect(stored('active')).toEqual([pay(['金额'])]);
    });

    it('the held name may be set in a new place; another unreadable name beside it is refused', async () => {
        const { save } = protocolOver({ live: pay(['金额']) });
        expect(ruled((await save(pay(['金额'], {}, ['金额']))).advisories)).toHaveLength(2);
        const error = await refusal(save(pay(['金额', 'a b'])));
        expect(ruled(error.issues)).toEqual([['flows[0].variables.1.name', 'error']]);
    });

    it('once renamed, the old name is a new one again', async () => {
        const { save } = protocolOver({ live: pay(['金额']) });
        expect(ruled((await save(pay(['amount']))).advisories)).toEqual([]);
        expect(ruled((await refusal(save(pay(['金额'])))).issues)).toHaveLength(1);
    });

    it.each([['naming its package', at], ['naming none', { type: 'flow', name: 'pay' }]])(
        'a rollback %s: to a version with the held name while the live flow binds it, and not once it is renamed', async (_how, address) => {
            const { protocol, save, stored } = protocolOver({ live: pay(['金额']) });
            await save(pay(['金额'], { label: 'First' }));
            await save(pay(['金额'], { label: 'Second' }));
            await protocol.rollbackMetaItem({ ...address, toVersion: 1 });
            expect(stored('active')).toEqual([expect.objectContaining({ label: 'First' })]);
            await save(pay(['amount'], { label: 'Renamed' }));
            const error = await refusal(protocol.rollbackMetaItem({ ...address, toVersion: 1 }));
            expect(error).toMatchObject({ code: 'INVALID_METADATA', status: 422 });
            expect(ruled(error.issues)).toEqual([['flows[0].variables.0.name', 'error']]);
            expect(stored('active')).toEqual([expect.objectContaining({ label: 'Renamed' })]);
        });

    it('the first edit of a flow its package ships with such a name lands too', async () => {
        const { save } = protocolOver({ shipped: pay(['金额']) });
        expect(ruled((await save(pay(['金额'], { label: 'Mine' }))).advisories)).toEqual([['flows[0].variables.0.name', 'warning']]);
        expect(ruled((await refusal(save(pay(['a b'])))).issues)).toHaveLength(1);
    });

    it('the first override of it from another package lands too: the shipped flow the override names is the one in use', async () => {
        const { protocol, stored } = protocolOver({ shipped: pay(['金额']), sealed: true });
        const override = (names: string[]) => protocol.saveMetaItem({
            type: 'flow', name: 'pay', packageId: CUSTOM, item: pay(names, { label: 'Ours', overrides: { package: APP, basedOn: '1.0.0' } }),
        });
        expect(ruled((await refusal(override(['a b']))).issues)).toEqual([['flows[0].variables.0.name', 'error']]);
        expect(stored('active')).toEqual([]);
        expect(ruled((await override(['金额'])).advisories)).toEqual([['flows[0].variables.0.name', 'warning']]);
        expect(stored('active')).toEqual([expect.objectContaining({ label: 'Ours' })]);
    });

    it('CONTROL: another live flow excuses nothing', async () => {
        const { save } = protocolOver({ live: pay(['金额'], { name: 'other' }) });
        expect(ruled((await refusal(save(pay(['金额'])))).issues)).toHaveLength(1);
    });
});
