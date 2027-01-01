// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0150 D3] A request that names NO package is never told the id of a
 * disabled package, in a refusal's message or in its fields, on a real engine
 * and registry over an in-memory store. Text and fields only: each case pins
 * the status and the code beside the names, and the same arrangement with the
 * package enabled still names it. A request that names the package keeps its id.
 *
 * The customization package of a disabled package (`<base>.custom`) is not
 * named either where the disabled package holds the name; where it does not,
 * the `.custom` package is a holder like any other, and is named.
 *
 * FROM (`main` 20b70f44): each refusal below named the disabled package.
 *
 * [#46255] The history and the diff naming no package are no refusal beside one
 * enabled holder's row: they answer for it. FROM (`main` edbb3a9f): `409`.
 * The cases marked CONTROL there hold what each answered on that `main`.
 */

import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SysMetadataAuditObject, SysMetadataCommitObject, SysMetadataHistoryObject, SysMetadataObject } from '@objectstack/metadata-core';
import { ObjectQL } from './engine.js';

const OFF = 'com.acme.off';
const ON = 'com.acme.on';
/** The customization package paired with {@link OFF}; never disabled itself. */
const PAIR = `${OFF}.custom`;
/** The customization package paired with {@link ON}. */
const ON_PAIR = `${ON}.custom`;
/** An enabled package that depends on {@link ON}. */
const ADDON = 'com.acme.addon';
const NAME = 'acmeoff_thing';

/** In-memory driver, copied from `environment-overlay-five-types.test.ts`; equality-only WHERE. */
function makeMemoryDriver(stores: Map<string, Map<string, Record<string, unknown>>>) {
    const storeFor = (obj: string) => {
        let s = stores.get(obj);
        if (!s) { s = new Map(); stores.set(obj, s); }
        return s;
    };
    // `$and` / `$or` are conjoined WITH their sibling keys, the way a real
    // driver ANDs them.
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
            // [#24371] The by-name read's both-spellings `type: { $in: [...] }`.
            if (v && typeof v === 'object' && Array.isArray((v as any).$in)) {
                if (!(v as any).$in.includes(rowVal === undefined ? null : rowVal)) return false;
                continue;
            }
            const expected = (v && typeof v === 'object' && '$eq' in (v as any)) ? (v as any).$eq : v;
            const a = rowVal === undefined ? null : rowVal;
            const b = expected === undefined ? null : expected;
            if (a !== b) return false;
        }
        return true;
    };
    const driver: any = {
        name: 'memory', version: '0.0.0', supports: {} as any,
        async connect() {}, async disconnect() {}, async checkHealth() { return true; },
        async execute() { return null; },
        async find(object: string, ast: any) {
            const rows = Array.from(storeFor(object).values()).filter((r) => matchesWhere(r, ast?.where));
            // The caller's bound, after the filter, by presence (`check:objectql-double-limit`).
            return typeof ast?.limit === 'number' ? rows.slice(0, ast.limit) : rows;
        },
        async findOne(object: string, ast: any) {
            for (const r of storeFor(object).values()) if (matchesWhere(r, ast?.where)) return r;
            return null;
        },
        async create(object: string, data: Record<string, unknown>) {
            // Unique across boots: a restart is a new driver over the same stores.
            const id = (data.id as string) ?? `r_${randomUUID()}`;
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
        async delete(object: string, id: string) { return storeFor(object).delete(id); },
        async count(object: string, ast: any) { return (await this.find(object, ast)).length; },
        async bulkCreate(object: string, rows: Record<string, unknown>[]) {
            return Promise.all(rows.map((r) => this.create(object, r)));
        },
        async bulkUpdate() { return []; }, async bulkDelete() {},
        async beginTransaction() { return { commit: async () => {}, rollback: async () => {} }; },
        async commit() {}, async rollback() {},
    };
    return driver;
}

type Row = Record<string, unknown>;

const BODIES: Record<string, (label: string) => Row> = {
    app: (label) => ({ name: NAME, label }),
    page: (label) => ({ name: NAME, label, type: 'app', regions: [] }),
    doc: (label) => ({ name: NAME, label, content: label }),
    form: (label) => ({ name: NAME, label, object: 'acmeoff_task', type: 'simple', sections: [{ label: 'S', fields: [{ field: 'name' }] }] }),
    view: (label) => ({ name: NAME, label, object: 'acmeoff_task', viewKind: 'list', columns: [{ field: 'name', label: 'Name' }] }),
    action: (label) => ({ name: NAME, label, objectName: 'acmeoff_task', type: 'url', target: 'https://example.com' }),
    position: (label) => ({ name: NAME, label }),
    capability: (label) => ({ name: NAME, label, scope: 'org' }),
    dashboard: (label) => ({ name: NAME, label, widgets: [] }),
    email_template: (label) => ({ name: NAME, label, locale: 'en-US', subject: label, bodyHtml: '<p>x</p>' }),
    object: (label) => ({ name: NAME, label, fields: { name: { type: 'text', label: 'Name' } } }),
    object_extension: (label) => ({ name: 'acmeoff_task', extend: 'acmeoff_task', label, fields: {} }),
};
const nameOf = (type: string) => String(BODIES[type]('x').name);

type Seed = readonly [label: string, state: 'active' | 'draft', packageId: string | null, extra?: Row];
const manifestKeyOf = (type: string) => (type === 'capability' ? 'capabilities' : type === 'view' ? 'viewItems' : `${type}s`);

interface Arrangement {
    readonly type: string;
    readonly seeds?: readonly Seed[];
    /** The packages that ship the name in code. */
    readonly ships?: readonly string[];
    /** The package that ships an object `acmeoff_order` carrying the name as one of its `actions`. */
    readonly shipsInside?: string;
    /** The history versions stored, each recorded for a package. */
    readonly versions?: ReadonlyArray<readonly [version: number, packageId: string | null]>;
    /** What the request's body carries beside {@link BODIES}'. */
    readonly body?: Row;
}

/** Rows stored first, then a boot that hydrates them, then the disable of {@link OFF} (`disabled`). */
async function arrange({ type, seeds = [], ships = [], shipsInside, versions = [], body = {} }: Arrangement, disabled: boolean) {
    const name = nameOf(type);
    const rows = new Map<string, Row>(seeds.map(([label, state, packageId, extra]) => [label, {
        id: label, type, name, state, package_id: packageId, bundle_member: null, version: 1,
        metadata: JSON.stringify({ ...BODIES[type](label), ...extra }), checksum: `sha-${label}`, organization_id: null, environment_id: null,
    }]));
    const history = new Map<string, Row>(versions.map(([version, packageId]) => [`h${version}`, {
        id: `h${version}`, type, name, version, package_id: packageId, operation_type: 'update', event_seq: version,
        metadata: JSON.stringify(BODIES[type](`v${version}`)), checksum: `sha-v${version}`, organization_id: null, environment_id: null,
    }]));
    const engine = new ObjectQL();
    engine.registerDriver(makeMemoryDriver(new Map([['sys_metadata', rows], ['sys_metadata_history', history]])), true);
    await engine.init();
    for (const o of [SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject, SysMetadataCommitObject]) {
        engine.registry.registerObject(o as any, 'test-package');
    }
    for (const object of ['acmeoff_task', 'acmeoff_invoice']) {
        engine.registry.registerObject({ name: object, label: object, fields: { name: { type: 'text', label: 'Name' } } } as any, 'test-package');
    }
    for (const [id, namespace] of [[OFF, 'acmeoff'], [ON, 'acmeon']]) {
        const manifest = { id, name: namespace, version: '1.0.0', namespace, type: 'app', dependencies: { 'test-package': '^1.0.0' } };
        if (shipsInside === id) {
            const order = { name: 'acmeoff_order', label: 'Order', fields: { name: { type: 'text', label: 'Name' } } };
            engine.registerApp({ ...manifest, objects: [{ ...order, actions: [{ ...BODIES.action('inside'), objectName: order.name }] }] } as any);
        } else if (ships.includes(id)) engine.registerApp({ ...manifest, [manifestKeyOf(type)]: [BODIES[type]('shipped')] });
        else engine.registry.installPackage(manifest as any, 'authored');
    }
    if (seeds.some(([, , packageId]) => packageId === PAIR)) {
        engine.registry.installPackage({ id: PAIR, name: 'acmeoff_custom', version: '1.0.0', type: 'app', dependencies: { [OFF]: '^1.0.0', 'test-package': '^1.0.0' } } as any, 'authored');
    }
    if (ships.includes(ADDON)) {
        engine.registerApp({ id: ADDON, name: 'acmeaddon', version: '1.0.0', namespace: 'acmeaddon', type: 'app', dependencies: { 'test-package': '^1.0.0' }, [manifestKeyOf(type)]: [BODIES[type]('shipped')] } as any);
    }
    for (const id of [ON_PAIR, ADDON]) {
        if (!ships.includes(id) && seeds.some(([, , packageId]) => packageId === id)) {
            engine.registry.installPackage({ id, name: id, version: '1.0.0', type: 'app', dependencies: { [ON]: '^1.0.0', 'test-package': '^1.0.0' } } as any, 'authored');
        }
    }
    const protocol = new ObjectStackProtocolImplementation(engine, () => new Map(), 'env_prod') as any;
    await protocol.loadMetaFromDb();
    if (disabled) engine.registry.disablePackage(OFF);
    const at = { type, name };
    const item = { ...BODIES[type]('new'), ...body };
    const of = (packageId?: string) => (packageId ? { packageId } : {});
    const doors: Record<string, (packageId?: string) => Promise<unknown>> = {
        save: (id) => protocol.saveMetaItem({ ...at, item, ...of(id) }),
        'draft save': (id) => protocol.saveMetaItem({ ...at, item, mode: 'draft', ...of(id) }),
        publish: (id) => protocol.publishMetaItem({ ...at, ...of(id) }),
        discard: (id) => protocol.deleteMetaItem({ ...at, state: 'draft', ...of(id) }),
        delete: (id) => protocol.deleteMetaItem({ ...at, ...of(id) }),
        'table drop': (id) => protocol.deleteMetaItem({ ...at, dropStorage: true, ...of(id) }),
        rollback: (id) => protocol.rollbackMetaItem({ ...at, toVersion: 1, ...of(id) }),
        history: (id) => protocol.historyMetaItem({ ...at, ...of(id) }),
        diff: (id) => protocol.diffMetaItem({ ...at, ...of(id) }),
        read: (id) => protocol.getMetaItem({ ...at, ...of(id) }),
        'diff of version 1': (id) => protocol.diffMetaItem({ ...at, toVersion: 1, ...of(id) }),
    };
    return doors;
}

interface Refusal { status?: number; code?: string; message: string; packageId?: string }

/** The refusal of `door`, and all of it as text: the message and every field. */
async function refusalOf(arrangement: Arrangement, door: string, disabled = true, packageId?: string): Promise<{ error: Refusal; text: string }> {
    const doors = await arrange(arrangement, disabled);
    const error: Refusal = await doors[door](packageId).then(
        (answer) => { throw new Error(`expected a refusal, answered ${JSON.stringify(answer)}`); },
        (refusal) => refusal,
    );
    return { error, text: `${error.message} ${JSON.stringify({ ...error })}` };
}

const liveOff: Seed = ['liveOff', 'active', OFF];
const liveOn: Seed = ['liveOn', 'active', ON];
const livePair: Seed = ['livePair', 'active', PAIR];
const liveAddon: Seed = ['liveAddon', 'active', ADDON];
const env: Seed = ['env', 'active', null];
const draftOff: Seed = ['draftOff', 'draft', OFF];
const draftOn: Seed = ['draftOn', 'draft', ON];
const draftPair: Seed = ['draftPair', 'draft', PAIR];

/**
 * The refusal with the package disabled names it nowhere, and with it enabled
 * names it as before, under one status and code. `says`: what the sentence
 * holds in its place; `answer`: the one a case answers with the package enabled, where another.
 */
async function hides(
    arrangement: Arrangement, door: string, status: number, code: string, says: readonly string[],
    enabled: { status: number; code: string } | null = { status, code },
): Promise<Refusal> {
    const { error, text } = await refusalOf(arrangement, door);
    expect(error, text).toMatchObject({ status, code });
    expect(text).not.toContain(OFF);
    for (const words of says) expect(error.message).toContain(words);
    // A 4xx message crosses the REST door cut at 500 characters.
    expect(error.message.length).toBeLessThanOrEqual(500);
    if (enabled !== null) {
        const control = await refusalOf(arrangement, door, false);
        expect(control.error, control.text).toMatchObject(enabled);
        expect(control.text).toContain(OFF);
    }
    return error;
}
const ENABLE = 'PATCH /api/v1/packages/:id/enable';
const FIND = 'GET /api/v1/packages shows which packages are disabled';

describe('a save of an item a disabled package ships', () => {
    it.each(['doc', 'form', 'app', 'page', 'action'])('%s: 403 prescribes the enable, not an override of a package that is off', async (type) => {
        for (const door of ['save', 'draft save']) {
            await hides({ type, ships: [OFF] }, door, 403, 'NOT_OVERRIDABLE', ['ships in a disabled package', ENABLE]);
        }
    });

    it.each(['doc', 'form', 'app', 'page'])('%s: where an enabled package ships it too, the override of that one is prescribed', async (type) => {
        for (const door of ['save', 'draft save']) {
            const error = await hides({ type, ships: [OFF, ON] }, door, 403, 'NOT_OVERRIDABLE', [`declare an override from '${ON}.custom'`, `package: '${ON}'`], null);
            expect(error.message).not.toContain('disabled');
        }
    });

    it('page: where an enabled package has its own item of the name, that package is named, and the save naming it succeeds', async () => {
        const arrangement: Arrangement = { type: 'page', ships: [OFF], seeds: [liveOn] };
        await hides(arrangement, 'save', 403, 'NOT_OVERRIDABLE', [`add ?package=${ON}`, 'ships in a disabled package']);
        expect(await (await arrange(arrangement, true)).save(ON)).toMatchObject({ success: true });
    });

    it('CONTROL: a save that names the package is answered about it', async () => {
        const { error, text } = await refusalOf({ type: 'doc', ships: [OFF] }, 'save', true, OFF);
        expect(error).toMatchObject({ status: 403, code: 'ITEM_LOCKED', packageId: OFF });
        expect(text).toContain(`package '${OFF}'`);
    });
});

describe('a write of a dashboard or a view a disabled package ships, closed to a request that names no package', () => {
    it.each(['dashboard', 'view'])('%s: 403 prescribes the enable and names neither the package nor its pair', async (type) => {
        for (const door of ['save', 'draft save', 'delete']) {
            await hides({ type, ships: [OFF] }, door, 403, 'NOT_OVERRIDABLE', ['ships in a disabled package', ENABLE, 'still closed']);
        }
    });

    it('dashboard: the rollback of a row bound to the disabled package', async () => {
        await hides({ type: 'dashboard', ships: [OFF], seeds: [liveOff], versions: [[1, OFF]] }, 'rollback', 403, 'NOT_OVERRIDABLE',
            ['ships in a disabled package', ENABLE, 'this rollback is still closed']);
    });
});

describe('an override held in the customization package of a disabled package', () => {
    it.each(['action', 'doc', 'form', 'view'])('%s: the publish of one that declares nothing names neither package', async (type) => {
        await hides({ type, ships: [OFF], seeds: [draftPair] }, 'publish', 403, 'NOT_OVERRIDABLE',
            [`Enable the disabled package that ships ${type} '${NAME}' first`, 'the customization package of a disabled package']);
    });

    it('view: the save and the draft save that would write one name neither package', async () => {
        for (const door of ['save', 'draft save']) {
            await hides({ type: 'view', ships: [OFF], seeds: [livePair] }, door, 403, 'NOT_OVERRIDABLE',
                [`Enable the disabled package that ships view '${NAME}' first`, 'the customization package of a disabled package']);
        }
    });

    it('doc: the publish of one that names an item the package does not ship', async () => {
        const declares = { overrides: { package: OFF, basedOn: '1.0.0' } };
        await hides({ type: 'doc', seeds: [liveOff, ['draftPair', 'draft', PAIR, declares]] }, 'publish', 404, 'NO_DRAFT', [FIND]);
        await hides({ type: 'doc', ships: [OFF], seeds: [['draftPair', 'draft', PAIR, { overrides: { package: ON, basedOn: '1.0.0' } }]] },
            'publish', 403, 'NOT_OVERRIDABLE', [ENABLE, 'the customization package of a disabled package', 'Remove `overrides`']);
    });

    it('doc: the rollback to a version that declares nothing', async () => {
        const declares = { overrides: { package: OFF, basedOn: '1.0.0' } };
        await hides({ type: 'doc', ships: [OFF], seeds: [['livePair', 'active', PAIR, declares]], versions: [[1, PAIR]] },
            'rollback', 403, 'NOT_OVERRIDABLE', ['Enable the disabled package that ships doc']);
    });
});

describe('the publish of a disabled package\'s draft of an item it ships', () => {
    it.each(['action', 'doc', 'form', 'position'])('%s: 403 ITEM_LOCKED carries no package, and prescribes the enable first', async (type) => {
        const error = await hides({ type, ships: [OFF], seeds: [draftOff] }, 'publish', 403, 'ITEM_LOCKED', ['in a disabled package', ENABLE]);
        expect(error).toMatchObject({ lockSource: 'package', docs: 'docs/adr/0010-metadata-protection-model.md' });
        expect(error).not.toHaveProperty('packageId');
    });

    it('capability: with no change it takes at runtime, no enable is prescribed', async () => {
        const error = await hides({ type: 'capability', ships: [OFF], seeds: [draftOff] }, 'publish', 403, 'ITEM_LOCKED', ['in a disabled package', 'Edit the source artifact']);
        expect(error.message).not.toContain(ENABLE);
    });

    it('CONTROL: a publish that names the package is answered about it', async () => {
        const { error } = await refusalOf({ type: 'doc', ships: [OFF], seeds: [draftOff] }, 'publish', true, OFF);
        expect(error).toMatchObject({ status: 403, code: 'ITEM_LOCKED', packageId: OFF });
    });
});

describe('the publish that finds no draft at the address', () => {
    it.each(['app', 'view', 'position', 'doc', 'dashboard'])('%s: 404 names neither the disabled package nor its pair', async (type) => {
        await hides({ type, seeds: [liveOff, draftPair] }, 'publish', 404, 'NO_DRAFT',
            ['bound to a disabled package', 'its draft bound to the customization package of a disabled package remains', FIND]);
    });

    it('the enabled package whose draft remains is named', async () => {
        await hides({ type: 'app', seeds: [liveOff, draftOn] }, 'publish', 404, 'NO_DRAFT', ['bound to a disabled package', `its draft bound to package '${ON}' remains`]);
    });
});

describe('two packages\' rows of the name, and none is picked', () => {
    it.each(['view', 'doc', 'position', 'action'])('%s: the disabled package and its pair are counted, not named', async (type) => {
        for (const door of ['delete', 'discard', 'publish', 'draft save']) {
            await hides({ type, seeds: [liveOff, livePair] }, door, 409, 'RESOURCE_CONFLICT',
                ['belongs to 2 packages (a disabled package and the customization package of a disabled package)', FIND]);
        }
    });

    it('doc: an enabled package beside the pair is named', async () => {
        await hides({ type: 'doc', ships: [OFF], seeds: [draftPair, draftOn] }, 'publish', 409, 'RESOURCE_CONFLICT',
            [`belongs to 2 packages ('${ON}' and the customization package of a disabled package)`]);
    });

    it('CONTROL: the pair of a disabled package that does not hold the name is a holder like any other', async () => {
        const { error } = await refusalOf({ type: 'doc', seeds: [draftPair, draftOn] }, 'publish');
        expect(error).toMatchObject({ status: 409, code: 'RESOURCE_CONFLICT' });
        expect(error.message).toContain(`('${PAIR}', '${ON}')`);
    });
});

describe('an action on an object no package binds, over the one row of no package', () => {
    it.each(['save', 'draft save'])('%s: 409 does not say whose customization is in the slot', async (door) => {
        await hides({ type: 'action', seeds: [liveOff, env], body: { objectName: 'acmeoff_invoice' } }, door, 409, 'RESOURCE_CONFLICT',
            ['is the customization of a disabled package', `enable that package first (${ENABLE}) and save it on object 'acmeoff_task'`]);
    });
});

describe('the rollback of a name two packages hold', () => {
    it.each(['app', 'view', 'action', 'doc', 'form', 'position', 'dashboard'])('%s: 409 counts the disabled package and names the enabled one', async (type) => {
        const error = await hides({ type, seeds: [liveOff, liveOn], versions: [[1, OFF]] }, 'rollback', 409, 'RESOURCE_CONFLICT',
            ['is held by 2 packages', `package "${ON}"; a disabled package`, FIND]);
        expect(error).toMatchObject({ refusal: { candidates: [{ kind: 'package', packageId: ON }] } });
    });

    it('doc: only the disabled package and its pair hold it', async () => {
        const error = await hides({ type: 'doc', seeds: [liveOff, livePair], versions: [[1, OFF]] }, 'rollback', 409, 'RESOURCE_CONFLICT', ['is held by 2 packages']);
        expect(error).toMatchObject({ refusal: { candidates: [] } });
    });

    it('doc: a version the disabled package wrote is not the enabled holder\'s, and the 404 does not say whose it is', async () => {
        await hides({ type: 'doc', seeds: [liveOn], versions: [[1, OFF]] }, 'rollback', 404, 'VERSION_NOT_FOUND',
            [`of package '${ON}': that version belongs to a disabled package`]);
    });

    it('CONTROL: a rollback that names a package is answered about it, and names both', async () => {
        const seeds = [liveOff, liveOn];
        const { error, text } = await refusalOf({ type: 'doc', seeds, versions: [[1, OFF]] }, 'rollback', true, 'com.acme.none');
        expect(error).toMatchObject({ status: 409 });
        expect(text).toContain(OFF);
    });
});

describe('the history and the diff of a name two packages hold', () => {
    it.each(['app', 'view', 'action', 'doc', 'form', 'position', 'dashboard'])('%s: with both enabled, 409 names both', async (type) => {
        for (const door of ['history', 'diff']) {
            const { error } = await refusalOf({ type, seeds: [liveOff, liveOn], versions: [[1, OFF]] }, door, false);
            expect(error, door).toMatchObject({
                status: 409, code: 'RESOURCE_CONFLICT',
                refusal: { candidates: [{ kind: 'package', packageId: OFF }, { kind: 'package', packageId: ON }] },
            });
        }
    });

    it.each(['app', 'dashboard', 'doc'])('%s: beside two enabled holders, 409 counts the disabled package and names the enabled ones', async (type) => {
        for (const door of ['history', 'diff']) {
            const rows = await hides({ type, seeds: [liveOff, liveOn, liveAddon], versions: [[1, OFF]] }, door, 409, 'RESOURCE_CONFLICT',
                ['is held by 3 packages', ON, ADDON, 'a disabled package', FIND]);
            expect(rows, door).toMatchObject({ refusal: { candidates: [{ packageId: ADDON }, { packageId: ON }] } });
            // One of the two enabled ones only ships the item in code.
            await hides({ type, ships: [ON], seeds: [liveOff, liveAddon], versions: [[1, OFF]] }, door, 409, 'RESOURCE_CONFLICT',
                ['is held by 2 packages', ADDON, 'a disabled package', FIND]);
        }
    });

    it('dashboard: the enabled package\'s row beside the row of no package stays refused, as without the disabled package', async () => {
        for (const door of ['history', 'diff']) {
            await hides({ type: 'dashboard', seeds: [liveOff, liveOn, env], versions: [[1, OFF]] }, door, 409, 'RESOURCE_CONFLICT', ['is held by 3 holders', 'a disabled package']);
        }
    });

    it('doc: only the disabled package and its pair hold it', async () => {
        const arrangement: Arrangement = { type: 'doc', seeds: [liveOff, livePair], versions: [[1, OFF]] };
        const error = await hides(arrangement, 'diff', 409, 'RESOURCE_CONFLICT', ['is held by 2 packages']);
        expect(error).toMatchObject({ refusal: { candidates: [] } });
    });

    it('doc: the diff of a version the disabled package wrote does not say whose it is', async () => {
        await hides({ type: 'doc', seeds: [liveOn], versions: [[1, OFF]] }, 'diff of version 1', 404, 'VERSION_NOT_FOUND',
            [`of package '${ON}': that version belongs to a disabled package`]);
    });

    it('CONTROL: a history and a diff that name a package are answered about it, and name both', async () => {
        for (const door of ['history', 'diff']) {
            const { error, text } = await refusalOf({ type: 'doc', seeds: [liveOff, liveOn], versions: [[1, OFF]] }, door, true, 'com.acme.none');
            expect(error, door).toMatchObject({ status: 409 });
            expect(text, door).toContain(OFF);
            expect(text, door).toContain(ON);
        }
    });
});

describe('[#46255] the history and the diff naming no package answer for the one enabled holder beside a disabled package', () => {
    const versions: Arrangement['versions'] = [[1, ON], [2, OFF], [3, ON], [4, null]];
    const listed = (answer: unknown): unknown[] => (answer as { events: Row[] }).events.map((event) => event.version);

    it.each(['app', 'view', 'action', 'doc', 'form', 'position', 'dashboard'])('%s: each answers as it does naming that package, with its versions alone', async (type) => {
        const doors = await arrange({ type, seeds: [liveOff, liveOn], versions }, true);
        expect(await doors.read()).toMatchObject({ item: { label: 'liveOn' } });
        expect(listed(await doors.history())).toEqual([1, 3]);
        for (const door of ['history', 'diff', 'diff of version 1']) {
            const bare = await doors[door]();
            expect(bare, door).toEqual(await doors[door](ON));
            expect(JSON.stringify(bare), door).not.toContain(OFF);
        }
        // The `to` side is the enabled package's row, not the disabled one's.
        expect(JSON.stringify(await doors.diff())).toContain('liveOn');
    });

    it('doc: a version the disabled package wrote is refused, and the 404 does not say whose it is', async () => {
        const { error, text } = await refusalOf({ type: 'doc', seeds: [liveOff, liveOn], versions: [[1, OFF], [2, ON]] }, 'diff of version 1');
        expect(error).toMatchObject({ status: 404, code: 'VERSION_NOT_FOUND' });
        expect(text).toContain('belongs to a disabled package');
        expect(text).not.toContain(OFF);
    });

    it('doc: shipped in code by the enabled package, beside the rows of a disabled package and its pair: an empty log', async () => {
        const doors = await arrange({ type: 'doc', ships: [ON], seeds: [liveOff, livePair], versions: [[1, OFF], [2, PAIR]] }, true);
        expect(await doors.read()).toMatchObject({ item: { label: 'shipped' } });
        expect(await doors.history()).toEqual({ events: [] });
        expect(await doors.diff()).toMatchObject({ fromVersion: null, toVersion: null, added: [], removed: [], changed: [] });
    });

    it.each(['app', 'dashboard', 'doc'])('CONTROL: %s, the disabled package\'s row is the only one stored, and one or two enabled packages ship the item: answered as before, by that row', async (type) => {
        const stored = { type, seeds: [liveOff], versions: [[1, OFF], [2, OFF]] } satisfies Arrangement;
        for (const ships of [[ON], [ON, ADDON]]) {
            const doors = await arrange({ ...stored, ships }, true);
            expect(listed(await doors.history()), String(ships)).toEqual([1, 2]);
            expect(JSON.stringify(await doors.diff()), String(ships)).toContain('liveOff');
            expect(await doors['diff of version 1'](), String(ships)).toMatchObject({ toVersion: 1 });
        }
    });

    it('CONTROL: action, shipped by the enabled package on another object than the only row\'s: answered as before, by that row', async () => {
        const elsewhere: Seed = ['elsewhere', 'active', OFF, { objectName: 'acmeoff_invoice' }];
        const doors = await arrange({ type: 'action', ships: [ON], seeds: [elsewhere], versions: [[1, OFF]] }, true);
        expect(listed(await doors.history())).toEqual([1]);
        expect(JSON.stringify(await doors.diff())).toContain('elsewhere');
    });

    it('CONTROL: doc, the disabled package stores no published row: the sole slot\'s history lists the whole log, as before', async () => {
        for (const seeds of [[liveOn], [liveOn, draftOff]]) {
            const doors = await arrange({ type: 'doc', seeds, versions }, true);
            expect(listed(await doors.history()), String(seeds.length)).toEqual([1, 2, 3, 4]);
        }
    });

    it('CONTROL: doc, only the disabled package holds the name: the diff answers as before', async () => {
        const doors = await arrange({ type: 'doc', seeds: [liveOff], versions: [[1, OFF]] }, true);
        expect(JSON.stringify(await doors.diff())).toContain('liveOff');
    });

    it('dashboard: the row of no package is the enabled shipper\'s customization, and its versions are listed', async () => {
        const doors = await arrange({ type: 'dashboard', ships: [ON], seeds: [liveOff, env], versions: [[1, OFF], [2, null]] }, true);
        for (const door of ['history', 'diff']) expect(await doors[door](), door).toEqual(await doors[door](ON));
        expect(JSON.stringify(await doors.diff())).toContain('env');
    });

    it('doc: the enabled package\'s declared override is one item with what it overrides', async () => {
        const override: Seed = ['onPair', 'active', ON_PAIR, { overrides: { package: ON, basedOn: '1.0.0' } }];
        const doors = await arrange({ type: 'doc', ships: [ON], seeds: [liveOff, liveOn, override], versions: [[1, ON], [2, OFF], [3, ON_PAIR]] }, true);
        expect(await doors.read()).toMatchObject({ item: { label: 'onPair' } });
        expect(listed(await doors.history())).toEqual([1, 3]);
    });

    it.each(['doc', 'view'])('%s: where the disabled package ships the item too, beside that override both stay refused, never another row than the read\'s', async (type) => {
        const override: Seed = ['onPair', 'active', ON_PAIR, { overrides: { package: ON, basedOn: '1.0.0' } }];
        const arrangement: Arrangement = { type, ships: [ON, OFF], seeds: [liveOff, liveOn, override], versions: [[1, ON], [2, OFF], [3, ON_PAIR]] };
        expect(JSON.stringify(await (await arrange(arrangement, true)).read())).toContain('onPair');
        for (const door of ['history', 'diff']) await hides(arrangement, door, 409, 'RESOURCE_CONFLICT', [ON, ON_PAIR]);
    });

    it('email_template: beside a dependent\'s row of it, both stay refused, as the by-name read is', async () => {
        const arrangement: Arrangement = { type: 'email_template', seeds: [liveOff, liveOn, liveAddon], versions: [[1, ON], [2, OFF], [3, ADDON]] };
        for (const door of ['read', 'history', 'diff']) await hides(arrangement, door, 409, 'RESOURCE_CONFLICT', [ON, ADDON]);
    });
});

describe('a save of an action a disabled package ships only inside its object', () => {
    it('403 names the object, and not the package', async () => {
        const error = await hides({ type: 'action', shipsInside: OFF, body: { objectName: 'acmeoff_order' } }, 'save', 403, 'NOT_OVERRIDABLE',
            ["object 'acmeoff_order' of a disabled package: save your own under a new name in a writable package"]);
        // The action is off with its package, so the switch is not a remedy.
        expect(error.message).not.toContain('switch it off');
        const enabled = await refusalOf({ type: 'action', shipsInside: OFF, body: { objectName: 'acmeoff_order' } }, 'save', false);
        expect(enabled.text).toContain('switch it off');
    });
});

describe('the rollback of an extension', () => {
    it('two packages hold it: the disabled one is counted, not named', async () => {
        const error = await hides({ type: 'object_extension', seeds: [liveOff, liveOn], versions: [[1, OFF]] }, 'rollback', 409, 'RESOURCE_CONFLICT',
            [`2 packages each hold a row of it ('${ON}' and a disabled package)`]);
        expect(error).toMatchObject({ refusal: { candidates: [{ kind: 'package', packageId: ON }] } });
    });

    it('deleted, its version is a disabled package\'s', async () => {
        const error = await hides({ type: 'object_extension', versions: [[1, OFF]] }, 'rollback', 409, 'RESOURCE_CONFLICT',
            ['belongs to a disabled package', 'Enable that package, then roll back again', FIND], null);
        expect(error).not.toHaveProperty('packageId');
    });
});

describe('an object a disabled package holds, with its customization package', () => {
    it('the save over the pair\'s row does not say who owns the object', async () => {
        const error = await hides({ type: 'object', seeds: [liveOff, livePair] }, 'save', 422, 'OBJECT_OVERLAY_PACKAGE_MISMATCH',
            ['bound to the customization package of a disabled package', 'owned by a disabled package'], { status: 409, code: 'RESOURCE_CONFLICT' });
        expect(error).not.toHaveProperty('packageId');
    });

    it('the table drop two packages\' rows stop', async () => {
        await hides({ type: 'object', seeds: [liveOff, livePair] }, 'table drop', 409, 'RESOURCE_CONFLICT', ['belongs to 2 packages', FIND]);
    });
});
