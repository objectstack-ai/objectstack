// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42515] `judgeMetaItemSave`: what the save door would answer for one item,
 * with nothing written.
 *
 * Each refusal is asked of the judge and then of the real `saveMetaItem` on
 * the same protocol, and the two answers are compared, so no expected text is
 * restated here: the save is the reference. The store is a stub that keeps
 * every insert, so "nothing written" is read off the tables, and the accepted
 * control writes a row through the same stub.
 */

// Pays the lint root's first load at collection, never inside a clocked case.
import './lint-root-preload.testkit.js';
import { describe, expect, it, vi } from 'vitest';
import { assertEngineDeleteDispatch, assertEngineFindOnePredicate, assertEngineUpdateDispatch } from '@objectstack/metadata-core';
import { bindCatalogNameHolderReaders } from '@objectstack/core';
import { ObjectStackProtocolImplementation } from './protocol.js';
import { judgeMetaItemSave, type JudgedMetaItemSave } from './protocol-save-judge.js';
import { NO_PACKAGE_SCOPED_READS } from './no-package-scoped-reads.testkit.js';

type Row = Record<string, any>;

const ORG = 'com.objectstack.organization-customization';
const ORG_MANIFEST = { id: ORG, name: 'Organization customization', version: '0.1.0', type: 'module', scope: 'project', namespace: 'org_customization' };
const HELD_POSITION = 'held_rep';

function matches(row: Row, where: Record<string, unknown> = {}): boolean {
    return Object.entries(where).every(([key, want]) => {
        if (want === undefined) return true;
        if (key === '$or') return (want as Array<Record<string, unknown>>).some((c) => matches(row, c));
        const have = row[key] ?? null;
        if (want !== null && typeof want === 'object') return (want as { $in: unknown[] }).$in.includes(have);
        return have === want;
    });
}

function makeProtocol() {
    const tables = new Map<string, Row[]>();
    const table = (name: string) => {
        if (!tables.has(name)) tables.set(name, []);
        return tables.get(name)!;
    };
    const registerItem = vi.fn();
    const engine: any = {
        async find(t: string, q?: { where?: Record<string, unknown>; limit?: number }) {
            const rows = table(t).filter((r) => matches(r, q?.where));
            return typeof q?.limit === 'number' ? rows.slice(0, q.limit) : rows;
        },
        async findOne(t: string, q: { where: Record<string, unknown> }) {
            assertEngineFindOnePredicate(t, q);
            return table(t).find((r) => matches(r, q.where)) ?? null;
        },
        async insert(t: string, data: Row) {
            const row = { id: `${t}_${table(t).length + 1}`, ...data };
            table(t).push(row);
            return { ...row };
        },
        async update(t: string, data: Row, q?: Record<string, unknown>) {
            assertEngineUpdateDispatch(data, q);
            const hit = table(t).filter((r) => matches(r, (q as { where?: Record<string, unknown> } | undefined)?.where));
            for (const r of hit) Object.assign(r, data);
            return { id: hit[0]?.id ?? null };
        },
        async delete(_t: string, q?: Record<string, unknown>) {
            assertEngineDeleteDispatch(q);
            return { deleted: 0 };
        },
        async transaction<T>(cb: (ctx: any, info: { owned: boolean }) => Promise<T>): Promise<T> {
            return cb(undefined, { owned: true });
        },
        registry: {
            ...NO_PACKAGE_SCOPED_READS,
            registerItem,
            registerObject: () => {},
            unregisterItem: () => {},
            listItems: () => [],
            getItem: () => undefined,
            getAllObjects: () => [],
            getObject: (name: string) => (name === 'crm_lead' ? { name } : undefined),
            getArtifactItem: () => undefined,
            isPackageDisabled: () => false,
            getPackage: (id: string) => (id === ORG ? { manifest: ORG_MANIFEST, status: 'installed', enabled: true } : undefined),
            getNamespaceOwners: () => [ORG],
        },
    };
    // What the security plugin binds: how many assignments carry a name.
    const heldBy = (object: string) => async ({ name }: { name: string }) => ({ count: name === HELD_POSITION ? 1 : 0, object });
    bindCatalogNameHolderReaders(engine, { position: heldBy('sys_user_position'), permission: heldBy('sys_user_permission_set') });
    const protocol = new ObjectStackProtocolImplementation(engine, () => new Map());
    return { protocol, table, registerItem };
}

const permission = (name: string, extra: Record<string, unknown> = {}, request: Partial<JudgedMetaItemSave> = {}): JudgedMetaItemSave =>
    ({ type: 'permission', name, item: { name, label: name, objects: {}, ...extra }, mode: 'publish', packageId: ORG, ...request });
const position = (name: string, extra: Record<string, unknown> = {}): JudgedMetaItemSave =>
    ({ type: 'position', name, item: { name, label: name, ...extra }, mode: 'publish', packageId: ORG });
const grants = (...objects: string[]) => ({ objects: Object.fromEntries(objects.map((o) => [o, { allowRead: true }])) });

const shapeOf = (error: any) => ({ status: error?.status ?? error?.statusCode, code: error?.code, message: error?.message });
const copyOf = (request: JudgedMetaItemSave): JudgedMetaItemSave => ({ ...request, item: structuredClone(request.item) });

describe('judgeMetaItemSave answers what the save door answers', () => {
    const refusals: Array<[string, JudgedMetaItemSave]> = [
        ['a grant on an object that does not exist here', permission('sales_read', grants('crm_gone'))],
        ['a new position people already hold', position(HELD_POSITION)],
        ['a body the schema refuses', permission('sales_read', { objects: 'all' })],
        ['a name outside the item-name grammar', permission('sales/read')],
        ['a body naming itself otherwise', permission('sales_read', { name: 'sales_write' })],
        ['a type the package does not take', { type: 'dashboard', name: 'board', item: { name: 'board', label: 'Board', columns: 12, widgets: [] }, mode: 'publish', packageId: ORG }],
        ['a package that is not installed', permission('sales_read', {}, { packageId: 'com.example.none' })],
    ];

    it.each(refusals)('%s: the same status, code and message, and nothing written', async (_what, request) => {
        const { protocol, table, registerItem } = makeProtocol();
        const verdict = await judgeMetaItemSave(protocol, copyOf(request));
        expect(table('sys_metadata')).toEqual([]);
        expect(table('sys_metadata_history')).toEqual([]);
        expect(registerItem).not.toHaveBeenCalled();

        const saved = await protocol.saveMetaItem(copyOf(request)).then(() => 'saved' as const, (error: unknown) => error);
        expect(saved, 'the save is the reference, and it must refuse').not.toBe('saved');
        expect(verdict).toMatchObject({ accepted: false });
        expect(shapeOf((verdict as { error: unknown }).error)).toEqual(shapeOf(saved));
    });

    it('an item the save takes is accepted with nothing written, its body unchanged, and the save then writes it', async () => {
        const { protocol, table, registerItem } = makeProtocol();
        for (const request of [permission('sales_read', grants('crm_lead')), position('sales_rep', { permissionSets: ['sales_read'] })]) {
            const sent = copyOf(request);
            expect(await judgeMetaItemSave(protocol, sent)).toEqual({ accepted: true });
            expect(sent).toEqual(request);
        }
        expect(table('sys_metadata')).toEqual([]);
        expect(table('sys_metadata_history')).toEqual([]);
        expect(table('sys_metadata_audit')).toEqual([]);
        expect(registerItem).not.toHaveBeenCalled();

        // The control: the same stub shows a row when one is written.
        await protocol.saveMetaItem(permission('sales_read', grants('crm_lead')));
        expect(table('sys_metadata').map((r) => [r.type, r.name])).toEqual([['permission', 'sales_read']]);
    });

    it('makes sure of the table\'s indexes once for all judged items, on the protocol itself', async () => {
        const { protocol } = makeProtocol();
        const state = protocol as unknown as { overlayIndexEnsured: boolean };
        expect(state.overlayIndexEnsured).toBe(false);
        await judgeMetaItemSave(protocol, permission('sales_read'));
        expect(state.overlayIndexEnsured).toBe(true);
    });

    it('leaves the one denied audit row a refused save leaves', async () => {
        const { protocol, table } = makeProtocol();
        await judgeMetaItemSave(protocol, permission('sales_read', grants('crm_gone')));
        expect(table('sys_metadata_audit').map((r) => [r.type, r.name, r.outcome, r.code]))
            .toEqual([['permission', 'sales_read', 'denied', 'invalid_metadata']]);
    });

    it('a `saveMetaItem` replaced on the instance is not run: it may be bound to the one that writes', async () => {
        const { protocol, table } = makeProtocol();
        const real = protocol.saveMetaItem.bind(protocol);
        const replaced = vi.fn(real);
        protocol.saveMetaItem = replaced as typeof protocol.saveMetaItem;
        expect(await judgeMetaItemSave(protocol, permission('sales_read'))).toEqual({ accepted: true });
        expect(replaced).not.toHaveBeenCalled();
        expect(table('sys_metadata')).toEqual([]);
    });
});

describe('judgeMetaItemSave lists every missing object of a refused permission set', () => {
    it('all of them, and none that exists or that the save is told is inherited', async () => {
        const { protocol } = makeProtocol();
        const verdict = await judgeMetaItemSave(protocol, permission('sales_read', grants('gone_a', 'crm_lead', 'gone_b', '*', 'sys_shared'), { inheritedGrantObjects: ['sys_shared'] }));
        expect(verdict).toMatchObject({ accepted: false, missingGrantObjects: ['gone_a', 'gone_b'], missingGrantObjectsAlone: true });
    });

    it('says so when they are all the save refuses, however many its sentence leaves out', async () => {
        const { protocol } = makeProtocol();
        const objects = ['gone_a', 'gone_b', 'gone_c', 'gone_d', 'gone_e'];
        const verdict = await judgeMetaItemSave(protocol, permission('sales_read', grants(...objects)));
        expect(verdict).toMatchObject({ missingGrantObjects: objects, missingGrantObjectsAlone: true });
        expect((verdict as { error: Error }).error.message).not.toContain('gone_e');
    });

    it('a malformed grant on a missing object is another problem, though it sits at the same path', async () => {
        const { protocol } = makeProtocol();
        const verdict = await judgeMetaItemSave(protocol, permission('sales_read', { objects: { gone_a: { allowRead: true, notAGrantKey: true } } }));
        expect(verdict).toMatchObject({ accepted: false, missingGrantObjects: ['gone_a'], missingGrantObjectsAlone: false });
        const { error } = verdict as { error: Error & { issues: Array<{ path: string }> } };
        expect(error.issues.map((issue) => issue.path)).toEqual(['objects.gone_a']);
        expect(error.message).toContain('notAGrantKey');
    });

    it('also when the save refuses the set for another reason first', async () => {
        const { protocol } = makeProtocol();
        const verdict = await judgeMetaItemSave(protocol, permission('sales_read', { name: 'other', ...grants('gone_a') }));
        expect(verdict).toMatchObject({ accepted: false, missingGrantObjects: ['gone_a'], missingGrantObjectsAlone: false });
        expect((verdict as { error: Error }).error.message).not.toContain('gone_a');
    });

    it('a set whose only unknown grants are inherited is accepted', async () => {
        const { protocol } = makeProtocol();
        expect(await judgeMetaItemSave(protocol, permission('sales_read', grants('sys_shared'), { inheritedGrantObjects: ['sys_shared'] })))
            .toEqual({ accepted: true });
    });
});

describe('judgeMetaItemSave refuses to judge what it cannot judge without writing', () => {
    it('a type with a credential channel throws, and its channel is not run', async () => {
        const { protocol } = makeProtocol();
        const store = vi.fn();
        protocol.registerCredentialChannel('flow', { store, heldPaths: async () => [], discard: async () => undefined } as never);
        await expect(judgeMetaItemSave(protocol, { type: 'flow', name: 'notify', item: { name: 'notify' }, mode: 'publish', packageId: ORG }))
            .rejects.toThrow(/credential channel/);
        expect(store).not.toHaveBeenCalled();
    });
});
