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
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { assertEngineDeleteDispatch, assertEngineFindOnePredicate, assertEngineUpdateDispatch } from '@objectstack/metadata-core';
import { bindCatalogNameHolderReaders } from '@objectstack/core';
import { PACKAGE_SKILL_TEXT_CAP } from '@objectstack/spec/ai';
import { registerMetadataTypeRedactor } from '@objectstack/spec/kernel';
import { ObjectStackProtocolImplementation } from './protocol.js';
import { judgeMetaItemSave, type JudgedMetaItemSave } from './protocol-save-judge.js';
import { NO_PACKAGE_SCOPED_READS } from './no-package-scoped-reads.testkit.js';

type Row = Record<string, any>;

const ORG = 'com.objectstack.organization-customization';
const ORG_MANIFEST = { id: ORG, name: 'Organization customization', version: '0.1.0', type: 'module', scope: 'project', namespace: 'org_customization' };
const HELD_POSITION = 'held_rep';
/** An ordinary writable package, which takes every creatable type. */
const APP = 'com.example.shop';
const APP_MANIFEST = { id: APP, name: 'Shop', version: '0.1.0', type: 'app', scope: 'project', namespace: 'shop' };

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
            listItems: (type: string) => (type === 'object' ? [{ name: 'crm_lead', label: 'Lead' }] : []),
            getItem: () => undefined,
            getAllObjects: () => [],
            getObject: (name: string) => (name === 'crm_lead' ? { name } : undefined),
            getArtifactItem: () => undefined,
            isPackageDisabled: () => false,
            getPackage: (id: string) => {
                const manifest = [ORG_MANIFEST, APP_MANIFEST].find((m) => m.id === id);
                return manifest && { manifest, status: 'installed', enabled: true };
            },
            getNamespaceOwners: (namespace: string) => (namespace === 'shop' ? [APP] : [ORG]),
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

describe('judgeMetaItemSave asks a credential channel what it holds, and stores nothing in it', () => {
    // A save reads the held places only for a type whose reads withhold a credential.
    beforeAll(() => registerMetadataTypeRedactor('flow', (item) => ({ item, redactedKeys: [] })));
    const flow = (config: Record<string, unknown>): JudgedMetaItemSave => ({
        type: 'flow', name: 'shop_notify', mode: 'publish', packageId: APP,
        item: {
            name: 'shop_notify', label: 'Notify', type: 'autolaunched', status: 'active', runAs: 'user',
            nodes: [
                { id: 'start', type: 'start', label: 'Start' },
                { id: 'call', type: 'http', label: 'Call', config: { url: 'https://example.com', method: 'POST', ...config } },
                { id: 'end', type: 'end', label: 'End' },
            ],
            edges: [{ id: 'a', source: 'start', target: 'call' }, { id: 'b', source: 'call', target: 'end' }],
        },
    });
    const channel = () => ({
        store: vi.fn(async ({ body }: { body: unknown }) => body),
        heldPaths: vi.fn(async () => [] as string[]),
        strip: vi.fn((body: unknown) => body),
    });

    it('[#44074] a flow is judged as its save judges it, and no credential, item, history or commit row is written', async () => {
        const { protocol, table } = makeProtocol();
        const held = channel();
        protocol.registerCredentialChannel('flow', held as never);
        expect(await judgeMetaItemSave(protocol, flow({ headers: { Authorization: 'not-a-real-token' } }))).toMatchObject({ accepted: expect.any(Boolean) });
        expect(await judgeMetaItemSave(protocol, flow({}))).toEqual({ accepted: true });
        expect(held.heldPaths).toHaveBeenCalled();
        expect(held.store).not.toHaveBeenCalled();
        for (const written of ['sys_metadata', 'sys_metadata_history', 'sys_metadata_commit', 'sys_secret']) expect(table(written)).toEqual([]);

        // The control: the save of the same flow runs the channel and writes the row.
        await protocol.saveMetaItem(flow({}));
        expect(held.store).toHaveBeenCalledTimes(1);
        expect(table('sys_metadata').map((r) => [r.type, r.name])).toEqual([['flow', 'shop_notify']]);
    });

    it('[#44074] a flow the save refuses is refused with the save\'s own answer', async () => {
        const { protocol } = makeProtocol();
        protocol.registerCredentialChannel('flow', channel() as never);
        const request = flow({});
        (request.item as Row).nodes[1] = { id: 'call', type: 'create_record', label: 'Add', config: { objectName: 'no_such_object', fields: { name: 'x' } } };
        const verdict = await judgeMetaItemSave(protocol, copyOf(request));
        const saved = await protocol.saveMetaItem(copyOf(request)).then(() => 'saved' as const, (error: unknown) => error);
        expect(verdict).toMatchObject({ accepted: false });
        expect(shapeOf((verdict as { error: unknown }).error)).toEqual(shapeOf(saved));
    });
});

describe('[#44074] judgeMetaItemSave counts the items written before the judged one as there', () => {
    const inApp = (type: string, name: string, item: Row): JudgedMetaItemSave & { item: Row } => ({ type, name, item: { name, label: name, ...item }, mode: 'publish', packageId: APP });
    const object = inApp('object', 'shop_order', { sharingModel: 'private', fields: { name: { type: 'text', label: 'Name' } } });
    const listOf = (name: string, field: string) => inApp('view', name, {
        object: 'shop_order', viewKind: 'list', config: { type: 'grid', label: name, columns: [{ field }] },
    });
    const board = inApp('dashboard', 'shop_board', { columns: 12, widgets: [
        { id: 'w1', title: 'W', type: 'bar', dataset: 'shop_orders', dimensions: ['name'], values: ['cnt'], layout: { x: 0, y: 0, w: 6, h: 4 } },
    ] });
    const dataset = inApp('dataset', 'shop_orders', { object: 'shop_order',
        dimensions: [{ name: 'name', label: 'Name', field: 'name', type: 'string' }], measures: [{ name: 'cnt', label: 'N', aggregate: 'count' }] });

    it.each([
        ['a permission set on an object', inApp('permission', 'shop_read', grants('shop_order')), [object]],
        ['a dashboard over a dataset', board, [object, dataset]],
        ['a seed of an object', { type: 'seed', name: 'shop_seed', item: { object: 'shop_order', externalId: 'name', mode: 'ignore', records: [] }, mode: 'publish', packageId: APP } as JudgedMetaItemSave, [object]],
    ])('%s is refused alone, and taken with that item before it', async (_what, request, earlier) => {
        const { protocol, table } = makeProtocol();
        expect(await judgeMetaItemSave(protocol, copyOf(request))).toMatchObject({ accepted: false });
        const verdict = await judgeMetaItemSave(protocol, copyOf(request), earlier);
        expect((verdict as { error?: unknown }).error).toBeUndefined();
        expect(verdict).toEqual({ accepted: true });
        expect(table('sys_metadata')).toEqual([]);
    });

    it('a list over a field the object before it does not have is still refused, and one it has is taken', async () => {
        const { protocol } = makeProtocol();
        expect(await judgeMetaItemSave(protocol, listOf('shop_order.names', 'name'), [object])).toEqual({ accepted: true });
        const verdict = await judgeMetaItemSave(protocol, listOf('shop_order.typo', 'nmae'), [object]);
        expect(verdict).toMatchObject({ accepted: false, error: { code: 'INVALID_METADATA', status: 422 } });
    });

    it('missing objects are listed without the ones the request writes before the set', async () => {
        const { protocol } = makeProtocol();
        const verdict = await judgeMetaItemSave(protocol, inApp('permission', 'shop_read', grants('shop_order', 'gone_a')), [object]);
        expect(verdict).toMatchObject({ accepted: false, missingGrantObjects: ['gone_a'], missingGrantObjectsAlone: true });
    });

    it('an extension of an object the request writes is left to its write', async () => {
        const { protocol } = makeProtocol();
        const extension = { type: 'object_extension', name: 'shop_order', item: { extend: 'shop_order', fields: { note: { type: 'text', label: 'Note' } } }, mode: 'publish', packageId: APP } as JudgedMetaItemSave;
        expect(await judgeMetaItemSave(protocol, copyOf(extension))).toMatchObject({ accepted: false, error: { code: 'VALIDATION_ERROR', status: 400 } });
        expect(await judgeMetaItemSave(protocol, copyOf(extension), [object])).toEqual({ accepted: true, leftToWrite: true });
    });

    it('a default record page held by a page the request writes before it is left to its write; held by another, refused', async () => {
        const { protocol } = makeProtocol();
        const page = (name: string, isDefault: boolean) => inApp('page', name, {
            type: 'record', object: 'crm_lead', isDefault, regions: [{ name: 'main', components: [{ type: 'record:details' }] }],
        });
        await protocol.saveMetaItem(page('shop_first', true));
        const other = page('shop_other', true);
        expect(await judgeMetaItemSave(protocol, page('shop_second', true), [other]))
            .toMatchObject({ accepted: false, error: { code: 'DEFAULT_RECORD_PAGE_CONFLICT', status: 422 } });
        expect(await judgeMetaItemSave(protocol, page('shop_second', true), [page('shop_first', false)])).toEqual({ accepted: true, leftToWrite: true });
    });

    it('the skill text of the app counts the skills before it, not the stored ones they replace', async () => {
        const { protocol } = makeProtocol();
        const skill = (name: string, length: number) => inApp('skill', name, { description: 'd', instructions: 'x'.repeat(length), tools: [] });
        const half = Math.ceil(PACKAGE_SKILL_TEXT_CAP * 0.6);
        await protocol.saveMetaItem(skill('shop_a', half));
        expect(await judgeMetaItemSave(protocol, skill('shop_b', half))).toMatchObject({ accepted: false, error: { code: 'INVALID_METADATA' } });
        expect(await judgeMetaItemSave(protocol, skill('shop_b', half), [skill('shop_a', 10)])).toEqual({ accepted: true });
        expect(await judgeMetaItemSave(protocol, skill('shop_c', half), [skill('shop_a', 10), skill('shop_b', half)]))
            .toMatchObject({ accepted: false, error: { code: 'INVALID_METADATA' } });
    });

    describe('a refusal of the state an earlier item changes', () => {
        const EXTERNAL = { schemaMode: 'external', external: { allowWrites: false } };
        const source = (extra: Row) => inApp('datasource', 'shop_warehouse', { driver: 'sqlite', config: { filename: ':memory:' }, ...extra });
        const bound = inApp('object', 'shop_stock', {
            datasource: 'shop_warehouse', external: { remoteName: 'stock' }, sharingModel: 'private', fields: { name: { type: 'text', label: 'Name' } },
        });

        it('an object bound to a table of a datasource: refused while that is managed, taken when the request makes it external', async () => {
            const { protocol } = makeProtocol();
            await protocol.saveMetaItem(source({ schemaMode: 'managed' }));
            const alone = await judgeMetaItemSave(protocol, copyOf(bound));
            expect(alone).toMatchObject({ accepted: false, error: { code: 'INVALID_METADATA', status: 422 } });
            expect(await judgeMetaItemSave(protocol, copyOf(bound), [source({ schemaMode: 'managed', label: 'Ours' })])).toMatchObject({ accepted: false });
            const verdict = await judgeMetaItemSave(protocol, copyOf(bound), [source(EXTERNAL)]);
            expect((verdict as { error?: unknown }).error).toBeUndefined();
            expect(verdict).toEqual({ accepted: true });
            // The control: the two saves pass in that order.
            await protocol.saveMetaItem(source(EXTERNAL));
            await protocol.saveMetaItem(copyOf(bound));
        });

        it('a datasource made managed: the objects bound to it are read as the request writes them', async () => {
            const { protocol } = makeProtocol();
            await protocol.saveMetaItem(source(EXTERNAL));
            await protocol.saveMetaItem(copyOf(bound));
            const managed = source({ schemaMode: 'managed' });
            expect(await judgeMetaItemSave(protocol, copyOf(managed))).toMatchObject({ accepted: false, error: { code: 'INVALID_METADATA', status: 422 } });
            const plain = copyOf(bound) as typeof bound;
            delete plain.item.external;
            expect(await judgeMetaItemSave(protocol, copyOf(managed), [plain])).toEqual({ accepted: true });
        });

        it('a permission set the gate of its holders refuses is left to its write only when a position comes first', async () => {
            const { protocol } = makeProtocol();
            const answer: { code: string } = { code: 'VALIDATION_FAILED' };
            protocol.registerAuthoringGate('permission', async () => {
                throw Object.assign(new Error('refused for the accounts that hold it'), { code: answer.code, status: 422 });
            });
            const set = inApp('permission', 'shop_read', grants('crm_lead'));
            const first = inApp('position', 'shop_rep', { permissionSets: [] });
            expect(await judgeMetaItemSave(protocol, copyOf(set))).toMatchObject({ accepted: false, error: { code: 'VALIDATION_FAILED' } });
            expect(await judgeMetaItemSave(protocol, copyOf(set), [object])).toMatchObject({ accepted: false, error: { code: 'VALIDATION_FAILED' } });
            expect(await judgeMetaItemSave(protocol, copyOf(set), [first])).toEqual({ accepted: true, leftToWrite: true });
            // Any other answer of the gate stands, and so does what is refused beside it.
            const unknown = inApp('permission', 'shop_read', grants('gone_a'));
            expect(await judgeMetaItemSave(protocol, copyOf(unknown), [first])).toMatchObject({ accepted: false, missingGrantObjects: ['gone_a'] });
            answer.code = 'PERMISSION_DENIED';
            expect(await judgeMetaItemSave(protocol, copyOf(set), [first])).toMatchObject({ accepted: false, error: { code: 'PERMISSION_DENIED' } });
        });

        it('a new position people hold is left to its write when an earlier one takes them over, and refused after any other', async () => {
            const { protocol } = makeProtocol();
            const held = inApp('position', HELD_POSITION, {});
            expect(await judgeMetaItemSave(protocol, copyOf(held), [inApp('position', 'shop_rep', {})]))
                .toMatchObject({ accepted: false, error: { code: 'RESOURCE_CONFLICT', status: 409 } });
            expect(await judgeMetaItemSave(protocol, copyOf(held), [inApp('position', 'shop_rep', { renamedFrom: [HELD_POSITION] })]))
                .toEqual({ accepted: true, leftToWrite: true });
        });

        it('a set whose name an audience position needs for itself is left to its write only when such a position comes first', async () => {
            const { protocol } = makeProtocol();
            vi.spyOn(protocol as any, 'permissionSetNameCollisionRefusal')
                .mockResolvedValue(Object.assign(new Error('two sets of one name'), { code: 'NAMESPACE_CONFLICT', status: 409 }));
            const set = inApp('permission', 'shop_read', grants('crm_lead'));
            expect(await judgeMetaItemSave(protocol, copyOf(set), [inApp('position', 'shop_rep', {})]))
                .toMatchObject({ accepted: false, error: { code: 'NAMESPACE_CONFLICT', status: 409 } });
            expect(await judgeMetaItemSave(protocol, copyOf(set), [inApp('position', 'everyone', { permissionSets: [] })]))
                .toEqual({ accepted: true, leftToWrite: true });
        });

        it('a seed keyed on a field an extension before it adds is taken, and one keyed on a field nobody adds refused', async () => {
            const { protocol } = makeProtocol();
            const extension = { type: 'object_extension', name: 'crm_lead', item: { extend: 'crm_lead', fields: { crm_code: { type: 'text', label: 'Code' } } } };
            const seed = (externalId: string) => ({
                type: 'seed', name: 'shop_seed', item: { object: 'crm_lead', externalId, mode: 'upsert', records: [] }, mode: 'publish', packageId: APP,
            }) as JudgedMetaItemSave;
            expect(await judgeMetaItemSave(protocol, seed('crm_code'))).toMatchObject({ accepted: false });
            expect(await judgeMetaItemSave(protocol, seed('crm_code'), [extension])).toEqual({ accepted: true });
            expect(await judgeMetaItemSave(protocol, seed('crm_cod'), [extension])).toMatchObject({ accepted: false });
        });
    });
});
