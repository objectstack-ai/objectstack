// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46730] A field of a package's own object must point at an object that
 * exists, at every door that makes the object live: a live save, the publish
 * of one draft, a package publish, a restore, an unmanaged install, a package
 * copy and the move into a package.
 *
 * [#46731] And at an object its package may use: of the package, of one it
 * declares, or the platform's.
 *
 * What the check must NOT refuse is pinned beside it: two objects that point
 * at each other, whichever is written first, and a published field whose target
 * went away since.
 *
 * The rig is a real store (better-sqlite3 behind the real `ObjectQL`) and the
 * real protocol, as in `meta-object-extension-item.test.ts`.
 */

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SysMetadata, SysMetadataHistoryObject, SysMetadataAuditObject } from '@objectstack/platform-objects/metadata';

let home: string;
let priorHome: string | undefined;
beforeAll(() => {
    priorHome = process.env.OS_HOME;
    home = mkdtempSync(join(tmpdir(), 'os-object-field-target-'));
    process.env.OS_HOME = home;
});
afterAll(() => {
    if (priorHome === undefined) delete process.env.OS_HOME;
    else process.env.OS_HOME = priorHome;
    rmSync(home, { recursive: true, force: true });
});

const live: ObjectQL[] = [];
afterEach(async () => {
    while (live.length) {
        try { await live.pop()?.destroy(); } catch { /* noop */ }
    }
});

const TIMEOUT = 60_000;
/** A package made here. */
const PKG = 'com.acme.visits';
/** Another one, which `PKG` declares as a dependency. */
const OTHER = 'com.acme.other';
/** A third, which it does not. */
const STRANGER = 'com.acme.stranger';
const NOWHERE = 'vis_no_such_thing';

type Fields = Record<string, unknown>;
const text = (label: string) => ({ type: 'text', label });
const lookup = (reference: string, label = 'Ref') => ({ type: 'lookup', label, reference });
const object = (name: string, fields: Fields = {}) => ({
    name, label: name, sharingModel: 'public_read_write', fields: { name: text('Name'), ...fields },
});

async function boot() {
    const engine = new ObjectQL();
    live.push(engine);
    engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }), true);
    await engine.init();
    for (const system of [SysMetadata, SysMetadataHistoryObject, SysMetadataAuditObject]) {
        engine.registry.registerObject(system as any, 'objectstack-test');
    }
    (engine.registry as unknown as { logLevel: string }).logLevel = 'silent';
    await engine.syncSchemas();
    const p = new ObjectStackProtocolImplementation(engine as any, () => new Map()) as any;
    await p.installPackage({ manifest: { id: OTHER, name: 'other', version: '0.1.0', type: 'app', namespace: 'oth' } });
    await p.installPackage({ manifest: { id: STRANGER, name: 'stranger', version: '0.1.0', type: 'app', namespace: 'str' } });
    await p.installPackage({ manifest: { id: PKG, name: 'visits', version: '0.1.0', type: 'app', namespace: 'vis', dependencies: { [OTHER]: '*' } } });

    const save = (item: { name: string }, mode: 'draft' | 'publish' = 'publish', packageId = PKG) =>
        p.saveMetaItem({ type: 'object', name: item.name, item: structuredClone(item), mode, packageId });
    const field = (name: string, key = 'ref') => (engine.registry.getObject(name) as any)?.fields?.[key];
    const rows = async (packageId: string | null = PKG) => ((await engine.find('sys_metadata', { where: { type: 'object' }, context: { isSystem: true } })) ?? [])
        .filter((r: any) => (r.package_id ?? null) === packageId)
        .map((r: any) => `${r.name}:${r.state}`).sort();
    /** `vis_visit.ref` points at an object of the other package, which then goes. */
    const withGoneTarget = async () => {
        await save(object('oth_thing'), 'publish', OTHER);
        await save(object('vis_visit', { ref: lookup('oth_thing') }));
        await p.deletePackage({ packageId: OTHER });
        p.updatePackage({ packageId: PKG, patch: { dependencies: {} } });
        expect(engine.registry.getObject('oth_thing')).toBeUndefined();
    };
    /** The object's row as stored before packages were required: bound to none. */
    const unbind = async (name: string) => {
        const [row] = await engine.find('sys_metadata', { where: { type: 'object', name }, context: { isSystem: true } });
        await engine.update('sys_metadata', { package_id: null }, { where: { id: (row as any).id }, context: { isSystem: true } } as any);
    };
    /** `vis_visit.ref` points at an object of a package `PKG` no longer declares: live since before the check. */
    const withUndeclaredTarget = async () => {
        await save(object('str_thing'), 'publish', STRANGER);
        p.updatePackage({ packageId: PKG, patch: { dependencies: { [OTHER]: '*', [STRANGER]: '*' } } });
        await save(object('vis_visit', { ref: lookup('str_thing') }));
        p.updatePackage({ packageId: PKG, patch: { dependencies: { [OTHER]: '*' } } });
    };
    return { p, save, field, rows, withGoneTarget, withUndeclaredTarget, unbind };
}

const refusalOf = async (run: () => Promise<unknown>): Promise<any> => {
    try { await run(); } catch (e) { return e; }
    return undefined;
};
const expectRefused = (caught: any, path: string, target = NOWHERE) => {
    expect({ code: caught?.code, status: caught?.status }, caught?.message).toEqual({ code: 'INVALID_METADATA', status: 422 });
    const issue = caught.issues?.find((i: any) => i.rule === 'object-reference-unknown');
    expect(issue?.path, JSON.stringify(caught.issues)).toBe(path);
    expect(issue.message).toContain(`"${target}" is not a published object of this deployment`);
};
const expectUndeclared = (caught: any, path: string, packageId = PKG) => {
    expect({ code: caught?.code, status: caught?.status }, caught?.message).toEqual({ code: 'INVALID_METADATA', status: 422 });
    expect(caught.issues?.map((i: any) => [i.rule, i.path])).toEqual([['field-target-outside-closure', path]]);
    expect(caught.issues[0].message).toContain(`"str_thing" is an object of package "${STRANGER}", which package "${packageId}" does not declare`);
    expect(JSON.stringify(caught.issues[0])).toContain(`Add \\"${STRANGER}\\" to the \`dependencies\``);
};

describe('[#46730] a field of an own object that points at no object is refused at every door that makes it live', () => {
    it.each([
        ['a lookup', lookup(NOWHERE), 'reference'],
        ['a master-detail', { type: 'master_detail', label: 'Ref', reference: NOWHERE }, 'reference'],
        ['a roll-up', { type: 'summary', label: 'Ref', summaryOperations: { object: NOWHERE, function: 'count' } }, 'summaryOperations.object'],
    ])('%s: the live save and the publish of the draft are refused, and the draft stays a draft', async (_kind, ref, key) => {
        const rig = await boot();
        const visit = object('vis_visit', { ref });
        await rig.save(visit, 'draft');
        expectRefused(await refusalOf(() => rig.p.publishMetaItem({ type: 'object', name: 'vis_visit', packageId: PKG })), `objects.vis_visit.fields.ref.${key}`);
        expectRefused(await refusalOf(() => rig.save(visit)), `objects.vis_visit.fields.ref.${key}`);
        expect(await rig.rows()).toEqual(['vis_visit:draft']);
    }, TIMEOUT);

    it('CONTROL: itself, an object of the package and one of a package it declares are targets', async () => {
        const rig = await boot();
        await rig.save(object('oth_thing'), 'publish', OTHER);
        await rig.save(object('vis_route'));
        await rig.save(object('vis_visit', { self: lookup('vis_visit', 'Self'), route: lookup('vis_route', 'Route'), thing: lookup('oth_thing', 'Thing') }));
        expect(rig.field('vis_visit', 'thing').reference).toBe('oth_thing');
    }, TIMEOUT);

    it('a package publish takes two objects that point at each other, and names one that points nowhere', async () => {
        const rig = await boot();
        await rig.save(object('vis_visit', { ref: lookup('vis_route') }), 'draft');
        await rig.save(object('vis_route', { ref: lookup('vis_visit') }), 'draft');
        expect(await refusalOf(() => rig.p.publishMetaItem({ type: 'object', name: 'vis_visit', packageId: PKG }))).toMatchObject({ status: 422 });
        const both = await rig.p.publishPackageDrafts({ packageId: PKG });
        expect(both.failed, JSON.stringify(both)).toEqual([]);
        expect([rig.field('vis_visit').reference, rig.field('vis_route').reference]).toEqual(['vis_route', 'vis_visit']);

        await rig.save(object('vis_bad', { ref: lookup(NOWHERE) }), 'draft');
        await rig.save(object('vis_good'), 'draft');
        const refused = await rig.p.publishPackageDrafts({ packageId: PKG });
        expect(refused.publishedCount).toBe(0);
        expect(refused.failed.find((f: any) => f.name === 'vis_bad')).toMatchObject({ type: 'object', code: 'INVALID_METADATA' });
        expect(await rig.rows()).toEqual(['vis_bad:draft', 'vis_good:draft', 'vis_route:active', 'vis_visit:active']);
    }, TIMEOUT);
});

describe('[#46730] an unmanaged install is judged as one set', () => {
    const body = (objects: unknown[]) => ({ id: 'com.vendor.trips', name: 'Trips', version: '1.0.0', type: 'app', namespace: 'trp', objects });
    const COPY = 'com.vendor.trips-copy';

    it('two objects that point at each other install', async () => {
        const rig = await boot();
        const done = await rig.p.importUnmanagedPackage({
            manifest: body([object('trp_trip', { ref: lookup('trp_stop') }), object('trp_stop', { ref: lookup('trp_trip') })]),
        });
        expect(done.copiedCount).toBe(2);
        expect([rig.field('trp_trip').reference, rig.field('trp_stop').reference]).toEqual(['trp_stop', 'trp_trip']);
    }, TIMEOUT);

    it('one that points nowhere refuses the install, and nothing of it stays', async () => {
        const rig = await boot();
        const caught = await refusalOf(() => rig.p.importUnmanagedPackage({
            manifest: body([object('trp_stop'), object('trp_trip', { ref: lookup('trp_stpo') })]),
        }));
        expect({ status: caught?.status, message: caught?.message }).toEqual({ status: 422, message: expect.stringContaining('trp_trip') });
        expect(await rig.rows(COPY)).toEqual([]);
    }, TIMEOUT);
});

describe('[#46730] a published field whose target went away since', () => {
    it('does not stop a save of the object; a new field may not point there', async () => {
        const rig = await boot();
        await rig.withGoneTarget();
        await rig.save(object('vis_visit', { ref: lookup('oth_thing'), note: text('Note') }));
        expect(rig.field('vis_visit', 'note')).toBeDefined();
        await rig.save(object('vis_visit', { ref: lookup('oth_thing'), note: text('Note 2') }), 'draft');
        const published = await rig.p.publishPackageDrafts({ packageId: PKG });
        expect(published.failed, JSON.stringify(published)).toEqual([]);
        const second = object('vis_visit', { ref: lookup('oth_thing'), note: text('Note 2'), second: lookup('oth_thing', 'Second') });
        expectRefused(await refusalOf(() => rig.save(second)), 'objects.vis_visit.fields.second.reference', 'oth_thing');
    }, TIMEOUT);

    it('is copied with its object by a package copy, which also takes two objects that point at each other', async () => {
        const rig = await boot();
        await rig.withGoneTarget();
        await rig.save(object('vis_route', { ref: lookup('vis_visit') }));
        await rig.save(object('vis_visit', { ref: lookup('oth_thing'), route: lookup('vis_route', 'Route') }));
        const copy = await rig.p.duplicatePackage({ sourcePackageId: PKG, targetPackageId: 'com.acme.visits2', targetNamespace: 'vis2' });
        expect(copy.failed ?? [], JSON.stringify(copy)).toEqual([]);
        expect([rig.field('vis2_visit').reference, rig.field('vis2_visit', 'route').reference, rig.field('vis2_route').reference])
            .toEqual(['oth_thing', 'vis2_route', 'vis2_visit']);
    }, TIMEOUT);

    it('moves with its object into a package', async () => {
        const rig = await boot();
        await rig.withGoneTarget();
        await rig.unbind('vis_visit');
        expect(await rig.rows(null)).toEqual(['vis_visit:active']);
        const answer = await rig.p.moveIntoPackage({ targetPackageId: PKG, items: [{ type: 'object', name: 'vis_visit' }] });
        expect(answer.outcome, JSON.stringify(answer)).toBe('moved');
        expect(await rig.rows()).toEqual(['vis_visit:active']);
    }, TIMEOUT);

    it('is not brought back by a restore of an earlier version', async () => {
        const rig = await boot();
        await rig.withGoneTarget();
        await rig.p.saveMetaItem({ type: 'object', name: 'vis_visit', item: object('vis_visit'), mode: 'publish', packageId: PKG, force: true });
        const caught = await refusalOf(() => rig.p.rollbackMetaItem({ type: 'object', name: 'vis_visit', toVersion: 1 }));
        expectRefused(caught, 'objects.vis_visit.fields.ref.reference', 'oth_thing');
        expect(rig.field('vis_visit')).toBeUndefined();
    }, TIMEOUT);
});

describe('[#46731] a field of an own object that points at an object of a package its own does not declare', () => {
    it.each([
        ['a lookup', lookup('str_thing'), 'reference'],
        ['a master-detail', { type: 'master_detail', label: 'Ref', reference: 'str_thing' }, 'reference'],
        ['a roll-up', { type: 'summary', label: 'Ref', summaryOperations: { object: 'str_thing', function: 'count' } }, 'summaryOperations.object'],
    ])('%s: the live save and the publish of the draft are refused, naming the package to declare', async (_kind, ref, key) => {
        const rig = await boot();
        await rig.save(object('str_thing'), 'publish', STRANGER);
        const visit = object('vis_visit', { ref });
        await rig.save(visit, 'draft');
        expectUndeclared(await refusalOf(() => rig.p.publishMetaItem({ type: 'object', name: 'vis_visit', packageId: PKG })), `objects.vis_visit.fields.ref.${key}`);
        expectUndeclared(await refusalOf(() => rig.save(visit)), `objects.vis_visit.fields.ref.${key}`);
        expect(await rig.rows()).toEqual(['vis_visit:draft']);
    }, TIMEOUT);

    it('publishes once the dependency is declared', async () => {
        const rig = await boot();
        await rig.save(object('str_thing'), 'publish', STRANGER);
        await rig.save(object('vis_visit', { ref: lookup('str_thing') }), 'draft');
        const refused = await rig.p.publishPackageDrafts({ packageId: PKG });
        expect(refused.publishedCount).toBe(0);
        expect(refused.failed.map((f: any) => [f.name, f.code])).toEqual([['vis_visit', 'INVALID_METADATA']]);
        rig.p.updatePackage({ packageId: PKG, patch: { dependencies: { [OTHER]: '*', [STRANGER]: '*' } } });
        const done = await rig.p.publishPackageDrafts({ packageId: PKG });
        expect(done.failed, JSON.stringify(done)).toEqual([]);
        expect(rig.field('vis_visit').reference).toBe('str_thing');
    }, TIMEOUT);

    it('an unmanaged install is refused and leaves nothing, unless its manifest declares the package', async () => {
        const rig = await boot();
        await rig.save(object('str_thing'), 'publish', STRANGER);
        const body = (more: Fields = {}) => ({
            id: 'com.vendor.trips', name: 'Trips', version: '1.0.0', type: 'app', namespace: 'trp',
            objects: [object('trp_stop'), object('trp_trip', { ref: lookup('str_thing') })], ...more,
        });
        const caught = await refusalOf(() => rig.p.importUnmanagedPackage({ manifest: body() }));
        expect({ status: caught?.status, message: caught?.message }).toEqual({ status: 422, message: expect.stringContaining('field-target-outside-closure') });
        expect(await rig.rows('com.vendor.trips-copy')).toEqual([]);
        expect((await rig.p.importUnmanagedPackage({ manifest: body({ dependencies: { [STRANGER]: '*' } }) })).copiedCount).toBe(2);
    }, TIMEOUT);

    it('a field already live there stays: its object is saved, copied and published; a new field may not point there', async () => {
        const rig = await boot();
        await rig.withUndeclaredTarget();
        await rig.save(object('vis_visit', { ref: lookup('str_thing'), note: text('Note') }));
        expect(rig.field('vis_visit', 'note')).toBeDefined();
        await rig.save(object('vis_visit', { ref: lookup('str_thing'), note: text('Note 2') }), 'draft');
        const published = await rig.p.publishPackageDrafts({ packageId: PKG });
        expect(published.failed, JSON.stringify(published)).toEqual([]);
        const second = object('vis_visit', { ref: lookup('str_thing'), note: text('Note 2'), second: lookup('str_thing', 'Second') });
        expectUndeclared(await refusalOf(() => rig.save(second)), 'objects.vis_visit.fields.second.reference');
        const copy = await rig.p.duplicatePackage({ sourcePackageId: PKG, targetPackageId: 'com.acme.visits2', targetNamespace: 'vis2' });
        expect(copy.failed ?? [], JSON.stringify(copy)).toEqual([]);
        expect(rig.field('vis2_visit').reference).toBe('str_thing');
    }, TIMEOUT);

    it('moves with its object into a package', async () => {
        const rig = await boot();
        await rig.withUndeclaredTarget();
        await rig.unbind('vis_visit');
        const answer = await rig.p.moveIntoPackage({ targetPackageId: PKG, items: [{ type: 'object', name: 'vis_visit' }] });
        expect(answer.outcome, JSON.stringify(answer)).toBe('moved');
    }, TIMEOUT);

    it('is not brought back by a restore of an earlier version', async () => {
        const rig = await boot();
        await rig.withUndeclaredTarget();
        await rig.p.saveMetaItem({ type: 'object', name: 'vis_visit', item: object('vis_visit'), mode: 'publish', packageId: PKG, force: true });
        expectUndeclared(await refusalOf(() => rig.p.rollbackMetaItem({ type: 'object', name: 'vis_visit', toVersion: 1 })), 'objects.vis_visit.fields.ref.reference');
    }, TIMEOUT);
});
