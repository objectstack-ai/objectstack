// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#24400] A top-level action bound by `objectName` to an object ANOTHER package
 * owns reaches that object as it is served — `GET /api/v1/meta/object/<target>`'s
 * `actions` (the protocol's by-name read) and the registry's own resolved
 * object — whichever of the two packages registers first. A bound action whose
 * target no loaded package registers fails the boot instead of being listed
 * nowhere.
 *
 * This is the route `ObjectExtensionSchema`'s `guidance.actions` names, since
 * an object extension cannot carry `actions`. Before this, `defineStack()`
 * merged a bound action only into an object of the SAME stack, and the action
 * for another package's object registered as a standalone item that no served
 * object listed (measured on a booted showcase: present at
 * `GET /meta/action/<name>`, absent from `GET /meta/object/sys_organization`).
 */

import { describe, it, expect, afterEach } from 'vitest';
import { ObjectKernel, type PluginContext } from '@objectstack/core';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { defineStack } from '@objectstack/spec';
import { ObjectSchema } from '@objectstack/spec/data';
import { ObjectQL } from './engine.js';
import { ObjectQLPlugin } from './plugin.js';
import { describeUnboundActionTargets, FIND_BOUND_ACTION_COLLISIONS } from './registry.js';
// [#21516] The rest of the stored-metadata family the repository writes through: the
// engine refuses a name the registry does not resolve, so the harness registers it as a boot does.
import { SysMetadataAuditObject, SysMetadataCommitObject, SysMetadataHistoryObject } from '@objectstack/metadata-core';

const sysMetadataObject = {
    name: 'sys_metadata',
    label: 'System Metadata',
    fields: {
        id: { name: 'id', label: 'ID', type: 'text' as const, primaryKey: true },
        type: { name: 'type', label: 'Type', type: 'text' as const, required: true },
        name: { name: 'name', label: 'Name', type: 'text' as const, required: true },
        organization_id: { name: 'organization_id', label: 'Org', type: 'text' as const },
        // [#8682] The real `sys_metadata` carries this — it is part of the
        // row's uniqueness key `(type, name, organization_id, package_id)` and
        // `SysMetadataRepository` writes it — but this minimal stub had omitted
        // it. Nothing noticed while an undeclared write key simply travelled to
        // the driver; the declared-field door judges the payload against this
        // map, so the omission now shows up as the fixture defect it always was.
        package_id: { name: 'package_id', label: 'Package', type: 'text' as const },
        metadata: { name: 'metadata', label: 'Body', type: 'textarea' as const },
        checksum: { name: 'checksum', label: 'Checksum', type: 'text' as const, maxLength: 71 },
        state: { name: 'state', label: 'State', type: 'text' as const },
        version: { name: 'version', label: 'Version', type: 'number' as const },
        created_at: { name: 'created_at', label: 'Created', type: 'datetime' as const },
        updated_at: { name: 'updated_at', label: 'Updated', type: 'datetime' as const },
    },
};

/**
 * Minimal stub driver covering only what `SysMetadataRepository`
 * exercises. Equality-only WHERE evaluation; one record store per object.
 */
function makeStubDriver() {
    const stores = new Map<string, Map<string, Record<string, unknown>>>();
    const storeFor = (obj: string) => {
        let s = stores.get(obj);
        if (!s) { s = new Map(); stores.set(obj, s); }
        return s;
    };
    let nextId = 0;

    // `$and` / `$or` are conjoined WITH their sibling keys, the way a real
    // driver ANDs them. The short-circuiting shape this stub used to carry
    // (`if ($or) return $or.some(...)`) discarded every sibling equality key in
    // the same object, so a query like
    // `{ state:'draft', package_id, $or:[{organization_id:ORG},{organization_id:null}] }`
    // was silently answered on the `$or` alone — a different query than the one
    // written, with the suite still green. See #7620.
    const matchesWhere = (row: Record<string, unknown>, where: any): boolean => {
        if (!where || typeof where !== 'object') return true;
        for (const [k, v] of Object.entries(where)) {
            if (k === '$and' && Array.isArray(v)) {
                if (!v.every((w: any) => matchesWhere(row, w))) return false;
                continue;
            }
            if (k === '$or' && Array.isArray(v)) {
                if (!v.some((w: any) => matchesWhere(row, w))) return false;
                continue;
            }
            if (k.startsWith('$')) continue;
            const rowVal = row[k];
            const expected = (v && typeof v === 'object' && '$eq' in (v as any))
                ? (v as any).$eq
                : v;
            const a = rowVal === undefined ? null : rowVal;
            const b = expected === undefined ? null : expected;
            if (a !== b) return false;
        }
        return true;
    };

    const driver: any = {
        name: 'memory',
        version: '0.0.0',
        supports: {} as any,
        async connect() {},
        async disconnect() {},
        async checkHealth() { return true; },
        async execute() { return null; },
        async find(object: string, ast: any) {
            const rows = Array.from(storeFor(object).values()).filter((r) => matchesWhere(r, ast?.where));
            return typeof ast?.limit === 'number' ? rows.slice(0, ast.limit) : rows;
        },
        async findOne(object: string, ast: any) {
            for (const r of storeFor(object).values()) if (matchesWhere(r, ast?.where)) return r;
            return null;
        },
        async create(object: string, data: Record<string, unknown>) {
            nextId += 1;
            const id = (data.id as string) ?? `r_${nextId}`;
            const row = { ...data, id };
            storeFor(object).set(id, row);
            return row;
        },
        async update(object: string, id: string, data: Record<string, unknown>) {
            const s = storeFor(object);
            const cur = s.get(id);
            if (!cur) throw new Error(`not found: ${object}/${id}`);
            const updated = { ...cur, ...data, id };
            s.set(id, updated);
            return updated;
        },
        async upsert(object: string, data: Record<string, unknown>) {
            const id = data.id as string | undefined;
            if (id && storeFor(object).has(id)) return this.update(object, id, data);
            return this.create(object, data);
        },
        async delete(object: string, id: string) {
            return storeFor(object).delete(id);
        },
        async count(object: string, ast: any) {
            return (await this.find(object, ast)).length;
        },
        async bulkCreate(object: string, rows: Record<string, unknown>[]) {
            return Promise.all(rows.map((r) => this.create(object, r)));
        },
        async bulkUpdate() { return []; },
        async bulkDelete() {},
        async beginTransaction() { return { commit: async () => {}, rollback: async () => {} }; },
        async commit() {},
        async rollback() {},
    };
    return { driver, stores };
}



/** The package that OWNS the target object — it knows nothing of the action. */
const OWNER = {
    id: 'com.test.owner', name: 'owner',
    objects: [{
        name: 'ba_org', label: 'Org',
        fields: { name: { name: 'name', type: 'text', label: 'Name' } },
        actions: [{ name: 'own_action', label: 'Own', type: 'url', target: 'https://example.com/own', locations: ['record_page'] }],
    }],
};

/** The bound action another package declares for the owner's object. */
const BOUND = {
    name: 'rename_org', label: 'Rename', objectName: 'ba_org', type: 'url',
    target: 'https://example.com/rename', locations: ['record_page'],
    requiredPermissions: ['org_admin'],
};

/** The package that binds an action to the owner's object — and owns nothing of its own. */
const BINDER = { id: 'com.test.binder', name: 'binder', actions: [BOUND] };

/** A second object nothing binds to — the control. */
const CONTROL = {
    id: 'com.test.control', name: 'control',
    objects: [{ name: 'ba_control', label: 'Control', fields: { name: { name: 'name', type: 'text', label: 'Name' } } }],
};

const actionNames = (body: any): string[] => (Array.isArray(body?.actions) ? body.actions.map((a: any) => a?.name) : []);

async function hostWith(packages: any[]) {
    return hostWithPackages(packages);
}

async function hostWithPackages(packages: any[]) {
    const engine = new ObjectQL();
    engine.registerDriver(makeStubDriver().driver, true);
    await engine.init();
    engine.registry.registerObject(sysMetadataObject);
    for (const o of [SysMetadataHistoryObject, SysMetadataAuditObject, SysMetadataCommitObject]) engine.registry.registerObject(o as any);
    for (const pkg of packages) engine.registerApp(structuredClone(pkg));
    return { engine, protocol: new ObjectStackProtocolImplementation(engine) };
}

describe('a bound top-level action reaches another package\'s object as served', () => {
    for (const [order, packages] of [
        ['owner first, binder second', [OWNER, BINDER, CONTROL]],
        ['binder first, owner second', [BINDER, OWNER, CONTROL]],
    ] as const) {
        it(`${order}: GET /meta/object/<target> lists it after the owner's own actions`, async () => {
            const { engine, protocol } = await hostWith([...packages]);
            const served: any = await protocol.getMetaItem({ type: 'object', name: 'ba_org' } as any);
            expect(actionNames(served.item)).toEqual(['own_action', 'rename_org']);
            expect(actionNames(engine.registry.getObject('ba_org'))).toEqual(['own_action', 'rename_org']);
        });
    }

    it('the served entry is the declaration itself — its own gate travels with it unchanged', async () => {
        const { engine } = await hostWith([OWNER, BINDER]);
        const attached: any = engine.registry.getObject('ba_org')?.actions?.find((a: any) => a.name === 'rename_org');
        // By reference: the router's rung 1 (the object's actions) now finds the
        // very item its rung 2 (`registry.getItem('action', name)`) found before.
        expect(attached).toBe(engine.registry.getItem('action', 'rename_org'));
        expect(attached).toMatchObject({ requiredPermissions: ['org_admin'], _packageId: 'com.test.binder' });
    });

    it('the object\'s own actions keep their served order; attached ones follow, ordered by `order`', async () => {
        const owner = structuredClone(OWNER) as any;
        owner.objects[0].actions = [
            { name: 'second', label: 'Second', type: 'url', target: 'https://example.com/2', order: 20 },
            { name: 'first', label: 'First', type: 'url', target: 'https://example.com/1', order: 10 },
        ];
        const binder = {
            id: 'com.test.binder', name: 'binder',
            actions: [{ ...BOUND, name: 'late', order: 5 }, { ...BOUND, name: 'early', order: 1 }],
        };
        const { engine } = await hostWith([owner, binder]);
        expect(actionNames(engine.registry.getObject('ba_org'))).toEqual(['second', 'first', 'early', 'late']);
    });

    it('control: an object nothing binds to is served as declared', async () => {
        const { protocol } = await hostWith([OWNER, BINDER, CONTROL]);
        const served: any = await protocol.getMetaItem({ type: 'object', name: 'ba_control' } as any);
        expect(served.item.actions).toBeUndefined();
    });

    it('a same-stack bound action is attached once, as defineStack already merged it', async () => {
        const stack = defineStack({
            manifest: { id: 'com.test.same', name: 'same', version: '1.0.0', type: 'app' },
            objects: [{ name: 'ba_same', label: 'Same', fields: { name: { name: 'name', type: 'text', label: 'Name' } } }],
            actions: [{ name: 'same_action', label: 'Same', objectName: 'ba_same', type: 'url', target: 'https://example.com', locations: ['record_page'] }],
        } as any);
        const { protocol } = await hostWith([{ ...stack, ...stack.manifest }]);
        const served: any = await protocol.getMetaItem({ type: 'object', name: 'ba_same' } as any);
        expect(actionNames(served.item)).toEqual(['same_action']);
    });

    it('an action the object already declares under the same name keeps the object\'s declaration', async () => {
        const { engine } = await hostWith([OWNER, { id: 'com.test.twin', name: 'twin', actions: [{ ...BOUND, name: 'own_action' }] }]);
        const actions: any[] = engine.registry.getObject('ba_org')?.actions ?? [];
        expect(actions.map((a) => a.name)).toEqual(['own_action']);
        expect(actions[0].target).toBe('https://example.com/own');
    });

    it('a disabled package\'s bound action is withdrawn, and returns when the package is enabled', async () => {
        const { engine } = await hostWith([OWNER, BINDER]);
        engine.registry.disablePackage('com.test.binder');
        expect(actionNames(engine.registry.getObject('ba_org'))).toEqual(['own_action']);
        engine.registry.enablePackage('com.test.binder');
        expect(actionNames(engine.registry.getObject('ba_org'))).toEqual(['own_action', 'rename_org']);
    });

    it('uninstalling the binding package withdraws the action from the cached object', async () => {
        const { engine } = await hostWith([OWNER, BINDER]);
        expect(actionNames(engine.registry.getObject('ba_org'))).toContain('rename_org');
        engine.registry.unregisterItemsByPackage('com.test.binder');
        expect(actionNames(engine.registry.getObject('ba_org'))).toEqual(['own_action']);
    });
});

// ── The boot refusal: a target no loaded package registers ─────────────────

/** The slice of the `manifest` service these cases call. */
interface ManifestService {
    register(artifact: unknown): Promise<void> | void;
}

const kernels: ObjectKernel[] = [];
afterEach(async () => {
    while (kernels.length) {
        const kernel = kernels.pop()!;
        try { if (kernel.getState() === 'running') await kernel.shutdown(); } catch { /* noop */ }
    }
});

/** A plugin that registers each artifact through the `manifest` service during init. */
function registering(name: string, artifacts: unknown[]) {
    return {
        name,
        dependencies: ['com.objectstack.engine.objectql'],
        init: async (ctx: PluginContext) => {
            const manifest = ctx.getService<ManifestService>('manifest');
            for (const artifact of artifacts) await manifest.register(structuredClone(artifact));
        },
    };
}

function kernelWith(...plugins: any[]) {
    const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false });
    kernels.push(kernel);
    return { kernel, use: async () => { for (const p of plugins) await kernel.use(p); } };
}

describe('the bound-action boot audit', () => {
    it('fails the boot naming the action, its package and the object', async () => {
        const { kernel, use } = kernelWith(new ObjectQLPlugin(), registering('binder', [BINDER]));
        await use();
        const err: any = await kernel.bootstrap().then(() => undefined, (e) => e);
        expect(err).toMatchObject({ code: 'INVALID_METADATA', status: 422 });
        expect(err.message).toContain("action 'rename_org' (package 'com.test.binder') is bound to object 'ba_org'");
    });

    it('boots when the target arrives from a package registered LATER in the same boot', async () => {
        const { kernel, use } = kernelWith(new ObjectQLPlugin(), registering('binder', [BINDER]), registering('owner', [OWNER]));
        await use();
        await kernel.bootstrap();
        const ql = kernel.getService<ObjectQL>('objectql');
        expect(actionNames(ql.registry.getObject('ba_org'))).toEqual(['own_action', 'rename_org']);
    });

    it('after the boot, an artifact binding to an unknown object is refused before ANY of it registers', async () => {
        const { kernel, use } = kernelWith(new ObjectQLPlugin());
        await use();
        await kernel.bootstrap();
        const manifest = kernel.getService<ManifestService>('manifest');
        expect(() => manifest.register(structuredClone(BINDER))).toThrow(/action 'rename_org' \(package 'com\.test\.binder'\) is bound to object 'ba_org'/);
        const ql = kernel.getService<ObjectQL>('objectql');
        expect(ql.registry.getItem('action', 'rename_org')).toBeUndefined();
    });

    it('after the boot, an artifact binding to a registered object — or to one it brings — registers', async () => {
        const { kernel, use } = kernelWith(new ObjectQLPlugin(), registering('owner', [OWNER]));
        await use();
        await kernel.bootstrap();
        const manifest = kernel.getService<ManifestService>('manifest');
        await manifest.register(structuredClone(BINDER));
        await manifest.register({
            id: 'com.test.self', name: 'self',
            objects: [{ name: 'ba_self', label: 'Self', fields: { name: { name: 'name', type: 'text', label: 'Name' } } }],
            actions: [{ ...BOUND, name: 'self_action', objectName: 'ba_self' }],
        });
        const ql = kernel.getService<ObjectQL>('objectql');
        expect(actionNames(ql.registry.getObject('ba_org'))).toEqual(['own_action', 'rename_org']);
        expect(actionNames(ql.registry.getObject('ba_self'))).toEqual(['self_action']);
    });

    it('the refusal lists every unbound action in one pass, and answers nothing when there is none', () => {
        expect(describeUnboundActionTargets([])).toBeUndefined();
        const err = describeUnboundActionTargets([
            { action: 'a', objectName: 'x', packageId: 'p' },
            { action: 'b', objectName: 'y', packageId: undefined },
        ]);
        expect(err).toMatchObject({ code: 'INVALID_METADATA', status: 422 });
        expect(err?.message).toContain('2 top-level actions are bound');
        expect(err?.message).toContain("action 'b' (a registration with no package) is bound to object 'y'");
    });
});

// ── The parse a bound action is stored as ─────────────────────────────────

/**
 * [#25649] A package's bound action is stored as its `ActionSchema` parse, so
 * a declared `requiresFeature` is lowered into `visible` exactly as on a
 * platform object's own action (`ObjectSchema.create` parses those where they
 * are authored). Before, the registry stored the item as the package wrote it:
 * served with `requiresFeature` riding along raw and its `visible` the bare
 * predicate — a feature gate no reader enforces.
 */
describe('a bound action is served as its ActionSchema parse', () => {
    /** One declaration, carried both by the owner's object and by a binder package. */
    const GATED = {
        label: 'Change slug', type: 'url' as const, target: 'https://example.com/slug',
        locations: ['record_page' as const], visible: "record.name != ''",
        requiresFeature: 'multiOrgEnabled' as const,
    };
    const LOWERED = { dialect: 'cel', source: "(record.name != '') && features.multiOrgEnabled != false" };

    /** The owner's object as a platform object is authored: parsed by `ObjectSchema.create`. */
    const platformOwner = () => ({
        id: 'com.test.owner', name: 'owner',
        objects: [ObjectSchema.create({
            name: 'ba_org', label: 'Org',
            fields: { name: { name: 'name', type: 'text', label: 'Name' } },
            actions: [{ name: 'own_gated', ...GATED }],
        } as any)],
    });
    const gatedBinder = (action: Record<string, unknown>) => ({ id: 'com.test.binder', name: 'binder', actions: [action] });
    const servedAction = async (protocol: ObjectStackProtocolImplementation, name: string) => {
        const served: any = await protocol.getMetaItem({ type: 'object', name: 'ba_org' } as any);
        return (served.item.actions as any[]).find((a) => a?.name === name);
    };

    it('GET /meta/object/<target> serves the bound action with `requiresFeature` lowered into `visible`', async () => {
        const { engine, protocol } = await hostWith([platformOwner(), gatedBinder({ name: 'change_slug', objectName: 'ba_org', ...GATED })]);
        const bound = await servedAction(protocol, 'change_slug');
        expect(bound.visible).toEqual(LOWERED);
        expect(bound).not.toHaveProperty('requiresFeature');
        // The same lowering the platform object's own action, of the same declaration, is served with.
        expect(bound.visible).toEqual((await servedAction(protocol, 'own_gated')).visible);
        // One parsed body: the attachment is the very item the router's rung 2 resolves.
        expect(engine.registry.getObject('ba_org')?.actions?.find((a: any) => a.name === 'change_slug'))
            .toBe(engine.registry.getItem('action', 'change_slug'));
    });

    it('a bound action with no `visible` of its own is served the gate alone', async () => {
        const { requiresFeature, label, type, target, locations } = GATED;
        const { protocol } = await hostWith([platformOwner(), gatedBinder({ name: 'change_slug', objectName: 'ba_org', label, type, target, locations, requiresFeature })]);
        const bound = await servedAction(protocol, 'change_slug');
        expect(bound.visible).toEqual({ dialect: 'cel', source: 'features.multiOrgEnabled != false' });
        expect(bound).not.toHaveProperty('requiresFeature');
    });

    it('control: the platform object\'s own action is served as `ObjectSchema.create` produced it', async () => {
        const owner = platformOwner();
        const authored = structuredClone(owner.objects[0].actions!.find((a: any) => a.name === 'own_gated'))!;
        const { protocol } = await hostWith([owner, gatedBinder({ name: 'change_slug', objectName: 'ba_org', ...GATED })]);
        expect(await servedAction(protocol, 'own_gated')).toEqual(authored);
        expect(authored.visible).toEqual(LOWERED);
    });

    it('a bound action that does not parse is refused loudly, naming the action and its package — never stored', async () => {
        const host = await hostWith([platformOwner()]);
        const err: any = (() => {
            try { host.engine.registerApp(gatedBinder({ name: 'change_slug', objectName: 'ba_org', ...GATED, visible: false })); }
            catch (e) { return e; }
            return undefined;
        })();
        expect(err).toMatchObject({ code: 'INVALID_METADATA', status: 422 });
        expect(err.message).toContain("Action 'change_slug' of package 'com.test.binder' does not satisfy the action contract");
        expect(err.issues).toEqual(expect.arrayContaining([expect.objectContaining({ path: 'requiresFeature' })]));
        expect(host.engine.registry.getItem('action', 'change_slug')).toBeUndefined();
        expect(actionNames(host.engine.registry.getObject('ba_org'))).toEqual(['own_gated']);
    });
});

// ── [#28356] A bound action a runtime author saves through the metadata door ──

describe('a bound action saved at runtime through the metadata door reaches its object as served', () => {
    /** The standalone action an author saves for the owner's object — no package ships it. */
    const RUNTIME = {
        name: 'rt_action', label: 'Runtime', objectName: 'ba_org', type: 'url',
        target: 'https://example.com/rt', locations: ['record_page'],
    };
    // [#38174] a package-less create is refused (ADR-0070 D1): the runtime
    // action is authored into a writable, installed package that depends on
    // the owner of its object.
    const PKG = 'test_pkg';
    const hostWith = async (packages: any[]) => {
        const host = await hostWithPackages(packages);
        host.engine.registry.installPackage({ id: PKG, name: PKG, version: '1.0.0', dependencies: { [OWNER.id]: '^1.0.0' } } as any, 'authored');
        return host;
    };
    const save = (protocol: ObjectStackProtocolImplementation, item: any, extra: Record<string, unknown> = {}) =>
        protocol.saveMetaItem({ type: 'action', name: item.name, item: structuredClone(item), packageId: PKG, ...extra } as any);
    const listedActions = async (protocol: ObjectStackProtocolImplementation, name: string): Promise<string[]> => {
        const listed: any = await protocol.getMetaItems({ type: 'object' } as any);
        const items: any[] = Array.isArray(listed) ? listed : listed?.items ?? [];
        return actionNames(items.find((o) => o?.name === name));
    };

    it('GET /meta/object/<target>, the object list and the registry object all list it after the owner\'s own actions', async () => {
        const { engine, protocol } = await hostWith([OWNER, CONTROL]);
        const saved: any = await save(protocol, RUNTIME);
        expect(saved).toMatchObject({ success: true, state: 'active' });

        const served: any = await protocol.getMetaItem({ type: 'object', name: 'ba_org' } as any);
        expect(actionNames(served.item)).toEqual(['own_action', 'rt_action']);
        expect(await listedActions(protocol, 'ba_org')).toEqual(['own_action', 'rt_action']);
        expect(actionNames(engine.registry.getObject('ba_org'))).toEqual(['own_action', 'rt_action']);
        // Control: the object it is not bound to is served as declared.
        expect(actionNames(engine.registry.getObject('ba_control'))).toEqual([]);
    });

    it('the served entry is the declaration the router\'s rung 2 resolves, by reference', async () => {
        const { engine, protocol } = await hostWith([OWNER]);
        await save(protocol, RUNTIME);
        const attached: any = engine.registry.getObject('ba_org')?.actions?.find((a: any) => a.name === 'rt_action');
        expect(attached).toBe(engine.registry.getItem('action', 'rt_action'));
        expect(attached).toMatchObject({ target: 'https://example.com/rt', objectName: 'ba_org' });
    });

    it('a re-save serves the new body, and a delete withdraws it from the cached object', async () => {
        const { engine, protocol } = await hostWith([OWNER]);
        await save(protocol, RUNTIME);
        expect(actionNames(engine.registry.getObject('ba_org'))).toEqual(['own_action', 'rt_action']);

        await save(protocol, { ...RUNTIME, label: 'Runtime v2' });
        const resaved: any = engine.registry.getObject('ba_org')?.actions?.find((a: any) => a.name === 'rt_action');
        expect(resaved?.label).toBe('Runtime v2');

        const deleted: any = await protocol.deleteMetaItem({ type: 'action', name: 'rt_action', packageId: PKG } as any);
        expect(deleted).toMatchObject({ success: true });
        expect(engine.registry.getItem('action', 'rt_action')).toBeUndefined();
        expect(actionNames(engine.registry.getObject('ba_org'))).toEqual(['own_action']);
        const served: any = await protocol.getMetaItem({ type: 'object', name: 'ba_org' } as any);
        expect(actionNames(served.item)).toEqual(['own_action']);
    });

    it('the code layer (`getArtifactItem`) carries the code packages\' bound actions only, never the runtime one', async () => {
        // The authored-action re-sync reads this layer to decide that a code
        // package ships an action (and leaves its handler to AppPlugin); a
        // runtime action read there would never get its body bound.
        const { engine, protocol } = await hostWith([OWNER, BINDER]);
        await save(protocol, RUNTIME);
        expect(actionNames(engine.registry.getObject('ba_org'))).toEqual(['own_action', 'rename_org', 'rt_action']);
        expect(actionNames(engine.registry.getArtifactItem('object', 'ba_org'))).toEqual(['own_action', 'rename_org']);
    });

    // [#35143] Before, the save answered 200 and the action registered against
    // no object, listed nowhere. The publish gate now refuses the binding.
    it('a runtime action naming an object no package registers is refused at the save, registered nowhere, and the boot audit stays code-only', async () => {
        const { engine, protocol } = await hostWith([OWNER]);
        const err: any = await save(protocol, { ...RUNTIME, name: 'rt_orphan', objectName: 'ba_missing' }).then(() => null, (e: unknown) => e);
        expect({ code: err?.code, status: err?.status }).toEqual({ code: 'INVALID_METADATA', status: 422 });
        expect((err.issues ?? []).map((i: any) => [i.rule, i.path])).toEqual([['object-reference-unknown', 'actions[0].objectName']]);
        expect(engine.registry.getItem('action', 'rt_orphan')).toBeUndefined();
        expect(actionNames(engine.registry.getObject('ba_org'))).toEqual(['own_action']);
        expect(engine.registry.findUnboundActionTargets()).toEqual([]);
    });

    it('a bare-key overlay of a packaged bound action is attached in its place, as the router resolves it', async () => {
        const { engine } = await hostWith([OWNER, BINDER]);
        // A rehydrated row under the bare name — the ADR-0005 overlay tier
        // `getItem` answers first. The save door refuses an `action` overlay,
        // so the registration is direct: the shape a stored legacy row takes.
        engine.registry.registerItem('action', { ...BOUND, target: 'https://example.com/customised' }, 'name');
        const attached: any[] = (engine.registry.getObject('ba_org')?.actions ?? []).filter((a: any) => a.name === 'rename_org');
        expect(attached).toHaveLength(1);
        expect(attached[0]).toBe(engine.registry.getItem('action', 'rename_org'));
        expect(attached[0].target).toBe('https://example.com/customised');

        // Lifting the shadow (the delete heal's first tier) serves the packaged declaration again.
        expect(engine.registry.removeRuntimeShadow('action', 'rename_org')).toBe(true);
        const restored: any = engine.registry.getObject('ba_org')?.actions?.find((a: any) => a.name === 'rename_org');
        expect(restored?.target).toBe('https://example.com/rename');
    });
});

// ── [#28877] An action that LAUNCHES into a disabled package is withheld ─────

/**
 * [#28877] #24400 withdraws a disabled package's OWN bound actions. An enabled
 * package's action whose launch target belongs to a disabled package is
 * withheld from the same served faces (the served object's `actions` and
 * `GET /meta/action`, list and by name): a `type: 'flow'` action whose flow only
 * the disabled package ships (its launch answers "Flow not found"), and an
 * action whose param backs onto an `objectOverride` object of the disabled
 * package (its dialog cannot draw the param). `GET /meta/action` also leaves
 * out an enabled package's action bound by `objectName` to the disabled
 * package's object, whose own read is refused. #28117 ruling A: disabled is
 * hidden, and refused on the data plane.
 */
const MODULE = {
    id: 'com.test.module', name: 'module',
    objects: [{
        name: 'mk_member', label: 'Member',
        fields: {
            name: { name: 'name', type: 'text', label: 'Name' },
            mk_campaign: { name: 'mk_campaign', type: 'text', label: 'Campaign' },
        },
    }],
    flows: [{ name: 'mk_enroll', label: 'Enroll', type: 'autolaunched', nodes: [], edges: [] }],
};

const LAUNCHER = {
    id: 'com.test.launcher', name: 'launcher',
    objects: [{
        name: 'mk_lead', label: 'Lead',
        fields: { name: { name: 'name', type: 'text', label: 'Name' } },
        // An inline action, as the same-stack merge leaves a bound one: in the
        // object's own `actions`, not in the standalone collection.
        actions: [{ name: 'inline_enroll', label: 'Enroll', type: 'flow', target: 'mk_enroll', locations: ['record_page'] }],
    }],
    flows: [{ name: 'app_flow', label: 'App flow', type: 'autolaunched', nodes: [], edges: [] }],
    actions: [
        // Withheld once the module is disabled: the flow only the module ships.
        { name: 'bound_enroll', label: 'Enroll', objectName: 'mk_lead', type: 'flow', target: 'mk_enroll', locations: ['record_page'] },
        // Withheld: a param backed by the module's object.
        {
            name: 'bound_override', label: 'Add to campaign', objectName: 'mk_lead', type: 'flow', target: 'app_flow',
            locations: ['record_page'],
            params: [{ name: 'campaignId', field: 'mk_campaign', objectOverride: 'mk_member', label: 'Campaign', required: true }],
        },
        // Controls: an enabled flow, and a field param on the action's own object.
        { name: 'bound_app_flow', label: 'Run', objectName: 'mk_lead', type: 'flow', target: 'app_flow', locations: ['record_page'] },
        {
            name: 'bound_field_param', label: 'Note', objectName: 'mk_lead', type: 'flow', target: 'app_flow',
            locations: ['record_page'], params: [{ name: 'note', field: 'name', label: 'Note' }],
        },
        // Control: a URL action that names the module's object only in its text.
        { name: 'bound_url_mention', label: 'Docs', objectName: 'mk_lead', type: 'url', target: 'https://example.com/mk_member', locations: ['record_page'] },
        // Withheld from GET /meta/action: bound to the module's object, whose own read is refused.
        { name: 'bound_to_member', label: 'Member', objectName: 'mk_member', type: 'url', target: 'https://example.com/m', locations: ['record_page'] },
    ],
};

const SERVED_BEFORE = ['bound_app_flow', 'bound_enroll', 'bound_field_param', 'bound_override', 'bound_url_mention', 'inline_enroll'];
const SERVED_DISABLED = ['bound_app_flow', 'bound_field_param', 'bound_url_mention'];
const LISTED_BEFORE = ['bound_app_flow', 'bound_enroll', 'bound_field_param', 'bound_override', 'bound_to_member', 'bound_url_mention'];

const sorted = (names: string[]) => [...names].sort();
const listedActionNames = async (protocol: any, read: 'getMetaItems' | 'getMetaItemsForExecution' = 'getMetaItems'): Promise<string[]> => {
    const res: any = await protocol[read]({ type: 'action' });
    const items: any[] = Array.isArray(res) ? res : res?.items ?? [];
    return sorted(items.map((a) => a?.name).filter((n) => LISTED_BEFORE.includes(n)));
};
const servedActionNames = async (engine: any, protocol: any) => {
    const served: any = await protocol.getMetaItem({ type: 'object', name: 'mk_lead' } as any);
    return { byRead: sorted(actionNames(served.item)), byRegistry: sorted(actionNames(engine.registry.getObject('mk_lead'))) };
};

describe('[#28877] an action that launches into a disabled package is withheld where #24400 withholds its bound actions', () => {
    it('control: before the disable every action is served and listed', async () => {
        const { engine, protocol } = await hostWith([MODULE, LAUNCHER]);
        expect(await servedActionNames(engine, protocol)).toEqual({ byRead: SERVED_BEFORE, byRegistry: SERVED_BEFORE });
        expect(await listedActionNames(protocol)).toEqual(LISTED_BEFORE);
    });

    it('disabled: the flow-target and objectOverride actions leave the served object and GET /meta/action', async () => {
        const { engine, protocol } = await hostWith([MODULE, LAUNCHER]);
        engine.registry.disablePackage('com.test.module');
        expect(await servedActionNames(engine, protocol)).toEqual({ byRead: SERVED_DISABLED, byRegistry: SERVED_DISABLED });
        expect(await listedActionNames(protocol)).toEqual(SERVED_DISABLED);
        // By name, as the list: absent, the answer a name with nothing behind it gets.
        expect(((await protocol.getMetaItem({ type: 'action', name: 'bound_enroll' } as any)) as any)?.item).toBeUndefined();
        expect(((await protocol.getMetaItem({ type: 'action', name: 'bound_override' } as any)) as any)?.item).toBeUndefined();
        expect(((await protocol.getMetaItem({ type: 'action', name: 'bound_to_member' } as any)) as any)?.item).toBeUndefined();
        expect(((await protocol.getMetaItem({ type: 'action', name: 'bound_app_flow' } as any)) as any)?.item).toBeDefined();
    });

    it('re-enabling the package serves them again, with no restart', async () => {
        const { engine, protocol } = await hostWith([MODULE, LAUNCHER]);
        engine.registry.disablePackage('com.test.module');
        engine.registry.enablePackage('com.test.module');
        expect(await servedActionNames(engine, protocol)).toEqual({ byRead: SERVED_BEFORE, byRegistry: SERVED_BEFORE });
        expect(await listedActionNames(protocol)).toEqual(LISTED_BEFORE);
    });

    it('a flow an enabled package also ships keeps the action, even when it registers after the disable', async () => {
        const { engine, protocol } = await hostWith([MODULE, LAUNCHER]);
        engine.registry.disablePackage('com.test.module');
        expect(sorted(actionNames(engine.registry.getObject('mk_lead')))).not.toContain('bound_enroll');
        engine.registerApp({ id: 'com.test.twin_flow', name: 'twin_flow', flows: [{ name: 'mk_enroll', label: 'Twin', type: 'autolaunched', nodes: [], edges: [] }] } as any);
        const served = await servedActionNames(engine, protocol);
        expect(served.byRegistry).toContain('bound_enroll');
        expect(served.byRegistry).toContain('inline_enroll');
        expect(await listedActionNames(protocol)).toContain('bound_enroll');
    });

    it('the execution list and the code layer keep what each package ships', async () => {
        const { engine, protocol } = await hostWith([MODULE, LAUNCHER]);
        engine.registry.disablePackage('com.test.module');
        expect(await listedActionNames(protocol, 'getMetaItemsForExecution')).toEqual(LISTED_BEFORE);
        expect(actionNames(engine.registry.getArtifactItem('object', 'mk_lead'))).toContain('inline_enroll');
    });
});

describe('[ADR-0146 D2/D9] a declared customization stands where the object carries the action itself', () => {
    const PKG = 'com.test.crm', OTHER = 'com.test.other', PAIR = `${PKG}.custom`;
    const url = (name: string, extra: Record<string, unknown> = {}) => ({ name, label: `${name} shipped`, type: 'url', target: 'https://example.com/a', locations: ['record_page'], ...extra });
    /** What `defineStack` leaves: each bound action in the object's own list, and standalone. */
    const shipping = (id: string, ns: string, actions: any[]) => ({
        id, name: ns, namespace: ns,
        objects: [{ name: `${ns}_a`, label: 'A', fields: { name: { name: 'name', type: 'text', label: 'Name' } }, actions }],
        actions: actions.map((action) => ({ ...action, objectName: `${ns}_a` })),
    });
    /** The stored customization as the hydrator registers it: under its base's envelope, in its pair's slot. */
    const customize = (engine: ObjectQL, name: string, extra: Record<string, unknown> = {}) => engine.registry.registerItem('action', {
        ...url(name), label: `${name} customized`, objectName: 'crm_a', overrides: { package: PKG, basedOn: '1.0.0' }, _packageId: PKG, _provenance: 'package', ...extra,
    } as any, 'name' as never, undefined, { storedRowPackage: PAIR });
    const own = (body: any) => (body?.actions ?? []).map((action: any) => action.label);
    const EXPOSED = { exposed: true, description: 'Opens the address this package ships for the record at hand' };
    const entry = (engine: ObjectQL, name: string) => (engine.registry.getObject('crm_a') as any).actions.find((action: any) => action.name === name);

    it('takes the entry\'s place in the object\'s order, and only that entry\'s; the shipped object keeps its own', async () => {
        const { engine } = await hostWith([shipping(PKG, 'crm', [url('one'), url('two'), url('three')]), shipping(OTHER, 'oth', [url('two')])]);
        customize(engine, 'two');
        expect(own(engine.registry.getObject('crm_a'))).toEqual(['one shipped', 'two customized', 'three shipped']);
        expect(own(engine.registry.getObject('oth_a'))).toEqual(['two shipped']);
        expect(own(engine.registry.getArtifactItem('object', 'crm_a'))).toEqual(['one shipped', 'two shipped', 'three shipped']);
        // One action, not two that collide.
        expect(engine.registry[FIND_BOUND_ACTION_COLLISIONS]()).toEqual([]);
        engine.registry.removePackageOverlaySlots('action', 'two', undefined, (id) => id === PAIR);
        expect(own(engine.registry.getObject('crm_a'))).toEqual(['one shipped', 'two shipped', 'three shipped']);
    });

    it('is no action the package ships, also when it registered before the package did', async () => {
        const { engine } = await hostWith([]);
        customize(engine, 'far');
        engine.registerApp({ id: PKG, name: 'crm', namespace: 'crm', objects: [{ name: 'crm_a', label: 'A', fields: {} }], actions: [url('far', { objectName: 'crm_a' })] } as any);
        expect(own(engine.registry.getObject('crm_a'))).toEqual(['far customized']);
        expect(own(engine.registry.getArtifactItem('object', 'crm_a'))).toEqual(['far shipped']);
    });

    it('on an object that does not carry the action itself, it keeps what its base asks for too', async () => {
        const { engine } = await hostWith([]);
        engine.registerApp({ id: PKG, name: 'crm', namespace: 'crm', objects: [{ name: 'crm_a', label: 'A', fields: {} }], actions: [url('far', { objectName: 'crm_a', requiredPermissions: ['a', 'b'] })] } as any);
        customize(engine, 'far', { requiredPermissions: ['b', 'c'] });
        expect(entry(engine, 'far')).toMatchObject({ label: 'far customized', requiredPermissions: ['b', 'c', 'a'] });
        expect((engine.registry.getArtifactItem('object', 'crm_a') as any).actions).toMatchObject([{ label: 'far shipped', requiredPermissions: ['a', 'b'] }]);
    });

    it('on an object that does not carry the action itself, it stands where its package ships it among actions of equal `order`', async () => {
        const body = () => ({
            id: PKG, name: 'crm', namespace: 'crm', objects: [{ name: 'crm_a', label: 'A', fields: {} }],
            actions: [url('one', { objectName: 'crm_a' }), url('two', { objectName: 'crm_a' }), url('last', { objectName: 'crm_a', order: 1 }), url('three', { objectName: 'crm_a' })],
        } as any);
        const { engine } = await hostWith([]);
        engine.registerApp(body());
        customize(engine, 'one');
        const customized = ['one customized', 'two shipped', 'three shipped', 'last shipped'];
        expect(own(engine.registry.getObject('crm_a'))).toEqual(customized);
        // Installed again, with the stored row read before the package and after it.
        engine.registerApp(body());
        expect(own(engine.registry.getObject('crm_a'))).toEqual(customized);
        engine.registry.removePackageOverlaySlots('action', 'one', undefined, (id) => id === PAIR);
        customize(engine, 'one');
        expect(own(engine.registry.getObject('crm_a'))).toEqual(customized);
        // An action no package ships keeps its own place, and a declared `order` still wins.
        engine.registry.registerItem('action', { ...url('env'), objectName: 'crm_a', _provenance: 'org' } as any, 'name' as never);
        customize(engine, 'two', { order: 2 });
        expect(own(engine.registry.getObject('crm_a'))).toEqual(['one customized', 'three shipped', 'env shipped', 'last shipped', 'two customized']);
        engine.registry.removePackageOverlaySlots('action', 'one', undefined, (id) => id === PAIR);
        expect(own(engine.registry.getObject('crm_a'))).toEqual(['one shipped', 'three shipped', 'env shipped', 'last shipped', 'two customized']);
    });

    it('withheld with the package it launches into, it leaves the object, and the shipped entry does not come back in its place', async () => {
        const { engine } = await hostWith([
            shipping(PKG, 'crm', [url('go')]),
            { id: OTHER, name: 'other', flows: [{ name: 'other_flow', label: 'F', type: 'autolaunched', nodes: [], edges: [] }] },
        ]);
        customize(engine, 'go', { type: 'flow', target: 'other_flow' });
        expect(own(engine.registry.getObject('crm_a'))).toEqual(['go customized']);
        engine.registry.disablePackage(OTHER);
        expect(own(engine.registry.getObject('crm_a'))).toEqual([]);
        engine.registry.enablePackage(OTHER);
        expect(own(engine.registry.getObject('crm_a'))).toEqual(['go customized']);
    });

    it.each([
        ['adds what the customization asks for to what the base asks for', { requiredPermissions: ['a', 'b'] }, { requiredPermissions: ['b', 'c'] }, { requiredPermissions: ['b', 'c', 'a'] }],
        ['keeps an action the base holds back from agents held back', {}, { ai: EXPOSED }, { ai: { ...EXPOSED, exposed: false } }],
        ['keeps the confirmation the base asks an agent for', { ai: { ...EXPOSED, requiresConfirmation: true } }, { ai: EXPOSED }, { ai: { ...EXPOSED, requiresConfirmation: true } }],
        ['takes a customization that asks for more as it is', { ai: EXPOSED }, { requiredPermissions: ['c'], ai: { exposed: false, requiresConfirmation: true } }, { requiredPermissions: ['c'], ai: { exposed: false, requiresConfirmation: true } }],
    ])('%s', async (_title, base, custom, expected) => {
        const { engine } = await hostWith([shipping(PKG, 'crm', [url('run', base)])]);
        customize(engine, 'run', custom);
        expect(entry(engine, 'run')).toMatchObject({ label: 'run customized', ...expected });
    });

    it('over a copy taken from an earlier served read, answers the customization as it is now, and the shipped action once it is gone', async () => {
        const { engine } = await hostWith([shipping(PKG, 'crm', [url('run', { requiredPermissions: ['a'] })])]);
        const { registry } = engine;
        const finish = (body: unknown) => (registry as any).attachBoundActions(body).actions.map((action: any) => [action.label, action.requiredPermissions]);
        customize(engine, 'run', { requiredPermissions: ['a', 'old'] });
        const copy = structuredClone(registry.getObject('crm_a'));
        expect(finish(copy)).toEqual([['run customized', ['a', 'old']]]);
        customize(engine, 'run', { requiredPermissions: ['new'] });
        expect(finish(copy)).toEqual([['run customized', ['new', 'a']]]);
        registry.removePackageOverlaySlots('action', 'run', undefined, (id) => id === PAIR);
        expect(finish(copy)).toEqual([['run shipped', ['a']]]);
    });
});
