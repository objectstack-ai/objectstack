// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38174, ADR-0070 D1, ruling 7184753035] The kernel refuses a package-less
 * CREATE, on every door that reaches the metadata save.
 *
 * A save naming no package, of a name no package holds and no stored row
 * carries, answered `200` and stored a new loose row — an item with no
 * container to version, publish, move or delete. It now answers `422
 * WRITABLE_PACKAGE_REQUIRED` naming the writable packages, and stores nothing.
 *
 * The rig is real end to end below the identity step: better-sqlite3
 * `:memory:`, the real `sys_metadata*` objects, a real
 * `ObjectStackProtocolImplementation`, and the real `HttpDispatcher` reached
 * the way `@objectstack/hono`'s catch-all reaches it. Every verdict is read
 * from the store, not from the door's word for it.
 *
 * The controls pin what the close does NOT reach: the same save naming a
 * package, an in-place save of a loose row that already exists, a package-less
 * save of a name a package holds, and the named exemptions: W3 the kernel-item
 * overlay, W4 the external-datasource import's `writeFace`, W12 a
 * binding-preserving migration's `source`, and W5 the organization-ownership
 * ceremony's provenance. W13, platform registration
 * (`MetadataManager.register(…, { origin: 'platform' })`), writes the metadata
 * service's own store and never reaches the kernel save; it is pinned where it
 * lives (`packages/metadata/src/metadata-manager-cluster.test.ts`).
 *
 * Ablation: dropping the `packagelessCreateRefusal` call from
 * `saveMetaItemUnaudited` (`protocol-save.ts`) turns every "refused" case RED
 * (the save answers 200 and a loose row is stored) and leaves every control
 * GREEN. Each named exemption has its own: dropping the intent check turns W3
 * RED (the overlay is refused as a create), dropping the `external-import`
 * line turns W4 RED, and dropping the provenance line turns W5's "saved loose
 * with it" cases RED.
 */

// Pays the lint root's first load at collection, never inside a clocked case.
import './lint-root-preload.testkit.js';
import { describe, it, expect, afterEach } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject, hashSpec } from '@objectstack/metadata-core';
import { HttpDispatcher } from './http-dispatcher.js';
// Pays these dist-resolved deps' first load at collection, never inside a clocked case.
import '@objectstack/metadata';

const PREFIX = '/api/v1';
const META = `${PREFIX}/meta`;
/** The package the fixture's object ships in (`registry.registerObject` needs one). */
const BASE_PKG = 'objectstack-test';
/** A writable authored package, depending on the base so a view over `task` is in its closure. */
const PKG = 'com.qa.alpha';
const AUTHOR = { userId: 'u_author', isSystem: false, systemPermissions: ['manage_metadata'] };

const TASK = {
    name: 'task',
    label: 'Task',
    fields: {
        id: { name: 'id', type: 'text' as const, primaryKey: true, label: 'ID' },
        name: { name: 'name', type: 'text' as const, label: 'Name' },
    },
};

const viewBody = (name: string, label: string) => ({
    name, label, object: 'task', viewKind: 'list', columns: [{ field: 'name', label: 'Name' }],
});

const objectBody = (name: string) => ({
    name, label: 'Gizmo', sharingModel: 'private', fields: { title: { name: 'title', type: 'text', label: 'Title' } },
});

const flowBody = (name: string) => ({
    name, label: 'Probe flow', type: 'autolaunched',
    nodes: [{ id: 'start', type: 'start', label: 'Start' }, { id: 'end', type: 'end', label: 'End' }],
    edges: [{ id: 'e1', source: 'start', target: 'end' }],
});

const datasetBody = (name: string) => ({ name, label: 'Probe dataset', object: 'task', dimensions: [], measures: [] });

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));

const liveEngines: ObjectQL[] = [];
afterEach(async () => {
    while (liveEngines.length) {
        try { await liveEngines.pop()?.destroy(); } catch { /* noop */ }
    }
});

async function boot() {
    const engine = new ObjectQL();
    liveEngines.push(engine);
    engine.registerDriver(new SqlDriver({
        client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true,
    }), true);
    await engine.init();
    engine.registry.registerObject(TASK as any, BASE_PKG);
    engine.registry.registerObject(SysMetadataObject as any, BASE_PKG);
    engine.registry.registerObject(SysMetadataHistoryObject as any, BASE_PKG);
    engine.registry.registerObject(SysMetadataAuditObject as any, BASE_PKG);
    engine.registry.installPackage(
        { id: PKG, name: PKG, version: '1.0.0', dependencies: { [BASE_PKG]: '*' } } as any,
        'authored',
    );
    await engine.syncSchemas();
    const protocol: any = new ObjectStackProtocolImplementation(engine as any);

    const get = (n: string) => (n === 'protocol' ? protocol : null);
    const dispatcher = new HttpDispatcher({ context: { getService: get }, getService: get, getServiceAsync: async (n: string) => get(n) } as any);
    (dispatcher as any).timedResolveExecutionContext = async () => clone(AUTHOR);

    /** `PUT /api/v1/meta/:type/:name` through the catch-all's call. */
    const put = async (type: string, name: string, body: unknown, query: Record<string, string> = {}) => {
        const res = await dispatcher.dispatch('PUT', `/meta/${type}/${name}`, clone(body), query, {
            request: new Request(`http://localhost${META}/${type}/${name}`, { method: 'PUT' }),
        } as any, PREFIX);
        const envelope: any = res.response?.body;
        return {
            status: res.response?.status ?? 0,
            code: envelope?.error?.code as string | undefined,
            message: envelope?.error?.message as string | undefined,
        };
    };

    /** Every stored row of `type/name`, any state, any package. */
    const rows = async (type: string, name: string) =>
        ((await engine.find('sys_metadata', { where: { type, name } })) ?? []) as Array<{ package_id: string | null; state: string }>;

    /** A package-less row as it exists at rest, written straight into the store (never through the save door). */
    const seedLooseRow = async (type: string, name: string, body: Record<string, unknown>) => {
        const now = new Date().toISOString();
        await engine.insert('sys_metadata', {
            id: `seed_loose_${type}_${name}`, type, name, package_id: null, state: 'active',
            metadata: JSON.stringify(body), checksum: hashSpec(body, type), version: 1, created_at: now, updated_at: now,
        }, { context: { isSystem: true } } as any);
    };

    return { engine, protocol, put, rows, seedLooseRow };
}

describe('[#38174] PUT /meta/:type/:name naming no package, of a new name, is refused', () => {
    it.each([
        ['view', 'probe_grid', viewBody('probe_grid', 'A')],
        ['object', 'gizmo', objectBody('gizmo')],
        ['flow', 'probe_flow', flowBody('probe_flow')],
        ['dataset', 'probe_ds', datasetBody('probe_ds')],
    ] as const)('publish: %s → 422 WRITABLE_PACKAGE_REQUIRED naming the writable package, nothing stored', async (type, name, body) => {
        const { put, rows } = await boot();
        const answer = await put(type, name, body);
        expect(answer.code, JSON.stringify(answer)).toBe('WRITABLE_PACKAGE_REQUIRED');
        expect(answer.status).toBe(422);
        expect(answer.code).toBe('WRITABLE_PACKAGE_REQUIRED');
        expect(answer.message).toContain(`Cannot create ${type}/${name} with no package`);
        expect(answer.message).toContain(`Writable packages here: ${PKG}`);
        expect(await rows(type, name)).toEqual([]);
    });

    it('draft: ?mode=draft of a new name is refused the same way, and no draft row is stored', async () => {
        const { put, rows } = await boot();
        const answer = await put('view', 'probe_grid', viewBody('probe_grid', 'A'), { mode: 'draft' });
        expect(answer.status, JSON.stringify(answer)).toBe(422);
        expect(answer.code).toBe('WRITABLE_PACKAGE_REQUIRED');
        expect(await rows('view', 'probe_grid')).toEqual([]);
    });

    it('publish: a new name whose only row is a package\'s DRAFT is refused; the draft stays and no active row is stored', async () => {
        // [#38174, contract review 7396202327 M1] A package's draft binds a DRAFT-mode save
        // into that package (#23657); the publish-mode address reads active
        // rows only, so a publish-mode save of the name would write a new loose
        // active row beside the draft: a create.
        const { put, rows } = await boot();
        expect((await put('view', 'drafted_grid', viewBody('drafted_grid', 'A'), { package: PKG, mode: 'draft' })).status).toBe(200);
        const answer = await put('view', 'drafted_grid', viewBody('drafted_grid', 'B'));
        expect(answer.status, JSON.stringify(answer)).toBe(422);
        expect(answer.code).toBe('WRITABLE_PACKAGE_REQUIRED');
        expect((await rows('view', 'drafted_grid')).map((r) => [r.package_id, r.state])).toEqual([[PKG, 'draft']]);
    });

    it('the kernel answers the same to a direct saveMetaItem caller (the MCP, AI and CLI doors reach this)', async () => {
        const { protocol, rows } = await boot();
        await expect(protocol.saveMetaItem({ type: 'view', name: 'probe_grid', item: viewBody('probe_grid', 'A') }))
            .rejects.toMatchObject({ code: 'WRITABLE_PACKAGE_REQUIRED', status: 422, writablePackages: [PKG] });
        expect(await rows('view', 'probe_grid')).toEqual([]);
    });
});

describe('[#38174] controls — what the close does not reach', () => {
    it('the same create naming a writable package saves into it', async () => {
        const { put, rows } = await boot();
        const answer = await put('view', 'probe_grid', viewBody('probe_grid', 'A'), { package: PKG });
        expect(answer.status, JSON.stringify(answer)).toBe(200);
        expect((await rows('view', 'probe_grid')).map((r) => r.package_id)).toEqual([PKG]);
    });

    it('an in-place save of a loose row that already exists stays open', async () => {
        const { put, rows, seedLooseRow } = await boot();
        await seedLooseRow('view', 'legacy_grid', viewBody('legacy_grid', 'old'));
        const answer = await put('view', 'legacy_grid', viewBody('legacy_grid', 'new'));
        expect(answer.status, JSON.stringify(answer)).toBe(200);
        const stored = await rows('view', 'legacy_grid');
        expect(stored.map((r) => r.package_id)).toEqual([null]);
    });

    it('a package-less save of a name a package holds is not a create', async () => {
        const { put } = await boot();
        expect((await put('view', 'held_grid', viewBody('held_grid', 'A'), { package: PKG })).status).toBe(200);
        const answer = await put('view', 'held_grid', viewBody('held_grid', 'B'));
        expect(answer.code).not.toBe('WRITABLE_PACKAGE_REQUIRED');
        expect(answer.status, JSON.stringify(answer)).toBe(200);
    });

    it('a package-less draft save of a name whose only draft a package holds saves into that package (#23657), not a create', async () => {
        const { put, rows } = await boot();
        expect((await put('view', 'drafted_grid', viewBody('drafted_grid', 'A'), { package: PKG, mode: 'draft' })).status).toBe(200);
        const answer = await put('view', 'drafted_grid', viewBody('drafted_grid', 'B'), { mode: 'draft' });
        expect(answer.code).not.toBe('WRITABLE_PACKAGE_REQUIRED');
        expect(answer.status, JSON.stringify(answer)).toBe(200);
        expect((await rows('view', 'drafted_grid')).map((r) => r.package_id)).toEqual([PKG]);
    });

    it('W3, the kernel-item overlay: a package-less save of a view a code package ships is an overlay (intent `override-artifact`), never judged a create', async () => {
        const { engine, protocol, rows } = await boot();
        // The view ships in BASE_PKG's code (the registry), and no stored row
        // carries it: the overlay is the only thing that makes this not a create.
        const shipped = viewBody('shipped_grid', 'Shipped');
        (engine.registry as any).registerItem('view', clone(shipped), 'name', BASE_PKG);
        const result = await protocol.saveMetaItem({ type: 'view', name: 'shipped_grid', item: { ...shipped, label: 'Customized' } });
        expect(result.success).toBe(true);
        expect(result.message).toMatch(/customization overlay/);
        expect((await rows('view', 'shipped_grid')).map((r) => r.package_id)).toEqual([null]);
    });

    it('W4, the external-datasource import: the server-stated `writeFace: \'external-import\'` lands loose', async () => {
        const { protocol, rows } = await boot();
        await protocol.saveMetaItem({ type: 'view', name: 'imported_grid', item: viewBody('imported_grid', 'A'), writeFace: 'external-import' });
        expect((await rows('view', 'imported_grid')).map((r) => r.package_id)).toEqual([null]);
    });

    it('W12, a binding-preserving migration (server-stated `source`) is exempt', async () => {
        const { protocol, rows } = await boot();
        await protocol.saveMetaItem({ type: 'view', name: 'migrated_grid', item: viewBody('migrated_grid', 'A'), source: 'migrate-stored' });
        expect((await rows('view', 'migrated_grid')).map((r) => r.package_id)).toEqual([null]);
    });
});

describe('[#38174, ruling 7380917604 (A)] the fifth exemption: the organization-ownership ceremony\'s conversions land loose', () => {
    const CEREMONY = { packagelessCreateProvenance: 'organization-ownership-ceremony' } as const;
    const set = (name: string, object: string) => ({ name, label: 'Legacy set', objects: { [object]: { allowRead: true } } });
    const position = (name: string) => ({ name, label: 'Legacy position' });
    const template = (name: string) => ({ name, label: 'Welcome', subject: 'Welcome', bodyHtml: '<p>Hi</p>' });

    it.each([
        ['permission', 'legacy_reader', set('legacy_reader', 'task')],
        ['position', 'legacy_clerk', position('legacy_clerk')],
        ['email_template', 'legacy_welcome', template('legacy_welcome')],
    ] as const)('%s: refused without the provenance, saved loose with it', async (type, name, body) => {
        const { protocol, rows } = await boot();
        await expect(protocol.saveMetaItem({ type, name, item: body }))
            .rejects.toMatchObject({ code: 'WRITABLE_PACKAGE_REQUIRED' });
        await protocol.saveMetaItem({ type, name, item: body, ...CEREMONY });
        expect((await rows(type, name)).map((r) => r.package_id)).toEqual([null]);
    });

    it('every other gate still judges the save: a set granting on an object that does not exist is still refused', async () => {
        const { protocol, rows } = await boot();
        const refused = await protocol.saveMetaItem({ type: 'permission', name: 'legacy_ghost', item: set('legacy_ghost', 'no_such_object'), ...CEREMONY })
            .then(() => null, (error: unknown) => error as { code?: string; message?: string });
        expect(refused, 'the unknown-grant refusal must still fire').not.toBeNull();
        expect(refused?.code).not.toBe('WRITABLE_PACKAGE_REQUIRED');
        expect(String(refused?.message)).toContain('no_such_object');
        expect(await rows('permission', 'legacy_ghost')).toEqual([]);
    });

    it('a wire save cannot state the provenance: the REST door builds its request field by field', async () => {
        const { put, rows } = await boot();
        const answer = await put('position', 'legacy_clerk', { ...position('legacy_clerk'), packagelessCreateProvenance: 'organization-ownership-ceremony' });
        const query = await put('position', 'legacy_clerk2', position('legacy_clerk2'), { packagelessCreateProvenance: 'organization-ownership-ceremony' });
        // In the body it is an unknown key of the item (refused by the spec's
        // own parse, never read as a request field); in the query it is a
        // parameter the door does not take (400). Neither reaches the save.
        expect(answer.status, JSON.stringify(answer)).toBe(422);
        expect(answer.code).toBe('INVALID_METADATA');
        expect(query.status, JSON.stringify(query)).toBe(400);
        expect(query.code).toBe('VALIDATION_ERROR');
        expect(await rows('position', 'legacy_clerk')).toEqual([]);
        expect(await rows('position', 'legacy_clerk2')).toEqual([]);
    });
});

describe('[#40333, ADR-0146 D3 merge question 18] a refused create names the organization customization package only for a type it takes', () => {
    const ORG = 'com.objectstack.organization-customization';

    it('a dashboard create names the writable packages less the organization customization package', async () => {
        const { protocol } = await boot();
        await protocol.ensureOrganizationCustomizationPackage({});
        await expect(protocol.saveMetaItem({ type: 'dashboard', name: 'probe_board', item: { name: 'probe_board', label: 'Probe board', columns: 12, widgets: [] } }))
            .rejects.toMatchObject({ code: 'WRITABLE_PACKAGE_REQUIRED', status: 422, writablePackages: [PKG] });
    });

    it('[#42766, merge question 25] a view create names it in its ordinary place, not first', async () => {
        const { engine, protocol } = await boot();
        engine.registry.installPackage({ id: 'com.acme.crm', name: 'com.acme.crm', version: '1.0.0', dependencies: { [BASE_PKG]: '*' } } as any, 'authored');
        await protocol.ensureOrganizationCustomizationPackage({});
        const refused = await protocol.saveMetaItem({ type: 'view', name: 'probe_grid', item: viewBody('probe_grid', 'A') }).then(() => undefined, (e: any) => e);
        expect(refused).toMatchObject({ code: 'WRITABLE_PACKAGE_REQUIRED', status: 422 });
        expect(refused.writablePackages).toEqual([ORG, 'com.acme.crm', PKG].sort());
        expect(refused.writablePackages[0]).toBe('com.acme.crm');
    });

    it('a position create names it first, before the other writable packages', async () => {
        const { engine, protocol } = await boot();
        // A writable package whose id sorts before the organization customization package's.
        engine.registry.installPackage({ id: 'com.acme.crm', name: 'com.acme.crm', version: '1.0.0', dependencies: { [BASE_PKG]: '*' } } as any, 'authored');
        await protocol.ensureOrganizationCustomizationPackage({});
        await expect(protocol.saveMetaItem({ type: 'position', name: 'probe_clerk', item: { name: 'probe_clerk', label: 'Probe clerk' } }))
            .rejects.toMatchObject({ code: 'WRITABLE_PACKAGE_REQUIRED', status: 422, writablePackages: [ORG, 'com.acme.crm', PKG] });
    });
});
