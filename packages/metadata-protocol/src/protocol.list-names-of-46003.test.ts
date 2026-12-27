// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#46003] A list read by a gate of this process for a few names. Two ways to
// say which: `names` in the request, when they are known before the read, and
// `namesOf` in the in-process options, when they are only known from the merged
// items. Either answers exactly the whole list's items of those names, and the
// work the list does per item is done for those items alone.
//
// Each parity row runs on a kernel with an `environmentId` (its stored rows are
// narrowed before they are parsed and merged) and on one without (every row it
// reads is registered, so none is left out).

import './lint-root-preload.testkit.js';
import { describe, expect, it, vi } from 'vitest';
import { ObjectStackProtocolImplementation } from './protocol.js';
import { NO_PACKAGE_SCOPED_READS } from './no-package-scoped-reads.testkit.js';

type Row = Record<string, unknown>;

const ON = 'com.qa.on';
const ALSO = 'com.qa.also';
const OFF = 'com.qa.off';
const text = (name: string) => ({ name, label: name, type: 'text' });
const script = { language: 'js', source: 'return 1;', capabilities: [] };
const action = (name: string, extra: Row = {}): Row => ({ name, label: name, type: 'script', body: script, objectName: 'qa_shipped', ...extra });

/** The code items: `approve` is held by two enabled packages and a disabled one. */
const CODE: Record<string, Row[]> = {
    object: [
        { name: 'qa_shipped', label: 'Shipped', fields: { title: text('title') }, actions: [action('approve')], _packageId: ON },
        { name: 'qa_customized', label: 'Before', fields: { title: text('title') }, _packageId: ON },
        { name: 'qa_hidden', label: 'Hidden', fields: { title: text('title') }, actions: [action('approve')], _packageId: OFF },
    ],
    action: [
        action('approve', { requiredPermissions: ['qa_approve'], _packageId: ON }),
        action('approve', { label: 'Approve too', _packageId: ALSO }),
        action('approve', { label: 'Approve, off', _packageId: OFF }),
        action('object_less', { objectName: undefined, target: 'shared', _packageId: ON }),
        action('customized', { label: 'Before', _packageId: ON }),
        action('locked', { _packageId: ON }),
        action('hidden', { _packageId: OFF }),
    ],
    view: [{ name: 'qa_list', label: 'List', object: 'qa_shipped', viewKind: 'list', config: { columns: ['title'] }, _packageId: ON }],
};

const row = (type: string, name: string, body: Row, extra: Row = {}): Row => ({
    id: `r_${type}_${name}`, type, name, state: 'active', package_id: null, metadata: JSON.stringify(body), ...extra,
});

const ROWS: Row[] = [
    row('object', 'qa_customized', { name: 'qa_customized', label: 'After', fields: { title: text('title'), note: text('note') } }),
    row('object', 'qa_authored', { name: 'qa_authored', label: 'Authored', fields: {}, actions: [action('authored')] }),
    row('action', 'authored', action('authored')),
    row('action', 'customized', action('customized', { label: 'After' })),
    // A lock on a row, and a row bound to a package.
    row('action', 'locked', action('locked', { _lock: 'full' })),
    row('action', 'owned', action('owned'), { package_id: ON }),
    // The row's name and the name its body states differ: listed under the body's.
    row('action', 'old_key', action('stated')),
    // [#31399] A body that states no name: listed under its row's.
    row('action', 'nameless', { label: 'Nameless', type: 'script', body: script, objectName: 'qa_shipped' }),
];

const matches = (r: Row, where: Row = {}): boolean => Object.entries(where).every(([k, v]) => {
    if (k.startsWith('$')) throw new Error(`store double: unsupported combinator ${k}`);
    if (v !== null && typeof v === 'object') {
        const set = (v as { $in?: unknown }).$in;
        if (!Array.isArray(set)) throw new Error(`store double: unsupported operator in ${JSON.stringify(v)}`);
        return set.includes(r[k] ?? null);
    }
    return v === undefined || (r[k] ?? null) === (v ?? null);
});

function make(environmentId: string | undefined, { code = CODE, rows = ROWS, shipped = true }: { code?: Record<string, Row[]>; rows?: Row[]; shipped?: boolean } = {}) {
    /** Each name the read looked an artifact up for: the work the list does per item. */
    const lookedUp: string[] = [];
    const artifacts = (type: string, name: string) => (shipped ? code[type] ?? [] : []).filter((it) => it.name === name && it._packageId !== undefined);
    const engine = {
        manifests: new Map(),
        registry: {
            ...NO_PACKAGE_SCOPED_READS,
            listItems: (type: string) => structuredClone(code[type] ?? []),
            getItem: () => undefined,
            getObject: () => undefined,
            getPackage: () => undefined,
            getArtifactItem: (type: string, name: string, packageId?: string) => {
                lookedUp.push(name);
                const held = artifacts(type, name);
                return held.find((it) => it._packageId === packageId) ?? held[0];
            },
            isPackageDisabled: (id?: string) => id === OFF,
            registerItem: () => undefined,
            registerObject: () => undefined,
            applyNavContributions: (app: unknown) => app,
        },
        find: async (table: string, q: { where?: Row; limit?: number } = {}) => {
            if (table !== 'sys_metadata') return [];
            const hits = rows.filter((r) => matches(r, q.where));
            return typeof q.limit === 'number' ? hits.slice(0, q.limit) : hits;
        },
    };
    const protocol = new ObjectStackProtocolImplementation(engine as never, () => new Map() as never, environmentId);
    return { protocol, lookedUp };
}

const GATE = { diagnostics: false } as const;
const list = async (protocol: ObjectStackProtocolImplementation, request: any, options?: any): Promise<any[]> =>
    (await protocol.getMetaItems(request, options)).items as any[];
const namesIn = (items: any[]) => [...new Set(items.map((it) => it.name))].sort();

describe.each([
    { kernel: 'a kernel with an environmentId', environmentId: 'env_local' },
    { kernel: 'a kernel without one', environmentId: undefined },
])('a list narrowed to a few names is the whole list\'s items of those names, on $kernel (#46003)', ({ environmentId }) => {
    it.each(['object', 'action'])('%s: each name of the whole list, by `names` and by `namesOf`', async (type) => {
        const { protocol } = make(environmentId);
        const whole = await list(protocol, { type }, GATE);
        const names = namesIn(whole);
        expect(names, 'code, stored and customized items are listed; a disabled package\'s are not (anti-vacuity)').toEqual(type === 'object'
            ? ['qa_authored', 'qa_customized', 'qa_shipped']
            : ['approve', 'authored', 'customized', 'locked', 'nameless', 'object_less', 'owned', 'stated']);
        for (const name of [...names, 'hidden', 'qa_hidden', 'old_key', 'nowhere']) {
            const expected = whole.filter((it) => it.name === name);
            expect(await list(protocol, { type, names: [name] }, GATE), `names: ${name}`).toEqual(expected);
            expect(await list(protocol, { type }, { ...GATE, namesOf: () => new Set([name]) }), `namesOf: ${name}`).toEqual(expected);
        }
    });

    it('folds two package-less actions of one name into one, as the whole list does, beside a stored row of another name', async () => {
        const code = { ...CODE, action: [...CODE.action!, action('twice', { label: 'On one' }), action('twice', { label: 'On another', objectName: 'qa_customized' })] };
        const { protocol } = make(environmentId, { code, rows: [row('action', 'authored', action('authored'))] });
        const expected = (await list(protocol, { type: 'action' }, GATE)).filter((it) => it.name === 'twice');
        expect(expected.map((it) => it.label), 'the whole list folds the two (anti-vacuity)').toEqual(['On another']);
        expect(await list(protocol, { type: 'action', names: ['twice'] }, GATE), 'by `names`').toEqual(expected);
        expect(await list(protocol, { type: 'action' }, { ...GATE, namesOf: () => new Set(['twice']) }), 'by `namesOf`').toEqual(expected);
    });

    it('keeps every holder of a kept name, the lock of its row, and the stored body over the code item', async () => {
        const { protocol } = make(environmentId);
        const kept = await list(protocol, { type: 'action' }, { ...GATE, namesOf: () => new Set(['approve', 'locked']) });
        expect(kept.filter((it) => it.name === 'approve').map((it) => it._packageId).sort()).toEqual([ALSO, ON]);
        expect(kept.find((it) => it.name === 'locked')._lock).toBe('full');
        // A code item no package's artifact claims takes its stored row's body.
        const objects = await list(make(environmentId, { shipped: false }).protocol, { type: 'object' }, { ...GATE, namesOf: () => new Set(['qa_customized']) });
        expect(objects.map((it) => [it.name, it.label])).toEqual([['qa_customized', 'After']]);
    });

    it('hands `namesOf` the merged items, a stored row\'s among them, before a disabled package\'s are hidden', async () => {
        const { protocol } = make(environmentId);
        const seen = vi.fn((merged: readonly unknown[]) => new Set(merged.map((it: any) => it.name as string)));
        const kept = await list(protocol, { type: 'action' }, { ...GATE, namesOf: seen });
        expect(seen).toHaveBeenCalledTimes(1);
        expect(namesIn(seen.mock.calls[0]![0] as any[])).toEqual(expect.arrayContaining(['stated', 'nameless', 'hidden', 'approve']));
        expect(namesIn(kept), 'keeping every name still hides the disabled package\'s').not.toContain('hidden');
        expect(kept).toEqual(await list(protocol, { type: 'action' }, GATE));
    });

    it('a `namesOf` that throws fails the read with its own error', async () => {
        const { protocol } = make(environmentId);
        const broken = new Error('the reader could not pick');
        await expect(protocol.getMetaItems({ type: 'action' }, { ...GATE, namesOf: () => { throw broken; } })).rejects.toBe(broken);
    });

    it.each(['names', 'namesOf'])('a stored body that cannot be parsed fails a list narrowed by `%s` to another name, as it fails the whole list', async (way) => {
        const rows = [...ROWS, row('action', 'corrupt', {}, { metadata: '{"name":' })];
        const { protocol } = make(environmentId, { rows });
        const failure = await protocol.getMetaItems({ type: 'action' }, GATE).then(() => undefined, (e: unknown) => e as Error);
        expect(failure, 'the whole list fails').toBeInstanceOf(Error);
        const narrowed = way === 'names'
            ? protocol.getMetaItems({ type: 'action', names: ['approve'] }, GATE)
            : protocol.getMetaItems({ type: 'action' }, { ...GATE, namesOf: () => new Set(['approve']) });
        const answer = await narrowed.then(() => undefined, (e: unknown) => e as Error & { code?: unknown; status?: unknown });
        expect([answer?.constructor, (answer as any)?.code, (answer as any)?.status]).toEqual([failure!.constructor, (failure as any).code, (failure as any).status]);
    });

    it('is no part of a request: a `namesOf` or `diagnostics` key in it changes nothing', async () => {
        const { protocol } = make(environmentId);
        const namesOf = vi.fn(() => new Set<string>());
        const answer = await protocol.getMetaItems({ type: 'action', namesOf, diagnostics: false } as any);
        expect(namesOf).not.toHaveBeenCalled();
        expect(answer).toEqual(await protocol.getMetaItems({ type: 'action' }));
        expect((answer.items as any[]).every((it) => it._diagnostics !== undefined)).toBe(true);
    });

    it('a `view` list ignores it and answers every item', async () => {
        const { protocol } = make(environmentId);
        const namesOf = vi.fn(() => new Set<string>());
        const whole = await list(protocol, { type: 'view' });
        expect(whole.length).toBeGreaterThan(0);
        expect(await list(protocol, { type: 'view' }, { namesOf })).toEqual(whole);
        expect(namesOf).not.toHaveBeenCalled();
    });

    it('looks up the same artifacts however many other code items there are', async () => {
        const lookups = async (more: number, narrow: 'names' | 'namesOf' | 'whole') => {
            const others = Array.from({ length: more }, (_, i) => action(`more_${i}`, { _packageId: ON }));
            const { protocol, lookedUp } = make(environmentId, { code: { ...CODE, action: [...CODE.action!, ...others] } });
            await list(protocol, { type: 'action', ...(narrow === 'names' ? { names: ['approve'] } : {}) },
                narrow === 'namesOf' ? { ...GATE, namesOf: () => new Set(['approve']) } : GATE);
            return lookedUp.length;
        };
        for (const way of ['names', 'namesOf'] as const) {
            expect(await lookups(0, way), way).toBeGreaterThan(0);
            expect(await lookups(200, way), way).toBe(await lookups(0, way));
        }
        expect(await lookups(200, 'whole'), 'the whole list looks each one up').toBeGreaterThanOrEqual(await lookups(0, 'whole') + 200);
    });
});

describe('the stored rows a list of names merges (#46003)', () => {
    const merged = async (environmentId: string | undefined, request: any, options: any = GATE) => {
        const { protocol } = make(environmentId);
        const convert = vi.spyOn(protocol as any, 'convertStoredItem');
        await protocol.getMetaItems(request, options);
        return convert.mock.calls.length;
    };

    it('are those of the names alone where the rows go no further, and every row where they are also registered', async () => {
        const all = ROWS.filter((r) => r.type === 'action').length;
        expect(await merged('env_local', { type: 'action' }), 'the whole list merges every row').toBeGreaterThanOrEqual(all);
        expect(await merged('env_local', { type: 'action', names: ['authored'] })).toBeLessThan(await merged('env_local', { type: 'action' }));
        expect(await merged('env_local', { type: 'action', names: ['nowhere'] })).toBe(0);
        // Every row a kernel without an `environmentId` reads is registered from this read.
        expect(await merged(undefined, { type: 'action', names: ['nowhere'] })).toBe(await merged(undefined, { type: 'action' }));
    });
});
