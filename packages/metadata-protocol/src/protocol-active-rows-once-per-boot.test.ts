// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#46671] A boot lists the stored rows of many types one after another, and a
// type with none was asked twice, once per spelling. While the boot memo is on,
// one read answers all of them (`activeRowsOfBoot`), with the rows each list's
// own read would have returned.

import { describe, expect, it } from 'vitest';
// The source under test reaches a dynamic `@objectstack/lint` import; its first
// load is paid here, at collection (`check:test-source-alias`).
import '@objectstack/lint';
import { armBootReadMemo, type PluginContext } from '@objectstack/core';
import { ObjectStackProtocolImplementation } from './protocol.js';
import { ACTIVE_ROWS_BOOT_MEMO } from './protocol-stored-overlay-reads.js';

type Row = Record<string, unknown>;
const row = (type: string, name: string, package_id: string | null = null, state = 'active'): Row => ({ id: `${type}/${name}`, type, name, package_id, state, metadata: '{}' });
const ROWS: Row[] = [
    row('page', 'home', 'com.acme.crm'), row('page', 'loose'), row('page', 'unfinished', null, 'draft'),
    // The plural spelling: served where the asked one has no row, and only there.
    row('dashboards', 'pipeline', 'com.acme.crm'), row('pages', 'shadowed'),
];

function rig() {
    const phases = new Map<string, Array<() => unknown>>();
    const finds: Row[] = [];
    const middlewares: Array<(ctx: Row, next: () => Promise<void>) => Promise<void>> = [];
    const rows = [...ROWS];
    const engine: any = {
        async find(table: string, opts?: { where?: Row; limit?: number }) {
            if (table !== 'sys_metadata') return [];
            const where = opts?.where ?? {};
            finds.push(where);
            const matched = rows.filter((r) => Object.entries(where).every(([k, v]) => {
                if (k.startsWith('$')) throw new Error(`[test double] unsupported WHERE combinator '${k}'`);
                return r[k] === v;
            }));
            return structuredClone(opts?.limit === undefined ? matched : matched.slice(0, opts.limit));
        },
        writeEpoch: { current: 0, bump: () => 0, subscribe: () => () => {} },
        registerMiddleware: (fn: (typeof middlewares)[number]) => { middlewares.push(fn); },
        registerHook: () => {},
        unregisterHooksByPackage: () => {},
    };
    const ctx = { hook: (event: string, h: () => unknown) => { phases.set(event, [...(phases.get(event) ?? []), h]); } } as unknown as PluginContext;
    armBootReadMemo(ctx, engine, { name: ACTIVE_ROWS_BOOT_MEMO, objects: ['sys_metadata'] });
    const protocol = new ObjectStackProtocolImplementation(engine, () => new Map()) as any;
    const names = async (type: string, packageId?: string) => (await protocol.readActiveOverlayRows({ type, packageId })).map((r: Row) => r.name);
    const answers = async () => [
        await names('page'), await names('page', 'com.acme.crm'), await names('dashboard'), await names('dashboard', 'com.other'), await names('flow'),
    ];
    const add = async (added: Row) => {
        for (const m of middlewares) await m({ object: 'sys_metadata', operation: 'insert' }, async () => { rows.push(added); });
    };
    return { finds, answers, names, add, fire: (phase: string) => { for (const h of phases.get(phase) ?? []) h(); } };
}

const EXPECTED = [['home', 'loose'], ['home'], ['pipeline'], [], []];

describe('[#46671] the active stored rows are read once per boot', () => {
    it('one read answers every type with what its own read returned', async () => {
        const outside = rig();
        expect(await outside.answers()).toEqual(EXPECTED);
        expect(outside.finds.length, 'control: outside a boot each type reads for itself').toBeGreaterThan(5);

        const during = rig();
        during.fire('kernel:ready');
        expect(await during.answers()).toEqual(EXPECTED);
        expect(during.finds).toEqual([{ state: 'active' }]);
    });

    it('a write in the boot is in the next answer, and after the boot each type reads for itself', async () => {
        const { finds, names, add, fire } = rig();
        fire('kernel:ready');
        expect(await names('flow')).toEqual([]);
        await add(row('flow', 'new_flow'));
        expect(await names('flow')).toEqual(['new_flow']);
        expect(finds).toEqual([{ state: 'active' }, { state: 'active' }]);

        fire('kernel:listening');
        await add(row('flow', 'later'));
        expect(await names('flow')).toEqual(['new_flow', 'later']);
        expect(finds[finds.length - 1]).toEqual({ type: 'flow', state: 'active' });
    });
});
