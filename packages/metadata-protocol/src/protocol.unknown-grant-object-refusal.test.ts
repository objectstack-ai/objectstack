// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#28990] The metadata save doors refuse a `permission` set whose `objects`
 * map grants on an object that does not exist here.
 *
 * Measured on `origin/main` before this file: a permission set saved with a
 * grant keyed `qa_no_such_object` was stored in draft and in publish mode, and
 * `publishPackageDrafts` answered `outcome: 'published'`. The permission
 * evaluator keys a grant by the object's name, so the grant applied to
 * nothing. `defineStack` refuses the same grant at build
 * (`collectPermissionGrantObjectErrors`, #18202).
 *
 * Pinned here, through `saveMetaItem`, `publishMetaItem` and
 * `publishPackageDrafts` (the restore doors are pinned in
 * `protocol.restore-doors-save-refusal-family.test.ts`):
 *  - the refusal: `422 INVALID_METADATA`, one finding per unknown object at
 *    `objects.<name>` naming it, nothing stored (save) and nothing promoted
 *    (publish of a draft stored before the rule; the batch aborts);
 *  - the per-item publish of a set draft whose object is still only a draft
 *    is refused: the set would go live granting on nothing;
 *  - controls, each saved, published and promoted: a registered object, a
 *    platform object (an RBAC link table), the `'*'` wildcard, an object
 *    stored in this environment, an object drafted in the same package and
 *    published in the same batch (promoted after the set), a re-save
 *    that keeps a grant the set already holds, and [#30255] a copy whose
 *    grants a set already holds (`inheritedGrantObjects`, the permission-set
 *    clone door's copy); a registry that cannot look an object up refuses
 *    nothing.
 *
 * Each refusal is asserted by its code, its status, its path and the first
 * sentence of its finding, spelled out here.
 *
 * Harness: the stateful `sys_metadata` double of
 * `protocol.unknown-datasource-refusal.test.ts`, kept local, with a registry
 * that answers `getObject` over a mutable set of registered objects.
 */
// Pays the lint root's first load at collection, never inside a clocked case.
import './lint-root-preload.testkit.js';
import { describe, expect, it, vi } from 'vitest';
import { assertEngineDeleteDispatch, assertEngineUpdateDispatch, assertEngineFindOnePredicate } from '@objectstack/metadata-core';
import { PackageScopedNameRefusedError, packageScopedRefusalMessage, type PackageScopedRefusalReason } from '@objectstack/core';
import { ObjectStackProtocolImplementation } from './protocol.js';
import { unknownGrantObjectSaveRefusal } from './protocol-save-door-refusals.js';
import { NO_PACKAGE_SCOPED_READS } from './no-package-scoped-reads.testkit.js';

interface Row {
    id: string;
    type: string;
    name: string;
    organization_id: string | null;
    package_id: string | null;
    state: string;
    metadata: string;
}

const PKG = 'app.grantprobe';

/** ADR-0048 overlay key — (type, name, org, state, package_id). */
const keyOf = (w: Record<string, unknown>) =>
    `${w.type}|${w.name}|${w.organization_id ?? '__env__'}|${w.state ?? 'active'}|${w.package_id ?? '__nopkg__'}`;

/** Top-level eq + `$or` + `$in` + explicit-NULL, the subset these paths emit. */
function matchesWhere(r: Row, where: Record<string, unknown>): boolean {
    for (const [k, v] of Object.entries(where)) {
        if (k === '$or') {
            if (!(v as Array<Record<string, unknown>>).some((c) => matchesWhere(r, c))) return false;
            continue;
        }
        if (v === undefined) continue;
        const actual = (r as unknown as Record<string, unknown>)[k];
        if (v !== null && typeof v === 'object' && Array.isArray((v as { $in?: unknown }).$in)) {
            if (!(v as { $in: unknown[] }).$in.includes(actual)) return false;
            continue;
        }
        if (v === null ? actual !== null && actual !== undefined : actual !== v) return false;
    }
    return true;
}

function makeSession(opts: { objects?: string[]; looksUpObjects?: boolean; packageScopedReads?: boolean } = {}) {
    const rows = new Map<string, Row>();
    const history: Array<Record<string, unknown>> = [];
    const objects = new Set(opts.objects ?? []);
    let nextId = 0;
    const findRow = (w: Record<string, unknown>): { key: string; row: Row } | null => {
        if (w.id !== undefined) {
            for (const [k, r] of rows) if (r.id === w.id) return { key: k, row: r };
            return null;
        }
        for (const [k, r] of rows) if (matchesWhere(r, w)) return { key: k, row: r };
        return null;
    };
    const registry: any = {
        ...(opts.packageScopedReads === false ? {} : NO_PACKAGE_SCOPED_READS),
        registerItem: () => {},
        registerObject: () => {},
        listItems: () => [],
        getItem: () => undefined,
        getAllObjects: () => [],
        // An installed authored base that declares no namespace.
        getPackage: (id: string) => (id === PKG ? { manifest: { id } } : undefined),
        getArtifactItem: () => undefined,
        isPackageDisabled: () => false,
    };
    if (opts.looksUpObjects !== false) {
        registry.getObject = (name: string) => (objects.has(name) ? { name } : undefined);
    }
    const engine: any = {
        async findOne(table: string, o: { where: Record<string, unknown> }) {
            assertEngineFindOnePredicate(table, o);
            if (table === 'sys_metadata_history') {
                return history.find((h) => Object.entries(o.where).every(([k, v]) => {
                    if (k.startsWith('$')) throw new Error(`history double: unsupported operator ${k}`);
                    return v === undefined || h[k] === v;
                })) ?? null;
            }
            if (table !== 'sys_metadata') return null;
            return findRow(o.where)?.row ?? null;
        },
        async find(table: string, o?: { where?: Record<string, unknown>; limit?: number }) {
            if (table !== 'sys_metadata') return [];
            // `check:objectql-double-limit` — the caller's bound, applied after the filter.
            const matched = Array.from(rows.values()).filter((r) => matchesWhere(r, o?.where ?? {}));
            return typeof o?.limit === 'number' ? matched.slice(0, o.limit) : matched;
        },
        async insert(table: string, data: Record<string, unknown>) {
            nextId += 1;
            if (table === 'sys_metadata_history') {
                history.push({ ...data, id: `h_${nextId}` });
                return { id: `h_${nextId}` };
            }
            if (table !== 'sys_metadata') return { id: 'side_effect_skip' };
            const row = { ...(data as unknown as Row), id: `r_${nextId}` };
            rows.set(keyOf(data), row);
            return { id: row.id };
        },
        async update(_t: string, data: Record<string, unknown>, o: { where: Record<string, unknown> }) {
            assertEngineUpdateDispatch(data, o);
            const found = findRow(o.where);
            if (!found) return { id: null };
            const merged = { ...found.row, ...(data as unknown as Row) };
            rows.delete(found.key);
            rows.set(keyOf(merged), merged);
            return { id: found.row.id };
        },
        async delete(_t: string, o: { where: Record<string, unknown> }) {
            assertEngineDeleteDispatch(o);
            const found = findRow(o.where);
            if (!found) return { deleted: 0 };
            rows.delete(found.key);
            return { deleted: 1 };
        },
        async transaction<T>(cb: (ctx: any, info: { owned: boolean }) => Promise<T>): Promise<T> {
            return cb(undefined, { owned: true });
        },
        async syncObjectSchema() { return true; },
        registry,
    };
    const protocol = new ObjectStackProtocolImplementation(engine, () => new Map()) as any;
    return { protocol, rows, objects };
}

const refusalOf = (run: Promise<unknown>) => run.then(() => null, (e: any) => e);

/** The stored rows of one item, as `state|package|grant keys`. */
const stored = (rows: Map<string, Row>, type: string, name: string) =>
    [...rows.values()]
        .filter((r) => r.type === type && r.name === name)
        .map((r) => `${r.state}|${r.package_id ?? '-'}|${Object.keys(JSON.parse(r.metadata).objects ?? {}).join(',')}`)
        .sort();

/** A schema-valid permission-set body granting read on each named object. */
const set = (name: string, objectNames: string[], extra: Record<string, unknown> = {}) => ({
    name,
    label: 'Grant probe',
    objects: Object.fromEntries(objectNames.map((o) => [o, { allowRead: true }])),
    ...extra,
});

/** A schema-valid object body. */
const object = (name: string) => ({
    name,
    label: 'Widget',
    sharingModel: 'private',
    fields: { name: { type: 'text', label: 'Name' } },
});

/** Plant a row as a row stored before the rule sits at rest. */
function plant(rows: Map<string, Row>, body: Record<string, unknown>, state: 'draft' | 'active', packageId: string | null = PKG) {
    const data = {
        type: 'permission', name: String(body.name), organization_id: null, package_id: packageId,
        state, metadata: JSON.stringify(body),
    };
    rows.set(keyOf(data), { ...data, id: `planted_${state}_${String(body.name)}` });
}

/**
 * The finding's first sentence, spelled out. [#29279] A draft's publish says
 * what it looked for there: a published object or an object draft of its
 * batch, not an object "saved here" (a draft of it may be saved here).
 */
const unknownFinding = (setName: string, objectName: string, door: 'save' | 'publish' = 'save') =>
    `Permission '${setName}' grants on object '${objectName}' which is not defined in objects: no package registers `
    + (door === 'publish'
        ? 'an object of that name, and no published object, or object draft of this batch, carries it'
        : 'an object of that name and none is saved here')
    + ', so the grant applies to nothing.';

const expectRefusal = (err: any, setName: string, objectNames: string[], door: 'save' | 'publish' = 'save') => {
    expect({ code: err?.code, status: err?.status }, String(err?.message)).toEqual({ code: 'INVALID_METADATA', status: 422 });
    expect(String(err.message).startsWith(`permission/${setName} failed spec validation: `), String(err.message)).toBe(true);
    expect(err.issues.map((i: any) => i.path)).toEqual(objectNames.map((o) => `objects.${o}`));
    for (const [index, objectName] of objectNames.entries()) {
        expect(err.issues[index].code).toBe('custom');
        expect(String(err.issues[index].message).startsWith(unknownFinding(setName, objectName, door)), err.issues[index].message).toBe(true);
    }
};

describe('[#28990] the permission-set save door — a grant on an object that does not exist', () => {
    it.each([
        ['a draft save into a package', { mode: 'draft', packageId: PKG }],
        ['a draft save naming no package', { mode: 'draft' }],
        ['a publish save', {}],
        ['a publish save under `force`', { force: true }],
    ])('%s is refused 422 at `objects.<name>`, naming it, and nothing is stored', async (_label, saveOpts) => {
        const { protocol, rows } = makeSession({ objects: ['qa_widget'] });

        const err = await refusalOf(protocol.saveMetaItem({
            type: 'permission', name: 'qa_probe', item: set('qa_probe', ['qa_widget', 'qa_no_such_object']), ...saveOpts,
        }));

        expectRefusal(err, 'qa_probe', ['qa_no_such_object']);
        expect(stored(rows, 'permission', 'qa_probe')).toEqual([]);
    });

    it('one finding per unknown object, in the order the set names them; a short name is not the object', async () => {
        const { protocol } = makeSession({ objects: ['crm_lead'] });

        const err = await refusalOf(protocol.saveMetaItem({
            type: 'permission', name: 'qa_probe', item: set('qa_probe', ['lead', 'crm_lead', 'qa_no_such_object']),
        }));

        expectRefusal(err, 'qa_probe', ['lead', 'qa_no_such_object']);
    });

    it('a draft save does not count an object draft that is gone by its publish: the per-item publish is refused', async () => {
        const { protocol, rows } = makeSession();
        // [#38174] a new item is saved into an installed writable package (ADR-0070 D1).
        await protocol.saveMetaItem({ type: 'object', name: 'qa_widget', item: object('qa_widget'), mode: 'draft', packageId: PKG });
        await protocol.saveMetaItem({ type: 'permission', name: 'qa_probe', item: set('qa_probe', ['qa_widget']), mode: 'draft', packageId: PKG });

        // The set alone goes live; its object stays a draft.
        const err = await refusalOf(protocol.publishMetaItem({ type: 'permission', name: 'qa_probe', packageId: PKG }));

        expectRefusal(err, 'qa_probe', ['qa_widget'], 'publish');
        expect(stored(rows, 'permission', 'qa_probe')).toEqual([`draft|${PKG}|qa_widget`]);
    });
});

describe('[#28990] the publish doors — a set draft stored before the rule', () => {
    it('publishMetaItem refuses it, and the draft stays a draft', async () => {
        const { protocol, rows } = makeSession();
        plant(rows, set('qa_probe', ['qa_no_such_object']), 'draft', null);

        const err = await refusalOf(protocol.publishMetaItem({ type: 'permission', name: 'qa_probe' }));

        expectRefusal(err, 'qa_probe', ['qa_no_such_object'], 'publish');
        expect(stored(rows, 'permission', 'qa_probe')).toEqual(['draft|-|qa_no_such_object']);
    });

    it('publishPackageDrafts answers `refused`, names it, and promotes nothing of the batch', async () => {
        const { protocol, rows } = makeSession({ objects: ['qa_widget'] });
        await protocol.saveMetaItem({ type: 'permission', name: 'qa_good', item: set('qa_good', ['qa_widget']), mode: 'draft', packageId: PKG });
        plant(rows, set('qa_probe', ['qa_no_such_object']), 'draft');

        const res = await protocol.publishPackageDrafts({ packageId: PKG });

        expect(res).toMatchObject({ outcome: 'refused', success: false, publishedCount: 0, published: [] });
        const causal = res.failed.find((f: any) => f.name === 'qa_probe');
        expect(causal, JSON.stringify(res.failed)).toMatchObject({ type: 'permission', code: 'INVALID_METADATA' });
        expect(JSON.stringify(causal)).toContain(unknownFinding('qa_probe', 'qa_no_such_object', 'publish'));
        // (The double's `transaction` does not roll back, so the sibling's
        // promotion is not read here: `publishedCount: 0` is the batch's word.)
        expect(stored(rows, 'permission', 'qa_probe')).toEqual([`draft|${PKG}|qa_no_such_object`]);
    });
});

describe('[#29279] the stored-metadata healing pass — a draft-only set stored before the rule', () => {
    it('`migrate-stored` rewrites it (a legacy key stripped), and its publish is still refused', async () => {
        const { protocol, rows } = makeSession();
        plant(rows, set('qa_probe', ['qa_no_such_object'], { managedBy: 'user' }), 'draft', null);

        const report = await protocol.migrateStoredMetadata({ apply: true, types: ['permission'] });

        const row = report.rows.find((r: any) => r.name === 'qa_probe');
        expect(row, JSON.stringify(row)).toMatchObject({ state: 'draft', outcome: 'rewritten' });
        const bodies = [...rows.values()].filter((r) => r.type === 'permission').map((r) => JSON.parse(r.metadata));
        expect(bodies).toHaveLength(1);
        expect(bodies[0]).not.toHaveProperty('managedBy');
        expect(stored(rows, 'permission', 'qa_probe')).toEqual(['draft|-|qa_no_such_object']);
        const err = await refusalOf(protocol.publishMetaItem({ type: 'permission', name: 'qa_probe' }));
        expectRefusal(err, 'qa_probe', ['qa_no_such_object'], 'publish');
    });

    it('an author re-saving the same draft is still refused', async () => {
        const { protocol, rows } = makeSession();
        plant(rows, set('qa_probe', ['qa_no_such_object'], { managedBy: 'user' }), 'draft', null);

        const err = await refusalOf(protocol.saveMetaItem({
            type: 'permission', name: 'qa_probe', item: set('qa_probe', ['qa_no_such_object']), mode: 'draft',
        }));

        expectRefusal(err, 'qa_probe', ['qa_no_such_object']);
    });
});

describe('[#28990] controls — a grant on an object that exists is not refused', () => {
    it.each([
        ['an object the registry registers', ['qa_widget']],
        ['a platform object (an RBAC link table)', ['sys_user_position']],
        ["the `'*'` wildcard", ['*']],
        ['no grant at all', []],
    ])('%s: saves as a draft, publishes, and saves live', async (_label, grants) => {
        const { protocol, rows } = makeSession({ objects: ['qa_widget', 'sys_user_position'] });
        await protocol.saveMetaItem({ type: 'permission', name: 'qa_ok', item: set('qa_ok', grants), mode: 'draft', packageId: PKG });
        const res = await protocol.publishPackageDrafts({ packageId: PKG });
        expect(res.outcome, JSON.stringify(res.failed)).toBe('published');
        // [#38174] a new item is saved into an installed writable package (ADR-0070 D1).
        expect((await protocol.saveMetaItem({ type: 'permission', name: 'qa_ok2', item: set('qa_ok2', grants), packageId: PKG })).success).toBe(true);
        expect(stored(rows, 'permission', 'qa_ok')).toEqual([`active|${PKG}|${grants.join(',')}`]);
    });

    it('an object stored in this environment that the registry has not registered', async () => {
        const { protocol, rows } = makeSession();
        // [#38174] A package-less create is refused (ADR-0070 D1): the object
        // stored in this environment is seeded as the store writes it, and the
        // set is saved into an installed writable package.
        const objectRow = {
            type: 'object', name: 'qa_widget', organization_id: null, package_id: null, state: 'active',
            metadata: JSON.stringify(object('qa_widget')),
        };
        rows.set(keyOf(objectRow), { ...objectRow, id: 'planted_object_qa_widget' });
        await protocol.saveMetaItem({ type: 'permission', name: 'qa_ok', item: set('qa_ok', ['qa_widget']), mode: 'draft', packageId: PKG });
        expect((await protocol.publishMetaItem({ type: 'permission', name: 'qa_ok', packageId: PKG })).success).toBe(true);
        expect(stored(rows, 'permission', 'qa_ok')).toEqual([`active|${PKG}|qa_widget`]);
    });

    it('an object drafted in the same package publishes with the set, even promoted after it', async () => {
        const { protocol, rows } = makeSession();
        await protocol.saveMetaItem({ type: 'object', name: 'qa_widget', item: object('qa_widget'), mode: 'draft', packageId: PKG });
        await protocol.saveMetaItem({ type: 'permission', name: 'qa_ok', item: set('qa_ok', ['qa_widget']), mode: 'draft', packageId: PKG });
        // Re-saving the object draft lists it after the set, so the batch
        // promotes the set first, while the object is a draft.
        await protocol.saveMetaItem({ type: 'object', name: 'qa_widget', item: { ...object('qa_widget'), label: 'Widget v2' }, mode: 'draft', packageId: PKG });
        const order = (await protocol.listDrafts({ packageId: PKG })).drafts.map((d: any) => `${d.type}/${d.name}`);
        expect(order).toEqual(['permission/qa_ok', 'object/qa_widget']);

        const res = await protocol.publishPackageDrafts({ packageId: PKG });

        expect(res, JSON.stringify(res.failed)).toMatchObject({ outcome: 'published', publishedCount: 2 });
        expect(stored(rows, 'permission', 'qa_ok')).toEqual([`active|${PKG}|qa_widget`]);
    });

    it('a re-save that keeps a grant the set already holds on an object gone since (a row stored before the rule)', async () => {
        const { protocol, rows } = makeSession({ objects: ['qa_widget'] });
        plant(rows, set('qa_old', ['qa_gone']), 'active', null);

        const result = await protocol.saveMetaItem({
            type: 'permission', name: 'qa_old', item: set('qa_old', ['qa_gone', 'qa_widget'], { label: 'Renamed' }),
        });

        expect(result.success).toBe(true);
        // …while adding another unknown object is this save's grant, and refused.
        const err = await refusalOf(protocol.saveMetaItem({
            type: 'permission', name: 'qa_old', item: set('qa_old', ['qa_gone', 'qa_typo']),
        }));
        expectRefusal(err, 'qa_old', ['qa_typo']);
    });

    it('[#30255] a copy that inherits a grant on an object not registered here (the clone door): saved; a grant the copy adds is still refused', async () => {
        const { protocol, rows } = makeSession({ objects: ['qa_widget'] });

        // [#38174] a new item is saved into an installed writable package (ADR-0070 D1).
        const result = await protocol.saveMetaItem({
            type: 'permission', name: 'qa_copy', item: set('qa_copy', ['qa_widget', 'qa_plugin_object']),
            inheritedGrantObjects: ['qa_widget', 'qa_plugin_object'], packageId: PKG,
        });

        expect(result.success).toBe(true);
        expect(stored(rows, 'permission', 'qa_copy')).toEqual([`active|${PKG}|qa_widget,qa_plugin_object`]);
        // …while an unknown object the copy does not inherit is this save's grant, and refused.
        const err = await refusalOf(protocol.saveMetaItem({
            type: 'permission', name: 'qa_copy2', item: set('qa_copy2', ['qa_plugin_object', 'qa_typo']),
            inheritedGrantObjects: ['qa_plugin_object'],
        }));
        expectRefusal(err, 'qa_copy2', ['qa_typo']);
        expect(stored(rows, 'permission', 'qa_copy2')).toEqual([]);
    });

    it('a registry that cannot look an object up refuses nothing', async () => {
        const { protocol, rows } = makeSession({ looksUpObjects: false });
        // [#38174] a new item is saved into an installed writable package (ADR-0070 D1).
        expect((await protocol.saveMetaItem({ type: 'permission', name: 'qa_probe', item: set('qa_probe', ['qa_no_such_object']), packageId: PKG })).success).toBe(true);
        expect(stored(rows, 'permission', 'qa_probe')).toEqual([`active|${PKG}|qa_no_such_object`]);
    });
});

/**
 * [#32162, ADR-0150 D3] The held-grants read — a grant the set already holds
 * is not this save's to answer for — reads the set of the package the write
 * lands in, through the exact qualifier: that package's own item, never
 * another holder's of the name. A refusal (the package holds no set of the
 * name while another package does, or a package-less save of a name two
 * packages hold) is NOTHING HELD: the leniency is skipped and every unknown
 * object is judged (fails closed).
 *
 * BASE (main c147fc23): the read named no package — `readMetaItem({ type:
 * 'permission', name })` — so a save from alpha of a name beta also holds was
 * judged against whichever set the by-name read served; with `permission` in
 * `PACKAGE_SCOPED_READ_TYPES` that read refuses a two-holder name, and the
 * refusal failed the save.
 *
 * The by-name read is a double with the protocol's answers at each address
 * (the real read's four forms are pinned in objectql's
 * `package-scoped-exact-qualifier.test.ts`); the doors' wiring of the landing
 * package is pinned through `saveMetaItem`, `publishMetaItem` and the restore
 * family below.
 */
describe('[#32162] the held-grants read is the landing package\'s own set', () => {
    const ALPHA = 'com.acme.alpha';
    const BETA = 'com.acme.beta';
    const GAMMA = 'com.acme.gamma';

    const refused = (reason: PackageScopedRefusalReason, callerPackageId: string | null, holders: string[]) => {
        const base = {
            status: 'refused' as const, reason, type: 'permission' as const, name: 'shared_set', callerPackageId,
            candidates: holders.map((packageId) => ({ kind: 'package' as const, packageId })),
        };
        return new PackageScopedNameRefusedError({ ...base, message: packageScopedRefusalMessage(base) });
    };

    /** The protocol's by-name read over `holders` (package → granted objects), as the exact qualifier answers it. */
    function hostOver(holders: Record<string, string[]>) {
        const reads: Array<string | undefined> = [];
        const ids = Object.keys(holders);
        const host = {
            engine: { registry: { getObject: () => undefined } },
            listDrafts: async () => ({ drafts: [] }),
            readMetaItem: async (req: { type: string; name: string; packageId?: string }) => {
                if (req.type !== 'permission') return undefined;
                reads.push(req.packageId);
                const own = req.packageId !== undefined ? holders[req.packageId] : undefined;
                if (req.packageId !== undefined) {
                    if (own) return { item: { name: req.name, objects: Object.fromEntries(own.map((o) => [o, { allowRead: true }])) } };
                    if (ids.length > 0) throw refused('not-held-by-qualifier', req.packageId, ids);
                    return undefined;
                }
                if (ids.length > 1) throw refused('ambiguous-in-environment', null, ids);
                const only = ids[0] !== undefined ? holders[ids[0]] : undefined;
                return only ? { item: { name: req.name, objects: Object.fromEntries(only.map((o) => [o, { allowRead: true }])) } } : undefined;
            },
        };
        return { host, reads };
    }

    const judge = (host: unknown, grants: string[], savingPackage?: string | null) =>
        unknownGrantObjectSaveRefusal.call(
            host as never, 'permission', set('shared_set', grants), 'shared_set',
            undefined, undefined, 'save', undefined, savingPackage,
        );

    it('two holders, saved from alpha: alpha\'s held grant is exempt, beta\'s is judged (BASE: the read refused, failing the save)', async () => {
        const { host, reads } = hostOver({ [ALPHA]: ['qa_alpha_gone'], [BETA]: ['qa_beta_gone'] });
        expect(await judge(host, ['qa_alpha_gone'], ALPHA)).toBeUndefined();
        expectRefusal(await judge(host, ['qa_beta_gone'], ALPHA), 'shared_set', ['qa_beta_gone']);
        expect(reads).toEqual([ALPHA, ALPHA]);
    });

    it('two holders, saved from beta: beta\'s own grants, never alpha\'s', async () => {
        const { host } = hostOver({ [ALPHA]: ['qa_alpha_gone'], [BETA]: ['qa_beta_gone'] });
        expect(await judge(host, ['qa_beta_gone'], BETA)).toBeUndefined();
        expectRefusal(await judge(host, ['qa_alpha_gone'], BETA), 'shared_set', ['qa_alpha_gone']);
    });

    it('a refusal reads as nothing held: a package holding no set of the name (fails closed)', async () => {
        const { host } = hostOver({ [ALPHA]: ['qa_alpha_gone'], [BETA]: ['qa_beta_gone'] });
        expectRefusal(await judge(host, ['qa_alpha_gone', 'qa_beta_gone'], GAMMA), 'shared_set', ['qa_alpha_gone', 'qa_beta_gone']);
    });

    it('a refusal reads as nothing held: a package-less save of a two-holder name (fails closed)', async () => {
        const { host, reads } = hostOver({ [ALPHA]: ['qa_alpha_gone'], [BETA]: ['qa_beta_gone'] });
        expectRefusal(await judge(host, ['qa_alpha_gone'], null), 'shared_set', ['qa_alpha_gone']);
        expect(reads).toEqual([undefined]);
    });

    it('CONTROL one holder: its save keeps its held grant, read at its package or with none, as before', async () => {
        const { host } = hostOver({ [ALPHA]: ['qa_alpha_gone'] });
        expect(await judge(host, ['qa_alpha_gone'], ALPHA)).toBeUndefined();
        expect(await judge(host, ['qa_alpha_gone'], null)).toBeUndefined();
        expect(await judge(host, ['qa_alpha_gone'])).toBeUndefined();
        expectRefusal(await judge(host, ['qa_never_held'], ALPHA), 'shared_set', ['qa_never_held']);
    });

    it('an error that is not a refusal is not read as nothing held', async () => {
        // Only the held-grants read fails: the object read before it answers nothing.
        const host = {
            ...hostOver({}).host,
            readMetaItem: async (req: { type: string }) => {
                if (req.type === 'permission') throw new Error('store down');
                return undefined;
            },
        };
        await expect(judge(host, ['qa_gone'], ALPHA)).rejects.toThrow('store down');
    });

    // [#32162 x #32076] On a registry without the package-scoped reads the
    // exact qualifier needs, the qualified held-grants read is #32076's
    // fail-closed `501 NOT_IMPLEMENTED` — a declared refusal, not the D3
    // refusal read as nothing held — so the save fails 501 rather than being
    // judged without its own held grants. Every in-repo composition mounts the
    // protocol on ObjectQL's `SchemaRegistry`, which carries the reads.
    it('a registry without the package-scoped reads: the held-grants read naming the landing package fails the save 501, never read as nothing held', async () => {
        const { protocol } = makeSession({ packageScopedReads: false });
        const err = await refusalOf(protocol.unknownGrantObjectSaveRefusal(
            'permission', set('qa_set', ['qa_gone']), 'qa_set', undefined, undefined, 'save', undefined, PKG,
        ));
        expect([err?.code, err?.status, err?.refusal]).toEqual(['NOT_IMPLEMENTED', 501, true]);

        // CONTROL: the same registry with the reads judges the grant (422).
        const control = makeSession();
        expectRefusal(await control.protocol.unknownGrantObjectSaveRefusal(
            'permission', set('qa_set', ['qa_gone']), 'qa_set', undefined, undefined, 'save', undefined, PKG,
        ), 'qa_set', ['qa_gone']);
    });

    it('the doors hand the landing package: a save naming it, a draft publish into it, a restore bound to it', async () => {
        const { protocol, rows } = makeSession({ objects: ['qa_widget'] });
        // [#38174] A package-less create is refused (ADR-0070 D1): the
        // environment's set is seeded loose, and its package-less save runs in place.
        plant(rows, set('qa_env', ['qa_widget']), 'active', null);
        const spy = vi.spyOn(protocol, 'unknownGrantObjectSaveRefusal');
        const landing = () => spy.mock.calls[spy.mock.calls.length - 1]?.[7];
        await protocol.saveMetaItem({ type: 'permission', name: 'qa_ok', item: set('qa_ok', ['qa_widget']), mode: 'draft', packageId: PKG });
        expect(landing()).toBe(PKG);
        await protocol.publishMetaItem({ type: 'permission', name: 'qa_ok', packageId: PKG });
        expect(landing()).toBe(PKG);
        await protocol.saveMetaItem({ type: 'permission', name: 'qa_env', item: set('qa_env', ['qa_widget']) });
        expect(landing()).toBeNull();
        await protocol.refuseRestoredBodyTheSaveDoorRefuses('permission', 'qa_ok', set('qa_ok', ['qa_widget']), PKG, 'history');
        expect(landing()).toBe(PKG);
    });
});
